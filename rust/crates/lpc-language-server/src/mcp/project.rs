use std::{
    fs,
    hash::{BuildHasher, RandomState},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex, atomic::AtomicU64},
};

use lpc_analysis::{AnalysisDatabase, DefinitionOrigin, Position};
use serde::Deserialize;
use serde_json::{Value, json};
use url::Url;

use crate::{
    efun_docs,
    workspace::{WorkspaceConfigSnapshot, WorkspaceQueries, configure_workspace},
    workspace_index::{index_saved_project, source_file_uri},
};

type Failure = &'static str;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Definition {
    file: String,
    line: u32,
    column: u32,
    cursor: Option<String>,
}

fn validate_path(file: &str) -> Result<(), Failure> {
    if file.is_empty()
        || file.contains([':', '\\', '\0'])
        || file.split('/').any(|s| matches!(s, "" | "." | ".."))
        || Path::new(file)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("invalid_path");
    }
    Ok(())
}

fn relative_path(root: &Path, file: &str) -> Result<PathBuf, Failure> {
    validate_path(file)?;
    let path = root.join(file).canonicalize().map_err(|_| "invalid_path")?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("invalid_path");
    }
    Ok(path)
}

// Only authored analysis settings are accepted. Never use compile settings,
// persisted resolved facts, or a project-supplied root.
fn config(root: &Path) -> Result<WorkspaceConfigSnapshot, Failure> {
    let mut settings = json!({});
    let mut driver = "config.hell".to_owned();
    if root.join("lpc-support.json").symlink_metadata().is_ok() {
        let path = relative_path(root, "lpc-support.json")?;
        let raw = fs::read_to_string(path).map_err(|_| "invalid_config")?;
        let project: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
            .map_err(|_| "invalid_config")?;
        if project["version"] != 1 {
            return Err("invalid_config");
        }
        for key in ["preprocessorDefines", "instanceResolutionFunctions"] {
            if let Some(value) = project.get(key) {
                settings[key] = value.clone();
            }
        }
        if let Some(path) = project.get("configHellPath") {
            driver = path.as_str().ok_or("invalid_config")?.replace('\\', "/");
        }
    }
    let driver = driver.trim_start_matches("./");
    validate_path(driver).map_err(|_| "invalid_config")?;
    if root.join(driver).symlink_metadata().is_ok() {
        let path = relative_path(root, driver).map_err(|_| "invalid_config")?;
        let text = fs::read_to_string(path).map_err(|_| "invalid_config")?;
        for line in text.lines() {
            let Some((name, value)) = line.split_once(':') else {
                continue;
            };
            let value = value.trim();
            if value.is_empty() {
                continue;
            }
            let resolved = &mut settings["resolvedConfig"];
            match name.trim().to_ascii_lowercase().as_str() {
                "include directories" => {
                    resolved["includeDirectories"] = json!(
                        value
                            .split(':')
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<_>>()
                    )
                }
                "global include file" => resolved["globalIncludeFile"] = json!(value),
                "simulated efun file" => resolved["simulatedEfunFile"] = json!(value),
                _ => {}
            }
        }
    }
    serde_json::from_value(settings).map_err(|_| "invalid_config")
}

pub(super) struct Project {
    root: PathBuf,
    id: String,
    keys: RandomState,
    database: Option<AnalysisDatabase>,
}

impl Project {
    pub fn new(root: PathBuf) -> Self {
        let keys = RandomState::new();
        let id = format!("{:016x}", keys.hash_one(&root));
        Self {
            root,
            id,
            keys,
            database: None,
        }
    }

    fn build(&self, cancel: Arc<AtomicU64>) -> Result<AnalysisDatabase, Failure> {
        let settings = config(&self.root)?;
        let efuns = efun_docs::load_from_environment().unwrap_or_default();
        let names = efuns.iter().map(|f| f.name.clone()).collect::<Vec<_>>();
        let mut database = AnalysisDatabase::default();
        database.set_external_functions(efuns);
        let inputs = configure_workspace(
            &mut database,
            &[self.root.to_str().ok_or("invalid_path")?.to_owned()],
            &[settings],
            &names,
        );
        let analysis = Arc::new(Mutex::new(database));
        let result = index_saved_project(inputs, Arc::clone(&analysis), cancel);
        if result.status != "ready" {
            return Err("index_not_ready");
        }
        if result.failed_files != 0 {
            return Err("index_failed");
        }
        Arc::into_inner(analysis)
            .ok_or("index_failed")?
            .into_inner()
            .map_err(|_| "index_failed")
    }

    pub fn definition(
        &mut self,
        args: Definition,
        cancel: Arc<AtomicU64>,
    ) -> Result<Value, Failure> {
        let path = relative_path(&self.root, &args.file)?;
        let uri = source_file_uri(&path).ok_or("invalid_path")?;
        let position = Position {
            line: args.line.checked_sub(1).ok_or("invalid_position")?,
            character: args.column.checked_sub(1).ok_or("invalid_position")?,
        };
        if self.database.is_none() {
            self.database = Some(self.build(cancel)?);
        }
        let db = self.database.as_mut().ok_or("index_not_ready")?;
        if db.document_version(&uri).is_none() {
            return Err("file_not_indexed");
        }
        if !db.valid_query_position(&uri, position) {
            return Err("invalid_position");
        }

        let (mut locations, origin) = WorkspaceQueries::new(db).definition_lookup(&uri, position);
        locations.sort_by(|a, b| {
            a.uri
                .cmp(&b.uri)
                .then(a.range.start.line.cmp(&b.range.start.line))
                .then(a.range.start.character.cmp(&b.range.start.character))
        });
        locations.dedup();
        let status = match (&origin, locations.len()) {
            (DefinitionOrigin::WorkspaceFallback, _) | (DefinitionOrigin::Member, 0) => "uncertain",
            (_, 0) => "not_found",
            (_, 1) => "ok",
            _ => "uncertain",
        };
        const PAGE: usize = 50;
        let cursor = |offset: usize| {
            format!(
                "{}-{:016x}",
                offset,
                self.keys.hash_one((&uri, args.line, args.column, offset))
            )
        };
        let start = if let Some(token) = args.cursor {
            token
                .split_once('-')
                .and_then(|(n, _)| n.parse::<usize>().ok())
                .filter(|n| *n > 0 && *n < locations.len() && cursor(*n) == token)
                .ok_or("invalid_cursor")?
        } else {
            0
        };
        let next = (locations.len() > start + PAGE).then(|| cursor(start + PAGE));
        let point = |p: Position| json!({"line":p.line+1,"column":p.character+1});
        let mut items = vec![];
        for loc in locations.iter().skip(start).take(PAGE) {
            let target = Url::parse(&loc.uri)
                .ok()
                .and_then(|url| url.to_file_path().ok())
                .and_then(|p| p.canonicalize().ok())
                .ok_or("invalid_target")?;
            let file = target
                .strip_prefix(&self.root)
                .map_err(|_| "invalid_target")?
                .to_str()
                .ok_or("invalid_target")?
                .replace('\\', "/");
            items.push(json!({"file":file,"source":origin,"range":{
                "start":point(loc.range.start),"end":point(loc.range.end)
            }}));
        }
        Ok(
            json!({"projectId":self.id,"snapshotVersion":1,"source":"disk",
            "status":status,"items":items,"truncated":next.is_some(),"nextCursor":next}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Project {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../test/ai-query")
            .canonicalize()
            .unwrap();
        Project::new(root)
    }

    #[test]
    fn cancelled_cold_build_discards_partial_snapshot_and_retry_reuses_index() {
        let mut project = fixture();
        let query = || Definition {
            file: "player.c".into(),
            line: 6,
            column: 26,
            cursor: None,
        };
        assert_eq!(
            project.definition(query(), Arc::new(AtomicU64::new(1))),
            Err("index_not_ready")
        );
        assert!(project.database.is_none());
        let first = project.definition(query(), Arc::default()).unwrap();
        let metrics = project.database.as_ref().unwrap().metrics();
        assert_eq!(first["items"][0]["file"], "base.c");
        assert_eq!(project.definition(query(), Arc::default()).unwrap(), first);
        let after = project.database.as_ref().unwrap().metrics();
        assert_eq!(metrics.snapshot_build_count, after.snapshot_build_count);
        assert_eq!(metrics.query_count + 1, after.query_count);
    }

    #[test]
    fn rejects_non_relative_names() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .canonicalize()
            .unwrap();
        for file in [
            "../Cargo.toml",
            "/Cargo.toml",
            "C:/Cargo.toml",
            "..\\Cargo.toml",
            "Cargo.toml:stream",
            "./Cargo.toml",
        ] {
            assert_eq!(relative_path(&root, file), Err("invalid_path"));
        }
    }
}

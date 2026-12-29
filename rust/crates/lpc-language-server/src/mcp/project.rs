use super::{
    query::{Query, Results},
    watch::Monitor,
};
use crate::{
    efun_docs,
    workspace::{IndexInputs, WorkspaceConfigSnapshot, configure_workspace},
    workspace_index::{index_saved_project, is_lpc_source, refresh_saved},
};
use lpc_analysis::AnalysisDatabase;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    hash::{BuildHasher, RandomState},
    path::{Component, Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
type Failure = &'static str;

pub(super) fn validate_path(file: &str) -> Result<(), Failure> {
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

pub(super) fn relative_path(root: &Path, file: &str) -> Result<PathBuf, Failure> {
    validate_path(file)?;
    let path = root.join(file).canonicalize().map_err(|_| "invalid_path")?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("invalid_path");
    }
    Ok(path)
}

// Only authored analysis settings are accepted. Never use compile settings,
// persisted resolved facts, or a project-supplied root.
fn config(root: &Path) -> Result<(WorkspaceConfigSnapshot, PathBuf), Failure> {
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
    Ok((
        serde_json::from_value(settings).map_err(|_| "invalid_config")?,
        root.join(driver),
    ))
}

pub(super) struct Project {
    root: PathBuf,
    id: String,
    keys: RandomState,
    version: u64,
    invalidations: u64,
    cached_files: usize,
    skipped_files: usize,
    monitor: Option<Monitor>,
    driver: PathBuf,
    inputs: Option<IndexInputs>,
    database: Option<AnalysisDatabase>,
    results: HashMap<Query, Results>,
}

impl Project {
    pub fn new(root: PathBuf) -> Self {
        let keys = RandomState::new();
        let id = format!("{:016x}", keys.hash_one(&root));
        Self {
            root,
            id,
            keys,
            version: 0,
            invalidations: 0,
            cached_files: 0,
            skipped_files: 0,
            monitor: None,
            driver: PathBuf::new(),
            inputs: None,
            database: None,
            results: HashMap::new(),
        }
    }

    // Explicit local opt-in. A busy cache falls back to memory only.
    fn cache(&self) -> Option<(PathBuf, fs::File)> {
        use std::hash::{Hash, Hasher};
        let mut key = std::hash::DefaultHasher::new();
        self.root.hash(&mut key);
        std::env::current_exe()
            .ok()?
            .metadata()
            .ok()?
            .modified()
            .ok()?
            .hash(&mut key);
        let dir = PathBuf::from(std::env::var_os("LPC_MCP_CACHE_ROOT")?);
        if !dir.is_absolute() {
            return None;
        }
        let dir = dir.join(format!("mcp-{:016x}", key.finish()));
        fs::create_dir_all(&dir).ok()?;
        let dir = dir.canonicalize().ok()?;
        if dir.starts_with(&self.root) {
            return None;
        }
        let lock = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join("lock"))
            .ok()?;
        lock.try_lock().ok()?;
        Some((dir, lock))
    }

    fn build(&mut self, cancel: Arc<AtomicU64>) -> Result<(), Failure> {
        let (settings, driver) = config(&self.root)?;
        let efuns = efun_docs::load_from_environment().unwrap_or_default();
        let names = efuns.iter().map(|f| f.name.clone()).collect::<Vec<_>>();
        let mut db = AnalysisDatabase::default();
        db.set_external_functions(efuns);
        let mut inputs = configure_workspace(
            &mut db,
            &[self.root.to_str().ok_or("invalid_path")?.to_owned()],
            &[settings],
            &names,
        );
        inputs.workspaces[0].restrict_to_root = true;
        let analysis = Arc::new(Mutex::new(db));
        let cache = self.cache();
        let result = index_saved_project(
            inputs.clone(),
            analysis.clone(),
            cancel,
            cache.as_ref().map(|v| v.0.clone()),
        );
        if result.status != "ready" {
            return Err("index_not_ready");
        }
        if result.failed_files != 0 {
            return Err("index_failed");
        }
        self.database = Some(
            Arc::into_inner(analysis)
                .ok_or("index_failed")?
                .into_inner()
                .map_err(|_| "index_failed")?,
        );
        self.cached_files = result.cached_files;
        self.skipped_files = result.skipped_files;
        self.inputs = Some(inputs);
        self.driver = driver;
        self.version += 1;
        Ok(())
    }

    fn sync(
        &mut self,
        cancel: Arc<AtomicU64>,
        progress: &impl Fn(u8, &str),
    ) -> Result<(), Failure> {
        if self.monitor.is_none() {
            self.monitor = Some(Monitor::start(&self.root).map_err(|_| "watch_failed")?);
        }
        let mut batch = self.monitor.as_ref().unwrap().take();
        if self.database.is_some() {
            let inputs = self.inputs.as_ref().unwrap();
            let config_path = self.root.join("lpc-support.json");
            batch.paths.retain(|path| {
                if path == &config_path
                    || path == &self.driver
                    || path.is_dir()
                    || (!path.exists() && path.extension().is_none())
                    || (inputs.workspaces[0].global_include_file.is_some()
                        && path.extension().is_some_and(|v| v == "h"))
                {
                    batch.rebuild = true;
                }
                is_lpc_source(path)
            });
            if !batch.rebuild && batch.paths.is_empty() {
                return Ok(());
            }
            self.results.clear();
            self.invalidations += 1;
            progress(0, "invalidated");
            progress(1, "rebuilding");
            let db = self.database.take().unwrap();
            if !batch.rebuild {
                self.database = refresh_saved(inputs, db, batch.paths, &cancel);
                if self.database.is_some() {
                    self.version += 1;
                    return Ok(());
                }
            }
        } else {
            progress(1, "building");
        }
        self.build(cancel)
    }

    pub fn execute(
        &mut self,
        mut query: Query,
        cancel: Arc<AtomicU64>,
        progress: impl Fn(u8, &str),
    ) -> Result<Value, Failure> {
        let uri = query.validate(&self.root)?;
        self.sync(cancel.clone(), &progress)?;
        progress(2, "ready");
        let token = query.cursor.take();
        let cursor = |offset: usize| {
            format!(
                "{}-{:016x}",
                offset,
                self.keys.hash_one((&query, self.version, offset))
            )
        };
        let start = if let Some(token) = token {
            token
                .split_once('-')
                .and_then(|(n, _)| n.parse::<usize>().ok())
                .filter(|n| *n > 0 && cursor(*n) == token)
                .ok_or("invalid_cursor")?
        } else {
            0
        };
        if !self.results.contains_key(&query) {
            let result = query.run(
                &self.root,
                self.database.as_mut().ok_or("index_not_ready")?,
                uri.as_deref(),
                &cancel,
            )?;
            if cancel.load(Ordering::Acquire) != 0 {
                return Err("cancelled");
            }
            if self.results.len() >= 384 || result.items.len() > 2048 {
                self.results.clear();
            }
            self.results.insert(query.clone(), result);
        }
        let result = &self.results[&query];
        let count = result.items.len();
        if start > 0 && start >= count {
            return Err("invalid_cursor");
        }
        let end = (start + 50).min(count);
        let status = if result.uncertain {
            "uncertain"
        } else if count == 0 {
            "not_found"
        } else {
            "ok"
        };
        progress(3, "complete");
        Ok(
            json!({"projectId":self.id,"snapshotVersion":self.version,"source":"disk","status":status,
            "items":&result.items[start..end],"truncated":end<count,"nextCursor":(end<count).then(||cursor(end)),
            "indexState":"ready","analysisComplete":self.skipped_files==0,"skippedFiles":self.skipped_files,
            "cachedFiles":self.cached_files,"invalidations":self.invalidations}),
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
        let query = || {
            Query::parse(&json!({"name":"lpc_definition","arguments":{"file":"player.c","line":6,"column":26}})).unwrap()
        };
        assert_eq!(
            project.execute(query(), Arc::new(AtomicU64::new(1)), |_, _| {}),
            Err("index_not_ready")
        );
        assert!(project.database.is_none());
        let first = project.execute(query(), Arc::default(), |_, _| {}).unwrap();
        let metrics = project.database.as_ref().unwrap().metrics();
        assert_eq!(first["items"][0]["file"], "base.c");
        assert_eq!(
            project.execute(query(), Arc::default(), |_, _| {}).unwrap(),
            first
        );
        let after = project.database.as_ref().unwrap().metrics();
        assert_eq!(metrics.snapshot_build_count, after.snapshot_build_count);
        assert_eq!(metrics.query_count, after.query_count);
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

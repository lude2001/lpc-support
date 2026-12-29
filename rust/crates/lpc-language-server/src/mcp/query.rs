use super::project::relative_path;
use crate::{workspace::WorkspaceQueries, workspace_index::source_file_uri};
use lpc_analysis::{AnalysisDatabase, DefinitionOrigin, Location, Position, Range};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
};
use url::Url;

const TOOLS: [(&str, &str, &[&str], &[&str]); 5] = [
    (
        "lpc_definition",
        "Find static definitions",
        &["file", "line", "column"],
        &["cursor"],
    ),
    (
        "lpc_references",
        "Find references. Includes declarations by default",
        &["file", "line", "column"],
        &["includeDeclaration", "cursor"],
    ),
    (
        "lpc_hover",
        "Read signature, type and documentation",
        &["file", "line", "column"],
        &[],
    ),
    (
        "lpc_symbols",
        "Search indexed symbols, optionally within one file",
        &["query"],
        &["file", "cursor"],
    ),
    (
        "lpc_diagnostics",
        "List diagnostics for one file or the entire project",
        &[],
        &["file", "cursor"],
    ),
];

pub(super) fn tools() -> Vec<Value> {
    TOOLS.iter().map(|(name,description,required,optional)|{
        let mut properties=json!({});
        for &key in required.iter().chain(optional.iter()) {
            properties[key]=match key{
                "line"|"column"=>json!({"type":"integer","minimum":1}),
                "includeDeclaration"=>json!({"type":"boolean","default":true}),
                "query"=>json!({"type":"string"}),
                _=>json!({"type":"string","minLength":1})
            };
        }
        json!({"name":name,"description":format!("{description}. Saved files, project-relative paths using / (no leading /), 1-based lines and UTF-16 columns."),
         "annotations":{"readOnlyHint":true,"openWorldHint":false},
         "inputSchema":{"type":"object","additionalProperties":false,"required":required,"properties":properties}})
    }).collect()
}

#[derive(Debug, Hash, Clone, PartialEq, Eq)]
pub(super) struct Query {
    name: String,
    file: Option<String>,
    line: u32,
    column: u32,
    query: String,
    declarations: bool,
    pub cursor: Option<String>,
}

type Failure = &'static str;

fn point(p: Position) -> Value {
    json!({"line":p.line+1,"column":p.character+1})
}
fn range(r: Range) -> Value {
    json!({"start":point(r.start),"end":point(r.end)})
}

fn relative(root: &Path, uri: &str) -> Result<String, Failure> {
    let target = Url::parse(uri)
        .ok()
        .and_then(|u| u.to_file_path().ok())
        .and_then(|p| p.canonicalize().ok())
        .ok_or("invalid_target")?;
    Ok(target
        .strip_prefix(root)
        .map_err(|_| "invalid_target")?
        .to_str()
        .ok_or("invalid_target")?
        .replace('\\', "/"))
}

fn item(root: &Path, loc: &Location) -> Result<Value, Failure> {
    Ok(json!({"file":relative(root,&loc.uri)?,"range":range(loc.range)}))
}

fn normalize(locations: &mut Vec<Location>) {
    locations.sort_by(|a, b| {
        a.uri
            .cmp(&b.uri)
            .then(a.range.start.line.cmp(&b.range.start.line))
            .then(a.range.start.character.cmp(&b.range.start.character))
    });
    locations.dedup();
}

pub(super) struct Results {
    pub items: Vec<Value>,
    pub uncertain: bool,
}

impl Query {
    pub fn parse(params: &Value) -> Option<Self> {
        let name = params["name"].as_str()?;
        let (_, _, required, optional) = TOOLS.iter().find(|t| t.0 == name)?;
        let args = params.get("arguments").cloned().unwrap_or(json!({}));
        let fields = args.as_object()?;
        if required.iter().any(|key| !fields.contains_key(*key)) {
            return None;
        }
        for (key, value) in fields {
            if !(required.contains(&key.as_str()) || optional.contains(&key.as_str())) {
                return None;
            }
            let valid = match key.as_str() {
                "line" | "column" => value.as_u64().is_some_and(|n| u32::try_from(n).is_ok()),
                "includeDeclaration" => value.is_boolean(),
                "query" => value.is_string(),
                _ => value.as_str().is_some_and(|s| !s.is_empty()),
            };
            if !valid {
                return None;
            }
        }
        Some(Self {
            name: name.to_owned(),
            file: args["file"].as_str().map(str::to_owned),
            line: args["line"].as_u64().unwrap_or(1) as u32,
            column: args["column"].as_u64().unwrap_or(1) as u32,
            query: args["query"].as_str().unwrap_or_default().to_owned(),
            declarations: args["includeDeclaration"].as_bool().unwrap_or(true),
            cursor: args["cursor"].as_str().map(str::to_owned),
        })
    }

    pub fn validate(&self, root: &Path) -> Result<Option<String>, Failure> {
        if self.line == 0 || self.column == 0 {
            return Err("invalid_position");
        }
        self.file
            .as_deref()
            .map(|f| source_file_uri(&relative_path(root, f)?).ok_or("invalid_path"))
            .transpose()
    }

    pub fn run(
        &self,
        root: &Path,
        db: &mut AnalysisDatabase,
        uri: Option<&str>,
        cancel: &AtomicU64,
    ) -> Result<Results, Failure> {
        let position = Position {
            line: self.line - 1,
            character: self.column - 1,
        };
        if let Some(uri) = uri {
            if db.document_version(uri).is_none() {
                return Err("file_not_indexed");
            }
            if !db.valid_query_position(uri, position) {
                return Err("invalid_position");
            }
        }
        let mut items = vec![];
        let mut uncertain = false;
        let file = uri.unwrap_or_default();
        match self.name.as_str() {
            "lpc_symbols" => {
                for symbol in db.search_symbols(&self.query, uri, usize::MAX) {
                    if cancel.load(Ordering::Acquire) != 0 {
                        return Err("cancelled");
                    }
                    let mut entry = item(root, &symbol.location)?;
                    entry["name"] = json!(symbol.name);
                    entry["kind"] = json!(symbol.kind);
                    items.push(entry);
                }
            }
            "lpc_diagnostics" => {
                let files = uri
                    .map(|u| vec![u.to_owned()])
                    .unwrap_or_else(|| db.indexed_uris());
                for uri in files {
                    if cancel.load(Ordering::Acquire) != 0 {
                        return Err("cancelled");
                    }
                    for diagnostic in db.diagnostics(&uri) {
                        let mut entry = json!(diagnostic);
                        entry["file"] = json!(relative(root, &uri)?);
                        entry["range"] = range(diagnostic.range);
                        items.push(entry);
                    }
                }
            }
            "lpc_hover" => {
                if let Some(hover) = WorkspaceQueries::new(db).hover(file, position) {
                    // The LSP markdown links to an absolute file URI.
                    let mut contents = hover.contents;
                    if let Some(start) = contents.find("](file:") {
                        contents.truncate(start + 1);
                    }
                    items.push(
                        json!({"file":self.file,"range":range(hover.range),"contents":contents}),
                    );
                }
            }
            _ => {
                let mut queries = WorkspaceQueries::new(db);
                let (mut defs, origin) = queries.definition_lookup(file, position);
                normalize(&mut defs);
                uncertain = defs.len() > 1
                    || matches!(origin, DefinitionOrigin::WorkspaceFallback)
                    || (defs.is_empty() && matches!(origin, DefinitionOrigin::Member));
                if self.name == "lpc_definition" {
                    for loc in defs {
                        let mut entry = item(root, &loc)?;
                        entry["source"] = json!(origin);
                        items.push(entry);
                    }
                } else {
                    let mut refs = queries.references(file, position, self.declarations);
                    normalize(&mut refs);
                    for loc in refs {
                        if cancel.load(Ordering::Acquire) != 0 {
                            return Err("cancelled");
                        }
                        let mut entry = item(root, &loc)?;
                        entry["isDeclaration"] = json!(defs.contains(&loc));
                        items.push(entry);
                    }
                }
            }
        }
        Ok(Results { items, uncertain })
    }
}

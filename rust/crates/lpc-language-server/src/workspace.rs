//! Workspace configuration and indexed queries shared by protocol adapters.
use crate::project_preprocessor::WorkspacePreprocessorConfig;
use lpc_analysis::{
    AnalysisDatabase, Diagnostic, HoverResult, Location, Position, WorkspaceDiagnosticsEntry,
    WorkspaceSymbol,
};
use lpc_preprocessor::definitions_from_list;
use serde::Deserialize;
use std::{collections::HashMap, path::PathBuf};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConfigSnapshot {
    #[serde(default)]
    preprocessor_defines: Vec<String>,
    #[serde(default)]
    instance_resolution_functions: HashMap<String, Vec<String>>,
    resolved_config: Option<ResolvedConfigSnapshot>,
    enable_type_checking: Option<bool>,
    enable_unused_global_var_check: Option<bool>,
    enable_unused_parameter_check: Option<bool>,
    enforce_local_variable_declaration_at_block_start: Option<bool>,
    pub search_efun_definition_in_inheritance_chain: Option<bool>,
    pub format_indent_size: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolvedConfigSnapshot {
    #[serde(default)]
    include_directories: Vec<String>,
    global_include_file: Option<String>,
    simulated_efun_file: Option<String>,
}

#[derive(Clone)]
pub struct IndexInputs {
    pub roots: Vec<PathBuf>,
    pub definitions: Vec<(String, String)>,
    pub workspaces: Vec<WorkspacePreprocessorConfig>,
}

/// Apply resolution rules and prepare matching inputs for either indexing path.
pub fn configure_workspace(
    database: &mut AnalysisDatabase,
    roots: &[String],
    workspaces: &[WorkspaceConfigSnapshot],
    efun_names: &[String],
) -> IndexInputs {
    let type_checking_enabled = workspaces
        .iter()
        .all(|workspace| workspace.enable_type_checking.unwrap_or(true));
    let unused_global_var_check_enabled = workspaces
        .iter()
        .any(|workspace| workspace.enable_unused_global_var_check.unwrap_or(false));
    let unused_parameter_check_enabled = workspaces
        .iter()
        .any(|workspace| workspace.enable_unused_parameter_check.unwrap_or(false));
    let enforce_local_variable_declaration_at_block_start = workspaces.iter().any(|workspace| {
        workspace
            .enforce_local_variable_declaration_at_block_start
            .unwrap_or(false)
    });
    let search_efun_definition_in_inheritance_chain = workspaces.iter().any(|workspace| {
        workspace
            .search_efun_definition_in_inheritance_chain
            .unwrap_or(false)
    });
    let definitions = definitions_from_list(
        &workspaces
            .iter()
            .flat_map(|workspace| workspace.preprocessor_defines.iter().cloned())
            .collect::<Vec<_>>(),
    );
    let preprocessor_workspaces = preprocessor_workspace_configs(roots, workspaces, efun_names);
    database.set_type_checking_enabled(type_checking_enabled);
    database.set_diagnostic_preferences(
        unused_global_var_check_enabled,
        unused_parameter_check_enabled,
        enforce_local_variable_declaration_at_block_start,
    );
    database.set_search_efun_definition_in_inheritance_chain(
        search_efun_definition_in_inheritance_chain,
    );
    database.set_predefined_macros(definitions.clone());
    apply_workspace_resolution(database, workspaces);
    IndexInputs {
        roots: roots.iter().map(PathBuf::from).collect(),
        definitions,
        workspaces: preprocessor_workspaces,
    }
}

fn preprocessor_workspace_configs(
    roots: &[String],
    workspaces: &[WorkspaceConfigSnapshot],
    efun_names: &[String],
) -> Vec<WorkspacePreprocessorConfig> {
    roots
        .iter()
        .enumerate()
        .map(|(index, root)| {
            let resolved = workspaces
                .get(index)
                .and_then(|workspace| workspace.resolved_config.as_ref());
            WorkspacePreprocessorConfig {
                root: PathBuf::from(root),
                restrict_to_root: false,
                include_directories: resolved
                    .map(|config| {
                        config
                            .include_directories
                            .iter()
                            .map(PathBuf::from)
                            .collect()
                    })
                    .unwrap_or_default(),
                global_include_file: resolved.and_then(|config| config.global_include_file.clone()),
                efun_names: efun_names.to_vec(),
            }
        })
        .collect()
}

fn apply_workspace_resolution(
    database: &mut AnalysisDatabase,
    workspaces: &[WorkspaceConfigSnapshot],
) {
    let global_includes = workspaces
        .iter()
        .filter_map(|workspace| workspace.resolved_config.as_ref())
        .filter_map(|config| config.global_include_file.clone())
        .map(|path| path.trim_matches(['<', '>', '"']).to_owned())
        .collect();
    let include_directories = workspaces
        .iter()
        .filter_map(|workspace| workspace.resolved_config.as_ref())
        .flat_map(|config| config.include_directories.iter().cloned())
        .collect();
    let simulated_efun_files = workspaces
        .iter()
        .filter_map(|workspace| workspace.resolved_config.as_ref())
        .filter_map(|config| config.simulated_efun_file.clone())
        .collect();
    let mut instance_resolution_functions = HashMap::<String, Vec<String>>::new();
    for workspace in workspaces {
        for (name, paths) in &workspace.instance_resolution_functions {
            let targets = instance_resolution_functions
                .entry(name.clone())
                .or_default();
            for path in paths {
                if !targets.contains(path) {
                    targets.push(path.clone());
                }
            }
        }
    }
    database.set_workspace_resolution(
        global_includes,
        include_directories,
        instance_resolution_functions,
    );
    database.set_simulated_efun_files(simulated_efun_files);
}

/// Query a borrowed resident index. Adapters own coordinate conversion and wire formatting.
pub struct WorkspaceQueries<'a> {
    database: &'a mut AnalysisDatabase,
}

impl<'a> WorkspaceQueries<'a> {
    pub fn new(database: &'a mut AnalysisDatabase) -> Self {
        Self { database }
    }

    pub fn definition(&mut self, uri: &str, position: Position) -> Vec<Location> {
        self.definition_lookup(uri, position).0
    }

    pub fn definition_lookup(
        &mut self,
        uri: &str,
        position: Position,
    ) -> (Vec<Location>, lpc_analysis::DefinitionOrigin) {
        self.database.definition_lookup(uri, position)
    }

    pub fn references(
        &mut self,
        uri: &str,
        position: Position,
        include_declaration: bool,
    ) -> Vec<Location> {
        self.database.references(uri, position, include_declaration)
    }

    pub fn hover(&mut self, uri: &str, position: Position) -> Option<HoverResult> {
        self.database.hover(uri, position)
    }

    pub fn workspace_symbols(&mut self, query: &str) -> Vec<WorkspaceSymbol> {
        self.database.workspace_symbols(query)
    }

    pub fn diagnostics(&mut self, uri: &str) -> Vec<Diagnostic> {
        self.database.diagnostics(uri)
    }

    pub fn workspace_diagnostics(&mut self, uri_prefix: &str) -> Vec<WorkspaceDiagnosticsEntry> {
        self.database.workspace_diagnostics(uri_prefix)
    }
}

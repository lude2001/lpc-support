use std::{
    collections::{BTreeMap, HashMap, HashSet, hash_map::DefaultHasher},
    env, fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
    thread,
    time::{Instant, UNIX_EPOCH},
};

use lpc_analysis::AnalysisDatabase;
use serde::{Deserialize, Serialize};
use tree_sitter::Parser;
use url::Url;

use crate::project_preprocessor::{ProjectPreprocessor, WorkspacePreprocessorConfig};

const MAX_SOURCE_BYTES: u64 = 8 * 1024 * 1024;
const WORKSPACE_INDEX_CACHE_SCHEMA_VERSION: u32 = 4;
const WORKSPACE_INDEX_CACHE_ROOT_ENV: &str = "LPC_INDEX_CACHE_ROOT";
const WORKSPACE_INDEX_CACHE_VERSION_ENV: &str = "LPC_INDEX_CACHE_VERSION";

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceIndexResult {
    pub status: &'static str,
    pub total_files: usize,
    pub indexed_files: usize,
    pub cached_files: usize,
    pub skipped_files: usize,
    pub failed_files: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct CachedFileStamp {
    length: u64,
    modified_nanos: u64,
    content: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceIndexCacheManifest {
    schema_version: u32,
    analysis_digest: u64,
    configuration_fingerprint: String,
    files: BTreeMap<String, CachedFileStamp>,
}

struct WorkspaceIndexCachePaths {
    manifest: PathBuf,
    analysis: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IndexOutcome {
    Indexed,
    Skipped,
    Failed,
}

struct IndexOptions {
    open_headers: Vec<(PathBuf, String)>,
    restore_cache: bool,
}

#[derive(Debug, Clone, Default)]
pub struct WorkspaceIndexController {
    generation: Arc<AtomicU64>,
    definitions: Arc<Mutex<Vec<(String, String)>>>,
    workspaces: Arc<Mutex<Vec<WorkspacePreprocessorConfig>>>,
    update_sequences: Arc<Mutex<HashMap<String, u64>>>,
    update_lock: Arc<Mutex<()>>,
}

impl WorkspaceIndexController {
    pub fn start<F>(
        &self,
        roots: Vec<PathBuf>,
        definitions: Vec<(String, String)>,
        workspaces: Vec<WorkspacePreprocessorConfig>,
        open_headers: Vec<(PathBuf, String)>,
        analysis: Arc<Mutex<AnalysisDatabase>>,
        on_complete: F,
    ) where
        F: FnOnce(WorkspaceIndexResult) + Send + 'static,
    {
        if let Ok(mut current) = self.definitions.lock() {
            current.clone_from(&definitions);
        }
        if let Ok(mut current) = self.workspaces.lock() {
            current.clone_from(&workspaces);
        }
        let generation = self.generation.fetch_add(1, Ordering::AcqRel) + 1;
        let generation_counter = Arc::clone(&self.generation);
        let update_lock = Arc::clone(&self.update_lock);
        thread::Builder::new()
            .name("lpc-workspace-index".to_owned())
            .spawn(move || {
                let Ok(_guard) = update_lock.lock() else {
                    return;
                };
                if generation_counter.load(Ordering::Acquire) != generation {
                    return;
                }
                if let Ok(mut database) = analysis.lock() {
                    database.clear_indexed();
                }
                let result = index_roots(
                    roots,
                    definitions,
                    workspaces,
                    analysis,
                    generation_counter,
                    generation,
                    IndexOptions {
                        open_headers,
                        restore_cache: true,
                    },
                );
                on_complete(result);
            })
            .expect("failed to start LPC workspace index thread");
    }

    pub fn rebuild(
        &self,
        roots: Vec<PathBuf>,
        definitions: Vec<(String, String)>,
        workspaces: Vec<WorkspacePreprocessorConfig>,
        open_headers: Vec<(PathBuf, String)>,
        analysis: Arc<Mutex<AnalysisDatabase>>,
    ) -> WorkspaceIndexResult {
        if let Ok(mut current) = self.definitions.lock() {
            current.clone_from(&definitions);
        }
        if let Ok(mut current) = self.workspaces.lock() {
            current.clone_from(&workspaces);
        }
        let generation = self.generation.fetch_add(1, Ordering::AcqRel) + 1;
        let _guard = self
            .update_lock
            .lock()
            .expect("workspace index lock poisoned");
        if let Ok(mut database) = analysis.lock() {
            database.clear_indexed();
        }
        index_roots(
            roots,
            definitions,
            workspaces,
            analysis,
            Arc::clone(&self.generation),
            generation,
            IndexOptions {
                open_headers,
                restore_cache: false,
            },
        )
    }

    pub fn update_uri<F>(
        &self,
        uri: String,
        open_headers: Vec<(PathBuf, String)>,
        analysis: Arc<Mutex<AnalysisDatabase>>,
        on_complete: F,
    ) where
        F: FnOnce(Vec<String>) + Send + 'static,
    {
        let generation = self.generation.load(Ordering::Acquire);
        let generation_counter = Arc::clone(&self.generation);
        let sequence = {
            let mut sequences = self
                .update_sequences
                .lock()
                .expect("update sequences lock poisoned");
            let next = sequences.entry(uri.clone()).or_default();
            *next += 1;
            *next
        };
        let sequences = Arc::clone(&self.update_sequences);
        let update_lock = Arc::clone(&self.update_lock);
        let definitions = self
            .definitions
            .lock()
            .map_or_else(|_| Vec::new(), |current| current.clone());
        let workspaces = self
            .workspaces
            .lock()
            .map_or_else(|_| Vec::new(), |current| current.clone());
        thread::Builder::new()
            .name("lpc-workspace-file-update".to_owned())
            .spawn(move || {
                let Ok(_guard) = update_lock.lock() else {
                    return;
                };
                if generation_counter.load(Ordering::Acquire) != generation {
                    return;
                }
                if sequences
                    .lock()
                    .ok()
                    .and_then(|current| current.get(&uri).copied())
                    != Some(sequence)
                {
                    return;
                }
                let Ok(url) = Url::parse(&uri) else { return };
                let Ok(path) = url.to_file_path() else { return };
                let dependents = analysis
                    .lock()
                    .map_or_else(|_| Vec::new(), |mut database| database.dependent_uris(&uri));
                let mut preprocessor = ProjectPreprocessor::default();
                preprocessor.configure(definitions, workspaces);
                for (path, source) in open_headers {
                    preprocessor.set_open_header(&path, &source);
                }
                if !path.exists() {
                    if let Ok(mut database) = analysis.lock() {
                        database.remove_indexed(&uri);
                        // VS Code percent-encodes a Windows drive's colon in watcher URIs,
                        // while Url::from_file_path uses a literal colon for indexed files.
                        if let Some(indexed_uri) = source_file_uri(&path) {
                            database.remove_indexed(&indexed_uri);
                        }
                    }
                } else {
                    index_file(&path, &mut preprocessor, &analysis);
                }
                for dependent_uri in &dependents {
                    if generation_counter.load(Ordering::Acquire) != generation {
                        return;
                    }
                    let Ok(dependent_url) = Url::parse(dependent_uri) else {
                        continue;
                    };
                    let Ok(dependent_path) = dependent_url.to_file_path() else {
                        continue;
                    };
                    if dependent_path.is_file() {
                        index_file(&dependent_path, &mut preprocessor, &analysis);
                    }
                }
                if generation_counter.load(Ordering::Acquire) == generation {
                    let mut affected = vec![uri];
                    affected.extend(dependents);
                    on_complete(affected);
                }
            })
            .expect("failed to start LPC workspace file update thread");
    }

    pub fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
    }
}

/// A cancelled first query discards its private database. Never share a writable
/// LSP cache or load editor overlays in the saved-file process.
pub(crate) fn index_saved_project(
    mut inputs: crate::workspace::IndexInputs,
    analysis: Arc<Mutex<AnalysisDatabase>>,
    cancelled: Arc<AtomicU64>,
    cache: Option<PathBuf>,
) -> WorkspaceIndexResult {
    for workspace in &mut inputs.workspaces {
        workspace.restrict_to_root = true;
    }
    index_roots_with_cache(
        inputs.roots,
        inputs.definitions,
        inputs.workspaces,
        analysis,
        cancelled,
        0,
        IndexOptions {
            open_headers: vec![],
            restore_cache: cache.is_some(),
        },
        cache.map(|directory| WorkspaceIndexCachePaths {
            manifest: directory.join("manifest.json"),
            analysis: directory.join("analysis.json"),
        }),
    )
}

fn index_roots(
    roots: Vec<PathBuf>,
    definitions: Vec<(String, String)>,
    workspaces: Vec<WorkspacePreprocessorConfig>,
    analysis: Arc<Mutex<AnalysisDatabase>>,
    generation_counter: Arc<AtomicU64>,
    generation: u64,
    options: IndexOptions,
) -> WorkspaceIndexResult {
    let cache_paths = workspace_cache_paths(&roots);
    index_roots_with_cache(
        roots,
        definitions,
        workspaces,
        analysis,
        generation_counter,
        generation,
        options,
        cache_paths,
    )
}

#[allow(clippy::too_many_arguments)]
fn index_roots_with_cache(
    roots: Vec<PathBuf>,
    definitions: Vec<(String, String)>,
    workspaces: Vec<WorkspacePreprocessorConfig>,
    analysis: Arc<Mutex<AnalysisDatabase>>,
    generation_counter: Arc<AtomicU64>,
    generation: u64,
    options: IndexOptions,
    cache_paths: Option<WorkspaceIndexCachePaths>,
) -> WorkspaceIndexResult {
    let started_at = Instant::now();
    let Some(all_files) = source_files_for_generation(&roots, &generation_counter, generation)
    else {
        return WorkspaceIndexResult {
            status: "cancelled",
            duration_ms: started_at.elapsed().as_millis().min(u128::from(u64::MAX)) as u64,
            ..WorkspaceIndexResult::default()
        };
    };
    let configuration_fingerprint = configuration_fingerprint(&definitions, &workspaces);
    let current_stamps = if cache_paths.is_some() {
        file_stamps(&all_files)
    } else {
        BTreeMap::new()
    };
    let can_cache_snapshot =
        options.open_headers.is_empty() && current_stamps.len() == all_files.len();
    let (files, cached_files) = if options.restore_cache && can_cache_snapshot {
        restore_workspace_cache(
            &all_files,
            &current_stamps,
            &configuration_fingerprint,
            cache_paths.as_ref(),
            &analysis,
        )
    } else {
        (all_files.clone(), 0)
    };
    let mut result = WorkspaceIndexResult {
        status: "ready",
        total_files: all_files.len(),
        indexed_files: cached_files,
        cached_files,
        ..WorkspaceIndexResult::default()
    };
    if !files.is_empty() {
        let mut processor = ProjectPreprocessor::default();
        processor.configure(definitions, workspaces);
        for (path, source) in options.open_headers {
            processor.set_open_header(&path, &source);
        }
        let batch = Batch {
            paths: &files,
            next: AtomicUsize::new(0),
            analysis: &analysis,
            counter: &generation_counter,
            generation,
        };
        let workers = thread::available_parallelism()
            .map_or(1, usize::from)
            .div_ceil(2)
            .min(4)
            .min(files.len().div_ceil(128));
        batch.run(processor, workers, &mut result);
    }
    // Do not rewrite a restored snapshot. Skip publication when files changed during indexing.
    if can_cache_snapshot
        && cached_files != all_files.len()
        && result.failed_files == 0
        && result.status == "ready"
        && generation_counter.load(Ordering::Acquire) == generation
        && let Some(cache_paths) = cache_paths.as_ref()
        && current_stamps == file_stamps(&all_files)
    {
        save_workspace_cache(
            cache_paths,
            &configuration_fingerprint,
            &current_stamps,
            &analysis,
        );
    }
    result.duration_ms = started_at.elapsed().as_millis().min(u128::from(u64::MAX)) as u64;
    result
}

struct Batch<'a> {
    paths: &'a [PathBuf],
    next: AtomicUsize,
    analysis: &'a Arc<Mutex<AnalysisDatabase>>,
    counter: &'a AtomicU64,
    generation: u64,
}

impl Batch<'_> {
    fn current(&self) -> bool {
        self.counter.load(Ordering::Acquire) == self.generation
    }

    fn run(
        &self,
        processor: ProjectPreprocessor,
        workers: usize,
        result: &mut WorkspaceIndexResult,
    ) {
        // Each parser owns its preprocessor and include cache. The caller participates,
        // so tiny refreshes and complete cache hits never create background threads.
        thread::scope(|scope| {
            let mut jobs = Vec::new();
            for _ in 1..workers {
                let local = processor.clone();
                if let Ok(job) = thread::Builder::new()
                    .name("lpc-index-worker".into())
                    .spawn_scoped(scope, move || self.consume(local))
                {
                    jobs.push(job);
                }
            }
            let first = self.consume(processor);
            for (indexed, failed) in std::iter::once(first).chain(
                jobs.into_iter()
                    .map(|job| job.join().expect("index worker panicked")),
            ) {
                result.indexed_files += indexed;
                result.failed_files += failed;
            }
        });
        result.skipped_files = result
            .total_files
            .saturating_sub(result.indexed_files + result.failed_files);
        if !self.current() {
            result.status = "cancelled";
        }
    }

    fn consume(&self, mut processor: ProjectPreprocessor) -> (usize, usize) {
        let mut parser = Parser::new();
        let mut indexed = 0;
        let mut failed = 0;
        if parser
            .set_language(&tree_sitter_lpc_support::LANGUAGE.into())
            .is_err()
        {
            return (0, 1);
        }
        while self.current() {
            let i = self.next.fetch_add(1, Ordering::Relaxed);
            let Some(path) = self.paths.get(i) else { break };
            match index_file_with_parser(path, &mut processor, self.analysis, &mut parser, || {
                self.current()
            }) {
                IndexOutcome::Indexed => indexed += 1,
                IndexOutcome::Skipped => {}
                IndexOutcome::Failed => failed += 1,
            }
        }
        (indexed, failed)
    }
}

fn configuration_fingerprint(
    definitions: &[(String, String)],
    workspaces: &[WorkspacePreprocessorConfig],
) -> String {
    // Search order and root confinement affect include resolution.
    let cache_version = env::var(WORKSPACE_INDEX_CACHE_VERSION_ENV)
        .unwrap_or_else(|_| env!("CARGO_PKG_VERSION").to_owned());
    let build = env::current_exe()
        .ok()
        .and_then(|p| p.metadata().ok()?.modified().ok());
    let mut value = format!("server={cache_version};build={build:?};definitions={definitions:?}");
    for workspace in workspaces {
        let include_directories = &workspace.include_directories;
        value.push_str(if workspace.restrict_to_root {
            ";confined"
        } else {
            ";editor"
        });
        let mut efuns = workspace.efun_names.clone();
        efuns.sort();
        value.push_str(&format!(
            ";root={};includes={include_directories:?};efuns={efuns:?};global={:?}",
            workspace.root.to_string_lossy(),
            workspace.global_include_file
        ));
    }
    value
}

fn workspace_cache_paths(roots: &[PathBuf]) -> Option<WorkspaceIndexCachePaths> {
    let cache_root = env::var_os(WORKSPACE_INDEX_CACHE_ROOT_ENV).map(PathBuf::from)?;
    let mut hasher = DefaultHasher::new();
    for root in roots {
        root.to_string_lossy().to_lowercase().hash(&mut hasher);
    }
    let directory = cache_root.join(format!("{:016x}", hasher.finish()));
    Some(WorkspaceIndexCachePaths {
        manifest: directory.join("manifest.json"),
        analysis: directory.join("analysis.json"),
    })
}

fn digest(bytes: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    hasher.write(bytes);
    hasher.finish()
}

fn file_stamps(files: &[PathBuf]) -> BTreeMap<String, CachedFileStamp> {
    // Bound concurrent I/O even when LSP and MCP validate the same large project.
    if files.len() < 512 {
        return stamp_chunk(files);
    }
    thread::scope(|scope| {
        let jobs = files
            .chunks(files.len().div_ceil(4))
            .map(|chunk| scope.spawn(move || stamp_chunk(chunk)))
            .collect::<Vec<_>>();
        jobs.into_iter()
            .flat_map(|job| job.join().unwrap_or_default())
            .collect()
    })
}

fn stamp_chunk(files: &[PathBuf]) -> BTreeMap<String, CachedFileStamp> {
    use std::io::Read;
    let mut buffer = Vec::new();
    files
        .iter()
        .filter_map(|path| {
            let file = fs::File::open(path).ok()?;
            let metadata = file.metadata().ok()?;
            if metadata.len() > MAX_SOURCE_BYTES {
                return None;
            }
            buffer.clear();
            if file
                .take(MAX_SOURCE_BYTES + 1)
                .read_to_end(&mut buffer)
                .ok()? as u64
                != metadata.len()
            {
                return None;
            }
            let modified = metadata.modified().ok()?;
            let modified_nanos = modified
                .duration_since(UNIX_EPOCH)
                .ok()?
                .as_nanos()
                .min(u128::from(u64::MAX)) as u64;
            Some((
                path.to_string_lossy().into_owned(),
                CachedFileStamp {
                    length: metadata.len(),
                    content: digest(&buffer),
                    modified_nanos,
                },
            ))
        })
        .collect()
}

fn restore_workspace_cache(
    all_files: &[PathBuf],
    current_stamps: &BTreeMap<String, CachedFileStamp>,
    configuration_fingerprint: &str,
    cache_paths: Option<&WorkspaceIndexCachePaths>,
    analysis: &Arc<Mutex<AnalysisDatabase>>,
) -> (Vec<PathBuf>, usize) {
    let Some(cache_paths) = cache_paths else {
        return (all_files.to_vec(), 0);
    };
    let Ok(manifest_bytes) = fs::read(&cache_paths.manifest) else {
        return (all_files.to_vec(), 0);
    };
    let Ok(manifest) = serde_json::from_slice::<WorkspaceIndexCacheManifest>(&manifest_bytes)
    else {
        return (all_files.to_vec(), 0);
    };
    if manifest.schema_version != WORKSPACE_INDEX_CACHE_SCHEMA_VERSION
        || manifest.configuration_fingerprint != configuration_fingerprint
        || !header_stamps_match(&manifest.files, current_stamps)
        || current_stamps
            .keys()
            .any(|path| !manifest.files.contains_key(path))
    {
        return (all_files.to_vec(), 0);
    }
    let Ok(cache_bytes) = fs::read(&cache_paths.analysis) else {
        return (all_files.to_vec(), 0);
    };
    // A torn or mismatched pair must never import another project's semantic facts.
    if manifest.analysis_digest != digest(&cache_bytes) {
        return (all_files.to_vec(), 0);
    }
    let Ok(imported_uris) = analysis
        .lock()
        .map_err(|_| ())
        .and_then(|mut database| database.import_indexed_cache(&cache_bytes).map_err(|_| ()))
    else {
        return (all_files.to_vec(), 0);
    };

    let mut dependent_paths = HashSet::new();
    if let Ok(mut database) = analysis.lock() {
        for path in all_files {
            let path_key = path.to_string_lossy();
            if manifest.files.get(path_key.as_ref()) == current_stamps.get(path_key.as_ref()) {
                continue;
            }
            if let Some(uri) = source_file_uri(path) {
                dependent_paths.extend(
                    database
                        .dependent_uris(&uri)
                        .into_iter()
                        .filter_map(|dependent| Url::parse(&dependent).ok()?.to_file_path().ok()),
                );
            }
        }
        for old_path in manifest.files.keys() {
            if current_stamps.contains_key(old_path) {
                continue;
            }
            if let Some(uri) = source_file_uri(Path::new(old_path)) {
                dependent_paths.extend(
                    database
                        .dependent_uris(&uri)
                        .into_iter()
                        .filter_map(|dependent| Url::parse(&dependent).ok()?.to_file_path().ok()),
                );
                database.remove_indexed(&uri);
            }
        }
    }

    let files_to_index = all_files
        .iter()
        .filter(|path| {
            let path_key = path.to_string_lossy();
            let unchanged =
                manifest.files.get(path_key.as_ref()) == current_stamps.get(path_key.as_ref());
            let cached = source_file_uri(path).is_some_and(|uri| imported_uris.contains(&uri));
            !unchanged || !cached || dependent_paths.contains(*path)
        })
        .cloned()
        .collect::<Vec<_>>();
    let cached_files = all_files.len().saturating_sub(files_to_index.len());
    (files_to_index, cached_files)
}

fn header_stamps_match(
    previous: &BTreeMap<String, CachedFileStamp>,
    current: &BTreeMap<String, CachedFileStamp>,
) -> bool {
    let previous_headers = previous
        .iter()
        .filter(|(path, _)| is_header_path(Path::new(path)))
        .collect::<BTreeMap<_, _>>();
    let current_headers = current
        .iter()
        .filter(|(path, _)| is_header_path(Path::new(path)))
        .collect::<BTreeMap<_, _>>();
    previous_headers == current_headers
}

fn save_workspace_cache(
    cache_paths: &WorkspaceIndexCachePaths,
    configuration_fingerprint: &str,
    current_stamps: &BTreeMap<String, CachedFileStamp>,
    analysis: &Arc<Mutex<AnalysisDatabase>>,
) {
    let Some(directory) = cache_paths.manifest.parent() else {
        return;
    };
    let Ok(cache_bytes) = analysis
        .lock()
        .map_err(|_| ())
        .and_then(|database| database.export_indexed_cache().map_err(|_| ()))
    else {
        return;
    };
    let manifest = WorkspaceIndexCacheManifest {
        schema_version: WORKSPACE_INDEX_CACHE_SCHEMA_VERSION,
        analysis_digest: digest(&cache_bytes),
        configuration_fingerprint: configuration_fingerprint.to_owned(),
        files: current_stamps.clone(),
    };
    let Ok(manifest_bytes) = serde_json::to_vec(&manifest) else {
        return;
    };
    if fs::create_dir_all(directory).is_err() {
        return;
    }
    let Ok(lock) = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(directory.join("publish.lock"))
    else {
        return;
    };
    if lock.try_lock().is_err() {
        return;
    }
    if fs::write(&cache_paths.analysis, cache_bytes).is_ok() {
        let _ = fs::write(&cache_paths.manifest, manifest_bytes);
    }
}

fn is_header_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("h"))
}

/// Apply one coalesced watcher batch. Collect reverse edges before mutating
/// the graph, including consumers of previously missing headers.
pub(crate) fn refresh_saved(
    inputs: &crate::workspace::IndexInputs,
    database: AnalysisDatabase,
    mut paths: HashSet<PathBuf>,
    cancel: &AtomicU64,
) -> Option<AnalysisDatabase> {
    let root = inputs.roots.first()?;
    let mut database = database;
    let mut dependents = HashSet::new();
    for path in &paths {
        dependents.extend(database.dependent_uris(&source_file_uri(path)?));
    }
    for uri in dependents {
        let path = Url::parse(&uri).ok()?.to_file_path().ok()?;
        if let Ok(path) = path.canonicalize() {
            paths.insert(path);
        }
    }
    let mut processor = ProjectPreprocessor::default();
    processor.configure(inputs.definitions.clone(), inputs.workspaces.clone());
    let mut parser = Parser::new();
    parser
        .set_language(&tree_sitter_lpc_support::LANGUAGE.into())
        .ok()?;
    let db = Arc::new(Mutex::new(database));
    for path in paths {
        if cancel.load(Ordering::Acquire) != 0 {
            return None;
        }
        let uri = source_file_uri(&path)?;
        db.lock().ok()?.remove_indexed(&uri);
        if !path.is_file() || !path.canonicalize().ok()?.starts_with(root) {
            continue;
        }
        if matches!(
            index_file_with_parser(&path, &mut processor, &db, &mut parser, || cancel
                .load(Ordering::Acquire)
                == 0),
            IndexOutcome::Failed
        ) {
            return None;
        }
    }
    Arc::into_inner(db)?.into_inner().ok()
}

fn index_file(
    path: &Path,
    preprocessor: &mut ProjectPreprocessor,
    analysis: &Arc<Mutex<AnalysisDatabase>>,
) {
    let mut parser = Parser::new();
    if parser
        .set_language(&tree_sitter_lpc_support::LANGUAGE.into())
        .is_ok()
    {
        let _ = index_file_with_parser(path, preprocessor, analysis, &mut parser, || true);
    }
}

fn index_file_with_parser(
    path: &Path,
    preprocessor: &mut ProjectPreprocessor,
    analysis: &Arc<Mutex<AnalysisDatabase>>,
    parser: &mut Parser,
    current: impl Fn() -> bool,
) -> IndexOutcome {
    let Ok(metadata) = fs::metadata(path) else {
        return IndexOutcome::Skipped;
    };
    if metadata.len() > MAX_SOURCE_BYTES {
        return IndexOutcome::Skipped;
    }
    let Ok(source) = fs::read_to_string(path) else {
        return IndexOutcome::Failed;
    };
    let processed = preprocessor.process(Some(path), &source);
    let Some(tree) = parser.parse(&processed.text, None) else {
        return IndexOutcome::Failed;
    };
    let Some(uri) = source_file_uri(path) else {
        return IndexOutcome::Failed;
    };
    let prepared = AnalysisDatabase::prepare_indexed_source(
        &tree,
        &source,
        (
            &processed.macro_directives,
            &processed.initial_definitions,
            &processed.includes,
            &processed.inactive_regions,
        ),
    );
    let Ok(mut database) = analysis.lock() else {
        return IndexOutcome::Failed;
    };
    if !current() {
        return IndexOutcome::Skipped;
    }
    database.publish(&uri, prepared);
    IndexOutcome::Indexed
}

pub(crate) fn source_file_uri(path: &Path) -> Option<String> {
    let uri = Url::from_file_path(path).ok()?.to_string();
    Some(uri.replace('~', "%7E"))
}

fn source_files_for_generation(
    roots: &[PathBuf],
    generation_counter: &AtomicU64,
    generation: u64,
) -> Option<Vec<PathBuf>> {
    let mut files = Vec::new();
    let mut pending: Vec<_> = roots.iter().rev().cloned().collect();
    while let Some(directory) = pending.pop() {
        if generation_counter.load(Ordering::Acquire) != generation {
            return None;
        }
        let Ok(entries) = fs::read_dir(directory) else {
            continue;
        };
        for entry in entries.flatten() {
            if generation_counter.load(Ordering::Acquire) != generation {
                return None;
            }
            let path = entry.path();
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if !ignored_directory(&path) {
                    pending.push(path);
                }
            } else if file_type.is_file() && is_lpc_source(&path) {
                files.push(path);
            }
        }
    }
    files.sort();
    Some(files)
}

pub(crate) fn ignored_directory(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            matches!(
                name.to_ascii_lowercase().as_str(),
                ".git"
                    | ".tmp"
                    | ".venv"
                    | "venv"
                    | "temp"
                    | "node_modules"
                    | "coverage"
                    | "dist"
                    | "out"
                    | "target"
            )
        })
}

pub(crate) fn is_lpc_source(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("c") || extension.eq_ignore_ascii_case("h")
        })
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use lpc_analysis::Position;

    use super::*;

    #[test]
    fn accepts_lpc_sources_and_skips_build_directories() {
        assert!(is_lpc_source(Path::new("daemon.c")));
        assert!(is_lpc_source(Path::new("include.H")));
        assert!(!is_lpc_source(Path::new("package.json")));
        assert!(ignored_directory(Path::new("node_modules")));
        assert!(ignored_directory(Path::new("TARGET")));
    }

    #[test]
    fn source_file_uris_match_vscode_encoding_for_tilde_paths() {
        let path = std::env::temp_dir().join("runner~1").join("caller.c");
        let uri = source_file_uri(&path).unwrap();

        assert!(uri.contains("runner%7E1"));
        assert!(!uri.contains("runner~1"));
    }

    #[test]
    fn cancels_workspace_discovery_before_indexing_stale_generations() {
        let analysis = Arc::new(Mutex::new(AnalysisDatabase::default()));
        let generation = Arc::new(AtomicU64::new(2));
        let result = index_roots(
            vec![std::env::temp_dir()],
            Vec::new(),
            Vec::new(),
            analysis,
            generation,
            1,
            IndexOptions {
                open_headers: Vec::new(),
                restore_cache: false,
            },
        );

        assert_eq!(result.status, "cancelled");
        assert_eq!(result.indexed_files, 0);
    }

    #[test]
    fn controller_cancel_invalidates_the_active_generation() {
        let controller = WorkspaceIndexController::default();
        let before = controller.generation.load(Ordering::Acquire);
        controller.cancel();
        assert_eq!(controller.generation.load(Ordering::Acquire), before + 1);
    }

    #[test]
    fn parallel_and_serial_indexing_publish_equivalent_facts() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("lpc-batch-{unique}"));
        fs::create_dir(&root).unwrap();
        let header = root.join("shared.h");
        fs::write(&header, "#define VALUE 1\n").unwrap();
        let paths = (0..72)
            .map(|n| {
                let path = root.join(format!("test{n}.c"));
                let source = format!(
                    "#include \"shared.h\"\n#ifdef ENABLED\nint fn{n}() {{ return VALUE; }}\n#endif\n"
                );
                fs::write(&path, source).unwrap();
                path
            })
            .collect::<Vec<_>>();
        let mut processor = ProjectPreprocessor::default();
        processor.configure(
            vec![],
            vec![WorkspacePreprocessorConfig {
                root: root.clone(),
                ..Default::default()
            }],
        );
        processor.set_open_header(&header, "#define ENABLED 1\n#define VALUE 2\n");
        let run = |workers| {
            let database = Arc::new(Mutex::new(AnalysisDatabase::default()));
            let counter = AtomicU64::new(1);
            let mut result = WorkspaceIndexResult {
                total_files: paths.len(),
                status: "ready",
                ..Default::default()
            };
            let batch = Batch {
                paths: &paths,
                next: AtomicUsize::new(0),
                counter: &counter,
                generation: 1,
                analysis: &database,
            };
            batch.run(processor.clone(), workers, &mut result);
            assert_eq!(result.indexed_files, paths.len());
            assert_eq!(result.failed_files, 0);
            let mut db = database.lock().unwrap();
            assert_eq!(db.metrics().indexed_file_count, paths.len() as u64);
            // Only the unsaved header defines ENABLED.
            assert_eq!(db.workspace_symbols("fn").len(), paths.len());
            serde_json::from_slice::<serde_json::Value>(&db.export_indexed_cache().unwrap())
                .unwrap()
        };
        let serial = run(1);
        assert_eq!(serial, run(4));
        // A cancelled generation may finish extraction but cannot publish it.
        let database = Arc::new(Mutex::new(AnalysisDatabase::default()));
        let mut parser = Parser::new();
        parser
            .set_language(&tree_sitter_lpc_support::LANGUAGE.into())
            .unwrap();
        assert_eq!(
            index_file_with_parser(&paths[0], &mut processor, &database, &mut parser, || false),
            IndexOutcome::Skipped
        );
        assert_eq!(database.lock().unwrap().metrics().snapshot_build_count, 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn background_index_reports_completion() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("lpc-index-ready-{unique}"));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("ready.c"), "int ready() { return 1; }\n").unwrap();

        let controller = WorkspaceIndexController::default();
        let analysis = Arc::new(Mutex::new(AnalysisDatabase::default()));
        let (sender, receiver) = std::sync::mpsc::channel();
        controller.start(
            vec![root.clone()],
            Vec::new(),
            vec![WorkspacePreprocessorConfig {
                root: root.clone(),
                ..WorkspacePreprocessorConfig::default()
            }],
            Vec::new(),
            analysis,
            move |result| sender.send(result).unwrap(),
        );

        let result = receiver.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(result.status, "ready");
        assert_eq!(result.indexed_files, 1);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn restores_unchanged_files_and_invalidates_conservatively() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("lpc-index-cache-{unique}"));
        fs::create_dir_all(&root).unwrap();
        let header_path = root.join("shared.h");
        let included_path = root.join("included.c");
        let standalone_path = root.join("standalone.c");
        let source_path = root.join("caller.c");
        fs::write(&header_path, "#define VALUE 1\n").unwrap();
        fs::write(&included_path, "int included() { return VALUE; }\n").unwrap();
        fs::write(
            &standalone_path,
            "int standalone() { int unused = 1; return 1; }\n",
        )
        .unwrap();
        fs::write(
            &source_path,
            "#include \"shared.h\"\n#include \"included.c\"\nint caller() { return VALUE; }\n",
        )
        .unwrap();

        let roots = vec![root.clone()];
        let workspaces = vec![WorkspacePreprocessorConfig {
            root: root.clone(),
            ..WorkspacePreprocessorConfig::default()
        }];
        let files = source_files_for_generation(&roots, &AtomicU64::new(1), 1).unwrap();
        let stamps = file_stamps(&files);
        let fingerprint = configuration_fingerprint(&[], &workspaces);
        let cache_paths = WorkspaceIndexCachePaths {
            manifest: root.join("cache/manifest.json"),
            analysis: root.join("cache/analysis.json"),
        };
        let initial_analysis = Arc::new(Mutex::new(AnalysisDatabase::default()));
        initial_analysis
            .lock()
            .unwrap()
            .set_locale(lpc_analysis::Locale::ZhCn);
        let initial_result = index_roots(
            roots.clone(),
            Vec::new(),
            workspaces.clone(),
            Arc::clone(&initial_analysis),
            Arc::new(AtomicU64::new(1)),
            1,
            IndexOptions {
                open_headers: Vec::new(),
                restore_cache: false,
            },
        );
        assert_eq!(initial_result.indexed_files, 4);
        let standalone_uri = url::Url::from_file_path(&standalone_path)
            .unwrap()
            .to_string();
        let chinese_diagnostics = initial_analysis
            .lock()
            .unwrap()
            .diagnostics(&standalone_uri);
        assert!(
            chinese_diagnostics
                .iter()
                .any(|diagnostic| diagnostic.code == "unusedVar"
                    && diagnostic.message.contains("未被使用"))
        );
        save_workspace_cache(&cache_paths, &fingerprint, &stamps, &initial_analysis);

        let original = fs::read(&cache_paths.analysis).unwrap();
        fs::write(&cache_paths.analysis, b"{}").unwrap();
        let fresh = Arc::new(Mutex::new(AnalysisDatabase::default()));
        assert_eq!(
            restore_workspace_cache(&files, &stamps, &fingerprint, Some(&cache_paths), &fresh).1,
            0
        );
        fs::write(&cache_paths.analysis, original).unwrap();
        let mut other = workspaces.clone();
        other[0].restrict_to_root = true;
        assert_eq!(
            restore_workspace_cache(
                &files,
                &stamps,
                &configuration_fingerprint(&[], &other),
                Some(&cache_paths),
                &fresh
            )
            .1,
            0
        );
        let restored_analysis = Arc::new(Mutex::new(AnalysisDatabase::default()));
        let (unchanged, cached_files) = restore_workspace_cache(
            &files,
            &stamps,
            &fingerprint,
            Some(&cache_paths),
            &restored_analysis,
        );
        assert!(unchanged.is_empty());
        assert_eq!(cached_files, 4);
        let mut restored = restored_analysis.lock().unwrap();
        assert_eq!(restored.locale(), lpc_analysis::Locale::En);
        let english_diagnostics = restored.diagnostics(&standalone_uri);
        assert_eq!(
            chinese_diagnostics
                .iter()
                .map(|diagnostic| (
                    diagnostic.range,
                    diagnostic.severity,
                    diagnostic.code,
                    diagnostic.source
                ))
                .collect::<Vec<_>>(),
            english_diagnostics
                .iter()
                .map(|diagnostic| (
                    diagnostic.range,
                    diagnostic.severity,
                    diagnostic.code,
                    diagnostic.source
                ))
                .collect::<Vec<_>>()
        );
        assert!(
            english_diagnostics
                .iter()
                .zip(&chinese_diagnostics)
                .any(|(english, chinese)| english.message != chinese.message)
        );
        drop(restored);

        let manifest_bytes = fs::read(&cache_paths.manifest).unwrap();
        let mut previous_manifest: serde_json::Value =
            serde_json::from_slice(&manifest_bytes).unwrap();
        previous_manifest["schemaVersion"] =
            serde_json::json!(WORKSPACE_INDEX_CACHE_SCHEMA_VERSION - 1);
        fs::write(
            &cache_paths.manifest,
            serde_json::to_vec(&previous_manifest).unwrap(),
        )
        .unwrap();
        let (files_to_reindex, cached_files) = restore_workspace_cache(
            &files,
            &stamps,
            &fingerprint,
            Some(&cache_paths),
            &Arc::new(Mutex::new(AnalysisDatabase::default())),
        );
        assert_eq!(files_to_reindex.len(), files.len());
        assert_eq!(cached_files, 0);
        fs::write(&cache_paths.manifest, manifest_bytes).unwrap();

        // Editors and sync tools can preserve mtime even when the bytes changed.
        let previous = fs::metadata(&standalone_path).unwrap().modified().unwrap();
        let text = fs::read_to_string(&standalone_path).unwrap();
        fs::write(&standalone_path, text.replace("return 1", "return 2")).unwrap();
        fs::File::options()
            .write(true)
            .open(&standalone_path)
            .unwrap()
            .set_modified(previous)
            .unwrap();
        let updated = file_stamps(&files);
        let key = standalone_path.to_string_lossy();
        assert_eq!(updated[key.as_ref()].length, stamps[key.as_ref()].length);
        assert_eq!(
            updated[key.as_ref()].modified_nanos,
            stamps[key.as_ref()].modified_nanos
        );
        assert_ne!(updated[key.as_ref()].content, stamps[key.as_ref()].content);

        fs::write(&standalone_path, "int standalone() { return 12; }\n").unwrap();
        let changed_source_stamps = file_stamps(&files);
        let (changed_source, cached_files) = restore_workspace_cache(
            &files,
            &changed_source_stamps,
            &fingerprint,
            Some(&cache_paths),
            &Arc::new(Mutex::new(AnalysisDatabase::default())),
        );
        assert_eq!(changed_source, vec![standalone_path.clone()]);
        assert_eq!(cached_files, 3);

        fs::write(&included_path, "int included() { return VALUE + 2; }\n").unwrap();
        let changed_include_stamps = file_stamps(&files);
        let (changed_include, cached_files) = restore_workspace_cache(
            &files,
            &changed_include_stamps,
            &fingerprint,
            Some(&cache_paths),
            &Arc::new(Mutex::new(AnalysisDatabase::default())),
        );
        assert_eq!(
            changed_include.into_iter().collect::<HashSet<_>>(),
            HashSet::from([
                included_path.clone(),
                source_path.clone(),
                standalone_path.clone()
            ])
        );
        assert_eq!(cached_files, 1);

        fs::write(&header_path, "#define VALUE 22\n").unwrap();
        let changed_header_stamps = file_stamps(&files);
        let (changed_header, cached_files) = restore_workspace_cache(
            &files,
            &changed_header_stamps,
            &fingerprint,
            Some(&cache_paths),
            &Arc::new(Mutex::new(AnalysisDatabase::default())),
        );
        assert_eq!(changed_header.len(), 4);
        assert_eq!(cached_files, 0);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn queries_saved_a2_fixture_without_open_documents_or_snapshot_rebuilds() {
        use crate::workspace::{WorkspaceQueries, configure_workspace};

        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .ancestors()
            .nth(3)
            .unwrap()
            .join("test/ai-query");
        let config = serde_json::from_value(serde_json::json!({
            "resolvedConfig": { "simulatedEfunFile": "/simul_efun" }
        }))
        .unwrap();
        let mut database = AnalysisDatabase::default();
        let inputs = configure_workspace(
            &mut database,
            &[root.to_str().unwrap().to_owned()],
            &[config],
            &[],
        );
        let analysis = Arc::new(Mutex::new(database));
        let result = WorkspaceIndexController::default().rebuild(
            inputs.roots,
            inputs.definitions,
            inputs.workspaces,
            vec![],
            Arc::clone(&analysis),
        );
        assert_eq!(result.status, "ready");
        assert_eq!(result.indexed_files, 5);
        let mut database = analysis.lock().unwrap();
        let builds = database.metrics().snapshot_build_count;
        let uri = |name| source_file_uri(&root.join(name)).unwrap();
        let player = uri("player.c");
        let call = Position {
            line: 5,
            character: 25,
        };
        for _ in 0..2 {
            let mut queries = WorkspaceQueries::new(&mut database);
            let definitions = queries.definition(&player, call);
            assert_eq!(definitions.len(), 1);
            assert_eq!(definitions[0].uri, uri("base.c"));
            assert_eq!(queries.references(&player, call, false).len(), 1);
            assert!(
                queries
                    .hover(&player, call)
                    .unwrap()
                    .contents
                    .contains("恢复期限")
            );
            assert_eq!(queries.workspace_symbols("priority").len(), 2);
            assert!(queries.diagnostics(&player).is_empty());
            let errors = queries.workspace_diagnostics("");
            assert_eq!(errors.len(), 1);
            assert_eq!(errors[0].uri, uri("broken.c"));
            assert_eq!(errors[0].diagnostics[0].code, "syntax-error");
        }
        assert_eq!(database.metrics().snapshot_build_count, builds);
    }

    #[test]
    fn indexes_cross_file_definitions_without_query_time_scanning() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("lpc-index-{unique}"));
        fs::create_dir_all(&root).unwrap();
        let definition_path = root.join("helper.c");
        let caller_path = root.join("caller.c");
        fs::write(&definition_path, "int helper() { return 1; }\n").unwrap();
        fs::write(&caller_path, "int caller() { return helper(); }\n").unwrap();

        let analysis = Arc::new(Mutex::new(AnalysisDatabase::default()));
        let generation = Arc::new(AtomicU64::new(1));
        index_roots(
            vec![root.clone()],
            Vec::new(),
            vec![WorkspacePreprocessorConfig {
                root: root.clone(),
                ..WorkspacePreprocessorConfig::default()
            }],
            Arc::clone(&analysis),
            generation,
            1,
            IndexOptions {
                open_headers: Vec::new(),
                restore_cache: false,
            },
        );

        let caller_uri = source_file_uri(&caller_path).unwrap();
        let definitions = analysis.lock().unwrap().definition(
            &caller_uri,
            Position {
                line: 0,
                character: 23,
            },
        );
        assert_eq!(definitions.len(), 1);
        assert!(definitions[0].uri.ends_with("helper.c"));
        assert_eq!(analysis.lock().unwrap().metrics().indexed_file_count, 2);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn full_rebuild_uses_open_header_content_for_closed_consumers() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("lpc-open-header-{unique}"));
        fs::create_dir_all(&root).unwrap();
        let header = root.join("feature.h");
        let caller = root.join("caller.c");
        fs::write(&header, "#define FEATURE 0\n").unwrap();
        fs::write(&caller, "#include \"feature.h\"\n#if FEATURE\nint enabled() {}\n#else\nint disabled() {}\n#endif\n").unwrap();
        let analysis = Arc::new(Mutex::new(AnalysisDatabase::default()));
        let result = index_roots(
            vec![root.clone()],
            Vec::new(),
            vec![WorkspacePreprocessorConfig {
                root: root.clone(),
                ..Default::default()
            }],
            Arc::clone(&analysis),
            Arc::new(AtomicU64::new(1)),
            1,
            IndexOptions {
                open_headers: vec![(header, "#define FEATURE 1\n".to_owned())],
                restore_cache: true,
            },
        );
        assert_eq!(result.status, "ready");
        let uri = source_file_uri(&caller).unwrap();
        let lookup = analysis
            .lock()
            .unwrap()
            .function_documentation_lookup(&uri)
            .unwrap();
        assert_eq!(lookup.current_file.entries[0].name, "enabled");
        fs::remove_dir_all(root).unwrap();
    }
}

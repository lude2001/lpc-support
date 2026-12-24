use crate::workspace_index::ignored_directory;
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

#[derive(Default)]
pub(super) struct Changes {
    pub rebuild: bool,
    pub paths: HashSet<PathBuf>,
}

pub(super) struct Monitor {
    _watcher: RecommendedWatcher,
    changes: Arc<Mutex<Changes>>,
}

impl Monitor {
    pub fn start(root: &Path) -> notify::Result<Self> {
        let changes = Arc::new(Mutex::new(Changes::default()));
        let pending = changes.clone();
        let base = root.to_owned();
        let mut watcher = RecommendedWatcher::new(
            move |event: notify::Result<Event>| {
                let mut batch = pending.lock().unwrap();
                let Ok(event) = event else {
                    batch.rebuild = true;
                    return;
                };
                if event.need_rescan() {
                    batch.rebuild = true;
                }
                if batch.rebuild || matches!(event.kind, EventKind::Access(_)) {
                    return;
                }
                for path in event.paths {
                    let Ok(relative) = path.strip_prefix(&base) else {
                        batch.rebuild = true;
                        break;
                    };
                    if relative.ancestors().any(ignored_directory) {
                        continue;
                    }
                    if batch.paths.len() >= 1024 || relative.as_os_str().is_empty() {
                        batch.rebuild = true;
                        break;
                    }
                    // Windows reports directory metadata touches during enumeration.
                    // Child writes have their own events; only structural changes matter.
                    if path.is_dir()
                        && matches!(event.kind, EventKind::Modify(kind)
                        if !matches!(kind, notify::event::ModifyKind::Name(_)))
                    {
                        continue;
                    }
                    batch.paths.insert(path);
                }
            },
            Config::default().with_follow_symlinks(false),
        )?;
        watcher.watch(root, RecursiveMode::Recursive)?;
        Ok(Self {
            _watcher: watcher,
            changes,
        })
    }

    pub fn take(&self) -> Changes {
        std::mem::take(&mut *self.changes.lock().unwrap())
    }
}

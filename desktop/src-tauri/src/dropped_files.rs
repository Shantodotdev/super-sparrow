//! Files dragged onto the app from the desktop. The Linux webview tells the page where a dropped
//! file is but not what it holds, so the app notes the files of each drag itself and lets the page
//! read those, and only those, for a short while.

use std::io::Read;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::State;
use tauri::ipc::Response;

/// How long after a drag its files can still be read.
const READABLE_FOR: Duration = Duration::from_secs(120);
/// The largest dropped file the app reads into memory; the server takes larger videos, which
/// "Add files" uploads without reading them whole.
const MAX_FILE_BYTES: u64 = 100_000_000;

/// The files of the latest drag over a window, and when it was seen.
#[derive(Default)]
pub struct DroppedFiles(Mutex<Option<(Instant, Vec<PathBuf>)>>);

impl DroppedFiles {
    fn record(&self, paths: Vec<PathBuf>) {
        if let Ok(mut latest) = self.0.lock() {
            *latest = Some((Instant::now(), paths));
        }
    }

    /// The files of the latest drag, if it was recent enough to read.
    fn recent(&self) -> Vec<PathBuf> {
        match self.0.lock().as_deref() {
            Ok(Some((seen, paths))) if seen.elapsed() <= READABLE_FOR => paths.clone(),
            _ => Vec::new(),
        }
    }
}

/// A dropped file as the page sees it.
#[derive(Serialize)]
pub struct DroppedFile {
    path: String,
    name: String,
    size: u64,
}

/// Notes the local files of every drag over the window's webview.
#[cfg(target_os = "linux")]
pub fn watch(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use gtk::prelude::WidgetExt;
    use tauri::Manager;

    let app = window.app_handle().clone();
    window.with_webview(move |webview| {
        webview
            .inner()
            .connect_drag_data_received(move |_, _, _, _, data, _, _| {
                let paths: Vec<PathBuf> = data
                    .uris()
                    .iter()
                    .filter_map(|uri| url::Url::parse(uri).ok()?.to_file_path().ok())
                    .collect();
                if !paths.is_empty() {
                    app.state::<DroppedFiles>().record(paths);
                }
            });
    })
}

/// Lists the regular files of the latest drag, or nothing when there was none recently.
#[tauri::command]
pub fn dropped_files(state: State<'_, DroppedFiles>) -> Vec<DroppedFile> {
    state
        .recent()
        .into_iter()
        .filter_map(|path| {
            let metadata = std::fs::metadata(&path)
                .ok()
                .filter(|meta| meta.is_file())?;
            Some(DroppedFile {
                name: path.file_name()?.to_string_lossy().into_owned(),
                path: path.to_str()?.to_string(),
                size: metadata.len(),
            })
        })
        .collect()
}

/// Returns the bytes of one file of the latest drag. Any other path is refused.
#[tauri::command]
pub async fn read_dropped_file(
    path: String,
    state: State<'_, DroppedFiles>,
) -> Result<Response, String> {
    let path = PathBuf::from(path);
    if !state.recent().contains(&path) {
        return Err("that file was not dropped on the app".into());
    }

    let bytes = tauri::async_runtime::spawn_blocking(move || read_file(&path))
        .await
        .map_err(|error| error.to_string())??;
    Ok(Response::new(bytes))
}

/// Rejects special files before opening and enforces the limit even if the file grows.
fn read_file(path: &std::path::Path) -> Result<Vec<u8>, String> {
    if !path.is_file() {
        return Err("only regular files can be attached".into());
    }
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("only regular files can be attached".into());
    }

    let too_large = || {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        format!("{name} is over 100 MB. Use Add files to attach it.")
    };
    if metadata.len() > MAX_FILE_BYTES {
        return Err(too_large());
    }

    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(too_large());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_regular_files_but_rejects_directories() {
        let path = std::path::Path::new("Cargo.toml");
        assert_eq!(read_file(path).unwrap(), include_bytes!("../Cargo.toml"));
        assert!(read_file(std::path::Path::new(".")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_devices_even_when_their_size_is_zero() {
        assert!(read_file(std::path::Path::new("/dev/null")).is_err());
    }
}

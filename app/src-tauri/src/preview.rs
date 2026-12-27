//! The preview: a small picture of a new capture in the corner of the
//! screen (D120). Click it to open the capture, or copy or delete it there.
//! It goes away by itself after a few seconds.
//!
//! Wayland apps can't place their own windows, so this needs a compositor
//! that does it: niri with the rule in `pinakin.kdl`. Elsewhere the capture
//! is announced in a notification that shows the picture (`desktop.rs`).

use std::path::PathBuf;
use std::time::Duration;

use pinakin_app::shortcuts::{self, Compositor, PREVIEW_TITLE};
use pinakin_app::{Result, UiError, hiding};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{AppState, desktop, lock};

const LABEL: &str = "preview";
const SIZE: (f64, f64) = (304.0, 252.0);

/// How long the page may take to load the picture.
const READY: Duration = Duration::from_secs(4);

/// A new capture, as its preview or notification tells it.
#[derive(Debug, Clone, Serialize)]
pub struct Saved {
    pub title: String,
    pub detail: String,
    pub path: PathBuf,
}

/// The preview that is on screen, or about to be.
#[derive(Default)]
pub struct Preview {
    shown: std::sync::Mutex<Option<Saved>>,
    /// Held while a preview opens, so two captures don't both make a window.
    turn: tokio::sync::Mutex<()>,
    /// The page has the picture.
    ready: tokio::sync::Notify,
}

/// Whether this desktop puts the preview window in the corner.
fn has_a_place() -> bool {
    let env = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
    let compositor = shortcuts::detect(
        env("XDG_CURRENT_DESKTOP").as_deref(),
        env("NIRI_SOCKET").is_some(),
        env("HYPRLAND_INSTANCE_SIGNATURE").is_some(),
    );
    compositor == Some(Compositor::Niri)
        && shortcuts::niri_config_path().is_some_and(|p| shortcuts::niri_places_preview(&p))
}

/// Shows the preview of `saved`, in place of an earlier one. `false` means
/// this desktop has no place for it, or it didn't load.
pub async fn show(app: &AppHandle, saved: &Saved) -> bool {
    if !has_a_place() {
        return false;
    }
    let state = app.state::<AppState>();
    let _turn = state.preview.turn.lock().await;
    *lock(&state.preview.shown) = Some(saved.clone());
    let opened = match app.get_webview_window(LABEL) {
        Some(w) => w.emit_to(LABEL, "preview-show", ()),
        None => tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::App("preview.html".into()))
            .title(PREVIEW_TITLE)
            // The page asks to be shown once it has the picture.
            .visible(false)
            .inner_size(SIZE.0, SIZE.1)
            .resizable(false)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .build()
            .map(drop),
    };
    if let Err(e) = &opened {
        tracing::warn!(error = %e, "couldn't open the preview");
    }
    let ready = opened.is_ok() && tokio::time::timeout(READY, state.preview.ready.notified()).await.is_ok();
    // Hidden meanwhile, by another capture: nothing more to say.
    if !ready && lock(&state.preview.shown).is_some() {
        close(app);
        return false;
    }
    true
}

/// Takes the preview away. Returns whether there was one.
pub fn close(app: &AppHandle) -> bool {
    let was = lock(&app.state::<AppState>().preview.shown).take().is_some();
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
    was
}

/// Takes the preview away before a capture, so it isn't in the picture.
pub async fn clear_the_screen(app: &AppHandle) {
    if close(app) {
        tokio::time::sleep(hiding::SETTLE).await;
    }
}

/// What the preview's page shows.
#[tauri::command]
pub fn preview_view(state: State<'_, AppState>) -> Result<Saved> {
    lock(&state.preview.shown).clone().ok_or_else(|| UiError::new("no_preview", "nothing to preview"))
}

/// The page has the picture: show the window.
#[tauri::command]
pub fn preview_ready(window: tauri::WebviewWindow, state: State<'_, AppState>) {
    if window.label() == LABEL && lock(&state.preview.shown).is_some() {
        let _ = window.show();
        state.preview.ready.notify_one();
    }
}

#[tauri::command]
pub fn preview_close(app: AppHandle) {
    close(&app);
}

/// Opens the previewed capture in the main window.
#[tauri::command]
pub fn preview_open(app: AppHandle) {
    let saved = lock(&app.state::<AppState>().preview.shown).clone();
    if let Some(saved) = saved {
        desktop::view_capture(&app, &saved.path);
    }
    close(&app);
}

/// Whether `path` hasn't been announced yet. A recording's end can be seen
/// twice: by whoever stopped it, and in the audit log.
pub fn is_news(state: &AppState, path: &std::path::Path) -> bool {
    let mut last = lock(&state.announced);
    if last.as_deref() == Some(path) {
        return false;
    }
    *last = Some(path.to_owned());
    true
}

/// Whether the user wants previews (`preview` in the config file).
pub fn is_on(state: &AppState) -> bool {
    pinakin_core::Config::load(&state.config_path).map_or(true, |c| c.output.preview)
}

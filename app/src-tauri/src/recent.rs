//! New captures made with the user's own keybinds. Those run the `pinakin`
//! command, not the app, so the app learns about them from the audit log
//! and can still show a preview (D120).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use pinakin_daemon::audit::{Entry, Outcome};
use pinakin_daemon::protocol::ClientKind;
use serde_json::Value;

/// A capture the `pinakin` command saved.
#[derive(Debug, Clone, PartialEq)]
pub enum Saved {
    Screenshot { path: PathBuf, width: u64, height: u64 },
    Recording { path: PathBuf, seconds: f64 },
}

/// Reads what is added to the audit log from now on.
pub struct LogTail {
    path: PathBuf,
    at: u64,
}

impl LogTail {
    pub fn new(path: &Path) -> LogTail {
        LogTail { path: path.to_owned(), at: std::fs::metadata(path).map_or(0, |m| m.len()) }
    }

    /// The captures the user's keybinds saved since the last call.
    pub fn saved(&mut self) -> Vec<Saved> {
        self.added().lines().filter_map(|l| serde_json::from_str(l).ok()).filter_map(|e| saved(&e)).collect()
    }

    /// The whole lines added since the last call.
    fn added(&mut self) -> String {
        let len = std::fs::metadata(&self.path).map_or(0, |m| m.len());
        if len <= self.at {
            // Shorter: old entries were dropped, and the rest is known.
            self.at = len;
            return String::new();
        }
        let mut bytes = Vec::new();
        let read = File::open(&self.path).and_then(|mut f| {
            f.seek(SeekFrom::Start(self.at))?;
            f.take(len - self.at).read_to_end(&mut bytes)
        });
        // A line still being written waits for the next call.
        let whole = bytes.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
        if read.is_err() || whole == 0 {
            return String::new();
        }
        self.at += whole as u64;
        String::from_utf8_lossy(&bytes[..whole]).into_owned()
    }
}

/// The capture `entry` saved, if the user made it with the command.
/// Agents' captures aren't announced: they can come many a minute.
fn saved(entry: &Entry) -> Option<Saved> {
    if entry.kind != ClientKind::User || entry.client != "cli" {
        return None;
    }
    let Outcome::Ok(result) = &entry.result else { return None };
    let path = PathBuf::from(result.get("path")?.as_str()?);
    let number = |key: &str| result.get(key).and_then(Value::as_u64).unwrap_or(0);
    match entry.tool.as_str() {
        "screenshot" => Some(Saved::Screenshot { path, width: number("width"), height: number("height") }),
        "record_stop" => Some(Saved::Recording {
            path,
            seconds: result.get("duration_secs").and_then(Value::as_f64).unwrap_or(0.0),
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use std::fs::OpenOptions;
    use std::io::Write;

    use serde_json::json;

    use super::*;

    fn line(kind: &str, client: &str, tool: &str, ok: Value) -> String {
        json!({"time": "2026-12-27T10:00:00+05:30", "kind": kind, "client": client, "tool": tool,
               "args": {}, "result": {"ok": ok}})
        .to_string()
            + "\n"
    }

    fn append(path: &Path, text: &str) {
        OpenOptions::new().create(true).append(true).open(path).unwrap().write_all(text.as_bytes()).unwrap();
    }

    #[test]
    fn only_new_captures_from_the_command_are_reported() {
        let tmp = tempfile::tempdir().unwrap();
        let log = tmp.path().join("audit.jsonl");
        let shot = |n: u32| json!({"path": format!("/p/pinakin-{n}.png"), "width": 1920, "height": 1080});
        append(&log, &line("user", "cli", "screenshot", shot(1)));
        let mut tail = LogTail::new(&log);
        assert_eq!(tail.saved(), [], "what was there before isn't new");

        append(&log, &line("agent", "claude-code", "screenshot", shot(2)));
        append(&log, &line("user", "app", "select_save", shot(3)));
        append(&log, &line("user", "cli", "record_start", json!({"id": "a", "path": "/v/pinakin-4.mp4"})));
        append(&log, &line("user", "cli", "screenshot", shot(5)));
        append(
            &log,
            &line("user", "cli", "record_stop", json!({"path": "/v/pinakin-4.mp4", "duration_secs": 4.5})),
        );
        assert_eq!(
            tail.saved(),
            [
                Saved::Screenshot { path: "/p/pinakin-5.png".into(), width: 1920, height: 1080 },
                Saved::Recording { path: "/v/pinakin-4.mp4".into(), seconds: 4.5 },
            ]
        );
        assert_eq!(tail.saved(), [], "each is reported once");
    }

    #[test]
    fn half_written_lines_wait_and_a_pruned_log_starts_over() {
        let tmp = tempfile::tempdir().unwrap();
        let log = tmp.path().join("audit.jsonl");
        let mut tail = LogTail::new(&log);
        assert_eq!(tail.saved(), [], "no log yet");

        let text = line("user", "cli", "screenshot", json!({"path": "/p/pinakin-1.png"}));
        let (start, end) = text.split_at(40);
        append(&log, start);
        assert_eq!(tail.saved(), []);
        append(&log, end);
        assert_eq!(tail.saved().len(), 1);

        std::fs::write(&log, "").unwrap();
        assert_eq!(tail.saved(), []);
        append(&log, &text);
        assert_eq!(tail.saved().len(), 1);
    }
}

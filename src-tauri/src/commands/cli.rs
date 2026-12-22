//! Command-line help and version: the two flags that print and exit before
//! a window opens. Parsing of the launch mode itself lives in `main.rs` /
//! `lib.rs` (`parse_cli_args_from`) and of the flags in `project.rs`
//! (`launch_flags_from`); this module only knows the names, for the help
//! text and for warning about options nobody recognises.
//!
//! On Windows the release build has no console (`windows_subsystem =
//! "windows"`), so this output is only visible when quikleaf is started
//! through the npm launcher, which prints the same text itself.

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// The flags the app understands, so `unknown_flags` can tell the rest apart.
pub const KNOWN_FLAGS: &[&str] = &["--project", "--view", "--watch", "--log", "--wait", "-w", "-h", "--help", "-V", "--version"];

/// Set on the copy of quikleaf that `detach` starts, so it does not detach again.
pub const DETACHED_ENV: &str = "QUIKLEAF_DETACHED";

/// The flags that take the next argument as their value, which is therefore
/// never a flag or the file (`parse_cli_args_from` skips it the same way).
pub fn takes_value(flag: &str) -> bool {
    matches!(flag, "--project" | "--view")
}

/// What `--help` prints.
pub fn help_text() -> String {
    format!(
        "quikleaf {VERSION}
A local markdown editor with a chat per document.

Usage:
  quikleaf [options] [file]
  quikleaf --project <dir|file.prj> [options]

Arguments:
  file                 A markdown file to open.

Options:
  --project <path>     Project mode. A folder gives a file tree, the project
                       chat and a project file; a .prj file names the project.
  --watch              Reload the opened file when it changes on disk
                       (the Watch toggle; off by default).
  --view <mode>        Open in the source, split or rendered view (default
                       split). Tabs opened later start the same way.
  --log                Start on the log tab.
  -w, --wait           Stay attached to the terminal until the window closes
                       (by default the command returns at once).
  -h, --help           Print this help and exit.
  -V, --version        Print the version and exit.

Flags go before or after the file: `quikleaf notes.md --watch` and
`quikleaf --watch notes.md` are the same.

Docs: https://github.com/deftio/quikleaf#readme
"
    )
}

/// What `--version` prints.
pub fn version_text() -> String {
    format!("quikleaf {VERSION}\n")
}

/// A request to print something and exit instead of opening a window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EarlyExit {
    Help,
    Version,
}

impl EarlyExit {
    pub fn text(self) -> String {
        match self {
            EarlyExit::Help => help_text(),
            EarlyExit::Version => version_text(),
        }
    }
}

/// `-h`/`--help` wins over `-V`/`--version`; either may sit anywhere after the
/// program name. The value after `--project` or `--view` is never read as a flag.
pub fn early_exit(args: &[String]) -> Option<EarlyExit> {
    let mut found = None;
    for (i, a) in args.iter().enumerate().skip(1) {
        if i > 1 && takes_value(&args[i - 1]) {
            continue;
        }
        match a.as_str() {
            "-h" | "--help" => return Some(EarlyExit::Help),
            "-V" | "--version" => found = Some(EarlyExit::Version),
            _ => {}
        }
    }
    found
}

/// Dash-prefixed arguments quikleaf does not know, in order. The app still
/// launches; `main` prints a warning per flag so a typo is not silent.
/// Single-dash arguments other than `-h`/`-V` are left alone (macOS passes
/// `-psn_…` to apps opened from Finder).
pub fn unknown_flags(args: &[String]) -> Vec<String> {
    args.iter()
        .enumerate()
        .skip(1)
        .filter(|(i, a)| a.starts_with("--") && !KNOWN_FLAGS.contains(&a.as_str()) && !(*i > 1 && takes_value(&args[i - 1])))
        .map(|(_, a)| a.clone())
        .collect()
}

/// `-w` / `--wait`: keep the terminal until the app quits, as `code --wait`
/// and `subl --wait` do. A `--project` or `--view` value is never the flag.
pub fn wants_wait(args: &[String]) -> bool {
    args.iter()
        .enumerate()
        .skip(1)
        .any(|(i, a)| (a == "-w" || a == "--wait") && !(i > 1 && takes_value(&args[i - 1])))
}

/// Whether this launch should hand off to a background copy of itself and
/// return the shell prompt, as `code` and `subl` do.
///
/// Never in a debug build (`tauri dev` runs the binary and stops when it
/// exits), never in the copy already detached, never for `--wait`, and never
/// when launchd is the parent (pid 1: a Finder, Dock or `open` launch, where
/// nothing is waiting and a re-spawn would leave the app bundle's process).
pub fn should_detach(args: &[String], already_detached: bool, release_build: bool, parent_pid: u32) -> bool {
    release_build && !already_detached && parent_pid != 1 && !wants_wait(args)
}

/// Start quikleaf again with the same arguments and working directory, in its
/// own process group (a Ctrl+C in the terminal does not reach it) and with no
/// terminal attached, so the caller can exit.
#[cfg(unix)]
fn spawn_detached(args: &[String]) -> std::io::Result<()> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let exe = std::env::current_exe()?;
    Command::new(exe)
        .args(args.iter().skip(1))
        .env(DETACHED_ENV, "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map(|_| ())
}

/// Called by `main` after the help/version and warning output: on macOS and
/// Linux, re-launch in the background and exit 0, so `quikleaf notes.md`
/// returns like `code notes.md`. If the re-launch fails, carry on in the
/// foreground. On Windows the release binary is a GUI program that a console
/// does not wait for; the npm launcher detaches it there.
pub fn detach_if_launched_from_shell(args: &[String]) {
    #[cfg(unix)]
    {
        let already = std::env::var_os(DETACHED_ENV).is_some();
        if should_detach(args, already, !cfg!(debug_assertions), std::os::unix::process::parent_id()) {
            match spawn_detached(args) {
                Ok(()) => std::process::exit(0),
                Err(e) => eprintln!("quikleaf: could not detach ({e}); staying in the foreground"),
            }
        }
    }
    #[cfg(not(unix))]
    let _ = args;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn help_names_every_flag_and_the_version() {
        let h = help_text();
        for f in ["--project", "--view <mode>", "--watch", "--log", "-w, --wait", "-h, --help", "-V, --version"] {
            assert!(h.contains(f), "help lacks {f}");
        }
        assert!(h.starts_with(&format!("quikleaf {VERSION}\n")));
        assert!(!h.contains('—'), "help uses a plain hyphen, not an em dash");
    }

    #[test]
    fn version_is_the_crate_version() {
        assert_eq!(version_text(), format!("quikleaf {}\n", env!("CARGO_PKG_VERSION")));
    }

    #[test]
    fn help_and_version_flags_are_found_anywhere() {
        assert_eq!(early_exit(&a(&["quikleaf", "--help"])), Some(EarlyExit::Help));
        assert_eq!(early_exit(&a(&["quikleaf", "-h"])), Some(EarlyExit::Help));
        assert_eq!(early_exit(&a(&["quikleaf", "notes.md", "--version"])), Some(EarlyExit::Version));
        assert_eq!(early_exit(&a(&["quikleaf", "-V"])), Some(EarlyExit::Version));
        assert_eq!(early_exit(&a(&["quikleaf", "--version", "--help"])), Some(EarlyExit::Help), "help wins");
    }

    #[test]
    fn ordinary_launches_do_not_exit_early() {
        assert_eq!(early_exit(&a(&["quikleaf"])), None);
        assert_eq!(early_exit(&a(&["quikleaf", "notes.md", "--watch"])), None);
        assert_eq!(early_exit(&a(&["quikleaf", "--project", "./docs", "--log"])), None);
        // The program name and a --project value are never flags.
        assert_eq!(early_exit(&a(&["--help"])), None);
        assert_eq!(early_exit(&a(&["quikleaf", "--project", "--help"])), None);
        assert_eq!(early_exit(&a(&["quikleaf", "--view", "--help"])), None);
        assert_eq!(early_exit(&a(&["quikleaf", "--view", "rendered", "--help"])), Some(EarlyExit::Help));
    }

    #[test]
    fn unknown_flags_are_listed_known_ones_are_not() {
        assert_eq!(unknown_flags(&a(&["quikleaf", "notes.md", "--watch", "--log"])), Vec::<String>::new());
        assert_eq!(unknown_flags(&a(&["quikleaf", "--verbose", "notes.md", "--wtch"])), a(&["--verbose", "--wtch"]));
        assert_eq!(unknown_flags(&a(&["quikleaf", "--project", "--odd-dir-name"])), Vec::<String>::new());
        assert_eq!(unknown_flags(&a(&["quikleaf", "-psn_0_12345"])), Vec::<String>::new());
        assert_eq!(unknown_flags(&a(&["quikleaf", "--view", "rendered", "notes.md"])), Vec::<String>::new());
        // A value after --view is the value, even a bad one; bad_view_value reports it.
        assert_eq!(unknown_flags(&a(&["quikleaf", "--view", "--odd"])), Vec::<String>::new());
    }

    #[test]
    fn wait_flag_is_found_but_not_as_a_value() {
        assert!(wants_wait(&a(&["quikleaf", "notes.md", "--wait"])));
        assert!(wants_wait(&a(&["quikleaf", "-w", "notes.md"])));
        assert!(!wants_wait(&a(&["quikleaf", "notes.md"])));
        assert!(!wants_wait(&a(&["--wait"])), "the program name is not a flag");
        assert!(!wants_wait(&a(&["quikleaf", "--project", "--wait"])));
        assert!(!wants_wait(&a(&["quikleaf", "--view", "-w"])));
        assert_eq!(unknown_flags(&a(&["quikleaf", "--wait", "notes.md"])), Vec::<String>::new());
        assert_eq!(early_exit(&a(&["quikleaf", "--wait", "notes.md"])), None);
    }

    #[test]
    fn detaches_only_a_release_shell_launch_without_wait() {
        let plain = a(&["quikleaf", "notes.md"]);
        assert!(should_detach(&plain, false, true, 4242));
        assert!(!should_detach(&plain, true, true, 4242), "the detached copy stays");
        assert!(!should_detach(&plain, false, false, 4242), "debug builds (tauri dev) stay");
        assert!(!should_detach(&plain, false, true, 1), "a launchd (Finder, Dock) launch stays");
        assert!(!should_detach(&a(&["quikleaf", "--wait", "notes.md"]), false, true, 4242));
        assert!(should_detach(&a(&["quikleaf", "--project", "."]), false, true, 4242));
    }
}

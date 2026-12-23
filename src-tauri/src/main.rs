// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use commands::project::{launch_flags_from, locate_project_file, ProjectState, LaunchMode};
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_fs::FsExt;
use tauri::menu::{Menu, MenuItem, Submenu, PredefinedMenuItem};

/// Id of the native "About quikleaf" menu item, and the event it sends the
/// webview, which opens the About dialog.
pub const MENU_ABOUT: &str = "about";
pub const MENU_ABOUT_EVENT: &str = "menu-about";

pub struct LaunchInfo(pub LaunchMode);

/// Parse CLI args from a provided slice (testable without std::env::args).
pub fn parse_cli_args_from(args: &[String], cwd: &Path) -> LaunchMode {
    // Check for --project
    if let Some(pos) = args.iter().position(|x| x == "--project") {
        if pos + 1 < args.len() {
            let path_str = &args[pos + 1];
            let path = Path::new(path_str);
            let absolute_path = if path.is_absolute() {
                path.to_path_buf()
            } else {
                cwd.join(path)
            };

            // Check if it's a directory
            if absolute_path.is_dir() {
                let (prj_file, exists) = locate_project_file(&absolute_path);
                return LaunchMode::Project {
                    project_root: absolute_path.to_string_lossy().to_string(),
                    project_file: prj_file.to_string_lossy().to_string(),
                    exists,
                    explicit: false,
                };
            } else {
                // Assume it's a project file
                let prj_file = absolute_path.clone();
                let parent = absolute_path.parent().unwrap_or_else(|| Path::new("."));
                let exists = prj_file.exists();
                return LaunchMode::Project {
                    project_root: parent.to_string_lossy().to_string(),
                    project_file: prj_file.to_string_lossy().to_string(),
                    exists,
                    explicit: true,
                };
            }
        }
    }

    // Check for single file
    // The first bare argument is the file; a flag's value (`--view source`) is not one.
    let file_arg = args
        .iter()
        .enumerate()
        .skip(1)
        .find(|(i, arg)| !arg.starts_with('-') && !(*i > 1 && args[*i - 1] == "--view"))
        .map(|(_, arg)| arg);
    if let Some(arg) = file_arg {
        let path = Path::new(arg);
        let absolute_path = if path.is_absolute() {
            path.to_path_buf()
        } else {
            cwd.join(path)
        };
        return LaunchMode::Simple {
            file_path: Some(absolute_path.to_string_lossy().to_string()),
        };
    }

    LaunchMode::Simple { file_path: None }
}

fn parse_cli_args() -> LaunchMode {
    let args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    parse_cli_args_from(&args, &cwd)
}

#[tauri::command]
async fn get_launch_info(state: tauri::State<'_, LaunchInfo>) -> Result<LaunchMode, String> {
    Ok(state.0.clone())
}

fn main() {
    // `--help` / `--version` print and leave before any window; a typo'd
    // flag is warned about and the app launches anyway.
    let args: Vec<String> = std::env::args().collect();
    if let Some(exit) = commands::cli::early_exit(&args) {
        print!("{}", exit.text());
        std::process::exit(0);
    }
    for flag in commands::cli::unknown_flags(&args) {
        eprintln!("quikleaf: unknown option {flag} (see quikleaf --help)");
    }
    if let Some(bad) = commands::project::bad_view_value(&args) {
        if bad.is_empty() {
            eprintln!("quikleaf: --view needs a value: source, split or rendered (see quikleaf --help)");
        } else {
            eprintln!("quikleaf: --view {bad}: expected source, split or rendered (see quikleaf --help)");
        }
    }

    // From a shell, hand off to a background copy and give the prompt back
    // (`--wait` keeps it). The copy parses the same arguments in the same cwd.
    commands::cli::detach_if_launched_from_shell(&args);

    let launch_mode = parse_cli_args();

    let project_state = ProjectState::default();
    
    // In Simple Mode, if we have a file path, pre-populate open_file in state
    if let LaunchMode::Simple { file_path: Some(ref path) } = launch_mode {
        if let Ok(mut open_file_lock) = project_state.open_file.lock() {
            *open_file_lock = Some(path.clone());
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .manage(LaunchInfo(launch_mode))
        .manage(launch_flags_from(&std::env::args().collect::<Vec<_>>()))
        .manage(project_state)
        .register_asynchronous_uri_scheme_protocol("asset".to_string(), move |ctx, request, responder| {
            let state = ctx.app_handle().state::<ProjectState>();
            let uri = request.uri();
            let path_str = uri.path();
            
            // simple percent decode
            let mut decoded_path = String::new();
            let mut chars = path_str.chars();
            while let Some(c) = chars.next() {
                if c == '%' {
                    let h1 = chars.next();
                    let h2 = chars.next();
                    if let (Some(c1), Some(c2)) = (h1, h2) {
                        if let Ok(hex) = u8::from_str_radix(&format!("{}{}", c1, c2), 16) {
                            decoded_path.push(hex as char);
                            continue;
                        }
                    }
                }
                decoded_path.push(c);
            }
            
            // `asset://localhost/<absolute path>` (what the preview asks for,
            // via convertFileSrc) serves that file if it is an image; relative
            // paths resolve against the project root or the open file.
            let trimmed = decoded_path.trim_start_matches('/');
            let absolute = std::path::PathBuf::from(format!("/{}", trimmed));
            let absolute = if absolute.is_file() { Some(absolute) } else {
                let p = std::path::PathBuf::from(trimmed); // Windows: C:\...
                if p.is_absolute() && p.is_file() { Some(p) } else { None }
            };
            let resolved_path = if let Some(abs) = absolute {
                abs
            } else {
                let root_lock = state.project_root.lock().unwrap();
                let file_lock = state.open_file.lock().unwrap();
                if let Some(root) = &*root_lock {
                    std::path::Path::new(root).join(decoded_path.trim_start_matches('/'))
                } else if let Some(file) = &*file_lock {
                    let file_path = std::path::Path::new(file);
                    if let Some(parent) = file_path.parent() {
                        parent.join(decoded_path.trim_start_matches('/'))
                    } else {
                        std::path::PathBuf::from(".").join(decoded_path.trim_start_matches('/'))
                    }
                } else {
                    std::path::PathBuf::from(decoded_path.trim_start_matches('/'))
                }
            };
            
            std::thread::spawn(move || {
                match std::fs::read(&resolved_path) {
                    Ok(content) => {
                        let mime = match commands::fs::image_mime(&resolved_path) {
                            Some(m) => m,
                            None => {
                                // Only images are served: the preview never needs anything else.
                                responder.respond(tauri::http::Response::builder().status(403).body(Vec::<u8>::new()).unwrap());
                                return;
                            }
                        };
                        let response = tauri::http::Response::builder()
                            .header(tauri::http::header::CONTENT_TYPE, mime)
                            .body(content)
                            .unwrap();
                        responder.respond(response);
                    }
                    Err(_) => {
                        let response = tauri::http::Response::builder()
                            .status(404)
                            .body(Vec::<u8>::new())
                            .unwrap();
                        responder.respond(response);
                    }
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::fs::save_file,
            commands::fs::read_file,
            commands::fs::get_cli_file,
            commands::fs::allow_path,
            commands::fs::path_info,
            commands::fs::image_save,
            commands::watch::watch_start,
            commands::watch::watch_stop,
            commands::llm::llm_chat,
            commands::llm::llm_chat_stream,
            commands::llm::llm_list_models,
            commands::keys::api_key_set,
            commands::keys::api_key_delete,
            commands::keys::api_key_status,
            commands::keys::api_key_write_env,
            commands::keys::api_key_clear_env,
            get_launch_info,
            commands::project::get_launch_flags,
            commands::project::project_init,
            commands::project::project_load,
            commands::project::project_save,
            commands::project::set_open_file,
            commands::project::memory_read,
            commands::project::memory_write,
            commands::project::memory_append,
            commands::project::memory_clear,
            commands::project::kv_get,
            commands::project::kv_set,
            commands::project::kv_delete,
            commands::project::kv_list,
            commands::project::log_tool_call,
            commands::project::file_read,
            commands::project::file_write,
            commands::project::file_list,
            commands::project::file_stat,
            commands::project::project_search,
            commands::project::screenshot_viewport,
            commands::diag::log_get_path,
            commands::diag::log_append,
            commands::diag::log_tail,
            commands::diag::log_clear,
            commands::diag::log_reveal,
            commands::diag::cli_status,
            commands::diag::cli_install,
            commands::diag::build_info,
        ])
        .on_menu_event(|app, event| {
            use tauri::Emitter;
            if event.id().as_ref() == MENU_ABOUT {
                let _ = app.emit(MENU_ABOUT_EVENT, ());
            }
        })
        .setup(|app| {
            // File watching (the Watch toggle, `--watch`): changes arrive in the
            // webview as `file-changed` events.
            {
                use tauri::Emitter;
                let handle = app.handle().clone();
                app.manage(commands::watch::WatchHub::new(move |change| {
                    let _ = handle.emit(commands::watch::FILE_CHANGED, change);
                }));
            }
            // The file named on the command line is read and saved through
            // the fs plugin, whose default scope covers only the app's own
            // directories (the Open dialog widens it for files picked there).
            // Allow this one path, or `quikleaf notes.md` opens nothing.
            if let LaunchMode::Simple { file_path: Some(path) } = &app.state::<LaunchInfo>().0 {
                app.fs_scope().allow_file(path)?;
            }
            let handle = app.handle();
            let app_menu = Submenu::with_items(handle, "quikleaf", true, &[
                // Not the stock About panel: this item opens the app's own About
                // dialog (version, libraries, build, diagnostics), the same one the
                // title bar's About button opens. See `on_menu_event` below.
                &MenuItem::with_id(handle, MENU_ABOUT, "About quikleaf", true, None::<&str>)?,
                &PredefinedMenuItem::separator(handle)?,
                &PredefinedMenuItem::hide(handle, Some("Hide quikleaf"))?,
                &PredefinedMenuItem::hide_others(handle, Some("Hide Others"))?,
                &PredefinedMenuItem::show_all(handle, Some("Show All"))?,
                &PredefinedMenuItem::separator(handle)?,
                &PredefinedMenuItem::quit(handle, Some("Quit quikleaf"))?,
            ])?;
            let edit_menu = Submenu::with_items(handle, "Edit", true, &[
                &PredefinedMenuItem::undo(handle, None)?,
                &PredefinedMenuItem::redo(handle, None)?,
                &PredefinedMenuItem::separator(handle)?,
                &PredefinedMenuItem::cut(handle, None)?,
                &PredefinedMenuItem::copy(handle, None)?,
                &PredefinedMenuItem::paste(handle, None)?,
                &PredefinedMenuItem::select_all(handle, None)?,
            ])?;
            let window_menu = Submenu::with_items(handle, "Window", true, &[
                // No close_window item: its Cmd+W accelerator would race the
                // webview's Close Tab shortcut. Quit (Cmd+Q) closes the window.
                &PredefinedMenuItem::minimize(handle, None)?,
            ])?;
            let menu = Menu::with_items(handle, &[&app_menu, &edit_menu, &window_menu])?;
            app.set_menu(menu)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running quikleaf");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn args(strs: &[&str]) -> Vec<String> {
        strs.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn no_args_returns_simple_none() {
        let cwd = PathBuf::from("/tmp");
        let mode = parse_cli_args_from(&args(&["quikleaf"]), &cwd);
        match mode {
            LaunchMode::Simple { file_path } => assert!(file_path.is_none()),
            _ => panic!("Expected Simple"),
        }
    }

    #[test]
    fn file_arg_returns_simple_with_path() {
        let cwd = PathBuf::from("/home/user");
        let mode = parse_cli_args_from(&args(&["quikleaf", "readme.md"]), &cwd);
        match mode {
            LaunchMode::Simple { file_path } => {
                let p = file_path.unwrap();
                assert!(p.contains("readme.md"));
                assert!(p.starts_with("/home/user"));
            }
            _ => panic!("Expected Simple"),
        }
    }

    #[test]
    fn absolute_file_arg_preserved() {
        let cwd = PathBuf::from("/tmp");
        let mode = parse_cli_args_from(&args(&["quikleaf", "/absolute/path.md"]), &cwd);
        match mode {
            LaunchMode::Simple { file_path } => {
                assert_eq!(file_path.unwrap(), "/absolute/path.md");
            }
            _ => panic!("Expected Simple"),
        }
    }

    #[test]
    fn project_flag_with_directory() {
        let tmp = TempDir::new().unwrap();
        let dir_str = tmp.path().to_string_lossy().to_string();
        let cwd = PathBuf::from("/tmp");
        let mode = parse_cli_args_from(&args(&["quikleaf", "--project", &dir_str]), &cwd);
        match mode {
            LaunchMode::Project { project_root, project_file, exists, .. } => {
                assert!(project_root.contains(&dir_str) || project_root.contains(tmp.path().file_name().unwrap().to_str().unwrap()));
                assert!(project_file.ends_with(&format!(".quikleaf{}quikleaf.prj", std::path::MAIN_SEPARATOR)));
                assert!(!exists); // No prj file created yet
            }
            _ => panic!("Expected Project"),
        }
    }

    #[test]
    fn project_flag_with_file_uses_parent_as_root() {
        let tmp = TempDir::new().unwrap();
        let prj_file = tmp.path().join("myproject.prj");
        std::fs::write(&prj_file, "{}").unwrap();
        let prj_str = prj_file.to_string_lossy().to_string();
        let cwd = PathBuf::from("/tmp");
        let mode = parse_cli_args_from(&args(&["quikleaf", "--project", &prj_str]), &cwd);
        match mode {
            LaunchMode::Project { project_root, project_file, exists, .. } => {
                assert!(project_root.contains(tmp.path().file_name().unwrap().to_str().unwrap()));
                assert!(project_file.contains("myproject.prj"));
                assert!(exists);
            }
            _ => panic!("Expected Project"),
        }
    }

    #[test]
    fn flags_skipped_when_finding_file_arg() {
        let cwd = PathBuf::from("/home/user");
        let mode = parse_cli_args_from(&args(&["quikleaf", "--verbose", "readme.md"]), &cwd);
        match mode {
            LaunchMode::Simple { file_path } => {
                let p = file_path.unwrap();
                assert!(p.contains("readme.md"));
                // --verbose should be skipped
                assert!(!p.contains("verbose"));
            }
            _ => panic!("Expected Simple"),
        }
    }

    #[test]
    fn view_flag_value_is_not_the_file() {
        let cwd = PathBuf::from("/home/user");
        for argv in [
            &["quikleaf", "--view", "source", "readme.md"][..],
            &["quikleaf", "readme.md", "--view", "rendered"][..],
            &["quikleaf", "--watch", "--view", "split", "readme.md"][..],
        ] {
            match parse_cli_args_from(&args(argv), &cwd) {
                LaunchMode::Simple { file_path } => assert!(file_path.unwrap().ends_with("readme.md"), "{argv:?}"),
                _ => panic!("Expected Simple for {argv:?}"),
            }
        }
        match parse_cli_args_from(&args(&["quikleaf", "--view", "source"]), &cwd) {
            LaunchMode::Simple { file_path } => assert!(file_path.is_none()),
            _ => panic!("Expected Simple"),
        }
    }

    #[test]
    fn project_flag_without_value_falls_through() {
        let cwd = PathBuf::from("/tmp");
        let mode = parse_cli_args_from(&args(&["quikleaf", "--project"]), &cwd);
        match mode {
            LaunchMode::Simple { file_path } => assert!(file_path.is_none()),
            _ => panic!("Expected Simple fallback"),
        }
    }
}

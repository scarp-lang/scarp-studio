use tauri::Manager;

mod compiler;
mod compiler_discovery;

/// Native Scarp compiler operations are limited to explicit user actions.
/// No automatic execution, shell plugin or unrestricted filesystem scopes.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(compiler::CompilerRuntime::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(runtime) = window.try_state::<compiler::CompilerRuntime>() {
                    compiler::interactive::stop_owned_window(runtime.inner(), Some(window.label()));
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            compiler::scarp_probe,
            compiler::scarp_execute,
            compiler::scarp_project_action,
            compiler::scarp_cancel,
            compiler::interactive::scarp_start_interactive,
            compiler::interactive::scarp_write_interactive_line,
            compiler::interactive::scarp_close_interactive_input,
            compiler::interactive::scarp_stop_interactive,
            compiler_discovery::scarp_detect,
            compiler_discovery::scarp_download_page
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Scarp Studio")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(runtime) = app.try_state::<compiler::CompilerRuntime>() {
                    compiler::interactive::stop_owned_window(runtime.inner(), None);
                }
            }
        });
}

// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
unsafe extern "system" {
    fn SetProcessDpiAwarenessContext(value: *mut core::ffi::c_void) -> i32;
}

fn main() {
    // Per-Monitor-V2: Screenshot-Koordinaten sind physische Pixel und stimmen
    // mit den Fensterkoordinaten überein (wichtig bei Skalierung > 100 %).
    #[cfg(windows)]
    unsafe {
        // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 == -4
        // Fehler ignorieren: die Awareness ggf. schon von WebView2 gesetzt.
        SetProcessDpiAwarenessContext(-4isize as *mut core::ffi::c_void);
    }

    luxpic_lib::run()
}

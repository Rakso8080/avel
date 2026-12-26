/// Avel Trading Pannel desktop shell.
///
/// The shell hosts the Avel Trading Pannel web app in a native window. In development the
/// window loads the Next.js dev server (`devUrl`); release builds load the
/// static export bundled from `../frontend/out`.
///
/// The app talks to the Avel Trading Pannel API directly. For the packaged desktop build
/// the API base is compiled in as `http://127.0.0.1:8000` (see
/// `npm run build:desktop` in the frontend). Start the backend first:
///   uvicorn app.main:app --host 127.0.0.1 --port 8000
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Avel Trading Pannel desktop");
}

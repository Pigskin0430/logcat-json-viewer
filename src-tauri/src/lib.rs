/// 应用外壳只负责创建系统 WebView 窗口；解析、渲染全部在前端 web/ 里完成。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running JSON Viewer");
}

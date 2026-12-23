// Platform accessibility helpers are retained as a fallback for the desktop
// automation bridge; not every target currently wires each helper into a command.
#[allow(dead_code)]
mod accessibility;
mod preview_bridge;
mod permissions;
mod platform_b1;
mod codebase_health;
mod archive;
mod repos;
mod stream_draft;
mod tabular;
mod ui_clone;
mod ai;
mod auth;
mod automation;
mod browser;
mod mobile;
mod browser_parity;
mod cleanup;
mod capture;
mod confidential;
mod content_length_frame;
mod agent_runtime;
mod conversation_store;
mod core_zone;
mod data_permissions;
mod db;
mod debug;
mod env_probe;
mod extensions;
mod files;
mod game;
mod game_assets;
mod sprite_sheet;
mod git;
mod cyber_defense;
mod handoff;
mod human_input;
mod image_location;
mod knowledge;
mod local_crypto;
mod local_brain;
mod runtime_profile;
mod local_discovery;
mod location;
mod login_vault;
mod lint;
mod lsp;
mod marketplace;
mod mcp;
mod machine;
mod config_io;
mod keychain_store;
mod embedded_browser;
mod media_tools;
mod mse;
mod net;
mod http_ext;
mod net_guard;
mod office_xlsx;
mod openlumind_ext;
mod openlumind_ext2;
mod openlumind_ext3;
mod openlumind_ext4;
mod openlumind_ext5;
mod openlumind_ext6;
mod openlumind_ext7;
mod openlumind_compat;
mod openlumind_agent;
mod openlumind_browser;
mod process_util;
// 自定义模型的上游线协议翻译（openai / anthropic / xai_responses）。
mod protocol;
mod proxy;
mod public_data;
mod rea_module;
#[macro_use]
mod safelog;
mod sandbox;
mod secret_vault;
mod session_registry;
mod chat_mirror;
mod shell_env;
mod shell_snapshot;
mod watchdog;
mod ssh;
mod sysctl;
mod tasks;
mod terminal;
mod output_spool;
/// 进程级环境变量在测试里只有一把锁：`auth` 和 `mcp` 曾各写各的 `ENV_LOCK`，
/// 于是一边改 HOME、另一边正在读 HOME，红的每次都不是同一条。见 test_env.rs。
#[cfg(test)]
mod test_env;
mod visualize_frame;
mod watcher;
mod web_scaffold;
mod web_scaffold_python;
mod window_material;

// DevTools remain compiled in for manual use, but the application window must
// stay focused on startup instead of forcing the inspector open.
#[cfg(desktop)]
fn should_open_devtools_on_startup() -> bool {
    false
}

/// Lock-free generation + pending coordinator for deferred main-window hiding on macOS.
///
/// Packs `(generation << 1) | pending_bit` into a single `AtomicU64`:
/// - `try_begin_deferred()` deduplicates concurrent hide requests (returns `None` if pending).
/// - `cancel()` (called on `RunEvent::Reopen`) bumps the generation and clears `pending` so any
///   in-flight fullscreen-exit waiter aborts instead of hiding a freshly reopened window.
/// - `finish_if_current(ticket)` atomically clears `pending` iff no newer `cancel()` occurred.
struct MainHideCoordinator {
    state: std::sync::atomic::AtomicU64,
}

impl MainHideCoordinator {
    const fn new() -> Self {
        Self {
            state: std::sync::atomic::AtomicU64::new(0),
        }
    }

    fn is_pending(&self) -> bool {
        (self.state.load(std::sync::atomic::Ordering::SeqCst) & 1) == 1
    }

    fn is_current(&self, ticket: u64) -> bool {
        self.state.load(std::sync::atomic::Ordering::SeqCst) == ticket
    }

    fn try_begin_deferred(&self) -> Option<u64> {
        use std::sync::atomic::Ordering::SeqCst;
        let mut cur = self.state.load(SeqCst);
        loop {
            if (cur & 1) == 1 {
                return None;
            }
            let next_gen = (cur >> 1).wrapping_add(1);
            let next = (next_gen << 1) | 1;
            match self.state.compare_exchange(cur, next, SeqCst, SeqCst) {
                Ok(_) => return Some(next),
                Err(actual) => cur = actual,
            }
        }
    }

    fn cancel(&self) {
        use std::sync::atomic::Ordering::SeqCst;
        let mut cur = self.state.load(SeqCst);
        loop {
            let next_gen = (cur >> 1).wrapping_add(1);
            let next = next_gen << 1;
            match self.state.compare_exchange(cur, next, SeqCst, SeqCst) {
                Ok(_) => return,
                Err(actual) => cur = actual,
            }
        }
    }

    fn finish_if_current(&self, ticket: u64) -> bool {
        use std::sync::atomic::Ordering::SeqCst;
        self.state
            .compare_exchange(ticket, ticket & !1, SeqCst, SeqCst)
            .is_ok()
    }
}

#[cfg(target_os = "macos")]
static MAIN_HIDE: MainHideCoordinator = MainHideCoordinator::new();

#[cfg(target_os = "macos")]
const FULLSCREEN_EXIT_POLL_MS: u64 = 50;
#[cfg(target_os = "macos")]
const FULLSCREEN_EXIT_TIMEOUT_MS: u64 = 2000;
#[cfg(target_os = "macos")]
const FULLSCREEN_EXIT_SETTLE_STEPS: usize = 3;

/// Safely hide the main window without stranding the user in a black macOS Fullscreen Space.
///
/// Calling `window.hide()` (`orderOut:`) directly while a window is in native macOS fullscreen
/// hides the window without leaving its dedicated Space, leaving a black screen. Instead, exit
/// fullscreen first, wait for `is_fullscreen()` to turn `false` plus a short Space-transition
/// settle buffer, and then hide—unless `RunEvent::Reopen` cancelled this hide generation.
fn hide_main_window_safely(window: &tauri::Window) {
    #[cfg(target_os = "macos")]
    {
        if window.is_fullscreen().unwrap_or(false) {
            let Some(ticket) = MAIN_HIDE.try_begin_deferred() else {
                return;
            };
            let _ = window.set_fullscreen(false);
            let win = window.clone();
            let _ = std::thread::Builder::new()
                .name("main-window-hide".into())
                .spawn(move || {
                    let poll = std::time::Duration::from_millis(FULLSCREEN_EXIT_POLL_MS);
                    let deadline = std::time::Instant::now()
                        + std::time::Duration::from_millis(FULLSCREEN_EXIT_TIMEOUT_MS);
                    while std::time::Instant::now() < deadline {
                        if !MAIN_HIDE.is_current(ticket) {
                            return;
                        }
                        if !win.is_fullscreen().unwrap_or(false) {
                            break;
                        }
                        std::thread::sleep(poll);
                    }
                    for _ in 0..FULLSCREEN_EXIT_SETTLE_STEPS {
                        if !MAIN_HIDE.is_current(ticket) {
                            return;
                        }
                        std::thread::sleep(poll);
                    }
                    if MAIN_HIDE.finish_if_current(ticket) {
                        let _ = win.hide();
                    }
                });
            return;
        }
        // If a fullscreen-exit hide is already settling, do not let a follow-up IPC call
        // call `window.hide()` early before the macOS Space transition finishes.
        if MAIN_HIDE.is_pending() {
            return;
        }
        let _ = window.hide();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window.hide();
    }
}

/// Hide the main window safely (used by the macOS close-to-background frontend patch).
#[tauri::command]
fn hide_main_window(app: tauri::AppHandle) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        hide_main_window_safely(&window.as_ref().window());
    }
}

/// Reap any backend processes left over from a previous page session. The
/// frontend calls this once on startup, so a webview reload (common during dev)
/// no longer orphans the old terminals / LSP servers / debug adapters — the main
/// cause of "the IDE gets slower and freezes after running a while".
#[tauri::command]
fn cleanup_stale(
    app: tauri::AppHandle,
    term: tauri::State<terminal::TerminalState>,
    lsp: tauri::State<lsp::LspManager>,
    dap: tauri::State<debug::DebugManager>,
) {
    // 这里收的是**进程级**的孤儿：终端、语言服务器、调试子进程都不记录自己属于哪个窗口。
    // 单窗口 reload 后收尸是对的；但只要还有第二个窗口开着，收尸就会把它正在用的终端、
    // LSP、调试会话一并杀掉。前端已有守卫，这里再兜一层：多窗口时直接不做。
    if tauri::Manager::webview_windows(&app).len() > 1 {
        tracing_ignore_multiwindow();
        return;
    }
    term.reset_all();
    lsp.stop_all();
    dap.stop_all();
    mcp::stop_all();
    browser::close_all();
}

/// 多窗口时跳过 cleanup_stale 的说明位（保持函数体简单，便于将来换成真正的日志）。
fn tracing_ignore_multiwindow() {
    elog!("[cleanup_stale] 检测到多个窗口，跳过进程回收以免杀掉其它窗口正在用的会话");
}

/// Entry point shared by the binary and (potentially) mobile targets.
/// Crash reporting: append every Rust panic (message + location + backtrace + timestamp)
/// to `~/.openlumind/crash.log`, so a crash on a user's machine leaves a trace we can ask
/// them for — instead of the window just vanishing with nothing to go on. Chains the
/// previous hook so normal panic printing still happens.
fn install_panic_logger() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Ok(dir) = mcp::app_dir() {
            let _ = std::fs::create_dir_all(&dir);
            let ts = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let loc = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .unwrap_or_default();
            let msg = format!(
                "\n===== PANIC (unix {ts}) =====\n{info}\nat: {loc}\n{:#?}\n",
                std::backtrace::Backtrace::force_capture()
            );
            use std::io::Write;
            if let Ok(mut f) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("crash.log"))
            {
                let _ = f.write_all(msg.as_bytes());
            }
            // macOS 标准日志位置再落一份，方便用户直接在 Console.app 里找到尸检记录。
            #[cfg(target_os = "macos")]
            {
                let logs = std::path::PathBuf::from(std::env::var("HOME").unwrap_or_default())
                    .join("Library/Logs");
                if let Ok(mut f) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(logs.join("openlumind-panic.log"))
                {
                    let _ = f.write_all(msg.as_bytes());
                }
            }
        }
        prev(info);
    }));
}

fn signin_nonce(url: url::Url) -> Option<String> {
    if url.scheme() != "openlumind" || url.host_str() != Some("signin") {
        return None;
    }
    let nonce = url
        .query_pairs()
        .find(|(k, _)| k == "nonce")
        .map(|(_, v)| v.to_string())?;
    // 只放行十六进制，长度也卡住：这串会被原样发回网关。
    if nonce.is_empty() || nonce.len() > 64 || !nonce.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(nonce)
}

pub fn run() {
    let context = tauri::generate_context!();
    let config = context.config();
    if !runtime_profile::valid_identity_pair(config.product_name.as_deref(), &config.identifier) {
        eprintln!(
            "[openlumind] 应用标识与产品名不一致：identifier={} productName={:?}",
            config.identifier, config.product_name
        );
        std::process::exit(2);
    }
    // 隔离失败必须在创建线程/插件、写任何日志文件之前 fail-closed；此时 panic logger
    // 尚未安装，不会把崩溃记录写进真实用户的 ~/.openlumind。
    if let Err(error) = runtime_profile::init(&config.identifier) {
        eprintln!("[openlumind] 无法初始化隔离环境：{error}");
        std::process::exit(2);
    }
    install_panic_logger();
    // Startup has no owned child handles yet. Matching a profile name across all
    // processes can terminate a different app or a separate OpenLumind instance.
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        // openlumind:// —— 网页登录页靠它唤起本 App 完成登录交接。
        .plugin(tauri_plugin_deep_link::init())
        // 实时预览的调试桥。注入到**所有帧**，所以任何本地 dev server 起的页面
        // 一嵌进来就自带 console 转发和「指元素」，用户不用改自己的项目。
        .plugin(preview_bridge::init())
        .plugin(local_brain::plugin());

    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(tauri_plugin_macos_fps::init());
    }

    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        builder = builder.on_web_content_process_terminate(|webview| {
            watchdog::handle_webview_terminated(webview);
        });
    }

    let builder = builder
        .setup(|app| {
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;

            // open_devtools only exists in debug builds or with the opt-in `devtools`
            // feature — release builds no longer compile the inspector in at all, so a
            // shipped app can't be opened up to read code / watch authorized requests.
            #[cfg(all(desktop, any(debug_assertions, feature = "devtools")))]
            if should_open_devtools_on_startup() {
                use tauri::Manager;
                if let Some(w) = app.get_webview_window("main") {
                    w.open_devtools();
                }
            }

            // 先收紧数据根再启动任何会往里写文件的组件（网关、会话库、前端 store）。
            // 已装用户的旧版本留下的是 0755/0644，这一行就是那次迁移。
            {
                use tauri::Manager;
                if let Ok(data_dir) = app.path().app_data_dir() {
                    if let Err(error) = std::fs::create_dir_all(&data_dir) {
                        eprintln!("data dir create failed: {error}");
                    }
                    if let Err(error) = data_permissions::secure(&data_dir) {
                        eprintln!("data dir permissions not tightened: {error}");
                    }
                }
            }

            // 后台看门狗：主线程卡顿 / WebContent 终止 / 内存占用写进 crash.log，
            // 让用户端的卡死留下可问的痕迹（之前只有读取端，没有写入端）。
            watchdog::spawn_watchdog();
            // 用户交互式 shell 的函数快照：Agent 命令开头 source 它。首次启动生成，
            // 之后每次启动刷新一次，用户改了 .zshrc 里的函数重启就生效。
            std::thread::spawn(|| {
                let _ = shell_snapshot::refresh();
            });
            if let Err(error) = local_brain::start(app.handle()) {
                use tauri_plugin_dialog::DialogExt;
                let handle = app.handle().clone();
                app.dialog().message(&error).title("OpenLumind 本地大脑启动失败")
                    .show(move |_| handle.exit(1));
                return Ok(());
            }
            local_brain::supervise(app.handle().clone());
            // 默认窗口若先建好，bootstrap 会在端口身份验证前发送本地令牌。
            let main_config = app.config().app.windows.iter().find(|w| w.label == "main")
                .ok_or_else(|| std::io::Error::other("主窗口配置缺失"))?;
            let main_builder = tauri::WebviewWindowBuilder::from_config(app.handle(), main_config)?;
            // macOS：窗口透明 + 系统 Sidebar 材质；网页确认材质在位后才把外框改成半透明，见 window_material.rs。
            #[cfg(target_os = "macos")]
            let main_builder = window_material::apply(main_builder);
            // 老版 WebKit 不支持具名数据存储，不能静默落回默认存储。
            // 验收边界：macOS 14+ 用独立具名 WebKit 数据存储（随 Next identifier 落盘）；
            // macOS 14 以下 WKWebView 没有 dataStoreForIdentifier API，这里改用 incognito
            // （wry 的 nonPersistent DataStore）：不碰正式版默认存储，但 localStorage/
            // IndexedDB/Cookie 不落盘，重启后不保留。这条分支只能在旧系统真机验证。
            #[cfg(target_os = "macos")]
            let main_builder = if runtime_profile::is_next() {
                if objc2::available!(macos = 14.0) {
                    main_builder.data_store_identifier(*b"OpenLumindNext01")
                } else {
                    main_builder.incognito(true)
                }
            } else {
                main_builder
            };
            let _main = main_builder.build()?;
            files::bootstrap_home_root();
            // native host 由 Chrome 拉起，不继承 App 环境；双方靠应用目录里的 0600 凭据相认。
            // 启动时就落盘，诊断脚本不必等第一次浏览器工具调用。
            if let Err(e) = openlumind_browser::ensure_control_token() {
                eprintln!("browser bridge token init failed: {e}");
            }

            // Loopback listener the web sign-in page uses to adopt this app's session.
            // It starts signed-out; the frontend fills it in via handoff_set_session.
            //
            // 留着是因为它对**同机的非浏览器调用方**仍然有效（也仍然只认白名单来源）。
            // 浏览器那条路已经不走它了：HTTPS 页面打明文 loopback 端口会被 Chrome 直接
            // 拒绝，改走 openlumind:// 深链 —— 见下面的 on_open_url。
            // 正式版的登录桥固定绑定生产 Origin 和端口。
            if !runtime_profile::is_next() {
                handoff::start();
            }

            /*
             * 深链：openlumind://signin?nonce=…
             *
             * 网页登录页打开它，操作系统把本 App 拉到前台（没运行会被一并启动），我们把
             * nonce 转交给前端，由前端拿自己的登录令牌去网关认领 —— 认领成功网关就替这个
             * 账号签一张网页会话，登录页那边轮询取走。
             *
             * 这里只做搬运：不解析令牌、不碰会话，身份完全由前端那张令牌决定。
             */
            {
                use tauri::{Emitter, Manager};
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        confidential::enqueue_deep_link(url.as_str());
                        let Some(nonce) = signin_nonce(url) else {
                            continue;
                        };
                        if let Some(w) = handle.get_webview_window("main") {
                            #[cfg(target_os = "macos")]
                            let _ = handle.show();
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                            let _ = w.emit("openlumind://handoff-signin", nonce);
                        }
                    }
                });
            }

            // WebKit fetches do not share the Rust AI client's connection pool. Warm
            // that pool in the background so the first model turn does not pay a cold
            // gateway TCP+TLS handshake, then retain it across idle agent/tool work.
            ai::start_gateway_transport_warmup();

            {
                use tauri::{Emitter, Manager};
                if let Ok(data_dir) = app.path().app_data_dir() {
                    if let Err(e) = local_crypto::init(&data_dir) {
                        eprintln!("local_crypto init failed (encrypted conversation writes disabled): {e}");
                        let _ = app.emit("local-crypto-init-failed", e);
                    }
                }
            }

            // 这里原来 spawn 一个 auth::init_db()，在每台机器的本地 SQLite 里建
            // users（bcrypt 密码库）和 marketplace_extensions 两张表。两张都没人读：
            // 真正的登录走网关 HTTP（前端 fetch /api/auth/*），扩展列表走 ext_available_builtin。
            // 实测本机 auth.db 的 users 表 0 行——它从建出来那天起就是空的。
            // 连同上面那 8 条只在注释里被提过的 auth_* / db_marketplace_* 命令一起摘掉：
            // 一个能在本机被任意调用、会做密码哈希的命令面，不该为了一条没人走的路留着。
            // 已存在的 auth.db 不删（不动用户机器上的文件），只是不再创建、不再暴露。

            // 若上次启用了「REA 退出自动关闭」但进程被强杀/崩溃，在前端首次连 MCP 前复位为关闭态。
            rea_module::reconcile_on_startup();

            Ok(())
        })
        // 窗口关掉 = 它拉起来的 MCP 服务该收了。
        //
        // 在这之前整个 App 一个窗口事件监听都没注册：关掉一个副窗口，它那些 MCP 子进程
        // （node / uvx / mcp-remote）会一直活到退出 App，用户开开关关几次项目窗口，机器上就
        // 堆着一串没人用的进程。`cleanup_stale` 补不了这个洞——它是按进程收尸的，多窗口时会
        // 把别的窗口正在用的一起杀掉，所以那边多窗口直接跳过（见上面的说明）。MCP 会话现在
        // 按 (窗口, 根目录, 服务名) 分区，只有这里能做到「只收这一个窗口的」。
        // 主窗口关闭 = 收到后台，不是退出。
        //
        // Tauri 的默认语义是「最后一个窗口销毁 → ExitRequested」，下面 run() 里的
        // 处理又只给前端 3 秒落盘就 process::exit(0)。所以 macOS 上点一下红绿灯，
        // App 就直接没了。这里拦住主窗口的 CloseRequested 并 hide：窗口、WebView、
        // 终端、LSP、MCP 子进程都还活着，再打开不用重建；真正的退出只剩菜单 Quit
        // 和 Cmd+Q。
        //
        // 只拦 main：副窗口关掉就该销毁，Destroyed 分支要按窗口收它的 MCP 子进程，
        // 否则关副窗口会留下没人用的 node / uvx。只在 macOS 生效：Windows/Linux
        // 没有托盘，隐藏后用户没有任何入口能把窗口拿回来。
        .on_window_event(|window, event| {
            match event {
                #[cfg(target_os = "macos")]
                tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                    api.prevent_close();
                    hide_main_window_safely(window);
                }
                tauri::WindowEvent::Destroyed => {
                    mcp::stop_window(window.label());
                    session_registry::remove_window(window.label());
                }
                _ => {}
            }
        })
        .manage(terminal::TerminalState::default())
        .manage(lsp::LspManager::default())
        .manage(debug::DebugManager::default())
        .manage(proxy::ProxyState::default())
        .manage(watcher::WatcherState::default());
    let invoke_handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            cleanup::cleanup_scan,
            cleanup::cleanup_apply,
            files::register_workspace_root,
            files::create_project_dir,
            files::read_dir,
            files::read_workspace_dir,
            files::read_text_file,
            files::read_log_tail,
            files::read_file_data_url,
            files::inspect_file,
            archive::extract_archive,
            archive::read_archive_entry,
            tabular::read_table_file,
            repos::list_repositories,
            files::write_text_file,
            files::write_file_bytes,
            files::read_file_bytes,
            office_xlsx::office_xlsx_write,
            files::write_text_file_if_unchanged,
            files::write_text_file_if_unchanged_hashed,
            files::delete_text_file_if_unchanged,
            files::write_tmp_file,
            files::home_dir,
            files::create_file,
            files::create_dir,
            files::rename_path,
            files::copy_path,
            files::path_kinds,
            files::classify_workspace_targets,
            files::path_mtimes,
            files::import_path,
            files::delete_path,
            files::search_in_project,
            files::list_project_files,
            files::replace_in_file,
            files::replace_in_project,
            agent_runtime::agent_journal,
            agent_runtime::artifacts::agent_artifact_probe,
            conversation_store::conversation_snapshot_save,
            conversation_store::conversation_snapshot_load,
            conversation_store::conversation_window_snapshot_save,
            conversation_store::conversation_window_snapshot_load,
            conversation_store::conversation_window_forget,
            conversation_store::conversation_windows_release,
            conversation_store::conversation_sessions_index,
            conversation_store::conversation_session_load,
            conversation_store::conversation_session_delete,
            conversation_store::conversation_session_fork,
            conversation_store::conversation_deleted_sessions,
            conversation_store::conversation_transcript_append,
            conversation_store::conversation_transcript_append_batch,
            conversation_store::conversation_transcript_load,
            conversation_store::conversation_transcript_window,
            conversation_store::conversation_transcript_content_slice,
            conversation_store::conversation_transcript_truncate,
            conversation_store::conversation_rendered_put,
            conversation_store::conversation_rendered_load,
            conversation_store::conversation_checklist_read,
            conversation_store::conversation_checklist_write,
            conversation_store::conversation_checklist_confirm,
            session_registry::session_registry_put,
            session_registry::session_registry_beat,
            session_registry::session_registry_remove,
            session_registry::session_registry_list,
            session_registry::session_registry_awake,
            session_registry::session_summary_write,
            shell_snapshot::shell_snapshot_refresh,
            shell_snapshot::shell_snapshot_status,
            chat_mirror::chat_mirror_write,
            chat_mirror::chat_mirror_read,
            watchdog::watchdog_beat,
            watchdog::watchdog_webcontent_terminated,
            watchdog::watchdog_footprint,
            stream_draft::stream_draft_append,
            stream_draft::stream_draft_read_all,
            stream_draft::stream_draft_snapshot,
            stream_draft::stream_draft_clear,
            git::git_status,
            git::git_worktree_add,
            git::git_worktree_list,
            git::git_worktree_remove,
            git::git_file_head,
            git::git_diff,
            git::git_stage,
            git::git_unstage,
            git::git_stage_all,
            git::git_unstage_all,
            git::git_commit,
            git::git_push,
            git::git_clone,
            git::git_branches,
            git::git_checkout,
            git::git_pull,
            git::git_merge_branch,
            git::git_merge_abort,
            git::git_conflicts,
            git::git_merge_versions,
            git::git_resolve_conflict,
            git::git_log,
            git::git_file_log,
            git::git_file_at,
            git::git_show,
            ui_clone::ui_diff,
            env_probe::probe_env,
            machine::machine_probe_command,
            lint::project_lint_run,
            git::git_stash,
            git::git_stash_pop,
            git::git_stash_apply,
            git::git_stash_drop,
            git::git_stash_list,
            git::git_blame,
            ai::ai_chat,
            ai::ai_chat_with_tools,
            ai::ai_complete,
            ai::ai_protocols,
            ai::cancel_ai,
            ai::web_fetch,
            ai::web_search,
            http_ext::http_request,
            http_ext::local_concurrency_qa,
            net::download_file,
            net::generate_image_chat,
            proxy::proxy_available,
            proxy::proxy_status,
            proxy::proxy_start,
            proxy::proxy_stop,
            proxy::proxy_ca_path,
            proxy::proxy_set_system_proxy,
            image_location::reverse_geocode_coordinates,
            location::request_current_location,
            db::db_query,
            mcp::mcp_connect,
            mcp::mcp_connect_full,
            mcp::mcp_call,
            mcp::mcp_call_full,
            mcp::mcp_read_resource,
            mcp::mcp_get_prompt,
            mcp::mcp_status,
            mcp::mcp_disconnect,
            mcp::mcp_cancel,
            mcp::mcp_take_changes,
            mcp::mcp_rediscover,
            mcp::mcp_server_log,
            mcp::mcp_pending_auth,
            mcp::mcp_pending_elicitation,
            mcp::mcp_elicit_respond,
            mcp::mcp_user_config,
            mcp::mcp_save_user_config,
            mcp::user_rules_read,
            mcp::user_rules_save,
            mcp::global_memory_read,
            mcp::global_memory_save,
            mcp::personal_memory_dir,
            mcp::auto_memory_dir,
            mcp::model_records_place_memories,
            mcp::session_memory_read,
            mcp::session_memory_write,
            mcp::session_memory_delete,
            mcp::file_history_read,
            mcp::file_history_write,
            mcp::file_history_remove,
            // 跨项目技能库（~/.openlumind/skills）。走独立命令而不是 write_text_file：
            // 那条路的 require_inside_workspace 明确拒绝 HOME 底下的写入。
            mcp::skills_dir,
            mcp::skills_write_file,
            mcp::skills_delete,
            mcp::plugin_user_config_read,
            capture::capture_url,
            capture::capture_url_frames,
            browser::browser_navigate,
            browser::browser_attach,
            browser::browser_click,
            browser::browser_type,
            files::read_document,
            browser::browser_press,
            browser::browser_upload_file,
            browser::browser_eval,
            browser::browser_performance_sample,
            browser::browser_screenshot,
            browser::browser_set_viewport,
            browser::browser_set_marks,
            browser::browser_set_preference,
            browser::browser_get_preference,
            browser::browser_scroll,
            browser::browser_wait,
            browser::browser_cookies,
            browser::browser_storage,
            browser::browser_close,
            browser::browser_user_tabs,
            browser::browser_tab,
            browser::browser_extract_ui,
            browser::ext::browser_console,
            browser::ext::browser_network,
            browser::ext::browser_emulate,
            browser::ext::browser_init_script,
            browser::route::browser_route,
            browser::route::browser_downloads,
            browser::probe::browser_probe,
            browser::probe::browser_rpc,
            browser::probe::browser_check,
            browser::probe::browser_peek,
            browser::probe::browser_resolve_ref,
            browser::plugins::browser_extensions,
            mobile::mobile_adb,
            mobile::mobile_screencap,
            mobile::mobile_sdk,
            mobile::mobile_emulator_start,
            mobile::mobile_emulator_status,
            mobile::mobile_helper_push,
            mobile::mobile_xcode,
            mobile::mobile_simctl,
            mobile::mobile_sim_screenshot,
            mobile::mobile_sim_crashes,
            mobile::mobile_push_image,
            sysctl::system_open_app,
            sysctl::system_list_apps,
            sysctl::system_app_windows,
            sysctl::system_focus_window,
            sysctl::system_menu,
            sysctl::system_menu_items,
            sysctl::system_frontmost,
            extensions::ext_list_installed,
            extensions::ext_read_asset,
            extensions::ext_set_enabled,
            extensions::ext_uninstall,
            extensions::ext_available_builtin,
            extensions::ext_install_builtin,
            extensions::ext_install_from_path,
            terminal::term_open,
            terminal::term_output_spool,
            terminal::term_history_page,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_close,
            terminal::term_running_ids,
            terminal::term_list_commands,
            terminal::term_history,
            shell_env::env_refresh,
            shell_env::shell_plan,
            process_util::shell_env_probe,
            process_util::which_command,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
            lsp::lsp_list,
            lsp::lsp_check_available,
            lsp::lsp_detect_python,
            lsp::lsp_python_env_symbols,
            lsp::lsp_node_env_symbols,
            lsp::lsp_go_env_symbols,
            lsp::lsp_lang_env_symbols,
            debug::dap_start,
            debug::dap_send,
            debug::dap_stop,
            debug::dap_list,
            marketplace::marketplace_list,
            marketplace::marketplace_install,
            marketplace::marketplace_search,
            tasks::tasks_list,
            tasks::task_run_capture,
            tasks::task_cancel_capture,
            sandbox::sandbox_available,
            core_zone::core_zone_realpath,
            core_zone::core_zone_sync,
            core_zone::core_zone_absorb,
            watcher::fs_watch,
            watcher::fs_unwatch,
            handoff::handoff_set_session,
            accessibility::read_screen,
            accessibility::probe_screen,
            accessibility::ui_click,
            permissions::permission_status,
            permissions::permission_advice,
            permissions::request_accessibility,
            automation::automation_call,
            knowledge::package_search,
            knowledge::github_search,
            knowledge::github_repo,
            knowledge::gitlab_repo,
            knowledge::gitee_repo,
            knowledge::codeberg_repo,
            knowledge::cve_search,
            knowledge::wiki_search,
            knowledge::stackoverflow_search,
            knowledge::hackernews_search,
            knowledge::developer_community_search,
            knowledge::dockerhub_search,
            knowledge::pubmed_search,
            knowledge::arxiv_search,
            knowledge::crossref_search,
            knowledge::openalex_search,
            knowledge::pubchem_search,
            knowledge::clinical_trials_search,
            knowledge::gitlab_search,
            knowledge::gitee_search,
            knowledge::maven_search,
            knowledge::packagist_search,
            knowledge::rubygems_search,
            knowledge::nuget_search,
            knowledge::homebrew_search,
            knowledge::mdn_search,
            knowledge::cdnjs_search,
            knowledge::bundlephobia_search,
            knowledge::devto_search,
            knowledge::steam_search,
            knowledge::iconify_search,
            knowledge::juejin_search,
            knowledge::codrops_search,
            knowledge::smashingmag_search,
            knowledge::awwwards_search,
            knowledge::v2ex_search,
            knowledge::segmentfault_search,
            knowledge::github_discussions_search,
            knowledge::github_trending,
            knowledge::infoq_search,
            knowledge::codeberg_search,
            knowledge::sourcegraph_search,
            local_discovery::local_discovery,
            local_discovery::local_models_discover,
            public_data::live_environment,
            game::game_scaffold,
            web_scaffold::web_scaffold,
            game_assets::generate_3d,
            game_assets::generate_sound,
            game_assets::generate_music,
            game_assets::generate_voice,
            game_assets::auto_rig,
            game_assets::generate_motion,
            game_assets::generate_texture,
            game_assets::search_game_assets,
            game_assets::download_asset,
            cleanup_stale,
            openlumind_ext::ol_frame,
            openlumind_ext::ol_unframe,
            openlumind_ext::ol_gateway_route,
            openlumind_ext::ol_parse_deep_link,
            openlumind_ext::ol_normalize_lang,
            openlumind_ext::ol_pick_language,
            openlumind_ext::ol_copy_image,
            openlumind_ext2::ol2_vision_shrink,
            openlumind_ext2::ol2_compare_versions,
            openlumind_ext2::ol2_traffic_light,
            openlumind_ext2::ol2_extractor_for,
            openlumind_ext2::ol2_is_old_copy,
            openlumind_ext3::ol3_text_encoding_detect,
            openlumind_ext3::ol3_coalesce,
            openlumind_ext3::ol3_registry_active,
            openlumind_ext4::ol4_clamp_region,
            openlumind_ext4::ol4_split_args,
            openlumind_ext4::ol4_normalize_root,
            openlumind_ext4::ol4_stale_copies,
            openlumind_ext5::ol5_diff_nodes,
            openlumind_ext5::ol5_toolchains,
            openlumind_ext5::ol5_normalize_code,
            openlumind_ext5::ol5_is_code,
            openlumind_ext6::ol6_account_inventory,
            openlumind_ext6::ol6_bidi_session_new,
            openlumind_ext6::ol6_bidi_navigate,
            openlumind_ext6::ol6_bidi_call_function,
            openlumind_ext6::ol6_bidi_parse_response,
            openlumind_ext6::ol6_safari_open,
            openlumind_ext6::ol6_safari_get_url,
            openlumind_ext6::ol6_safari_run_js,
            openlumind_ext6::ol6_lock_command,
            openlumind_ext6::ol6_should_lock,
            openlumind_ext6::ol6_agent_status,
            openlumind_ext7::ol7_clamp_wake,
            openlumind_ext7::ol7_no_progress_wake,
            openlumind_ext7::ol7_error_retry_delay,
            openlumind_ext7::ol7_agent_status,
            openlumind_ext7::ol7_set_state,
            openlumind_ext7::ol7_set_job,
            openlumind_agent::ol8_agent_status,
            openlumind_agent::ol8_report,
            openlumind_agent::ol8_inbox_poll,
            openlumind_agent::ol8_inbox_add,
            openlumind_agent::ol8_agent_set_state,
            openlumind_agent::ol8_agent_tick,
            openlumind_agent::ol8_agent_schedule,
            openlumind_agent::ol8_agent_progress,
            openlumind_agent::ol8_agent_set_job,
            openlumind_agent::ol8_agent_run_turn,
            openlumind_browser::olb_eval,
            openlumind_browser::olb_dbg_send,
            openlumind_browser::olb_dbg_detach,
            openlumind_browser::olb_dbg_attach,
            openlumind_browser::olb_tabs_close,
            openlumind_browser::olb_tabs_activate,
            openlumind_browser::olb_tabs_navigate,
            openlumind_browser::olb_tabs_create,
            openlumind_browser::olb_tabs_list,
            openlumind_browser::olb_status,
            openlumind_compat::browser_pane_tab,
            openlumind_compat::browser_page,
            openlumind_browser::browser_user_status,
            browser::browser_pdf,
            openlumind_compat::capture_screen,
            openlumind_compat::create_directory,
            openlumind_compat::apply_edits,
            openlumind_compat::capture_replay,
            openlumind_compat::capture_flows,
            openlumind_compat::capture_stop,
            openlumind_compat::capture_start,
            openlumind_compat::check_permissions,
            openlumind_compat::check_command_status,
            openlumind_compat::check_ci,
            openlumind_compat::check_errors,
            sysctl::app_icons,
            openlumind_compat::app_tier,
            openlumind_compat::app_menu,
            openlumind_compat::app_resolve,
            openlumind_compat::app_switch,
            openlumind_compat::app_start,
            openlumind_compat::app_control,
            openlumind_compat::clipboard_set,
            openlumind_compat::clipboard_get,
            openlumind_compat::apply_patch,
            openlumind_compat::append_file,
            openlumind_compat::create_api_key,
            openlumind_compat::create_invoice,
            openlumind_compat::agent_wallet_ensure,
            openlumind_compat::agent_wallet_balance,
            conversation_store::conversation_search,
            openlumind_ext7::ol7_schedule,
            openlumind_ext7::ol7_tick,
            secret_vault::secret_vault_list,
            secret_vault::secret_vault_set,
            secret_vault::secret_vault_note,
            secret_vault::secret_vault_delete,
            secret_vault::secret_vault_scrub,
            // 0.14.31 client parity: Terminal / Shell / Tasks
            terminal::term_adopt,
            terminal::term_attach,
            terminal::term_cwd,
            terminal::term_flow,
            terminal::term_foreground_ids,
            terminal::term_retag,
            terminal::term_revive_take,
            shell_env::shell_capabilities,
            tasks::task_cancel_stale_captures,
            // 0.14.31 client parity: Git & Worktrees
            git::git_toplevel,
            git::git_stage_paths,
            git::git_commit_paths,
            git::git_fetch_incoming,
            git::git_archaeology,
            git::git_kept_worktrees,
            git::git_worktree_info,
            git::git_worktree_open,
            git::git_worktree_reopen,
            git::git_worktree_finish,
            git::git_worktree_stale,
            // 0.14.31 client parity: Files / Trash / Local Port
            files::trash_path,
            files::restore_trashed,
            files::edit_text_file,
            files::find_files_scan,
            files::grant_read_path,
            files::text_file_encoding,
            files::clipboard_file_paths,
            files::local_port_in_use,
            // 0.14.31 client parity: Crypto / Confidential / LSP / System / Deep-link
            local_crypto::local_crypto_key_lost,
            local_crypto::local_crypto_init_error,
            confidential::confidential_set_mode,
            confidential::confidential_set_company_hosts,
            confidential::confidential_verify,
            confidential::gateway_route,
            confidential::deep_link_focus,
            confidential::deep_link_take,
            confidential::open_privacy_settings,
            confidential::teach_self_pid,
            confidential::system_installed_apps,
            confidential::system_run_applescript,
            lsp::lsp_server_status,
            lsp::lsp_install,
            // 0.14.31 client parity: SSH
            ssh::ssh_config_read,
            ssh::ssh_key_files,
            ssh::ssh_probe,
            ssh::ssh_open,
            ssh::ssh_secret_set,
            ssh::ssh_secret_delete,
            ssh::ssh_secret_type,
            // 0.14.31 client parity: Login Vault
            login_vault::login_vault_status,
            login_vault::login_vault_set_totp,
            login_vault::login_vault_list,
            login_vault::login_vault_forget,
            login_vault::login_mailbox_status,
            login_vault::login_mailbox_set,
            login_vault::login_mailbox_forget,
            login_vault::login_fill_app,
            login_vault::login_fill_browser,
            login_vault::login_fill_code_browser,
            // 0.14.32 client parity: Tier-1 startup, language, workspace & setup bundle
            files::ensure_and_register_workspace_root,
            platform_b1::ui_geo_country,
            platform_b1::ui_language_read,
            platform_b1::ui_language_save,
            platform_b1::disk_free,
            platform_b1::crash_log_since,
            platform_b1::self_integrity_status,
            platform_b1::codebase_health_scan,
            codebase_health::codebase_write_diagnostics,
            files::write_text_file_diagnosed,
            platform_b1::setup_bundle_export,
            platform_b1::setup_bundle_import,
            platform_b1::office_addin_status,
            platform_b1::prepare_update_install,
            // 0.14.31 client parity: Browser Bridge
            browser_parity::browser_set_blocked_sites,
            browser_parity::browser_permissions,
            browser_parity::browser_close_session,
            browser_parity::browser_pane_tabs,
            browser_parity::browser_user_act,
            browser_parity::browser_study_page,
            browser_parity::browser_mirror_available,
            browser_parity::browser_mirror_start,
            browser_parity::browser_mirror_stop,
            browser_parity::browser_mirror_window,
            browser_parity::browser_mirror_input,
            browser_parity::browser_mirror_console,
            browser_parity::browser_firefox_attach,
            browser_parity::browser_firefox_act,
            browser_parity::browser_firefox_close,
            browser_parity::browser_safari_attach,
            embedded_browser::embedded_browser_sync_bounds,
            // 0.14.31 client parity: Media / Pack / Skills / Preview / Utility
            media_tools::skills_fetch_file,
            media_tools::openlumind_pack,
            media_tools::openlumind_unpack,
            media_tools::software_inventory,
            media_tools::run_ffmpeg,
            media_tools::transform_image,
            sprite_sheet::align_sprite_sheet,
            media_tools::static_site_open,
            mcp::mcp_environment_manifest,
            mcp::mcp_tool_pin_review,
            mcp::mcp_tool_pin_approve,
            cyber_defense::cyber_defense_repo_scan_cmd,
            cyber_defense::cyber_defense_hunt_cmd,
            media_tools::test_report_open,
            media_tools::allow_media_preview,
            media_tools::avatar_cache_list,
            media_tools::avatar_cache_fetch,
            media_tools::deck_print_pdf,
            media_tools::deck_snapshot_png,
            media_tools::design_export_png,
            media_tools::assembly_frame_capture,
            media_tools::office_preview,
            media_tools::webview_snapshot,
            media_tools::workflow_frame_open,
            media_tools::workflow_frame_close,
            visualize_frame::visualize_frame_reset,
            visualize_frame::visualize_frame_open,
            visualize_frame::visualize_frame_close,
            hide_main_window,
            window_material::window_material_sync,
            media_tools::music_now,
            media_tools::photo_search,
            rea_module::rea_module_state,
            rea_module::rea_module_save_state,
            rea_module::rea_module_update_settings,
            rea_module::rea_module_set_enabled,
            rea_module::rea_probe_env,
            rea_module::rea_install_managed,
            rea_module::rea_uninstall_managed,
            rea_module::rea_run_doctor,
        ];
    #[cfg(feature = "legacy-compat")]
    let invoke_handler = wrap_legacy_compat_handler(invoke_handler);
    builder
        .invoke_handler(invoke_handler)
        .build(context)
        .expect("error while building OpenLumind")
        .run(|handle, event| {
            match event {
                // Cmd+Q (macOS) / Alt+F4 (Windows): the OS asked the app to quit.
                // Prevent immediate exit so the WebView has time to flush session
                // state (open tabs, chat history, unsaved buffers) to disk. Without
                // this, the process dies before the async store.save() finishes and
                // the user loses their workspace on reopen.
                tauri::RunEvent::ExitRequested { api, .. } => {
                    use std::sync::atomic::{AtomicBool, Ordering};
                    static EXITING: AtomicBool = AtomicBool::new(false);
                    if EXITING.swap(true, Ordering::SeqCst) {
                        return; // already handling exit
                    }
                    api.prevent_exit();
                    use tauri::Emitter;
                    let _ = handle.emit("app-will-exit", ());
                    let h = handle.clone();
                    std::thread::spawn(move || {
                        use tauri::Manager;
                        // 前端监听 app-will-exit 后会同步落盘并调用 getCurrentWindow().destroy()。
                        // 轮询等待全部窗口关闭后再清理，既能提前完成退出，也能在 3 秒兜底超时时显式告警。
                        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
                        while std::time::Instant::now() < deadline {
                            if h.webview_windows().is_empty() {
                                break;
                            }
                            std::thread::sleep(std::time::Duration::from_millis(50));
                        }
                        let remaining = h.webview_windows().len();
                        if remaining > 0 {
                            eprintln!(
                                "[exit] timed out after 3s with {remaining} window(s) still open; forcing teardown"
                            );
                        }
                        h.state::<terminal::TerminalState>().reset_all_blocking(std::time::Duration::from_secs(2));
                        h.state::<lsp::LspManager>().stop_all();
                        h.state::<debug::DebugManager>().stop_all();
                        proxy::stop_all(&h.state::<proxy::ProxyState>());
                        mcp::stop_all();
                        rea_module::teardown_on_exit();
                        automation::stop();
                        mobile::stop();
                        local_brain::stop();
                        browser::close_all_blocking(std::time::Duration::from_secs(3));
                        std::process::exit(0);
                    });
                }
                // 点击 Dock 图标：把藏在后台的主窗口拿回来。
                //
                // hide() 之后 macOS 不会自己重建窗口；不接 Reopen，用户关一次窗口
                // 就只能 Cmd+Q 了。handle.show() 顺带处理 Cmd+H 隐藏整个应用的情况，
                // unminimize 处理窗口是最小化而不是隐藏的情况。
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen { .. } => {
                    use tauri::Manager;
                    MAIN_HIDE.cancel();
                    let _ = handle.show();
                    if let Some(window) = handle.get_webview_window("main") {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
                // Normal exit (last window closed, or the safety timer above fired).
                tauri::RunEvent::Exit => {
                    use tauri::Manager;
                    handle.state::<terminal::TerminalState>().reset_all_blocking(std::time::Duration::from_secs(2));
                    handle.state::<lsp::LspManager>().stop_all();
                    handle.state::<debug::DebugManager>().stop_all();
                    proxy::stop_all(&handle.state::<proxy::ProxyState>());
                    mcp::stop_all();
                    automation::stop();
                    local_brain::stop();
                    browser::close_all_blocking(std::time::Duration::from_secs(3));
                }
                _ => {}
            }
        });
}

#[cfg(feature = "legacy-compat")]
fn wrap_legacy_compat_handler(
    base: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let Some(cmd) = openlumind_legacy_compat::match_pack_command(invoke.message.command())
        else {
            return base(invoke);
        };
        let payload = match invoke.message.payload() {
            tauri::ipc::InvokeBody::Json(value) => value.clone(),
            tauri::ipc::InvokeBody::Raw(_) => {
                invoke
                    .resolver
                    .invoke_error(tauri::ipc::InvokeError::from("invalid JSON payload"));
                return true;
            }
        };
        let resolver = invoke.resolver;
        tauri::async_runtime::spawn(async move {
            match cmd {
                openlumind_legacy_compat::LegacyPackCommand::Pack => {
                    match openlumind_legacy_compat::parse_pack_args(&payload) {
                        Ok((files, out_path)) => {
                            resolver.respond(
                                media_tools::openlumind_pack(files, out_path)
                                    .map_err(tauri::ipc::InvokeError::from),
                            );
                        }
                        Err(err) => resolver.invoke_error(tauri::ipc::InvokeError::from(err)),
                    }
                }
                openlumind_legacy_compat::LegacyPackCommand::Unpack => {
                    match openlumind_legacy_compat::parse_unpack_args(&payload) {
                        Ok(path) => {
                            resolver.respond(
                                media_tools::openlumind_unpack(path)
                                    .map_err(tauri::ipc::InvokeError::from),
                            );
                        }
                        Err(err) => resolver.invoke_error(tauri::ipc::InvokeError::from(err)),
                    }
                }
            }
        });
        true
    }
}

#[cfg(all(test, desktop))]
mod tests {

    /// 反漂移：Windows 的应用清单**只能有一份**。
    ///
    /// 踩过的坑：build.rs 为了补 DPI 感知，自己写了一份只含 dpiAwareness 的清单，
    /// 用 `/MANIFESTINPUT` + `/MANIFEST:EMBED` 交给链接器；而 tauri-build 本来就会
    /// 嵌一份自己的。两份 MANIFEST 都是 id 1，链接期直接失败：
    ///   CVTRES : fatal error CVT1100: duplicate resource. type:MANIFEST, name:1
    /// 结果是那次修复让 **Windows 整个编不出来**，而 `cargo xwin check` 是绿的——
    /// check 不做链接，冲突只在链接期出现，一直到 CI 才炸。
    ///
    /// 正确做法：把要加的东西并进 tauri-build 要嵌的那一份里（app_manifest）。
    #[test]
    fn windows_app_manifest_is_embedded_exactly_once() {
        let src = include_str!("../build.rs");
        let code: String = src
            .lines()
            .filter(|l| {
                let t = l.trim_start();
                !t.starts_with("//") && !t.starts_with("///")
            })
            .collect::<Vec<_>>()
            .join("\n");
        assert!(
            !code.contains("MANIFESTINPUT"),
            "build.rs 又自己往链接器塞了一份清单 —— 和 tauri-build 嵌的那份撞车，Windows 链接会失败"
        );
        assert!(
            code.contains("app_manifest(WINDOWS_APP_MANIFEST)"),
            "清单没有交给 tauri-build 嵌 —— 要加的东西必须并进它那一份里"
        );
        // 替换掉默认清单之后，默认里那些该有的都得带上，缺一样都是回归。
        for needle in [
            "Microsoft.Windows.Common-Controls",
            "compatibility.v1",
            "asInvoker",
            "PerMonitorV2",
        ] {
            assert!(
                code.contains(needle),
                "清单里少了 {needle} —— 它替换了 tauri-build 的默认清单，默认里有的不能丢"
            );
        }
    }
    use super::should_open_devtools_on_startup;

    #[test]
    fn signin_deep_link_accepts_registered_scheme_and_fail_closes_nonce() {
        let nonce = "0123456789abcdef0123456789abcdef";
        let ok = url::Url::parse(&format!("openlumind://signin?nonce={nonce}")).unwrap();
        assert_eq!(super::signin_nonce(ok).as_deref(), Some(nonce));
        for bad in [
            "legacy-scheme://signin?nonce=0123456789abcdef",
            "https://signin?nonce=0123456789abcdef",
            "openlumind://focus?nonce=0123456789abcdef",
            "openlumind://signin",
            "openlumind://signin?nonce=",
            "openlumind://signin?nonce=zzzz",
            &format!("openlumind://signin?nonce={}", "a".repeat(65)),
        ] {
            assert!(super::signin_nonce(url::Url::parse(bad).unwrap()).is_none(), "{bad}");
        }
    }

    #[test]
    fn devtools_stay_closed_on_startup() {
        assert!(!should_open_devtools_on_startup());
    }

    #[test]
    fn asset_protocol_scope_does_not_expose_appdata_or_home() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let scope = conf["app"]["security"]["assetProtocol"]["scope"]
            .as_array()
            .expect("assetProtocol.scope array");
        for entry in scope {
            let s = entry.as_str().unwrap_or_default();
            assert!(!s.contains("$APPDATA"), "assetProtocol must not expose $APPDATA: {s}");
            assert!(!s.contains("$HOME"), "assetProtocol must not expose $HOME: {s}");
            assert_ne!(s, "**");
            assert_ne!(s, "/**");
        }
    }

    #[test]
    fn main_hide_coordinator_deduplicates_and_reopen_cancels_stale_generation() {
        let coord = super::MainHideCoordinator::new();
        assert!(!coord.is_pending());

        // First fullscreen hide request acquires a ticket and marks pending.
        let t1 = coord.try_begin_deferred().expect("first deferred hide should start");
        assert!(coord.is_pending());
        assert!(coord.is_current(t1));

        // Second concurrent hide request (e.g., frontend follow-up) is deduplicated.
        assert!(coord.try_begin_deferred().is_none());

        // Dock Reopen cancels the pending hide by advancing the generation.
        coord.cancel();
        assert!(!coord.is_pending());
        assert!(!coord.is_current(t1));
        assert!(
            !coord.finish_if_current(t1),
            "stale hide task must not hide the window after Reopen"
        );

        // A subsequent fullscreen hide after Reopen gets a fresh generation and completes cleanly.
        let t2 = coord.try_begin_deferred().expect("new deferred hide after cancel");
        assert_ne!(t1, t2);
        assert!(coord.is_pending());
        assert!(coord.finish_if_current(t2));
        assert!(!coord.is_pending());
        // Finishing twice must not succeed.
        assert!(!coord.finish_if_current(t2));
    }
}

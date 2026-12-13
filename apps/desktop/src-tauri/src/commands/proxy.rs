use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::Manager;

use crate::proxy;

/**
 * **回环代理的命令与会话状态（按需惰性启动，复用 Tauri 内置 Tokio 运行时）**。
 *
 * 相比旧版在应用启动时就额外创建第二套 `tokio::runtime::Runtime::new()` 多线程池并监听回环端口：
 * - 不使用 AI 时，零多余运行时线程、零本地监听端口；
 * - 首次需要模型通道（`proxy_session` / `provider_run` / `provider_check`）时，直接在 Tauri 既有的
 *   `tauri::async_runtime` 上按需启动并缓存 `ProxyHandle`；
 * - 令牌依然只在 Rust 侧托管、不进 URL、不落盘，随应用退出自动销毁。
 */
pub struct ProxyState {
    pub(crate) session: Mutex<Option<proxy::server::ProxyHandle>>,
    start_failed: AtomicBool,
}

impl ProxyState {
    /// 启动时只建立空容器，不绑定端口、不启后台任务。
    pub fn lazy() -> Self {
        Self {
            session: Mutex::new(None),
            start_failed: AtomicBool::new(false),
        }
    }

    pub fn new(session: Option<proxy::server::ProxyHandle>) -> Self {
        let failed = session.is_none();
        Self {
            session: Mutex::new(session),
            start_failed: AtomicBool::new(failed),
        }
    }

    /// 传输通道是否可用：尚未尝试启动（惰性待命）或已成功启动均为 `true`，仅启动真实失败后返回 `false`。
    pub fn is_available(&self) -> bool {
        !self.start_failed.load(Ordering::Relaxed)
    }

    /// 在异步上下文中确保回环代理已启动（不跨 `.await` 持有 `std::sync::Mutex`）。
    pub async fn ensure_started_async(&self) -> Result<(), String> {
        {
            let guard = self.session.lock().map_err(|_| "the proxy state is poisoned".to_string())?;
            if guard.is_some() {
                return Ok(());
            }
        }
        match proxy::server::start().await {
            Ok(handle) => {
                let mut guard = self.session.lock().map_err(|_| "the proxy state is poisoned".to_string())?;
                if guard.is_none() {
                    *guard = Some(handle);
                }
                self.start_failed.store(false, Ordering::Relaxed);
                Ok(())
            }
            Err(_) => {
                self.start_failed.store(true, Ordering::Relaxed);
                Ok(())
            }
        }
    }

    /// 在阻塞线程（如 `provider_run` / `provider_check`）中按需启动回环代理，复用 Tauri 内置异步运行时。
    pub fn ensure_started_blocking(&self) -> Result<(), String> {
        {
            let guard = self.session.lock().map_err(|_| "the proxy state is poisoned".to_string())?;
            if guard.is_some() {
                return Ok(());
            }
        }
        match tauri::async_runtime::block_on(proxy::server::start()) {
            Ok(handle) => {
                let mut guard = self.session.lock().map_err(|_| "the proxy state is poisoned".to_string())?;
                if guard.is_none() {
                    *guard = Some(handle);
                }
                self.start_failed.store(false, Ordering::Relaxed);
                Ok(())
            }
            Err(_) => {
                self.start_failed.store(true, Ordering::Relaxed);
                Ok(())
            }
        }
    }
}

/// **把回环代理的地址与令牌交给前端**（首次调用按需启动代理服务器）。
///
/// 返回的 `baseUrl` **不含令牌**（它进 URL 就会进浏览器历史与日志）；
/// 令牌单独一个字段，前端每次现取、不缓存。
#[tauri::command]
pub async fn proxy_session(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    let state = app.try_state::<ProxyState>().ok_or("the proxy is not initialised")?;
    state.ensure_started_async().await?;
    let session = state.session.lock().map_err(|_| "the proxy state is poisoned".to_string())?;
    Ok(session.as_ref().map(|handle| {
        serde_json::json!({
            "baseUrl": handle.base_url(),
            "token": handle.token(),
            "cancelled": handle.is_cancelled()
        })
    }))
}

/// **取消当前运行**（用户按了停止）。幂等：未启动或重复取消均如实返回而不报错。
#[tauri::command]
pub fn proxy_cancel(app: tauri::AppHandle) -> Result<bool, String> {
    let state = app.try_state::<ProxyState>().ok_or("the proxy is not initialised")?;
    let session = state.session.lock().map_err(|_| "the proxy state is poisoned".to_string())?;
    match session.as_ref() {
        Some(handle) => {
            handle.cancel();
            Ok(true)
        }
        // 没有会话时**如实回 false**，不触发惰性启动，也不假装取消成功。
        None => Ok(false),
    }
}

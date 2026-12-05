---
status: active
verified_at: 2026-12-05
source_of_truth: product/app/src-tauri/src/net_guard.rs
---

# ADR-001：客户端分级出网 SSRF 与 Resolve-Then-Pin IP 防护

## 背景与冲突

早先 `net.rs` 放行回环与内网且仅做请求前 URL 校验（把原 URL 交回 `reqwest` 二次解析），既无法防止两阶段 DNS Rebinding，又允许代理配置或暗中访问云元数据/内网服务；但桌面 IDE 的通用 HTTP 调试、本地生图模型与内置浏览器又必须能连接用户本机 `127.0.0.1` / `localhost` / `[::1]` 服务。

## 决策

在 `product/app/src-tauri/src/net_guard.rs` 建立**唯一客户端出网守卫**，强制分级策略与两阶段防重绑定：

1. **`EgressPolicy::PublicOnly`**：永久封禁云元数据（`169.254/16`、`fe80::/10`、`fd00:ec2::254`）、回环（`127/8`、`::1`）、RFC 1918 私网（`10/8`、`172.16/12`、`192.168/16`）、CGNAT（`100.64/10`）、ULA（`fc00::/7`）、IPv4-mapped IPv6（`::ffff:...`）、多播/广播及非 `http(s)` 协议。接入：`download_file`、`skills_fetch_file`、`avatar_cache_fetch`、`photo_search`、`browser_study_page`、`web_fetch`（手动逐跳重验，最多 5 跳）。
2. **`EgressPolicy::AllowLoopback`**：仅在 `PublicOnly` 基础上额外放行本机回环 `127/8` 与 `::1`，**依然封禁全部 RFC 1918 私网与云元数据**。接入：`http_request`、`generate_image`、`embedded_browser`。
3. **Resolve-Then-Pin + 禁环境代理**：先异步解析 DNS 并全量校验，再通过 `build_pinned_client` 调用 `reqwest::ClientBuilder::resolve_to_addrs` 钉死已校验 IP、`redirect::Policy::none()`、并加 `.no_proxy()`（实测 macOS 系统代理会绕过 `resolve_to_addrs`）。
4. **IPv6 `::1` 优先判定**：`is_ipv6_blocked` 必须在 `v6.to_ipv4()` 前先判断 `v6.is_loopback()`，避免 Rust 将 `::1` 映射成 `0.0.0.1` 导致本地 IPv6 回环被误杀。

## 守卫

- `cargo test --locked --lib -- net_guard`（含 `169.254.169.254`、`[::ffff:169.254.169.254]`、`[fd00:ec2::254]`、`file://`/`gopher://` 及真实本地 TCP 两阶段 DNS Rebinding 测试）。

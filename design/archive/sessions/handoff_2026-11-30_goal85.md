# Goal 85% 交接（2026-11-30，最终版——目标已达成收口）

> 状态变更史：blocked（等窗口）→ 用户「开始浏览器联调」→ 浏览器簇 V3 达成 → 85% 收口 → 源码版实验与回滚。当前为最终态，本文其余部分保留作过程追溯。最新口径见 `design/status/复刻进度总览.md` 与 `design/status/session_log_2026-11-30_OpenLumind.md` 的「续」节。

## 现状（全部已验证）
- 全量测试 350 ALL GREEN（83 文件 / 327 断言 / 19 node）。
- 网关：Docker 容器 `openlumind-local-brain` 常驻（127.0.0.1:8787，restart unless-stopped）；`bash product/scripts/docker_gateway.sh status`。
- App：`~/Applications/OpenLumind.app` 运行中；备份 `*.bak-20261130-*`。
- 模块等价：V3≈7（local_crypto/protocol三线/mse/sync2往返/网关真实e2e/handoff/store schema）、V2≈102（九个新批次：desktop2/media2/sync2/guard2/remote2/git2/mirror2/deeplink2/assist2/misc2/store2/browser_v3）、V1≈21（OS/UI绑定+语义封顶+按口径替换的云端模块）。
- 移动端暂缓（用户指示，2026-11-30）：mobile 簇纯逻辑核已 V2，V3 本无 Xcode 封顶，不在剩余路径里。

## 阻塞条件（blocked 依据）
浏览器簇 V3 真实 attach 与 app 侧 UI 验证都需要「服务窗口」：
1. Chrome 运行且加载 `product/openlumind_browser/extension`（扩展拉起 native host → 桥 48630）。
2. mobile：本机无 Xcode（无 simctl），按指示暂缓。
连续 ≥3 轮（goal round 14–17）无窗口，离线增量已穷尽（11–16 轮已榨干）。

## 窗口开启后的恢复命令（每条都验证过）
1. 浏览器 V3 attach：`python3 product/scripts/browser_v3_roundtrip.py`（桥不在 exit 2；成功跑出 V3 ATTACH EVIDENCE COMPLETE）。预检：`python3 product/recon/browser_v3/test_browser_v3.py`（ready_for_v3=true 已实测）。
2. 加载扩展：Chrome → 扩展开发者模式 → 加载已解压 `product/openlumind_browser/extension`（ID fbeopeefklpncoppagkjephphmmjknfa 由 manifest key 推导，已与注册的 allowed_origins 逐字对齐）。
3. 真实三线 e2e（网关翻译，magpie 上游）：`MDO_REAL_E2E=1 product/local_brain_gateway/.venv/bin/python product/recon/gap_v2batch/test_gateway_real.py`。
4. handoff 运行态：`python3 product/scripts/handoff_live_probe.py`（app 运行时 exit 0，已实测）。
5. 磁盘数据模型：`python3 product/recon/store2/store2.py`（只读）。

## 关键不变量（改代码前先读）
- 注册表条目：显示名/上游名分离（upstreamModel），baseUrl 恒为本地网关，上游真身存 upstreamBase/Key（服务端 only，redact 后外发）。
- 容器内 loopback 上游必须走 OPENLUMIND_HOST_ALIAS=host.docker.internal 重写；自环守卫在重写之前。
- /api/me 在 MSE 豁免列表（弹窗依赖）；`patch_mse_exempt.py` 重建时重放。
- 客户端 localStorage / Tauri settings.json / 网关注册表三层都要同步清（Av.restore 时间戳合并会复活旧条目）。
- 提交纪律：测试独立跑 → exit 0 → 全量绿 → 才 commit；变异验证先断言 target 在文件中存在。

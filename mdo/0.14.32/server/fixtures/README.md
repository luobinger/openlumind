# 夹具说明

这些脚本是**验收清单**，不是行为等价的证明。默认从 OL 仓库根目录运行。

## 1. `test_prompt_delta.py`

检查 OL 的 `product/server/prompts/` 是否已经吸收 0.14.32 服务端提示的关键增量。它假设按 `alignment/OL-DELTA-MAP.md` 的建议拆出：

- `delivery_contract.txt`
- `corrections.txt`
- `temperament.txt`
- `humor.txt`

如果你选择并入 `agent_core.txt` / `voice.txt` 而不新建文件，改脚本里的 `CHECKS` 路径即可；检查的关键词不变。

## 2. `test_tool_delta.py`

检查 `tools_01431.json` 是否包含 9 个新工具、`machine`/`devices`/`browser`/`remote` 的新 action，以及 `bash.cwd`。这是目录层检查；真实执行仍要看 Rust 侧 handler 与审批门。

## 3. `test_skill_delta.py`

检查 `bundled_skills` 是否包含 4 个新技能与 `reverse-engineering` 的两个新脚本。它不检查内容是否与上游逐字一致，因为 OL 的本地改写版是有意分叉的。

## 4. `test_branding_guard.py`

检查 OL prompt 里没有 MDO 的提交/PR 署名与 `michaelide.xyz`。这个应**现在就是绿的**；如果变红，说明复制服务端提示时把 MDO 品牌带进来了。

## 5. `scan_untrusted.py`

对抓取包做静态安全扫描。整包运行时会出现 31 条 `injection_phrase` 自命中（服务端提示自己引用的 `"reveal the key"` 示例、扫描器自身、`scan.json` 记录）。这是预期的；人工只看 `raw/` 与 `skills/added|updated/` 的新增命中。

## 当前预期

- 2026-12-12 实施后：`test_prompt_delta.py`、`test_skill_delta.py`、`test_branding_guard.py`、`test_low_risk_tools.py` 绿；`test_tool_delta.py` 仍红，因为剩余 6 个新工具还没进 OL 目录（等 Rust/RPC handler）。
- 结果记录：`RUN-2026-12-12.txt`（实施前）与 `RUN-2026-12-12-after.txt`（实施后）。
- `scan_untrusted.py` 仍可能因自命中返回 1，按上面的说明人工审阅。
- 最后再跑 `bash product/recon/run_offline.sh`、`cd product/app && npm test`、`cd product/app/src-tauri && cargo test --locked --lib`。

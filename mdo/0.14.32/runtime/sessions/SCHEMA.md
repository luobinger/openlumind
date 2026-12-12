# sessions（MDO 运行态）

MDO 在 `~/.mrdayone/sessions/` 下维护：

- `INDEX.md`：开着的会话按项目分组；每行是 `名字 · 模式 · 状态 · 最近要求 · 开始时间`，链接到项目记忆目录里的会话 markdown。
- `<sessionId>.json`：每个会话一条，字段见 `session.schema.json`（sessionId/name/cwd/mode/model/task/status/turns/heartbeatAt/instance/window/kind/entrypoint/memoryFile）。
- 每项目 markdown 摘要：固定三节「停在哪 / 做过的事 / 改过的文件」，见 `PROJECT-SUMMARY.template.md`。

这三节是 MDO “续跑”的真实形态：不是 SQLite 的 step 账本，而是给人/下一个会话读的摘要。

## OL 现状

`product/app/src-tauri/src/session_registry.rs` 已有 `~/.openlumind/sessions/registry.json`（跨窗口 live/here/mine），但没有 `INDEX.md`、每会话 JSON、每项目 markdown 摘要。

## OL 落点

- 在 `session_registry.rs` 的 `put/beat/remove` 后生成 `INDEX.md` 与每会话 JSON；beat 路径做节流（例如 ≥5s 或状态变化才写）。
- 项目 markdown 摘要由会话收尾/停止钩子写：从 transcript 取最后动作、关键回执、改动文件；没有数据时明确写“未知”，不编。
- 测试：put 两个不同 cwd 的会话 → INDEX 两组；remove 一个 → 组消失；损坏 registry 不产生半截 INDEX。

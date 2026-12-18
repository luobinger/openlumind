# Legacy Frontend Patch Pipeline (Archived)

- **归档日期**：`2026-12-19`
- **来源 Commit**：`3f952e9a`（`feat/frontend-pure-source` Phase 4-B2 切流前基线）
- **无损回退锚点**：
  - `dev` @ `802732af`
  - `main` @ `6dc2a70e`

## 归档清单

本目录保存 Phase 4-B2 切流前使用的旧补丁链构建资产（仅供历史追溯，不参与现行 `src-next/` -> `dist-next/` 纯源码构建）：

- `frontend-baseline.zip` / `frontend-baseline.sha256`：旧版解包前端快照基线
- `prepare_dist.sh`：原 `product/scripts/prepare_dist.sh` 补丁注入与校验脚本
- `patches/patch_*.py`：原 `product/release/frontend/patch_*.py` 字节/正则补丁脚本
- `scripts/ol_*.js`：原 `product/release/frontend/ol_*.js` 运行时注入脚本

## 保留在原位未归档的稳定资源

以下资源仍被纯源码前端 `product/app/src-next/` 或活跃测试直接引用，故保留在 `product/release/frontend/`：

- `product/release/frontend/ui/`（含 `icons3d/*.webp`）：被 `product/app/src-next/shared/icons/icons3d.ts` 与 `product/app/test/design-system-tokens.test.mjs` 直接引用
- `product/release/frontend/agent/`：被 `product/app/test/agent-runtime-evidence.test.mjs` 与 `product/app/test/wave3-context-host.test.mjs` 直接引用
- `product/release/frontend/ol-theme.css`、`rea-icon.png`、`superadmin-avatar.webp`：历史稳定静态资源与网关头像路径对照

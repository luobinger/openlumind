# 2026-12-04 密钥库命令缺失与自定义模型拉取「密钥不对」修复

> 分支：`verify/final-package`（基于 `1bfc67a`，含同日外部压缩线路修复）
> 本轮先全面验证，再写文档，最后打包安装；哈希与装包结果在文末补齐。

## 一、存密钥报「系统钥匙串存取失败：Command secret_vault_set not found」

### 根因
不是钥匙串故障，是 **Tauri 命令没注册**：

- `product/app/dist/assets/main-DJf8tMan.js` 的 vault 模块调用 5 个命令
  `secret_vault_{list,set,note,delete,scrub}`；后端 `generate_handler!` 一个都没注册，
  `src-tauri/src/` 下也没有对应模块，只有 `product/recon/secret_vault/secret_vault.py`
  这份从未接入的 Python 逆向参考。
- 前端错误映射 `hc()` 只认 `SECRET_VAULT_*` 错误码，其它异常一律 fallback 到
  `secretVault.err.keychain`（「系统钥匙串存取失败：{why}」），于是「命令找不到」
  被显示成钥匙串故障。

### 改动
- 新增 `product/app/src-tauri/src/secret_vault.rs`，注册 5 个命令。值存 macOS
  Keychain（service `Mr. Day One 密钥库`），备注存 0600 原子 JSON 索引；`list`
  只回名字/备注不回值，`scrub` 打码后回传，错误统一 `SECRET_VAULT_*` 前缀。
- 名字拒绝系统变量（PATH/HOME 等），备注含密钥值时拒绝写入（备注会发给模型）。
- 索引先提交、钥匙串失败时回滚，避免留下无索引的孤儿条目。

## 二、编辑已有自定义模型后点「拉取模型」报「密钥不对，或这个密钥没有列模型的权限」

### 根因
占位符被当成真密钥：

- Managed 模式下真密钥只在网关 0600 库里。`ol_model_store.js:118` 把已保存模型的
  `apiKey` 映射成 `••••••••（已保存）`；编辑时 `main.js` 把这个占位符回填进密钥框。
- 「拉取模型」把它原样塞进 `Authorization: Bearer` 直连上游 → 401 → 报「密钥不对」。
- 删掉重建时用户手输真 key，所以拉取成功——与用户现象完全吻合。
- 讽刺的是服务端早有解法：`gateway.py::_probe_key()` 专门识别这种占位符并按
  `upstreamBase` 回注册表取真 key，`_relay_model_list()` 用它代发；只是前端这条
  拉取路径绕开了它。

### 改动（改在打包源，不是历史源码）
正式 dist 由 `prepare_dist.sh` 从 `product/release/frontend` 固定快照 materialize，
`product/app/src/main.js` 是历史源码，不进包。因此分两层落改动：

1. **打包源 `product/release/frontend/ol_model_discovery.js`**：
   - 新增 `isMaskedKey()`（判据与网关 `_masked_key` 对齐：含非 ASCII 即占位符）。
   - 占位符不再走有 ASCII 头校验的 `/api/byo/relay-fetch`，改走网关 `GET /v1/models`
     并带 `x-ide-byo-base`/`x-ide-byo-key`，由网关按 base 回注册表取真 key 代发。
   - 真 key 仍走原来的 relay-fetch 透明转发。
2. **历史源码 `product/app/src/main.js` + `src/agent/wire-protocol.js`**：
   同一逻辑补进旧 UI 路径（`cmKeyIsMasked()`），避免旧路径以后再被启用时复发。
3. **测试与驱动**：
   - 新增 `product/release/frontend/test_model_discovery.mjs`（3 项：占位符走
     `/v1/models`、真 key 走 relay-fetch、非托管不接管），变异验证通过。
   - `managed_bootstrap/release_discovery.mjs` 删掉占位符走老路径的旧断言
     （那是被修掉的错误行为），`legacyCalls` 期望由 2 改为 1。

### 边界
网关 `_probe_key` 按 `upstreamBase` **精确匹配**注册表。若编辑时连上游地址一起改了，
新地址匹配不到旧条目，仍需重新填一次密钥；地址不变只改模型名/勾选/价格的常规编辑
现在直接拉取即可。

## 三、验证

| 项目 | 结果 |
| --- | --- |
| `cd product/app && npm test` | 3979 项，3978 通过 / 0 失败 / 1 跳过 |
| `cd product/app/src-tauri && cargo test --lib` | 692 通过 / 0 失败 / 19 ignored |
| `cd product/app/src-tauri && cargo check --lib` | 通过（50 项既有 warning） |
| `secret_vault` 专项单元测试 | 4/4 通过 |
| `release/frontend/test_model_discovery.mjs` | 3/3 通过，变异验证有效 |
| `prepare_dist.sh`（apply + `--check`） | 全补丁链与既有回归 PASS |

## 四、打包与装包

- `bash product/scripts/install_app.sh build`：成功，`bundle id ai.openlumind`、
  签名 `Lumind Local Signing`，随包资源 `{bundled_skills:89, files:1516,
  knowledge_chunks:2046, resource_version:44514b5e…, tools:144, tools_v2:142}`。
- `install_app.sh install` + `verify`：已覆盖安装到 `~/Applications/OpenLumind.app`，
  `michael-ide` SHA-256 `27341f7fc3d448a79c14a1e847d376feb0544402cde9c331f2bc67a8534ad427`。
  回滚点 `OpenLumind.app.bak-20261204-173333` 保留，未擅自删除。
- 装包内核验：二进制已含 `secret_vault_{set,list,delete,note,scrub}` 五个命令；
  `dist/assets/ol_model_discovery.js` 含 `isMaskedKey` 与 `x-ide-byo-base` 分支。
- 真窗口启动：进程 PID 35515 运行，`/health` 返回 `status:ok`、`managed:true`、
  `knowledge_chunks:2046`、`tools:144`。

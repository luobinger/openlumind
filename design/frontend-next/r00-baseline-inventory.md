---
status: active
verified_at: 2026-12-23
source_of_truth: product/app/src-next/
---

# R00 静态基准与入口清点表（2026-12-23）

本表承接 [原版界面复刻方案与执行交接](original-app-parity.md) 的 R00 首轮静态清点与 R01 自定义模型补差记录。**本机 `~/Applications/` 与 `/Applications/` 未检出日常正式版 `OpenLumind.app`（`83258131…`），因此所有「外观」列当前均保持「未执行」或「环境阻塞」，禁止宣称像素级一致。**

## 1. 锁定 `main` 静态参照清单

参照提交：`6dc2a70e8ca07cc82ccf044cbe9f8b25e1e6aa42`（`main` / `origin/main` 均一致）。

| 原版参照文件（`product/release/frontend/`） | Git Blob SHA-1 | 行数 | 字节数 | Next 对应落点（`product/app/src-next/`） |
|---|---|---:|---:|---|
| `ol-theme.css` | `f9a437dc0fc7319506a7620a2d387f382d7a8697` | 778 | 21648 | `styles/` |
| `ol_agentbar.js` | `7c3e9e9a01ec38b61b53230f6d3b58fec2e22701` | 118 | 4750 | `features/agentbar/` |
| `ol_bootstrap.js` | `ae4cd5dc88712eaa6d735c0b04648cf10e6762e1` | 598 | 29799 | `app/bootstrap.ts` |
| `ol_chat_storage.js` | `be360f3683ad90b59c195b94fa7a55e8884fb7fb` | 155 | 6596 | `features/sessions/` |
| `ol_chat_media.js` | `7dc094971fca8e8042de97b8a7e385f2f578ff79` | 91 | 3297 | `features/chat/` |
| `ol_context_wave3.js` | `d4778437eea7d65d56ad6f05914598b65b22212f` | 293 | 16238 | `features/context/` |
| `ol_model_dialog.js` | `86957ace069225565644af02d126eb9ce8f6dda6` | 677 | 49927 | `features/models/ModelDialog.tsx`、`ModelPages.tsx` |
| `ol_model_discovery.js` | `42ec82a513ce5bb57dfea7f84d66b31ffd403923` | 336 | 15867 | `features/models/modelDiscovery.ts` |
| `ol_model_store.js` | `fe79ef6e59cd4ec35d7c527a6898cc266dc100e3` | 291 | 16519 | `features/models/modelStore.ts`、`modelApiSync.ts` |
| `ol_rea_module.js` | `59dc7fefc29e3e4c8145305bc6ba6f5237833177` | 1098 | 45300 | `features/rea/` |
| `ol_replay.js` | `668718f8c0bd1613a1036a9ca5aaf2ca0fe5a2e1` | 107 | 5349 | `features/agent/` |
| `ol_test_flow.js` | `03c7dc633b1c253a58fd10d8816a3afd015c7dc9` | 178 | 7125 | `features/agent/` |
| `ol_user_paths.js` | `62a69fba393497a509cc6b297244f3005cacd4fe` | 206 | 7575 | `app/useAppFilePickers.ts` |
| `ol_workflow.js` | `69eafc9ef822414bb64c7d90fb48b5503b9ee226` | 111 | 4849 | `features/workflow/` |

### 缺失的实机原版证据（待用户提供或恢复原包）

- 日常正式版 `OpenLumind.app`（历史 SHA-256 `83258131…`）未在 `~/Applications/` 或 `/Applications/` 检出。
- 缺失 S01–S18 的原版同机同尺寸（1440×900 / 1180×760 / 880×560）实机截图与操作录像。
- 缺失 16 组（明暗 × 四配色 × IDE/Desktop）原版成对截图。

## 2. 现有菜单与 20 个设置入口静态清点

- `app/menus.ts`：`id: "` 静态条目 44 处（含顶栏 5 组菜单与子动作）。
- `features/settings/defaultSettingsTabs.ts`：共 20 个注册入口（19 个默认页签 + `rea-module`）。
- `features/settings/settingsItemIndex.ts` 按项搜索索引静态锚点数：

| 入口 ID | 分组 | 页面 | 实现载体 | 索引锚点数（宿主装配型） | 原版对照状态 |
|---|---|---|---|---:|---|
| `general` | 设置 | 常规 | `GeneralTab.tsx` | 行内渲染 | 待 R04 逐字段展开 |
| `appearance` | 设置 | 外观 | `AppearanceTab.tsx` | 行内渲染 | 待 R04 逐字段展开 |
| `editor` | 设置 | 编辑器 | `EditorTab.tsx` | 行内渲染 | 待 R04 逐字段展开 |
| `shortcuts` | 设置 | 快捷键 | `ShortcutsTab.tsx` | 2 + 动态动作 | 待 R04 逐字段展开 |
| `agent` | AI | 智能体 | `AgentTab.tsx` | 行内渲染 | 待 R04 逐字段展开 |
| `security` | AI | 隐私与安全 | `SecurityTab.tsx` | 行内渲染 | 待 R04 逐字段展开 |
| `computer` | AI | 操作电脑 | `ComputerTab.tsx` | 行内渲染 | 待 R04 逐字段展开 |
| `memory` | AI | 个性化 | 宿主渲染器 | 13 | 待 R04 逐字段展开 |
| `routing` | AI | 智能路由 | `RoutingTab.tsx` | 行内渲染 | 待 R04 逐字段展开 |
| `models` | AI | 模型管理 | 宿主渲染器 `ModelDialog.tsx` | 19 | 本轮推进 R01（见第 3 节） |
| `extensions` | 扩展 | 插件 | `ExtensionsTab.tsx` | 8 | 待 R06/R04 展开 |
| `mcp` | 扩展 | MCP | `ExtensionsTab.tsx` | 13 | 待 R06/R04 展开 |
| `skills` | 扩展 | 技能 | `ExtensionsTab.tsx` | 7 | 待 R06/R04 展开 |
| `office` | 扩展 | Office | `OfficeTab.tsx` | 行内渲染 | 待 R04 展开 |
| `rea-module` | 扩展 | REA 逆向取证 | 宿主渲染器 | 11 | 待 R06/R04 展开 |
| `labs` | 高级 | 实验功能 | `LabsTab.tsx` | 只读 6 项未接入 | 待 R04 确认 |
| `about` | 高级 | 关于 | `AboutTab.tsx` | 行内渲染 | 待 R04 展开 |
| `ssh` | 高级 | SSH 远程 | 宿主渲染器 | 15 | 待 R06/R04 展开 |
| `proxy` | 高级 | 代理抓包 | 宿主渲染器 | 8 | 待 R06/R04 展开 |
| `diagnostics` | 高级 | 系统诊断 | 宿主渲染器 | 14 | 待 R06/R04 展开 |

## 3. R01 自定义模型 M01–M09 当前状态（`ffa4e6e8` 隔离包实测 + `cae72887` 源码修复）

> 判定枚举仅使用「通过、失败、环境阻塞、未执行」。**本机无日常正式版原图，所有「外观」列保持「未执行」。** `ffa4e6e8` 隔离包基于 `eb64ae5e` 构建（不含 `cae72887` 的凭据名修复；遵照用户要求未再二次重编）。

| ID / 原版入口 | 源码改动与 `ffa4e6e8` / `cae72887` 实测证据 | 外观 | 交互 | 实效 | 负责人 / 余项 |
|---|---|---|---|---|---|
| M01 / 输入栏模型菜单 | 对话与代码布局下均实点打开「选择模型」→「自定义模型」，激活「对照模型」/「auto/deepseek-v4.1-flash」/「求和助手」切换正常 | 未执行 | 通过 | 通过 | R01 / 待补原版菜单叠图与方向键/窄屏复测 |
| M02 / 两栏顶栏与左栏徽章 | `ffa4e6e8` 实点：「我的中转」隐藏 `.cm-form-tools` 并显示「返回」，返回恢复「我的中转」「网关配置」与「还没添加」徽章；左栏随分组与地址更新 | 未执行 | 通过 | 通过 | R01 / 缺原版站标图与尺寸实测叠图 |
| M03 / 接口页与跨源密钥安全 | `ffa4e6e8` 实测带虚拟密钥保存时暴露 `SECRET_VAULT_BAD_NAME: ol_model_custom:model-ab8ce220`；已在 `cae72887` 修复 `buildCredentialRef` / `isValidVaultSecretName` / 幂等删除 / 新建回滚并单测+变异通过 | 未执行 | 失败（`ffa4e6e8`） | 失败（`ffa4e6e8`） | R01 / 待下次集中打包复验带密钥保存与跨源清密钥 |
| M04 / 发送方式与倍率清空 | `ffa4e6e8` 实测「经服务器转发（本机独立版不提供，仅直连）」禁用、「从这台电脑连接」选中并显示独立版说明；`groupRatio=1.5` 写入 `custom-models.json`，编辑清空保存后字段移除 | 未执行 | 通过 | 通过 | R01 / 缺原版服务器转发与公司端点对照决策 |
| M05 / 拉取、手填、测试防竞态 | `ffa4e6e8` 空密钥拉取 `auto/deepseek-v4.1-flash`（`1048576`），真实「测试调用」返回「通过」；手填中文名派生稳定 ASCII ID（`custom:model-4ac11017` 等）；防竞态由单测覆盖 | 未执行 | 通过 | 通过 | R01 / 待补 401/限流/超时/部分失败新包实测 |
| M06 / 价格与上下文 | 确认本机网关 `product/local_brain_gateway/` 与 `src-tauri/` 均无 `/api/byo/price-table`，界面已诚实说明，仅保留手填覆盖与整家倍率 | 未执行 | 失败（缺价目表抽屉） | 未执行 | R01 / 待决定是否在网关补价目表接口 |
| M07 / 我的中转与整组删除 | `ffa4e6e8` 实测：激活「R01实测组」两条模型之一后点击「删除这一组」，内联确认条列出 2 个模型名并提示自动回退；确认后界面与 `custom-models.json` 均移除 2 条，激活项自动回退至「对照分组」，重启未复活 | 未执行 | 通过 | 通过 | R01 / 整组编辑与单条重命名待对照 |
| M08 / 官方订阅与网关七页 | 确认当前版本无官方订阅后端；网关配置仅状态与同步，未虚构假开关 | 未执行 | 失败（未实现） | 环境阻塞 | R01 / 需产品拍板是否保留或明确裁剪 |
| M09 / 设置搜索定位 | `models:tab:registry` 在表单与我的中转两态均可定位（无头生命周期与搜索单测通过） | 未执行 | 未执行 | 未执行 | R01 / 待新包在双布局逐词搜索实点 |

### Step 6 专项：网关优先保存与凭据名修复

- `eb64ae5e` 中 `saveCustomModelToGateway` 改为网关优先保存；`ffa4e6e8` 实测公网无密钥被 HTTP 400 拒绝后，「我的中转」仍仅 1 条、零幽灵条目。
- `cae72887` 补齐真机发现的 `SECRET_VAULT_BAD_NAME` 修复：`isValidVaultSecretName` 对齐 Rust `secret_vault.rs:155-170`（`^[A-Za-z_][A-Za-z0-9_]{0,63}$`），`buildCredentialRef` 输出 `ol_model_<cleaned>_<8hex>`（防碰撞且 `<= 62` 字节），`createIpcModelVaultPort.deleteSecret` 跳过非法旧名并幂等处理 `SECRET_VAULT_UNKNOWN`，网关成功但凭据库失败时仅对新建模型执行 `deleteCustomModel` 回滚。

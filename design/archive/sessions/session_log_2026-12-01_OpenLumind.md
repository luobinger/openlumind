# 会话日志 2026-12-01 — 目录重整 / 四项收口 / P0–P4 与 CAP 复核

> 上一段：`session_log_2026-11-30_OpenLumind.md`（85% 收口 + 真实客户端契约）。
> 本段覆盖 2026-11-30 晚到 12-01 早晨的连续工作，共 17 个提交，从「能跑、有证据」推进到「可重复交付、数字可复算、封顶有证据」。

## 一句话结论

这一轮没有加新功能，而是把前面攒下的**证据债、交付债、口径债**结清：目录分成三区；四个残留项全部定案（其中两个根因是之前"修"出来的）；覆盖矩阵改成从证据复算（85.8%，V1 清零）；浏览器 V3 与 UI 验收两块运行态证据落地；`computer_lock` 从"永久封顶"里摘出来证明封顶也要证据。

## 时间线

### 1. 目录三区（`653ad1f`、`9a29b13`）

- `product/`（项目内容 7.6G）/ `design/`（设计内容，原 `docs/` 44 篇按 architecture|reverse|ops|status 归档 + `.reverse/mrdayone` → `design/casebook`）/ `reference/installers`（五个官方发行包，仍纳入版本管理）。
- 路径门面全部校正：compose 上下文 → `./product`、`.dockerignore` 随上下文、根脚本、CI 的 `ide/` → `product/ide/`、35 份文档的命令与互链、NM 清单按新路径重注册。
- 判据写进根 `README.md`：**能跑/被加载 → product；解释为什么 → design；别人的原件 → reference**。

### 2. 四项残留收口（`e799a79`、`718c32d`、`91ca515`）

1. **worklog 队列**：A/B 三轮 + 属性探针，最终定案是**两层**——MSE 响应缺 CORS 头（WKWebView 直接 `Load failed`）＋ 调试时自己加的「明文 ack 特例」让客户端包装交回非 Response。撤特例后客户端**原生提交**，队列 382 → 1–2 条并保持。
2. **两个端点的字段名**：解开 0.14.31 串表（自定义 base64 字母表），顺着 import 找到未混淆实现 —— `model-windows` = `{w:{model:[tokens]},e:{model:[levels]}}`；`office-link/wanted` 的 `wanted` 是 JS 真值门（`[]` 为真，旧 stub 会让轮询常开）。
3. **窗口标题品牌**：品牌串住在混淆串表里，`patch_brand_table.py` 改写后窗口实测 `temp — OpenLumind`。
4. **localStorage 配额**：77.1% → 70.4%（只清遥测重复副本）。

附带重大发现：注入的 `ol_bootstrap.js` 自 `bea4ed6` 起因丢一行函数头而**整段不执行**，产品靠 localStorage 旧状态"看起来正常"（H-0028）。补回并加了三重守卫。

### 3. 计划（P0–P4）

按「离线优先」排：P0 交付可重复性 → P1 债务清算 → P2 口径重生 →（需窗口）P3 运行态 → P4 覆盖补口；明确不做源码链基线升级与 mobile。

### 4. P0 交付可重复性（`d41b432`）

- `product/scripts/prepare_dist.sh`：四个补丁（MSE 豁免 / 品牌文本 / 品牌串表 / bootstrap）+ 五道校验，幂等、`--check`、`OPENLUMIND_DIST`。
- `recon/dist2`：6 条守卫，正反两向（缺 bootstrap 能修好；品牌回流 / 语法错误 / 补丁漏打必须红）。
- `recon/run_offline.sh`：**停掉网关**实测 76 文件 / 331 断言全绿，证明真离线；CI 用 `.github/workflows/recon-offline.yml`。
- `install_app.sh` 完成回滚演练（install → rollback → install，三步都过校验），写入发布清单。

### 5. P1 债务清算（`8a9d4e3`）

- worklog 定案见上；网关删掉 `ACK_PLAINTEXT_PATHS`，bootstrap 删掉队列清道夫，worklog 提交条件补丁不再需要——**补偿层全部撤销**。
- 遗留：`net-samples` 是 400 条环形缓冲（69 KB，有上限），属客户端设计。

### 6. P2 口径重生（`edcf263`）

- `product/openlumind_core/recount.py` 从证据推级别，逐模块打印证据路径；`--markdown` 生成矩阵。
- 结果 **V3=6 / V2=105 / V1=2 / CAP=12 / ???=0 = 85.2%**（与手算 84–85% 独立吻合）。
- `recon/recount2` 四条守卫：每模块一类、证据路径存在、矩阵必须与新鲜生成逐字一致、分数不离谱。

### 7. P3 运行态取证（`1424fd9`、`340dc9e`、`1249a41`）

- **浏览器簇 V3 4/4**：独立 Chrome profile + CDP 装扩展（ID `fbeopeef…`），attach 往返 + upload/mirror/human/snapshot 全走真实链路，输出存 `design/status/evidence/`。
- **app UI 验收**：五项矩阵（登录态 / 模型 / 上下文环 20% / 一轮对话 / 遥测）三份证据；限制写明：无辅助功能授权，点击类仍需人手。
- 附带发现 `GET /api/devices` 走兜底 → 当轮补显式 handler + 守卫（H-0034）。

### 8. P4 覆盖补口 + CAP 复核（`7d0d347`、`d0d3609`、`01e6618`、`4690191`、`7bc4220`）

- `ui_clone`：从 `ui_clone.rs` 移植感知图像差（白底 α 合成、0.6 亮度/0.4 色度、16×16 网格、前 12 区域、原始尺寸坐标、尺寸不一致告警），自写 PNG 编解码，9 条守卫。
- `web_scaffold`：从 `web_scaffold.rs` 移植脚手架决策（slug、预设→官方库、预设强制框架、空 framework 默认 React、令牌接线、护栏），9 条守卫。
- **V1 清零**，加权 85.8%。
- CAP 复核：`computer_lock` 其实在 `openlumind_ext6.rs` 里有十行实现 → 移植为 V2，CAP 缩到 11 项且每项带 `cloud/hardware/environment` 类别；`recount2` 加两条守卫（CAP 需类别+理由；CAP 模块不得有可移植源码）。

## 沉淀的教训（这一轮新长出来的）

1. **自己的"修复"可能是第二个 bug**：worklog 的明文 ack 特例就是。修完根因要回头问一句"我刚加的补偿还在改变行为吗"。
2. **补丁要有唯一入口**：`app/dist` 不进仓库，四个补丁散着手跑，少一个产物照常构建、照常启动——所以要有 `prepare_dist.sh` + 反向守卫。
3. **封顶是断言**：`computer_lock` 被当"永久封顶"，实际十行可移植。CAP 里每一项都要能指出 cloud/hardware/environment。
4. **日志计数不能定责调用者**：assemble 的 200/400 成对是本地负向用例，不是客户端缺陷（H-0027）。
5. **数字要能复算**：手维护的矩阵会和现实脱节；`recount.py` + 新鲜度守卫之后，"85.8%"是可重复的计算结果，不是文档口径。

## 提交链（17）

```
653ad1f reorg: 目录三区划分
9a29b13 docs: 目录说明
e799a79 gateway: 端点契约还原 + MSE CORS
718c32d client: bootstrap 复活/标题/清道夫/配额
91ca515 docs: 四项收口记录（H-0028..H-0033）
d41b432 delivery: prepare_dist + 离线子集 + CI
8a9d4e3 client: worklog 定案，删补偿层
edcf263 coverage: 证据复算（85.2%）+ 矩阵 + 守卫
040990a docs: 发布与回滚清单
1424fd9 runtime: 浏览器 V3 4/4 + UI 验收
340dc9e gateway: /api/devices 显式 handler
1249a41 docs: P3 取证记录
7d0d347 ui_clone: 感知图像差（V1→V2）
d0d3609 web_scaffold: 脚手架决策（V1→V2）
01e6618 coverage: V1 清零（85.8%）
4690191 computer_lock: 锁屏决策（CAP→V2）
7bc4220 coverage: CAP 复核 + 两条守卫
```

## 收束时的快照

- 全量套件 **94 文件 / 392 断言 / 19 node = 411 ALL GREEN**；离线子集 **76 文件 / 350 ALL GREEN**。
- 覆盖度 **V3=6 / V2=108 / V1=0 / CAP=11 / ???=0**（分母 114），加权 **85.8%**。
- 运行产品：`~/Applications/OpenLumind.app`，二进制 `3cc07969…`，签名 `Lumind Local Signing`；窗口标题 `temp — OpenLumind`；网关容器 `127.0.0.1:8787`。
- 工作区干净；提交 17 个；`git remote` 为空，按用户口径「推送 = 本地提交」执行。

## 下一步

1. `/api/devices` 的字段假设：一次 `ol_probe` 构建 + 启动即可确认（约 6 分钟）。
2. CAP 边界再往外探：`upstream_shape` 是否只剩"形状"可做；`tee` 无源码已确认。
3. 若要恢复"源码版"产品形态，需先把 `app/src` 从 0.14.7 基线升到 0.14.31——成本高、上次实测是功能回退，仍不建议。

## 续：P5 契约证据化（07:00–07:20，本轮会话）

「下一步 #1」原本要一次 `ol_probe` 构建 + 启动（约 6 分钟）才能确认 `/api/devices` 字段。改走**离线解串表**，不依赖运行态：

- 写 `product/scripts/decode_client_strings.py`：把 0.14.31 bundle 里 javascript-obfuscator 的串表数组 + 解码器 + **加载期旋转 IIFE** 原样抽出，在 Node 里跑旋转后按索引取值。`--around /api/devices` 直接输出解混淆调用点。自检锚点 `0x42ce→devices`、`0x1cc2→isArray`。
- 读出：`GET /api/devices → {devices: Device[]}`，列表为真时再 `GET /api/help/grants → {grants: Grant[]}`，grant 映射伪设备含 `grant/device_name/online/expires_ms`。→ H-0036，收口 H-0034（字段名从"假设"变"已证"）。
- 网关补 `/api/help/grants` 显式 handler（此前落兜底，形状被掩盖第三例）；`/api/devices` 注释改"已证"。
- 守卫：`recon/localapi2` 增该路径显式路由与 `grants` 数组断言；新 `recon/stringtab2` 对真实 bundle 断言调用点键名（缺失优雅跳过）。
- 证据：`design/status/evidence/client_contract_devices_grants.md` + 两个解码原始文件。

全量 **95 文件 / 394 断言 / 19 node = 413**；离线 **77 / 333 + 19 = 352**；覆盖度不变 **85.8%**。教训补充：**能解产物就不要开进程**——同一类"字段名靠猜"的问题，解串表比 probe 更快、可复算、还能进 CI 守卫。

## 续：P6 端点面审计（07:25–07:35，本轮会话）

把「形状被兜底掩盖」（H-0025/0034/0036）从逐例修补升级为**全表面盘点 + 门禁**：

- `scripts/audit_client_endpoints.py`：从 bundle 枚举全部 `/api/*` 字面量，按调用助手分「本地网关」（`ll`/`gw`/`RH`/`_0x29850c`）与「外部」（skills.sh、上游 new-api、市场），与网关显式路由比对，`--strict` 有未登记 GAP 即 exit 1。
- 盘点结果：本地 15（显式 5 + allowlist 10，均指出客户端优雅降级点）；外部 16 不在本地职责。诚实注记静态扫描会漏判变量拼路径的端点（`/api/ide/assemble`），故硬门禁仅覆盖"本地分类且明确 GAP"。
- 门禁 `recon/endpoints2`：本地无未登记 GAP / allowlist 不陈旧 / 运行时关键端点仍显式处理。
- 文档 `design/reverse/端点面_客户端调用清单与兜底审计.md`；假设 H-0037。

全量 **96 文件 / 397 断言 / 19 node = 416**；离线 **78 / 336 + 19 = 355**；覆盖度不变 **85.8%**。

## 续：P7 部署态验证（07:40–07:45，本轮会话）

发现运行中的 Docker 网关是旧镜像：`/api/help/grants` 线上仍返回兜底 `{"ok":true,"local":true}`（缺 `grants`），现场复现 P5 要修的形状问题。重建镜像（`docker compose build && up -d`，命中缓存、1s 健康）后该端点返回 `{"ok":true,"local":true,"grants":[]}`。新增 `product/scripts/smoke_gateway.py`（真实 HTTP，10 项关键端点形状断言，10/10 过），与 `recon/localapi2` 应用层契约互补。证据 `design/status/evidence/deployed_gateway_smoke_20261201.md`。教训：**代码改了不等于部署了——验证要打到运行镜像**。

## 续：P8 度量诚实性（07:50–07:55，本轮会话）

复核 V2 判据是否膨胀：108 个 V2 里 97 个直接由测试支撑，11 个证据指向同名重建 .py 但同目录均有测试引用其主名（archive/db 词边界误报已排除）。结论 108/108 有真实守卫、无膨胀。`recon/recount2` 增 `test_every_v2_is_pinned_by_a_test` 结构性关死"文件存在即 V2"。全量 96/398/417、离线 78/337/356，覆盖度 85.8%。假设 H-0038。

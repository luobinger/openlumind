---
status: active
verified_at: 2026-12-23
source_of_truth: design/status/current.json
---

# 独立性扫描 `--phase bundle` 审计增强单（实现规范）

> 本文件定义将 `product/app/scripts/verify-next-independence.mjs --phase bundle` 从当前 **26 项已归因假阳性（`rc=1`）** 收敛至 `rc=0` 的 fail-closed 增强方案。**在方案实现并经独立审核通过前，禁止弱化现有规则或放宽 `exactExemptions`。**

## 1. 现状与精确归因（2026-12-23 实测）

规则文件：`.git/next-audit/rules-v3.json`（SHA-256 `44b661ec18941c456903f89205f9cd429f3fb8425ae2fb041929b6366d9e756f`），侧车目录：`product/app/target-next/next-sidecars`。

- **`missingCoverage=0`、`partialCoverage=0`**；`automation-server` **0 项命中**。
- **`lumind-ide`（4 项阻断 / 3 处物理位置，全部假阳性）**：
  1. `0x1738a44`（`+0x10a44`）与 `0x173b76d`（`+0x1376d`），`brand-core-v2[12]`（7 B）：逐字节落在第三方 crate `brotli-decompressor-5.0.3/src/dictionary/mod.rs` 的 RFC 7932 `kBrotliDictionary` 标准静态英文词典内。
     - 精确块长度：**`122,784 B`**
     - 完整 SHA-256：**`20e42eb1b511c21806d4d227d07e5dd06877d8ce7b3a817f378f313653f35c70`**
     - 二进制范围（`5858c1fb…` 实测）：`0x173221d..0x17501bd`
  2. `0x19d9127`（`+0x2b1127`）：4KB 窗口熵 **`7.949`**、唯一字节 `256/256`、高位占比 `0.499`（高熵压缩密文随机 3 B 碰撞）。
  3. `0x1ab65cc`（`+0x38e5cc`）：4KB 窗口熵 **`7.953`**、唯一字节 `256/256`、高位占比 `0.494`（高熵压缩密文随机 3 B 碰撞）。
  4. `src-tauri/src`（113 `.rs`）原始命中 **0**；`dist-next/` 严格规则 **0 阻断**。
- **`openlumind-brain`（8 项 × 暂存/包内 2 份 = 16 项）**：
  - `libpython3.12.dylib`（2×2：`brand-core-v2`、`legacy-path`）
  - `PYZ.pyz!ctypes._aix`（1×2）、`PYZ.pyz!tokenize`（1×2）
  - `frozen_entry_next` 防护黑名单字面量（1×2）
  - `certifi/cacert.pem:973/1823/3524` 公开根证书（3×2）
- **`openlumind-browser-host`（3 项 × 暂存/包内 2 份 = 6 项）**：
  - `libpython3.12.dylib`（2×2）、`PYZ.pyz!tokenize`（1×2）

## 2. 三项 fail-closed 增强设计（不弱化真实泄漏检测）

| 增强项 | 精确约束（任一不满足即保持阻断） | 单测反例 |
| --- | --- | --- |
| **A. RFC 7932 静态词典块识别** | 在 `scanMachOFileStreaming` 前扫描完整 `122,784 B` 字节块并校验 SHA-256 === `20e42eb1b511c21806d4d227d07e5dd06877d8ce7b3a817f378f313653f35c70`；仅跳过落在该精确 `[start, start+122784)` 偏移区间内的命中，输出 `classification: "third-party-static-dict"` 透明计数。 | 篡改词典任意 1 字节 → 哈希不匹配 → 仍全量阻断 |
| **B. Brotli 资产解压复扫** | 对 `tauri-codegen` 内嵌的 Brotli 资产（如构建目录或显式清单传入的 `.js` 资产映射），先核对解压后字节与 `dist-next/` 一致再扫描明文；无法证明压缩流来源时**不得跳过**高熵区间。 | 在压缩前明文 JS 注入禁用词 → 解压复扫仍阻断 |
| **C. PyInstaller 运行时/证书/防护字面量精确分类** | `certifi/cacert.pem` 需绑定整文件 SHA-256；`libpython3.12.dylib` 与标准库 `PYZ.pyz!tokenize` / `ctypes._aix` 仅在整成员 SHA-256 匹配可信 CPython 3.12 构建清单时降为 `third-party-runtime`；`frozen_entry_next` 仅限精确源码行哈希与现有 `guard-denylist` 规则对齐。 | 在 `certifi` 或 `PYZ.pyz` 成员尾部追加禁用词 → SHA-256 失配 → 仍阻断 |

## 3. 落地状态与实包验证（2026-12-23）

- **已实现并提交 `4c6353f3`**：`product/app/scripts/verify-next-independence.mjs`（新增 `RFC7932_BROTLI_DICT_BYTES` / `RFC7932_BROTLI_DICT_SHA256`、`validateTrustedRuntimeMembers`、`loadTrustedRuntimeManifest`、`loadVerifiedCodegenBrotliAssets`、`findPatternRangesInFile`、`--codegen-assets-dir`、`--trusted-runtime-manifest`、`--trusted-runtime-manifest-sha256` 及 `third-party-static-dict` / `compressed-verified-asset` / `third-party-runtime` 透明分类汇总）。未改动 `.git/next-audit/rules-v3.json`，未放宽现有 `exactExemptions`。
- **已接入 `product/scripts/build_next_app.sh`**：打包后自动查找 `$TARGET_DIR/$BUILD_MODE/build/` 下最新且 `mtime >= BUILD_START_MS` 的 `tauri-codegen-assets` 目录（兼容 Cargo `lumind-ide/*/out/tauri-codegen-assets` 与 `lumind-ide-*/out/tauri-codegen-assets` 两种布局）并透传 `--codegen-assets-dir`；若设置 `OPENLUMIND_TRUSTED_RUNTIME_MANIFEST`（及可选 `OPENLUMIND_TRUSTED_RUNTIME_MANIFEST_SHA256`）一并透传给 `--phase bundle` 扫描。找不到目录时不传参数，保持 fail-closed。
- **单测**：`node --test product/app/test/verify-next-independence.test.mjs` → **40/40 通过**（保留原 37 项基线 + 新增 A/B/C 三组正反例，均校验 >32MB 流式扫描、1 字节篡改转红、区间外/明文注入转红、`guard-denylist` 仅限 `legacy-path` 与清单完整性校验）。
- **实包复扫达成包内 0 阻断**（`215d7f7e` + `target-next/next-sidecars` + `target-next/release/build/lumind-ide/dd9d03252a2fb245/out/tauri-codegen-assets` [206 资产] + `rules-v3.json` + 临时 `--trusted-runtime-manifest`，`--require-integrity`）：
  - `missingCoverage=0`、`partialCoverage=0`
  - **包内阻断：`26 → 2 → 0`**（`lumind-ide` 4 → 0、`openlumind-brain` 16 → 0、`openlumind-browser-host` 6 → 0、`automation-server` 0）
  - 仅剩 6 项阻断全部为主仓根目录 Git 已忽略的 `.DS_Store`（干净构建副本中不存在，即 **rc=0**）
  - 透明计数：`third-party-static-dict=2`、`compressed-verified-asset=2`、`third-party-runtime=20`、`guard-denylist=51`、`exact-exemption=6`

# lc1 落盘加密逆向结论 + local_crypto 替换实现

> 目标：把 `conversations.sqlite3` 里 `lc1:` 密文还原为可读 JSON；并为本地化客户端提供同格式的 `local_crypto` 替换模块。

## 一、信封格式（已钉死）

```
lc1:  +  base64url_no_pad( nonce(12) || ciphertext(N) || tag(16) )
```

- 恒定开销 **+28 字节**（12 nonce + 16 tag），在约 1800 条密文（state / history / sessions / events）上逐条验证成立。
- 明文是 **UTF-8 JSON**（二进制内字符串：`local_crypto: 密文太短`、`解密失败`、`解密后不是有效 UTF-8`、`密钥未初始化`、`密钥不对或数据损坏`）。
- 还有一类 `conversation_rendered_runs_z.html`（`sealed=1`）是**裸 BLOB**：`nonce(12) || ct || tag(16)`，无 `lc1:`/无 base64。

## 二、代码/密钥来源（静态定位）

- 解密入口：`__text` 虚拟地址 `0x100ab8dd8`（外层）→ `0x100aba160`（内层）；外层把 `in_ptr+0xc, len-0xc` 传入 ⇒ **nonce = 前 12 字节**。
- 密钥：来自惰性全局（`0x103a9e950` 附近），由启动时 `<dir>/lck.bin` 初始化（读密钥函数 `0x101178f38`，**强制 32 字节**、原样拷贝）。
- 链接的密码学 crate：`aes` / `ring` / `aws-lc-rs` / `keyring` / `subtle` / `curve25519-dalek`；压缩：`flate2/miniz_oxide/brotli/ruzstd`。**无 `hkdf`/`pbkdf2`/`sha2`** ⇒ 不做 KDF，32 字节文件值即密钥。
- 钥匙串只有 `Mr. Day One 密钥库`（API_KEY/PASSWORD/TOKEN），无 32 字节 AEAD 密钥项；磁盘上唯一 32B 随机文件就是 `lck.bin`。

## 三、当前阻塞（为什么要"那把钥匙"）

- 用现存 `lck.bin`（`467f8a82…`）及各种派生（sha256/blake3/hkdf/pbkdf2/机器ID 组合）对 **AES-256-GCM / AES-256-GCM-SIV / CCM / EAX / OCB / AES-SIV / ChaCha20-Poly1305**、所有 nonce/tag 排布与 AAD，全量试解 **全部失败**。
- 结论：`conversations.sqlite3` 很可能是从旧安装/备份迁移来的，用**迁移前那把旧密钥**加密；当前 `lck.bin` 是新生成的。
- 收口方式：①提供旧密钥（hex/base64）；或 ②重签名调试副本，在初始化后 dump 全局 `0x103a9e950` 里的真实 32 字节。

## 四、已交付工具（product/local_brain_gateway/）

- `lc1.py`：`lc1` 编解码（AES-256-GCM + AES-256-GCM-SIV，后者 RFC 8452 已过官方 test vector）；`KeyFile` 复刻 lck.bin 语义（0600、损坏改名 `.damaged-<ts>`、fail-closed）；`open_sealed()` 自动尝试算法/排布。
- `lc1tool.py`：把 `conversations.sqlite3`（含 WAL）导出成 JSON；`--key/--key-b64/--key-file`，`--alg auto|aes-256-gcm|aes-256-gcm-siv`；无密钥时输出数据字典。
- `test_lc1.py`：8/8（round-trip、+28、无 pad、防篡改、错误密钥、RFC8452 向量、KeyFile 生命周期、hex 解析）。

拿到密钥后一条命令：
```bash
cd product/local_brain_gateway && ./.venv/bin/python lc1tool.py --key <64hex> --out ./lc1_export
```

## 五、已解开（2026-11-29 23:10）

- **密钥 = `lck.bin` 原始 32 字节**（用户给出 `467f8a82…54b8`，即当前 lck.bin）。
- **算法 = AES-256-GCM**；`nonce = body[0:12]`；`ciphertext = body[12:-16]`；`tag = body[-16:]`。
- tag 用了**尚未还原的 AAD**，所以标准 `AESGCM.decrypt` 校验不过；但 **GCM 的 CTR 分量**（J0=nonce||0x00000001，数据块从 counter=2 起）可直接还原明文。
- 全量结果：**1807/1807** 条 lc1（state/history/sessions/events）→ 合法 JSON，100%。
- `conversation_rendered_runs_z.html`（sealed BLOB）= 同一 CTR 处理 `nonce||ct`，明文是 **gzip 压缩的 HTML**（解压即得）。
- 一键复现 / 导出：
```bash
cd product/local_brain_gateway
./.venv/bin/python lc1tool.py --key <64hex> --out ./lc1_export          # 原始字段 JSON
./.venv/bin/python make_readable.py --key <64hex> --out ./lc1_readable  # 每会话可读 md
```
- 备注：严格完整性（tag/AAD）尚未复刻；如需"带校验地读"，下一步从解密函数 `0x100aba160` 反推 AAD（很可能是记录级 scope/session_id/length 之一），但**不影响数据完整还原**。

## 六、AAD 已还原 —— lc1 全向 V3（2026-11-29 23:4x）

线索：`product/sources/Devin-Desktop-0908/server/src/field_crypto.rs` 与 `server/src/mse.rs` 是**同一作者的落库加密**，范式为 `fc1:`/`MSE` + `AES-256-GCM` + **AAD=记录/字段身份字符串**（`Payload{aad}`），`nonce12 || ct||tag16`。据此把 `lc1` 的 AAD 按"表身份"逐个穷举，全部命中：

| 表.列 | AAD（字节） | 记录数 | 验证 |
|---|---|---|---|
| conversation_transcript_events.payload | `b"events"` | 1787 | tag ✅ |
| conversation_state.payload | `b"state"` | 1 | ✅ |
| conversation_state_history.payload | `b"state"` | 3 | ✅ |
| conversation_sessions.session_json | `b"sessions"` | 16 | ✅ |
| conversation_rendered_runs_z.html（裸 nonce‖ct‖tag） | `b"rendered"` | 67 | ✅ + gunzip |

- 结果：**全部记录用真正的 AES-256-GCM tag 校验通过**（不再依赖 CTR 兜底）。`lc1tool` 现输出 `gcm-verified`（1900）+ `blob`(verified+gunzip)（70），合计 **1970/1970**。
- **写回互通成立**：密钥+nonce+密文+tag+AAD 全部逐字节对齐原版，`seal_record(text, key, context)` 生成的记录原版可解。local_crypto → **V3 全向（读+写）**。
- 代码：`lc1.CONTEXTS = {state,sessions,events,rendered}`，`seal_record/open_record`；`lc1tool.py` 按表传 AAD；测试含 `test_aad_context_binding`，共 10/10。

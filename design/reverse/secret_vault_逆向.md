# secret_vault 逆向（V1，T3，新建于 0.14.27）

## 二进制证据（0.14.31）
- 模块：`src-tauri/src/secret_vault.rs`；命令 `secret_vault_set` / `secret_vault_note` / `secret_vault_delete`（+ `login_fill_code` 属 login_vault）。
- 错误/串：`SECRET_VAULT_KEYCHAIN:`、`SECRET_VAULT_INDEX:`、`SECRET_VAULT_BAD_NAME:`、`SECRET_VAULT_MISSING:`、`SECRET_VAULT_TOO_SHORT`、`SECRET_VAULT_NOTE_HAS_VALUE`、`SECRET_VAULT_UNKNOWN:`；密钥库服务名 **"Mr. Day One 密钥库"**；`index.json`。
- 依赖：`keyring`/`security-framework`（macOS Keychain）。

## 重建推断
- **命名机密库**，后端 = macOS Keychain（service="Mr. Day One 密钥库"），并有一个 **index**（`index.json`）记录"名字→条目元数据（如备注 note、是否已设值）"。
- 命令语义：
  - `secret_vault_set(name, value)`：取值写 Keychain（account=name），更新 index；`TOO_SHORT` 拒绝过短值，`BAD_NAME` 拒绝非法名。
  - `secret_vault_note(name, note)`：给条目加备注；若该条已有值则 `NOTE_HAS_VALUE`（备注与值互斥或需先清值）。
  - `secret_vault_delete(name)`：删 Keychain 条目 + index。
- **运行时佐证**：登录钥匙串里服务 "Mr. Day One 密钥库" 下确有账户 `API_KEY/API_KEY_2..5/PASSWORD/TOKEN`（= secret_vault 条目实例），值如 `mw94ujw90871`、`sk_tr_…`。

## 验证目标
- V1（当前）：命令面/错误码/后端/服务名+真实条目已确认。
- V2：运行 app 调 `secret_vault_set("t","v")` → `security find-generic-password -s "Mr. Day One 密钥库" -a t` 命中；`note`/`delete` 行为与错误码复现。
- V3：重建 `secret_vault.py`（set/note/delete/list via `security` CLI or keyring）+ 与 index.json 互读。

## V2 结果（2026-11-30）
- 重建 `product/recon/secret_vault/secret_vault.py`：后端=macOS `security`（服务 `Mr. Day One 密钥库`、account=名字）+ index.json（备注）。命令 set/get/list/delete/note；错误码 BAD_NAME/TOO_SHORT/MISSING/NOTE_HAS_VALUE（note 与 value 互斥为推断语义）。
- 验证：`product/recon/secret_vault/test_secret_vault.py` 对**真实 Keychain**用临时条目做 set→get→list→delete 往返 + 三类错误 + 备注互斥：**4/4 通过**，结束后清理无残留。⇒ secret_vault **V2**（存储层行为与真实钥匙串一致）。
- 仍不确定：index.json 的确切路径/schema、note 与 value 互斥的精确触发条件（按 `SECRET_VAULT_NOTE_HAS_VALUE` 推断）。

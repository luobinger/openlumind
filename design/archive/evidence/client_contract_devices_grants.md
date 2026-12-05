# 客户端契约证据：`/api/devices` 与 `/api/help/grants`（2026-12-01，离线解串表）

> 结论先说：这两个端点的字段名与形状**不再靠猜**。`scripts/decode_client_strings.py`
> 解开 0.14.31 bundle 的混淆串表，直接读出调用点读的属性名。全程离线，不需要
> 起 app、不需要 probe 记录。对应假设 H-0036（并收口 H-0034）。

## 方法

`app/dist/assets/main-DJf8tMan.js`（14.9 MB，官方 0.14.31 前端）内是 javascript-obfuscator 产物：

- `_0x2a6e()` 返回字符串数组（自定义 base64 字母表 `a-zA-Z0-9+/` + percent-decode）；
- `_0x190a(i, k)` 是解码器，`i` 先减去偏移常量，再取数组项解码；
- 文件头有一个 **旋转 IIFE**：`(function(a,b){ ... a().push(a().shift()) })(_0x2a6e, TARGET)`，加载时把数组轮转到校验和等于 `TARGET` 为止——所以**裸数组下标不等于最终下标**，必须先跑旋转再解码。

工具把这 3 段源码原样抽出、在 Node 里执行旋转后再按索引取值，避免在 Python 里重推那段校验和算术。dist 里有多个 `main-*.js`（一个入口 shim + 大 chunk），工具优先选含 `_0x5de526=_0x190a` 的那个。

```
product/scripts/decode_client_strings.py --self-check           # 0x42ce→devices, 0x1cc2→isArray
product/scripts/decode_client_strings.py --around "/api/devices" # 解混淆整段调用点
```

## 解出的契约

`GET /api/devices` → `{ devices: Device[] }`，客户端：

```js
let resp = await gw('/api/devices', {method:'GET'});
let list = Array.isArray(resp?.devices) ? resp.devices : null;   // 0x42ce=devices, 0x1cc2=isArray
if (list) {
  // 立刻再拉帮忙授权
  let g = await gw('/api/help/grants', {method:'GET'});          // 0x1ec4=/api/help/grants
  let extra = (Array.isArray(g?.grants) ? g.grants : []).map(x => ({
      id:            'help:' + x.grant,                          // 0x4313=grant
      name:          (x.device_name || '别人的电脑') + '（帮忙）', // 0x3131/0x3158/0x838d
      online:        !!x.online,                                  // 0x31cf
      remote_ready:  !!x.online,
      card: { level: 'help' },                                    // 0x1443
      help: { until: Number(x.expires_ms) || 0 },                 // 0x1039=expires_ms
  }));
  list = [...list, ...extra];
}
```

`GET /api/help/grants` → `{ grants: Grant[] }`，`Grant = { grant, device_name, online, expires_ms }`。
设备对象在账号面板按 `id`（精确）或 `name`（`toLowerCase` 后）匹配（同段 `WCe()`：0x2da1=`name`、0x5b96=`find`、0x3e24=`toLowerCase`、0x754a=`trim`）。

token 表（`decode_devices_tokens.txt`）：

| idx | 值 | idx | 值 |
|---|---|---|---|
| 0x42ce | devices | 0x369b | grants |
| 0x1cc2 | isArray | 0x4313 | grant |
| 0x1ec4 | /api/help/grants | 0x3131 | device_name |
| 0x34f4 | list | 0x31cf | online |
| 0x402c | now | 0x1039 | expires_ms |

## 对网关的影响

- `/api/devices`：`{ok, local, devices: []}` —— 字段名已证；本地单用户无其它设备，空数组即正确。
- `/api/help/grants`：**此前未显式处理**，落 `/api/{path}` 兜底（形状被掩盖的第三例）。补显式 handler `{ok, local, grants: []}`：本地从不与他人共享本机，无授权，空表让合并成为 no-op，且显式路由避免兜底返回泛型对象掩盖形状。

## 守卫

- `recon/localapi2`：`OBSERVED` 增 `GET /api/help/grants`（必须显式路由、不得被兜底抢），并断言 `devices`/`grants` 都是 list。
- `recon/stringtab2`：对真实 bundle 跑解码，断言 `/api/devices` 调用点仍读 `devices`/`isArray`/`/api/help/grants`/`grants`/`device_name`/`expires_ms`（bundle 缺失时优雅跳过，离线 CI 仍绿）。

## 复现

```bash
cd product
python3 scripts/decode_client_strings.py --self-check
python3 scripts/decode_client_strings.py --around "/api/devices" --window 700
./local_brain_gateway/.venv/bin/python recon/stringtab2/test_decode.py
./local_brain_gateway/.venv/bin/python recon/localapi2/test_local_api_shapes.py
```

原始输出：`design/status/evidence/decode_devices_window.json`、`decode_devices_tokens.txt`。

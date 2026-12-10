// 出货前端的固定基线不会从 app/src 重建；这里钉住注入脚本的判据。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const DIR = new URL("./", import.meta.url);
const store = readFileSync(new URL("ol_model_store.js", DIR), "utf8");
const boot = readFileSync(new URL("ol_bootstrap.js", DIR), "utf8");

test("地址是本机网关的自定义条目不再被 config() 判成直连", () => {
  assert.match(store, /if \(selfGateway\) delete cfg\.customModelId/);
  assert.match(store, /u\.protocol === l\.protocol && host\(u\) === host\(l\) && u\.port === l\.port/);
});

test("只有地址确实是本机网关的条目才摘 id；其它自定义端点保持 customModelId", () => {
  assert.match(store, /selfGateway = false/);
  assert.match(store, /if \(selfGateway\) delete cfg\.customModelId/);
  assert.doesNotMatch(store, /sessionStorage\.getItem\('ol\.selfGatewayModelId'\)/);
});

test("config() 始终携带 openlumindModelId 供网关精确路由，safe()/settings() 保留并回显 proxy", () => {
  assert.match(store, /openlumindModelId:\s*model\.id/);
  assert.match(store, /'proxy'/);
  assert.match(store, /if \(proxy\) out\.proxy = proxy/);
});

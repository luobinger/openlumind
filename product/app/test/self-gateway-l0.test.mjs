// 自定义条目的对接地址填成本机网关时，它仍然是**网关请求**。
//
// 事故形状（2026-12-03，所有者机器实测）：模型选择器里是
//   custom:mx77aoayami2wf → workbuddy/hy4flash-free
//   baseUrl = http://127.0.0.1:8787（本机网关），upstreamBase = 127.0.0.1:3425
// 客户端只看 customModelId 就判成“直连第三方”，L0 关掉：
//   · messages[0] 保留整份 `_P("agent")`（19,892 字符）；
//   · 不发 x-ide-mode / x-ide-tools；
// 请求却落在 8787 的网关上。网关没收到 mode，默认按 agent 装配
// （system_invariants + agent_core + memory + truth_core + answer_core），再前置到同一
// 条 system 消息前面。实测一条这样的请求 62,742 字符，客户端那份是结果的逐字子串
// （偏移 42,850），`【指令层级】`、`# Core execution contract`、`# Delivery discipline`
// 各出现两次 —— 每轮、包括工具循环里的每一发。
//
// 修法只认“地址**是**本机网关”，不认“地址不是网关”：后者会误伤被
// `_aiConfigForRuntime` 强制改指网关的遗留直连配置。
import { test } from "node:test";
import assert from "node:assert/strict";
import { fnSource, load } from "./helpers/source.mjs";

const GW = "http://127.0.0.1:8787";
const selfBase = (api = GW) => load("_isSelfGatewayBase", { MICHAEL_API: api });
const isGateway = (api = GW) => load("_isGatewayConfig", {
  MICHAEL_API: api,
  _isSelfGatewayBase: selfBase(api),
});
const ipSafe = (api = GW) => load("_ipSafeRoute", {
  MICHAEL_API: api,
  _isSelfGatewayBase: selfBase(api),
});

test("对接地址是本机网关的自定义条目，L0 必须开", () => {
  const cfg = { baseUrl: GW, customModelId: "custom:x", apiKey: "k", model: "m" };
  assert.equal(_l0On(cfg), true, "L0 关着：客户端会带着整份 agent 提示词发给网关，网关再装配一份");
  assert.equal(isGateway()(cfg), true);
  assert.equal(ipSafe()(cfg), true, "提示词文本那几条腿也把它当成第三方端点，编排会退化");
});

function _l0On(cfg, api = GW) {
  return load("_l0On", {
    _isGatewayConfig: isGateway(api),
    loadConfig: () => cfg,
  })(cfg);
}

test("localhost / [::1] / 带路径的写法是同一个网关", () => {
  const f = selfBase();
  for (const base of [
    "http://localhost:8787",
    "http://[::1]:8787",
    "http://127.0.0.1:8787/",
    "http://127.0.0.1:8787/v1",
    "HTTP://127.0.0.1:8787/v1/chat/completions",
  ]) {
    assert.equal(f({ baseUrl: base }), true, `${base} 没被认成本机网关`);
  }
});

test("本机其他端口和第三方地址仍然是直连", () => {
  const f = isGateway();
  for (const base of [
    "http://127.0.0.1:11434/v1",   // Ollama
    "http://localhost:1234/v1",    // LM Studio
    "http://127.0.0.1:8788",       // 端口差一格
    "https://127.0.0.1:8787",     // 协议不同：网关没有在这条线上提供 TLS
    "https://api.example.com/v1",
    "https://10.0.0.5/v1",
  ]) {
    assert.equal(f({ baseUrl: base, customModelId: "custom:x" }), false,
      `${base} 被误判成网关：客户端会剥掉提示词，而这个端点不会注入`);
  }
});

test("原有的三条线路判定不变", () => {
  const f = isGateway();
  // 正常网关线路：没有 customModelId
  assert.equal(f({ baseUrl: GW }), true);
  // 代发：请求先到网关，再由网关转发
  assert.equal(f({ baseUrl: GW, customModelId: "custom:x", byoBase: "https://api.example.com/v1" }), true);
  // 真正的直连
  assert.equal(f({ baseUrl: "https://api.example.com/v1", customModelId: "custom:x" }), false);
  // 不成样子的一律不抛。没有 customModelId 的配置按网关处理——那是默认线路。
  for (const junk of [undefined, null, {}, { baseUrl: "" }, { baseUrl: "不是地址" }]) {
    assert.doesNotThrow(() => f(junk));
  }
});

test("两道闸对同一条线路给出同一个答案", () => {
  // 一个判 L0 注入，一个判提示词文本能不能发。两边分叉就会出现“剥了提示词却没人注入”
  // 或者“注入了又原样发一份”——正是这次事故的两半。
  const a = isGateway(), b = ipSafe();
  const CASES = [
    { baseUrl: GW, customModelId: "custom:x" },
    { baseUrl: GW, customModelId: "custom:x", byoBase: "https://api.example.com/v1" },
    { baseUrl: "https://api.example.com/v1", customModelId: "custom:x" },
    { baseUrl: "http://127.0.0.1:11434/v1", customModelId: "custom:x" },
    { baseUrl: GW },
  ];
  for (const cfg of CASES) assert.equal(a(cfg), b(cfg), JSON.stringify(cfg));
});

test("L0 真的会发出模式名和工具名——工具清单不是按 customModelId 走的", () => {
  // 同一个根因的第二半：L0 关掉时 x-ide-tools 也不发，网关会按缺省注入完整 144 工具目录。
  // 工具名按 name 去重，不会出现两份 schema；但模型看到的是“全部工具”而不是本轮窗口。
  const fn = fnSource("_agentModelTurn", { code: true });
  assert.match(fn, /_wantsL0 = \(ideMode \|\| _isSub\) && _l0On\(_turnConfig\)/,
    "L0 的判断条件变了，这条守卫要跟着改");
  const block = fn.slice(fn.indexOf("if (_wantsL0) {"));
  assert.match(block, /_turnConfig\.ideMode = _isSub \? "subagent" : ideMode/,
    "L0 开着却不再发模式名");
  assert.match(block, /_turnConfig\.ideTools = _names\.join\(","\)/,
    "L0 开着却不再发工具名——网关会按缺省注入整张目录");
});

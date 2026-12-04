// 外部压缩让位的连接测试。
//
// 事故形状：会员账号开着 5M 档、但本轮用自定义模型直连第三方端点。服务端收不到
// michael-compression 头（_readyAiConfig 按线路让位），而客户端 _setMichaelUserProfile
// 只看会员档位就把所有会话的 setExternalCompression 打开。于是两端都不压缩：
// ConversationMemory.push() 在 _externalCompression 时直接 return，recent 无限增长。
// 线上实测一个 58 轮 run 的 messages 从 417 涨到 547（recent 上限本该是 100），
// 每轮把 30 万 token 按全价重发。
//
// 这里钉的是「连接」：会话的线路判据能不能真的控制 push() 是否压缩，
// 而不是复刻 _setMichaelUserProfile 的实现。
import assert from "node:assert/strict";
import test from "node:test";
import { ConversationMemory, RECENT_WINDOW } from "../src/conversation-memory.js";
import { CODE, fnSource } from "./helpers/source.mjs";

const msg = (i) => ({ role: "user", content: `第 ${i} 句话 ${"x".repeat(200)}` });

test("外部压缩关闭时 recent 封顶在本地水位，历史不会无限攒", () => {
  const memory = new ConversationMemory();
  memory.setExternalCompression(false);
  for (let i = 0; i < RECENT_WINDOW + 60; i++) memory.push(msg(i));
  assert.ok(memory.recent.length <= RECENT_WINDOW, `recent 涨到 ${memory.recent.length}，本地压缩没生效`);
  assert.ok(memory.summaries.length > 0, "历史被裁掉却没有摘要——证据丢了");
});

test("外部压缩开启时 recent 不被本地裁剪（服务端接管）", () => {
  const memory = new ConversationMemory();
  memory.setExternalCompression(true);
  for (let i = 0; i < RECENT_WINDOW + 60; i++) memory.push(msg(i));
  assert.equal(memory.recent.length, RECENT_WINDOW + 60, "服务端接管时本地不该裁剪");
});

test("账号刷新按会话自己的线路判外部压缩，不再只看会员档位", () => {
  // 源码连接：_setMichaelUserProfile 的开关必须来自会话线路而不是全局 _compressionTier()。
  const body = fnSource("_setMichaelUserProfile", { code: true });
  assert.match(body, /_lastAiConfig/, "账号回包没有读会话自己的线路，直连会话仍会被误开外部压缩");
  assert.match(body, /_gatewayHandlesCompression/, "判据必须是线路而不是会员档位");
  assert.doesNotMatch(body, /setExternalCompression\?\.\(\s*enabled\s*\)/, "还在用全局 enabled 覆盖所有会话");

  // 发送口在 await 前后各设一次，堵住账号回包的竞态窗口。
  const send = CODE.slice(
    CODE.indexOf("const _externalCompressionThisTurn"),
    CODE.indexOf("const _externalCompressionThisTurn") + 1200,
  );
  assert.equal(
    (send.match(/setExternalCompression\?\.\(_externalCompressionThisTurn\)/g) || []).length,
    2,
    "await 前后没有各设一次，账号回包仍能把本轮线路覆盖回上一轮",
  );
});

// AL ask_user 本地协议夹具：只在本机临时端口回放 OpenAI 兼容 SSE 工具调用，
// 不连外网、不读写用户数据、不启动真实模型。供浏览器回归与独立预览共用。
import http from "node:http";

export const FIXTURE_QUESTIONS = [
  {
    header: "部署方式",
    question: "要沿用现有数据库原地迁移，还是重建一套新库？",
    options: [
      { label: "原地迁移", description: "保留现有数据，停机窗口约 20 分钟。" },
      { label: "重建新库", description: "数据清零，耗时更短但历史数据会丢失。" },
    ],
    multiSelect: false,
  },
  {
    header: "验收范围",
    question: "这次要一起验证哪些路径？",
    options: [
      { label: "登录", description: "账号密码与验证码。" },
      { label: "下单", description: "购物车到支付回调。" },
      { label: "报表", description: "每日汇总导出。" },
    ],
    multiSelect: true,
  },
];

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function sendToolCall(res, id, name, args) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  writeSse(res, {
    choices: [{
      index: 0,
      delta: {
        tool_calls: [{
          index: 0,
          id,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        }],
      },
    }],
  });
  writeSse(res, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  res.end("data: [DONE]\n\n");
}

function sendText(res, text) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  writeSse(res, { choices: [{ index: 0, delta: { content: text } }] });
  writeSse(res, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  res.end("data: [DONE]\n\n");
}

export async function startAskUserGatewayFixture() {
  const state = { requests: [] };
  const server = http.createServer(async (req, res) => {
    const requestedHeaders = req.headers["access-control-request-headers"];
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", requestedHeaders ? String(requestedHeaders) : "*");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", fixture: true }));
      return;
    }
    if (req.method !== "POST" || !req.url?.startsWith("/v1/chat/completions")) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      body = {};
    }
    state.requests.push({ headers: req.headers, body });
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last = messages.at(-1);
    if (last?.role === "tool") {
      sendText(res, `已收到工具回执：${String(last.content ?? "").slice(0, 200)}`);
      return;
    }
    const userText = [...messages].reverse().find((message) => message.role === "user")?.content;
    const prompt = typeof userText === "string" ? userText : JSON.stringify(userText ?? "");
    if (prompt.includes("watch")) {
      sendToolCall(res, "call_watch", "ask_user", {
        questions: FIXTURE_QUESTIONS,
        watch: { on: 1, command: "echo MUST_NOT_RUN" },
      });
      return;
    }
    if (prompt.includes("preview")) {
      sendToolCall(res, "call_preview", "ask_user", {
        questions: [{
          ...FIXTURE_QUESTIONS[0],
          options: [
            { ...FIXTURE_QUESTIONS[0].options[0], preview: "hidden preview" },
            FIXTURE_QUESTIONS[0].options[1],
          ],
        }],
      });
      return;
    }
    if (prompt.includes("cancel")) {
      sendToolCall(res, "call_cancel", "ask_user", {
        questions: [{
          header: "取消测试",
          question: "选择后取消，不应回送标签",
          options: [
            { label: "取消勿选甲", description: "不会被提交" },
            { label: "取消勿选乙", description: "不会被提交" },
          ],
          multiSelect: false,
        }],
      });
      return;
    }
    sendToolCall(res, "call_ask_1", "ask_user", { questions: FIXTURE_QUESTIONS });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

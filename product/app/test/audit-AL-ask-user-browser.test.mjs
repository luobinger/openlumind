// AL ask_user 真实组件交互回归：真实 React + 真实样式 + 独立无头 Chromium + 本地 SSE 夹具。
// 夹具挂载真实 ChatOrchestrator / desktopToolDispatch / askUserQueue / AskUserDialog /
// ChatStreamView；不连接真实网关、模型、凭据或用户目录。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { launchBrowser, startAppServer } from "./helpers/browser.mjs";
import { startAskUserGatewayFixture } from "./helpers/askUserGatewayFixture.mjs";

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

let server;
let browser;

before(async () => {
  server = await startAppServer(APP_ROOT);
  browser = await launchBrowser();
});

after(async () => {
  if (browser?.available) await browser.close();
  if (server) await server.close();
});

function skipIfNoBrowser(t) {
  if (!browser.available) {
    t.skip(`真实浏览器不可用：${browser.reason}`);
    return true;
  }
  return false;
}

async function openHarness(t, viewport = { width: 1440, height: 900 }) {
  const fixture = await startAskUserGatewayFixture();
  t.after(() => fixture.close());
  const { context, page, errors } = await browser.newPage(viewport);
  t.after(() => context.close());
  await page.goto(
    `${server.url}/test/ask-user-next-harness/index.html?gateway=${encodeURIComponent(fixture.baseUrl)}`,
    { waitUntil: "domcontentloaded" },
  );
  await page.waitForSelector('[data-testid="harness-toolbar"]', { timeout: 30_000 });
  await page.waitForFunction(
    () => getComputedStyle(document.documentElement).getPropertyValue("--ol-ink").trim().length > 0,
    null,
    { timeout: 15_000 },
  );
  return { fixture, context, page, errors };
}

async function closeAndAssertNoErrors(opened) {
  const pageErrors = opened.errors.slice();
  await opened.context.close();
  assert.deepEqual(pageErrors, [], `页面不应出现未捕获错误：${pageErrors.join(" | ")}`);
}

async function waitForTurnDone(page, index = 0) {
  await page.waitForFunction(
    (i) => window.__askHarness.state().turnLog[i]?.done === true,
    index,
    { timeout: 10_000 },
  );
  return page.evaluate((i) => window.__askHarness.state().turnLog[i], index);
}

async function waitForOutcome(page, tag) {
  await page.waitForFunction((name) => window.__askHarness.getOutcome(name) !== null, tag, { timeout: 5000 });
  return page.evaluate((name) => window.__askHarness.getOutcome(name), tag);
}

async function sendThroughComposer(page, text) {
  const input = page.locator("[data-chat-input]");
  await input.fill(text);
  await page.locator('button[aria-label="发送"]').click();
}

const LONG_BAD_HEADER = `需求标题 <img src=x onerror="window.__xss='img'"> ${"H".repeat(120)}`;
const LONG_BAD_QUESTION = `请确认 <script>window.__xss='script'</script> ${"Q".repeat(400)} 后续继续说明 ${"很长的文本".repeat(90)}`;
const LONG_BAD_OPTION = {
  label: `选项 <b>粗体</b> ${"L".repeat(260)}`,
  description: `说明 <svg onload="window.__xss='svg'"></svg> ${"D".repeat(420)}`,
};

test("AL browser: real Agent round waits for user and returns actual selections to original call", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const opened = await openHarness(t);
  const { page, fixture } = opened;
  await sendThroughComposer(page, "标准流程：请核对方案");
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 10_000 });

  assert.equal(await page.locator('[data-testid="ask-user-dialog"]').getAttribute("role"), "dialog");
  const text = await page.locator('[data-testid="ask-user-dialog"]').innerText();
  for (const needle of ["部署方式", "验收范围", "原地迁移", "保留现有数据", "可多选", "登录", "报表"]) {
    assert.ok(text.includes(needle), `问题卡应显示 ${needle}`);
  }
  assert.equal(await page.locator('[data-testid="ask-user-submit"]').isDisabled(), true, "未选择前不得提交");
  assert.equal(await page.locator('[data-testid="ask-user-input-0-0"]').isChecked(), false, "不得自动选中");
  assert.equal(await page.locator('[data-testid="ask-user-input-1-0"]').isChecked(), false, "不得自动选中");
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("data-testid") === "ask-user-input-0-0",
    null,
    { timeout: 3000 },
  );
  assert.equal(fixture.state.requests.length, 1, "用户回答前模型不应收到第二轮请求");

  await page.locator('[data-testid="ask-user-option-0-1"]').click();
  assert.equal(await page.locator('[data-testid="ask-user-input-0-1"]').isChecked(), true);
  assert.equal(await page.locator('[data-testid="ask-user-submit"]').isDisabled(), true, "还有题未答，提交必须禁用");
  assert.equal(fixture.state.requests.length, 1, "点击选项不能自动提交");

  await page.locator('[data-testid="ask-user-option-1-0"]').click();
  await page.locator('[data-testid="ask-user-option-1-2"]').click();
  assert.equal(await page.locator('[data-testid="ask-user-input-1-0"]').isChecked(), true);
  assert.equal(await page.locator('[data-testid="ask-user-input-1-2"]').isChecked(), true);
  assert.equal(await page.locator('[data-testid="ask-user-submit"]').isEnabled(), true);

  await page.locator('[data-testid="ask-user-submit"]').click();
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
  const turn = await waitForTurnDone(page, 0);
  assert.equal(turn.outcome, "success");
  assert.equal(fixture.state.requests.length, 2);
  const toolMsg = fixture.state.requests[1].body.messages.find((message) => message.role === "tool");
  assert.equal(toolMsg.tool_call_id, "call_ask_1", "回答必须回送原调用 id");
  assert.deepEqual(JSON.parse(toolMsg.content).answers.map((answer) => answer.selected), [
    ["重建新库"],
    ["登录", "报表"],
  ]);
  const state = await page.evaluate(() => window.__askHarness.state());
  assert.equal(state.queue.length, 0);
  await page.waitForFunction(
    () => document.body.innerText.includes("已收到工具回执"),
    null,
    { timeout: 5000 },
  );
  await closeAndAssertNoErrors(opened);
});

test("AL browser: keyboard focus, cancel, close and duplicate submit are safe", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const opened = await openHarness(t);
  const { page } = opened;
  const single = [{
    header: "确认项",
    question: "请选择继续方式",
    options: [
      { label: "方案甲", description: "先做只读核对。" },
      { label: "方案乙", description: "直接写回变更。" },
    ],
    multiSelect: false,
  }];

  await page.evaluate((questions) => window.__askHarness.ask(questions, "kbd"), single);
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 5000 });
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("data-testid") === "ask-user-input-0-0",
    null,
    { timeout: 3000 },
  );
  // Tab 焦点留在对话框内；空格真实选中选项，提交按钮随之可用（不自动提交）。
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="ask-user-dialog"]'))),
      true,
      "Tab 焦点不能跑出对话框",
    );
  }
  await page.locator('[data-testid="ask-user-input-0-0"]').focus();
  await page.keyboard.press("Space");
  assert.equal(await page.locator('[data-testid="ask-user-input-0-0"]').isChecked(), true);
  assert.equal(await page.locator('[data-testid="ask-user-submit"]').isEnabled(), true);
  await page.keyboard.press("Escape");
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
  const escaped = await waitForOutcome(page, "kbd");
  assert.equal(escaped.status, "cancelled");
  assert.equal(escaped.answers, undefined, "Esc 取消不能伪造答案");

  await page.evaluate((questions) => window.__askHarness.ask(questions, "cancel-btn"), single);
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 5000 });
  await page.locator('[data-testid="ask-user-cancel"]').click();
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
  const cancelled = await waitForOutcome(page, "cancel-btn");
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.reason, "cancel_button");
  assert.equal(cancelled.answers, undefined);

  await page.evaluate((questions) => window.__askHarness.ask(questions, "close-btn"), single);
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 5000 });
  await page.locator('[data-testid="ask-user-close"]').click();
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
  const closed = await waitForOutcome(page, "close-btn");
  assert.equal(closed.status, "cancelled");
  assert.equal(closed.reason, "close");

  await page.evaluate((questions) => window.__askHarness.ask(questions, "double"), single);
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 5000 });
  await page.locator('[data-testid="ask-user-option-0-1"]').click();
  await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="ask-user-submit"]');
    btn.click();
    btn.click();
  });
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
  const doubled = await waitForOutcome(page, "double");
  assert.equal(doubled.status, "answered");
  assert.deepEqual(doubled.answers.map((answer) => answer.selected), [["方案乙"]]);
  assert.equal((await page.evaluate(() => window.__askHarness.state())).queue.length, 0);
  await closeAndAssertNoErrors(opened);
});

test("AL browser: long text/HTML payloads render literally and fit 1440x900 + 390x800", async (t) => {
  if (skipIfNoBrowser(t)) return;
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 800 }]) {
    const opened = await openHarness(t, viewport);
    const { page } = opened;
    await page.evaluate(
      ({ header, question, option }) => window.__askHarness.ask([{
        header,
        question,
        options: [
          option,
          { label: "短选项", description: "短说明" },
        ],
        multiSelect: true,
      }], "long"),
      { header: LONG_BAD_HEADER, question: LONG_BAD_QUESTION, option: LONG_BAD_OPTION },
    );
    await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 5000 });
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid") === "ask-user-input-0-0");
    const facts = await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="ask-user-dialog"]');
      const questions = document.querySelector('[data-testid="ask-user-questions"]');
      const submit = document.querySelector('[data-testid="ask-user-submit"]');
      const cancel = document.querySelector('[data-testid="ask-user-cancel"]');
      const rect = (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      };
      return {
        viewport: { width: innerWidth, height: innerHeight },
        xss: window.__xss ?? null,
        injectedNodes: dialog.querySelectorAll("script, img, svg").length,
        literalText: dialog.innerText,
        dialog: rect(dialog),
        submit: rect(submit),
        cancel: rect(cancel),
        questionsScroll: {
          scrollHeight: questions.scrollHeight,
          clientHeight: questions.clientHeight,
          scrollWidth: questions.scrollWidth,
          clientWidth: questions.clientWidth,
        },
        dialogOverflow: { scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth },
        docOverflow: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        },
        bodyOverflow: { scrollWidth: document.body.scrollWidth, clientWidth: document.body.clientWidth },
      };
    });
    assert.equal(facts.xss, null, "模型文本中的脚本不能执行");
    assert.equal(facts.injectedNodes, 0, "模型 HTML 不能变成真实节点");
    assert.ok(facts.literalText.includes("<img"), "HTML 应作为字面文本显示");
    assert.ok(facts.literalText.includes("<script>"), "脚本标签应作为字面文本显示");
    assert.ok(facts.dialog.left >= -0.5 && facts.dialog.right <= viewport.width + 0.5, `对话框横向超出视口：${JSON.stringify(facts.dialog)}`);
    assert.ok(facts.dialog.top >= -0.5 && facts.dialog.bottom <= viewport.height + 0.5, `对话框纵向超出视口：${JSON.stringify(facts.dialog)}`);
    assert.ok(facts.submit.left >= 0 && facts.submit.right <= viewport.width + 0.5, "提交按钮应在视口内");
    assert.ok(facts.cancel.left >= 0 && facts.cancel.right <= viewport.width + 0.5, "取消按钮应在视口内");
    assert.ok(facts.submit.bottom <= viewport.height + 0.5 && facts.cancel.bottom <= viewport.height + 0.5, "底部操作区应在视口内");
    assert.ok(facts.docOverflow.scrollWidth <= facts.docOverflow.clientWidth + 1, `页面横向溢出：${JSON.stringify(facts.docOverflow)}`);
    assert.ok(facts.bodyOverflow.scrollWidth <= facts.bodyOverflow.clientWidth + 1, `body 横向溢出：${JSON.stringify(facts.bodyOverflow)}`);
    assert.ok(facts.questionsScroll.scrollWidth <= facts.questionsScroll.clientWidth + 1, `问题区横向溢出：${JSON.stringify(facts.questionsScroll)}`);
    assert.ok(facts.questionsScroll.scrollHeight > facts.questionsScroll.clientHeight, "长文本问题区应内部可滚动");
    if (viewport.width < 500) {
      assert.ok(facts.dialog.width <= viewport.width - 16, `窄屏对话框过宽：${facts.dialog.width}`);
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
    await waitForOutcome(page, "long");
    await closeAndAssertNoErrors(opened);
  }
});

test("AL browser: watch/preview rejection never opens a question card", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const opened = await openHarness(t);
  const { page, fixture } = opened;
  await sendThroughComposer(page, "watch 拒绝测试");
  const watchTurn = await waitForTurnDone(page, 0);
  assert.equal(watchTurn.outcome, "success");
  assert.equal(await page.locator('[data-testid="ask-user-dialog"]').count(), 0, "watch 不应弹问题卡");
  assert.equal(fixture.state.requests.length, 2);
  const watchTool = fixture.state.requests[1].body.messages.find((message) => message.role === "tool");
  assert.match(watchTool.content, /UNSUPPORTED_TOOL_ARGUMENT/);
  assert.doesNotMatch(watchTool.content, /MUST_NOT_RUN/);
  assert.ok(await page.locator('[data-ol-tool-card="denied"]').count() >= 1, "拒绝应显示为 denied 工具卡");

  await sendThroughComposer(page, "preview 拒绝测试");
  const previewTurn = await waitForTurnDone(page, 1);
  assert.equal(previewTurn.outcome, "success");
  assert.equal(await page.locator('[data-testid="ask-user-dialog"]').count(), 0, "preview 不应弹问题卡");
  assert.equal(fixture.state.requests.length, 4);
  const previewTool = fixture.state.requests[3].body.messages.find((message) => message.role === "tool");
  assert.match(previewTool.content, /UNSUPPORTED_TOOL_ARGUMENT/);
  assert.match(previewTool.content, /preview/);
  const state = await page.evaluate(() => window.__askHarness.state());
  assert.equal(state.queueCalls.length, 0, "被拒调用不能进入交互队列");
  await closeAndAssertNoErrors(opened);
});


test("AL browser: cancelling an Agent question shows a cancelled receipt, never a fake answer", async (t) => {
  if (skipIfNoBrowser(t)) return;
  const opened = await openHarness(t);
  const { page, fixture } = opened;
  await sendThroughComposer(page, "cancel 取消测试");
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 10_000 });
  await page.locator('[data-testid="ask-user-cancel"]').click();
  await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
  const turn = await waitForTurnDone(page, 0);
  assert.equal(turn.outcome, "success");
  await page.waitForSelector('[data-ol-tool-card="cancelled"]', { timeout: 5000 });
  const card = await page.locator('[data-ol-tool-card="cancelled"]').innerText();
  assert.match(card, /ASK_USER_CANCELLED/);
  assert.doesNotMatch(card, /"selected"|"answers":/);
  assert.equal(fixture.state.requests.length, 2);
  const toolMsg = fixture.state.requests[1].body.messages.find((message) => message.role === "tool");
  assert.match(toolMsg.content, /ASK_USER_CANCELLED/);
  assert.doesNotMatch(toolMsg.content, /取消勿选甲|取消勿选乙/);
  await closeAndAssertNoErrors(opened);
});

test("AL browser: session/mode switch, stop and unmount invalidate old dialog with no cross-session answer", async (t) => {
  if (skipIfNoBrowser(t)) return;
  for (const action of ["session", "ask", "plan", "workspace", "stop", "dispose"]) {
    const opened = await openHarness(t);
    const { page, fixture } = opened;
    await sendThroughComposer(page, "标准流程：请核对方案");
    await page.waitForSelector('[data-testid="ask-user-dialog"]', { timeout: 10_000 });
    const oldId = await page.evaluate(() => window.__askHarness.state().queue[0].id);
    const oldCalls = await page.evaluate(() => window.__askHarness.state().queueCalls);
    assert.equal(oldCalls.length, 1);
    assert.equal(oldCalls[0].sessionId, "session-a");

    // 问题卡非模态：用户在等待中能用鼠标切会话/模式/停止，旧问题必须随之失效；
    // 卸载由宿主 API 模拟内核释放。
    if (action === "session") {
      await page.locator('[data-testid="switch-session-b"]').click();
      await page.waitForFunction(() => window.__askHarness.state().sessionId === "session-b", null, { timeout: 5000 });
    } else if (action === "ask") {
      await page.locator('[data-testid="mode-ask"]').click();
      await page.waitForFunction(() => window.__askHarness.state().mode === "ask", null, { timeout: 5000 });
    } else if (action === "plan") {
      await page.locator('[data-testid="mode-plan"]').click();
      await page.waitForFunction(() => window.__askHarness.state().mode === "plan", null, { timeout: 5000 });
    } else if (action === "workspace") {
      await page.locator('[data-testid="switch-workspace"]').click();
      await page.waitForFunction(() => window.__askHarness.state().workspace === "/workspace/changed", null, { timeout: 5000 });
    } else if (action === "stop") {
      await page.locator('[data-testid="stop-turn"]').click();
    } else {
      await page.evaluate(() => window.__askHarness.dispose());
      await page.waitForFunction(() => document.getElementById("root").childElementCount === 0, null, { timeout: 3000 });
    }

    if (action !== "dispose") {
      await page.waitForSelector('[data-testid="ask-user-dialog"]', { state: "detached", timeout: 5000 });
      const turn = await waitForTurnDone(page, 0);
      assert.equal(turn.outcome, "cancelled", `${action}: 等待中的旧轮必须取消`);
    }
    const state = await page.evaluate(() => window.__askHarness.state());
    assert.equal(state.queue.length, 0, `${action}: 旧问题必须清空`);
    assert.equal(fixture.state.requests.length, 1, `${action}: 不能继续旧会话模型轮`);
    if (action === "session") {
      assert.equal(state.sessionId, "session-b");
      assert.equal(state.messages.length, 0, "新会话不能出现旧会话答案");
      assert.equal(JSON.stringify(state.messages).includes("重建新库"), false);
    } else if (action === "ask" || action === "plan") {
      assert.equal(state.mode, action);
    } else if (action === "workspace") {
      assert.equal(state.workspace, "/workspace/changed");
    }
    const lateAccepted = await page.evaluate((id) => {
      try {
        return window.__askHarness.queue.resolve(id, [["原地迁移"], ["登录"]]);
      } catch {
        return false;
      }
    }, oldId);
    assert.equal(lateAccepted, false, `${action}: 迟到确认必须失效`);
    const errors = opened.errors.slice();
    await opened.context.close();
    assert.deepEqual(errors, [], `${action}: 页面无未捕获错误`);
  }
});

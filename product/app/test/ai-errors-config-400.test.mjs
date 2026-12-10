// 400 配置类错误（如缺少 API 密钥、模型配置不存在/重复）不能被误判为临时容量故障而触发 6 次重连。
//
// 真实事故：网关旧文案「模型「x」没有可用的密钥」命中了 400 容量重试正则里的「没有可用」，
// 导致 _aiFailureKind 返回 "transient"，前端对一个永远不可能自动恢复的 400 连续重连 6 次。
import test from "node:test";
import assert from "node:assert/strict";
import { _aiFailureKind, _isRetryableAiError } from "../src/agent/ai-errors.js";

test("400 缺密钥与配置类硬错误判为 permanent，绝不触发重连", () => {
  for (const msg of [
    "AI request failed (400 Bad Request): 模型「gpt-5」没有可用的密钥：先在「模型」里给它填一个 API Key",
    "AI request failed (400 Bad Request): 模型「gpt-5」未配置 API 密钥：请先在「模型」设置中填写 API Key",
    "模型配置不存在或名称重复，请重新选择模型",
    "请求协议与模型配置不一致，请检查模型协议设置",
  ]) {
    assert.equal(_aiFailureKind(msg, 400), "permanent", `配置错误被误判为可重试: ${msg}`);
    assert.equal(_isRetryableAiError(msg, 400), false, `配置错误不应重试: ${msg}`);
  }
});

test("真正的上游容量 400 仍保留 transient 重试能力", () => {
  for (const msg of [
    "请稍后重试，暂无可用渠道，或切换模型 (request id: abc)",
    "no available channel for model",
    "try again later",
  ]) {
    assert.equal(_aiFailureKind(msg, 400), "transient", `容量 400 不应失去重试能力: ${msg}`);
    assert.equal(_isRetryableAiError(msg, 400), true, msg);
  }
});

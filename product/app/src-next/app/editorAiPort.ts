/**
 * 编辑器模型能力的桌面实现：全部走当前本地网关的辅助调用（无工具、无 Agent 提示词）。
 * 没有激活模型或网关不可达时返回 null，由编辑器静默不展示建议，绝不伪造补全。
 */

import type { GatewayClient } from "../core/gateway";
import {
  buildInlineCompletionMessages,
  extractFileStructure,
  detectCommentIntent,
} from "../features/editor/editorAutomation";
import type { EditorAiPort } from "../features/editor/editorAi";

function extractAuxText(response: Record<string, unknown>): string {
  if (typeof response.content === "string") return response.content.trim();
  if (typeof response.summary === "string") return response.summary.trim();
  const choices = response.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const message = first?.message as Record<string, unknown> | undefined;
    if (typeof message?.content === "string") return message.content.trim();
    if (typeof first?.text === "string") return first.text.trim();
  }
  return "";
}

function parseMapping(raw: string): Record<string, string> | null {
  if (!raw) return null;
  const unfenced = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const candidates = [unfenced];
  const first = unfenced.indexOf("{");
  const last = unfenced.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(unfenced.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const mapping: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string" && value.trim()) mapping[key] = value.trim();
      }
      return Object.keys(mapping).length > 0 ? mapping : null;
    } catch {
      // 尝试下一个候选 JSON 片段
    }
  }
  return null;
}

export interface EditorAiPortOptions {
  readonly gatewayClient: Pick<GatewayClient, "compactSummary">;
  readonly getModel: () => string | null | undefined;
  readonly contextWindow?: () => number | undefined;
  readonly sessionId?: () => string;
}

export function createEditorAiPort(options: EditorAiPortOptions): EditorAiPort {
  const resolveModel = () => {
    const value = options.getModel();
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };

  return {
    async completeInline(request) {
      const model = resolveModel();
      if (!model) return null;
      const lines = request.textBefore.split("\n");
      const messages = buildInlineCompletionMessages({
        languageId: request.languageId,
        fileName: request.fileName,
        textBefore: request.textBefore,
        textAfter: request.textAfter,
        structure: extractFileStructure(lines, 40),
        commentIntent: detectCommentIntent(request.textBefore),
      });
      const response = await options.gatewayClient.compactSummary({
        body: { model, messages, max_tokens: 320, temperature: 0 },
        headers: {
          sessionId: options.sessionId?.() ?? "editor",
          contextWindow: options.contextWindow?.(),
        },
        signal: request.signal,
      });
      return extractAuxText(response) || null;
    },

    async translateIdentifiers(request) {
      const model = resolveModel();
      if (!model || request.identifiers.length === 0) return null;
      const system = `You rename non-ASCII identifiers in source code to concise English identifiers.
Reply with a JSON object only, mapping each original identifier exactly to its new name.
Use camelCase for JavaScript/TypeScript/Java/C#/Go, snake_case for Python/Rust/C/C++, and match the surrounding code style.
Do not translate comments, strings, or UI copy. Do not propose a name that already exists in the file.`;
      const user = [
        `Language: ${request.languageId}`,
        `File: ${request.fileName}`,
        `Identifiers to rename: ${request.identifiers.join(", ")}`,
        "",
        "Code:",
        request.text.slice(0, 12000),
      ].join("\n");
      const response = await options.gatewayClient.compactSummary({
        body: {
          model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          max_tokens: 1200,
          temperature: 0,
        },
        headers: {
          sessionId: options.sessionId?.() ?? "editor",
          contextWindow: options.contextWindow?.(),
        },
        signal: request.signal,
      });
      return parseMapping(extractAuxText(response));
    },
  };
}

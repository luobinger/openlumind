import type { ApprovalRequestContext } from "./approvalContext";
import type { SecurityGateRequest } from "./gates";

function unique(values: readonly (string | undefined)[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const text = value?.trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

/**
 * 将预检得到的实际命令、目标、出网地址和写入范围并入安全门禁请求。
 * 顶层参数可能只含 `{action, name}`，不能据此推断已保存流程的真实副作用。
 */
export function applyApprovalContextToSecurityRequest(
  request: SecurityGateRequest,
  context?: ApprovalRequestContext,
): SecurityGateRequest {
  if (!context) return request;

  const commands = unique([request.command, context.command]);
  const targets = unique([...(request.targets ?? []), ...context.targets]);
  const urls = unique([
    request.url,
    ...(request.urls ?? []),
    ...context.urls,
  ]);
  const declaredWrite =
    context.writeScopeExplicit || context.writeScope.length > 0;
  const contextualSideEffect =
    commands.length > 0 || urls.length > 0 || declaredWrite;

  return {
    ...request,
    ...(commands.length > 0 ? { command: commands.join("\n") } : {}),
    targets,
    ...(urls.length > 0 ? { url: urls[0] } : {}),
    urls,
    writeScope: [...context.writeScope],
    writeScopeExplicit: context.writeScopeExplicit,
    ...(request.isWrite === true || declaredWrite ? { isWrite: true } : {}),
    ...(request.isReadOnly === true && !contextualSideEffect
      ? { isReadOnly: true }
      : contextualSideEffect
        ? { isReadOnly: false }
        : {}),
  };
}

/**
 * MCP 运行时生命周期交互子面板：
 * - OAuth 待授权提示条；
 * - Elicitation 交互式询问卡片（按 JSON Schema 渲染字段，接受/拒绝/取消）；
 * - 工具钉扎变更审批条；
 * - 可折叠环境清单视图。
 * 严格遵守全 --ol-* 语义变量（零硬编码十六进制色值）。
 */

import { useEffect, useState } from "react";
import type { JsonValue } from "../../core/ipc";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { Badge, Button } from "../../shared/ui";
import {
  describePinSnapshot,
  extractElicitationFields,
  type McpElicitationAction,
  type McpEnvironmentEntry,
  type McpPendingElicitation,
  type McpToolPinEntry,
} from "./mcpLifecycle";

export interface McpPendingAuthBannerProps {
  readonly servers: readonly string[];
  readonly busy: boolean;
  readonly onCancel: (name: string) => void;
  readonly onRefresh: () => void;
}

export function McpPendingAuthBanner({
  servers,
  busy,
  onCancel,
  onRefresh,
}: McpPendingAuthBannerProps) {
  if (servers.length === 0) {
    return null;
  }
  return (
    <section
      role="status"
      aria-label="MCP 待授权 OAuth 提示"
      className="flex flex-col gap-2 rounded-[12px] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] p-3.5 text-[12.5px] text-[var(--ol-warning)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          <SolarIcon name="shield" size={15} />
          <span>等待浏览器完成 OAuth 授权（{servers.length} 个服务）</span>
        </div>
        <Button variant="secondary" size="sm" disabled={busy} onClick={onRefresh}>
          重新检查
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {servers.map((name) => (
          <div
            key={name}
            className="flex items-center gap-2 rounded-[8px] border border-[var(--ol-warning-border)] bg-[var(--ol-card)] px-2.5 py-1 text-[var(--ol-ink)]"
          >
            <span className="font-mono text-[12px]">{name}</span>
            <Button variant="ghost" size="sm" onClick={() => onCancel(name)}>
              取消授权
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

export interface McpElicitationCardProps {
  readonly elicitation: McpPendingElicitation;
  readonly busy: boolean;
  readonly onRespond: (
    token: string,
    action: McpElicitationAction,
    content?: JsonValue | null,
  ) => void;
}

export function McpElicitationCard({
  elicitation,
  busy,
  onRespond,
}: McpElicitationCardProps) {
  const fields = extractElicitationFields(elicitation.schema);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [rawJson, setRawJson] = useState<string>("{}");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    const initial: Record<string, string | boolean> = {};
    for (const field of extractElicitationFields(elicitation.schema)) {
      if (field.type === "boolean") {
        initial[field.name] = typeof field.defaultValue === "boolean" ? field.defaultValue : false;
      } else {
        initial[field.name] =
          field.defaultValue !== undefined ? String(field.defaultValue) : "";
      }
    }
    setValues(initial);
    setRawJson("{}");
    setLocalError(null);
  }, [elicitation.token, elicitation.schema]);

  const handleAccept = () => {
    setLocalError(null);
    if (fields.length === 0) {
      const trimmed = rawJson.trim();
      if (!trimmed) {
        onRespond(elicitation.token, "accept", {});
        return;
      }
      try {
        const parsed = JSON.parse(trimmed) as JsonValue;
        onRespond(elicitation.token, "accept", parsed);
      } catch {
        setLocalError("请输入合法的 JSON 内容。");
      }
      return;
    }

    const payload: Record<string, JsonValue> = {};
    for (const field of fields) {
      const raw = values[field.name];
      if (field.type === "boolean") {
        payload[field.name] = Boolean(raw);
        continue;
      }
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!text) {
        if (field.required) {
          setLocalError(`请填写必填项「${field.title}」。`);
          return;
        }
        continue;
      }
      if (field.type === "number" || field.type === "integer") {
        const num = Number(text);
        if (!Number.isFinite(num) || (field.type === "integer" && !Number.isInteger(num))) {
          setLocalError(`「${field.title}」需要有效的${field.type === "integer" ? "整数" : "数字"}。`);
          return;
        }
        payload[field.name] = num;
      } else {
        payload[field.name] = text;
      }
    }
    onRespond(elicitation.token, "accept", payload);
  };

  return (
    <section
      role="region"
      aria-label="MCP 交互式询问"
      className="flex flex-col gap-3 rounded-[12px] border border-[var(--ol-cool)] bg-[var(--ol-card)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              MCP 服务交互式询问
            </h3>
            {elicitation.server ? <Badge variant="accent">{elicitation.server}</Badge> : null}
          </div>
          <p className="mt-1 break-words text-[12.5px] text-[var(--ol-muted)]">
            {elicitation.message || "服务请求你提供以下确认信息后继续执行。"}
          </p>
        </div>
      </div>

      {fields.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fields.map((field) => (
            <label
              key={field.name}
              className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]"
            >
              <span>
                {field.title}
                {field.required ? <span className="ml-1 text-[var(--ol-danger)]">*</span> : null}
              </span>
              {field.type === "boolean" ? (
                <div className="flex h-8 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(values[field.name])}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        [field.name]: e.currentTarget.checked,
                      }))
                    }
                    className="h-4 w-4 accent-[var(--ol-cool)]"
                  />
                  <span className="text-[12.5px] text-[var(--ol-ink)]">
                    {field.description || "启用"}
                  </span>
                </div>
              ) : field.enumValues && field.enumValues.length > 0 ? (
                <select
                  value={typeof values[field.name] === "string" ? String(values[field.name]) : ""}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [field.name]: e.currentTarget.value,
                    }))
                  }
                  className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 text-[13px] text-[var(--ol-ink)] focus:outline-none"
                >
                  <option value="">请选择</option>
                  {field.enumValues.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={field.type === "number" || field.type === "integer" ? "number" : "text"}
                  step={field.type === "integer" ? "1" : "any"}
                  value={typeof values[field.name] === "string" ? String(values[field.name]) : ""}
                  placeholder={field.description || field.name}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [field.name]: e.currentTarget.value,
                    }))
                  }
                  className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none"
                />
              )}
              {field.description && field.type !== "boolean" ? (
                <span className="text-[11px] opacity-80">{field.description}</span>
              ) : null}
            </label>
          ))}
        </div>
      ) : (
        <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
          <span>响应内容（JSON，可选）</span>
          <textarea
            rows={3}
            value={rawJson}
            onChange={(e) => setRawJson(e.currentTarget.value)}
            className="rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2 font-mono text-[12px] text-[var(--ol-ink)] focus:outline-none"
          />
        </label>
      )}

      {localError ? (
        <p role="alert" className="text-[12px] text-[var(--ol-danger)]">
          {localError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => onRespond(elicitation.token, "cancel", null)}
        >
          取消
        </Button>
        <Button
          variant="danger"
          size="sm"
          disabled={busy}
          onClick={() => onRespond(elicitation.token, "decline", null)}
        >
          拒绝
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={handleAccept}
        >
          {busy ? "提交中..." : "接受并提交"}
        </Button>
      </div>
    </section>
  );
}

export interface McpToolPinReviewBarProps {
  readonly pins: readonly McpToolPinEntry[];
  readonly approvingPinKey: string | null;
  readonly onApprove: (server: string, tool: string, fingerprint: string) => void;
}

export function McpToolPinReviewBar({
  pins,
  approvingPinKey,
  onApprove,
}: McpToolPinReviewBarProps) {
  if (pins.length === 0) {
    return null;
  }

  return (
    <section
      role="alert"
      aria-label="MCP 工具钉扎变更审批"
      className="flex flex-col gap-2.5 rounded-[12px] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] p-3.5 text-[12.5px]"
    >
      <div className="flex items-center gap-2 font-semibold text-[var(--ol-warning)]">
        <SolarIcon name="pin" size={15} />
        <span>检测到 {pins.length} 个工具签名发生变更，已冻结等待人工审批</span>
      </div>
      <div className="flex flex-col gap-2">
        {pins.map((pin) => {
          const pinKey = `${pin.server}:${pin.tool}`;
          const isApproving = approvingPinKey === pinKey;
          return (
            <div
              key={pinKey}
              className="flex flex-col gap-1.5 rounded-[10px] border border-[var(--ol-warning-border)] bg-[var(--ol-card)] p-3 text-[var(--ol-ink)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="default">{pin.server}</Badge>
                  <span className="font-mono text-[12.5px] font-semibold">{pin.tool}</span>
                  {pin.reason ? <Badge variant="warning">{pin.reason}</Badge> : null}
                  <span className="font-mono text-[11px] text-[var(--ol-muted)]">
                    指纹 {pin.current.slice(0, 12)}
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isApproving}
                  onClick={() => onApprove(pin.server, pin.tool, pin.current)}
                >
                  {isApproving ? "审批中..." : "批准变更"}
                </Button>
              </div>
              {pin.reasonDetail ? (
                <p className="break-words text-[12px] text-[var(--ol-warning)]">
                  原因：{pin.reasonDetail}
                </p>
              ) : null}
              <div className="grid grid-cols-1 gap-1.5 text-[11.5px] text-[var(--ol-muted)] sm:grid-cols-2">
                <div className="rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 py-1">
                  <span className="font-medium text-[var(--ol-ink)]">基线：</span>
                  {describePinSnapshot(pin.baseline)}
                </div>
                <div className="rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 py-1">
                  <span className="font-medium text-[var(--ol-ink)]">新版本：</span>
                  {describePinSnapshot(pin.pending)}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export interface McpEnvironmentManifestPanelProps {
  readonly entries: readonly McpEnvironmentEntry[];
}

export function McpEnvironmentManifestPanel({ entries }: McpEnvironmentManifestPanelProps) {
  const [expanded, setExpanded] = useState(false);

  if (entries.length === 0) {
    return null;
  }

  return (
    <section className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ol-ink)]">
          <span>子进程允许的环境清单</span>
          <Badge variant="muted">{entries.length} 项</Badge>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "收起" : "查看"}
        </Button>
      </div>
      {expanded ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[var(--ol-line)] pt-2.5">
          {entries.map((item) => (
            <span
              key={`${item.key}:${item.source}`}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 py-1 font-mono text-[11.5px] text-[var(--ol-ink)]"
            >
              <span>{item.key}</span>
              <span className="font-sans text-[10.5px] text-[var(--ol-muted)]">
                {item.source}
              </span>
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}

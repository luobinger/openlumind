/**
 * 安全与门禁页签：
 * - 默认审批模式（自动 / 询问 / 严格）与高危命令拦截开关；
 * - 工作区可写根目录列表（真实已登记目录，零伪造路径）；
 * - `secret_vault_list` 凭据引用列表（严格只展示 key 名称、备注/提示与已配置状态，绝不读取或回显明文！）。
 */

import { useEffect, useState } from "react";
import { ipc, type PermissionStatus } from "../../core/ipc";
import { SolarIcon } from "../../shared/icons";
import { Badge, Button, Separator, Switch, cn } from "../../shared/ui";
import {
  maskSecretVaultItems,
  readSecuritySettings,
  writeSecuritySettings,
  type ApprovalMode,
  type SecretVaultRefItem,
  type SecuritySettingsState,
} from "./settingsPrefs";
import type { SettingsTabComponentProps } from "./types";

function hasTauriRuntime(): boolean {
  if (typeof globalThis === "undefined") {
    return false;
  }
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(scope.__TAURI_INTERNALS__ || scope.__TAURI__);
}

const APPROVAL_OPTIONS: ReadonlyArray<{
  id: ApprovalMode;
  title: string;
  desc: string;
}> = [
  { id: "auto", title: "自动", desc: "低风险工具直接执行，仅拦截高危命令" },
  { id: "ask", title: "询问（推荐）", desc: "写入文件或执行命令前请求确认" },
  { id: "strict", title: "严格", desc: "所有外部修改与 Shell 操作均需人工审批" },
];

export function SecurityTab({
  securityPort,
  workspaceRoots,
  storage,
}: SettingsTabComponentProps) {
  const [prefs, setPrefs] = useState<SecuritySettingsState>(() =>
    readSecuritySettings(storage),
  );
  const [secretRefs, setSecretRefs] = useState<SecretVaultRefItem[]>([]);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultLoading, setVaultLoading] = useState<boolean>(false);
  const [permStatus, setPermStatus] = useState<PermissionStatus | null>(null);
  const [sandboxOk, setSandboxOk] = useState<boolean | null>(null);

  const roots = securityPort?.workspaceRoots ?? workspaceRoots ?? [];

  const listSecrets =
    securityPort?.listSecretVault ??
    (hasTauriRuntime() ? () => ipc.secretVault.list() : undefined);
  const readPermissions =
    securityPort?.getPermissionStatus ??
    (hasTauriRuntime() ? () => ipc.permissions.permissionStatus() : undefined);
  const checkSandbox =
    securityPort?.isSandboxAvailable ??
    (hasTauriRuntime() ? () => ipc.sandbox.available() : undefined);

  const refreshSecurityStatus = async () => {
    if (listSecrets) {
      setVaultLoading(true);
      setVaultError(null);
      try {
        const raw = await listSecrets();
        setSecretRefs(maskSecretVaultItems(raw));
      } catch (error) {
        setVaultError(
          `读取凭据引用列表失败：${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        setVaultLoading(false);
      }
    }
    if (readPermissions) {
      try {
        setPermStatus(await readPermissions());
      } catch {
        setPermStatus(null);
      }
    }
    if (checkSandbox) {
      try {
        setSandboxOk(await checkSandbox());
      } catch {
        setSandboxOk(null);
      }
    }
  };

  useEffect(() => {
    void refreshSecurityStatus();
    // 仅在挂载或端口变化时读取一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [securityPort]);

  const updatePrefs = (patch: Partial<SecuritySettingsState>) => {
    setPrefs((prev) => {
      const next = writeSecuritySettings({ ...prev, ...patch }, storage);
      securityPort?.onChange?.(next);
      return next;
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 pb-8">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--ol-line)] pb-3.5">
        <div>
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
            安全与门禁
          </h2>
          <p className="mt-1 text-[13px] text-[var(--ol-muted)]">
            控制工具执行审批策略、高危命令拦截、工作区可写根边界与凭据库引用。
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void refreshSecurityStatus()}>
          <SolarIcon name="refresh" size={14} />
          刷新状态
        </Button>
      </header>

      <section className="flex flex-col gap-4 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5">
        <div>
          <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">默认审批模式</h3>
          <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
            决定 Agent 调用文件写入、终端命令等敏感工具时的默认放行策略。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {APPROVAL_OPTIONS.map((opt) => {
            const active = prefs.defaultApprovalMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => updatePrefs({ defaultApprovalMode: opt.id })}
                className={cn(
                  "flex cursor-pointer flex-col items-start gap-1 rounded-[10px] border p-3 text-left transition-colors",
                  active
                    ? "border-[var(--accent-solid)] bg-[var(--ol-selected)]"
                    : "border-[var(--ol-line)] bg-[var(--ol-paper)] hover:bg-[var(--ol-hover)]",
                )}
              >
                <span className="text-[13px] font-semibold text-[var(--ol-ink)]">
                  {opt.title}
                </span>
                <span className="text-[11.5px] leading-snug text-[var(--ol-muted)]">
                  {opt.desc}
                </span>
              </button>
            );
          })}
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              高危命令拦截
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              自动阻断递归强删、提权、磁盘擦除及覆盖远端历史等危险指令。
            </p>
          </div>
          <Switch
            aria-label="高危命令拦截"
            checked={prefs.blockDangerousCommands}
            onCheckedChange={(checked) =>
              updatePrefs({ blockDangerousCommands: checked })
            }
          />
        </div>

        {(sandboxOk !== null || permStatus !== null) ? (
          <>
            <Separator />
            <div className="flex flex-wrap items-center gap-2">
              {sandboxOk !== null ? (
                <Badge variant={sandboxOk ? "success" : "warning"}>
                  沙箱：{sandboxOk ? "可用" : "不可用"}
                </Badge>
              ) : null}
              {permStatus ? (
                <>
                  <Badge variant={permStatus.accessibility ? "success" : "default"}>
                    辅助功能：{permStatus.accessibility ? "已授权" : "未授权"}
                  </Badge>
                  <Badge variant={permStatus.screen_recording ? "success" : "default"}>
                    屏幕录制：{permStatus.screen_recording ? "已授权" : "未授权"}
                  </Badge>
                </>
              ) : null}
            </div>
          </>
        ) : null}
      </section>

      <section className="flex flex-col gap-3 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              工作区可写根目录
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              仅下方已登记的工作区目录允许工具执行写入操作。
            </p>
          </div>
          <Badge variant="default">{roots.length} 个</Badge>
        </div>

        {roots.length === 0 ? (
          <div className="rounded-[9px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-paper)] px-4 py-4 text-[12.5px] text-[var(--ol-muted)]">
            当前尚未登记任何工作区根目录。打开文件夹后，真实路径将自动显示在此处。
          </div>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {roots.map((root) => (
              <li
                key={root}
                className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-3 py-2 font-mono text-[12px] text-[var(--ol-ink)]"
              >
                <span className="truncate">{root}</span>
                <Badge variant="success">已登记</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              凭据库引用（secret_vault_list）
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ol-muted)]">
              仅展示键名、备注与配置状态；出于安全铁律，本页绝不读取或回显任何明文密钥。
            </p>
          </div>
          <Badge variant={secretRefs.length > 0 ? "accent" : "default"}>
            {secretRefs.length} 项
          </Badge>
        </div>

        {vaultError ? (
          <div
            role="alert"
            className="rounded-[9px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3.5 py-2 text-[12.5px] text-[var(--ol-danger)]"
          >
            {vaultError}
          </div>
        ) : vaultLoading ? (
          <div className="py-4 text-center text-xs text-[var(--ol-muted)]">
            正在读取凭据引用...
          </div>
        ) : secretRefs.length === 0 ? (
          <div className="rounded-[9px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-paper)] px-4 py-4 text-[12.5px] text-[var(--ol-muted)]">
            {listSecrets
              ? "凭据库中暂无已登记的密钥引用。"
              : "当前为非桌面预览环境，连接桌面端后可查看真实凭据引用名称与状态。"}
          </div>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {secretRefs.map((item) => (
              <li
                key={item.name}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12.5px] font-medium text-[var(--ol-ink)]">
                    {item.name}
                  </div>
                  {(item.note || item.hint) ? (
                    <div className="mt-0.5 truncate text-[11.5px] text-[var(--ol-muted)]">
                      {[item.note, item.hint ? `提示：${item.hint}` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  ) : null}
                </div>
                <Badge variant="success">已配置</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

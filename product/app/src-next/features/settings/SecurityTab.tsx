/**
 * 隐私与安全页签：
 * - 分组顺序对齐原版「公司资料保护 / 工作与数据 / 发给模型之前 / 密钥库 / AI 的网络 / 我的设备 / 运行日志」；
 * - 审批模式与高危命令拦截持久化到本机安全设置，并呈现 core/security 真实生效的五项门禁、工作区根目录、TCC 权限、沙箱与密钥库引用名；
 * - 原版缺口的开关不写入本地空偏好，统一用只读徽标标明未接入。
 */

import { useEffect, useState } from "react";
import { ipc, isTauriRuntime, type PermissionStatus } from "../../core/ipc";
import { Badge, Button, Switch, cn } from "../../shared/ui";
import { useI18n, type MessageKey, type UseI18nResult } from "../../shared/i18n";
import {
  SettingsGroupedPage,
  SettingsInlineNotice,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import {
  maskSecretVaultItems,
  readSecuritySettings,
  subscribeSecuritySettings,
  writeSecuritySettings,
  type ApprovalMode,
  type SecretVaultRefItem,
  type SecuritySettingsState,
} from "./settingsPrefs";
import type { SettingsTabComponentProps } from "./types";

const APPROVAL_OPTIONS: ReadonlyArray<{
  readonly id: ApprovalMode;
  readonly titleKey: MessageKey;
  readonly descKey: MessageKey;
}> = [
  {
    id: "auto",
    titleKey: "security.approval.auto.title",
    descKey: "security.approval.auto.desc",
  },
  {
    id: "ask",
    titleKey: "security.approval.ask.title",
    descKey: "security.approval.ask.desc",
  },
  {
    id: "strict",
    titleKey: "security.approval.strict.title",
    descKey: "security.approval.strict.desc",
  },
];

function statusBadge(
  t: UseI18nResult["t"],
  value: boolean | null | undefined,
  yesKey: MessageKey = "security.badge.available",
  noKey: MessageKey = "security.badge.unavailable",
) {
  if (value === null || value === undefined) {
    return <Badge variant="muted">{t("security.badge.undetected")}</Badge>;
  }
  return <Badge variant={value ? "success" : "warning"}>{t(value ? yesKey : noKey)}</Badge>;
}

export function SecurityTab({
  securityPort,
  workspaceRoots,
  storage,
}: SettingsTabComponentProps) {
  const { t } = useI18n();
  const [prefs, setPrefs] = useState<SecuritySettingsState>(() =>
    readSecuritySettings(storage),
  );
  const [secretRefs, setSecretRefs] = useState<SecretVaultRefItem[]>([]);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [permStatus, setPermStatus] = useState<PermissionStatus | null>(null);
  const [sandboxOk, setSandboxOk] = useState<boolean | null>(null);

  const roots = securityPort?.workspaceRoots ?? workspaceRoots ?? [];
  const listSecrets =
    securityPort?.listSecretVault ??
    (isTauriRuntime() ? () => ipc.secretVault.list() : undefined);
  const readPermissions =
    securityPort?.getPermissionStatus ??
    (isTauriRuntime() ? () => ipc.permissions.permissionStatus() : undefined);
  const checkSandbox =
    securityPort?.isSandboxAvailable ??
    (isTauriRuntime() ? () => ipc.sandbox.available() : undefined);

  const refresh = async () => {
    if (listSecrets) {
      setVaultLoading(true);
      setVaultError(null);
      try {
        setSecretRefs(maskSecretVaultItems(await listSecrets()));
      } catch (error) {
        setVaultError(error instanceof Error ? error.message : String(error));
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
    void refresh();
    // 只在挂载或端口变化时读取一次真实宿主状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [securityPort]);

  useEffect(() => {
    setPrefs(readSecuritySettings(storage));
    return subscribeSecuritySettings((next) => setPrefs(next), { storage });
  }, [storage]);

  const updatePrefs = (patch: Partial<SecuritySettingsState>) => {
    const next = writeSecuritySettings({ ...prefs, ...patch }, storage);
    setPrefs(next);
    securityPort?.onChange?.(next);
  };

  const rootRows = Math.max(1, roots.length);

  return (
    <SettingsGroupedPage
      pageId="security"
      title={t("settings.tab.security.title")}
      description={t("security.description")}
      storage={storage}
      headerAction={
        <Button variant="secondary" size="sm" onClick={() => void refresh()}>
          {t("security.refresh")}
        </Button>
      }
      sections={[
        {
          title: t("security.section.companyData"),
          count: 1,
          children: (
            <SettingsRow
              label={t("security.companyData.label")}
              hint={t("security.companyData.hint")}
            >
              <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: t("security.section.workData"),
          count: rootRows + 4,
          children: (
            <>
              <SettingsInlineNotice title={t("security.approvalNotice.title")} icon="shield">
                {t("security.approvalNotice.body")}
              </SettingsInlineNotice>
              {roots.length === 0 ? (
                <SettingsRow
                  label={t("security.workspaceRoots.label")}
                  hint={t("security.workspaceRoots.hintEmpty")}
                >
                  <SettingsReadOnlyValue>
                    {t("security.workspaceRoots.countZero")}
                  </SettingsReadOnlyValue>
                </SettingsRow>
              ) : (
                roots.map((root) => (
                  <SettingsRow
                    key={root}
                    label={t("security.workspaceRoots.label")}
                    hint={root}
                  >
                    <Badge variant="success">{t("security.badge.registered")}</Badge>
                  </SettingsRow>
                ))
              )}
              <SettingsRow
                label={t("security.gates.label")}
                hint={t("security.gates.hint")}
              >
                <Badge variant="success">{t("security.badge.active")}</Badge>
              </SettingsRow>
              <SettingsRow
                label={t("security.approval.label")}
                hint={t("security.approval.hint")}
              >
                <div
                  role="group"
                  aria-label={t("security.approval.groupAria")}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                  data-testid="security-approval-modes"
                >
                  {APPROVAL_OPTIONS.map((opt) => {
                    const active = prefs.defaultApprovalMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        data-testid={`security-approval-${opt.id}`}
                        onClick={() => updatePrefs({ defaultApprovalMode: opt.id })}
                        className={cn(
                          "flex cursor-pointer flex-col items-start gap-1 rounded-[10px] border p-3 text-left transition-colors",
                          active
                            ? "border-[var(--accent-solid)] bg-[var(--ol-selected)]"
                            : "border-[var(--ol-line)] bg-[var(--ol-paper)] hover:bg-[var(--ol-hover)]",
                        )}
                      >
                        <span className="text-[13px] font-semibold text-[var(--ol-ink)]">
                          {t(opt.titleKey)}
                        </span>
                        <span className="text-[11.5px] leading-snug text-[var(--ol-muted)]">
                          {t(opt.descKey)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </SettingsRow>
              <SettingsRow
                label={t("security.dangerous.label")}
                hint={t("security.dangerous.hint")}
              >
                <Switch
                  aria-label={t("security.dangerous.label")}
                  data-testid="security-block-dangerous"
                  checked={prefs.blockDangerousCommands}
                  onCheckedChange={(checked) =>
                    updatePrefs({ blockDangerousCommands: checked })
                  }
                />
              </SettingsRow>
              <SettingsRow
                label={t("security.sandbox.label")}
                hint={t("security.sandbox.hint")}
              >
                {statusBadge(t, sandboxOk)}
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("security.section.beforeModel"),
          count: 4,
          children: (
            <>
              <SettingsRow
                label={t("security.sensitiveTerms.label")}
                hint={t("security.sensitiveTerms.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("security.machineProfile.label")}
                hint={t("security.machineProfile.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("security.serviceAccess.label")}
                hint={t("security.serviceAccess.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("security.rawConversation.label")}
                hint={t("security.rawConversation.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("security.section.vault"),
          count: 1 + secretRefs.length,
          children: (
            <>
              {vaultError ? (
                <SettingsInlineNotice
                  title={t("security.vault.errorTitle")}
                  tone="warning"
                  icon="shield"
                >
                  {t("security.vault.errorDetail", { message: vaultError })}
                </SettingsInlineNotice>
              ) : null}
              {listSecrets && vaultLoading ? (
                <SettingsRow
                  label={t("security.vaultStored.label")}
                  hint={t("security.vaultStored.hintLoading")}
                >
                  <SettingsReadOnlyValue>{t("security.vault.loading")}</SettingsReadOnlyValue>
                </SettingsRow>
              ) : secretRefs.length === 0 ? (
                <SettingsRow
                  label={t("security.vaultStored.label")}
                  hint={
                    listSecrets
                      ? t("security.vaultStored.hintEmptyList")
                      : t("security.vaultStored.hintEmptyPreview")
                  }
                >
                  <SettingsReadOnlyValue>
                    {t("sections.itemsCount", { count: 0 })}
                  </SettingsReadOnlyValue>
                </SettingsRow>
              ) : (
                <>
                  <SettingsRow
                    label={t("security.vaultStored.label")}
                    hint={t("security.vaultStored.hintReady")}
                  >
                    <SettingsReadOnlyValue tone="success">
                      {t("sections.itemsCount", { count: secretRefs.length })}
                    </SettingsReadOnlyValue>
                  </SettingsRow>
                  {secretRefs.map((item) => (
                    <SettingsRow
                      key={item.name}
                      label={item.name}
                      hint={
                        [
                          item.note,
                          item.hint
                            ? t("security.vault.hintPrefix", { hint: item.hint })
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ") || t("security.vault.fallbackHint")
                      }
                    >
                      <Badge variant="success">{t("security.badge.configured")}</Badge>
                    </SettingsRow>
                  ))}
                </>
              )}
            </>
          ),
        },
        {
          title: t("security.section.network"),
          count: 3,
          children: (
            <>
              <SettingsRow
                label={t("security.allowlist.label")}
                hint={t("security.allowlist.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("security.blocklist.label")}
                hint={t("security.blocklist.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("security.lockdown.label")}
                hint={t("security.lockdown.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("security.section.devices"),
          count: 3,
          children: (
            <>
              <SettingsRow
                label={t("security.deviceName.label")}
                hint={t("security.deviceName.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("security.remoteDevice.label")}
                hint={t("security.remoteDevice.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label={t("security.helpOthers.label")}
                hint={t("security.helpOthers.hint")}
              >
                <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: t("security.section.logs"),
          count: 1,
          children: (
            <SettingsRow
              label={t("security.runtimeLogs.label")}
              hint={t("security.runtimeLogs.hint")}
            >
              <SettingsReadOnlyValue>{t("sections.notConnected")}</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: t("security.section.desktop"),
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow
                label={t("security.accessibility.label")}
                hint={t("security.accessibility.hint")}
              >
                {statusBadge(
                  t,
                  permStatus?.accessibility,
                  "security.badge.authorized",
                  "security.badge.unauthorized",
                )}
              </SettingsRow>
              <SettingsRow
                label={t("security.screenRecording.label")}
                hint={t("security.screenRecording.hint")}
              >
                {statusBadge(
                  t,
                  permStatus?.screen_recording,
                  "security.badge.authorized",
                  "security.badge.unauthorized",
                )}
              </SettingsRow>
              <SettingsRow
                label={t("security.automation.label")}
                hint={t("security.automation.hint")}
              >
                {statusBadge(
                  t,
                  permStatus?.apple_events,
                  "security.badge.authorized",
                  "security.badge.unauthorized",
                )}
              </SettingsRow>
            </>
          ),
        },
      ]}
      status={
        permStatus?.identity_pinned_to_build ? (
          <Badge variant="warning">{t("security.badge.identityPinned")}</Badge>
        ) : null
      }
    />
  );
}

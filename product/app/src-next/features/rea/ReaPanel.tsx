/**
 * REA 可选逆向取证模块面板（React）。
 * 展示 REA 总开关、合规确认提示、环境探测结果、托管安装/体检按钮与 MCP 分级审批状态。
 * 全部颜色消费 `tokens.css` 语义变量（零硬编码十六进制），外包 `<ErrorBoundary scope="rea-panel" />`。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import { Badge, Button, Separator, Switch } from "../../shared/ui";
import {
  REA_COMPLIANCE_VERSION,
  createReaStore,
  type ReaStore,
} from "./reaStore";

export interface ReaPanelProps {
  readonly store?: ReaStore;
  readonly workspaceRoot?: string;
}

function ReaPanelContent({ store, workspaceRoot }: ReaPanelProps) {
  const ownedStore = useMemo(() => store ?? createReaStore(), [store]);
  const ownsStore = store === undefined;

  useEffect(() => {
    void ownedStore.boot().catch(() => {});
    return () => {
      if (ownsStore) {
        ownedStore.dispose();
      }
    };
  }, [ownedStore, ownsStore]);

  const snapshot = useSyncExternalStore(
    ownedStore.subscribe,
    ownedStore.getSnapshot,
    ownedStore.getSnapshot,
  );

  const [customPath, setCustomPath] = useState(snapshot.moduleState.custom_entry_path);
  const [complianceChecked, setComplianceChecked] = useState(
    snapshot.moduleState.compliance_accepted_version === REA_COMPLIANCE_VERSION,
  );
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  useSettingsAnchorReveal({ pageId: "rea-module", rootRef: pageRootRef });

  useEffect(() => {
    setCustomPath(snapshot.moduleState.custom_entry_path);
    if (snapshot.moduleState.compliance_accepted_version === REA_COMPLIANCE_VERSION) {
      setComplianceChecked(true);
    }
  }, [
    snapshot.moduleState.custom_entry_path,
    snapshot.moduleState.compliance_accepted_version,
  ]);

  const capsule = ownedStore.getCapsuleSummary();
  const ms = snapshot.moduleState;
  const probe = snapshot.probe;

  const handleToggle = (checked: boolean) => {
    if (checked) {
      void ownedStore.enable({ acceptCompliance: complianceChecked, workspaceRoot }).catch(() => {});
    } else {
      void ownedStore.disable(workspaceRoot).catch(() => {});
    }
  };

  return (
    <div
      ref={pageRootRef}
      data-testid="rea-panel"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "12px",
        padding: "12px",
        color: "var(--text-primary)",
        fontSize: "13px",
      }}
    >
      {/* 头部状态胶囊与总开关 */}
      <div
        data-ol-settings-anchor="rea-module:section:overview"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "10px",
          padding: "10px 12px",
          borderRadius: "var(--ol-radius)",
          border: "1px solid var(--border-subtle)",
          background: "var(--surface-soft)",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <strong style={{ fontSize: "13px" }}>REA 逆向取证模块</strong>
            <Badge variant={capsule.enabled ? "success" : "muted"}>{capsule.badgeText}</Badge>
            <Badge variant={ms.require_confirm_non_readonly ? "accent" : "warning"}>
              {ms.require_confirm_non_readonly ? "annotation-gated 分级审批" : "自动模式"}
            </Badge>
          </div>
          <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
            默认关闭（ADR-006）：未开启时零后台轮询、零 Skill 注入、零上下文占用。
          </span>
        </div>
        <Switch
          aria-label="启用 REA 逆向取证模块"
          data-ol-settings-anchor="rea-module:toggle"
          checked={ms.enabled}
          disabled={snapshot.toggling}
          onCheckedChange={handleToggle}
        />
      </div>

      {/* 合规声明确认（未接受时显示） */}
      {ms.compliance_accepted_version !== REA_COMPLIANCE_VERSION && (
        <label
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "8px",
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-warning-border)",
            background: "var(--ol-warning-bg)",
            fontSize: "12px",
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={complianceChecked}
            onChange={(e) => setComplianceChecked(e.target.checked)}
            style={{ marginTop: "2px" }}
          />
          <span>
            我确认仅对拥有合法授权的无源码二进制/成品执行只读取证，并知晓高危动态插桩与修补动作将强制弹出审批确认。
          </span>
        </label>
      )}

      {/* 来源模式与安全护栏策略 */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "8px",
        }}
      >
        <Button
          size="sm"
          variant={ms.source_mode === "managed" ? "primary" : "ghost"}
          data-ol-settings-anchor="rea-module:source:managed"
          onClick={() => void ownedStore.setSourceMode("managed")}
        >
          本地托管版 (v{ms.pinned_version || "7.0.0"})
        </Button>
        <Button
          size="sm"
          variant={ms.source_mode === "custom" ? "primary" : "ghost"}
          data-ol-settings-anchor="rea-module:source:custom"
          onClick={() => void ownedStore.setSourceMode("custom", customPath)}
        >
          自定义本地路径
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-ol-settings-anchor="rea-module:confirmPolicy"
          onClick={() => void ownedStore.setConfirmPolicy(!ms.require_confirm_non_readonly)}
        >
          高危确认：{ms.require_confirm_non_readonly ? "已开启" : "已关闭"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-ol-settings-anchor="rea-module:autoDisable"
          onClick={() => void ownedStore.setAutoDisableOnExit(!ms.auto_disable_on_exit)}
        >
          退出自动关闭：{ms.auto_disable_on_exit ? "是" : "否"}
        </Button>
      </div>

      {ms.source_mode === "custom" && (
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <input
            type="text"
            value={customPath}
            onChange={(e) => setCustomPath(e.target.value)}
            placeholder="填写本地 REA 仓库根目录或 scripts/rea.mjs"
            style={{
              flex: 1,
              padding: "6px 10px",
              borderRadius: "var(--ol-radius)",
              border: "1px solid var(--border-subtle)",
              background: "var(--surface-card)",
              color: "var(--text-primary)",
              fontSize: "12px",
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void ownedStore.setSourceMode("custom", customPath)}
          >
            保存路径
          </Button>
        </div>
      )}

      {/* 操作栏 */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        <Button
          size="sm"
          variant="ghost"
          data-ol-settings-anchor="rea-module:probe"
          disabled={snapshot.probing}
          onClick={() => void ownedStore.probeEnv()}
        >
          {snapshot.probing ? "探测中..." : "环境探测"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-ol-settings-anchor="rea-module:install"
          disabled={snapshot.installing}
          onClick={() => void ownedStore.installManaged()}
        >
          {snapshot.installing ? "安装中..." : "托管安装"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-ol-settings-anchor="rea-module:doctor"
          disabled={snapshot.runningDoctor}
          onClick={() => void ownedStore.runDoctor()}
        >
          {snapshot.runningDoctor ? "体检中..." : "一键体检"}
        </Button>
      </div>

      {snapshot.error && (
        <div
          role="alert"
          style={{
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-danger-border)",
            background: "var(--ol-danger-bg)",
            color: "var(--ol-danger)",
            fontSize: "12px",
          }}
        >
          {snapshot.error}
        </div>
      )}

      <Separator />

      {/* 探测与体检结果 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
        <div
          data-ol-settings-anchor="rea-module:card:probe"
          style={{
            padding: "10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-card)",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: "12px", marginBottom: "6px" }}>宿主机环境探测</div>
          {probe ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px", color: "var(--text-secondary)" }}>
              <span>Node.js：{probe.node_version || "未检测到"} ({probe.node_supported ? "满足要求" : `需 ${probe.node_requirement}`})</span>
              <span>托管包：{probe.managed_installed ? `已安装 (${probe.managed_version || "unknown"})` : "未安装"}</span>
              <span>自定义路径：{probe.custom_valid ? "有效" : "未配置/无效"}</span>
            </div>
          ) : (
            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>尚未探测（懒加载按需触发）</span>
          )}
        </div>

        <div
          data-ol-settings-anchor="rea-module:card:doctor"
          style={{
            padding: "10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-card)",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: "12px", marginBottom: "6px" }}>
            MCP 分级审批门控与引擎体检
          </div>
          {snapshot.doctor ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
              <Badge variant={snapshot.doctor.healthy ? "success" : "warning"}>
                {snapshot.doctor.healthy ? "核心引擎健康" : "部分引擎受限"}
              </Badge>
              {snapshot.doctor.providers.map((p) => (
                <div key={p.id} style={{ display: "flex", justifyContent: "space-between", color: "var(--text-secondary)" }}>
                  <span>{p.id}</span>
                  <span>{p.available ? (p.version || "可用") : (p.hint || "不可用")}</span>
                </div>
              ))}
            </div>
          ) : (
            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>点击「一键体检」查看反编译/抓包引擎可用性</span>
          )}
        </div>
      </div>
    </div>
  );
}

export function ReaPanel(props: ReaPanelProps) {
  return (
    <ErrorBoundary scope="rea-panel">
      <ReaPanelContent {...props} />
    </ErrorBoundary>
  );
}

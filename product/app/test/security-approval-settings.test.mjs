import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SETTINGS_DIR = join(APP_ROOT, "src-next", "features", "settings");

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const {
  DEFAULT_SECURITY_SETTINGS,
  SECURITY_SETTINGS_KEY,
  normalizeApprovalMode,
  readSecuritySettings,
  writeSecuritySettings,
} = await import("../src-next/features/settings/settingsPrefs.ts");
const { SETTINGS_SEARCH_INDEX } = await import(
  "../src-next/features/settings/settingsModel.ts"
);
const { zhCN } = await import("../src-next/shared/i18n/messages.zh-CN.ts");

describe("D-group approval settings persistence & controls", () => {
  test("默认审批为 ask 且默认拦截高危命令", () => {
    assert.deepEqual(DEFAULT_SECURITY_SETTINGS, {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    });
    assert.deepEqual(readSecuritySettings(new MemoryStorage()), {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    });
  });

  test("normalizeApprovalMode 只接受 auto/ask/strict，不把底层 default/full 透传给 UI", () => {
    for (const mode of ["auto", "ask", "strict"]) {
      assert.equal(normalizeApprovalMode(mode), mode);
    }
    for (const legacy of ["default", "full", "", null, undefined, 1, "AUTO"]) {
      assert.equal(normalizeApprovalMode(legacy), "ask");
    }
  });

  test("三档审批与高危命令开关持久化并可在损坏数据下回退默认", () => {
    const storage = new MemoryStorage();
    for (const mode of ["auto", "ask", "strict"]) {
      for (const block of [true, false]) {
        const written = writeSecuritySettings(
          { defaultApprovalMode: mode, blockDangerousCommands: block },
          storage,
        );
        assert.deepEqual(written, {
          defaultApprovalMode: mode,
          blockDangerousCommands: block,
        });
        assert.deepEqual(readSecuritySettings(storage), written);
      }
    }
    assert.ok(storage.getItem(SECURITY_SETTINGS_KEY));

    storage.setItem(SECURITY_SETTINGS_KEY, "{broken-json");
    assert.deepEqual(readSecuritySettings(storage), {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    });

    storage.setItem(
      SECURITY_SETTINGS_KEY,
      JSON.stringify({ defaultApprovalMode: "full", blockDangerousCommands: "yes" }),
    );
    assert.deepEqual(readSecuritySettings(storage), {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    });
  });

  test("SecurityTab 渲染真实可写的审批三档与高危命令开关并通知端口", () => {
    const source = readFileSync(join(SETTINGS_DIR, "SecurityTab.tsx"), "utf8");
    assert.ok(source.includes("readSecuritySettings(storage)"));
    assert.ok(source.includes("writeSecuritySettings("));
    assert.ok(source.includes("securityPort?.onChange?.(next)"));
    assert.ok(source.includes("aria-pressed={active}"));
    assert.ok(source.includes('data-testid="security-approval-modes"'));
    assert.ok(source.includes("data-testid={`security-approval-${opt.id}`}"));
    assert.ok(source.includes('id: "auto"'));
    assert.ok(source.includes('id: "ask"'));
    assert.ok(source.includes('id: "strict"'));
    assert.ok(source.includes('titleKey: "security.approval.'));
    assert.ok(source.includes('descKey: "security.approval.'));
    assert.ok(source.includes("t(opt.titleKey)"));
    assert.ok(source.includes("t(opt.descKey)"));
    assert.equal(zhCN["security.approval.auto.desc"], "低风险工具直接执行，仅拦截高危命令");
    assert.equal(zhCN["security.approval.ask.desc"], "写入文件或执行命令前请求确认");
    assert.equal(zhCN["security.approval.strict.desc"], "所有外部修改与 Shell 操作均需人工审批");
    assert.ok(source.includes('data-testid="security-block-dangerous"'));
    assert.ok(source.includes("checked={prefs.blockDangerousCommands}"));
    assert.equal(zhCN["security.dangerous.label"], "高危命令拦截");
    assert.ok(source.includes('t("security.dangerous.label")'));
    assert.equal(zhCN["security.section.workData"], "工作与数据");
    assert.ok(source.includes('t("security.section.workData")'));
    assert.equal(source.includes("当前固定 default"), false);
    assert.equal(source.includes("尚未把设置页偏好注入"), false);
    assert.equal(source.includes("当前真实策略（只读）"), false);
  });

  test("App 将 securityPort 传入设置页，搜索索引与智能体文案同步", () => {
    const appSource = readFileSync(join(APP_ROOT, "src-next", "app", "App.tsx"), "utf8");
    assert.ok(appSource.includes("type SecuritySettingsPort"));
    assert.ok(appSource.includes("useMemo<SecuritySettingsPort>"));
    assert.ok(appSource.includes("securityPort={securityPort}"));

    const securityEntries = SETTINGS_SEARCH_INDEX.security ?? [];
    assert.ok(securityEntries.some((entry) => entry.label === "改动前审批"));
    assert.ok(securityEntries.some((entry) => entry.label === "高危命令拦截"));
    assert.equal(
      securityEntries.some((entry) => entry.label === "改动前审批与自动模式"),
      false,
    );

    const agentSource = readFileSync(join(SETTINGS_DIR, "AgentTab.tsx"), "utf8");
    assert.ok(agentSource.includes('t("agent.approval.hint")'));
    assert.ok(agentSource.includes('t("agent.approval.detail")'));
    assert.ok(zhCN["agent.approval.hint"].includes("运行命令"));
    assert.ok(zhCN["agent.approval.detail"].includes("隐私与安全"));
    assert.equal(agentSource.includes("尚未注入 ChatOrchestrator"), false);
  });
});

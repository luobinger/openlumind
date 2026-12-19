/**
 * 操作电脑设置页签：
 * - 分组对齐原版「能做什么 / 截图 / 一直允许的」，并保留 next 已接入的真实 TCC 权限状态；
 * - 尚未接入的输入许可、快捷键、截图隐私清单统一列成只读缺口，不放置假开关。
 */

import { useEffect, useState } from "react";
import { ipc, isTauriRuntime, type PermissionStatus } from "../../core/ipc";
import { Badge, Button } from "../../shared/ui";
import {
  SettingsGroupedPage,
  SettingsInlineNotice,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

function permissionBadge(value: boolean | undefined, labels: readonly [string, string]) {
  if (value === undefined) {
    return <Badge variant="muted">预览不可读</Badge>;
  }
  return <Badge variant={value ? "success" : "warning"}>{value ? labels[0] : labels[1]}</Badge>;
}

export function ComputerTab({
  securityPort,
  storage,
}: SettingsTabComponentProps) {
  const [permissions, setPermissions] = useState<PermissionStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canRead = Boolean(
    securityPort?.getPermissionStatus || isTauriRuntime(),
  );

  const refresh = async () => {
    const read =
      securityPort?.getPermissionStatus ??
      (isTauriRuntime() ? () => ipc.permissions.permissionStatus() : undefined);
    if (!read) {
      setPermissions(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setPermissions(await read());
    } catch (reason) {
      setPermissions(null);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // 仅在端口或运行宿主变化时读取一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [securityPort]);

  return (
    <SettingsGroupedPage
      pageId="computer"
      title="操作电脑"
      description="AI 操作这台电脑时的边界：能在哪打字、按哪些键、截图里遮住什么。"
      storage={storage}
      status={
        <Button variant="secondary" size="sm" disabled={!canRead || loading} onClick={() => void refresh()}>
          {loading ? "读取中…" : canRead ? "刷新权限状态" : "仅桌面端可读取"}
        </Button>
      }
      sections={[
        {
          title: "系统权限",
          count: 4,
          collapsible: false,
          children: (
            <>
              {error ? (
                <SettingsInlineNotice title="权限状态读取失败" tone="warning" icon="shield">
                  {error}
                </SettingsInlineNotice>
              ) : !canRead ? (
                <SettingsInlineNotice title="网页预览无法读取系统权限" icon="monitor">
                  连接桌面端后，本页会展示 macOS 辅助功能、屏幕录制与自动化的真实 TCC 状态。
                </SettingsInlineNotice>
              ) : null}
              <SettingsRow label="辅助功能" hint="合成鼠标键盘、读取窗口可访问性树所需权限。">
                {permissionBadge(permissions?.accessibility, ["已授权", "未授权"])}
              </SettingsRow>
              <SettingsRow label="屏幕录制" hint="截图与 OCR 所需权限。">
                {permissionBadge(permissions?.screen_recording, ["已授权", "未授权"])}
              </SettingsRow>
              <SettingsRow label="自动化（Apple Events）" hint="驱动 System Events 与系统菜单所需权限。">
                {permissionBadge(permissions?.apple_events, ["已授权", "未授权"])}
              </SettingsRow>
              <SettingsRow
                label="本机自动化服务"
                hint="真实 automation_call 后端已接入；输入、快捷键与截图隐私策略尚未接入设置端口。"
              >
                <SettingsReadOnlyValue tone="accent">已接入调用层</SettingsReadOnlyValue>
              </SettingsRow>
              {permissions?.advice ? (
                <SettingsRow label="权限建议" hint={permissions.advice}>
                  {permissionBadge(permissions.identity_pinned_to_build, ["签名跨构建固定", "授权绑定本次构建"])}
                </SettingsRow>
              ) : null}
            </>
          ),
        },
        {
          title: "能做什么",
          count: 3,
          children: (
            <>
              <SettingsRow
                label="允许在终端和 IDE 里打字"
                hint="默认 AI 在终端和 IDE 里只能点击和滚动。尚未暴露逐目标输入许可开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="允许按系统快捷键"
                hint="切换应用、锁屏这类作用在系统上的键，默认不按。尚未暴露启动器、锁屏、切换应用等系统级快捷键许可。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="浏览器与电脑自动化"
                hint="自动化用哪个浏览器、加载哪些扩展、每步动作后截不截图。真实自动化调用层已存在，但浏览器选择、扩展与逐步截图偏好未接入。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "截图",
          count: 6,
          children: (
            <>
              <SettingsInlineNotice title="截图隐私清单尚未接入" icon="monitor">
                系统截图能力存在，但原版按应用类别屏蔽截图与可访问性内容的选择尚未实现；以下分类均为只读缺口。
              </SettingsInlineNotice>
              <SettingsRow
                label="密码管理器"
                hint="1Password、Bitwarden、钥匙串访问、Dashlane、LastPass、KeePassXC、KeePass、Enpass、Proton Pass 等。缺少敏感窗口识别与截图遮罩策略端口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="聊天"
                hint="微信、QQ、企业微信、钉钉、飞书、Lark、Telegram、WhatsApp、Signal、Slack、Discord、Microsoft Teams 等。缺少按 bundle id 分类的截图隐私清单。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="邮件"
                hint="邮件、Outlook、Spark、Airmail、Thunderbird、Foxmail、网易邮箱大师、Mimestream 等。缺少按 bundle id 分类的截图隐私清单。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="系统通知横幅"
                hint="通知中心。缺少截图前的通知区域遮罩。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="支付和银行（只管手机）"
                hint="支付宝、云闪付、京东金融、蚂蚁财富、各大银行与 PayPal 等手机应用。缺少手机镜像画面的隐私分类。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="另外遮住的应用"
                hint="上面没列到的应用：从这台电脑装了的应用里挑，或按名字 / bundle id 加进来。缺少用户自定义应用清单持久化与读取。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "一直允许的",
          count: 1,
          collapsible: false,
          children: (
            <SettingsRow
              label="一直允许的应用和手机设备"
              hint="选过「一直允许」的应用和设备，撤销后会重新问你。缺少「一直允许」列表的读取与撤销接口。"
            >
              <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
      ]}
    />
  );
}

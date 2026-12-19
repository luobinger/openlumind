/**
 * 隐私与安全页签：
 * - 分组顺序对齐原版「公司资料保护 / 工作与数据 / 发给模型之前 / 密钥库 / AI 的网络 / 我的设备 / 运行日志」；
 * - 只读呈现 core/security 真实生效的五项门禁、工作区根目录、TCC 权限、沙箱与密钥库引用名；
 * - 原版缺口的开关不写入本地空偏好，统一用只读徽标标明未接入。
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
import { maskSecretVaultItems, type SecretVaultRefItem } from "./settingsPrefs";
import type { SettingsTabComponentProps } from "./types";

function statusBadge(value: boolean | null | undefined, yes = "可用", no = "不可用") {
  if (value === null || value === undefined) {
    return <Badge variant="muted">未检测</Badge>;
  }
  return <Badge variant={value ? "success" : "warning"}>{value ? yes : no}</Badge>;
}

export function SecurityTab({
  securityPort,
  workspaceRoots,
  storage,
}: SettingsTabComponentProps) {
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
    void refresh();
    // 只在挂载或端口变化时读取一次真实宿主状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [securityPort]);

  const rootRows = Math.max(1, roots.length);

  return (
    <SettingsGroupedPage
      pageId="security"
      title="隐私与安全"
      description="哪些内容能发给模型，AI 的命令能连到哪里，以及本机权限、边界与密钥引用。"
      storage={storage}
      headerAction={
        <Button variant="secondary" size="sm" onClick={() => void refresh()}>
          刷新安全状态
        </Button>
      }
      sections={[
        {
          title: "公司资料保护",
          count: 1,
          children: (
            <SettingsRow
              label="保护公司资料"
              hint="开启后打码更严，你列出的文件也不会发给云端模型。关着时照常打码密钥、口令和敏感词。缺少云端模型禁读路径、核心代码模型路由与公司资料策略存储。"
            >
              <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: "工作与数据",
          count: rootRows + 3,
          children: (
            <>
              <SettingsInlineNotice title="当前真实策略（只读）" icon="shield">
                工具调用按“作用域 → 凭据 → 路径 → 命令 → 出网”顺序经过五项门禁。危险命令在
                default / auto 模式下始终请求审批；工作区外写入默认拒绝，跨域出网或凭据泄漏会优先拦截。
              </SettingsInlineNotice>
              {roots.length === 0 ? (
                <SettingsRow
                  label="工作区可写根目录"
                  hint="当前尚未打开工作区；没有登记根目录时，写入类路径门禁会 fail-closed。"
                >
                  <SettingsReadOnlyValue>0 个</SettingsReadOnlyValue>
                </SettingsRow>
              ) : (
                roots.map((root) => (
                  <SettingsRow key={root} label="工作区可写根目录" hint={root}>
                    <Badge variant="success">已登记</Badge>
                  </SettingsRow>
                ))
              )}
              <SettingsRow
                label="五项安全门禁"
                hint="core/security/gates.ts 已被 ChatOrchestrator 与子智能体运行时直接调用。"
              >
                <Badge variant="success">真实生效</Badge>
              </SettingsRow>
              <SettingsRow
                label="改动前审批与自动模式"
                hint="core 支持 default / auto / full，但 next 尚未把设置页偏好注入 ChatOrchestrator；本页不提供无效切换。"
              >
                <SettingsReadOnlyValue>当前固定 default</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="本地沙箱" hint="sandbox_available 返回当前宿主是否具备隔离执行能力。">
                {statusBadge(sandboxOk)}
              </SettingsRow>
            </>
          ),
        },
        {
          title: "发给模型之前",
          count: 4,
          children: (
            <>
              <SettingsRow
                label="发出前替换的敏感词"
                hint="公司名、客户名这类词先换成代号再发给模型。core/security 具备凭据脱敏，但尚未接入用户自定义敏感词表。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="把这台电脑的状况告诉 AI"
                hint="机型、内存、电量、装了哪些浏览器和软件、连着的设备；说到桌面和下载时带上文件名。缺少机器画像采集与注入开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="把我登录着的账号告诉 AI"
                hint="gh、git、云和部署命令行、shell 里的密钥变量名、存过的 SSH 服务器和数据库。缺少账号画像采集与注入开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="对话里的内容不打码"
                hint="打开后你在对话里贴的密钥原样交给模型。未实现对话原文放行开关；当前默认始终打码。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "密钥库",
          count: 1 + secretRefs.length,
          children: (
            <>
              {vaultError ? (
                <SettingsInlineNotice title="密钥引用读取失败" tone="warning" icon="shield">
                  {vaultError}
                </SettingsInlineNotice>
              ) : null}
              {listSecrets && vaultLoading ? (
                <SettingsRow label="存着的密钥" hint="正在通过 secret_vault_list 读取名称与状态。">
                  <SettingsReadOnlyValue>读取中…</SettingsReadOnlyValue>
                </SettingsRow>
              ) : secretRefs.length === 0 ? (
                <SettingsRow
                  label="存着的密钥"
                  hint={
                    listSecrets
                      ? "存在系统钥匙串里，每个对话都能用；AI 只知道名字。凭据库中暂无已登记的密钥引用（只展示名称和备注，绝不回显明文）。"
                      : "存在系统钥匙串里，每个对话都能用；AI 只知道名字。网页预览无法读取桌面凭据库；连接桌面端后展示真实引用名称与状态。"
                  }
                >
                  <SettingsReadOnlyValue>0 项</SettingsReadOnlyValue>
                </SettingsRow>
              ) : (
                <>
                  <SettingsRow
                    label="存着的密钥"
                    hint="存在系统钥匙串里，每个对话都能用；AI 只知道名字（只展示名称和备注，绝不回显明文）。"
                  >
                    <SettingsReadOnlyValue tone="success">
                      {secretRefs.length} 项
                    </SettingsReadOnlyValue>
                  </SettingsRow>
                  {secretRefs.map((item) => (
                    <SettingsRow
                      key={item.name}
                      label={item.name}
                      hint={[item.note, item.hint ? `提示：${item.hint}` : ""].filter(Boolean).join(" · ") || "已登记凭据引用"}
                    >
                      <Badge variant="success">已配置</Badge>
                    </SettingsRow>
                  ))}
                </>
              )}
            </>
          ),
        },
        {
          title: "AI 的网络",
          count: 3,
          children: (
            <>
              <SettingsRow
                label="允许 AI 发送到的地址"
                hint="往这些地址发项目文件和密钥不拦。SSRF 守卫真实生效，但缺少用户维护的允许名单。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="AI 不许打开的网站"
                hint="名单上的网站，AI 在内置浏览器和你的 Chrome 里都不打开、不读。SSRF 守卫真实生效，但缺少用户维护的阻止名单。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="锁定模式：AI 的命令不许联网"
                hint="AI 跑的命令连不出外网，npm install 这类也会断。缺少系统级网络隔离运行态与切换端口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "我的设备",
          count: 3,
          children: (
            <>
              <SettingsRow
                label="这台电脑叫什么"
                hint="你的其他设备和 AI 用这个名字叫它。缺少设备发现、命名与配对码连接接口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="允许我的其他设备操作这台电脑"
                hint="默认不允许，只有坐在这台电脑前的人能打开。缺少远程设备连接接口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="帮别人"
                hint="输入对方念给你的码。他的电脑会出现在上面的列表里，一个钟头后自己消失。缺少设备发现与配对码连接接口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "运行日志",
          count: 1,
          children: (
            <SettingsRow
              label="发送运行日志"
              hint="你说哪里出了问题时，我们能直接看到当时发生了什么。本地日志尾可读，但远端遥测上传与 30 天留存链路尚未接入。"
            >
              <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: "桌面权限与沙箱",
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow label="辅助功能" hint="控制鼠标键盘与可访问性树的系统权限。">
                {statusBadge(permStatus?.accessibility, "已授权", "未授权")}
              </SettingsRow>
              <SettingsRow label="屏幕录制" hint="截屏与 OCR 所需的系统权限。">
                {statusBadge(permStatus?.screen_recording, "已授权", "未授权")}
              </SettingsRow>
              <SettingsRow label="自动化（Apple Events）" hint="驱动 System Events 所需权限。">
                {statusBadge(permStatus?.apple_events, "已授权", "未授权")}
              </SettingsRow>
            </>
          ),
        },
      ]}
      status={
        permStatus?.identity_pinned_to_build ? (
          <Badge variant="warning">签名绑定本次构建</Badge>
        ) : null
      }
    />
  );
}

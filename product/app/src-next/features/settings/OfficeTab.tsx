import { useEffect, useState } from "react";
import { ipc, isTauriRuntime } from "../../core/ipc";
import { Badge, Button } from "../../shared/ui";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsInlineNotice,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

interface OfficeAddinAppStatus {
  readonly app: string;
  readonly name: string;
  readonly found: boolean;
  readonly installed: boolean;
  readonly current: boolean;
}

interface OfficeAddinStatus {
  readonly supported: boolean;
  readonly platform: string;
  readonly apps: readonly OfficeAddinAppStatus[];
}

export function OfficeTab({ storage }: SettingsTabComponentProps) {
  const [status, setStatus] = useState<OfficeAddinStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canRead = isTauriRuntime();

  const refresh = async () => {
    if (!canRead) {
      setStatus(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setStatus(
        (await ipc.platformB1.officeAddinStatus()) as unknown as OfficeAddinStatus,
      );
    } catch (reason) {
      setStatus(null);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // 仅挂载时读取一次真实宿主状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SettingsGroupedPage
      pageId="office"
      title="Office"
      description="把 OpenLumind 装进这台电脑上的 Excel、Word、PowerPoint，在打开的文件旁边直接用。"
      storage={storage}
      status={
        <Button variant="secondary" size="sm" disabled={!canRead || loading} onClick={() => void refresh()}>
          {loading ? "读取中…" : canRead ? "刷新 Office 状态" : "仅桌面端可读取"}
        </Button>
      }
      sections={[
        {
          title: "文档能力",
          count: 2,
          collapsible: false,
          children: (
            <>
              <SettingsRow
                label="文档读取与预览"
                hint="docx / xlsx / pptx / pdf / 文本解析与 office_preview IPC 已接入。"
              >
                <Badge variant="success">已接入</Badge>
              </SettingsRow>
              <SettingsRow
                label="表格文件生成"
                hint="office_xlsx_write 与文档工具链已存在，可用于生成真实 Office 文件。"
              >
                <Badge variant="success">已接入</Badge>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "Office 加载项",
          count: 4,
          collapsible: false,
          children: (
            <>
              {!canRead ? (
                <SettingsInlineNotice title="网页预览无法读取 Office 加载项状态" icon="files">
                  桌面端会通过 office_addin_status 返回真实安装状态；本页不会展示假安装按钮。
                </SettingsInlineNotice>
              ) : null}
              {error ? (
                <SettingsInlineNotice title="读取 Office 加载项状态失败" tone="warning" icon="files">
                  {error}
                </SettingsInlineNotice>
              ) : null}
              {status && !status.supported ? (
                <SettingsInlineNotice title="本机版未内置 Office 加载项" icon="files">
                  当前平台（{status.platform}）的真实状态为 supported=false；原版 Excel / Word /
                  PowerPoint 任务窗格安装能力尚未随本地版交付。
                </SettingsInlineNotice>
              ) : null}
              {(status?.apps ?? [
                { app: "word", name: "Word", found: false, installed: false, current: false },
                { app: "excel", name: "Excel", found: false, installed: false, current: false },
                { app: "powerpoint", name: "PowerPoint", found: false, installed: false, current: false },
              ]).map((item) => (
                <SettingsRow
                  key={item.app}
                  label={item.name}
                  hint={
                    status
                      ? `应用检测：${item.found ? "已发现" : "未发现"} · 加载项：${item.installed ? "已安装" : "未安装"}`
                      : "等待桌面宿主返回真实状态"
                  }
                >
                  <SettingsReadOnlyValue>
                    {status ? (item.installed ? "已安装" : "未安装") : "未知"}
                  </SettingsReadOnlyValue>
                </SettingsRow>
              ))}
            </>
          ),
        },
        {
          title: "尚未接入的安装能力",
          count: 3,
          collapsible: false,
          children: (
            <SettingsGapList
              items={[
                { title: "安装到 Word / Excel / PowerPoint", detail: "缺少真实加载项包与安装 IPC。" },
                { title: "加载项连接状态与更新", detail: "缺少任务窗格会话状态读取与升级接口。" },
                { title: "Office 商店与诊断", detail: "原版的分发、签名和故障诊断入口尚未接入。" },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

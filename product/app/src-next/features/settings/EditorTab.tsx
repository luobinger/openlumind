import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

export function EditorTab({ storage }: SettingsTabComponentProps) {
  return (
    <SettingsGroupedPage
      pageId="editor"
      title="编辑器"
      description="代码编辑器的字体、显示和自动处理。当前展示运行时真实固定值；可写偏好端口尚未接入。"
      storage={storage}
      sections={[
        {
          title: "字体",
          count: 3,
          children: (
            <>
              <SettingsRow label="字体" hint="编辑器当前使用运行时等宽字体栈；可选字体尚未暴露设置端口。">
                <SettingsReadOnlyValue>默认 · 系统等宽栈</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="编辑器字号" hint="EditorPanel 当前创建 Monaco 时的真实字号。">
                <SettingsReadOnlyValue>13 px</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="行高" hint="未显式设置行高，使用 Monaco 自动行高。">
                <SettingsReadOnlyValue tone="accent">0 · 自动</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "显示",
          count: 7,
          children: (
            <>
              <SettingsRow label="自动换行" hint="Monaco 当前未开启自动换行。">
                <SettingsReadOnlyValue>关闭</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="Tab 宽度" hint="EditorPanel 当前固定创建参数。">
                <SettingsReadOnlyValue>2</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="显示空白字符" hint="未覆盖 Monaco 默认值。">
                <SettingsReadOnlyValue>不显示</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="光标动画" hint="使用 Monaco 默认闪烁。">
                <SettingsReadOnlyValue>闪烁</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="代码缩略图" hint="EditorPanel 明确传入 minimap.enabled=false。">
                <SettingsReadOnlyValue>关闭</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="粘性滚动" hint="当前使用 Monaco 默认值。">
                <SettingsReadOnlyValue>开启</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="括号配对着色" hint="当前使用 Monaco 默认值。">
                <SettingsReadOnlyValue>开启</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "自动处理",
          count: 4,
          defaultCollapsed: true,
          children: (
            <SettingsGapList
              items={[
                {
                  title: "自动保存",
                  detail: "当前为手动保存（⌘S）与冲突保护；缺少自动保存间隔与失焦保存端口。",
                  badge: "手动保存",
                },
                {
                  title: "自动改写标识符拼写",
                  detail: "缺少 edit_rewrite 策略开关与编辑器写回确认端口。",
                },
                {
                  title: "AI 自动翻译中文标识符",
                  detail: "缺少显式启用开关、预览与回滚端口。",
                },
                {
                  title: "编辑器灰字补全",
                  detail: "缺少 inline completion 服务与隐私档位联动。",
                },
              ]}
            />
          ),
        },
        {
          title: "终端",
          count: 3,
          defaultCollapsed: true,
          children: (
            <>
              <SettingsRow label="终端字号" hint="TerminalPanel 创建 xterm 时的真实值。">
                <SettingsReadOnlyValue>13 px</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="终端行高" hint="TerminalPanel 创建 xterm 时的真实值。">
                <SettingsReadOnlyValue>1.4</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow label="回滚行数" hint="TerminalPanel 当前固定 scrollback，尚未接入设置端口。">
                <SettingsReadOnlyValue>3,500 行</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

/**
 * 智能体设置页签：
 * - 分组与行顺序对齐原版「说话时 / 干活时 / 工作流 / 留下来的工作树」+ 提醒与连接；
 * - 核心审批与安全门禁真实运行，默认审批模式与高危命令拦截在「隐私与安全」页签持久化；
 * - 未接入项统一用只读徽标说明，不放置无效开关。
 */

import {
  SettingsGroupedPage,
  SettingsInlineNotice,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

export function AgentTab({ storage }: SettingsTabComponentProps) {
  return (
    <SettingsGroupedPage
      pageId="agent"
      title="智能体"
      description="AI 怎么跟你说话、干活前问不问你、让不让你看着、一次派几个智能体。"
      storage={storage}
      sections={[
        {
          title: "说话时",
          count: 1,
          children: (
            <SettingsRow
              label="说话风格"
              hint="AI 跟你说话的方式：照现在这样、更像真人，或者再带上梗和玩笑。标准 / 自然 / 活泼三档尚未持久化到设置端口，也不会在本页伪造切换结果。"
            >
              <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: "干活时",
          count: 7,
          children: (
            <>
              <SettingsInlineNotice
                title="当前真实审批策略"
                icon="shield"
                tone="warning"
              >
                工具执行默认经过五项安全门禁与审批队列；危险命令在非 full 模式下必须确认或被
                「高危命令拦截」直接阻断，工作区外写入按路径门禁直接拒绝或请求审批。
              </SettingsInlineNotice>
              <SettingsRow
                label="改动前审批"
                hint="写文件、删除、运行命令前先问你。自动 / 询问 / 严格三档默认审批模式与高危命令拦截在「隐私与安全」页签保存。"
              >
                <SettingsReadOnlyValue tone="success">
                  真实门禁 · 审批队列
                </SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="直接改时先判风险"
                hint="不需要审批时，跑命令、删除、推送、碰项目外面这类步骤，先让当前模型看一眼：有风险的拦下、把原因告诉智能体。next 尚未接入风险判定开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="实时跟随"
                hint="开启后，智能体干活时会自动打开相关文件、终端或面板，让你看到每一步。当前由用户手动切换文件、终端与右侧面板，自动跟随尚未接入。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="新任务"
                hint="你让 AI 做一件和这段对话无关的新活时怎么办（每次问我 / 总在当前会话做 / 总开新会话）。目前固定使用当前会话与手动新建对话。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="主动性"
                hint="AI 在你说的之外多做多少（中（默认） / 高）。缺少偏好持久化与运行时读取端口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="Git"
                hint="智能体提交、推送、开 PR 之前问不问你。Git 面板支持真实操作，但尚未暴露可持久化的提交/推送审批策略。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="提交署名"
                hint="AI 建的提交和 PR 里署上 OpenLumind（Co-authored-by）。缺少提交署名开关与写入链路。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "工作流",
          count: 3,
          defaultCollapsed: true,
          children: (
            <>
              <SettingsRow
                label="动态工作流"
                hint="让 AI 一次编排一批智能体去做。next 已装配 declarative workflow 与 test_flow 运行器，但缺少自动编排开关与每轮模型调用入口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="ultracode 关键词"
                hint="消息里写 ultracode，这一轮就编排一批智能体去做。缺少前端关键词消费和规模策略端口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="工作流规模"
                hint="AI 写工作流时一次大约派几个智能体（中（10 个以内））。缺少规模策略持久化端口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "留下来的工作树",
          count: 1,
          defaultCollapsed: true,
          children: (
            <SettingsRow
              label="留下来的工作树"
              hint="会话、子智能体在这个文件夹里开的工作树，还在磁盘上的都在这里。缺少工作树清理与「清理干净的」列表接口。"
            >
              <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
            </SettingsRow>
          ),
        },
        {
          title: "",
          collapsible: false,
          children: (
            <>
              <SettingsRow
                label="每天一张提醒卡"
                hint="开着时，对话区那句「接下来做什么？」下面列出最近停在半路的活、昨天以来跑过的定时任务。不推通知。尚未实现半途任务与定时任务汇总卡。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="它能用的连接"
                hint="接上的每个服务（邮箱、日历……）：服务声明只读的工具一直能用；会发送或修改东西的，由你定它能做到哪一步。MCP 的真实连接与审批配置已接入 MCP 页，但原版逐服务策略模型尚未落地。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

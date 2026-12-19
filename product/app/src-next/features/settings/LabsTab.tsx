/**
 * 实验功能页签：
 * - 对齐原版的 6 个实验开关（无分组 + 性能折叠组），未接入的开关只读说明；
 * - 保留 next 已真实生效的上下文压缩、安全门禁与 Workflow 运行态。
 */

import { Badge } from "../../shared/ui";
import {
  SettingsGroupedPage,
  SettingsReadOnlyValue,
  SettingsRow,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

export function LabsTab({ storage }: SettingsTabComponentProps) {
  return (
    <SettingsGroupedPage
      pageId="labs"
      title="实验功能"
      description="新加的几种做法，每一项都能单独关掉，关掉就回到原来的做法。"
      storage={storage}
      sections={[
        {
          title: "",
          collapsible: false,
          children: (
            <>
              <SettingsRow
                label="压缩后把最近的文件读回来"
                hint="长对话压缩后，把最近读过、改过的文件读回来。缺少独立记忆恢复开关与持久化偏好。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="改完马上报出新冒出来的错误"
                hint="AI 改完 JS / TS 文件马上拿到新冒出来的类型错误。缺少写入后差异诊断与即时回灌开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="给内置文档技能装好要用的东西"
                hint="第一次用 docx / pptx / xlsx / pdf 技能时自动装好要用的东西。缺少按需安装状态机与开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "性能",
          count: 3,
          defaultCollapsed: true,
          children: (
            <>
              <SettingsRow
                label="省 CPU"
                hint="跑任务时少占 CPU；关掉就全部照原来的做法。缺少后台轮询/渲染功耗策略开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="离开时释放界面内存"
                hint="用久了界面内存超预算、你又不在用时，换一个新的界面进程；关掉就照原来的做法。缺少界面进程回收策略与偏好端口。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
              <SettingsRow
                label="收起没在看的会话"
                hint="十分钟没看的会话先收起页面，切回来再画出来；关掉就照原来的做法。缺少会话页面休眠策略开关。"
              >
                <SettingsReadOnlyValue>未接入</SettingsReadOnlyValue>
              </SettingsRow>
            </>
          ),
        },
        {
          title: "当前运行态",
          count: 3,
          collapsible: false,
          children: (
            <>
              <SettingsRow
                label="上下文压缩"
                hint="chat/engine 的真实压缩与恢复预算已接入；没有实验开关。"
              >
                <Badge variant="success">已接入</Badge>
              </SettingsRow>
              <SettingsRow
                label="五项安全门禁"
                hint="命令、路径、出网、凭据与作用域门禁始终生效。"
              >
                <Badge variant="success">固定开启</Badge>
              </SettingsRow>
              <SettingsRow
                label="Workflow / test_flow"
                hint="声明式工作流面板与测试流程运行器已装配。"
              >
                <Badge variant="success">已接入</Badge>
              </SettingsRow>
            </>
          ),
        },
      ]}
    />
  );
}

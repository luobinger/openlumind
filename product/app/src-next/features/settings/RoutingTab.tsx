import { Button } from "../../shared/ui";
import {
  SettingsGapList,
  SettingsGroupedPage,
  SettingsInlineNotice,
} from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

export function RoutingTab({ onOpenTab, storage }: SettingsTabComponentProps) {
  return (
    <SettingsGroupedPage
      pageId="routing"
      title="智能路由"
      description="把几个模型组成一套策略，在模型菜单里像模型一样选用。"
      storage={storage}
      headerAction={
        <Button variant="secondary" size="sm" onClick={() => onOpenTab?.("models")}>
          前往模型管理
        </Button>
      }
      sections={[
        {
          title: "我的策略",
          count: 1,
          collapsible: false,
          children: (
            <SettingsInlineNotice title="当前尚无本机智能路由策略存储" tone="warning" icon="route">
              next 的模型菜单直接选择已注册模型；本页不会展示无法执行的策略卡片或假“使用”按钮。
              当前真实可用的模型接入与发现能力位于模型管理页。
            </SettingsInlineNotice>
          ),
        },
        {
          title: "尚未接入的策略能力",
          count: 5,
          collapsible: false,
          children: (
            <SettingsGapList
              items={[
                {
                  title: "规则式模型切换",
                  detail: "缺少主模型、复杂任务、简单问题、按难度分流、Plan / Agent / Ask、长上下文等条件规则与执行器。",
                },
                {
                  title: "故障切换链",
                  detail: "聊天主链已有真实重试与网关回退，但尚无可配置的多模型故障切换策略。",
                },
                {
                  title: "子智能体模型指定",
                  detail: "缺少路由策略与子智能体模型覆盖之间的持久化契约。",
                },
                {
                  title: "策略模板与我的策略",
                  detail: "缺少策略库、排序、复制、删除与离线模板存储。",
                },
                {
                  title: "模型菜单入口",
                  detail: "模型选择器尚未接入“智能路由”分组与运行中规则提示。",
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

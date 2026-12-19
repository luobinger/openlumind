import { SettingsHeader, SettingsInlineNotice } from "./SettingsSections";
import type { SettingsTabComponentProps } from "./types";

export function InjectedSettingsTab({ tab }: SettingsTabComponentProps) {
  return (
    <>
      <SettingsHeader title={tab.title} description={tab.keywords.join(" · ").slice(0, 180) || "宿主装配的设置能力。"} />
      <SettingsInlineNotice title="此页由宿主装配层提供">
        当前独立加载路径没有注入对应的真实 store / port。实际应用会由 app/ 装配层挂载已接入的面板；
        这里不会以空列表或假开关冒充可用能力。
      </SettingsInlineNotice>
    </>
  );
}

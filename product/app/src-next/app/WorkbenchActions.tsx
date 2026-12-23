import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/shared/i18n";
import { isImeComposing } from "@/shared/keyboard";
import {
  AssistantHeader as ChatAssistantHeader,
  type AssistantHeaderProps,
} from "@/features/chat";
import { getAllMenuItems, localizeMenuItemLabel, type MenuActionId } from "./menus";

export { QuickSettings } from "./QuickSettings";

export function AssistantHeader(props: AssistantHeaderProps) {
  return <ChatAssistantHeader {...props} />;
}

export function Commands({ run, close }: { run: (action: MenuActionId) => void; close: () => void }) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const previousFocusRef = useRef<HTMLElement | null>(
    typeof document !== "undefined" &&
      document.activeElement &&
      document.activeElement !== document.body &&
      "focus" in document.activeElement
      ? (document.activeElement as HTMLElement)
      : null,
  );
  useEffect(() => () => {
    const target = previousFocusRef.current;
    if (!target?.isConnected) return;
    // 菜单动作可能同时打开设置或聚焦输入框；只有关闭后焦点落回 body 时才归还，
    // 避免被动 cleanup 把新弹窗刚拿到的焦点抢回命令面板入口。
    const active = document.activeElement;
    if (active && active !== document.body) return;
    target.focus({ preventScroll: true });
  }, []);
  const needle = query.trim().toLowerCase();
  const items = getAllMenuItems()
    .filter((item) => item.id !== "view.commands")
    .map((item) => ({ item, label: localizeMenuItemLabel(item, locale) }))
    .filter(({ item, label }) =>
      !needle ||
      label.toLowerCase().includes(needle) ||
      item.label.toLowerCase().includes(needle));
  return <div className="wb-shade" onMouseDown={e => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    close();
  }}>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("commands.aria")}
      className="wb-popup wb-commands"
      onKeyDown={e => {
        if (e.key !== "Escape" || isImeComposing(e)) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <input autoFocus placeholder={t("commands.placeholder")} value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (!isImeComposing(e) && e.key === "Enter" && items[0]) run(items[0].item.id); }} />
      {items.map(({ item, label }) => <button type="button" key={item.id} onClick={() => run(item.id)}>{label}<span>{item.shortcut}</span></button>)}
      {!items.length && <p>{t("commands.noResults")}</p>}
    </div>
  </div>;
}

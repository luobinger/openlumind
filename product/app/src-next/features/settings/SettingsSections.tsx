/**
 * 设置页共用布局原语：标题、折叠分组、快捷跳转工具条、行控件与无伪造缺口说明。
 *
 * 这些组件只负责呈现与交互，不持有业务状态；所有设置值必须由调用页面的真实端口传入。
 */

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { StorageLike } from "../../core/storage";
import { SolarIcon, type SolarIconName } from "../../shared/icons/solarIcons";
import { cn } from "../../shared/ui";
import {
  type SettingsHit,
  makeSettingsGroupKey,
  writeSettingsGroupsState,
  readSettingsGroupsState,
  setSettingsGroupCollapsedState,
  shouldDefaultCollapseSettingsGroup,
} from "./settingsModel";

export const SettingsSearchTarget = createContext<SettingsHit | null>(null);

export interface SettingsSectionDefinition {
  readonly id?: string;
  readonly title: string;
  readonly children: ReactNode;
  readonly count?: number;
  readonly defaultCollapsed?: boolean;
  readonly collapsible?: boolean;
}

export interface SettingsGroupedPageProps {
  readonly pageId: string;
  readonly title: string;
  readonly description: string;
  readonly storage?: StorageLike | null;
  readonly sections: readonly SettingsSectionDefinition[];
  readonly headerAction?: ReactNode;
  readonly status?: ReactNode;
  readonly beforeSections?: ReactNode;
  readonly revealTitle?: string | null;
  readonly revealRequest?: number;
}

export interface SettingsRowProps {
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
  readonly className?: string;
  readonly controlClassName?: string;
  readonly "data-testid"?: string;
}

export interface SettingsSelectOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly disabled?: boolean;
}

export interface SettingsSelectProps {
  readonly value: string;
  readonly options: readonly SettingsSelectOption[];
  readonly onChange: (value: string) => void;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly "data-testid"?: string;
}

export interface SettingsGapItem {
  readonly title: string;
  readonly detail: string;
  readonly badge?: string;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

function sectionDomId(pageId: string, title: string, index: number): string {
  return `settings-${slugify(pageId)}-${slugify(title) || index}`;
}

export function SettingsHeader({
  title,
  description,
  action,
  status,
}: {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
  readonly status?: ReactNode;
}) {
  return (
    <header className="tool-head">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        {action || status ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {status}
            {action}
          </div>
        ) : null}
      </div>
    </header>
  );
}

export function SettingsRow({
  label,
  hint,
  children,
  className,
  controlClassName,
  ...rest
}: SettingsRowProps) {
  return (
    <div className={cn("settings-row", className)} data-testid={rest["data-testid"]}>
      <div className="settings-row__meta">
        <span className="settings-row__label">{label}</span>
        {hint ? <span className="settings-row__hint">{hint}</span> : null}
      </div>
      <div className={cn("settings-row__control", controlClassName)}>{children}</div>
    </div>
  );
}

export function SettingsReadOnlyValue({
  children,
  tone = "default",
}: {
  readonly children: ReactNode;
  readonly tone?: "default" | "accent" | "warning" | "success";
}) {
  return (
    <span className={cn("ol-settings-readonly", `ol-settings-readonly--${tone}`)}>
      {children}
    </span>
  );
}

export function SettingsSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "请选择",
  disabled = false,
  className,
  ...rest
}: SettingsSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  const commit = (option: SettingsSelectOption) => {
    if (option.disabled) {
      return;
    }
    onChange(option.value);
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const moveActive = (offset: number) => {
    if (options.length === 0) {
      return;
    }
    let next = activeIndex >= 0 ? activeIndex : Math.max(selectedIndex, 0);
    for (let step = 0; step < options.length; step += 1) {
      next = (next + offset + options.length) % options.length;
      if (!options[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(Math.max(selectedIndex, 0));
      } else {
        moveActive(1);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(selectedIndex >= 0 ? selectedIndex : options.length - 1);
      } else {
        moveActive(-1);
      }
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(Math.max(selectedIndex, 0));
      } else {
        const option = options[activeIndex] ?? selected;
        if (option) {
          commit(option);
        }
      }
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={cn("mselect ol-settings-select", open && "is-open", className)}>
      <button
        ref={triggerRef}
        type="button"
        className="mselect__btn ol-settings-select__trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        data-testid={rest["data-testid"]}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
          setActiveIndex(Math.max(selectedIndex, 0));
        }}
        onKeyDown={handleKeyDown}
      >
        <span className="ol-settings-select__value">{selected?.label ?? placeholder}</span>
        <SolarIcon
          name="chevron"
          size={13}
          className={cn("ol-settings-select__chev", open && "rotate-90")}
        />
      </button>
      {open ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className="ol-settings-select__menu"
        >
          {options.map((option, index) => {
            const active = option.value === value;
            const highlighted = index === activeIndex;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                disabled={option.disabled}
                tabIndex={-1}
                className={cn(
                  "ol-settings-select__option",
                  active && "is-selected",
                  highlighted && "is-highlighted",
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => commit(option)}
              >
                <span className="ol-settings-select__option-main">
                  <span>{option.label}</span>
                  {option.description ? (
                    <small>{option.description}</small>
                  ) : null}
                </span>
                {active ? <SolarIcon name="check-circle" size={14} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function SettingsGapList({
  items,
  intro,
}: {
  readonly items: readonly SettingsGapItem[];
  readonly intro?: string;
}) {
  return (
    <>
      {intro && <p className="settings-gap-list__intro">{intro}</p>}
      {items.map(item => (
        <SettingsRow key={item.title} label={item.title} hint={item.detail}>
          <SettingsReadOnlyValue>{item.badge ?? "未接入"}</SettingsReadOnlyValue>
        </SettingsRow>
      ))}
    </>
  );
}

export function SettingsInlineNotice({
  title,
  children,
  icon = "info",
  tone = "default",
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly icon?: SolarIconName;
  readonly tone?: "default" | "warning";
}) {
  return (
    <div className={cn("ol-settings-notice", `ol-settings-notice--${tone}`)}>
      <SolarIcon name={icon} size={16} className="ol-settings-notice__icon" />
      <div className="min-w-0">
        <strong>{title}</strong>
        <div>{children}</div>
      </div>
    </div>
  );
}

export function SettingsGroupedPage({
  pageId,
  title,
  description,
  storage,
  sections,
  headerAction,
  status,
  beforeSections,
  revealTitle,
  revealRequest,
}: SettingsGroupedPageProps) {
  const target = useContext(SettingsSearchTarget);
  const [savedState, setSavedState] = useState<Record<string, boolean>>(() =>
    readSettingsGroupsState(storage),
  );
  const [activeJump, setActiveJump] = useState<string | null>(null);

  const collapsibleSections = useMemo(
    () =>
      sections
        .map((section, index) => ({ section, index }))
        .filter(({ section }) => section.collapsible !== false),
    [sections],
  );

  const declaredDefault = (section: SettingsSectionDefinition, index: number): boolean =>
    section.defaultCollapsed ?? shouldDefaultCollapseSettingsGroup(section.title, index);

  const isCollapsed = (section: SettingsSectionDefinition, index: number): boolean => {
    if (section.collapsible === false) {
      return false;
    }
    const legacy = pageId === "general" ? "settings" : pageId === "security" ? "privacy" : pageId;
    const stored = savedState[makeSettingsGroupKey(pageId, section.title)] ??
      savedState[makeSettingsGroupKey(legacy, section.title)];
    return typeof stored === "boolean" ? stored : declaredDefault(section, index);
  };

  const persistCollapsed = (section: SettingsSectionDefinition, collapsed: boolean) => {
    const next = setSettingsGroupCollapsedState(
      makeSettingsGroupKey(pageId, section.title),
      collapsed,
      storage,
    );
    setSavedState(next);
  };

  const toggleSection = (section: SettingsSectionDefinition, index: number) => {
    if (section.collapsible === false) {
      return;
    }
    persistCollapsed(section, !isCollapsed(section, index));
  };

  const anyCollapsed = collapsibleSections.some(({ section, index }) =>
    isCollapsed(section, index),
  );

  const toggleAll = () => {
    const next = { ...savedState };
    for (const { section, index } of collapsibleSections) {
      next[makeSettingsGroupKey(pageId, section.title)] = !anyCollapsed && declaredDefault(section, index);
    }
    writeSettingsGroupsState(next, storage);
    setSavedState(next);
  };

  const jumpTo = (section: SettingsSectionDefinition, index: number, domId: string) => {
    if (isCollapsed(section, index)) {
      persistCollapsed(section, false);
    }
    setActiveJump(domId);
    requestAnimationFrame(() => {
      document.getElementById(domId)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  useEffect(() => {
    const reveal = target?.section ?? revealTitle;
    if (!reveal) {
      // 无分组标题的命中（例如「恢复默认」「主题」）直接按行标签滚动并高亮，对齐原版搜索点击行为。
      if (!target) {
        return;
      }
      const firstFrame = requestAnimationFrame(() => {
        const rows = Array.from(
          document.querySelectorAll<HTMLElement>(".feature-panel__body .settings-row"),
        );
        const row = rows.find(
          (item) =>
            item.querySelector(".settings-row__label")?.textContent?.trim() === target.label,
        );
        if (!row) {
          return;
        }
        row.scrollIntoView({ block: "nearest" });
        row.animate(
          [{ backgroundColor: "var(--ol-selected)" }, { backgroundColor: "transparent" }],
          1200,
        );
      });
      return () => cancelAnimationFrame(firstFrame);
    }
    const index = sections.findIndex((section) => section.title === reveal);
    if (index < 0) {
      return;
    }
    const section = sections[index]!;
    if (isCollapsed(section, index)) persistCollapsed(section, false);
    const domId = section.id ?? sectionDomId(pageId, section.title, index);
    const firstFrame = requestAnimationFrame(() => {
      const element = document.getElementById(domId);
      if (target && element) {
        const row = Array.from(element.querySelectorAll(".settings-row")).find(
          item => item.querySelector(".settings-row__label")?.textContent?.includes(target.label),
        );
        (row ?? element).scrollIntoView({ block: "nearest" });
        (row ?? element).animate([{ backgroundColor: "var(--ol-selected)" }, { backgroundColor: "transparent" }], 1200);
        return;
      }
      element?.scrollIntoView({ block: "start" });
      element?.querySelector<HTMLElement>("button, input, select, [tabindex]")?.focus({
        preventScroll: true,
      });
    });
    return () => cancelAnimationFrame(firstFrame);
    // revealRequest 用于同页重复跳转同一分组时再次触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, revealTitle, revealRequest]);

  return (
    <>
      <SettingsHeader
        title={title}
        description={description}
        action={headerAction}
        status={status}
      />
      {collapsibleSections.length >= 2 ? (
        <div className="ol-settings-toolbar">
          <div className="ol-settings-jumps" role="navigation" aria-label={`${title}设置快捷跳转`}>
            {collapsibleSections.map(({ section, index }) => {
              const domId = section.id ?? sectionDomId(pageId, section.title, index);
              const active = activeJump === domId;
              return (
                <button
                  key={`${section.title}-${index}`}
                  type="button"
                  className={cn("ol-settings-jump", active && "is-active")}
                  onClick={() => jumpTo(section, index, domId)}
                >
                  {section.title}
                </button>
              );
            })}
          </div>
          <button type="button" className="ol-settings-toggle-all" onClick={toggleAll}>
            {anyCollapsed ? "展开高级项" : "收起高级项"}
          </button>
        </div>
      ) : null}
      {beforeSections}
      {sections.map((section, index) => {
        const domId = section.id ?? sectionDomId(pageId, section.title, index);
        const collapsible = section.collapsible !== false;
        const collapsed = isCollapsed(section, index);
        return (
          <section
            key={`${section.title}-${index}`}
            id={domId}
            className="settings-group"
            data-ol-collapsible={collapsible ? "1" : undefined}
            data-ol-collapsed={collapsible ? (collapsed ? "1" : "0") : undefined}
          >
            {!section.title ? null : collapsible ? (
              <button
                type="button"
                className="settings-group__title"
                aria-expanded={!collapsed}
                data-ol-title={section.title}
                onClick={() => toggleSection(section, index)}
              >
                <span>{section.title}</span>
                {typeof section.count === "number" ? (
                  <span className="ol-group-meta">{section.count} 项</span>
                ) : null}
                <SolarIcon name="chevron" size={14} className="ol-group-chev" />
              </button>
            ) : (
              <div className="settings-group__title" data-ol-title={section.title}>
                <span>{section.title}</span>
                {typeof section.count === "number" ? (
                  <span className="ol-group-meta">{section.count} 项</span>
                ) : null}
              </div>
            )}
            {section.children}
          </section>
        );
      })}
    </>
  );
}

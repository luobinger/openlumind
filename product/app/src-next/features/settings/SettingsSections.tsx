/**
 * 设置页共用布局原语：标题、折叠分组、快捷跳转工具条、行控件与无伪造缺口说明。
 *
 * 这些组件只负责呈现与交互，不持有业务状态；所有设置值必须由调用页面的真实端口传入。
 */

import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { StorageLike } from "../../core/storage";
import { SolarIcon, type SolarIconName } from "../../shared/icons/solarIcons";
import { useI18n } from "../../shared/i18n";
import { isImeComposing } from "../../shared/keyboard";
import { SettingsSearchTargetContext } from "../../shared/settingsSearch";
import { cn } from "../../shared/ui";
import {
  type SettingsHit,
  makeSettingsGroupKey,
  planSettingsSearchReveal,
  writeSettingsGroupsState,
  readSettingsGroupsState,
  setSettingsGroupCollapsedState,
  shouldDefaultCollapseSettingsGroup,
} from "./settingsModel";
import {
  canonicalSettingsSectionTitle,
  settingsSectionCollapseCandidates,
} from "./settingsLocale";

// 自定义设置页也消费同一 context（定义在 shared 层以满足跨 feature 依赖边界）。
export const SettingsSearchTarget = SettingsSearchTargetContext;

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
  /** 行内“了解详情”展开后的完整说明；不传则不显示展开按钮。 */
  readonly detail?: string;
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
          <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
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
  detail,
  children,
  className,
  controlClassName,
  ...rest
}: SettingsRowProps) {
  const { t } = useI18n();
  const [detailOpen, setDetailOpen] = useState(false);
  const detailId = useId();
  return (
    <div
      className={cn("settings-row", detailOpen && "is-detail-open", className)}
      data-testid={rest["data-testid"]}
      data-settings-row-label={label}
    >
      <div className="settings-row__meta">
        <span className="settings-row__label">{label}</span>
        {hint ? (
          <span className="settings-row__hint" title={detail ? undefined : hint}>
            {hint}
            {detail ? (
              <button
                type="button"
                className="settings-row__more"
                aria-expanded={detailOpen}
                aria-controls={detailId}
                onClick={() => setDetailOpen((open) => !open)}
              >
                {detailOpen ? t("sections.learnLess") : t("sections.learnMore")}
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className={cn("settings-row__control", controlClassName)}>{children}</div>
      {detail ? (
        <div id={detailId} className="settings-row__detail" hidden={!detailOpen}>
          {detail}
        </div>
      ) : null}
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

export function StepControl({
  label,
  value,
  choices,
  unit,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly choices: readonly number[];
  readonly unit?: string;
  readonly onChange: (next: number) => void;
}) {
  const index = choices.indexOf(value);
  const { t } = useI18n();
  return (
    <div className="wb-step">
      <button
        type="button"
        aria-label={t("appearance.step.decrease", { label })}
        disabled={index <= 0}
        onClick={() => onChange(choices[index - 1]!)}
      >
        −
      </button>
      <output
        aria-label={t(
          unit ? "appearance.step.valueAria" : "appearance.step.valueAriaPlain",
          unit ? { label, unit } : { label },
        )}
      >
        {value}
      </output>
      <button
        type="button"
        aria-label={t("appearance.step.increase", { label })}
        disabled={index < 0 || index >= choices.length - 1}
        onClick={() => onChange(choices[index + 1]!)}
      >
        +
      </button>
    </div>
  );
}

export function SettingsSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder,
  disabled = false,
  className,
  ...rest
}: SettingsSelectProps) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder ?? t("sections.selectPlaceholder");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const menu = menuRef.current;
    if (!open || !root || !menu) return;
    const panel = root.closest(".feature-panel__body");
    const position = () => {
      const rect = root.getBoundingClientRect();
      const bounds = panel?.getBoundingClientRect();
      const scale = rect.height / root.offsetHeight || 1;
      const above = (rect.top - Math.max(0, bounds?.top ?? 0)) / scale - 10;
      const below = (Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight) - rect.bottom) / scale - 10;
      const up = below < Math.min(280, menu.scrollHeight + 2) && above > below;
      menu.style.top = up ? "auto" : "calc(100% + 4px)";
      menu.style.bottom = up ? "calc(100% + 4px)" : "auto";
      menu.style.maxHeight = Math.max(0, Math.min(280, up ? above : below)) + "px";
    };
    position();
    window.addEventListener("resize", position);
    panel?.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      panel?.removeEventListener("scroll", position);
    };
  }, [open]);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const item = menu?.children[activeIndex];
    if (!open || !menu || !(item instanceof HTMLElement)) return;
    if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight;
    }
  }, [activeIndex, open]);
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
    if (isImeComposing(event)) return;
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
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
        aria-activedescendant={open && activeIndex >= 0 ? listboxId + "-" + activeIndex : undefined}
        disabled={disabled}
        data-testid={rest["data-testid"]}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
          setActiveIndex(Math.max(selectedIndex, 0));
        }}
        onKeyDown={handleKeyDown}
      >
        <span className="ol-settings-select__value">{selected?.label ?? resolvedPlaceholder}</span>
        <SolarIcon
          name="chevron"
          size={13}
          className={cn("ol-settings-select__chev", open && "rotate-90")}
        />
      </button>
      {open ? (
        <div
          id={listboxId}
          ref={menuRef}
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
                id={listboxId + "-" + index}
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
  const { t } = useI18n();
  return (
    <>
      {intro && <p className="settings-gap-list__intro">{intro}</p>}
      {items.map(item => (
        <SettingsRow key={item.title} label={item.title} hint={item.detail}>
          <SettingsReadOnlyValue>{item.badge ?? t("sections.notConnected")}</SettingsReadOnlyValue>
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

function findSettingsRowByLabel(
  label: string,
  scope?: ParentNode | null,
): HTMLElement | null {
  const root = scope ?? (typeof document !== "undefined" ? document : null);
  if (!root) {
    return null;
  }
  for (const element of Array.from(
    root.querySelectorAll<HTMLElement>("[data-settings-row-label]"),
  )) {
    if (element.getAttribute("data-settings-row-label") === label) {
      return element;
    }
  }
  for (const row of Array.from(root.querySelectorAll<HTMLElement>(".settings-row"))) {
    if (row.querySelector(".settings-row__label")?.textContent?.trim() === label) {
      return row;
    }
  }
  return null;
}

function pulseSettingsTarget(element: HTMLElement): void {
  element.scrollIntoView({ block: "nearest" });
  element.animate?.(
    [{ backgroundColor: "var(--ol-selected)" }, { backgroundColor: "transparent" }],
    1200,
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
  const { t } = useI18n();
  const target = useContext(SettingsSearchTargetContext);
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
    section.defaultCollapsed ??
    shouldDefaultCollapseSettingsGroup(canonicalSettingsSectionTitle(pageId, section.title), index);

  const isCollapsed = (section: SettingsSectionDefinition, index: number): boolean => {
    if (section.collapsible === false) {
      return false;
    }
    const legacy = pageId === "general" ? "settings" : pageId === "security" ? "privacy" : pageId;
    const candidates = settingsSectionCollapseCandidates(pageId, section.title);
    let stored: boolean | undefined;
    for (const candidate of candidates) {
      const value =
        savedState[makeSettingsGroupKey(pageId, candidate)] ??
        savedState[makeSettingsGroupKey(legacy, candidate)];
      if (typeof value === "boolean") {
        stored = value;
        break;
      }
    }
    return typeof stored === "boolean" ? stored : declaredDefault(section, index);
  };

  const persistCollapsed = (section: SettingsSectionDefinition, collapsed: boolean) => {
    const next = setSettingsGroupCollapsedState(
      makeSettingsGroupKey(pageId, canonicalSettingsSectionTitle(pageId, section.title)),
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
      next[makeSettingsGroupKey(pageId, canonicalSettingsSectionTitle(pageId, section.title))] =
        !anyCollapsed && declaredDefault(section, index);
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

  // 折叠行仍在 DOM 中，但 display:none 时滚动无效。先让 React 在绘制前提交展开，
  // 再由下一帧定位，否则窄屏首次搜索可能只展开，要再点一次才滚到目标行。
  useLayoutEffect(() => {
    if (target) {
      const plan = planSettingsSearchReveal(sections, target);
      if (!plan) {
        return;
      }
      if (plan.sectionIndex < 0) {
        // 无分组标题的命中（例如「恢复默认」「深色」）按真实行标签定位；若该行在折叠分组里，先展开再滚动。
        const firstFrame = requestAnimationFrame(() => {
          const row = findSettingsRowByLabel(plan.rowLabel);
          if (!row) {
            return;
          }
          const collapsedGroup = row.closest<HTMLElement>(
            ".settings-group[data-ol-collapsed='1']",
          );
          if (collapsedGroup) {
            const groupTitle =
              collapsedGroup.querySelector("[data-ol-title]")?.getAttribute("data-ol-title") ?? "";
            const groupIndex = sections.findIndex((section) => section.title === groupTitle);
            if (groupIndex >= 0) {
              persistCollapsed(sections[groupIndex]!, false);
            }
            requestAnimationFrame(() => {
              const nextRow = findSettingsRowByLabel(plan.rowLabel);
              if (nextRow) pulseSettingsTarget(nextRow);
            });
            return;
          }
          pulseSettingsTarget(row);
        });
        return () => cancelAnimationFrame(firstFrame);
      }
      const section = sections[plan.sectionIndex]!;
      if (isCollapsed(section, plan.sectionIndex)) {
        persistCollapsed(section, false);
      }
      const domId = section.id ?? sectionDomId(pageId, section.title, plan.sectionIndex);
      const firstFrame = requestAnimationFrame(() => {
        const element = document.getElementById(domId);
        if (!element) {
          return;
        }
        const row = findSettingsRowByLabel(plan.rowLabel, element);
        pulseSettingsTarget(row ?? element);
      });
      return () => cancelAnimationFrame(firstFrame);
    }
    if (!revealTitle) {
      return;
    }
    const index = sections.findIndex((section) => section.title === revealTitle);
    if (index < 0) {
      return;
    }
    const section = sections[index]!;
    if (isCollapsed(section, index)) persistCollapsed(section, false);
    const domId = section.id ?? sectionDomId(pageId, section.title, index);
    const firstFrame = requestAnimationFrame(() => {
      const element = document.getElementById(domId);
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
          <div
            className="ol-settings-jumps"
            role="navigation"
            aria-label={t("sections.jumpAria", { title })}
          >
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
            {anyCollapsed
              ? t("sections.expandAdvanced")
              : t("sections.collapseAdvanced")}
          </button>
        </div>
      ) : null}
      {beforeSections}
      {sections.map((section, index) => {
        const domId = section.id ?? sectionDomId(pageId, section.title, index);
        const collapsible = section.collapsible !== false;
        const collapsed = isCollapsed(section, index);
        const itemCount =
          typeof section.count === "number"
            ? t("sections.itemsCount", { count: section.count })
            : null;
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
                {itemCount ? <span className="ol-group-meta">{itemCount}</span> : null}
                <SolarIcon name="chevron" size={14} className="ol-group-chev" />
              </button>
            ) : (
              <div className="settings-group__title" data-ol-title={section.title}>
                <span>{section.title}</span>
                {itemCount ? <span className="ol-group-meta">{itemCount}</span> : null}
              </div>
            )}
            {section.children}
          </section>
        );
      })}
    </>
  );
}

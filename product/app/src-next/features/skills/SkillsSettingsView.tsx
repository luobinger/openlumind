/**
 * Skills 技能中心视图：
 * - 扫描并展示真实用户/项目 Skills 列表；
 * - 支持查看与编辑 SKILL.md、新建 Skill、删除 Skill（两步确认）；
 * - 无任何 Skill 时显示清爽空态引导；全 --ol-* 语义变量，零硬编码十六进制色值。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import { Badge, Button, cn } from "../../shared/ui";
import { buildDefaultSkillTemplate, type SkillsStore } from "./skillsStore";

export interface SkillsSettingsViewProps {
  readonly store: SkillsStore;
  readonly className?: string;
  /** 设置搜索守卫在 SSR 下覆盖「新建 Skill」隐藏表单的初始态；运行时默认关闭。 */
  readonly defaultCreating?: boolean;
}

export function SkillsSettingsView({ store, className, defaultCreating = false }: SkillsSettingsViewProps) {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );

  const [draftText, setDraftText] = useState<string>("");
  const [creating, setCreating] = useState<boolean>(defaultCreating);
  const pageRootRef = useRef<HTMLDivElement | null>(null);
  const [newName, setNewName] = useState<string>("");
  const [newDescription, setNewDescription] = useState<string>("");
  const [newContent, setNewContent] = useState<string>("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useSettingsAnchorReveal({
    pageId: "skills",
    rootRef: pageRootRef,
    prepare: (target) => {
      if (target.tab === "form") {
        setCreating(true);
      }
    },
  });

  useEffect(() => {
    if (snapshot.lastScannedAt === null && !snapshot.scanning) {
      void store.scanSkills();
    }
  }, [store, snapshot.lastScannedAt, snapshot.scanning]);

  useEffect(() => {
    setDraftText(snapshot.content);
  }, [snapshot.selectedId, snapshot.content]);

  const selected = snapshot.skills.find((s) => s.id === snapshot.selectedId) ?? null;
  const isDirty = selected !== null && !selected.readonly && draftText !== snapshot.content;

  const handleCreate = async () => {
    const ok = await store.createSkill({
      name: newName,
      description: newDescription,
      content: newContent.trim() || buildDefaultSkillTemplate(newName, newDescription),
    });
    if (ok) {
      setCreating(false);
      setNewName("");
      setNewDescription("");
      setNewContent("");
    }
  };

  return (
    <div
      ref={pageRootRef}
      className={cn("mx-auto flex w-full max-w-[880px] flex-col gap-4", className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ol-line)] pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
              技能
            </h2>
            <Badge variant="default">{snapshot.skills.length} 项</Badge>
          </div>
          <p className="mt-1 truncate text-[12.5px] text-[var(--ol-muted)]">
            {snapshot.skillsDir
              ? `用户技能库：${snapshot.skillsDir}`
              : "扫描用户 ~/.openlumind/skills 与当前项目 .openlumind/skills、.agents/skills 目录。"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            data-ol-settings-anchor="skills:rescan"
            disabled={snapshot.scanning}
            onClick={() => void store.scanSkills()}
          >
            <SolarIcon name="refresh" size={14} />
            重新扫描
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-ol-settings-anchor="skills:new"
            onClick={() => {
              store.clearMessages();
              setCreating((prev) => !prev);
            }}
          >
            新建 Skill
          </Button>
        </div>
      </header>

      {snapshot.error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-[12px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--ol-danger)]"
        >
          <span className="min-w-0 break-words">{snapshot.error}</span>
          <button
            type="button"
            onClick={() => store.clearMessages()}
            aria-label="关闭错误提示"
            className="shrink-0 cursor-pointer px-1 text-sm opacity-80 hover:opacity-100"
          >
            ×
          </button>
        </div>
      ) : null}

      {snapshot.notice ? (
        <div
          role="status"
          className="rounded-[10px] border border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] px-3.5 py-2 text-[12.5px] text-[var(--ol-success)]"
        >
          {snapshot.notice}
        </div>
      ) : null}

      {creating ? (
        <section
          aria-label="新建 Skill"
          className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">新建 Skill</h3>
            <Button
              variant="ghost"
              size="sm"
              data-ol-settings-anchor="skills:form:cancel"
              onClick={() => setCreating(false)}
            >
              取消
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
              <span>目录名（唯一标识，如 code-review）</span>
              <input
                type="text"
                aria-label="目录名"
                data-ol-settings-anchor="skills:form:name"
                value={newName}
                placeholder="my-skill"
                onChange={(e) => setNewName(e.currentTarget.value)}
                className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
              <span>简短描述</span>
              <input
                type="text"
                aria-label="简短描述"
                data-ol-settings-anchor="skills:form:description"
                value={newDescription}
                placeholder="什么时候启用该 Skill..."
                onChange={(e) => setNewDescription(e.currentTarget.value)}
                className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)] sm:col-span-2">
              <span>初始 SKILL.md 内容（留空将自动生成模板）</span>
              <textarea
                rows={6}
                aria-label="初始 SKILL.md 内容"
                data-ol-settings-anchor="skills:form:content"
                value={newContent}
                placeholder="# SKILL 指南..."
                onChange={(e) => setNewContent(e.currentTarget.value)}
                className="rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5 font-mono text-[12px] text-[var(--ol-ink)] focus:outline-none"
              />
            </label>
          </div>

          <div className="mt-3 flex justify-end gap-2">
            <Button
              variant="primary"
              size="sm"
              data-ol-settings-anchor="skills:form:create"
              disabled={snapshot.saving}
              onClick={() => void handleCreate()}
            >
              {snapshot.saving ? "创建中..." : "创建并保存"}
            </Button>
          </div>
        </section>
      ) : null}

      {snapshot.scanning && snapshot.skills.length === 0 ? (
        <div className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-5 py-10 text-center text-sm text-[var(--ol-muted)]">
          正在扫描本机与项目 Skills...
        </div>
      ) : snapshot.skills.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-3 rounded-[12px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-card)] px-6 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--ol-muted)]">
            <SolarIcon name="skills" size={22} />
          </div>
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              当前未发现任何 Skill
            </h3>
            <p className="mt-1 max-w-[420px] text-[12.5px] text-[var(--ol-muted)]">
              在 ~/.openlumind/skills 或项目 .openlumind/skills 下创建包含 SKILL.md 的目录，或点击下方按钮立即新建。
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            新建第一个 Skill
          </Button>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div
            role="listbox"
            aria-label="已扫描的 Skills 列表"
            className="flex flex-col gap-1.5 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2.5"
          >
            {snapshot.skills.map((skill) => {
              const active = skill.id === snapshot.selectedId;
              return (
                <button
                  key={skill.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setConfirmDelete(null);
                    void store.selectSkill(skill.id);
                  }}
                  className={cn(
                    "flex cursor-pointer flex-col items-start gap-1 rounded-[9px] px-3 py-2 text-left transition-colors",
                    active
                      ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                      : "text-[var(--ol-text)] hover:bg-[var(--ol-hover)]",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold text-[var(--ol-ink)]">
                      {skill.displayName}
                    </span>
                    <Badge variant={skill.scope === "user" ? "accent" : "default"}>
                      {skill.scope === "user" ? "用户" : "项目"}
                    </Badge>
                  </div>
                  <p className="line-clamp-2 text-[11.5px] leading-snug text-[var(--ol-muted)]">
                    {skill.description || skill.name}
                  </p>
                </button>
              );
            })}
          </div>

          <section className="flex min-h-[320px] flex-col gap-3 rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4">
            {!selected ? (
              <div className="flex flex-1 items-center justify-center text-sm text-[var(--ol-muted)]">
                请从左侧选择一个 Skill 查看或编辑 SKILL.md
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ol-line)] pb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-[15px] font-semibold text-[var(--ol-ink)]">
                        {selected.displayName}
                      </h3>
                      <Badge variant={selected.scope === "user" ? "accent" : "default"}>
                        {selected.scope === "user" ? "可编辑" : "项目只读"}
                      </Badge>
                      {isDirty ? <Badge variant="warning">未保存</Badge> : null}
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11.5px] text-[var(--ol-muted)]">
                      {selected.filePath}
                    </p>
                  </div>

                  {!selected.readonly ? (
                    <div className="flex items-center gap-1.5">
                      {confirmDelete === selected.name ? (
                        <>
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={snapshot.saving}
                            onClick={() => {
                              void store.deleteSkill(selected.name);
                              setConfirmDelete(null);
                            }}
                          >
                            确认删除
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmDelete(null)}
                          >
                            取消
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDelete(selected.name)}
                        >
                          删除
                        </Button>
                      )}
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={snapshot.saving || !isDirty}
                        onClick={() => void store.saveSkill(selected.name, draftText)}
                      >
                        {snapshot.saving ? "保存中..." : "保存"}
                      </Button>
                    </div>
                  ) : null}
                </div>

                {snapshot.contentLoading ? (
                  <div className="flex flex-1 items-center justify-center text-sm text-[var(--ol-muted)]">
                    正在读取 SKILL.md...
                  </div>
                ) : (
                  <textarea
                    aria-label={`${selected.name} SKILL.md 编辑器`}
                    value={draftText}
                    readOnly={selected.readonly}
                    onChange={(e) => setDraftText(e.currentTarget.value)}
                    className="min-h-[260px] flex-1 resize-y rounded-[9px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-3 font-mono text-[12.5px] leading-relaxed text-[var(--ol-ink)] focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--ol-cool)]"
                  />
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

import { Badge, cn } from "../../shared/ui";

export interface ReadingShowcaseProps {
  className?: string;
}

/**
 * V3 阅读排版与 8 类信息卡片展示画布：
 * 挂接 `reading.css` 与 `cards.css` 语义类名，供网页预览直观验证
 * 「亮/暗 × 4 套 V3 配色 × 字体/字号/行宽/行距/段距/代码主题」视觉效果。
 */
export function ReadingShowcase({ className }: ReadingShowcaseProps) {
  return (
    <div
      data-ol-reading-showcase="true"
      className={cn(
        "ol-reading-preview mx-auto flex w-full max-w-[var(--ol-width)] flex-col gap-5 py-6",
        className,
      )}
    >
      {/* 用户消息气泡示例 */}
      <div className="msg user flex justify-end">
        <div className="msg__body max-w-[85%]">
          请结合当前工作区状态，梳理一下 V3 阅读排版与 8 类信息卡片的视觉层次与验证要点。
        </div>
      </div>

      {/* 助手正文阅读与信息卡片展示 */}
      <article className="msg assistant">
        <div className="msg__body">
          <h1>OpenLumind V3 阅读排版与信息卡片系统</h1>
          <p data-ol-lead="">
            <strong>设计目标：</strong>在保持静奢阅读沉浸感的同时，通过{" "}
            <code>--ol-title</code>、<code>--ol-section</code>、
            <code>--ol-meta</code> 与 <code>--ol-emphasis</code> 四色语义层级，
            让长篇技术解析、规格参数与多步方案一目了然。
          </p>

          <h2>一、标题层次、列表与代码片段</h2>
          <p>
            正文宽度受 <code>--ol-width</code> 约束，字号、行距与段距分别由{" "}
            <code>--ol-size</code>、<code>--ol-leading</code> 与{" "}
            <code>--ol-gap</code> 实时驱动，切换设置面板即可即时预览。
          </p>

          <h3>关键排版不变量</h3>
          <ul>
            <li data-ol-lead="">
              <strong>主操作色固定：</strong>青绿 <code>--accent</code>{" "}
              专用于核心动作与选中焦点，暖橘 <code>--accent-2</code> 仅作辅助提示。
            </li>
            <li data-ol-lead="">
              <strong>字重克制：</strong>正文保持舒适对比度，代码块与行内代码采用等宽字体栈{" "}
              <code>--ol-mono</code>。
            </li>
          </ul>

          <pre className="my-3 overflow-x-auto rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3 font-[var(--ol-mono)] text-[13px] leading-relaxed text-[var(--ol-ink)]">
            <code>{`export function syncReadingVars(prefs: ReadingPreferences) {
  root.style.setProperty("--ol-size", \`\${prefs.fontSize}px\`);
  root.style.setProperty("--ol-leading", String(prefs.lineHeight));
}`}</code>
          </pre>

          <h2>二、8 类语义信息卡片展示</h2>

          {/* 1. Callout */}
          <blockquote
            role="note"
            data-ol-callout="true"
            data-kind="tip"
            className="ol-callout"
          >
            <strong>1. Callout 提示卡：</strong>
            支持 note / tip / warning / caution 四类语义边框色，自动适配亮暗双主题与透明材质。
          </blockquote>

          {/* 2. Summary */}
          <section data-ol-card="summary" className="ol-card ol-card--summary">
            <div className="mb-1 flex items-center justify-between gap-2">
              <strong className="text-[13.5px] font-semibold text-[var(--ol-title)]">
                2. Summary 摘要卡
              </strong>
              <Badge variant="accent">Phase 1</Badge>
            </div>
            <p className="m-0 text-[13px] text-[var(--ol-text)]">
              以低饱和语义洗底承载阶段性结论，帮助用户在不展开全文的情况下快速把握核心脉络。
            </p>
          </section>

          {/* 3. KPI */}
          <section data-ol-card="kpi" className="ol-card ol-card--kpi">
            <div className="mb-2 text-[13px] font-semibold text-[var(--ol-title)]">
              3. KPI 指标卡
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5">
                <div className="text-[11px] text-[var(--ol-muted)]">IPC 契约覆盖</div>
                <div className="mt-0.5 text-[18px] font-bold tabular-nums text-[var(--ol-ink)]">
                  556 / 556
                </div>
              </div>
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5">
                <div className="text-[11px] text-[var(--ol-muted)]">工作区模式</div>
                <div className="mt-0.5 text-[18px] font-bold tabular-nums text-[var(--ol-cool)]">
                  3 Modes
                </div>
              </div>
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5">
                <div className="text-[11px] text-[var(--ol-muted)]">架构违规</div>
                <div className="mt-0.5 text-[18px] font-bold tabular-nums text-[var(--ol-ink)]">
                  0
                </div>
              </div>
            </div>
          </section>

          {/* 4. Cards */}
          <section data-ol-card="cards" className="ol-card ol-card--cards">
            <div className="mb-2 text-[13px] font-semibold text-[var(--ol-section)]">
              4. Cards 宫格卡
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5 text-[12.5px]">
                <div className="font-semibold text-[var(--ol-ink)]">微内核注册表</div>
                <div className="mt-0.5 text-[var(--ol-muted)]">modes / panels / settingsTabs</div>
              </div>
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5 text-[12.5px]">
                <div className="font-semibold text-[var(--ol-ink)]">故障隔离舱</div>
                <div className="mt-0.5 text-[var(--ol-muted)]">ErrorBoundary 按域独立恢复</div>
              </div>
            </div>
          </section>

          {/* 5. Spec */}
          <section data-ol-card="spec" className="ol-card ol-card--spec">
            <div className="mb-2 text-[13px] font-semibold text-[var(--ol-meta)]">
              5. Spec 规格参数卡
            </div>
            <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px]">
              <div className="flex justify-between border-b border-[var(--ol-line)] py-1">
                <dt className="text-[var(--ol-muted)]">红绿灯安全区</dt>
                <dd className="m-0 font-mono text-[var(--ol-ink)]">calc(84px / --ui-zoom)</dd>
              </div>
              <div className="flex justify-between border-b border-[var(--ol-line)] py-1">
                <dt className="text-[var(--ol-muted)]">时间折叠存储键</dt>
                <dd className="m-0 font-mono text-[var(--ol-ink)]">openlumind.sidebar.timeCollapsed.v1</dd>
              </div>
            </dl>
          </section>

          {/* 6. Compare */}
          <section data-ol-card="compare" className="ol-card ol-card--compare">
            <div className="mb-2 text-[13px] font-semibold text-[var(--ol-title)]">
              6. Compare 方案对比卡
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-[12.5px]">
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5">
                <div className="font-semibold text-[var(--ol-cool)]">纯源码微内核（新）</div>
                <div className="mt-1 text-[var(--ol-text)]">TS 强类型契约 + AST 边界门禁</div>
              </div>
              <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5">
                <div className="font-semibold text-[var(--ol-muted)]">旧版补丁链（基线）</div>
                <div className="mt-1 text-[var(--ol-muted)]">DOM 旁路注入与字符串锚点补丁</div>
              </div>
            </div>
          </section>

          {/* 7. Steps */}
          <section data-ol-card="steps" className="ol-card ol-card--steps">
            <div className="mb-2 text-[13px] font-semibold text-[var(--ol-section)]">
              7. Steps 步骤卡
            </div>
            <ol className="m-0 flex flex-col gap-1.5 pl-5 text-[12.5px]">
              <li>注册工作区模式至 ContributionRegistry</li>
              <li>绑定 macOS 主窗口 close-to-background 生命周期</li>
              <li>通过 ReadingShowcase 实景核验 V3 四色排版</li>
            </ol>
          </section>

          {/* 8. Check */}
          <section data-ol-card="check" className="ol-card ol-card--check">
            <div className="mb-1.5 flex items-center justify-between">
              <strong className="text-[13px] font-semibold text-[var(--ol-title)]">
                8. Check 检查清单卡
              </strong>
              <Badge variant="success">Ready</Badge>
            </div>
            <ul className="m-0 list-none space-y-1 p-0 text-[12.5px]">
              <li className="flex items-center gap-2">
                <span className="text-[var(--ol-success)]">✓</span>
                <span>无跨 feature 直接导入，无硬编码十六进制色值</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="text-[var(--ol-success)]">✓</span>
                <span>所有工作区区块均由独立 ErrorBoundary 隔离</span>
              </li>
            </ul>
          </section>
        </div>
      </article>
    </div>
  );
}

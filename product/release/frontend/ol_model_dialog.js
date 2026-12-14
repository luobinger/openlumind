// This template owns the visible controls; keep the cm-* hooks while the existing controller binds them.
export const modelDialogMarkup = `<div class="cm-card is-form" role="dialog" aria-modal="true" aria-labelledby="cmDlgTitle" tabindex="-1">
    <div class="cm-head">
      <button class="cm-back" type="button" aria-label="返回" hidden><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>
      <h2 class="cm-title" id="cmDlgTitle">自定义模型</h2>
      <!-- 10-28 照 OpenRouter 改版：「我的中转」「网关配置」从表单标题那一行挪到弹窗顶栏右边、关闭按钮左边；只在表单页露（showView 管）。 -->
      <div class="cm-form-tools">
        <button class="cm-official-btn" type="button">官方订阅</button>
        <button class="cm-mine-btn" type="button">我的中转<span class="cm-mine-btn__n" translate="no" hidden></span></button>
        <button class="cm-gw-btn" type="button">网关配置</button>
      </div>
      <button class="cm-close" type="button" aria-label="关闭自定义模型"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
    </div>
    <!-- 网关配置的七个页签放在滚动区外面，和标题一起钉住（gateway-console.js 画进来）。 -->
    <div class="gw-bar" hidden></div>
    <div class="cm-body">
      <div class="cm-form" role="group" aria-labelledby="cmFormTitle">
        <!-- 10-29 第五版（所有者看了几轮预览「照这版写」）：穿中转市场详情页那一身（relay-market.css 的令牌和零件）。
             左栏从顶栏到底栏一整条、自己不跟右边滚（所有者「右边弄完东西，可能看不到左侧栏内容」）：上面是这一家（真站标 + 名字 + 地址），
             下面四页导航，每项第二行写这一页现在的状态（syncNav 写）。右边一次只露一页（「都在一个界面太丑了吧」）；底栏横跨两栏。 -->
        <aside class="cm-side">
          <div class="cm-id">
            <span class="rmk-logo cm-id__av" aria-hidden="true"></span>
            <div class="cm-id__t">
              <h3 class="cm-form-title" id="cmFormTitle">新增自定义模型</h3>
              <span class="cm-id__host"></span>
            </div>
          </div>
          <span class="rmk-badge cm-id__badge" hidden>还没添加</span>
          <nav class="cm-nav" aria-label="自定义模型的四页">
            <button class="cm-nav__i is-on" type="button" data-pane="api" aria-current="page"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg><span class="cm-nav__t"><span class="cm-nav__name">接口</span><span class="cm-nav__d"></span></span></button>
            <button class="cm-nav__i" type="button" data-pane="via"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg><span class="cm-nav__t"><span class="cm-nav__name">发送方式</span><span class="cm-nav__d"></span></span></button>
            <button class="cm-nav__i" type="button" data-pane="models"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg><span class="cm-nav__t"><span class="cm-nav__name">模型</span><span class="cm-nav__d"></span></span></button>
            <button class="cm-nav__i" type="button" data-pane="extra"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/></svg><span class="cm-nav__t"><span class="cm-nav__name">价格与上下文</span><span class="cm-nav__d"></span></span></button>
          </nav>
        </aside>
        <div class="cm-main">
          <div class="cm-pages">
        <section class="cm-sec" data-pane="api" aria-labelledby="cmSecApi">
          <h4 class="cm-sec__t" id="cmSecApi">接口</h4>
          <p class="cm-sec__d">这家的地址和密钥。分组名称就是模型菜单里这一组的名字。</p>
          <!-- 从「官方订阅」页点「接入」进来时：这一家是哪个官方订阅、怎么拿 key（paintOfficialNote 画，其余时候藏着）。 -->
          <div class="cm-official-note" hidden></div>
          <!-- 桌面端检测到尚未保存的本机模型服务（Ollama / LM Studio 等）时，提供一键导入横幅；没开服务时整块隐藏零占位。 -->
          <div class="cm-local-detect" hidden></div>
          <button class="cm-local-scan" type="button">发现本机模型</button>
          <p class="cm-local-result" role="status"></p>
          <div class="cm-box">
        <div class="cm-field">
          <label for="cmInGroup">模型分组名称</label>
          <span class="cm-input-wrap"><input class="cm-in-group" id="cmInGroup" type="text" placeholder="例如：我的中转站" maxlength="40" autocomplete="off" spellcheck="false"></span>
        </div>
        <div class="cm-field">
          <span class="cm-field__label" id="cmProtoLabel">接口协议</span>
          <!-- 四张选项卡片：还是那组 radio（方向键照常能换），卡上是真厂商标（brand-sprite.js）+ 名字 + 一句什么时候选它。 -->
          <div class="cm-choices" role="radiogroup" aria-labelledby="cmProtoLabel">
            <label class="cm-choice"><input class="cm-in-proto" type="radio" name="cmProto" value="openai" checked><span class="cm-choice__card"><span class="cm-choice__mk"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><use href="#i-brand-openai"/></svg></span><span class="cm-choice__t">OpenAI 兼容</span><span class="cm-choice__d">多数中转站用这个</span><span class="cm-choice__ck" aria-hidden="true"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span></span></label>
            <label class="cm-choice"><input class="cm-in-proto" type="radio" name="cmProto" value="anthropic"><span class="cm-choice__card"><span class="cm-choice__mk"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><use href="#i-brand-anthropic"/></svg></span><span class="cm-choice__t">Anthropic 协议</span><span class="cm-choice__d">Claude 官方接口</span><span class="cm-choice__ck" aria-hidden="true"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span></span></label>
            <label class="cm-choice"><input class="cm-in-proto" type="radio" name="cmProto" value="xai_responses"><span class="cm-choice__card"><span class="cm-choice__mk"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><use href="#i-brand-xai"/></svg></span><span class="cm-choice__t">xAI Responses</span><span class="cm-choice__d">Responses 接口</span><span class="cm-choice__ck" aria-hidden="true"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span></span></label>
          </div>
          <!-- 缺口收进折叠行：用户两次说这些提示字占地方要删，而这些限制**本身成立**，
               直接删掉就是「悄悄不支持」。折叠是这两件事的交点。 -->
          <details class="cm-gapsbox" hidden>
            <summary class="cm-gapsbox__sum"></summary>
            <ul class="cm-gaps" id="cmGapsProto"></ul>
          </details>
          <p class="cm-field__err cm-proto-mismatch" id="cmProtoMismatch" hidden></p>
        </div>
        <div class="cm-field">
          <label for="cmInBase">对接地址</label>
          <span class="cm-input-wrap"><input class="cm-in-base" id="cmInBase" type="text" inputmode="url" placeholder="https://api.example.com/v1" maxlength="300" autocomplete="off" spellcheck="false" autocapitalize="off" autocorrect="off" aria-describedby="cmErrBase" data-err="cmErrBase"></span>
          <div class="cm-local-presets" hidden></div>
          <p class="cm-field__err" id="cmErrBase"></p>
        </div>
        <div class="cm-field cm-field--key">
          <label for="cmInKey">对接密钥</label>
          <span class="cm-input-wrap"><input class="cm-in-key" id="cmInKey" type="password" placeholder="sk-…" maxlength="500" autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true" aria-describedby="cmHintKey"><button class="cm-reveal" type="button" aria-label="显示密钥" aria-pressed="false" aria-controls="cmInKey"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg></button></span>
          <p class="cm-field__hint" id="cmHintKey">部分本地服务可留空。</p>
          <p class="cm-field__err" id="cmErrKey"></p>
        </div>
          </div>
        </section>
        <section class="cm-sec" data-pane="via" aria-labelledby="cmSecVia" hidden>
          <fieldset class="cm-provider"><legend>OpenRouter 供应商偏好</legend>
            <label><input class="cm-provider-fallback" type="checkbox" checked>允许供应商回退</label>
            <label><input class="cm-provider-deny" type="checkbox" checked>禁止数据收集</label>
            <label>优先供应商（逗号分隔）<input class="cm-provider-order" type="text"></label>
            <label><input class="cm-advisor" type="checkbox">用作独立规划顾问（可能产生额外用量）</label>
            <label>sub2api 分组倍率<input class="cm-group-ratio" type="number" min="0.01" max="100" step="0.01" placeholder="自动"></label>
          </fieldset>
          <h4 class="cm-sec__t" id="cmSecVia">发送方式</h4>
          <p class="cm-sec__d">拉取、测试和聊天从哪里发出去。</p>
          <div class="cm-box">
        <!-- 连接方式（10-18 用户「自定义模型那里没有代理设置」）：经服务器转发＝网关代发（默认，远程 https）；从这台电脑连接＝
             网关只装配、这台电脑发，下面那格代理只在这时露。本机 / 内网 / http 地址只能从这台电脑连，另一个选项划掉。
             两行各写了从哪发（10-29 第五版从两张并排的卡改成一张卡里的两行单选，代理那格接在「从这台电脑连接」下面）；栏名「连接方式」和节标题「发送方式」说的是一件事，只给读屏留着（radiogroup 的名字指着它）。
             下面那行提示只在「只能从这台电脑连」时露（syncVia）。 -->
        <div class="cm-field cm-field--via">
          <span class="cm-field__label" id="cmViaLabel">连接方式</span>
          <div class="cm-choices cm-choices--rows" role="radiogroup" aria-labelledby="cmViaLabel" aria-describedby="cmHintVia">
            <label class="cm-choice"><input class="cm-in-via" type="radio" name="cmVia" value="gateway" checked><span class="cm-choice__card"><span class="cm-choice__mk"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><path d="M6 6h.01"/><path d="M6 18h.01"/></svg></span><span class="cm-choice__t">经服务器转发</span><span class="cm-choice__d">我们的服务器替你连，拉取、测试和聊天都从服务器发出</span><span class="cm-choice__ck" aria-hidden="true"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span></span></label>
            <label class="cm-choice"><input class="cm-in-via" type="radio" name="cmVia" value="local"><span class="cm-choice__card"><span class="cm-choice__mk"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/></svg></span><span class="cm-choice__t">从这台电脑连接</span><span class="cm-choice__d">这台电脑直接连，可以走代理</span><span class="cm-choice__ck" aria-hidden="true"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span></span></label>
          </div>
          <p class="cm-field__hint" id="cmHintVia" hidden></p>
        </div>
        <div class="cm-field cm-field--proxy" hidden>
          <label for="cmInProxy">代理（选填）</label>
          <span class="cm-input-wrap"><input class="cm-in-proxy" id="cmInProxy" type="text" placeholder="127.0.0.1:7890" maxlength="200" autocomplete="off" spellcheck="false" autocapitalize="off" autocorrect="off" aria-describedby="cmHintProxy cmErrProxy"></span>
          <p class="cm-field__hint" id="cmHintProxy">只支持 HTTP 代理，Clash、v2rayN 的 HTTP 端口都行；空着就直连。</p>
          <p class="cm-field__err" id="cmErrProxy"></p>
        </div>
          </div>
        <!-- 字在左、开关在右，整行可点（网关配置总开关 .gw-switch 那种排法）。名字用 aria-labelledby 单指，
             不然整个 label 的文字（连说明）都会被读成开关的名字。 -->
        <div class="cm-field cm-field--company cm-box" hidden>
          <label class="cm-check">
            <span class="cm-check__text">
              <span class="cm-check__name" id="cmCompanyName">公司自己的端点</span>
              <span class="cm-field__hint" id="cmHintCompany">数据档位选了「内网隔离」时，这一组从这台电脑直接发给它，不经过我们的服务器；内网地址不用勾也算。</span>
            </span>
            <input class="cm-in-company gw-toggle" type="checkbox" role="switch" aria-labelledby="cmCompanyName" aria-describedby="cmHintCompany">
          </label>
        </div>
        </section>
        <!-- 模型：工具条在表外（搜索、已选几个、拉取、测试），下面一整张表——一行一个模型：勾 | 厂商标 + 名字 | 输入 / 输出价 | 上下文 | 测试结果。
             勾上的就是要存的那几个，名单记在隐藏的 .cm-in-name 里（逗号分隔，selectedModels 读它）；清单里没有的从表底那一行自己填。 -->
        <section class="cm-sec" data-pane="models" aria-labelledby="cmSecModels" hidden>
          <h4 class="cm-sec__t" id="cmSecModels">模型</h4>
          <p class="cm-sec__d">这家有哪些模型、你勾了哪几个、现在能不能用。勾上的会进模型菜单。</p>
        <div class="cm-field cm-field--models">
          <input class="cm-in-name" id="cmInName" type="hidden" aria-describedby="cmErrName" data-err="cmErrName">
          <div class="cm-mtools">
            <span class="cm-msearch"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><input class="cm-msearch__in" type="search" placeholder="搜模型" aria-label="搜模型" autocomplete="off" spellcheck="false"></span>
            <span class="cm-mcount"></span>
            <span class="cm-mtools__sp"></span>
            <button class="cm-pull__btn" type="button" aria-controls="cmModelList">拉取模型</button>
            <span class="cm-try" hidden><button class="cm-try__btn" type="button" aria-describedby="cmTryHint">测试调用</button></span>
            <span class="cm-vh" id="cmTryHint">勾上的模型各真发一条几个 token 的请求，看现在哪几个真能用</span>
          </div>
          <p class="cm-field__err" id="cmErrName"></p>
          <div class="cm-mtable">
            <div class="cm-mhead" hidden><button class="cm-mall" type="button" aria-pressed="false" aria-label="全选"></button><span>模型</span><span>输入<i>/M</i></span><span>输出<i>/M</i></span><span>上下文</span><span>测试</span></div>
            <div class="cm-models" id="cmModelList" role="group" aria-label="拉到的模型" hidden></div>
            <p class="cm-mempty">还没有模型：填好「接口」那一页的地址和密钥，点「拉取模型」；清单里没有的，在下面自己填。</p>
            <div class="cm-addrow"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg><input class="cm-add__in" type="text" placeholder="清单里没有？自己填名字，逗号或分号分隔一次填多个" aria-label="自己填模型名" maxlength="600" autocomplete="off" spellcheck="false" autocapitalize="off" autocorrect="off"><button class="cm-add__btn" type="button">加入</button></div>
          </div>
          <p class="cm-field__hint cm-pull__note" id="cmPullNote" hidden></p>
        </div>
        </section>
        <!-- 价格与上下文：上面整家倍率一行，下面只读的价目表（灰字＝没改过、现在会用的值），点一行从右边滑出抽屉改这一个模型
             （中转市场点一个模型同一个抽屉，rmk-drawer）。一个模型都没选时只露一句先去选。 -->
        <section class="cm-sec cm-sec--extra" data-pane="extra" aria-labelledby="cmSecExtra" hidden>
          <h4 class="cm-sec__t" id="cmSecExtra">价格与上下文</h4>
          <p class="cm-sec__d">选填。不填也能用：价格按中转的实时价算，上下文窗口自动取。灰字是现在会用的值，点一行改这个模型。</p>
          <p class="cm-xblank">先在「模型」那一页勾上要用的，这里会按模型列出价格和上下文窗口。</p>
        <!-- 价格：照后台「出口」那张表（10-14 所有者「自定义模型获取价格应该完全按照我后台的方式写」）。上面一格是整家倍率
             （同后台的进价倍率，存在网关配置里这家），下面拉取模型后每个模型一行，数从网关 /api/byo/price-table 来。 -->
        <div class="cm-field cm-prices" hidden>
          <span class="cm-vh" id="cmPriceLabel">价格</span>
          <div class="cm-rate">
            <label class="cm-rate__pre" for="cmInRate">整家倍率</label>
            <span class="cm-input-wrap cm-rate__wrap"><input class="cm-in-rate" id="cmInRate" type="text" inputmode="decimal" placeholder="自动" maxlength="8" autocomplete="off" spellcheck="false" aria-describedby="cmRateHint"></span>
            <span class="cm-rate__post">× 原厂价</span>
            <span class="cm-rate__d" id="cmRateHint">没单独改过的模型都按这个算</span>
          </div>
          <div class="cm-ptable-wrap" role="region" aria-labelledby="cmPriceLabel"></div>
          <p class="cm-field__hint cm-prices__note" id="cmPriceNote" hidden></p>
          <p class="cm-field__err" id="cmErrPrice"></p>
          <p class="cm-field__err" id="cmErrCtx"></p>
        </div>
        </section>
          </div>
        </div>
        <!-- 底栏横跨两栏：左边一句这一组的摘要（叫什么 · 几个模型 · 从哪发，syncSum 写）+ 测过之后一句结果，右边按钮。 -->
        <div class="cm-actions"><div class="cm-actions__t"><p class="cm-sum"></p><p class="cm-sum2" hidden></p></div><button class="cm-delgroup" type="button" hidden>删除这一组</button><button class="cm-cancel" type="button" hidden>取消编辑</button><button class="cm-save" type="button">添加</button></div>
      </div>
      <div class="cmr" hidden></div>
      <div class="cmk" hidden></div>
      <div class="cmo" hidden></div>
      <div class="gw" hidden></div>
      <p class="cm-sr" role="status" aria-live="polite"></p>
    </div>
  </div>`;

// ── Unified tool receipts (A04) ──────────────────────────────────────────────
// The pinned 0.14.32 executor reports tool outcomes in several shapes:
// `failure.code` (invalid_arguments / user_denied / …), `blockedBy` on refusals,
// and plain `ok:false` on ordinary failures. Downstream code (cards, replay,
// health) kept re-deriving the same five states, and two of them were easy to
// conflate: a refusal (nothing ran) looked like a failure, and a user stop could
// be mistaken for a zero-test "false success". Classify once here, attach the
// result as `receipt`, and key it by the call's id + argument digest so retries
// and out-of-order results cannot be crossed.
const RECEIPT = Object.freeze({ executed: 'executed', denied: 'denied',
  invalid: 'invalid_arguments', failed: 'failed', cancelled: 'cancelled' });
const CANCELLED_RE = /(?:^|\n)\s*\[(?:CANCELLED|INTERRUPTED)\]|任务已取消|用户取消|aborted by user|operation cancelled/i;
const INVALID_ARGS_RE = /invalid_arguments|tool_args_invalid|malformed_arguments/i;
const DENIED_CODE_RE = /(?:^|_)(?:denied|unattended|rea_disabled|persistent_write_not_authorized)$/i;
const NOT_EXECUTED_RE = /\[BLOCKED\]\s*(?:没执行|未执行)[：:]?|^\s*\[未执行\]/i;
const BLOCKED_PREFIX_RE = /^\s*\[BLOCKED(?:[_\s\]]|$)/i;
const ERROR_LINE_RE = /(?:\b(?:error|exception|failed|failure|traceback|uncaught)\b|错误|失败)/i;
const NO_ERROR_SUMMARY_RE = /\b0\s+(?:failed|errors?|failures?)\b|\bno (?:errors?|failures?)\b/i;

function stableValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null) return 'null';
  if (value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value.length > 4096 ? value.slice(0, 4096) + '…' : value);
  if (typeof value !== 'object') return typeof value === 'function' ? '"[fn]"' : JSON.stringify(String(value));
  if (depth > 4) return '"[deep]"';
  if (seen.has(value)) return '"[circular]"';
  seen.add(value);
  if (Array.isArray(value)) return '[' + value.slice(0, 200).map(item => stableValue(item, depth + 1, seen)).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableValue(value[key], depth + 1, seen)).join(',') + '}';
}
function hashText(text) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ (code + index), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Digest of the call's arguments only; ids/transient fields are excluded so a retry matches. */
export function callDigest(call) {
  const payload = {};
  for (const [key, value] of Object.entries(call || {})) {
    if (/^_|^(?:tc|step|row|session|run|id|tool_call_id)$/.test(key)) continue;
    payload[key] = value;
  }
  return hashText(stableValue(payload));
}

export function classifyToolReceipt(call, result, extra = {}) {
  const output = String(result?.content ?? (typeof result === 'string' ? result : '') ?? '');
  const code = String(result?.failure?.code || result?.failureCode || '');
  if (extra.cancelled === true || result?.cancelled === true || /^(?:cancelled|aborted|interrupted)$/i.test(code) ||
      CANCELLED_RE.test(output)) return RECEIPT.cancelled;
  if (extra.invalidArguments === true || call?.invalidArguments === true || call?._argIssue ||
      INVALID_ARGS_RE.test(code) || /\[tool-args-invalid\]/i.test(output)) return RECEIPT.invalid;
  // `[BLOCKED] 没执行：…` 是 Rust tasks.rs 对「策略拒绝 / 根本没启动」写的固定前缀。
  // 只有失败结果才认这个标记：成功的 read_file 也可能读到一段以 [BLOCKED] 开头的日志，
  // 那是材料，不是 harness 的判决。
  const failureHead = output.trimStart().slice(0, 300);
  const blockedText = (result?.ok === false || result?.failure)
    && (BLOCKED_PREFIX_RE.test(failureHead) || NOT_EXECUTED_RE.test(failureHead));
  if (result?.blockedBy || result?.userDenied === true || DENIED_CODE_RE.test(code) ||
      blockedText ||
      (result?.failure?.attempted === false && /^\[BLOCKED\]/i.test(output.trim()))) return RECEIPT.denied;
  if (result?.ok === false || result?.failure || result?.error ||
      (typeof result?.exitCode === 'number' && result.exitCode !== 0)) return RECEIPT.failed;
  return RECEIPT.executed;
}

function attachReceipt(run, call, result, extra = {}) {
  if (!run || !result || typeof result !== 'object' || result.receipt) return result;
  const counter = run._olReceiptCounter || (run._olReceiptCounter = { n: 0 });
  const callId = String(call?.tool_call_id || call?.id || call?._callId || '');
  const status = classifyToolReceipt(call, result, extra);
  const output = String(result.content ?? '');
  const testMatches = [...output.matchAll(/\b(?:ran\s+)?(\d+)\s+(?:tests?|passed|failed)\b/gi)].map(match => Number(match[1]));
  const rawBytes = result.artifactBytes ?? result.size;
  const artifactBytes = rawBytes == null ? NaN : Number(rawBytes);
  let port = null;
  try { const raw = result.actualUrl || result.url; if (raw) port = new URL(String(raw)).port || null; } catch {}
  result.receipt = {
    operationId: `${run._runGen ?? 0}:${callId || 'anon'}:${++counter.n}`,
    toolCallId: callId || null,
    tool: String(call?.type || call?._toolName || 'unknown'),
    digest: callDigest(call),
    status,
    // 「有没有真的执行」是结构化事实，不让下游再从正文前缀里猜。取消的调用可能已经跑过
    // 一半，也可能在派发前就被作废，所以只有一个诚实的答案：未知（null）。
    attempted: status === RECEIPT.executed || status === RECEIPT.failed ? true
      : status === RECEIPT.cancelled ? null : false,
    at: Date.now(),
    exitCode: typeof result.exitCode === 'number' ? result.exitCode : null,
    testCount: testMatches.length ? Math.max(...testMatches) : null,
    artifactBytes: Number.isFinite(artifactBytes) ? artifactBytes : null,
    port,
    businessOk: typeof result.businessOk === 'boolean' ? result.businessOk : null,
    stalePage: typeof result.stalePage === 'boolean' ? result.stalePage : null,
    firstError: status === 'failed' ? (firstErrorLine(output) || null) : null,
  };
  if (extra.baselineRead === 'failed') result.receipt.baselineRead = 'failed';
  return result;
}

function firstErrorLine(text) {
  for (const line of String(text || '').split('\n')) {
    if (NO_ERROR_SUMMARY_RE.test(line)) continue;
    if (ERROR_LINE_RE.test(line)) return line.trim().slice(0, 600);
  }
  return '';
}

function businessAssertionFailed(result) {
  if (result?.businessOk === false) return true;
  const assertions = Array.isArray(result?.assertions) ? result.assertions : [];
  return assertions.some(item => item && (item.ok === false || item.passed === false));
}

// ── Canonical receipt text (P0-3) ────────────────────────────────────────────
// Tool results used to speak several dialects: run_cmd wrote
// `[ERROR] run_cmd 退出 N（未成功）:`, a refusal sometimes read like a failure,
// and file writes counted lines. The model cannot tell "命令跑了并失败" from
// "根本没执行" when both are prose. Three states only:
//   success      `[exit 0]\n<stdout>`
//   failed       `[ERROR] [exit N]\n<trace/output>`
//   not executed `[BLOCKED] 没执行：<reason>`
// Writes say `新建了 <path>（N 字节）` / `改写了 <path>（N 字节）`, N = UTF-8
// bytes. Rust tasks.rs / files.rs carry the same literals (guarded by
// wave3-agent-receipts.test.mjs). This is the text summary layer: no raw
// stdout/stderr or structured fields are rewritten.
const RECEIPT_TEXT = Object.freeze({
  success: '[exit 0]',
  failure: '[ERROR]',
  blocked: '[BLOCKED] 没执行：',
});

/** UTF-8 bytes, not UTF-16 code units and not characters. `中文` is 6, not 2. */
export function utf8ByteLength(text) {
  const value = String(text ?? '');
  if (typeof TextEncoder !== 'undefined') {
    const encoder = new TextEncoder();
    if (encoder) return encoder.encode(value).length;
  }
  try { return encodeURIComponent(value).replace(/%[A-F\d]{2}/gi, 'x').length; } catch { return value.length; }
}

function stripBlockedMarker(text) {
  let value = String(text ?? '');
  const at = value.search(/\[BLOCKED\]\s*(?:没执行|未执行)[：:]?/i);
  if (at >= 0) value = value.slice(at);
  return value
    .replace(/^\s*\[(?:BLOCKED|DENIED|未执行)\]\s*(?:没执行[：:]?\s*)?/i, '')
    .trim();
}

function stripReceiptHeader(text) {
  let value = String(text ?? '');
  value = value.replace(/^\s*\[ERROR\]\s*/i, '');
  value = value.replace(/^\s*\[exit\s+-?\d+\]\s*/i, '');
  value = value.replace(/^run_cmd\s*退出\s*-?\d+（未成功）[：:]\s*/i, '');
  return value.replace(/^\s+/, '');
}

/**
 * The canonical command/terminal text for one settled result. Pure: callers can
 * feed the same string back in and get it unchanged (idempotent), so a retry or
 * a second healing pass cannot stack `[ERROR]` headers.
 */
export function commandReceiptText({ status, exitCode, output, attempted } = {}) {
  const text = String(output ?? '');
  if (status === RECEIPT.denied) {
    const reason = stripBlockedMarker(text);
    return RECEIPT_TEXT.blocked + (reason || '调用被拒绝，工具没有执行。');
  }
  const executed = attempted ?? (status === RECEIPT.executed || status === RECEIPT.failed);
  if (!executed) return text;
  const body = stripReceiptHeader(text);
  if (typeof exitCode === 'number' && exitCode !== 0 || status === RECEIPT.failed) {
    const head = RECEIPT_TEXT.failure + (typeof exitCode === 'number' ? ` [exit ${exitCode}]` : '');
    return body ? `${head}\n${body}` : head;
  }
  if (typeof exitCode === 'number') {
    return body ? `${RECEIPT_TEXT.success}\n${body}` : RECEIPT_TEXT.success;
  }
  return text;
}

/** One wording for file writes; Rust files.rs::write_receipt_text mirrors it. */
export function writeReceiptText(path, created, bytes) {
  return `${created ? '新建了' : '改写了'} ${path}（${bytes} 字节）`;
}

function firstLine(text) {
  return String(text ?? '').split('\n')[0];
}

function writeCreatedState(call, result, before, baselineRead) {
  if (typeof result?.created === 'boolean') return result.created;
  const head = firstLine(result?.content);
  if (/^已新建/.test(head)) return true;
  if (/^(?:已修改|已写入|改写了)/.test(head)) return false;
  if (typeof result?.overwroteExisting === 'boolean') return !result.overwroteExisting;
  // edit / multi_edit 的前提就是文件已存在；哪怕基线读取失败也不能报成「新建」。
  if (call?.type === 'edit' || call?.type === 'multiedit') return false;
  if (baselineRead === 'ok') return before == null;
  return null;
}

function writtenByteCount(call, result, after) {
  if (Number.isFinite(result?.writtenBytes)) return Number(result.writtenBytes);
  if (typeof after === 'string') return utf8ByteLength(after);
  if (call?.type === 'write' && typeof call.content === 'string') return utf8ByteLength(call.content);
  return null;
}

/**
 * Reconcile the structured receipt with the final result (a false-success is
 * flipped to ok:false after attachReceipt) and render the canonical text.
 * Every tool path goes through here, including the no-healing worker branch:
 * a refusal must never reach the model as `[ERROR]`.
 */
export function finalizeReceiptText(run, call, result, facts = {}) {
  if (!result || typeof result !== 'object') return result;
  const output = String(result.content ?? '');
  const prior = result.receipt?.status;
  // attachReceipt saw the result before runWithHealing flipped a zero-test /
  // stale-page success into ok:false; recompute for that one state only.
  const status = prior && prior !== RECEIPT.executed ? prior : classifyToolReceipt(call, result, facts);
  if (result.receipt) {
    result.receipt.status = status;
    result.receipt.attempted = status === RECEIPT.executed || status === RECEIPT.failed ? true
      : status === RECEIPT.cancelled ? null : false;
    if (status === RECEIPT.failed && !result.receipt.firstError) {
      result.receipt.firstError = firstErrorLine(output) || null;
    }
  }
  if (status === RECEIPT.denied) {
    result.content = commandReceiptText({ status, output, attempted: false });
    result.ok = false;
    result.failure = { ...(result.failure || {}), attempted: false, code: result.failure?.code || 'denied' };
    return result;
  }
  if (status === RECEIPT.cancelled || status === RECEIPT.invalid_arguments) return result;
  const type = String(call?.type || '');
  // 命令/终端结果永远带头；页面 / 产物类失败没有退出码，也要以 [ERROR] 开头，
  // 否则 `[false-success] …` 会读成一句普通提示。
  const commandLike = ['cmd', 'bash', 'pwsh', 'terminal', 'termtask'].includes(type)
    || typeof result.exitCode === 'number' || status === RECEIPT.failed;
  if (commandLike) {
    result.content = commandReceiptText({ status, exitCode: result.exitCode, output,
      attempted: status === RECEIPT.executed || status === RECEIPT.failed });
  }
  if (status === RECEIPT.executed && ['write', 'edit', 'multiedit'].includes(type)
      && result.ok !== false && !result.failure && result.mutated !== false) {
    const path = String(call.path || '');
    const created = writeCreatedState(call, result, facts.before, facts.baselineRead);
    const bytes = writtenByteCount(call, result, facts.after);
    if (path && created !== null && bytes !== null) {
      // Keep whatever the executor appended after its summary line (lost-line
      // warnings, edit echo, evidence notes); only the accounting line changes.
      const rest = String(result.content ?? '').split('\n').slice(1).join('\n').replace(/^\s+/, '');
      result.content = writeReceiptText(path, created, bytes) + (rest ? '\n' + rest : '');
    }
  }
  return result;
}

function advisorState(run) {
  return run._olAdvisor || (run._olAdvisor = { count: 0, seen: new Set() });
}

// Evidence identity: the task plus the tail that the advisor actually sees. A
// repeated call without new tool output must not buy another opinion (the model
// can otherwise loop on the same failure and burn the whole budget).
function advisorEvidence(run) {
  const messages = Array.isArray(run.messages) ? run.messages.slice(-6) : [];
  return callDigest({ type: 'advisor-evidence', task: String(run.task || run.goal || ''),
    messages: messages.map(message => ({ role: message?.role || '', id: message?.tool_call_id || '',
      content: String(message?.content ?? '').slice(0, 800) })) });
}

/** Keep the menu on the last confirmed models if the store rejects or declines the change. */
export async function saveModelsAndRefresh(models, save, refresh) {
  const form = globalThis.document?.querySelector('.cm-card');
  const group = form?.querySelector('.cm-in-group')?.value;
  const enriched = form ? models.map(model => model.group !== group ? model : ({ ...model,
    provider: form.dataset.olProviderDirty === '1' ? { allow_fallbacks: !!form.querySelector('.cm-provider-fallback')?.checked,
      data_collection: form.querySelector('.cm-provider-deny')?.checked ? 'deny' : 'allow',
      order: String(form.querySelector('.cm-provider-order')?.value || '').split(',').map(value => value.trim()).filter(Boolean) } : model.provider,
    advisor: form.dataset.olProviderDirty === '1' ? !!form.querySelector('.cm-advisor')?.checked : model.advisor,
    groupRatio: form.dataset.olProviderDirty === '1' ? Number(form.querySelector('.cm-group-ratio')?.value) || undefined : model.groupRatio,
  })) : models;
  const result = await save(enriched);
  if (result !== false) refresh();
  return result;
}

/** 只比较已退出的同一检查。缺数字、截断或混有多个不一致摘要时保留现场。 */
function healingSample(call, result, root) {
  const command = String(call.command).trim();
  if (!['cmd','bash','pwsh','run_cmd'].includes(call.type) || /[;&|`<>\n$]/.test(command) ||
      !/^(?:(?:npm|pnpm|yarn) (?:run )?(?:test|build)|(?:python3? -m )?pytest|node --test|cargo (?:test|build)|tsc|jest|vitest)(?:\s|$)/.test(command)) return null;
  const code = result.exitCode ?? result.code;
  if (!Number.isInteger(code) || code < 0 || code >= 126 || result.running || result.truncated || result.timedOut ||
      result.cancelled || result.completed === false || result.reportComplete === false || result.failure?.attempted === false) return null;
  const report = result.testReport;
  let count, discoveredCount = report?.discovered;
  if (report) {
    const {failed, passed, discovered, skipped=0, reportComplete} = report;
    if (reportComplete !== true || ![failed, passed, discovered, skipped].every(n=>Number.isSafeInteger(n) && n >= 0) ||
        discovered !== passed + failed + skipped || !discovered || skipped || report.cancelled || report.todo) return null;
    count = failed;
  } else {
    const text = String(result.combined || result.content || result.stdout || '') + '\n' + String(result.stderr || '');
    // Node 在正常报告中也打印 cancelled 0。只允许完整、单一、无缺测的汇总参与恢复。
    if (/truncated|timed out|cancelled(?![ \t]+0[ \t]*\r?$)|截断|\b[1-9]\d* skipped\b/im.test(text)) return null;
    const stats = [...text.matchAll(/^[ \t]*[#ℹ][ \t]+(tests|pass|fail|cancelled|skipped|todo)[ \t]+(\d+)[ \t]*\r?$/gm)];
    if (stats.length || /^node --test(?:\s|$)/.test(command)) {
      const totals = Object.fromEntries(stats.map(([, key, value]) => [key, Number(value)]));
      if (stats.length !== 6 || Object.keys(totals).length !== 6 || !Number.isSafeInteger(totals.tests) ||
          !totals.tests || totals.pass + totals.fail !== totals.tests || totals.cancelled || totals.skipped || totals.todo) return null;
      discoveredCount = totals.tests;
    }
    const counts = [...text.matchAll(/(?:^|\n)\s*(?:[#ℹ]?\s*fail\s+(\d+)|(\d+)\s+(?:failed|errors?)(?:,\s*\d+ passed)?)\s*(?=\n|$)/gi)];
    if (counts.length !== 1) return null;
    count = Number(counts[0][1] ?? counts[0][2]);
  }
  if (!Number.isSafeInteger(count) || (count === 0) !== (code === 0)) return null;
  const fields = entry => [entry?.cwd, entry?.root, entry?.worktree, entry?.worktreeId, entry?.target, entry?.scope, entry?.checkScope, entry?.goalRev];
  return {key: JSON.stringify([root, command, fields(call), fields(result), fields(report), discoveredCount]), count};
}

// 沿用原来每个文本版本的字符上限，避免替换期间先展开超限内容再丢弃。
const SNAPSHOT_LIMIT = 1024 * 1024;
const snapshotText = value => typeof value === 'string' && value.length <= SNAPSHOT_LIMIT && !value.includes('\0');

/** 仅接受可逐字推导的编辑。首次回读可能已经包含用户保存，不能直接把它当成本轮写入。 */
function expectedSnapshot(call, before) {
  if (!snapshotText(before)) return null;
  if (call.type === 'write') return snapshotText(call.content) ? call.content : null;
  const edits = call.type === 'edit' ? [call] : call.edits;
  if (!Array.isArray(edits) || !edits.length) return null;
  let text = before;
  for (const edit of edits) {
    const from = edit?.oldString ?? edit?.old_string;
    const to = edit?.newString ?? edit?.new_string;
    const all = (edit?.replaceAll ?? edit?.replace_all) === true;
    if (!from || !snapshotText(from) || !snapshotText(to)) return null;
    const first = text.indexOf(from);
    if (first < 0 || (!all && text.indexOf(from, first + 1) >= 0)) return null;
    if (all && to.length > from.length) {
      // 在创建扩展字符串之前检查上限，避免短匹配重复展开占满内存。
      let size = text.length;
      for (let i = first; i >= 0; i = text.indexOf(from, i + from.length)) {
        size += to.length - from.length;
        if (size > SNAPSHOT_LIMIT) return null;
      }
    }
    if (all) text = text.replaceAll(from, () => to);
    else text = text.slice(0, first) + to + text.slice(first + from.length);
    if (text.length > SNAPSHOT_LIMIT) return null;
  }
  return text;
}

/** 显式咨询限主任务，模式不明时不发请求。 */
function canConsult(run) {
  return !!run && !run._isWorker && ['agent', 'ui', 'plan'].includes(run.mode) && run._olPolicy?.advisor !== false;
}

/** 对齐本轮模型清单和工具表；空清单仍表示禁用全部工具。 */
export function includeAdvisor(run, tools) {
  if (!canConsult(run) || !Array.isArray(tools) || !tools.length) return;
  const schema = tools.find(t => t?.function?.name === 'advisor');
  const entry = schema || {type:'function', function:{name:'advisor', description:'向已配置的独立顾问咨询当前任务，只返回建议，不执行操作。',
    parameters:{type:'object', properties:{}, additionalProperties:false}}};
  if (!schema) tools.push(entry);
  run._toolRegistry?.set('advisor', entry);
}

/** 仅对同一运行的可比检查尝试一次恢复，冲突或取消时保留现场。 */
export async function runWithHealing(call, root, run, execute, io) {
  if (call.type === 'advisor') {
    if (!canConsult(run)) return { content: '[DENIED] 当前模式不可调用顾问' };
    if (run.wallAutoAdvisor === false || run._panelConfig?.wallAutoAdvisor === false || run.config?.wallAutoAdvisor === false) {
      return { type: 'advisor', content: '[advisor-unavailable] wallAutoAdvisor=false：本任务不启用自动顾问；需要二意见请先在设置中开启。' };
    }
    const runtime = globalThis.__OPENLUMIND_RUNTIME__;
    if (!runtime) return { content: '[advisor-unavailable] 本机网关未配置' };
    const advisor = advisorState(run);
    if (advisor.count >= 6) return { type: 'advisor', content: '[advisor-unavailable] 本任务顾问次数已达上限（6 次）；凭现有证据给出结论或换一种验证。' };
    const evidence = advisorEvidence(run);
    if (advisor.seen.has(evidence)) return { type: 'advisor', content: '[advisor-unavailable] 没有新证据，不增加顾问额度；先执行一次能改变结论的验证。' };
    const config = run._panelConfig || run.config || {};
    const rev = run._goalRev ?? run.goalRev ?? config.ideGoalRev;
    const response = await fetch(new URL('/api/agent/advisor', runtime.baseUrl), {
      method: 'POST', redirect: 'error', signal: run._olSignal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${runtime.token}`, 'x-openlumind-token': runtime.token,
        'x-ide-run-id': String(config.ideRunId || run._runId || ''), 'x-ide-session-id': String(run.session?.id || config.ideSessionId || ''),
        'x-ide-mode': run.mode || 'agent', ...(rev != null ? { 'x-ide-goal-rev': String(rev) } : {}) },
      body: JSON.stringify({ model: config.model || '', messages: run.messages || [{ role: 'user', content: String(run.task || run.goal || '') }],
        wallAutoAdvisor: config.wallAutoAdvisor }),
    });
    if (!response.ok) return { type: 'advisor', content: `[advisor-unavailable] HTTP ${response.status}` };
    const advice = String((await response.json()).advice || '');
    if (!advice || advice.startsWith('[advisor-unavailable]')) {
      return { type: 'advisor', content: advice || '[advisor-unavailable] 顾问没有返回可核验的意见。' };
    }
    advisor.count += 1; advisor.seen.add(evidence);
    return { type: 'advisor', content: advice };
  }
  if (!run || run._isWorker || !['agent', 'ui'].includes(run.mode || 'agent')) {
    const result = await execute();
    return finalizeReceiptText(run, call, attachReceipt(run, call, result, {}), {});
  }
  const identity = JSON.stringify([root, run.root, run.session?.project, run.worktree, run._goalRev, run.goalRev, run.goal, run.target, run._scope]);
  if (run._olHealth?.identity !== identity) run._olHealth = { identity, files: new Map(), checks: new Map(), revision: 0, busy: false };
  const state = run._olHealth;
  const revision = state.revision;
  const normalizedRoot = String(root || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const requestedPath = String(call.path || '').replace(/\\/g, '/');
  const path = /^(?:\/|[A-Za-z]:\/)/.test(requestedPath) ? requestedPath : normalizedRoot + '/' + requestedPath;
  const owned = !!normalizedRoot && !!requestedPath && path.startsWith(normalizedRoot + '/') && !path.split('/').includes('..');
  const mutating = ['write', 'edit', 'multiedit'].includes(call.type);
  let before = null, after = null, baselineRead = 'ok';
  if (mutating && owned && !state.disabled && (state.files.has(path) || state.files.size < 100)) {
    try { before = await io.read(path); } catch { baselineRead = 'failed'; }
  }
  const expected = mutating ? expectedSnapshot(call, before) : null;
  const result = await execute();
  attachReceipt(run, call, result, { baselineRead });
  // 统一在出口收口：状态以最终 result 为准（假成功会在这里之前被翻成 ok:false），
  // 文本前缀与写字节口径都只由 finalizeReceiptText 一处决定。
  const finish = () => finalizeReceiptText(run, call, result, { before, after, baselineRead });
  const receipt = result?.receipt;
  const status = receipt?.status || classifyToolReceipt(call, result, { baselineRead });
  const skipped = status === 'denied' || status === 'invalid_arguments' || status === 'cancelled';
  const output = String(result?.content || '');
  const notices = [];
  if (!skipped) {
    if (/\b(?:0 tests? ran|ran 0 tests?|no tests? (?:ran|found|collected))\b/i.test(output)) notices.push('[false-success] 实际运行 0 条测试，核对测试发现路径。');
    if (/\bbuild\b/.test(String(call.command || '')) && !output.trim() && !result?.artifactVerified) notices.push('[false-success] 构建输出为空，验证退出码与本轮产物。');
    if (result?.stalePage) notices.push('[false-success] 当前是旧页面，刷新后核对本轮版本。');
    if (businessAssertionFailed(result)) notices.push('[false-success] 页面业务断言未通过；HTTP 200 与退出码不能覆盖业务失败。');
    const actualUrl = result?.actualUrl || result?.url;
    const expectedUrl = run._devServer?.url;
    if (actualUrl && expectedUrl) {
      try { if (new URL(actualUrl).port !== new URL(expectedUrl).port) notices.push('[false-success] 验收端口与本任务 DevServer 不符。'); } catch {}
    }
    if (/ECONNREFUSED|server (?:crashed|exited)|EADDRINUSE/i.test(output)) {
      run._olDevServerState = 'crashed'; notices.push('[devserver-crashed] 核对服务进程和端口，重启后重验页面。');
    } else if (/server restarted|restarting server|ready in \d+/i.test(output)) {
      run._olDevServerState = 'restarted'; notices.push('[devserver-restarted] 旧页面验收证据已失效。');
    }
    // 长日志只把首条可行动错误带回模型；后端已追加时不再重复。
    if (status === 'failed' && output.length > 6000 && !/\[first-error\]/i.test(output)) {
      const first = firstErrorLine(output);
      if (first) notices.push('[first-error] ' + first);
    }
  }
  if (mutating && owned && baselineRead === 'failed') {
    notices.push('[evidence-unknown] 未能读取执行前文件内容，本次不纳入回退快照；不要据此判断写入是否覆盖了用户版本。');
  }
  if (notices.length && result && typeof result === 'object') {
    state.metric = null;
    result.content = output + '\n' + notices.join('\n');
    if (notices.some(note => note.startsWith('[false-success]'))) {
      result.ok = false; result.failure = { code: 'false_success', attempted: true }; return finish();
    }
  }
  if (!result || state.disabled || run._olHealth !== state) return finish();
  if (mutating) {
    if (result.mutated === false || result.failure?.attempted === false || result.failure) return finish();
    if (owned && before != null && baselineRead === 'ok') {
      try { after = await io.read(path); } catch { baselineRead = 'failed'; }
      if (baselineRead === 'failed') {
        if (result.receipt) result.receipt.baselineRead = 'failed';
        return finish();
      }
    }
    if (typeof after !== 'string' || after.length > SNAPSHOT_LIMIT || before.length > SNAPSHOT_LIMIT) {
      return finish();
    }
    const tracked = state.files.get(path);
    // 漏掉一个文件就不能把其余文件拼成“最佳版本”。新建文件也不能当空文本回写。
    if (expected === null || after !== expected || result.failure || result.ok === false || revision !== state.revision ||
        (tracked && tracked.current !== before)) {
      state.disabled = true;
      result.content = output + '\n[rollback-conflict] 文件归属或快照覆盖不足，已停止自动恢复：' + requestedPath;
    } else if (before !== after) {
      state.files.set(path, { initial: tracked?.initial ?? before, current: after });
      state.revision++;
    }
    return finish();
  }
  if (result.mutated || ['delete','move','copy','mkdir','format','git'].includes(call.type)) {
    state.disabled = true;
    return finish();
  }
  if (!call.command) return finish();
  const sample = healingSample(call, result, root);
  if (!sample || state.revision !== revision) { state.metric = null; return finish(); }
  const {key, count} = sample;
  if (state.metric?.key !== key) state.metric = { key, min: Infinity, rises: 0 };
  const metric = state.metric;
  if (count < metric.min) {
    metric.min = count;
    metric.best = new Map([...state.files].map(([name, file]) => [name, file.current]));
  }
  metric.rises = count > metric.errors && revision !== metric.revision ? metric.rises + 1 : 0;
  metric.errors = count;
  metric.revision = revision;
  if (metric.rises < 2) return finish();
  state.disabled = true; // 每个目标只自动尝试一次。重验仍须通过主控的审批和证据检查。
  const restored = [], conflicts = [], backedUp = [];
  const active = () => run._olHealth === state && !run._olSignal?.aborted && !run.signal?.aborted;
  state.busy = true;
  for (const [name, file] of state.files) {
    try { if (!active() || await io.read(name) !== file.current) conflicts.push(name); }
    catch { conflicts.push(name); }
  }
  if (!conflicts.length) for (const [name, file] of state.files) {
    const target = metric.best.get(name) ?? file.initial;
    if (file.current === target) continue;
    try {
      // 全量预检后仍有并发窗口，CAS 失败必须立即停写后续文件。
      if (!active() || await io.write(name, file.current, target) === false) throw new Error('conflict');
      state.backups ||= new Map();
      const backups = state.backups.get(name) || [];
      backups.push(file.current);
      if (backups.length > 3) backups.shift();
      state.backups.set(name, backups);
      backedUp.push(name);
      restored.push(name);
    } catch { conflicts.push(name); break; }
  }
  const untouched = [...state.files.keys()].filter(name => !restored.includes(name));
  result.rollback = { restored, backedUp, conflicts, untouched };
  if (restored.length) Object.assign(result, { mutated:true, rolledBack:true, recheckRequired:true, ok:false });
  result.content = output + (restored.length ? '\n[auto-rollback] 已恢复：' + restored.join(', ') +
    (backedUp.length ? '\n[rollback-backup] 回退前版本已保存在本任务快照（' + backedUp.join(', ') + '）' : '') + '\n重新运行原验证命令。' : '') +
    (conflicts.length ? '\n[rollback-conflict] 冲突：' + conflicts.join(', ') + '；未写入：' + untouched.join(', ') : '');
  state.busy = false;
  return finish();
}

if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  new MutationObserver(() => {
    const button = document.querySelector('.cm-local-scan');
    if (!button || button.dataset.bound) return;
    button.dataset.bound = '1';
    const form = button.closest('.cm-card');
    for (const input of form.querySelectorAll('.cm-provider input')) input.addEventListener('change', () => { form.dataset.olProviderDirty = '1'; });
    form.querySelector('.cm-in-group')?.addEventListener('change', () => { delete form.dataset.olProviderDirty; });
    form.querySelector('[data-pane="via"]')?.addEventListener('click', async () => {
      if (form.dataset.olProviderDirty === '1') return;
      const runtime = window.__OPENLUMIND_RUNTIME__;
      if (!runtime) return;
      try {
        const response = await fetch(new URL('/api/custom-models', runtime.baseUrl), { redirect: 'error', headers: {
          Authorization: `Bearer ${runtime.token}`, 'x-openlumind-token': runtime.token,
        } });
        if (!response.ok) return;
        const item = (await response.json()).items?.find(model => model.group === form.querySelector('.cm-in-group')?.value);
        if (form.dataset.olProviderDirty === '1') return;
        form.querySelector('.cm-provider-fallback').checked = item?.provider?.allow_fallbacks !== false;
        form.querySelector('.cm-provider-deny').checked = item?.provider?.data_collection !== 'allow';
        form.querySelector('.cm-provider-order').value = (item?.provider?.order || []).join(', ');
        form.querySelector('.cm-advisor').checked = !!item?.advisor;
        form.querySelector('.cm-group-ratio').value = item?.groupRatio || '';
      } catch (error) { form.querySelector('.cm-local-result').textContent = '模型偏好读取失败：' + error.message; }
    });
    button.addEventListener('click', async () => {
      const output = document.querySelector('.cm-local-result');
      button.disabled = true;
      try {
        const { discoverLocalModels } = await import('./ol_model_discovery.js');
        const items = await discoverLocalModels(window.__OPENLUMIND_RUNTIME__);
        output.replaceChildren();
        if (!items.length) output.textContent = '五个本机端口未发现可用模型。';
        for (const item of items) {
          const select = document.createElement('button');
          select.type = 'button'; select.textContent = item.group + ' · ' + item.name + '：添加';
          select.addEventListener('click', () => {
            const cancel = document.querySelector('.cm-cancel');
            if (cancel && !cancel.hidden) cancel.click();
            const protocol = document.querySelector('.cm-in-proto[value="openai"]');
            if (protocol) { protocol.checked = true; protocol.dispatchEvent(new Event('change', { bubbles: true })); }
            for (const [selector, value] of [['.cm-in-base', item.baseUrl], ['.cm-in-group', item.group], ['.cm-in-name', item.name], ['.cm-in-key', '']]) {
              const field = document.querySelector(selector); field.value = value;
              field.dispatchEvent(new Event('input', { bubbles: true })); field.dispatchEvent(new Event('change', { bubbles: true }));
            }
            output.textContent = '正在添加本机模型…';
            document.querySelector('.cm-save')?.click();
          });
          output.append(select);
        }
      } catch (error) { output.textContent = error.message; }
      finally { button.disabled = false; }
    });
    if (window.__OPENLUMIND_RUNTIME__?.managed) button.click();
  }).observe(document.documentElement, { childList: true, subtree: true });
}

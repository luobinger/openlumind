import { isImeComposing } from "../../shared/keyboard";
import { useId, useState } from "react";
import { splitModelNames, toggleModelName } from "./modelForm";
import { ModelBrandMark } from "./BrandMark";
import type { DiscoveredModelEntry, GroupRatioEntry, ModelOptions } from "./types";

export type Pane = "api" | "via" | "models" | "extra" | "mine" | "gateway";
export const paneFor = (anchor = ""): Pane => {
  if (/registry|refresh|models:new/.test(anchor)) return "mine";
  if (/proxy|groupRatio/.test(anchor)) return "via";
  if (/context|upstreamModel|field:id/.test(anchor)) return "extra";
  if (/displayName|test|fetchRemote/.test(anchor)) return "models";
  return "api";
};

export interface ProviderState {
  fallback: boolean;
  deny: boolean;
  order: string;
  advisor: boolean;
  ratio: string;
}
export function providerState(model?: ModelOptions & {groupRatio?: number}): ProviderState {
  return {
    fallback: model?.routing?.allow_fallbacks ?? true,
    deny: model?.routing?.data_collection !== "allow",
    order: model?.routing?.order.join(", ") ?? "",
    advisor: model?.advisor === true,
    ratio: String(model?.groupRatio ?? ""),
  };
}

function ChipSvg() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>
    </svg>
  );
}

function MonitorSvg() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>
    </svg>
  );
}

export function SendingPage({en, provider, change, proxy, setProxy, groupRatios = []}: {
  en: boolean; provider: ProviderState; change: (value: ProviderState) => void;
  proxy: string; setProxy: (value: string) => void;
  groupRatios?: readonly GroupRatioEntry[];
}) {
  const ratioInputId = useId();
  return <>
    <h4 className="cm-sec__t" id="cmSecVia">{en ? "Connection" : "发送方式"}</h4>
    <p className="cm-sec__d">{en ? "Where to send discovery, tests and chat requests." : "拉取、测试和聊天从哪里发出去。"}</p>
    <div className="cm-box cm-box--via">
      <div className="cm-field cm-field--via">
        <span className="sr-only" id="cmViaLabel">{en ? "Connection method" : "连接方式"}</span>
        <div className="cm-choices cm-choices--rows" role="radiogroup" aria-labelledby="cmViaLabel">
          <label className="cm-choice cm-choice--off">
            <input type="radio" name="cmVia" value="gateway" disabled/>
            <span className="cm-choice__card">
              <span className="cm-choice__mk"><ChipSvg/></span>
              <span className="cm-choice__t">{en ? "Server relay (unavailable in standalone build)" : "经服务器转发（本机独立版不提供）"}</span>
              <span className="cm-choice__d">{en ? "Standalone desktop build connects directly only." : "本机独立版不提供第三方服务器转发，仅直连。"}</span>
            </span>
          </label>
          <label className="cm-choice">
            <input type="radio" name="cmVia" value="local" checked readOnly/>
            <span className="cm-choice__card">
              <span className="cm-choice__mk"><MonitorSvg/></span>
              <span className="cm-choice__t">{en ? "From this computer" : "从这台电脑连接"}</span>
              <span className="cm-choice__d">{en ? "Connect directly from this device, with optional HTTP proxy" : "这台电脑直接连，可以走代理"}</span>
            </span>
          </label>
        </div>
        <p className="cm-field__hint cm-via-hint">{en ? "Requests go directly from this device; no third-party relay is used." : "本机独立版仅从这台电脑连接上游服务，不经过第三方服务器转发。"}</p>
      </div>
      <div className="cm-field cm-field--proxy cm-via-proxy">
        <label htmlFor="cmInProxy">{en ? "Proxy (optional)" : "代理（选填）"}</label>
        <input id="cmInProxy" type="text" aria-label={en ? "Proxy (optional)" : "代理（选填）"} data-ol-settings-anchor="models:field:proxy" value={proxy} maxLength={200}
          placeholder="127.0.0.1:7890" onChange={e => setProxy(e.target.value)}/>
        <p className="cm-field__hint">{en ? "HTTP proxy only. Leave blank to connect directly." : "只支持 HTTP 代理，Clash、v2rayN 的 HTTP 端口都行；空着就直连。"}</p>
      </div>
    </div>
    <fieldset className="cm-box cm-provider">
      <legend>{en ? "Provider preferences (optional)" : "供应商偏好（选填）"}</legend>
      {([["fallback","允许供应商回退","Allow fallback"],["deny","禁止数据收集","Deny data collection"],
        ["advisor","用作独立规划顾问","Use as an advisor"]] as const).map(([key, zh, english]) =>
        <label key={key}><input type="checkbox" checked={provider[key]}
          onChange={e => change({...provider,[key]: e.target.checked})}/> {en ? english : zh}</label>)}
      <label>{en ? "Preferred providers (comma separated)" : "优先供应商（逗号分隔）"}
        <input type="text" value={provider.order} placeholder={en ? "e.g. openai, anthropic" : "例如：openai, anthropic"}
          onChange={e => change({...provider, order: e.target.value})}/></label>
      <div className="cm-field cm-group-ratio-field">
        <label htmlFor={ratioInputId}>{en ? "Group multiplier (sub2api)" : "分组倍率（sub2api，选填）"}</label>
        <div className="cm-group-ratio-row">
          <input id={ratioInputId} className="cm-group-ratio" type="number" min=".01" max="100" step="any"
            aria-label={en ? "sub2api group multiplier" : "sub2api 分组倍率"}
            data-ol-settings-anchor="models:field:groupRatio"
            placeholder={en ? "Auto" : "自动"} value={provider.ratio}
            onChange={e => change({...provider, ratio:e.target.value})}/>
          {groupRatios.length > 0 && <span className="cm-group-ratios" role="group"
            aria-label={en ? "Group ratios from model service" : "模型服务返回的分组倍率"}>
            {groupRatios.map((group, index) => <button key={`${group.name}-${index}`} type="button"
              data-group-ratio={String(group.ratio)}
              onClick={() => change({...provider, ratio:String(group.ratio)})}>
              {`${group.name} ×${group.ratio}`}
            </button>)}
          </span>}
        </div>
      </div>
    </fieldset>
  </>;
}

export interface PriceDraft { input: string; output: string; context: string }
export type Prices = Record<string, PriceDraft>;
export function ModelTable({en, value, update, items, fetchModels, fetching, test, testing, results, prices, protocol}: {
  en: boolean; value: string; update: (next: string) => void; items: readonly DiscoveredModelEntry[];
  fetchModels: () => void; fetching: boolean; test: () => void; testing: boolean;
  results: Record<string,string>; prices: Prices; protocol?: string;
}) {
  const [query,setQuery] = useState("");
  const [typed,setTyped] = useState("");
  const [manual,setManual] = useState<string[]>([]);
  const picked = splitModelNames(value);
  const visible = [...new Set([...items.map(m => m.id),...manual,...picked])]
    .filter(name => name.toLowerCase().includes(query.toLowerCase().trim()));
  const all = visible.length > 0 && visible.every(name => picked.includes(name));
  const add = () => {
    const added = splitModelNames(typed);
    setManual([...new Set([...manual,...added])]);
    update([...new Set([...picked,...added])].join(", "));
    setQuery("");
    setTyped("");
  };
  return <>
    <h4 className="cm-sec__t">{en ? "Models" : "模型"}</h4>
    <p className="cm-sec__d">{en ? "Selected models appear in the model menu." : "这家有哪些模型、你勾了哪几个、现在能不能用。勾上的会进模型菜单。"}</p>
    <div className="cm-mtools">
      <input type="search" placeholder={en ? "Search models" : "搜模型"} aria-label={en ? "Search models" : "搜模型"}
        value={query} onChange={e => setQuery(e.target.value)}/>
      <span>{en ? "Selected " : "已选 "}{picked.length}</span>
      <button type="button" data-ol-settings-anchor="models:fetchRemote" onClick={fetchModels} disabled={fetching}>
        {fetching ? (en ? "Fetching…" : "拉取中…") : (en ? "Fetch models" : "拉取模型")}
      </button>
      <button type="button" data-ol-settings-anchor="models:test" onClick={test} disabled={!picked.length || testing}
        title={en ? "Send one request per selected model" : "每个选中的模型将实际发送一次请求"}>
        {testing ? (en ? "Testing…" : "测试中…") : (en ? "Test call" : "测试调用")}
      </button>
    </div>
    <div className="cm-mtable">
      {visible.length ? <>
        <div className="cm-mrow cm-mhead">
          <input type="checkbox" aria-label={en ? "Select all" : "全选"} checked={all}
            onChange={() => update((all ? picked.filter(x => !visible.includes(x)) : [...new Set([...picked,...visible])]).join(", "))}/>
          <span>{en ? "Model" : "模型"}</span><span>{en ? "In/M" : "输入/M"}</span><span>{en ? "Out/M" : "输出/M"}</span>
          <span>{en ? "Context" : "上下文"}</span><span>{en ? "Test" : "测试"}</span>
        </div>
        {visible.map(name => {
          const status = results[name];
          const statusKind = status === "通过" || status === "OK" ? "ok" : status === "失败" || status === "Failed" ? "err" : undefined;
          return <label key={name} className="cm-mrow">
            <input type="checkbox" checked={picked.includes(name)} onChange={() => update(toggleModelName(value,name))}/>
            <span className="cm-mrow__name" title={name}><ModelBrandMark name={name} protocol={protocol} size={15}/><span>{name}</span></span>
            <span>{prices[name]?.input || "—"}</span><span>{prices[name]?.output || "—"}</span>
            <span>{prices[name]?.context || items.find(m => m.id === name)?.reportedContext || "—"}</span>
            <span data-status={statusKind}>{status || "—"}</span>
          </label>;
        })}
      </> : <p>{en ? "Fetch models or add a model below." : query ? "没有匹配的模型" : "还没有模型。填好「接口」那一页的地址和密钥，点「拉取模型」。清单里没有的，在下面自己填。"}</p>}
      <div className="cm-addrow">
        <input type="text" className="cm-in-name" data-ol-settings-anchor="models:field:displayName"
          aria-label={en ? "Enter model names" : "自己填模型名"} maxLength={600} value={typed}
          placeholder={en ? "Model names separated by commas or semicolons" : "清单里没有？自己填名字，逗号或分号分隔一次填多个"}
          onChange={e => setTyped(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !isImeComposing(e)) {e.preventDefault(); add();} }}/>
        <button type="button" disabled={!typed.trim()} onClick={add}>{en ? "Add" : "加入"}</button>
      </div>
    </div>
  </>;
}

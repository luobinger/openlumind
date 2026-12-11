#!/usr/bin/env node
/**
 * 平台实盘漏斗账本与技能优胜劣汰同步器（零第三方依赖）。
 *
 * 解决的真实痛点：
 *   以前模型觉得「点完发布按钮没报错 = 学会了这个平台赚钱」，发出去 0 曝光或踩了违禁词限流也照样存成经验继续重复错招。
 *   本脚本按真实业务漏斗（曝光 impressions -> 点击/浏览 clicks -> 想要/私信询单 inquiries -> 成交 orders/revenue）记账，
 *   确定性判定每条样品属于「实测出单招（PROVEN_WINNER）」还是「限流/零搜索死词黑名单（BLACKLISTED）」，
 *   并幂等同步回对应平台技能的 SKILL.md 与 .openlumind-skill.json（刷新 verifiedAt）。
 *
 * 用法：
 *   1. 记录或更新一次上架样品的真实后台数据：
 *      node skill_ledger.mjs record --ledger <ledger.json> --platform xianyu --id item-01 \
 *        --title "Mac/Win PDF转Word批量离线小工具 自动发卡" --price 19.9 --kind software \
 *        --impressions 1420 --clicks 136 --inquiries 14 --orders 5 --revenue 99.5 [--hours 24] [--rejected-reason ""]
 *   2. 将优胜劣汰结论幂等写回平台技能 SKILL.md（保留人工正文，只原地替换账本区块）：
 *      node skill_ledger.mjs sync-skill --ledger <ledger.json> --skill-dir ~/.openlumind/skills/xianyu-ops
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const LEDGER_START = "<!-- OPENLUMIND_LIVE_LEDGER_START -->";
export const LEDGER_END = "<!-- OPENLUMIND_LIVE_LEDGER_END -->";

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * 对单条实盘上架记录做确定性漏斗诊断。
 */
export function classifyFunnelEntry(entry = {}) {
  const impressions = num(entry.impressions);
  const clicks = num(entry.clicks);
  const inquiries = num(entry.inquiries);
  const orders = num(entry.orders);
  const hours = num(entry.hours, 24);
  const rawRej = entry.rejectedReason === true || entry.rejectedReason === "true" ? "" : String(entry.rejectedReason || "").trim();
  const rejected = rawRej;

  if (rejected) {
    return {
      stage: "BLACKLISTED",
      reason: `触发审核驳回/限流：${rejected}`,
      nextMove: "立即将该敏感词/类目组合拉入平台技能黑名单，严禁原样重发。",
    };
  }
  if (orders >= 1 || inquiries >= 2 || (inquiries >= 1 && clicks <= 50)) {
    return {
      stage: "PROVEN_WINNER",
      reason: `真实活人掏钱/询单已跑通（曝光 ${impressions} / 浏览 ${clicks} / 询单 ${inquiries} / 成交 ${orders}）`,
      nextMove: "锁死该标题痛点词、定价与真机实拍形态；真买家谈定制立即 push_notification 喊用户收款，标准化软件/虚拟品接通自动交付。",
    };
  }
  if (hours >= 12 && impressions < 30 && inquiries === 0) {
    return {
      stage: "BLACKLISTED",
      reason: `上架满 ${hours}h 仅 ${impressions} 曝光（踩中折叠隐形限流或无人搜索的自嗨死词）`,
      nextMove: "将该标题主词移入黑名单；重新用 live_market_probe.js 抓取近 72h 新起量同行的真实搜索热词重拟标题。",
    };
  }
  if (impressions >= 200 && clicks / impressions < 0.02 && inquiries === 0) {
    return {
      stage: "HOOK_OR_PRICE_FAIL",
      reason: `曝光 ${impressions} 但点击率仅 ${((clicks / impressions) * 100).toFixed(1)}%（首图一眼假或标价偏离主力成交档）`,
      nextMove: "撤掉 AI 海报风首图，换成软件/成品真机跑起来的实拍截图或前 3 秒结果对比画面，并对齐盘面中位价。",
    };
  }
  if (clicks >= 30 && inquiries === 0) {
    return {
      stage: "OFFER_TRUST_GAP",
      reason: `已有 ${clicks} 次点进查看但 0 询单（详情页缺可信实证或交付方式含糊）`,
      nextMove: "在首段直接放真实输入->输出对比图，大白话写清能做什么、不能做什么、拍下几秒怎么拿货。",
    };
  }
  return {
    stage: "OBSERVING",
    reason: `样本观察中（${hours}h：曝光 ${impressions} / 浏览 ${clicks} / 询单 ${inquiries}）`,
    nextMove: "继续定时观察满 12~24h 再做淘汰或扩产动作，观察期内禁止盲目囤积同类未验证稿件。",
  };
}

export function upsertLedgerEntry(ledgerObj, rawEntry, nowIso = new Date().toISOString()) {
  const base = ledgerObj && typeof ledgerObj === "object" && Array.isArray(ledgerObj.entries)
    ? { version: 1, updatedAt: nowIso, entries: [...ledgerObj.entries] }
    : { version: 1, updatedAt: nowIso, entries: [] };

  const id = String(rawEntry.id || "").trim() || `${rawEntry.platform || "plat"}-${Date.now()}`;
  const clean = {
    id,
    platform: String(rawEntry.platform || "unknown").trim().toLowerCase(),
    title: String(rawEntry.title || "").replace(/\s+/g, " ").trim().slice(0, 140),
    kind: String(rawEntry.kind || "product").trim(),
    price: rawEntry.price != null && rawEntry.price !== "" ? num(rawEntry.price) : null,
    impressions: num(rawEntry.impressions),
    clicks: num(rawEntry.clicks),
    inquiries: num(rawEntry.inquiries),
    orders: num(rawEntry.orders),
    revenue: Math.round(num(rawEntry.revenue) * 100) / 100,
    hours: num(rawEntry.hours, 24),
    currency: String(rawEntry.currency || "").trim(),
    rejectedReason: (rawEntry.rejectedReason === true || rawEntry.rejectedReason === "true" ? "" : String(rawEntry.rejectedReason || "").trim()).slice(0, 160),
    updatedAt: nowIso,
  };
  const verdict = classifyFunnelEntry(clean);
  const full = { ...clean, ...verdict };

  const idx = base.entries.findIndex((e) => e && e.id === id && e.platform === clean.platform);
  if (idx >= 0) base.entries[idx] = full;
  else base.entries.push(full);
  base.updatedAt = nowIso;
  return { ledger: base, entry: full };
}

function formatLedgerPrice(entry) {
  if (entry.price == null) return "未标价";
  const cur = String(entry.currency || "").trim();
  if (cur) return `${cur}${entry.price}`;
  const usdPlats = /^(gumroad|etsy|shopify|chrome|stripe|lemonsqueezy|appstore|tiktok-us)$/i;
  return `${usdPlats.test(String(entry.platform || "")) ? "$" : "¥"}${entry.price}`;
}

export function renderSkillLedgerSection(ledgerObj, { platform = "" } = {}) {
  const wantPlat = String(platform || "").trim().toLowerCase();
  const allEntries = Array.isArray(ledgerObj?.entries) ? ledgerObj.entries : [];
  const entries = wantPlat ? allEntries.filter((e) => String(e?.platform || "").toLowerCase() === wantPlat) : allEntries;
  const winners = entries.filter((e) => e.stage === "PROVEN_WINNER");
  const black = entries.filter((e) => e.stage === "BLACKLISTED");
  const tuning = entries.filter((e) => e.stage === "HOOK_OR_PRICE_FAIL" || e.stage === "OFFER_TRUST_GAP");
  const dateStr = String(ledgerObj?.updatedAt || new Date().toISOString()).slice(0, 10);

  const scopeTag = wantPlat ? ` · ${wantPlat}` : "";
  const lines = [
    LEDGER_START,
    `## 实盘优胜劣汰账本${scopeTag}（自动更新于 ${dateStr}）`,
    "",
    "### 已验证真出单打法（优先复用）",
  ];
  if (!winners.length) {
    lines.push("- 暂无已确认询单/成交样本（新样品需拿到真实询单或成交后才可晋升至此）。");
  } else {
    for (const w of winners.slice(-8)) {
      const p = formatLedgerPrice(w);
      lines.push(`- [${w.platform} · ${w.kind} · ${p}] 「${w.title}」→ 曝光 ${w.impressions} / 浏览 ${w.clicks} / 询单 ${w.inquiries} / 成交 ${w.orders}`);
    }
  }
  lines.push("", "### 实测黑名单与死词（严禁重踩）");
  if (!black.length) {
    lines.push("- 暂无触发驳回或 12h 零曝光死词记录。");
  } else {
    for (const b of black.slice(-10)) {
      lines.push(`- [${b.platform}] 「${b.title}」→ ${b.reason}`);
    }
  }
  if (tuning.length) {
    lines.push("", "### 待调优瓶颈记录");
    for (const t of tuning.slice(-5)) {
      lines.push(`- [${t.platform}] 「${t.title}」→ ${t.reason}（改法：${t.nextMove}）`);
    }
  }
  lines.push(LEDGER_END);
  return lines.join("\n");
}

export function applyLedgerToSkillMarkdown(skillMarkdown, ledgerObj, opts = {}) {
  const src = String(skillMarkdown || "");
  const block = renderSkillLedgerSection(ledgerObj, opts);
  const sIdx = src.indexOf(LEDGER_START);
  const eIdx = src.indexOf(LEDGER_END);
  if (sIdx >= 0 && eIdx > sIdx) {
    return src.slice(0, sIdx).replace(/\s+$/, "") + "\n\n" + block + "\n" + src.slice(eIdx + LEDGER_END.length).replace(/^\s+/, "");
  }
  return src.replace(/\s+$/, "") + "\n\n" + block + "\n";
}

function atomicWrite(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, filePath);
}

function parseFlags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { out[k] = next; i++; }
      else out[k] = "true";
    } else {
      out._.push(a);
    }
  }
  return out;
}

const isDirectRun = typeof process !== "undefined" && Array.isArray(process.argv)
  && process.argv[1] && /skill_ledger\.mjs$/.test(process.argv[1].replace(/\\/g, "/"));

if (isDirectRun) {
  const flags = parseFlags(process.argv.slice(2));
  const cmd = flags._[0] || "";
  const ledgerPath = flags.ledger || "";
  if (!cmd || !ledgerPath) {
    process.stderr.write(
      "Usage:\n"
      + "  node skill_ledger.mjs record --ledger <ledger.json> --platform <name> --id <id> --title <t> [--price N] [--kind software] [--impressions N] [--clicks N] [--inquiries N] [--orders N] [--revenue N] [--hours N] [--rejected-reason text]\n"
      + "  node skill_ledger.mjs sync-skill --ledger <ledger.json> --skill-dir <~/.openlumind/skills/xxx>\n",
    );
    process.exit(1);
  }
  const existing = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : null;
  if (cmd === "record") {
    const { ledger, entry } = upsertLedgerEntry(existing, {
      id: flags.id,
      platform: flags.platform,
      title: flags.title,
      kind: flags.kind,
      price: flags.price,
      impressions: flags.impressions,
      clicks: flags.clicks,
      inquiries: flags.inquiries,
      orders: flags.orders,
      revenue: flags.revenue,
      hours: flags.hours,
      rejectedReason: flags["rejected-reason"],
    });
    atomicWrite(ledgerPath, JSON.stringify(ledger, null, 2) + "\n");
    process.stdout.write(JSON.stringify(entry, null, 2) + "\n");
    process.exit(0);
  }
  if (cmd === "sync-skill") {
    if (!existing) {
      process.stderr.write(`[ERROR] 账本不存在: ${ledgerPath}\n`);
      process.exit(1);
    }
    const skillDir = flags["skill-dir"];
    if (!skillDir || !existsSync(join(skillDir, "SKILL.md"))) {
      process.stderr.write(`[ERROR] 目标技能目录缺少 SKILL.md: ${skillDir}\n`);
      process.exit(1);
    }
    let filterPlatform = flags.platform && flags.platform !== "true" ? String(flags.platform).trim().toLowerCase() : "";
    if (!filterPlatform && Array.isArray(existing.entries)) {
      const baseSlug = skillDir.replace(/[\\/]+$/, "").split(/[\\/]/).pop().toLowerCase();
      const knownPlats = [...new Set(existing.entries.map((e) => String(e?.platform || "").toLowerCase()).filter(Boolean))];
      const matched = knownPlats.filter((p) => baseSlug === p || baseSlug.startsWith(`${p}-`) || baseSlug.endsWith(`-${p}`));
      if (matched.length === 1) filterPlatform = matched[0];
    }
    const mdPath = join(skillDir, "SKILL.md");
    const nextMd = applyLedgerToSkillMarkdown(readFileSync(mdPath, "utf8"), existing, { platform: filterPlatform });
    atomicWrite(mdPath, nextMd);
    const metaPath = join(skillDir, ".openlumind-skill.json");
    let meta = {};
    if (existsSync(metaPath)) {
      try { meta = JSON.parse(readFileSync(metaPath, "utf8")) || {}; } catch { meta = {}; }
    }
    const today = new Date().toISOString().slice(0, 10);
    meta.verifiedAt = today;
    meta.updatedAt = new Date().toISOString();
    atomicWrite(metaPath, JSON.stringify(meta, null, 2) + "\n");
    process.stdout.write(JSON.stringify({ ok: true, skillDir, verifiedAt: today, totalEntries: existing.entries?.length || 0 }) + "\n");
    process.exit(0);
  }
  process.stderr.write(`[ERROR] 未知子命令: ${cmd}\n`);
  process.exit(1);
}

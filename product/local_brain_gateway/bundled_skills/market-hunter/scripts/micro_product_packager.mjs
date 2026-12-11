#!/usr/bin/env node
/**
 * 3 分钟微商品一键封包线（Micro-Product Commercial Packager · 零第三方依赖）。
 *
 * 解决的真实痛点：
 *   普通开发者/卖家用 IDE 写好一个解决痛点的小工具（单页 HTML 工具、Node 脚本或 Python 脚本）后，
 *   卡在商业化的最后三步：① 怎么防买家花 19.9 买一份转头发群里白嫖（需要非对称离线卡密 + 免费试用 3 次体验壳）；
 *   ② 怎么让不懂命令行的 Mac / Windows 小白买家双击就能跑（需要双端免配置启动器 + 大白话 3 秒说明）；
 *   ③ 怎么批量生成 50~500 张唯一卡密直接导入闲鱼 / 发卡网自动发货（且买家压缩包里绝对不能残留签发私钥）。
 *
 * 密码学底座：
 *   采用 Node 原生 Ed25519 非对称签名（私钥仅存卖家本机 `.keys/<slug>-authority.json`，绝不进买家 `dist/` 包；
 *   买家包内仅内嵌 Ed25519 公钥，离线毫秒验签，篡改任意 1 字节卡密或把 `if (trial)` 乱改坏格式均无法伪造合法卡密）。
 *
 * 用法：
 *   node micro_product_packager.mjs pack \
 *     --entry ./invoice_extractor.html \
 *     --name "PDF发票批量转Excel离线工具" \
 *     --slug "pdf-invoice-pro" \
 *     --trial-runs 3 \
 *     --cards 20 \
 *     --days 365 \
 *     --out ./release-pkg
 */
import crypto from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";

export function b64UrlEncode(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function b64UrlDecode(str) {
  const clean = String(str || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  return Buffer.from(clean + pad, "base64");
}

/**
 * 生成或复用卖家本地 Ed25519 签发密钥对（私钥永远留在卖家 `.keys/`，严禁拷入买家交付目录）。
 */
export function ensureSellerAuthority(keyFile, productSlug) {
  if (keyFile && existsSync(keyFile)) {
    const existing = JSON.parse(readFileSync(keyFile, "utf8"));
    if (existing?.privateKeyPem && existing?.publicKeyPem) return existing;
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const authority = {
    productSlug,
    algorithm: "Ed25519",
    createdAt: new Date().toISOString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    // 同时导出 32 字节裸公钥 hex 供浏览器 WebCrypto subtle.verify 直接离线验签
    publicKeyRawHex: publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("hex"),
  };
  if (keyFile) {
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, JSON.stringify(authority, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  }
  return authority;
}

/**
 * 签发一张离线激活卡密：`OPENLUMIND-<payloadB64Url>.<ed25519SigB64Url>`
 */
export function issueActivationCard(authority, { productSlug, serial, days = 365, tier = "PRO", nowMs = Date.now() }) {
  const issuedDay = new Date(nowMs).toISOString().slice(0, 10);
  const expMs = days > 0 ? nowMs + days * 86_400_000 : 0;
  const payload = {
    p: String(productSlug),
    s: String(serial),
    t: String(tier),
    iat: issuedDay,
    exp: expMs > 0 ? Math.floor(expMs / 1000) : 0,
  };
  const payloadBytes = Buffer.from(JSON.stringify(payload), "utf8");
  const payloadPart = b64UrlEncode(payloadBytes);
  const privKey = crypto.createPrivateKey(authority.privateKeyPem);
  const sigBytes = crypto.sign(null, Buffer.from(payloadPart, "utf8"), privKey);
  const code = `OPENLUMIND-${payloadPart}.${b64UrlEncode(sigBytes)}`;
  return {
    serial: payload.s,
    code,
    productSlug: payload.p,
    tier: payload.t,
    expiresAt: expMs > 0 ? new Date(expMs).toISOString().slice(0, 10) : "lifetime",
    status: "unused",
    orderId: null,
    issuedAt: null,
  };
}

/**
 * 仅凭买家包内的 Ed25519 公钥离线校验激活卡密真伪、产品归属与有效期。
 */
export function verifyActivationCard(code, publicKeyPem, { expectedSlug = "", nowMs = Date.now() } = {}) {
  const raw = String(code || "").trim();
  if (!raw.startsWith("OPENLUMIND-")) return { valid: false, reason: "卡密格式应以 OPENLUMIND- 开头" };
  const body = raw.slice(6);
  const dot = body.indexOf(".");
  if (dot <= 0 || dot >= body.length - 1) return { valid: false, reason: "卡密结构不完整" };
  const payloadPart = body.slice(0, dot);
  const sigPart = body.slice(dot + 1);
  try {
    const pubKey = crypto.createPublicKey(publicKeyPem);
    const ok = crypto.verify(null, Buffer.from(payloadPart, "utf8"), pubKey, b64UrlDecode(sigPart));
    if (!ok) return { valid: false, reason: "卡密数字签名校验未通过（疑似篡改或伪造）" };
    const payload = JSON.parse(b64UrlDecode(payloadPart).toString("utf8"));
    if (expectedSlug && payload.p !== expectedSlug) {
      return { valid: false, reason: `该卡密属于其他工具（${payload.p}），不适用于当前工具` };
    }
    if (payload.exp && payload.exp > 0 && Math.floor(nowMs / 1000) > Number(payload.exp)) {
      return { valid: false, reason: "该卡密已过有效期" };
    }
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, reason: `卡密解析失败：${String(e?.message || e)}` };
  }
}

function buildHtmlTrialGateInjection({ productName, productSlug, trialRuns, publicKeyRawHex }) {
  const cfgJson = JSON.stringify({ productName, productSlug, trialRuns: Math.max(0, Number(trialRuns) || 0), publicKeyRawHex });
  return `<!-- OPENLUMIND_COMMERCIAL_GATE_START -->
<script>
(function(){
  var CFG = ${cfgJson};
  var KEY_LIC = "openlumind_lic_" + CFG.productSlug;
  var KEY_TRIAL = "openlumind_trial_" + CFG.productSlug;
  function b64uToBytes(s){
    var c = String(s||"").replace(/-/g,"+").replace(/_/g,"/");
    while(c.length % 4) c += "=";
    var bin = atob(c), u8 = new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function hexToBytes(h){
    var u8 = new Uint8Array(h.length/2);
    for(var i=0;i<u8.length;i++) u8[i] = parseInt(h.substr(i*2,2),16);
    return u8;
  }
  async function verifyCodeWeb(code){
    var raw = String(code||"").trim();
    if(raw.indexOf("OPENLUMIND-") !== 0) return { valid:false, reason:"卡密需以 OPENLUMIND- 开头" };
    var rest = raw.slice(6), dot = rest.indexOf(".");
    if(dot <= 0) return { valid:false, reason:"卡密缺少签名段" };
    var pPart = rest.slice(0, dot), sPart = rest.slice(dot + 1);
    try {
      var key = await crypto.subtle.importKey("raw", hexToBytes(CFG.publicKeyRawHex), { name:"Ed25519" }, false, ["verify"]);
      var ok = await crypto.subtle.verify("Ed25519", key, b64uToBytes(sPart), new TextEncoder().encode(pPart));
      if(!ok) return { valid:false, reason:"卡密签名无效" };
      var payload = JSON.parse(new TextDecoder().decode(b64uToBytes(pPart)));
      if(payload.p !== CFG.productSlug) return { valid:false, reason:"卡密产品不匹配" };
      if(payload.exp && payload.exp > 0 && Math.floor(Date.now()/1000) > payload.exp) return { valid:false, reason:"卡密已到期" };
      return { valid:true, payload:payload };
    } catch(e){ return { valid:false, reason:"当前浏览器环境验签异常: " + e.message }; }
  }
  function mountGate(rem){
    var mask = document.createElement("div");
    mask.id = "openlumind-license-gate";
    mask.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.82);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;";
    mask.innerHTML = '<div style="width:min(420px,90vw);background:#fff;color:#0f172a;border-radius:16px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.3);">'
      + '<div style="font-size:18px;font-weight:700;margin-bottom:6px;">' + CFG.productName + '</div>'
      + '<div id="openlumind-lic-msg" style="font-size:13px;color:#475569;margin-bottom:16px;">'
      + (rem > 0 ? ('免费试用剩余 <b>' + rem + '</b> 次，也可以直接填入激活码永久解锁。') : '免费试用次数已用完，请输入激活码解锁完整版：')
      + '</div>'
      + '<input id="openlumind-lic-in" placeholder="粘贴 OPENLUMIND-... 激活码" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;margin-bottom:12px;" />'
      + '<div style="display:flex;gap:10px;justify-content:flex-end;">'
      + (rem > 0 ? '<button id="openlumind-lic-trial" style="padding:8px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#f8fafc;cursor:pointer;font-size:13px;">先免费试用 1 次</button>' : '')
      + '<button id="openlumind-lic-ok" style="padding:8px 16px;border-radius:8px;border:none;background:#0f172a;color:#fff;cursor:pointer;font-size:13px;font-weight:600;">激活解锁</button>'
      + '</div></div>';
    document.body.appendChild(mask);
    var tBtn = document.getElementById("openlumind-lic-trial");
    if(tBtn) tBtn.onclick = function(){
      localStorage.setItem(KEY_TRIAL, String((Number(localStorage.getItem(KEY_TRIAL)||0)) + 1));
      mask.remove();
    };
    document.getElementById("openlumind-lic-ok").onclick = async function(){
      var code = document.getElementById("openlumind-lic-in").value;
      var res = await verifyCodeWeb(code);
      if(res.valid){ localStorage.setItem(KEY_LIC, code.trim()); mask.remove(); }
      else { var m = document.getElementById("openlumind-lic-msg"); m.style.color = "#dc2626"; m.textContent = res.reason; }
    };
  }
  window.addEventListener("DOMContentLoaded", async function(){
    var saved = localStorage.getItem(KEY_LIC);
    if(saved && (await verifyCodeWeb(saved)).valid) return;
    var used = Number(localStorage.getItem(KEY_TRIAL)||0);
    mountGate(Math.max(0, CFG.trialRuns - used));
  });
})();
</script>
<!-- OPENLUMIND_COMMERCIAL_GATE_END -->`;
}

function buildCliNodeGateRunner({ productName, productSlug, trialRuns, publicKeyPem, payloadRelFile, runnerKind }) {
  return `#!/usr/bin/env node
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUB_PEM = ${JSON.stringify(publicKeyPem)};
const SLUG = ${JSON.stringify(productSlug)};
const NAME = ${JSON.stringify(productName)};
const TRIAL_MAX = ${Math.max(0, Number(trialRuns) || 0)};
const PAYLOAD = join(HERE, ${JSON.stringify(payloadRelFile)});
const KIND = ${JSON.stringify(runnerKind)};
const STATE_FILE = process.env.OPENLUMIND_LICENSE_STATE_FILE || join(homedir(), ".openlumind-products", SLUG + ".state.json");

function b64uDec(s) {
  const c = String(s || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(c + (c.length % 4 ? "=".repeat(4 - (c.length % 4)) : ""), "base64");
}

function verify(code) {
  const raw = String(code || "").trim();
  if (!raw.startsWith("OPENLUMIND-")) return { valid: false, reason: "卡密必须以 OPENLUMIND- 开头" };
  const body = raw.slice(6), dot = body.indexOf(".");
  if (dot <= 0) return { valid: false, reason: "卡密格式不完整" };
  try {
    const pPart = body.slice(0, dot), sPart = body.slice(dot + 1);
    const ok = crypto.verify(null, Buffer.from(pPart, "utf8"), crypto.createPublicKey(PUB_PEM), b64uDec(sPart));
    if (!ok) return { valid: false, reason: "卡密签名校验未通过" };
    const p = JSON.parse(b64uDec(pPart).toString("utf8"));
    if (p.p !== SLUG) return { valid: false, reason: "卡密与当前工具不匹配" };
    if (p.exp && p.exp > 0 && Math.floor(Date.now() / 1000) > Number(p.exp)) return { valid: false, reason: "卡密已过期" };
    return { valid: true, payload: p };
  } catch (e) {
    return { valid: false, reason: e.message };
  }
}

function loadState() {
  try { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : { usedTrials: 0, code: "" }; }
  catch { return { usedTrials: 0, code: "" }; }
}

function saveState(st) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(st, null, 2) + "\\n", "utf8");
}

async function main() {
  const argv = process.argv.slice(2);
  const st = loadState();
  const envCode = process.env.OPENLUMIND_ACTIVATION_CODE || "";
  const flagIdx = argv.indexOf("--activate");
  const flagCode = flagIdx >= 0 ? (argv[flagIdx + 1] || "") : "";
  const passArgs = flagIdx >= 0 ? argv.filter((_, i) => i !== flagIdx && i !== flagIdx + 1) : argv;

  const candidate = (flagCode || envCode || st.code || "").trim();
  let activated = false;
  if (candidate) {
    const v = verify(candidate);
    if (v.valid) {
      activated = true;
      if (st.code !== candidate) { st.code = candidate; saveState(st); }
    } else if (flagCode || envCode) {
      process.stderr.write("[激活失败] " + v.reason + "\\n");
      process.exit(2);
    }
  }

  if (!activated) {
    const used = Number(st.usedTrials || 0);
    if (used < TRIAL_MAX) {
      st.usedTrials = used + 1;
      saveState(st);
      process.stderr.write("[" + NAME + "] 免费试用模式（第 " + st.usedTrials + "/" + TRIAL_MAX + " 次）\\n");
    } else if (!process.stdin.isTTY || process.env.OPENLUMIND_NON_INTERACTIVE === "1") {
      process.stderr.write("[需要激活码] 免费试用 (" + TRIAL_MAX + " 次) 已用完，请传入 --activate OPENLUMIND-... 或设置 OPENLUMIND_ACTIVATION_CODE 解锁。\\n");
      process.exit(3);
    } else {
      const code = await new Promise((r) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.question("[" + NAME + "] 免费试用已满，请粘贴激活码 (OPENLUMIND-...): ", (ans) => { rl.close(); r(ans); });
      });
      const v = verify(code);
      if (!v.valid) {
        process.stderr.write("[激活失败] " + v.reason + "\\n");
        process.exit(2);
      }
      st.code = code.trim();
      saveState(st);
    }
  }

  const bin = KIND === "python" ? (process.platform === "win32" ? "python" : "python3") : process.execPath;
  const r = spawnSync(bin, [PAYLOAD, ...passArgs], { stdio: "inherit" });
  process.exit(r.status ?? 0);
}

main();
`;
}

function buildMacLauncher(isHtml, targetRel) {
  if (isHtml) {
    return `#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
open "$DIR/${targetRel}"
`;
  }
  return `#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR" || exit 1
if command -v node >/dev/null 2>&1; then
  node "$DIR/${targetRel}" "$@"
else
  echo "未检测到 Node.js 运行环境，请先安装 Node.js (https://nodejs.org) 后双击运行。"
  read -r -p "按回车键关闭窗口..."
  exit 1
fi
`;
}

function buildWinLauncher(isHtml, targetRel) {
  const winTarget = targetRel.replace(/\//g, "\\");
  if (isHtml) {
    return `@echo off\r\nchcp 65001 >nul\r\nstart "" "%~dp0${winTarget}"\r\n`;
  }
  return `@echo off\r\nchcp 65001 >nul\r\ncd /d "%~dp0"\r\nwhere node >nul 2>nul\r\nif %errorlevel% neq 0 (\r\n  echo 未检测到 Node.js 运行环境，请先安装 Node.js ^(https://nodejs.org^) 后双击运行。\r\n  pause\r\n  exit /b 1\r\n)\r\nnode "%~dp0${winTarget}" %*\r\nif %errorlevel% neq 0 pause\r\n`;
}

function buildBuyerReadme({ productName, trialRuns, isHtml }) {
  return [
    `【${productName} — 3 秒上手说明】`,
    "",
    "1. 怎么打开：",
    "   - 苹果 Mac 电脑：直接双击「启动工具_Mac.command」（若系统提示无法打开，打开终端输入 xattr -c 空格后把整个文件夹拖进去回车即可）。",
    "   - Windows 电脑：把压缩包【先解压到桌面】，再双击「启动工具_Windows.bat」" + (isHtml ? "（或直接用 Chrome / Edge 浏览器拖入 app/index.html 打开）。" : "。"),
    "",
    `2. 试用与激活：`,
    `   - 打开即可免费试用 ${trialRuns} 次，先试过确认符合你的需求再激活。`,
    "   - 粘贴发货消息里的激活码（OPENLUMIND- 开头一整串，前后别留空格）点激活，本机直接解锁完整版，断网也能离线用。",
    "",
    "3. 常见问题：",
    "   - 所有文件均在你自己的电脑本地离线处理，不会上传任何隐私文档。",
    "   - 遇到报错直接截一张图发回聊天窗口就行，看到立刻帮你处理。",
    "",
  ].join("\n");
}

/**
 * 扫描买家交付目录，确保 0 私钥、0 `.map`、0 卖家卡密库存文件混入买家包。
 */
export function auditBuyerBundleNoLeaks(buyerDir) {
  const leaks = [];
  const walk = (d) => {
    for (const ent of readdirSync(d)) {
      const full = join(d, ent);
      const st = statSync(full);
      if (st.isDirectory()) { walk(full); continue; }
      if (/authority\.json$|cards_inventory\.json$|\.map$/i.test(ent)) {
        leaks.push(`禁止混入买家包的敏感文件: ${full}`);
        continue;
      }
      if (st.size <= 2 * 1024 * 1024) {
        const txt = readFileSync(full, "utf8");
        if (txt.includes("BEGIN PRIVATE KEY") || txt.includes("privateKeyPem")) {
          leaks.push(`检测到卖家私钥泄漏: ${full}`);
        }
      }
    }
  };
  walk(buyerDir);
  return { clean: leaks.length === 0, leaks };
}

/**
 * 一键执行微商品封包、批量离线卡密签发与防泄漏自检。
 */
export function packageMicroProduct({
  entryPath,
  productName = "效率小工具",
  productSlug = "",
  trialRuns = 3,
  cardCount = 20,
  days = 365,
  outDir,
  keyFile = "",
}) {
  const absEntry = resolve(entryPath);
  if (!existsSync(absEntry)) throw new Error(`找不到入口文件: ${absEntry}`);
  const slug = String(productSlug || basename(absEntry, extname(absEntry)))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "micro-tool";

  const rootOut = resolve(outDir || join(dirname(absEntry), "release-pkg", slug));
  const buyerDir = join(rootOut, "buyer-bundle");
  const sellerDir = join(rootOut, "seller-only");
  const appDir = join(buyerDir, "app");
  mkdirSync(appDir, { recursive: true });
  mkdirSync(sellerDir, { recursive: true });

  const authPath = keyFile ? resolve(keyFile) : join(sellerDir, `${slug}-authority.json`);
  const authority = ensureSellerAuthority(authPath, slug);

  const ext = extname(absEntry).toLowerCase();
  const isHtml = ext === ".html" || ext === ".htm";
  let launchRel = "";

  if (isHtml) {
    const rawHtml = readFileSync(absEntry, "utf8");
    const gate = buildHtmlTrialGateInjection({
      productName,
      productSlug: slug,
      trialRuns,
      publicKeyRawHex: authority.publicKeyRawHex,
    });
    const wrapped = /<\/body>/i.test(rawHtml) ? rawHtml.replace(/<\/body>/i, `${gate}\n</body>`) : `${rawHtml}\n${gate}\n`;
    writeFileSync(join(appDir, "index.html"), wrapped, "utf8");
    launchRel = "app/index.html";
  } else {
    const payloadName = `core_payload${ext || ".mjs"}`;
    copyFileSync(absEntry, join(appDir, payloadName));
    const runnerKind = ext === ".py" ? "python" : "node";
    const gateJs = buildCliNodeGateRunner({
      productName,
      productSlug: slug,
      trialRuns,
      publicKeyPem: authority.publicKeyPem,
      payloadRelFile: payloadName,
      runnerKind,
    });
    writeFileSync(join(appDir, "launcher.mjs"), gateJs, "utf8");
    launchRel = "app/launcher.mjs";
  }

  const macPath = join(buyerDir, "启动工具_Mac.command");
  const winPath = join(buyerDir, "启动工具_Windows.bat");
  writeFileSync(macPath, buildMacLauncher(isHtml, launchRel), "utf8");
  // 在 Windows NTFS 文件系统上交叉打包 Mac .command 启动器时无 POSIX 0755 位，忽略权限位异常不阻塞双端出包。
  try { chmodSync(macPath, 0o755); } catch { /* Windows host lacks POSIX mode bits */ }
  writeFileSync(winPath, buildWinLauncher(isHtml, launchRel), "utf8");
  writeFileSync(join(buyerDir, "买家3秒上手说明.txt"), buildBuyerReadme({ productName, trialRuns, isHtml }), "utf8");

  // 批量签发唯一离线卡密清单（仅存 seller-only/，直接供自动发卡器或闲鱼自动发货导入）
  const cards = [];
  const total = Math.max(1, Math.min(2000, Number(cardCount) || 20));
  for (let i = 1; i <= total; i++) {
    const serial = `${slug.toUpperCase().slice(0, 8)}-${String(i).padStart(4, "0")}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    cards.push(issueActivationCard(authority, { productSlug: slug, serial, days }));
  }
  const inventoryPath = join(sellerDir, "cards_inventory.json");
  const txtCardsPath = join(sellerDir, `cards_${total}.txt`);
  writeFileSync(inventoryPath, JSON.stringify({
    version: 1,
    productName,
    productSlug: slug,
    publicKeyPem: authority.publicKeyPem,
    totalCards: cards.length,
    cards,
  }, null, 2) + "\n", "utf8");
  writeFileSync(txtCardsPath, cards.map((c) => c.code).join("\n") + "\n", "utf8");

  // 出厂自验：1) 抽第 1 张卡密做真实公钥验签 + 1 字节篡改拒签测试；2) 扫描买家目录确认 0 私钥与敏感文件泄漏
  const selfCheckOk = verifyActivationCard(cards[0].code, authority.publicKeyPem, { expectedSlug: slug });
  if (!selfCheckOk.valid) throw new Error(`出厂卡密自验失败: ${selfCheckOk.reason}`);
  const dotIdx = cards[0].code.indexOf(".");
  const firstSigCh = cards[0].code[dotIdx + 1];
  const tampered = cards[0].code.slice(0, dotIdx + 1) + (firstSigCh === "A" ? "B" : "A") + cards[0].code.slice(dotIdx + 2);
  if (verifyActivationCard(tampered, authority.publicKeyPem, { expectedSlug: slug }).valid) {
    throw new Error("出厂防篡改自验异常：篡改后的卡密未被拦截");
  }
  const audit = auditBuyerBundleNoLeaks(buyerDir);
  if (!audit.clean) throw new Error(`买家交付包防泄漏扫描未通过:\n${audit.leaks.join("\n")}`);

  return {
    ok: true,
    productName,
    productSlug: slug,
    entryKind: isHtml ? "html" : (ext === ".py" ? "python" : "node"),
    trialRuns: Number(trialRuns),
    buyerBundleDir: buyerDir,
    macLauncher: macPath,
    winLauncher: winPath,
    sellerAuthorityPath: authPath,
    inventoryPath,
    cardsTextPath: txtCardsPath,
    cardsIssued: cards.length,
    sampleCard: cards[0].code,
    leakAuditClean: true,
  };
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
    } else out._.push(a);
  }
  return out;
}

const isDirectRun = typeof process !== "undefined" && Array.isArray(process.argv)
  && process.argv[1] && /micro_product_packager\.mjs$/.test(process.argv[1].replace(/\\/g, "/"));

if (isDirectRun) {
  const flags = parseFlags(process.argv.slice(2));
  const cmd = flags._[0] || "pack";
  if (cmd === "verify") {
    const inv = JSON.parse(readFileSync(resolve(flags.inventory), "utf8"));
    const res = verifyActivationCard(flags.code, inv.publicKeyPem, { expectedSlug: inv.productSlug });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    process.exit(res.valid ? 0 : 1);
  }
  if (!flags.entry) {
    process.stderr.write("Usage: node micro_product_packager.mjs pack --entry <tool.html|tool.mjs|tool.py> --name <标题> [--slug xxx] [--trial-runs 3] [--cards 50] [--days 365] [--out ./release-pkg]\n");
    process.exit(1);
  }
  const report = packageMicroProduct({
    entryPath: flags.entry,
    productName: flags.name || "离线效率工具",
    productSlug: flags.slug || "",
    trialRuns: flags["trial-runs"] != null ? Number(flags["trial-runs"]) : 3,
    cardCount: flags.cards != null ? Number(flags.cards) : 20,
    days: flags.days != null ? Number(flags.days) : 365,
    outDir: flags.out || "",
    keyFile: flags["key-file"] || "",
  });
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}

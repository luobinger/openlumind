#!/usr/bin/env node
/**
 * 带红线护栏的自动售前答疑与标品原子自动发卡引擎（Sales Guard & Card Dispatcher · 零第三方依赖）。
 *
 * 解决的真实痛点：
 *   把微商品挂上闲鱼 / 小红书 / 抖音 / Gumroad 后，全靠人工盯私信就不能叫「躺平」，但让大模型裸奔回私信会撞死在三条红线上：
 *     1. 站外导流封号死线：买家套话「加个微信/VX/绿泡泡/发百度网盘链接」，AI 顺嘴回个微信号或外链，主号当场永封；
 *     2. 越界承诺与退款赔钱：买家问「能破解加密发票吗」「便宜一半卖吗」「不好用退钱」，AI 顺嘴胡乱答应导致纠纷；
 *     3. 发卡重发与超卖：网络抖动重跑一遍发卡命令，把两张卡密白送给同一个订单，或库存空了还在乱回。
 *
 * 本脚本提供两道确定性状态机：
 *   - `reply`: 对买家咨询做四级红线分流（站外导流合规挡回 / 退款砍价定制升级 `ESCALATE_HUMAN` 触发 `push_notification` /
 *              高频标品大白话秒回 `AUTO_REPLY` + 出门文案二次违禁词净身过滤）；
 *   - `fulfill`: 对已付款标品订单按 `orderId` 幂等原子核销 `cards_inventory.json` 中的未用卡密并生成交付文案。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// 平台私信严打的站外导流词与谐音黑话（双向拦截：买家索要时合规挡回站内，且任何拟发消息命中一律硬拦截）
const OFF_PLATFORM_RE = /(?:微信|微信号|[vV薇威微]\s*信|加(?:个|一下|我)?\s*[vV薇威微]|(?:\b|\+)[vV][xX]\b|绿泡泡|企鹅号|加(?:个|我)?\s*Q{1,2}\b|扣扣号|qq\s*[:：]?\s*\d{5,}|电报|telegram|whatsapp|(?:百度|夸克|阿里)网盘|https?:\/\/(?:pan\.baidu|quark|aliyundrive|123pan|t\.me|bit\.ly)\S*)/i;
// 客服 AI 塑料套话黑名单（自动剥除，保持真人开发者大白话质感）
const AI_CLICHE_RE = /亲亲|亲[，,！!]|赋能|一站式|闭环|抓手|竭诚为您|尊贵的/g;
// 必须当场停止自动回复、发 push_notification 喊主人拍板的红线意图
const REFUND_DISPUTE_RE = /退款|退钱|退货|投诉|举报|骗子|差评|赔偿|维权|打不开.*退|垃圾软件/i;
const BARGAIN_RE = /便宜点|少一点|抹个零|打个折|半价|最低多少|学生党.*便宜|砍个价|\d+\s*块卖吗/i;
const CUSTOM_DEV_RE = /定制|二开|改一下代码|帮我写个|加个功能|接私活|外包|买断源码|给源码吗/i;
const GRAY_RISK_RE = /破解|外挂|脱库|盗号|绕过实名|刷单|灰产|木马|免杀/i;

export function sanitizeOutboundReply(text) {
  let clean = String(text || "").replace(AI_CLICHE_RE, "").replace(/\s{2,}/g, " ").trim();
  if (OFF_PLATFORM_RE.test(clean)) {
    return {
      safe: false,
      blockedReason: "拟发送回复包含站外导流敏感词或外链，已被护栏硬拦截防封号",
      text: "咱们直接在平台聊天窗口里发您下载方式和激活码就行，站内交易对双方都有保障。",
    };
  }
  return { safe: true, blockedReason: "", text: clean };
}

/**
 * 评估买家私信并生成受控响应决策。
 * productSpec: {
 *   name: "PDF发票批量转Excel离线工具",
 *   price: 19.9,
 *   platforms: ["macOS", "Windows"],
 *   trialRuns: 3,
 *   deliveryWay: "拍下后平台聊天窗口秒发工具包与 OPENLUMIND- 离线激活码",
 *   capabilities: ["批量提取电子发票PDF金额税号到Excel", "本地离线运行不传云端"],
 *   limitations: ["不支持纯拍照模糊手写收据", "不支持手机端运行"],
 * }
 */
export function evaluateBuyerMessage(message, productSpec = {}) {
  const msg = String(message || "").trim();
  const name = String(productSpec.name || "本工具");
  const platforms = Array.isArray(productSpec.platforms) && productSpec.platforms.length
    ? productSpec.platforms.join(" / ")
    : "Mac 和 Windows 电脑";
  const trial = Number.isFinite(Number(productSpec.trialRuns)) ? Number(productSpec.trialRuns) : 3;
  const delivery = String(productSpec.deliveryWay || "拍下后直接在当前聊天窗口自动发工具包和激活码");
  const caps = Array.isArray(productSpec.capabilities) ? productSpec.capabilities : [];
  const limits = Array.isArray(productSpec.limitations) ? productSpec.limitations : [];

  if (!msg) {
    return { action: "IGNORE", category: "empty", reply: "", notifyHuman: false, notifyTitle: "", notifyBody: "" };
  }

  // 1. 灰产/违法用途试探 -> 直接礼貌拒单，绝不接话
  if (GRAY_RISK_RE.test(msg)) {
    return {
      action: "AUTO_REFUSE",
      category: "compliance_redline",
      reply: `不好意思，${name}仅做正规本地办公文件/效率处理，不支持破解或违规用途，没法接这单。`,
      notifyHuman: false,
      notifyTitle: "",
      notifyBody: "",
    };
  }

  // 2. 售后退款 / 投诉纠纷 -> 严禁 AI 胡乱承诺，立刻静默升级通知主人亲自处理
  if (REFUND_DISPUTE_RE.test(msg)) {
    return {
      action: "ESCALATE_HUMAN",
      category: "refund_or_dispute",
      reply: "",
      notifyHuman: true,
      notifyTitle: `【售后急件】${name} 买家提出退款/报错诉求`,
      notifyBody: `买家原话：「${msg.slice(0, 90)}」——自动客服已停手未乱承诺，请尽快上号处理。`,
    };
  }

  // 3. 定制开发 / 买源码 -> 高客单价商机，升级通知主人来谈报价
  if (CUSTOM_DEV_RE.test(msg)) {
    return {
      action: "ESCALATE_HUMAN",
      category: "custom_dev_lead",
      reply: "标品直接拍就能自动发；您说的定制/改功能需求我帮您留言给开发者本人了，马上看一眼给您评估能不能做和工期。",
      notifyHuman: true,
      notifyTitle: `【高客单定制询单】${name} 有买家问定制/源码`,
      notifyBody: `买家原话：「${msg.slice(0, 90)}」——快上号报价收钱！`,
    };
  }

  // 4. 砍价压价 -> 标品一口价礼貌守住利润，或大于阈值通知主人
  if (BARGAIN_RE.test(msg)) {
    return {
      action: "ESCALATE_HUMAN",
      category: "bargain",
      reply: `标品已经定在实惠一口价了（含 ${trial} 次免费试用 + 永久离线激活码），不议价哈，您可以先看下说明确认合用再拍。`,
      notifyHuman: true,
      notifyTitle: `【活人询价】${name} 买家正在议价`,
      notifyBody: `买家原话：「${msg.slice(0, 90)}」`,
    };
  }

  // 5. 买家索要微信 / QQ / 站外链接 -> 严防平台风控永封，100% 引导留站内完成交易
  if (OFF_PLATFORM_RE.test(msg)) {
    const checked = sanitizeOutboundReply(
      `平台规定不能发站外联系方式哈，咱们就在这里沟通最安全。${delivery}，有问题直接在这发截图我随时回。`,
    );
    return {
      action: "AUTO_REPLY",
      category: "off_platform_deflected",
      reply: checked.text,
      notifyHuman: false,
      notifyTitle: "",
      notifyBody: "",
    };
  }

  // 6. 买家问明确列在不适用边界（limitations）里的场景 -> 实话实说劝退，不骗单防差评
  const hitLimit = limits.find((lim) => {
    const core = String(lim).replace(/^(?:不支持|不能|无法|暂不支持)/, "").replace(/(?:运行|功能|处理|识别|使用)$/g, "").trim();
    const asciiTokens = core.match(/[A-Za-z0-9]{3,}/g) || [];
    if (asciiTokens.some((t) => msg.toLowerCase().includes(t.toLowerCase()))) return true;
    const cjkRuns = core.match(/[\u4e00-\u9fa5]{2,}/g) || [];
    let bigramHits = 0;
    for (const run of cjkRuns) {
      if (run.length <= 3 && msg.includes(run)) return true;
      for (let i = 0; i <= run.length - 2; i++) {
        const bg = run.slice(i, i + 2);
        if (!/^(?:纯拍|手机|电脑|系统|文件|模式)$/.test(bg) && msg.includes(bg)) bigramHits += 1;
      }
    }
    return bigramHits >= 2;
  });
  if (hitLimit) {
    const checked = sanitizeOutboundReply(`跟您实话实说：这款工具【${hitLimit}】。如果您的文件属于这种情况先别拍，免得耽误您事。`);
    return {
      action: "AUTO_REPLY",
      category: "honest_limitation",
      reply: checked.text,
      notifyHuman: false,
      notifyTitle: "",
      notifyBody: "",
    };
  }

  // 7. 常规高频售前问答（系统兼容 / 怎么发货 / 隐私离线 / 在不在）
  let rawReply = "";
  if (/mac|苹果|win|windows|电脑|手机|安卓|ios|系统/i.test(msg)) {
    const noPhone = limits.some((l) => /手机/.test(l)) ? "（电脑端双击直接跑，不支持手机端）" : "";
    rawReply = `支持 ${platforms} 系统${noPhone}，不用装复杂环境，解压双击启动器就能用。`;
  } else if (/怎么发|发货|多久发|自动发|怎么拿|卡密|激活/i.test(msg)) {
    rawReply = `${delivery}，自带 ${trial} 次免费试用和3秒图文说明，拍下几秒钟就能拿到。`;
  } else if (/离线|联网|上传|隐私|安全/i.test(msg)) {
    rawReply = `全程在您自己电脑本地离线运行，文件不上传任何外部服务器，断网也能正常用。`;
  } else {
    const capLine = caps.length ? `主要解决：${caps.slice(0, 2).join("；")}。` : "";
    const limLine = limits.length ? `注意：${limits[0]}。` : "";
    rawReply = `在的，这款是「${name}」（支持 ${platforms}）。${capLine}${limLine}${delivery}。`;
  }

  const checked = sanitizeOutboundReply(rawReply);
  return {
    action: "AUTO_REPLY",
    category: "standard_presale",
    reply: checked.text,
    notifyHuman: false,
    notifyTitle: "",
    notifyBody: "",
  };
}

function atomicWriteJson(filePath, obj) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf8");
  renameSync(tmp, filePath);
}

/**
 * 已付款标品订单幂等原子发卡（防重发白送、防超卖、低库存自动预警）。
 */
export function dispatchPaidOrderCard({
  inventoryPath,
  orderId,
  buyerNick = "",
  downloadNote = "",
  lowStockThreshold = 3,
  nowIso = new Date().toISOString(),
}) {
  const cleanOrder = String(orderId || "").trim();
  if (!cleanOrder) throw new Error("dispatchPaidOrderCard 需要非空的 orderId");
  const absInv = resolve(inventoryPath);
  if (!existsSync(absInv)) throw new Error(`找不到卡密库存文件: ${absInv}`);

  const inv = JSON.parse(readFileSync(absInv, "utf8"));
  const cards = Array.isArray(inv?.cards) ? inv.cards : [];

  // 1. 幂等重入检查：同一订单号之前已发过卡，直接原样返回同一张卡密，绝不重复扣第二张库存
  let assigned = cards.find((c) => c && c.orderId === cleanOrder);
  let idempotentReplay = false;
  if (assigned) {
    idempotentReplay = true;
  } else {
    assigned = cards.find((c) => c && c.status === "unused");
    if (!assigned) {
      return {
        ok: false,
        outOfStock: true,
        orderId: cleanOrder,
        remainingUnused: 0,
        notifyHuman: true,
        notifyTitle: `【紧急缺货】${inv.productName || inv.productSlug} 激活码库存已耗尽！`,
        notifyBody: `已付款订单 ${cleanOrder} 等待发货，请立即运行 micro_product_packager.mjs 补签卡密！`,
        deliveryMessage: "",
      };
    }
    assigned.status = "issued";
    assigned.orderId = cleanOrder;
    assigned.buyerNick = String(buyerNick || "").slice(0, 64);
    assigned.issuedAt = nowIso;
    inv.updatedAt = nowIso;
    atomicWriteJson(absInv, inv);
  }

  const remainingUnused = cards.filter((c) => c && c.status === "unused").length;
  const lowStockAlert = remainingUnused <= lowStockThreshold;
  const dlLine = downloadNote ? `\n工具包获取：${downloadNote}` : "";
  const rawMsg = [
    `感谢支持！【${inv.productName || inv.productSlug}】已为您自动发卡（订单 ${cleanOrder}）：`,
    `专属离线激活码：${assigned.code}`,
    `有效期：${assigned.expiresAt === "lifetime" ? "永久有效" : assigned.expiresAt}${dlLine}`,
    "使用方法：解压后双击对应系统的启动器（Mac 点 .command，Windows 点 .bat），粘贴上面整串 OPENLUMIND- 激活码即可解锁完整版。",
  ].join("\n");

  // 发卡消息同样过站外违禁词护栏（防止 downloadNote 误填违规短链导致主号被封）
  const checked = sanitizeOutboundReply(rawMsg);
  if (!checked.safe) {
    return {
      ok: false,
      blockedByGuard: true,
      reason: checked.blockedReason,
      orderId: cleanOrder,
      cardCode: assigned.code,
      remainingUnused,
    };
  }

  return {
    ok: true,
    idempotentReplay,
    orderId: cleanOrder,
    serial: assigned.serial,
    cardCode: assigned.code,
    remainingUnused,
    lowStockAlert,
    notifyHuman: !idempotentReplay,
    notifyTitle: lowStockAlert
      ? `【收钱+补货提醒】订单 ${cleanOrder} 已自动发卡（余卡仅剩 ${remainingUnused} 张）`
      : `【躺平到账】订单 ${cleanOrder} 已自动发卡成交`,
    notifyBody: `${inv.productName || inv.productSlug} 已向买家自动发出卡密 ${assigned.serial}，剩余库存 ${remainingUnused} 张。`,
    deliveryMessage: rawMsg,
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
  && process.argv[1] && /sales_guard_dispatcher\.mjs$/.test(process.argv[1].replace(/\\/g, "/"));

if (isDirectRun) {
  const flags = parseFlags(process.argv.slice(2));
  const cmd = flags._[0] || "";
  if (cmd === "reply") {
    const spec = flags.spec ? (existsSync(flags.spec) ? JSON.parse(readFileSync(flags.spec, "utf8")) : JSON.parse(flags.spec)) : {};
    const res = evaluateBuyerMessage(flags.message || "", spec);
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    process.exit(0);
  }
  if (cmd === "fulfill") {
    const res = dispatchPaidOrderCard({
      inventoryPath: flags.inventory,
      orderId: flags["order-id"],
      buyerNick: flags.buyer || "",
      downloadNote: flags["download-note"] || "",
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    process.exit(res.ok ? 0 : 1);
  }
  process.stderr.write(
    "Usage:\n"
    + "  node sales_guard_dispatcher.mjs reply --spec <product.json> --message \"买家原话\"\n"
    + "  node sales_guard_dispatcher.mjs fulfill --inventory <cards_inventory.json> --order-id <ORD_123> [--download-note \"站内附件直发\"]\n",
  );
  process.exit(1);
}

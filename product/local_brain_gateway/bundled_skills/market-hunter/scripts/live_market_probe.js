#!/usr/bin/env node
/**
 * 零风控数据包级实时盘面嗅探与供需精算器（浏览器页内 + Node CLI 双栖，零第三方依赖）。
 *
 * 解决的真实痛点：
 *   1. 模型凭 1~2 年前的旧语料或营销号二手水文装懂「闲鱼/抖音/小红书/Gumroad 怎么赚钱」；
 *   2. 普通浏览器 Agent 慢吞吞滚屏截十几张图只看得到表面 4 个封面，看不见底层响应包里的发布时间、想要数、粉丝基数与真实求购密度；
 *   3. 高频并发爬虫直接触发平台风控封用户主号——本工具只在隔离浏览器正常打开 1 页时无侵入读取页面自己收到的 JSON/JSONP 流与已渲染 DOM。
 *
 * 用法：
 *   - 输出可传给 browser(action="init_script", script=...) 的预挂钩子脚本（跨导航保留首屏包）：
 *       node live_market_probe.js --print-install
 *   - 输出页面加载后可传给 browser(action="eval", script=...) 的一键收割+精算脚本：
 *       node live_market_probe.js --print-harvest
 *   - 对本地保存的抓包/响应/样本 JSON 文件（或 --stdin）执行确定性供需肥瘦精算：
 *       node live_market_probe.js --analyze <raw-or-samples.json> [--now <unix_ms>]
 */

/* eslint-disable no-var */

function createProbeCore() {
  var BUY_INTENT_RE = /(怎么买|求链接|多少钱|怎么卖|求购|急求|能做吗|接单吗|在哪买|哪里下|求同款|怎么收费|发我|私我|链接呢|how much|where to buy|link please|need this|take my money|pricing)/i;
  var PAIN_GAP_RE = /(不好用|太贵|骗人|封了|失效|报错|卡死|麻烦|有没有自动|要是能|求推荐|避雷|broken|too expensive|stopped working|wish there was|alternative to)/i;
  var WALL_TEXT_RE = /(扫码登录|请先登录|滑动验证|拖动下方滑块|安全验证|访问过于频繁|验证码|Sign in to continue|Verify you are human| unusual traffic)/i;

  function parseHumanCount(val) {
    if (typeof val === "number") return Number.isFinite(val) ? val : 0;
    if (val == null) return 0;
    var s = String(val).trim().replace(/,/g, "");
    if (!s) return 0;
    var m = s.match(/(-?\d+(?:\.\d+)?)\s*(万|w|W|千|k|K|亿)?/);
    if (!m) return 0;
    var n = parseFloat(m[1]);
    if (!Number.isFinite(n)) return 0;
    var unit = m[2] || "";
    if (unit === "万" || unit === "w" || unit === "W") n *= 10000;
    else if (unit === "千" || unit === "k" || unit === "K") n *= 1000;
    else if (unit === "亿") n *= 100000000;
    return n >= 0 ? n : 0;
  }

  function parsePriceValue(raw) {
    if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? raw : null;
    if (Array.isArray(raw)) {
      var joined = raw.map(function (x) {
        return x && typeof x === "object" ? String(x.text || x.value || "") : String(x || "");
      }).join("");
      return parsePriceValue(joined);
    }
    if (raw && typeof raw === "object") {
      var cand = raw.price != null ? raw.price : (raw.amount != null ? raw.amount : (raw.cent != null ? Number(raw.cent) / 100 : raw.text));
      return parsePriceValue(cand);
    }
    var s = String(raw || "").trim().replace(/,/g, "");
    if (!s) return null;
    if (/^(免费|0元|free)$/i.test(s)) return 0;
    var currency = s.match(/(?:[¥￥$€£]|USD|CNY|RMB)\s*(\d+(?:\.\d+)?)/i) || s.match(/(\d+(?:\.\d+)?)\s*(?:元|块|刀)/);
    if (currency) return parseFloat(currency[1]);
    if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
    return null;
  }

  function parseTimestampMs(raw, nowMs) {
    var now = Number(nowMs) || Date.now();
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      if (raw > 1e12 && raw < now + 86400000 * 30) return raw;
      if (raw > 1e9 && raw < 1e11) return raw * 1000;
    }
    var s = String(raw || "").trim();
    if (!s) return 0;
    if (/^\d{13}$/.test(s)) return parseInt(s, 10);
    if (/^\d{10}$/.test(s)) return parseInt(s, 10) * 1000;
    if (/刚刚|just now/i.test(s)) return now - 60000;
    if (/昨天|yesterday/i.test(s)) return now - 86400000;
    if (/前天/i.test(s)) return now - 2 * 86400000;
    var rel = s.match(/(\d+)\s*(分钟|分|小时|天|周|个月|月|年|mins?|minutes?|hrs?|hours?|days?|wks?|weeks?|mos?|months?|yrs?|years?)\s*(?:前|ago)/i)
      || s.match(/^(\d+)\s*(m|min|mins|h|hr|hrs|d|w|wk|mo|yr)$/i);
    if (rel) {
      var v = parseInt(rel[1], 10);
      var u = rel[2].toLowerCase();
      var mult = 0;
      if (u === "分钟" || u === "分" || u === "m" || u.indexOf("min") === 0) mult = 60000;
      else if (u === "小时" || u === "h" || u.indexOf("hr") === 0 || u.indexOf("hour") === 0) mult = 3600000;
      else if (u === "天" || u === "d" || u.indexOf("day") === 0) mult = 86400000;
      else if (u === "周" || u === "w" || u.indexOf("wk") === 0 || u.indexOf("week") === 0) mult = 7 * 86400000;
      else if (u === "个月" || u === "月" || u.indexOf("mo") === 0) mult = 30 * 86400000;
      else if (u === "年" || u.indexOf("yr") === 0 || u.indexOf("year") === 0) mult = 365 * 86400000;
      if (mult > 0) return now - v * mult;
    }
    var cnFull = s.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (cnFull) {
      var isoFull = cnFull[1] + "-" + String(cnFull[2]).padStart(2, "0") + "-" + String(cnFull[3]).padStart(2, "0")
        + (cnFull[4] ? "T" + (cnFull[4].length === 5 ? cnFull[4] + ":00" : cnFull[4]) + "Z" : "T00:00:00Z");
      var pFull = Date.parse(isoFull);
      if (Number.isFinite(pFull)) return pFull;
    }
    var cnShort = s.match(/(?:^|\D)(\d{1,2})\s*月\s*(\d{1,2})\s*日/) || s.match(/^(\d{1,2})-(\d{1,2})$/);
    if (cnShort) {
      var yr = new Date(now).getUTCFullYear();
      var mm = String(cnShort[1]).padStart(2, "0");
      var dd = String(cnShort[2]).padStart(2, "0");
      var candMs = Date.parse(yr + "-" + mm + "-" + dd + "T00:00:00Z");
      if (Number.isFinite(candMs) && candMs > now + 2 * 86400000) {
        candMs = Date.parse((yr - 1) + "-" + mm + "-" + dd + "T00:00:00Z");
      }
      if (Number.isFinite(candMs)) return candMs;
    }
    var parsed = Date.parse(s);
    return Number.isFinite(parsed) && parsed > 946684800000 ? parsed : 0;
  }

  function unwrapJsonOrJsonp(rawText) {
    if (rawText && typeof rawText === "object") return rawText;
    var s = String(rawText || "").trim();
    if (!s) return null;
    try { return JSON.parse(s); } catch (_e) {}
    var p = s.match(/^[a-zA-Z_$][\w$.]*\s*\(([\s\S]*)\)\s*;?$/);
    if (p) {
      try { return JSON.parse(p[1]); } catch (_e2) {}
    }
    return null;
  }

  function extractFromNode(node, bucket, commentsBucket, nowMs, depth) {
    if (!node || depth > 11 || bucket.length >= 240) return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) extractFromNode(node[i], bucket, commentsBucket, nowMs, depth + 1);
      return;
    }
    if (typeof node !== "object") return;

    // 1) 评论 / 求购留言行识别
    var cText = node.content || node.comment_text || (node.cid && node.text ? node.text : "");
    if (typeof cText === "string" && cText.length >= 3 && cText.length <= 400 && (node.cid || node.comment_id || node.reply_id || node.digg_count != null)) {
      commentsBucket.push(cText.trim());
    }

    // 2) 闲鱼 (Goofish / mtop) 嵌套结构
    var xyEx = node.item && node.item.main && node.item.main.exContent ? node.item.main.exContent : (node.exContent || null);
    if (xyEx && (xyEx.title || xyEx.price != null)) {
      var xyArgs = (node.item && node.item.main && node.item.main.clickParam && node.item.main.clickParam.args) || node.args || {};
      var xyPrice = parsePriceValue(xyEx.price != null ? xyEx.price : xyArgs.price);
      var xyWant = parseHumanCount(xyEx.want || xyArgs.wantNum || xyEx.wantCnt || 0);
      var xyTs = parseTimestampMs(xyArgs.publishTime || xyEx.publishTime || xyEx.gmtCreate, nowMs);
      bucket.push({
        source: "payload:xianyu",
        id: String(xyEx.itemId || xyArgs.id || xyArgs.item_id || ""),
        title: String(xyEx.title || "").replace(/\s+/g, " ").trim(),
        price: xyPrice,
        demand: xyWant,
        demandKind: "want",
        comments: 0,
        followers: 0,
        seller: String((xyEx.detailParams && xyEx.detailParams.userNick) || xyEx.userNick || ""),
        publishedAtMs: xyTs,
      });
      return;
    }

    // 3) 抖音 / TikTok aweme 结构
    var aw = node.aweme_info || ((node.aweme_id || node.statistics) && node.desc != null ? node : null);
    if (aw && aw.statistics) {
      var st = aw.statistics || {};
      var au = aw.author || {};
      var likes = parseHumanCount(st.digg_count || st.like_count || 0);
      var cmts = parseHumanCount(st.comment_count || 0);
      var collects = parseHumanCount(st.collect_count || 0);
      var fans = parseHumanCount(au.follower_count || au.mplatform_followers_count || 0);
      var hasAnchor = !!(aw.anchor_info || (Array.isArray(aw.promotions) && aw.promotions.length) || aw.commerce_info);
      bucket.push({
        source: "payload:short-video",
        id: String(aw.aweme_id || aw.id || ""),
        title: String(aw.desc || aw.item_title || "").replace(/\s+/g, " ").trim(),
        price: parsePriceValue(aw.price),
        demand: likes + collects * 2 + cmts * 3,
        demandKind: "engagement",
        likes: likes,
        collects: collects,
        comments: cmts,
        followers: fans,
        hasMonetizationHook: hasAnchor,
        seller: String(au.nickname || au.unique_id || ""),
        publishedAtMs: parseTimestampMs(aw.create_time, nowMs),
      });
      return;
    }

    // 4) 小红书 note_card / 通用电商 & SaaS 商品卡片对象（Gumroad / Etsy / Chrome Store / Shopify / 淘宝）
    var nc = node.note_card || null;
    if (nc && (nc.display_title || nc.interact_info)) {
      var ii = nc.interact_info || {};
      var nLikes = parseHumanCount(ii.liked_count || 0);
      var nCol = parseHumanCount(ii.collected_count || 0);
      var nCmt = parseHumanCount(ii.comment_count || 0);
      bucket.push({
        source: "payload:note",
        id: String(node.id || nc.note_id || ""),
        title: String(nc.display_title || nc.title || "").replace(/\s+/g, " ").trim(),
        price: null,
        demand: nLikes + nCol * 2 + nCmt * 3,
        demandKind: "engagement",
        likes: nLikes,
        collects: nCol,
        comments: nCmt,
        followers: 0,
        seller: String((nc.user && (nc.user.nickname || nc.user.nick_name)) || ""),
        publishedAtMs: parseTimestampMs(nc.time || node.timestamp, nowMs),
      });
      return;
    }

    var rawTitle = node.title || node.name || node.subject || node.product_title;
    var hasMarketSignal = node.price != null || node.price_cents != null || node.wantCnt != null
      || node.sales != null || node.sold != null || node.sold_count != null || node.rating_count != null
      || node.reviews_count != null || node.users_count != null;
    if (typeof rawTitle === "string" && rawTitle.trim().length >= 4 && rawTitle.trim().length <= 220 && hasMarketSignal) {
      var pVal = node.price_cents != null ? parsePriceValue(Number(node.price_cents) / 100) : parsePriceValue(node.price);
      var dVal = parseHumanCount(
        node.wantCnt != null ? node.wantCnt
          : (node.sales != null ? node.sales
            : (node.sold != null ? node.sold
              : (node.sold_count != null ? node.sold_count
                : (node.reviews_count != null ? node.reviews_count : (node.rating_count || node.users_count || 0))))),
      );
      var tsVal = parseTimestampMs(node.publishTime || node.published_at || node.created_at || node.updated_at || node.ctime, nowMs);
      bucket.push({
        source: String(node.source || "payload:generic"),
        id: String(node.id || node.item_id || node.product_id || ""),
        title: rawTitle.replace(/\s+/g, " ").trim(),
        price: pVal,
        demand: node.demand != null ? parseHumanCount(node.demand) : dVal,
        demandKind: String(node.demandKind || "sales_or_wants"),
        comments: parseHumanCount(node.comments || node.comment_count || 0),
        followers: parseHumanCount(node.followers || node.follower_count || 0),
        hasMonetizationHook: !!node.hasMonetizationHook,
        seller: String(node.seller || node.shop_name || node.author_name || ""),
        publishedAtMs: node.publishedAtMs != null ? Number(node.publishedAtMs) : tsVal,
      });
      return;
    }

    var keys = Object.keys(node);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (key === "style" || key === "svg" || key === "className") continue;
      extractFromNode(node[key], bucket, commentsBucket, nowMs, depth + 1);
    }
  }

  function dedupeSamples(list, nowMs) {
    var now = Number(nowMs) || Date.now();
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !it.title) continue;
      var key = (it.id ? "id:" + it.id : "t:" + it.title.slice(0, 60).toLowerCase() + ":" + String(it.price));
      if (seen[key]) continue;
      seen[key] = true;
      var ageHours = it.publishedAtMs > 0 && it.publishedAtMs <= now + 3600000
        ? Math.max(0, Math.round(((now - it.publishedAtMs) / 3600000) * 10) / 10)
        : null;
      out.push({
        source: it.source || "unknown",
        id: it.id || "",
        title: it.title.slice(0, 140),
        price: typeof it.price === "number" && Number.isFinite(it.price) ? Math.round(it.price * 100) / 100 : null,
        demand: Math.round(Number(it.demand) || 0),
        demandKind: it.demandKind || "signal",
        comments: Math.round(Number(it.comments) || 0),
        followers: Math.round(Number(it.followers) || 0),
        hasMonetizationHook: !!it.hasMonetizationHook,
        seller: String(it.seller || "").slice(0, 48),
        ageHours: ageHours,
      });
    }
    return out;
  }

  function quantile(sortedNums, q) {
    if (!sortedNums.length) return null;
    var pos = (sortedNums.length - 1) * q;
    var base = Math.floor(pos);
    var rest = pos - base;
    var next = sortedNums[base + 1] !== undefined ? sortedNums[base + 1] : sortedNums[base];
    return Math.round((sortedNums[base] + rest * (next - sortedNums[base])) * 100) / 100;
  }

  function analyzeMarketSamples(input, opts) {
    var options = opts || {};
    var nowMs = Number(options.nowMs) || Date.now();
    var rawSamples = [];
    var rawComments = Array.isArray(options.comments) ? options.comments.slice() : [];
    var pageText = String(options.pageText || "");

    if (Array.isArray(input)) {
      for (var i = 0; i < input.length; i++) {
        var row = input[i];
        if (row && typeof row === "object" && typeof row.title === "string" && (row.demand != null || row.price != null || row.ageHours != null)) {
          var ts = row.publishedAtMs != null ? Number(row.publishedAtMs) : (row.ageHours != null ? nowMs - Number(row.ageHours) * 3600000 : 0);
          rawSamples.push({
            source: row.source || "direct",
            id: String(row.id || ""),
            title: row.title,
            price: parsePriceValue(row.price),
            demand: parseHumanCount(row.demand),
            demandKind: row.demandKind || "signal",
            comments: parseHumanCount(row.comments || 0),
            followers: parseHumanCount(row.followers || 0),
            hasMonetizationHook: !!row.hasMonetizationHook,
            seller: row.seller || "",
            publishedAtMs: ts,
          });
        } else {
          extractFromNode(unwrapJsonOrJsonp(row), rawSamples, rawComments, nowMs, 0);
        }
      }
    } else if (input && typeof input === "object") {
      if (Array.isArray(input.samples)) return analyzeMarketSamples(input.samples, { nowMs: nowMs, comments: (input.comments || []).concat(rawComments), pageText: input.pageText || pageText });
      extractFromNode(input, rawSamples, rawComments, nowMs, 0);
    }

    var samples = dedupeSamples(rawSamples, nowMs);
    var wallDetected = WALL_TEXT_RE.test(pageText);

    if (!samples.length) {
      return {
        verdict: wallDetected ? "LOGIN_OR_CAPTCHA_WALL" : "NO_SAMPLES",
        sampleCount: 0,
        loginOrCaptchaDetected: wallDetected,
        actionAdvice: wallDetected
          ? "当前公开页被登录墙或滑块验证码拦截，未拿到真实盘面数据；如实告知用户边界，或申请在用户已登录会话中低频查看一页，严禁凭旧记忆瞎编行情。"
          : "未抽到结构化商品/内容样本；检查页面是否已完成搜索加载，或换精准痛点搜词重探。",
      };
    }

    var prices = samples.map(function (s) { return s.price; }).filter(function (p) { return typeof p === "number" && p > 0; }).sort(function (a, b) { return a - b; });
    var demands = samples.map(function (s) { return s.demand; }).sort(function (a, b) { return a - b; });
    var fresh72h = samples.filter(function (s) { return s.ageHours != null && s.ageHours <= 72; });
    var fresh7d = samples.filter(function (s) { return s.ageHours != null && s.ageHours <= 168; });
    var datedCount = samples.filter(function (s) { return s.ageHours != null; }).length;
    var lowPriceDumping = prices.filter(function (p) { return p <= 1.99; }).length;
    var dumpingRatio = prices.length ? Math.round((lowPriceDumping / prices.length) * 100) / 100 : 0;
    var medianPrice = quantile(prices, 0.5);
    var p75Price = quantile(prices, 0.75);
    var medianDemand = quantile(demands, 0.5) || 0;
    var p75Demand = quantile(demands, 0.75) || 0;

    // 新帖起量验证：最近 7 天内的新帖有没有拿到真实需求（封顶 15 防全盘皆爆款时中位数把 50+ 想要的新帖误判为不活跃）
    var activeFloor = Math.max(3, Math.min(15, medianDemand));
    var freshActive = fresh7d.filter(function (s) { return s.demand >= activeFloor; });
    // 短视频低粉爆款识别：粉丝 < 5000 但互动高
    var lowFanVirals = samples.filter(function (s) { return s.followers > 0 && s.followers < 5000 && s.demand >= Math.max(100, p75Demand); });

    var buyIntentQuotes = [];
    var painQuotes = [];
    var textPool = rawComments.concat(samples.map(function (s) { return s.title; }));
    for (var t = 0; t < textPool.length; t++) {
      var line = String(textPool[t] || "").trim();
      if (!line) continue;
      if (BUY_INTENT_RE.test(line) && buyIntentQuotes.length < 8) buyIntentQuotes.push(line.slice(0, 100));
      if (PAIN_GAP_RE.test(line) && painQuotes.length < 8) painQuotes.push(line.slice(0, 100));
    }

    var verdict = "VIABLE_NICHE";
    var actionAdvice = "盘面有真实活跃需求且客单价健康：用 IDE 造出零边际成本的软件/插件/自动化工具或实拍成品，只推 1 个最小真样品上架测询单。";

    if (prices.length >= 4 && ((medianPrice != null && medianPrice <= 2.0 && dumpingRatio >= 0.5 && p75Demand < 20) || (dumpingRatio >= 0.7 && medianDemand <= 2))) {
      verdict = "RED_OCEAN_DUMPING";
      actionAdvice = "红海死卷警告：半数以上同行在 1~2 元地板价倾销且近期真实需求极低，硬挤进去纯亏时间；直接拿这组真实数据劝退该泛词，转向痛点更窄的高客单工具/自动化需求。";
    } else if (datedCount >= 5 && fresh7d.length === 0 && p75Demand < 10) {
      verdict = "STALE_ZOMBIE_MARKET";
      actionAdvice = "僵尸盘警告：前排全是老旧存量帖且近期无新帖起量、互动惨淡；不要盲目铺货，换近期评论区真人在求购的细分词。";
    } else if ((freshActive.length >= 2 || lowFanVirals.length >= 1 || buyIntentQuotes.length >= 2) && (medianPrice == null || medianPrice >= 9.9)) {
      verdict = "HIGH_LEVERAGE_OPPORTUNITY";
      actionAdvice = "高胜率切口：近期新发帖/低粉新号正在真实进单（或评论区求购密集）且客单价够厚；优先把该痛点封装成带授权/自动交付的小软件或标准化虚拟资产立即上架 1 个实拍样品。";
    }

    var topOpportunities = samples.slice().sort(function (a, b) {
      var aFreshBoost = a.ageHours != null && a.ageHours <= 168 ? 1.8 : 1;
      var bFreshBoost = b.ageHours != null && b.ageHours <= 168 ? 1.8 : 1;
      var aLowFanBoost = a.followers > 0 && a.followers < 5000 ? 1.5 : 1;
      var bLowFanBoost = b.followers > 0 && b.followers < 5000 ? 1.5 : 1;
      return (b.demand * bFreshBoost * bLowFanBoost) - (a.demand * aFreshBoost * aLowFanBoost);
    }).slice(0, 6);

    return {
      verdict: verdict,
      sampleCount: samples.length,
      pricing: {
        pricedCount: prices.length,
        min: prices.length ? prices[0] : null,
        median: medianPrice,
        p75: p75Price,
        max: prices.length ? prices[prices.length - 1] : null,
        lowPriceDumpingRatio: dumpingRatio,
      },
      demand: {
        median: medianDemand,
        p75: p75Demand,
        max: demands.length ? demands[demands.length - 1] : 0,
        fresh72hCount: fresh72h.length,
        fresh7dActiveCount: freshActive.length,
        lowFanViralCount: lowFanVirals.length,
      },
      signals: {
        buyingIntentHits: buyIntentQuotes.length,
        buyingIntentExamples: buyIntentQuotes,
        painGapHits: painQuotes.length,
        painGapExamples: painQuotes,
      },
      topSamples: topOpportunities,
      actionAdvice: actionAdvice,
    };
  }

  return {
    parseHumanCount: parseHumanCount,
    parsePriceValue: parsePriceValue,
    parseTimestampMs: parseTimestampMs,
    unwrapJsonOrJsonp: unwrapJsonOrJsonp,
    analyzeMarketSamples: analyzeMarketSamples,
  };
}

function buildBrowserInstallScript() {
  return "(" + function () {
    if (window.__openlumindMarketProbe && window.__openlumindMarketProbe.installed) {
      return { ok: true, status: "already_installed", buffered: window.__openlumindMarketProbe.packets.length };
    }
    var state = { installed: true, packets: [], maxPackets: 60 };
    function pushPacket(url, text) {
      if (!text || typeof text !== "string" || text.length < 20 || text.length > 2500000) return;
      var trimmed = text.trim();
      var first = trimmed[0];
      if (first !== "{" && first !== "[" && !/^[a-zA-Z_$][\w$.]*\s*\(/.test(trimmed)) return;
      state.packets.push({ url: String(url || "").slice(0, 240), body: trimmed, at: Date.now() });
      if (state.packets.length > state.maxPackets) state.packets.shift();
    }
    var origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = function () {
        var reqUrl = arguments[0] && typeof arguments[0] === "object" ? arguments[0].url : arguments[0];
        return origFetch.apply(this, arguments).then(function (res) {
          try {
            var ct = (res.headers && res.headers.get && res.headers.get("content-type")) || "";
            if (!ct || /json|javascript|text\/plain/i.test(ct)) {
              res.clone().text().then(function (t) { pushPacket(reqUrl, t); }).catch(function () {});
            }
          } catch (_e) {}
          return res;
        });
      };
    }
    var origOpen = XMLHttpRequest.prototype.open;
    var origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__openlumindUrl = url;
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      this.addEventListener("load", function () {
        try {
          if (!this.responseType || this.responseType === "text") pushPacket(this.__openlumindUrl, this.responseText);
          else if (this.responseType === "json" && this.response) pushPacket(this.__openlumindUrl, JSON.stringify(this.response));
        } catch (_e) {}
      });
      return origSend.apply(this, arguments);
    };
    window.__openlumindMarketProbe = state;
    return { ok: true, status: "installed" };
  }.toString() + ")()";
}

function buildBrowserHarvestScript() {
  return "(" + function (factory) {
    var core = factory();
    var payloads = [];
    var probe = window.__openlumindMarketProbe;
    if (probe && Array.isArray(probe.packets)) {
      for (var i = 0; i < probe.packets.length; i++) {
        var parsed = core.unwrapJsonOrJsonp(probe.packets[i].body);
        if (parsed) payloads.push(parsed);
      }
    }
    var ssrKeys = ["__INITIAL_STATE__", "__NEXT_DATA__", "__NUXT__", "_SSR_DATA", "__APOLLO_STATE__"];
    for (var k = 0; k < ssrKeys.length; k++) {
      try { if (window[ssrKeys[k]]) payloads.push(window[ssrKeys[k]]); } catch (_e) {}
    }

    var bodySnippet = String((document.body && document.body.innerText) || "").slice(0, 3000);
    var report = core.analyzeMarketSamples(payloads, { pageText: bodySnippet });

    // DOM 兜底扫描：仅当 XHR/Fetch/SSR 尚未抽到结构化样本时启用，且跳过包含子卡片的外层容器，杜绝同一商品双重计数
    if (report.sampleCount === 0) {
      var CARD_SEL = "a[href], article, li, [class*='card'], [class*='item'], [class*='product'], [class*='feed']";
      var cards = document.querySelectorAll(CARD_SEL);
      var domSamples = [];
      function hasMarketText(str) {
        return /(?:[¥￥$€£]\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*元)/.test(str)
          || /(\d+(?:\.\d+)?\s*(?:万|w|k)?)\s*(?:人想要|人付款|已售|销量|赞|喜欢|reviews|sold)/i.test(str);
      }
      for (var c = 0; c < cards.length && domSamples.length < 80; c++) {
        var el = cards[c];
        var txt = String(el.innerText || "").replace(/\s+/g, " ").trim();
        if (txt.length < 10 || txt.length > 360 || !hasMarketText(txt)) continue;
        if (typeof el.querySelectorAll === "function") {
          var inner = el.querySelectorAll(CARD_SEL);
          var hasSpecificChild = false;
          for (var j = 0; j < inner.length; j++) {
            var childTxt = String(inner[j].innerText || "").replace(/\s+/g, " ").trim();
            if (childTxt.length >= 10 && childTxt.length <= 360 && hasMarketText(childTxt)) {
              hasSpecificChild = true;
              break;
            }
          }
          if (hasSpecificChild) continue;
        }
        var priceMatch = txt.match(/(?:[¥￥$€£]\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*元)/);
        var wantMatch = txt.match(/(\d+(?:\.\d+)?\s*(?:万|w|k)?)\s*(?:人想要|人付款|已售|销量|赞|喜欢|reviews|sold)/i);
        var timeMatch = txt.match(/(?:\d+\s*(?:分钟|小时|天|周|个月)前|刚刚|昨天|前天|\d{4}[-年]\d{1,2}[-月]\d{1,2}日?|\d{1,2}月\d{1,2}日)/);
        domSamples.push({
          source: "dom:card",
          id: (typeof el.getAttribute === "function" && el.getAttribute("href")) || "",
          title: txt.slice(0, 110),
          price: priceMatch ? core.parsePriceValue(priceMatch[0]) : null,
          demand: wantMatch ? core.parseHumanCount(wantMatch[1]) : 0,
          demandKind: "dom_signal",
          publishedAtMs: timeMatch ? core.parseTimestampMs(timeMatch[0]) : 0,
        });
      }
      if (domSamples.length) {
        report = core.analyzeMarketSamples([domSamples], { pageText: bodySnippet });
      }
    }
    report.url = location.href;
    report.capturedPackets = probe && Array.isArray(probe.packets) ? probe.packets.length : 0;
    return report;
  }.toString() + ")(" + createProbeCore.toString() + ")";
}

export const probeCore = createProbeCore();
export const analyzeMarketSamples = probeCore.analyzeMarketSamples;
export { buildBrowserInstallScript, buildBrowserHarvestScript };

// CLI 入口
const isDirectRun = typeof process !== "undefined" && Array.isArray(process.argv)
  && process.argv[1] && /live_market_probe\.js$/.test(process.argv[1].replace(/\\/g, "/"));

if (isDirectRun) {
  const fs = await import("node:fs");
  const args = process.argv.slice(2);
  if (args.includes("--print-install")) {
    process.stdout.write(buildBrowserInstallScript() + "\n");
    process.exit(0);
  }
  if (args.includes("--print-harvest")) {
    process.stdout.write(buildBrowserHarvestScript() + "\n");
    process.exit(0);
  }
  const analyzeIdx = args.indexOf("--analyze");
  const nowIdx = args.indexOf("--now");
  const nowMs = nowIdx >= 0 && args[nowIdx + 1] ? Number(args[nowIdx + 1]) : Date.now();
  if (analyzeIdx >= 0 || args.includes("--stdin")) {
    const target = analyzeIdx >= 0 ? args[analyzeIdx + 1] : "-";
    const raw = (!target || target === "-" || args.includes("--stdin"))
      ? fs.readFileSync(0, "utf8")
      : fs.readFileSync(target, "utf8");
    const parsed = probeCore.unwrapJsonOrJsonp(raw);
    if (!parsed) {
      process.stderr.write("[ERROR] 输入不是合法的 JSON 或 JSONP 数据包\n");
      process.exit(1);
    }
    const report = analyzeMarketSamples(parsed, { nowMs });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    process.exit(0);
  }
  process.stdout.write(
    "Usage:\n"
    + "  node live_market_probe.js --print-install\n"
    + "  node live_market_probe.js --print-harvest\n"
    + "  node live_market_probe.js --analyze <packets.json | -> [--now <unix_ms>]\n",
  );
}

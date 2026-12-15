---
name: wechat-article
description: "写公众号文章时读：「排一篇公众号」「把这篇稿子排成公众号的样子」「写一篇推文 / 图文」。交付一个排好版的 .wechat.html，预览页签顶上「复制为富文本」一点就能粘进公众号后台编辑器（编辑器只认写在元素上的样式，复制时自动写好）。讲编辑器认什么、手机上好读的版式和配色、封面尺寸、图片怎么带、广告法极限词自查。只是写报告、纪要读 docs。"
---

# WeChat article — an Official Account post that pastes into the editor intact

Use this when the user wants a 公众号 article (推文、图文): write or edit the text and lay it out so it pastes into the mp.weixin.qq.com editor looking the way the preview does. A plain report, minutes or a Word file is the docs skill; a single poster or cover image on its own is generate.

## What you deliver
- One file `<topic>.wechat.html` in the folder you are writing to (in Chat, the conversation's own folder). A complete HTML document. The article is the single `<article>` element: the copy button copies only what is inside `<article>`, so a phone-width frame or notes around it stay out of the paste.
- Images live next to the page and are referenced by relative path (`img/head.png`); the copy embeds them. Photos from the web: download them into the folder first.
- Send the page with send_user_file. Its preview tab has a 「复制为富文本」 button: it writes every element's final style onto the element (the editor keeps nothing else) and puts the article on the clipboard. Tell the user to click it, then paste into the editor (Ctrl/⌘+V). If an image does not come through, they upload that file from the folder at that spot.

## What the editor keeps
The editor drops `<style>`, classes, ids and scripts and keeps styles written on elements — the copy step writes them for you, so one `<style>` block with classes is fine. Use only what survives the trip:
- Safe: color, background-color, linear-gradient backgrounds, font-size, font-weight, font-style, line-height, letter-spacing, text-align, text-indent, margin, padding, border, border-radius, box-shadow, display block / inline-block, max-width, opacity, list-style, tables.
- Avoid: position (absolute / fixed / sticky), float, transform, animation, transition, grid, vw / vh units, media queries, `::before` / `::after` content (not elements — put a decoration in the markup as a real `<span>`), web fonts (font-family gets overridden; never depend on a downloaded font), `gap` (older phones ignore it — space items with margins).
- No scripts, forms, iframes, `<video>` or `<audio>`: they are dropped. Videos, mini-program cards and polls are inserted by the user in the editor — leave a short placeholder line where each one goes.
- Center a block with `text-align: center` on its parent and `display: inline-block` on the block, not with a fixed width and `margin: 0 auto`.

## Layout that reads well on a phone
- The article is read about 340–400px wide. Body text 15–16px, line-height 1.75–1.9, letter-spacing 0.5–1px, dark grey (#333–#3f3f3f) on white; paragraphs separated by margin (about 1em), never by empty lines. 公众号 text is usually not first-line indented.
- Keep side padding small (0–12px): the editor adds its own margins.
- One accent color (the brand's, or one that fits the topic) for headings, key sentences, dividers and number badges, plus one light tint of it for callout backgrounds. At most two colors besides the greys.
- Section headings: one style for the whole article — an accent left bar, a bottom line, a number badge or a pill. A subheading every 300–500 characters.
- Emphasis: bold or the accent color for one or two key sentences per section, never whole paragraphs.
- Images full width (`max-width:100%`), with a small grey caption under them when it helps.
- Tips, quotes and key takeaways: a tinted box with rounded corners, or a quote with a left border.
- End with a short summary or a call to action (关注 / 在看 / 留言) in the same style. No QR codes or links you were not given.

## Cover and pictures
- The cover is uploaded separately in the editor: 900×383 (2.35:1) for the feed, and a 1:1 crop for sharing — keep the subject and any title text inside the center square. When the user wants one, make it with the generate tool at that exact size, with short title text only.
- Pictures in the article: generated illustrations, or real photos (`lookup(source="photos", query=...)`, then `download_file` into the folder) when the article is about real things. Never invent screenshots, data or charts — draw a chart only from numbers you have.

## Text
- Title: up to 64 characters, best 15–30; specific — the benefit, the news, the number. No clickbait the body does not deliver. Offer two or three.
- 摘要 (digest): up to 120 characters. Give it in your reply — the user types it into the editor.
- Short paragraphs: two to four lines on a phone.

## 广告法 — check before you deliver
Advertising for a product or service in China must not use absolute claims (广告法 第九条): 最、最佳、最好、最高、最低、第一、唯一、首个、首选、顶级、极致、国家级、世界级、全网第一、销量冠军、100%、绝对、永久、万能. Health claims for anything that is not a drug (治疗、根治、特效) are banned too. Search the finished text for these and rewrite with concrete, true facts ("回购率 63%（店铺 1–6 月数据）" instead of "最受欢迎"). Say in one line which ones you changed.

## Before you send
- Look at the preview: one heading style throughout, nothing wider than the column, every image loads.
- In your reply: the title options, the 摘要, how to paste (one sentence), and what the user adds in the editor (cover, original-content declaration, video, mini-program card).

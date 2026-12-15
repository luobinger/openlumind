---
name: xiaohongshu
description: "做小红书笔记时读：「写一篇小红书」「做几张小红书图」「种草笔记 / 探店 / 干货图」。交付 3:4 的封面和内页图（1080×1440 PNG）、三个备选标题、正文和话题。讲平台的尺寸和字数、封面怎么出（generate 出图）、文字多的内页怎么排（HTML 截图存成 PNG）、标题正文怎么写、广告法和平台规矩自查。"
---

# 小红书 — a note: cover, image pages, title, body and tags

Use this when the user wants a 小红书 note (种草, 探店, 干货, 教程, 测评) or images "for 小红书". You make the images and the text; the user posts it from their own account.

## What you deliver (in the folder you write to; in Chat, the conversation's own folder)
- `01-cover.png`, `02.png` … : 3:4 portrait, 1080×1440 PNG. Three to nine images is usual (the app takes up to 18). The cover decides whether anyone opens the note.
- `note.md`: three title options, the body and the tags, exactly as they will be pasted.
- Send the images with send_user_file so the user sees them, and put the chosen title, the body and the tags in your reply, ready to copy.

## The cover
- A picture with a few words on it — a product, a dish, a place, a scene: make it with the generate tool at exactly 1080×1440. In the prompt give the subject, the headline text (4–12 characters, quoted exactly), where the text sits, and the color mood. Look at what comes back: image models usually get short Chinese text right, not always — regenerate when a character is wrong.
- A cover that is mostly text (a checklist, a comparison, "5 个技巧"): lay it out as HTML and capture it as below — exact type, no wrong characters.
- Big headline (at least 90px at 1080 wide), strong contrast, one focal point. The feed shows the cover as a small thumbnail, so anything smaller than the headline is decoration, not information.

## Text pages: HTML → PNG
- One HTML file per page, the page body exactly 1080×1440 CSS px with `overflow:hidden`. Capture it with screenshot: `url` the file, `width: 1080`, `height: 1440`, `out: "02.png"`. That file is the deliverable; look at the image that comes back before you go on.
- Style: padding 64–96px; body text 40–52px, headings 72–110px, line-height about 1.5; one accent color and one light background tint; numbered points; at most about 120 characters of text per page. One template for every page (same header strip, same colors, a page number).
- Fonts: system fonts only (`-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`). Do not load web fonts — the capture runs offline.
- Photos inside a page: real ones from `lookup(source="photos", query=...)` (download with `download_file` next to the HTML) or generated ones. Never fake product photos, before/after shots or screenshots of reviews.

## Title, body, tags
- Title: up to 20 characters (the app cuts the rest). Concrete and personal — a number, a result, who it is for ("油皮夏天不闷痘的 3 步"). Give three with different angles.
- Body: up to 1000 characters. The first two lines decide whether people tap 展开 — open with the result or the problem. Short paragraphs, first person, specific details from real use; a few emoji as bullets (✅ 📌 💡), not one on every line. End with a question that invites comments.
- Tags: five to ten `#话题` on one line at the end, broad and specific mixed (#护肤 #油皮护肤 #夏季护肤).
- No phone numbers, WeChat ids, links or "私信 / 加我" lines — the platform limits notes that send people off the platform.

## 广告法 and platform rules — check before you deliver
- No absolute claims in anything that promotes a product or a shop (广告法 第九条): 最、第一、唯一、顶级、国家级、100%、绝对、永久、万能. Cosmetics and food cannot claim medical effects (治疗、消炎、祛痘、祛斑、减肥 without the approvals). Rewrite with true, specific details and say in one line which words you changed.
- If the note promotes the user's own product or is a paid collaboration, remind them to declare it on the platform (蒲公英 for brand partnerships).
- Never invent reviews, sales numbers, "真实用户" quotes or before/after results.

## Before you send
- Open every PNG you made: nothing cut off, no wrong characters, numbers right, the same template on every page.
- In your reply: the image order, the three titles, the body and the tags.

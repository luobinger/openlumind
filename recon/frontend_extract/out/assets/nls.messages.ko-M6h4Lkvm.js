import{i as e,n as t,t as n}from"./deck-format-D1FL5HEW.js";import{t as r}from"./deck-fonts-2bPRlL7p.js";import{c as i,t as a}from"./design-artboard-D-Y9nH64.js";var o=e=>String(e||``).replace(/&/g,`&amp;`).replace(/</g,`&lt;`),s=e=>String(e||``).replace(/&/g,`&amp;`).replace(/"/g,`&quot;`);function c(e){let t=e.section.cloneNode(!0);for(let n of t.querySelectorAll(`x-embed[data-embed]`)){let t=e.slide?.embeds?.[Number(n.getAttribute(`data-embed`))];t!=null&&(n.removeAttribute(`data-deck-placeholder`),n.innerHTML=`<iframe sandbox="allow-scripts" srcdoc="${s(i(t,{web:!0}))}"></iframe>`)}return t.outerHTML}function l(i,s={}){let l=e().replace(/:host\{[^}]*\}/,``),u=i.slides.filter(e=>!e.slide?.hidden).map(e=>`<div class="deck-page">${c(e)}</div>`).join(`
`);return`<!doctype html>
<html lang="${o(s.lang||`zh-CN`)}">
<head>
<meta charset="utf-8">
${a}
<title>${o(s.title||``)}</title>
<style>
@page{size:${t}px ${n}px;margin:0;}
html,body{margin:0;padding:0;background:#FFFFFF;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.deck-page{width:${t}px;height:${n}px;overflow:hidden;position:relative;break-after:page;page-break-after:always;}
.deck-page:last-child{break-after:auto;page-break-after:auto;}
${l}
${r(i.fonts?.faces||[])}
</style>
<style>${s.css||``}</style>
</head>
<body>
${u}
</body>
</html>`}export{l as deckPrintHtml};
// 连接状态：本机通信通了没有、OpenLumind 开着没有。只读，不做任何操作。
const set = (id, ok, text) => {
  const el = document.getElementById(id);
  el.className = "row " + (ok ? "ok" : "bad");
  if (text) el.lastElementChild.textContent = text;
};
chrome.runtime.sendMessage({ t: "status" }, (s) => {
  const note = document.getElementById("note");
  if (!s) { note.textContent = "扩展后台还没启动，过几秒再点开看看。"; return; }
  set("host", s.host, s.host ? "本机通信已连上" : "本机通信没连上");
  set("ide", s.ide, s.ide ? "OpenLumind 已连接" : "OpenLumind 没开着");
  note.textContent = !s.host
    ? "打开一次 OpenLumind 应用（它会在这个浏览器里登记本机通信），半分钟内会自动连上。"
    : s.ide
      ? (s.attached ? `AI 正在操作 ${s.attached} 个标签页。` : "AI 可以在这个浏览器里做事了。")
      : "打开 OpenLumind 之后会自动连上。";
  if (s.pendingUpdate) note.textContent += ` 更新 ${s.pendingUpdate} 等待空闲（标签页 ${s.attached}，请求 ${s.inFlight}，传输 ${s.transferring}）。`;
});

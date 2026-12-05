---
status: active
verified_at: 2026-12-05
source_of_truth: product/openlumind_browser/native_host.py
---

# OpenLumind 独立浏览器桥

- 源：`product/openlumind_browser/extension/`（从 mdo MV3 扩展结构复刻，patch HOST/GROUP_TITLE/品牌）。
- 独立扩展 ID：`fbeopeefklpncoppagkjephphmmjknfa`；独立 native host：`ai.openlumind.browser`。
- native host：`product/openlumind_browser/native_host.py`；Chrome stdio 4字节 LE 帧 + loopback 控制端口 `48630`。
- 安装：`python product/scripts/gen_openlumind_extension.py && python product/scripts/install_browser_bridge.py`（不会覆盖 mdo 的 `ai.mrdayone.browser.json`）。
- 控制：`python product/scripts/browser_ctl.py status | tabs.list | dbg.send '{...}'`。
- 验证：`python product/openlumind_browser/test_native_host.py`（fake Chrome 协议闭环：greeting/hello/控制端口/OPS）。

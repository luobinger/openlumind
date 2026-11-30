# OpenLumind 独立浏览器桥

- 源：`openlumind_browser/extension/`（从 mdo MV3 扩展结构复刻，patch HOST/GROUP_TITLE/品牌）。
- 独立扩展 ID：`fbeopeefklpncoppagkjephphmmjknfa`；独立 native host：`ai.openlumind.browser`。
- native host：`openlumind_browser/native_host.py`；Chrome stdio 4字节 LE 帧 + loopback 控制端口 `48630`。
- 安装：`python scripts/gen_openlumind_extension.py && python scripts/install_browser_bridge.py`（不会覆盖 mdo 的 `ai.mrdayone.browser.json`）。
- 控制：`python scripts/browser_ctl.py status | tabs.list | dbg.send '{...}'`。
- 验证：`python openlumind_browser/test_native_host.py`（fake Chrome 协议闭环：greeting/hello/控制端口/OPS）。

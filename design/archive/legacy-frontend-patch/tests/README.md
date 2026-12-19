# 历史补丁测试隔离区

这些测试只验证 Phase 4-B2 之前归档的旧前端补丁（`patch_browser_wave3.py`、
`patch_context_wave3.py`、`frontend-baseline.zip`、`ol_model_store.js`、`ol_model_discovery.js`），
保留作历史证据，**不进入 `product/recon/run_offline.sh` 的活动测试链，也不计入当前功能覆盖**。

| 文件 | 原位置 | 活动等价测试（针对受维护 Next 代码） |
| :--- | :--- | :--- |
| `test_cookie_tool_historical.py` | `product/recon/wave3_browser/test_cookie_tool.py` | `product/recon/wave3_browser/test_cookie_tool.py`（`src-next/features/browser` + 桌面分发） |
| `test_patch_composition_historical.py` | `product/recon/wave3_integration/test_patch_composition.py` | `product/recon/wave3_integration/test_patch_composition.py`（`src-next/features/context` + `browser` 接线与生命周期） |
| `test_model_store_contract_historical.py` | `product/recon/contracts/test_cross_layer_contracts.py` 中读归档 `ol_model_store.js` / `ol_model_discovery.js` 的部分 | 同文件改为验证 `src-next/features/models`；旧前端 `price` / `responsesFirst` / `advisor` 字段在 Next 尚无对应物，旧口径只留在这里 |

手动运行（需要仓库根目录的 Python venv；不写用户目录、不操作真实浏览器）：

```bash
product/local_brain_gateway/.venv/bin/python design/archive/legacy-frontend-patch/tests/test_cookie_tool_historical.py
product/local_brain_gateway/.venv/bin/python design/archive/legacy-frontend-patch/tests/test_patch_composition_historical.py
product/local_brain_gateway/.venv/bin/python design/archive/legacy-frontend-patch/tests/test_model_store_contract_historical.py
```

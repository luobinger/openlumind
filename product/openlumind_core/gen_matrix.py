# DEPRECATED: 本文件是 95%% 里程碑时代的手维护口径（V3=3/V2=122），与后来严格核算冲突。
# 覆盖矩阵请用 product/openlumind_core/recount.py（从证据推级别，可复算、有守卫）。
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import capabilities as C
mods = C.official_modules()
cov = C.coverage()
lines = ["# 复刻能力覆盖矩阵（vs 官方 0.14.31 的 %d 个模块）" % cov["total"], "",
         "> 由 `openlumind_core/capabilities.py` 生成。级别 V3端到端/V2行为/V1静态/V0身份（未做=V0）。", "",
         "| 覆盖 | 数量 |", "|---|---|",
         "| V3 | %d |" % cov["V3"], "| V2 | %d |" % cov["V2"],
         "| V1 | %d |" % cov["V1"], "| 未做(V0) | %d |" % cov["V0"], "",
         "| 模块 | 级别 |", "|---|---|"]
for m in mods:
    lines.append("| %s | %s |" % (m, C.status_of(m)))
open(os.path.join(HERE, "CAPABILITY_MATRIX.md"), "w").write("\n".join(lines) + "\n")
print("wrote CAPABILITY_MATRIX.md", cov)

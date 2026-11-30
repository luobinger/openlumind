# machine_status / disk_space 逆向（V1，0.14.30）

## 二进制证据（0.14.31，字段族成串出现）
machine_status 序列化字段（MachineStatus）：
`os_version, machine, translated, cores_logical, cores_physical, cores_performance, memory_bytes, load1, cpu_percent, memory_total_bytes, memory_used_bytes, memory_pressure, swap_used_bytes, commit_percent, battery, thermal, cpu_speed_limit, low_power, uptime_secs, idle_secs, screen_locked, sleep_prevented_by, sleep_after_minutes, online, default_browser, ide_browser_ready, office, running_apps, frontmost_app, docker_running, automation, vram_bytes`；集合：`disks, phones, external_displays, external_disks`。
disk 每项：`total_bytes, avail_bytes, system, removable, laptop, plugged, minutes_left`。
命令：`machine_status`、`probe_env`、`disk_free`。

## 重建物
- `product/recon/sysinfo/machine_status_schema.py`：canonical 字段表 + `normalize(raw)`（只保留已知字段、丢未知）。测试 `test_machine_status_schema.py` 2/2。

## 验证目标
- V1（当前）：字段 schema 已从二进制还原。
- V2：调 `machine_status`/`disk_free` 返回与字段族一致（内存/CPU/磁盘/电池/热/睡眠抑制/网络/前台 App 等）；`disk_free` 用 df 语义核对 total/avail/removable。
- V3：重建 `machine_status.py`（macOS 用 sysctl/vm_stat/pmset 填充）+ 与 app 输出逐字段对齐。

## 备注
- machine / cores_performance / translated 对应 Apple Silicon 的机器型号/性能核/rosetta 翻译标志；`sleep_prevented_by` 对应 caffeinate 抑制源列表（与 keep_awake 相关）。

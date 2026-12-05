# 部署网关运行态冒烟：P5 `/api/help/grants` 修复的现场验证（2026-12-01）

> 结论：运行中的 Docker 网关此前是**旧镜像**，`/api/help/grants` 仍在走兜底（无 `grants` 键）——正是"形状被兜底掩盖"的现场。重建镜像后同一端点返回 `{"ok":true,"local":true,"grants":[]}`，10 项关键端点冒烟全过。**代码改了不等于部署了**，这一轮把差距补上并留证据。

## 一、重建前（旧镜像）实测

对 `127.0.0.1:8787`（容器 `openlumind-local-brain`）直接 curl：

```
GET /api/devices       -> 200 {"ok":true,"local":true,"devices":[]}     # 已有
GET /api/help/grants   -> 200 {"ok":true,"local":true}                  # 24B，兜底，缺 grants
```

`/api/help/grants` 命中的是 `/api/{path}` 兜底泛型对象，`grants` 键不存在 → 客户端 `Array.isArray(resp.grants)` 得 false。这正是 H-0036 描述、P5 已在仓库代码里修掉的 bug，但**镜像未重建**所以线上仍是旧行为。

## 二、重建 + 重启

```
docker compose build local-brain      # requirements 未变，命中 pip 缓存，仅重 COPY 代码
docker compose up -d local-brain      # 1s 内 /health 恢复 ok
```

镜像导出 sha256 `84cdb44d979b85cee4c9be0f67be5feedfd3ac6f130f1a5eb7afc3c2e5f6df28`；`/health` version 仍 `493acf809e00246a`（该串是提示词/知识内容哈希，未变）。

## 三、重建后实测（HTTP + 冒烟脚本）

```
GET /api/help/grants -> 200 {"ok":true,"local":true,"grants":[]}        # 36B，带 grants 数组
```

`product/scripts/smoke_gateway.py`（真实 HTTP，非 TestClient）对运行网关断言 10 个关键端点：

```
PASS  /health                status=ok
PASS  /api/devices           devices=list
PASS  /api/help/grants       grants=list          <- P5 修复已上线
PASS  /api/models            models=list
PASS  /api/me                id present=True
PASS  /api/ide-prompts       prompts present=True
PASS  /api/model-windows     w=dict
PASS  /api/office-link/wanted wanted=False (must be False, not [])
PASS  /api/skills            skills=list
PASS  /api/usage             total_tokens present
10/10 passed
```

## 四、复现

```bash
docker compose build local-brain && docker compose up -d local-brain
python3 product/scripts/smoke_gateway.py            # 10/10
python3 product/scripts/smoke_gateway.py --json      # 机器可读
```

`smoke_gateway.py` 是纯 stdlib（urllib），任意 python3 可跑；作为"部署是否与仓库一致"的日常检查，和 `recon/localapi2`（应用层契约）互补：前者验运行镜像，后者验代码逻辑。

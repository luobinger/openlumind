# 服务端下发的新工具定义（0.14.32 增量）

来源：`POST /api/ide/assemble`，`x-ide-tools` 仅列 0.14.32 新工具名；返回 9 条。

> 2026-12-12 更新：`probe_env`、`openapi_parser`、`docker_compose_up` 已接入 OL（目录 91、执行路径 direct）；其余 6 条仍待 handler。


## `assembly`

- OL 已有：否
- 描述长度：670
- 参数：action, path, content, expected_hash, id, name, description, scope, scopeReason, expected_revision, manifest, confirm_reset, why
- 描述摘要：Manage persistent IDE capabilities: the tools of the user's plugins, all listed in Settings > 插件. Each plugin id is one folder (assembly.json plus its files) the user may also edit directly, so inspect before changing. Do not read or write the current workspace; adapters and scripts go into that fol

## `assembly_ui`

- OL 已有：否
- 描述长度：1677
- 参数：action, path, content, expected_hash, target_id, event, binding, keep_original, show, id, name, description, scope, scopeReason, expected_revision, surface, target, position, overrides, shortcut, blocks, confirm_reset
- 描述摘要：Build and manage IDE interfaces (panels, buttons, click bindings, interface changes) of the user's plugins, all listed in Settings > 插件. Each plugin id is one folder (assembly.json plus its files); the same id joins its tools, interfaces, click bindings, timers and interface changes into one plugin,

## `assembly_task`

- OL 已有：否
- 描述长度：683
- 参数：action, path, content, expected_hash, id, name, description, scope, scopeReason, expected_revision, once_at, every_minutes, daily_at, days, grace_minutes, binding, condition, steps, notification, confirm_reset
- 描述摘要：Compose persistent time-triggered tasks (a plugin's timers) from existing tools. Listed with their plugin in Settings > 插件. A task that uses a plugin's tools belongs in that plugin: id=<plugin>, or id=<plugin>:<name> when it already has one. Do not read or write the current workspace; supporting fil

## `deploy_site`

- OL 已有：否
- 描述长度：783
- 参数：name
- 描述摘要：**Put a finished site online in one command** — it runs npm run build, uploads to the server, and **allocates an HTTPS subdomain `name.michaelide.xyz` automatically** (wildcard DNS and a wildcard certificate are already configured, so the user need not touch DNS or add an A record in a registrar con

## `docker_compose_up`

- OL 已有：是（目录 + direct 执行路径，2026-12-12）
- 描述长度：379
- 参数：path, services, detach
- 描述摘要：Parse and start a Docker Compose service stack — it checks that docker is available, reads the compose file, runs docker compose up (or legacy docker-compose), collects container status, and offers self-healing hints for common failures (port conflicts, image pull failures, permission problems). Ret

## `openapi_parser`

- OL 已有：是（目录 + direct 执行路径，2026-12-12）
- 描述长度：211
- 参数：url, outputFormat
- 描述摘要：Extract the list of usable endpoints from a Swagger/OpenAPI JSON specification. Accepts a local file path (starting with ./) or a public URL, and can output the endpoint list, the schema, JSON, or curl examples.

## `performance_profile`

- OL 已有：是（目录 + direct 执行路径，2026-12-12）
- 描述长度：425
- 参数：url, metrics, timeoutSeconds
- 描述摘要：Analyse a front-end page's performance metrics and produce a report. It drives the browser to inject the Performance API for timing data and pairs that with screenshots to confirm the page's state. Good for tracking down slow loads and render jank. 【When to use】When a page stutters or loads slowly, 

## `probe_env`

- OL 已有：是（目录 + direct 执行路径，2026-12-12）
- 描述长度：651
- 参数：（无）
- 描述摘要：**Ask the machine what it actually has** in one call: OS/arch/shell; which of ~27 toolchains are installed and their versions (node/npm/pnpm/yarn/bun/deno, python/pip/uv, cargo/rustc, go, java, docker, make/cmake/gcc, swift, ruby, php, psql, sqlite3, gh, rg, jq, ffmpeg); and the workspace state (git

## `run_cmd`

- OL 已有：否
- 描述长度：289
- 参数：about, command, background, name, purpose, timeout_secs
- 描述摘要：Run a shell command (build, test, install, run a program) and get the exit code and output. Dev servers, watchers, REPLs and anything needing a real TTY move to an IDE terminal tab automatically. Do not paste a command for the user to type. Use the shell syntax from the environment block.

# 0.14.32 工具增量

- `server-new-tools-0.14.32.json`：服务端 `POST /api/ide/assemble` 返回的 9 个新工具完整定义（JSON，未改写）。
- `TOOL-DELTA.md`：逐工具的中文摘要、OL 是否已有、建议。

## 注意

- `deploy_site` 的描述绑定 `name.michaelide.xyz`，属于 MDO 云服务；OL 不要照抄。若需要部署，替换为 OL 自己的本地/自托管路径。
- `assembly*` 绑定 `~/.mrdayone/assemblies/<id>/`；OL 若已有 `plugin` 体系，先做能力映射，不要直接引入第二套插件目录。
- `run_cmd` 与 OL 的 `bash`/`pwsh` 重叠；不要把服务端描述原样当成第三个 shell 工具。
- 其余 88 个工具的服务端描述未逐条抓取；OL 的 `product/server/prompts/tools_01431.json` 仍是目录真源。

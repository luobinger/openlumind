# skill-runtime（MDO 运行态）

`~/.mrdayone/skill-runtime/` 是随 App 下发的、按用户隔离的技能运行时：

- `bin/`：App 自带 `ffmpeg`。
- `node/`：`package.json` + `package-lock.json`，依赖 `generaluser ^1.47.1`、`spessasynth_core ^4.3.22`（音频合成）。
- `py/`：uv 管理的 Python venv（约 249 MB）。

OL 目前用系统 ffmpeg + 冻结网关，没有独立技能运行时。

## 建议

- 不把 249 MB venv 复制进仓库；提供 `product/scripts/provision_skill_runtime.sh`：检测/下载 ffmpeg、`npm ci` 音色依赖、`uv venv` 建 Python 环境，落到 `~/.openlumind/skill-runtime/`。
- 技能正文继续用 `~/.openlumind/skill-runtime/...` 路径；缺失时明确报“运行时未安装”，不要静默回退到系统工具。
- 许可证/来源：ffmpeg 与 npm 依赖的许可证要随包记录。

## 已提取

- `package.json`、`package-lock.json`（原样，作为依赖清单）。

# shell-snapshot（MDO 运行态）

- 路径：`~/.mrdayone/shell-snapshot/zsh.sh`
- 生成：从 `/bin/zsh` 交互式配置里取函数，写成 `eval '<fn> () { ... }'` 形式；文件头注明“自动生成，别手改”。
- 使用：Agent 的命令开头加载这个文件，用户 `.zshrc` 里定义的函数就能在 Agent 的 shell 里用。
- 边界：只取函数，不取 alias、变量、提示符；文件权限 0600。
- 安全：函数体可能含副作用（网络、密钥读取）。OL 导入时应只加载函数文本，不执行 `.zshrc` 本身；加载前做静态检查。

## OL 现状

`product/app/src-tauri/src/shell_env.rs` 只负责环境变量与解释器选择；没有 shell 函数快照，也没有命令前缀注入。

## OL 落点

- 新增 `product/app/src-tauri/src/shell_snapshot.rs`：`refresh()` 运行 `zsh -ic 'typeset -f'`，写 `~/.openlumind/shell-snapshot/zsh.sh`；`prefix()` 返回 `source ...` 片段。
- `terminal.rs` 的 `build_pty_command` / Agent 命令构建处注入前缀；只在 posix shell 生效。
- 测试：有 `my_helper` 的临时 `ZDOTDIR` 下 `refresh()` 后，Agent 命令能调用该函数；无函数时前缀为空。

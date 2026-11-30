# mdo 0.14.31 前端解包（成功）

## 方法
Tauri 2 + phf 0.13 把前端资源编进二进制：`phf_map!{ key => include_bytes!(brotli) }`。arm64 macOS 用
`LC_DYLD_CHAINED_FIXUPS`，key/value 指针在 `__DATA_CONST` 里以 rebase slot 存储：每个 slot = `(target_ptr, len)`。
- `dyld_info -fixups` 导出全部 slot→target。
- target 指向 `/assets/...` 字符串的是 **key slot**；其**下一个 fixup slot**（len 在 slot+8）指向 brotli 流的是 **value slot**（少数 HTML 是前一个 slot）。
- 用 slot 的精确 len 截数据，`brotli.decompress` 得到原始前端文件。

## 产物
- `out2/`：278 个文件、53MB，含真实 `index.html`（title "Mr. Day One"，引用 `main-C4r2zwBm.js`）+ 全部 JS/CSS/woff2/png。
- 已验证：`index.html` 是合法 HTML；`assets/db-icons-D4QvwmUm.js` 等大 JS 正确解压（6.6MB）。

## 脚本
- `unpack_final.py`：主解包器（key→next-slot 配对，得出 278）。
- HTML 6 个用 prev-slot 配对补回（已写入 out2）。
- 用法：`python unpack_final.py <binary> <outdir>`，依赖 `brotli`、`dyld_info`（macOS）。

## 其它安装包（用户补充）
当前目录还有 0.14.31 的 AppImage/rpm/deb/exe。deb/AppImage 未直接含明文前端（前端仍编进其二进制）；dmg 解包已足够。

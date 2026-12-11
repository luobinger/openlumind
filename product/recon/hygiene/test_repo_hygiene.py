#!/usr/bin/env python3
"""仓库卫生：产品树里不允许出现“把外部公钥写进 authorized_keys”的脚本。

背景：上游样本的 `product/server/bt.txt` 会 curl 一个第三方公钥并追加到
`~/.ssh/authorized_keys`。它不是密钥泄露，而是一条无校验的特权访问安装路径。
这类文件必须留在 `reference/security-ioc/`（原文、.ioc 后缀、README 说明禁止执行），
不能回到会打包/会被误执行的目录。

扫描口径：
  - 只看 product/ 下可执行/脚本类文件（.sh/.bash/.zsh/.py/.js/.mjs/.cjs/.rs/.txt/.command）；
  - 跳过依赖、构建产物、随包技能正文和 IOC 归档；
  - 只认“写入动作”的形状（>>、>、tee、cp、Python/JS 以追加模式打开），
    单纯在注释里提到 authorized_keys 不算。

Run: product/local_brain_gateway/.venv/bin/python product/recon/hygiene/test_repo_hygiene.py
"""
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
PRODUCT = os.path.abspath(os.path.join(HERE, "..", ".."))
SKIP_DIRS = {
    "node_modules", "target", "dist", ".git", "__pycache__",
    "bundled_skills",  # 渗透测试技能正文里的示例命令，不是产品动作
    os.path.join("reference", "security-ioc"),
}
SCAN_EXT = {".sh", ".bash", ".zsh", ".py", ".js", ".mjs", ".cjs", ".rs", ".txt", ".command"}

# 写入动作，而不是“提到这个路径”。
PATTERNS = [
    re.compile(r">>?\s*[\"']?[^\s\"']*\.ssh/authorized_keys"),
    re.compile(r"\btee\b[^\n]*authorized_keys"),
    re.compile(r"\bcp\b[^\n]*authorized_keys"),
    re.compile(r"\binstall\b[^\n]*authorized_keys"),
    re.compile(r"open\([^\n)]*authorized_keys[^\n)]*[\"'](a|ab|w|wb)[\"']"),
]

MAX_BYTES = 2 * 1024 * 1024


def _skipped(rel):
    parts = rel.split(os.sep)
    for i in range(len(parts)):
        if os.sep.join(parts[: i + 1]) in SKIP_DIRS or parts[i] in SKIP_DIRS:
            return True
    return False


def _scan():
    hits = []
    for root, dirs, files in os.walk(PRODUCT):
        rel_root = os.path.relpath(root, PRODUCT)
        dirs[:] = [d for d in dirs if not _skipped(os.path.join(rel_root, d))]
        for name in files:
            if os.path.splitext(name)[1].lower() not in SCAN_EXT:
                continue
            path = os.path.join(root, name)
            rel = os.path.relpath(path, PRODUCT)
            if _skipped(rel):
                continue
            try:
                if os.path.getsize(path) > MAX_BYTES:
                    continue
                text = open(path, encoding="utf-8", errors="ignore").read()
            except OSError:
                continue
            for no, line in enumerate(text.splitlines(), 1):
                if "authorized_keys" not in line:
                    continue
                for pat in PATTERNS:
                    if pat.search(line):
                        hits.append(f"{rel}:{no}: {line.strip()[:160]}")
                        break
    return hits


def test_no_authorized_keys_installer_in_product_tree():
    hits = _scan()
    assert not hits, "产品树里出现 authorized_keys 写入脚本：\n" + "\n".join(hits)


def test_ioc_is_archived_but_not_executable():
    ioc_dir = os.path.join(PRODUCT, "reference", "security-ioc")
    names = set(os.listdir(ioc_dir)) if os.path.isdir(ioc_dir) else set()
    assert "injected-authorized-keys.ioc" in names, "IOC 脚本丢了（应归档，不是删除）"
    assert "deploy_key.pub.ioc" in names, "IOC 公钥丢了"
    assert not any(n.endswith((".sh", ".command")) for n in names), \
        "归档目录里不允许保留可执行后缀"
    body = open(os.path.join(ioc_dir, "injected-authorized-keys.ioc"), encoding="utf-8").read()
    assert "authorized_keys" in body, "IOC 原文被改坏了，检测特征会失效"


def test_info_plist_has_no_official_brand_residuals():
    plist = os.path.join(PRODUCT, "app", "src-tauri", "Info.plist")
    body = open(plist, encoding="utf-8").read()
    for forbidden in ("Michael IDE", "Mr. Day One", "mrday.one"):
        assert forbidden.lower() not in body.lower(), (
            f"Info.plist still contains upstream brand token {forbidden!r}"
        )


if __name__ == "__main__":
    tests = [
        test_no_authorized_keys_installer_in_product_tree,
        test_ioc_is_archived_but_not_executable,
        test_info_plist_has_no_official_brand_residuals,
    ]
    for fn in tests:
        fn()
        print("PASS", fn.__name__)
    print(f"\n{len(tests)}/{len(tests)} passed")

import os
from pathlib import Path
import subprocess
import sys
import tempfile


def install():
    common, active = subprocess.check_output(
        ["git", "rev-parse", "--path-format=absolute", "--git-common-dir", "--git-path", "hooks/pre-push"],
        text=True,
    ).splitlines()
    hooks = Path(common) / "hooks"
    target = hooks / "pre-push"
    if Path(active) != target or hooks.is_symlink():
        sys.exit("请先核对 core.hooksPath 和共享 hooks 目录。仅支持仓库默认共享路径。")

    source = Path(__file__).with_name("pre-push").read_bytes()
    hooks.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=hooks, prefix=".pre-push-") as staged:
        staged.write(source)
        staged.flush()
        os.fchmod(staged.fileno(), 0o755)
        try:
            os.link(staged.name, target)
        except FileExistsError:
            if target.is_symlink() or not target.is_file() or target.read_bytes() != source:
                sys.exit("已有其他 pre-push，已停止安装。请保留原钩子并人工核对、整合。")
            if not os.access(target, os.X_OK):
                target.chmod(0o755)
    if not os.access(target, os.X_OK):
        sys.exit("共享 pre-push 缺少执行权限，请检查文件系统。")
    print(f"已启用 OpenLumind 门禁 {target}")


if __name__ == "__main__":
    install()

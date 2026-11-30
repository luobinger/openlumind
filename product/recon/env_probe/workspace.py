"""Port of pure workspace detection from mdo v0.14.7 `env_probe.rs`.

workspace_facts(root): package managers from LOCKFILES (evidence of use, not
package.json declarations), manifests from manifest files, entry count.

Verify: python test_workspace.py
"""
from __future__ import annotations
import os

LOCKFILES = [
    ("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lockb", "bun"),
    ("package-lock.json", "npm"), ("Cargo.lock", "cargo"), ("poetry.lock", "poetry"),
    ("uv.lock", "uv"), ("Pipfile.lock", "pipenv"), ("go.sum", "go"),
    ("composer.lock", "composer"), ("Gemfile.lock", "bundler"),
]
MANIFESTS = ["package.json", "Cargo.toml", "pyproject.toml", "requirements.txt", "go.mod",
             "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile", "composer.json",
             "Makefile", "CMakeLists.txt", "Dockerfile", "docker-compose.yml"]


def workspace_facts(root: str):
    notes = []
    facts = {"root": root, "package_managers": [], "manifests": [], "entries": -1}
    if not root:
        notes.append("没有打开工作区——涉及项目的判断一律不成立，先让用户打开文件夹")
        facts["notes"] = notes
        return facts
    if not os.path.isdir(root):
        notes.append(f"{root} 不是一个目录")
        facts["notes"] = notes
        return facts
    for f, pm in LOCKFILES:
        if os.path.exists(os.path.join(root, f)):
            facts["package_managers"].append(pm)
    for f in MANIFESTS:
        if os.path.exists(os.path.join(root, f)):
            facts["manifests"].append(f)
    try:
        facts["entries"] = len(os.listdir(root))
    except OSError:
        facts["entries"] = -1
    facts["notes"] = notes
    return facts

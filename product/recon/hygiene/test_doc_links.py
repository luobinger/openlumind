#!/usr/bin/env python3
"""Offline hygiene guard: verify active project documentation has zero broken relative links
and keeps archive references explicit.

Catches link drift immediately after archiving, renaming, or refactoring docs.
"""
from __future__ import annotations

import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
LINK_RE = re.compile(r"\[[^\]]*\]\(([^)#]+)")


def iter_active_docs(root: pathlib.Path = ROOT) -> list[pathlib.Path]:
    docs: list[pathlib.Path] = []
    for rel in (
        "README.md",
        "AGENTS.md",
        "INDEX.md",
        "PRODUCT.md",
        "product/README.md",
        "product/app/README.md",
        "product/app/AGENTS.md",
        "product/local_brain_gateway/README.md",
        "product/server/README.md",
        "design/README.md",
        "design/archive/README.md",
    ):
        p = root / rel
        if p.is_file():
            docs.append(p)
    for folder in (
        "design/architecture",
        "design/development",
        "design/ops",
        "design/status",
    ):
        d = root / folder
        if d.is_dir():
            docs.extend(sorted(d.glob("*.md")))
    return docs


def find_broken_links_in_text(md_path: pathlib.Path, text: str) -> list[tuple[str, str]]:
    broken: list[tuple[str, str]] = []
    for m in LINK_RE.finditer(text):
        target = m.group(1).strip()
        if not target or target.startswith(("http://", "https://", "mailto:", "file://")):
            continue
        # Strip optional title part: `(path "title")`
        target = target.split()[0]
        if not (md_path.parent / target).resolve().exists():
            broken.append((str(md_path), target))
    return broken


def find_broken_links(root: pathlib.Path = ROOT) -> list[tuple[str, str]]:
    broken: list[tuple[str, str]] = []
    for md in iter_active_docs(root):
        text = md.read_text(encoding="utf-8", errors="ignore")
        broken.extend(find_broken_links_in_text(md, text))
    return broken


class ActiveDocLinksTests(unittest.TestCase):
    def test_active_docs_have_zero_broken_relative_links(self) -> None:
        broken = find_broken_links(ROOT)
        formatted = "\n".join(f"  {src} -> {tgt}" for src, tgt in broken)
        self.assertEqual(broken, [], f"Found broken relative links in active docs:\n{formatted}")

    def test_mutation_broken_link_is_detected(self) -> None:
        fake = "详见 [不存在的历史文档](design/status/nonexistent_doc_9999.md)。"
        broken = find_broken_links_in_text(ROOT / "INDEX.md", fake)
        self.assertEqual(len(broken), 1)
        self.assertEqual(broken[0][1], "design/status/nonexistent_doc_9999.md")


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ActiveDocLinksTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

#!/usr/bin/env python3
"""Offline hygiene guard for the 4-layer documentation lifecycle:
1. Active docs (including L1/L2/L3/decisions/sub-dir READMEs) have zero broken relative links.
2. Active L2/L3 specs and ADRs carry uniform YAML frontmatter (`status`, `verified_at`, `source_of_truth`).
3. Multi-agent onboarding & physical archive-exclusion scaffolding exists (`AGENTS.md`, `.rgignore`,
   `design/status/HANDOFF.md`, `design/decisions/README.md`, and sub-directory routing READMEs).
"""
from __future__ import annotations

import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
LINK_RE = re.compile(r"\[[^\]]*\]\(([^)#]+)")
FRONTMATTER_RE = re.compile(r"\A---\n(.*?)\n---\n", re.S)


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
        "design/decisions",
        "design/development",
        "design/ops",
        "design/status",
    ):
        d = root / folder
        if d.is_dir():
            docs.extend(sorted(d.glob("*.md")))
    return docs


def iter_frontmatter_targets(root: pathlib.Path = ROOT) -> list[pathlib.Path]:
    targets: list[pathlib.Path] = []
    for rel_dir, pattern in (
        ("design/architecture", "OpenLumind*.md"),
        ("design/decisions", "ADR-*.md"),
        ("design/development", "[0-9][0-9]_*.md"),
        ("design/ops", "*.md"),
    ):
        d = root / rel_dir
        if not d.is_dir():
            continue
        for p in sorted(d.glob(pattern)):
            if p.name == "README.md":
                continue
            targets.append(p)
    return targets


def check_frontmatter(text: str) -> list[str]:
    m = FRONTMATTER_RE.match(text)
    if not m:
        return ["missing leading YAML frontmatter (`---`)"]
    block = m.group(1)
    missing = [
        key
        for key in ("status", "verified_at", "source_of_truth")
        if not re.search(rf"^{key}:\s*\S+", block, re.M)
    ]
    return [f"missing frontmatter key `{k}`" for k in missing]


def find_broken_links_in_text(md_path: pathlib.Path, text: str) -> list[tuple[str, str]]:
    broken: list[tuple[str, str]] = []
    for m in LINK_RE.finditer(text):
        target = m.group(1).strip()
        if not target or target.startswith(("http://", "https://", "mailto:", "file://")):
            continue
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

    def test_four_layer_scaffolding_frontmatter_and_handoff_exist(self) -> None:
        required_files = [
            "AGENTS.md",
            ".rgignore",
            "design/status/HANDOFF.md",
            "design/status/README.md",
            "design/architecture/README.md",
            "design/decisions/README.md",
            "design/ops/README.md",
            "design/archive/README.md",
        ]
        for rel in required_files:
            self.assertTrue((ROOT / rel).is_file(), f"Missing required doc-architecture file: {rel}")

        rgignore = (ROOT / ".rgignore").read_text(encoding="utf-8")
        self.assertIn("design/archive/", rgignore, ".rgignore must shield design/archive/")

        # Anti-bloat guard: design/status/ retains only recent milestone logs (max 3; archive older)
        active_logs = list((ROOT / "design/status").glob("session_log_*.md"))
        self.assertLessEqual(
            len(active_logs),
            3,
            f"design/status/ has {len(active_logs)} session logs (max 3); git mv older ones to design/archive/sessions/",
        )

        fm_targets = iter_frontmatter_targets(ROOT)
        self.assertGreaterEqual(len(fm_targets), 16)
        issues: list[str] = []
        for p in fm_targets:
            errs = check_frontmatter(p.read_text(encoding="utf-8", errors="ignore"))
            for e in errs:
                issues.append(f"{p.relative_to(ROOT)}: {e}")
        self.assertEqual(issues, [], "Frontmatter validation failures:\n" + "\n".join(issues))

    def test_mutation_broken_link_and_missing_frontmatter_are_detected(self) -> None:
        fake = "详见 [不存在的历史文档](design/status/nonexistent_doc_9999.md)。"
        broken = find_broken_links_in_text(ROOT / "INDEX.md", fake)
        self.assertEqual(len(broken), 1)
        self.assertEqual(broken[0][1], "design/status/nonexistent_doc_9999.md")
        self.assertTrue(check_frontmatter("# Heading without frontmatter\n"))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ActiveDocLinksTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.testsRun - len(result.failures) - len(result.errors)
    print(f"{passed}/{result.testsRun} passed")
    raise SystemExit(0 if result.wasSuccessful() else 1)

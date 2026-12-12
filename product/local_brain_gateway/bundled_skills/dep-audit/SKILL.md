---
name: dep-audit
description: "查这个项目的依赖（第三方包）有没有已知漏洞时读：「依赖有没有漏洞」「检查一下用的库安不安全」「npm audit 一下」「这些包要不要升级」，或者用户敲 /dep-audit。讲一次查完整个项目锁住的依赖、按在野利用和利用概率排先后、核对代码有没有真的调到出问题的地方、升到哪个版本、用包管理器升级再复查、报告里写明哪些没查。查自己写的代码有没有漏洞读 find-bugs 或 security-review。"
---

# Checking dependencies for known vulnerabilities

The deliverable is a short list of the known vulnerabilities that matter in this project, highest risk first — each with the package and version that has it, whether this project actually reaches the vulnerable code, and the version that fixes it — plus one sentence on what was not checked. Not a dump of every advisory, and never "no vulnerabilities" for something that was not checked.

## 1. Check every locked dependency in one call
Call lookup with source=osv and path set to the project folder (or to one lockfile). It finds the lockfiles under that folder (package-lock.json, pnpm-lock.yaml, yarn.lock, bun.lock, Cargo.lock, go.mod, poetry.lock, uv.lock, Pipfile.lock, requirements*.txt, Gemfile.lock, composer.lock, packages.lock.json, gradle.lockfile, pubspec.lock, mix.lock), checks every locked version against OSV in one batch, and returns the hits ranked by real-world risk: confirmed exploitation in the wild (CISA KEV) first, then the EPSS exploit probability, then severity. Only package names and versions leave the machine.
Read the header before the hits: which lockfiles were read, how many packages each had, and what was not checked — git, local-path and workspace dependencies, requirements lines without an exact == pin, files that failed to parse, files in the core zone. Those are gaps, not clean results; they go into your report.
A project with only a manifest (package.json, pyproject.toml, pom.xml, build.gradle) has version ranges, not installed versions. Do not create or update a lockfile just to audit; say which versions could not be resolved. Generating one with the project's own package manager is a separate step the user agrees to.
If OSV could not be reached, the audit did not happen: say so. Never fill the gap from memory.

## 2. Decide whether each hit matters here
A vulnerable version in the lockfile is a lead, not a finding. Work from the top of the ranking:
- What is vulnerable: the advisory summary, the affected functions or modules when the result lists them, and the fix commit (open it with web_fetch or repo when the summary does not say which function, option or input is involved). lookup with source=osv and the advisory id returns the full record.
- Does this project reach it: search for imports of the package and calls to the affected function or feature; check whether the affected option or code path is enabled; check whether the package ships at runtime or only runs in tests, builds or dev tooling (the result marks dev dependencies when the lockfile records it).
- Classify each one as reachable (cite the file and line of the call), not reachable (say why: never imported, feature off, test-only tool) or unknown (say what you could not establish). A quick search that found nothing is "unknown", not "not reachable".

## 3. Fix, when the user asked for fixes
A request to check or to list ("有没有漏洞", "检查一下依赖") is answered with the report. Fix when the user asked for fixes or says go ahead.
- Upgrade to the fixed version the result gives for the installed version's branch. When the result says one version clears every vulnerability in that package, use it; prefer staying within the same major version, and read the package's changelog before taking a major upgrade.
- A transitive dependency is fixed by upgrading the direct dependency that pulls it in or, when that is not possible yet, through the package manager's own override (npm overrides, pnpm overrides, yarn resolutions, cargo update -p, a pip constraint). Never hand-edit a lockfile.
- Let the package manager rewrite the lockfile, then run the project's tests and build.
- Run lookup with source=osv on the updated lockfile again: the hits being gone in that second result is the evidence that the fix landed.
- No fixed version: say so and give the advisory's mitigation (turn the feature off, a configuration change, replace the package); do not call it fixed.

## 4. Report
Plain language, highest risk first, one or two lines per vulnerability: package and version → what it lets an attacker do → reachable here or not, with the evidence → exploited in the wild / EPSS → the fix version and whether you applied it. Then one sentence on what was not checked. Every CVE id, version and score you state comes from a lookup result in this conversation, never from memory.

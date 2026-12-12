---
name: cve
description: "用户问到某一个具体漏洞时读：给了 CVE 编号（CVE-2021-44228）或 GHSA / PYSEC / RUSTSEC / GO 公告编号，「这个漏洞影不影响我」「Log4Shell 怎么修」，或者用户敲 /cve。讲怎么取完整记录、从补丁看懂它和触发条件、在用户真正跑它的地方核版本和配置、修复版本和暂时升不了时的缓解办法。查整个项目依赖的漏洞读 dep-audit。"
---

# Looking into a CVE or security advisory

The deliverable is an answer the user can act on: what the vulnerability is, whether their project or machine is affected — with the version and file or command the answer rests on — and what to do about it.

## 1. Get the record
- A CVE id: lookup with source=cve and the id. It returns the NVD record: description, severity, weakness type, the affected and fixed versions the publisher gave, affected products, whether it is exploited in the wild (CISA KEV) and CISA's assessment, the EPSS probability, the open-source packages and version ranges OSV maps it to, and patch links.
- A GHSA, PYSEC, RUSTSEC, GO or other advisory id: lookup with source=osv and the id.
- Only a product or library name: lookup with source=cve and keywords returns the newest matching CVEs; for an open-source package, lookup with source=osv, the package and its ecosystem lists its known vulnerabilities.
- A CVE too new for NVD returns nothing: find the vendor's advisory with web_search and say the record is not in NVD yet.
CVE ids, affected ranges, fixed versions and scores come from these results, never from memory.

## 2. Understand it from the fix
Open the patch or fix commit among the references (web_fetch or repo) and the vendor advisory. From them, say in plain words which component and which input are involved, what an attacker gets (code execution, reading data, denial of service…), and the preconditions: reachable over the network or only locally, authentication needed, a non-default option or feature that has to be on. The preconditions decide whether it matters to this user.

## 3. Is the user affected
Find the component and its version where the user actually runs it:
- In a project: lookup with source=osv and path (the project folder or a lockfile) shows whether the locked version is affected; the package manager's own listing (npm ls <pkg>, pnpm why <pkg>, pip show <pkg>, cargo tree -i <crate>, go list -m all, mvn dependency:tree) shows which dependency pulls it in.
- On a machine, server or container the user named: read the installed version with the system's or the program's own command (dpkg -l, rpm -q, apk info -v, brew list --versions, <program> --version).
Compare that version with the affected ranges, then check the preconditions from step 2 against their code and configuration — is the vulnerable function called, is the feature on. Answer affected, not affected or cannot tell, naming the version and the file or command output you based it on.

## 4. What to do
The fixed version for their branch and how to upgrade with their package manager or system; the vendor's mitigation when they cannot upgrade yet; when it is in CISA KEV, say it is being exploited and should be handled first. To apply the fix in a project, upgrade through the package manager, run the tests, and run lookup with source=osv on the lockfile again to show it is gone.

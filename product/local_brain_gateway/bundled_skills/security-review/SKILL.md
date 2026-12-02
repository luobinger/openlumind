---
name: security-review
description: "Security review of the pending changes, or of the files / PR the user names: injection, authentication and access control, secrets, path traversal, SSRF, XSS, unsafe deserialization, crypto misuse, vulnerable dependencies. Each finding comes with a severity and a concrete exploit scenario. Use when the user asks for a security review or audit, or to check a change for vulnerabilities."
---

# Security review

Default scope: uncommitted changes plus this branch's commits that aren't on its base branch (git diff against the merge base, and the working tree). If the user names files, a directory or a PR, review that instead.

## How to review

1. **Map the change.** Entry points (HTTP handlers, CLI arguments, IPC or desktop-shell commands, message handlers, file parsers), where untrusted data comes from, and where it ends up: SQL, shell, file paths, HTML, URLs, eval, deserializers, logs.
2. **Read both ends.** For every flow from untrusted input to a sink, read the real code at the entry and at the use with read_file. A finding needs the line where the data comes in and the line where it's used.
3. **Check, for each flow:**
   - Injection: SQL / NoSQL, shell commands, template strings, LDAP, regex built from input.
   - Paths: traversal (`..`, absolute paths, symlinks), writes outside the intended directory.
   - Requests the server makes to user-supplied URLs (SSRF): internal addresses, redirects, DNS rebinding.
   - Output: XSS through unescaped HTML, `innerHTML`, markdown renderers, `dangerouslySetInnerHTML`.
   - Auth: missing checks on new endpoints, object IDs taken from the request without an ownership check, privilege changes.
   - Secrets: keys or tokens in code, logs, error messages or client bundles.
   - Crypto: home-made schemes, non-constant-time comparison of secrets, weak randomness for tokens.
   - Deserialization of untrusted data into objects or code.
4. **Dependencies.** If a lockfile or manifest changed, check the new or updated packages with lookup (cve / osv sources). If a source couldn't be reached, say "not checked" for it — never "no known vulnerabilities" when the lookup failed.
5. **Report with report_findings**, one finding per issue:
   - severity high: exploitable without special access (remote code execution, data leak, account takeover);
   - medium: needs an authenticated attacker or specific conditions;
   - low: defense in depth.
   Every finding needs file, line and a failure_scenario: the concrete input and what the attacker gets. If you can't confirm it's exploitable, say "unverified" in the summary instead of raising the severity.
6. Don't fix unless the user asks; put the fix in each finding's detail.

False positives cost trust. Before reporting, check whether the input is already validated or escaped elsewhere; skip test-only code and issues with no reachable input.

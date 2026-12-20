# OpenLumind Next Local Gateway Resource Notice

This directory contains the controlled, standalone input resources packaged into
the OpenLumind Next local brain gateway.

## Ownership & Provenance

- **Standalone Next inputs**: Next gateway builds read solely from this directory
  together with `product/local_brain_gateway/zh_terms.json` and
  `product/local_brain_gateway/bundled_skills/`.
- **Third-party attributions preserved**:
  - Existing compatibility bundles outside this directory remain untouched in place
    with their original third-party license files.
  - Each bundled skill under `product/local_brain_gateway/bundled_skills/` retains
    its original `LICENSE` / `LICENSE.txt` and author attributions verbatim
    (including third-party copyright notices and software engineering author
    citations).
  - Security/analysis knowledge domains (`penetration-testing`,
    `reverse-engineering`) are carried read-only verbatim and remain excluded from
    automatic prompt injection.
- **Non-distributed audit records**: Development-side provenance and dataset
  exclusion records (including categories, counts, and review reasons) are kept
  separately outside the distributed runtime bundle, ZIP export, and frozen
  executable.
- **Integrity**: Every file in this directory is listed with its SHA-256 digest in
  `manifest.json`, and runtime packages pin all member digests in
  `resource-manifest.json` using a strict allow-listed schema.
  `product/scripts/build_brain_next.py` fails closed on missing, extra, corrupt,
  or disallowed resources.

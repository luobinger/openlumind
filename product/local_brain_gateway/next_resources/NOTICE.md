# OpenLumind Next Local Gateway Resource Notice

This directory (`product/local_brain_gateway/next_resources/`) contains the controlled,
auditable, standalone input resources packaged into the OpenLumind Next local brain gateway.

## Ownership & Provenance

- **No legacy v2 fallback**: Next gateway builds read solely from this directory plus
  `product/local_brain_gateway/zh_terms.json` and `product/local_brain_gateway/bundled_skills/`.
  They do not read `product/local_brain_gateway/legacy_resources/`, `product/server/prompts/`,
  or `product/server/knowledge/`.
- **Third-party attributions preserved**:
  - `product/local_brain_gateway/legacy_resources/` remains untouched in place with its
    original third-party MIT license file.
  - Each bundled skill under `product/local_brain_gateway/bundled_skills/` retains its own
    original `LICENSE` / `LICENSE.txt` and author attributions verbatim (including
    third-party copyright notices and software engineering author citations).
  - Security/analysis knowledge domains (`penetration-testing`, `reverse-engineering`) are
    carried read-only verbatim and remain excluded from automatic prompt injection.
- **Excluded / blocked shared datasets**: See `manifest.json` (`excluded` array) for exact
  categories, file counts, and reasons (cloud-captured legacy manuals, presigned legacy
  object-storage office catalogs, cloud-captured unverified backend note, and design blueprint
  catalogs pointing to legacy hosted assets).
- **Integrity**: Every file in this directory is listed with its SHA-256 digest in
  `manifest.json`. `product/scripts/build_brain_next.py` fails closed on missing, extra,
  corrupt, or disallowed resources.

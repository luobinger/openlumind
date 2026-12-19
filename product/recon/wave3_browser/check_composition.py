#!/usr/bin/env python3
"""Retired historical patch-composition check.

Phase 4-B2 retired the legacy `product/app/dist` patch pipeline and moved the
browser/context patch scripts to the historical 归档区.  The active chain must
not execute retired legacy patch code (P2-9).  Active composition coverage now
lives in `product/recon/wave3_integration/test_patch_composition.py` against
maintained Next modules; the historical patch-composition test is isolated in
the archive tests directory.  This entry stays only to fail loudly if an old
command still points at it instead of silently falling back to retired scripts.
"""
import sys


def main():
    print(
        'check_composition.py is retired: legacy app/dist patch composition check; '
        'active chain runs active guards only. '
        'See product/recon/wave3_integration/test_patch_composition.py.',
        file=sys.stderr,
    )
    return 2


if __name__ == '__main__':
    raise SystemExit(main())

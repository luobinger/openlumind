#!/usr/bin/env python3
"""Non-distributed legacy profile entrypoint for the local brain gateway.

Keeps legacy resource path resolution (`legacy_resources/`, shared
`product/server/prompts/`, and `product/server/knowledge/`) outside the Next
runtime modules (`brain.py`, `prompt_graph_v3.py`, `context_policy.py`) and
outside PyInstaller bundles.

Usage:
  python3 product/legacy-compat/gateway_profile.py --print-env
  python3 product/legacy-compat/gateway_profile.py --exec <command> [args...]
  python3 product/legacy-compat/gateway_profile.py
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shlex
import sys

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_GATEWAY_DIR = REPO_ROOT / "product" / "local_brain_gateway"


def resolve_legacy_paths(gateway_dir: Path | None = None) -> dict[str, Path]:
    """Compute explicit legacy resource paths relative to `gateway_dir`."""
    gw = Path(gateway_dir or DEFAULT_GATEWAY_DIR).resolve()
    product = gw.parent
    legacy_resources = gw / "legacy_resources"
    prompts_dir = legacy_resources / "prompts"
    server_knowledge = product / "server" / "knowledge"
    knowledge_dir = server_knowledge if server_knowledge.is_dir() else (legacy_resources / "knowledge")
    prompts_v3_dir = product / "server" / "prompts"
    if not prompts_v3_dir.exists() and legacy_resources.is_symlink():
        prompts_v3_dir = legacy_resources.resolve(strict=True).parents[1] / "server" / "prompts"
    return {
        "prompts_dir": prompts_dir,
        "knowledge_dir": knowledge_dir,
        "prompts_v3_dir": prompts_v3_dir,
    }


def configure_legacy_env(
    env: dict[str, str] | None = None,
    gateway_dir: Path | None = None,
) -> dict[str, str]:
    """Populate explicit legacy resource env vars without clobbering caller overrides."""
    target = os.environ if env is None else env
    paths = resolve_legacy_paths(gateway_dir)
    target.setdefault("OPENLUMIND_PROFILE", "legacy")
    target.setdefault("PROMPTS_DIR", str(paths["prompts_dir"]))
    target.setdefault("KNOWLEDGE_DIR", str(paths["knowledge_dir"]))
    target.setdefault("OPENLUMIND_PROMPTS_V3_DIR", str(paths["prompts_v3_dir"]))
    return target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--gateway-dir",
        type=Path,
        default=DEFAULT_GATEWAY_DIR,
        help="Path to local_brain_gateway directory",
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--print-env", action="store_true", help="Print POSIX export statements")
    group.add_argument("--exec", nargs=argparse.REMAINDER, dest="exec_cmd", help="Exec command with legacy env")
    args = parser.parse_args(argv)

    env = dict(os.environ)
    configure_legacy_env(env, args.gateway_dir)

    if args.print_env:
        for key in (
            "OPENLUMIND_PROFILE",
            "PROMPTS_DIR",
            "KNOWLEDGE_DIR",
            "OPENLUMIND_PROMPTS_V3_DIR",
        ):
            print(f"export {key}={shlex.quote(env[key])}")
        return 0

    if args.exec_cmd is not None:
        if not args.exec_cmd:
            parser.error("--exec requires a command")
        os.execvpe(args.exec_cmd[0], args.exec_cmd, env)

    gw = args.gateway_dir.resolve()
    os.execvpe(sys.executable, [sys.executable, str(gw / "gateway.py")], env)


if __name__ == "__main__":
    raise SystemExit(main())

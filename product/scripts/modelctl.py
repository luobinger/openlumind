#!/usr/bin/env python3
"""Manage OpenLumind custom models (list/add/use/remove)."""
import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "local_brain_gateway"))
import models


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    sub.add_parser("active")
    add = sub.add_parser("add")
    add.add_argument("--id", required=True)
    add.add_argument("--name", required=True)
    add.add_argument("--protocol", default="openai",
                     choices=["openai", "anthropic", "xai", "xai_responses"])
    add.add_argument("--key", default="magpie")
    add.add_argument("--group", default="自定义模型")
    add.add_argument("--context", type=int, default=200000)
    add.add_argument("--upstream-base", default="",
                     help="real relay endpoint; empty = gateway env UPSTREAM_BASE")
    add.add_argument("--upstream-key", default="",
                     help="real relay key, stored server-side only; empty = env UPSTREAM_KEY")
    use = sub.add_parser("use"); use.add_argument("id")
    rm = sub.add_parser("remove"); rm.add_argument("id")
    a = ap.parse_args()
    if a.cmd == "list":
        print(json.dumps(models.list_models(), ensure_ascii=False, indent=2))
    elif a.cmd == "active":
        print(json.dumps(models.active_model(), ensure_ascii=False, indent=2))
    elif a.cmd == "add":
        m = models.update_model({"id": a.id, "name": a.name, "apiKey": a.key, "group": a.group,
                                 "protocol": a.protocol, "reportedContext": a.context,
                                 "baseUrl": "http://127.0.0.1:8787",
                                 "upstreamBase": a.upstream_base, "upstreamKey": a.upstream_key})
        print(json.dumps(models.redact(m), ensure_ascii=False, indent=2))
    elif a.cmd == "use":
        print(json.dumps(models.set_active(a.id), ensure_ascii=False, indent=2))
    elif a.cmd == "remove":
        print(json.dumps(models.remove_model(a.id), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

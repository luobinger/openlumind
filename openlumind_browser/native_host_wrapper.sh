#!/usr/bin/env bash
exec /Users/luobinger/projects/10.openlumind/local_brain_gateway/.venv/bin/python \
  /Users/luobinger/projects/10.openlumind/openlumind_browser/native_host.py \
  2>>/tmp/openlumind_native_host.err

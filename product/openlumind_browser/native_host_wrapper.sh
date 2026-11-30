#!/usr/bin/env bash
exec /Users/luobinger/projects/10.openlumind/product/local_brain_gateway/.venv/bin/python \
  /Users/luobinger/projects/10.openlumind/product/openlumind_browser/native_host.py \
  2>>/tmp/openlumind_native_host.err

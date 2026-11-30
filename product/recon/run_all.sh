#!/usr/bin/env bash
# Run every reconstruction test + the browser mock harness; print a total.
set -u
cd "$(dirname "$0")/.."
PY="./local_brain_gateway/.venv/bin/python"
tot=0; files=0; bad=""
for f in $(ls recon/*/test_*.py local_brain_gateway/test_lc1.py 2>/dev/null | sort); do
  out=$("$PY" "$f" 2>&1); rc=$?
  # rc counts as failure too: a test that dies before printing a verdict (killed,
  # hard crash) used to look like a passing file with zero assertions.
  if [ "$rc" -ne 0 ] || echo "$out" | grep -qiE 'Traceback|AssertionError|Error:'; then bad="$bad $f"; fi
  n=$(echo "$out" | grep -oE '[0-9]+/[0-9]+ (passed|core passed)' | tail -1 | grep -oE '^[0-9]+')
  [ -z "$n" ] && n=0
  verdict=$(echo "$out" | grep -oE '[0-9]+/[0-9]+ (passed|core passed)' | tail -1)
  [ -z "$verdict" ] && verdict="(no verdict; rc=$rc)"
  printf "%-52s %s\n" "$f" "$verdict"
  tot=$((tot+n)); files=$((files+1))
done
node_out=$(node recon/browser_ext/mock_harness.mjs 2>&1 | grep -E '[0-9]+/[0-9]+ passed' | tail -1)
node_n=$(echo "$node_out" | grep -oE '^[0-9]+')
printf "%-52s %s\n" "recon/browser_ext/mock_harness.mjs" "$node_out"
echo "------------------------------------------------------------"
echo "test files: $files   python assertions: $tot   node: ${node_n:-0}   combined: $((tot+${node_n:-0}))"
[ -n "$bad" ] && { echo "FAILURES:$bad"; exit 1; } || { echo "ALL GREEN"; }

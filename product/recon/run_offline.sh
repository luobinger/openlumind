#!/usr/bin/env bash
# Offline subset of the recon suite: everything that needs no live service
# (gateway at :8787, running app, Chrome native-messaging manifest, Keychain,
# pasteboard, docker). CI runs this; developers can run it with the gateway down.
#
#   product/recon/run_offline.sh            # run
#   product/recon/run_offline.sh --list     # show what is included/excluded
set -u
cd "$(dirname "$0")/.."                     # product/
PY="./local_brain_gateway/.venv/bin/python"

# Directories whose tests need a live external: reason spelled out so nobody
# "helpfully" adds them back to CI without solving the dependency first.
# dist-dependent batches (dist2/bootstrap2/brand2) need `app/dist`, which is
# gitignored: a fresh CI checkout does not have it. They stay in locally.
if [ ! -d app/dist ]; then
  EXCLUDE_DIRS="mse gap_v2batch clipboard secret_vault system_control browser_v3 dist2 bootstrap2 brand2 stringtab2 endpoints2"
  echo "[offline] app/dist absent -> skipping dist-dependent batches"
else
  EXCLUDE_DIRS="mse gap_v2batch clipboard secret_vault system_control browser_v3"
fi
EXCLUDE_FILES="recon/browser_ext/test_openlumind_native_host.py"

included() {
  case " $EXCLUDE_DIRS " in *" $1 "*) return 1 ;; esac
  return 0
}

if [ "${1:-}" = "--list" ]; then
  echo "included:"
  for d in recon/*/; do
    d=${d%/}; d=${d#recon/}
    [ -z "$(ls recon/$d/test_*.py 2>/dev/null)" ] && continue
    included "$d" && echo "  recon/$d"
  done
  echo "excluded (need a live service): $EXCLUDE_DIRS"
  echo "excluded file: $EXCLUDE_FILES"
  exit 0
fi

tot=0; files=0; bad=""
while IFS= read -r f; do
  skip=0
  dir=$(echo "$f" | cut -d/ -f2)
  included "$dir" || skip=1
  for x in $EXCLUDE_FILES; do [ "$f" = "$x" ] && skip=1; done
  [ "$skip" = 1 ] && continue
  out=$("$PY" "$f" 2>&1); rc=$?
  if [ "$rc" -ne 0 ] || echo "$out" | grep -qiE 'Traceback|AssertionError|Error:'; then bad="$bad $f"; fi
  n=$(echo "$out" | grep -oE '[0-9]+/[0-9]+ (passed|core passed)' | tail -1 | grep -oE '^[0-9]+')
  [ -z "$n" ] && n=0
  verdict=$(echo "$out" | grep -oE '[0-9]+/[0-9]+ (passed|core passed)' | tail -1)
  [ -z "$verdict" ] && verdict="(no verdict; rc=$rc)"
  printf "%-52s %s\n" "$f" "$verdict"
  tot=$((tot+n)); files=$((files+1))
done < <(ls recon/*/test_*.py local_brain_gateway/test_lc1.py 2>/dev/null | sort)

node_out=$(node recon/browser_ext/mock_harness.mjs 2>&1 | grep -E '[0-9]+/[0-9]+ passed' | tail -1)
node_n=$(echo "$node_out" | grep -oE '^[0-9]+' || true)
printf "%-52s %s\n" "recon/browser_ext/mock_harness.mjs" "${node_out:-(no verdict)}"
echo "------------------------------------------------------------"
echo "offline: $files files, $tot python assertions, node ${node_n:-0}, combined $((tot+${node_n:-0}))"
[ -n "$bad" ] && { echo "FAILURES:$bad"; exit 1; } || { echo "ALL GREEN"; }

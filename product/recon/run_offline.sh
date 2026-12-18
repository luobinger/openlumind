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
# Phase 4-B2 cutover retired legacy `app/dist` (prepare_dist.sh) in favor of pure-source
# `app/dist-next`. When legacy `app/dist` is absent, exclude legacy `app/dist`-only audit batches:
#   dist2 bootstrap2 brand2 stringtab2 endpoints2 managed_bootstrap
# All gateway, protocol, prompt_v3, agent_runtime, wave3, browser_ext, and hygiene checks still run.
if [ ! -d app/dist ]; then
  EXCLUDE_DIRS="mse gap_v2batch clipboard secret_vault system_control browser_v3 dist2 bootstrap2 brand2 stringtab2 endpoints2 managed_bootstrap"
  echo "[offline] INFO: legacy app/dist retired (pure-source dist-next active); excluding legacy app/dist-only batches"
  DEFAULT_MIN_FILES=100
  DEFAULT_MIN_COMBINED=1050
else
  EXCLUDE_DIRS="mse gap_v2batch clipboard secret_vault system_control browser_v3"
  DEFAULT_MIN_FILES=115
  DEFAULT_MIN_COMBINED=722
fi
# Historical evidence checks are archived separately from these product regressions.
ARCHIVE_DIRS="cloudbaseline toolscatalog2 recount2"
EXCLUDE_FILES="recon/browser_ext/test_openlumind_native_host.py recon/skills2/test_skill_inventory.py"

# Baseline floors; guard against silent assertion/file drops.
MIN_FILES="${OPENLUMIND_OFFLINE_MIN_FILES:-$DEFAULT_MIN_FILES}"
MIN_COMBINED="${OPENLUMIND_OFFLINE_MIN_ASSERTIONS:-$DEFAULT_MIN_COMBINED}"

included() {
  case " $EXCLUDE_DIRS $ARCHIVE_DIRS " in *" $1 "*) return 1 ;; esac
  return 0
}

list_offline_files() {
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    skip=0
    dir=$(echo "$f" | cut -d/ -f2)
    included "$dir" || skip=1
    for x in $EXCLUDE_FILES; do [ "$f" = "$x" ] && skip=1; done
    [ "$skip" = 1 ] && continue
    printf '%s\n' "$f"
  done < <(
    ls recon/*/test_*.py local_brain_gateway/test_lc1.py local_brain_gateway/test_brain.py \
      local_brain_gateway/test_openai_responses.py \
      openlumind_browser/test_native_host.py 2>/dev/null
    if [ -d app/dist ]; then ls release/*/test_*.py 2>/dev/null; fi
  )
}

if [ "${1:-}" = "--list" ]; then
  echo "included:"
  list_offline_files | sed 's/^/  /'
  echo "excluded (need a live service): $EXCLUDE_DIRS"
  echo "excluded archived evidence: $ARCHIVE_DIRS"
  echo "excluded file: $EXCLUDE_FILES"
  exit 0
fi

tot=0; denom_tot=0; files=0; bad=""
while IFS= read -r f; do
  out=$("$PY" "$f" 2>&1); rc=$?
  if [ "$rc" -ne 0 ] || echo "$out" | grep -qE '^Traceback \(most recent call last\):|^([[:alnum:]_.]*Error):'; then bad="$bad $f"; fi
  verdict=$(echo "$out" | grep -oE '[0-9]+/[0-9]+ (passed|core passed)' | tail -1)
  if [ -n "$verdict" ]; then
    n=$(echo "$verdict" | grep -oE '^[0-9]+')
    d=$(echo "$verdict" | sed -E 's|^([0-9]+)/([0-9]+).*|\2|')
    if [ "$n" != "$d" ]; then bad="$bad $f"; fi
  elif echo "$out" | grep -qE '^SKIP '; then
    n=0; d=0
    verdict=$(echo "$out" | grep -E '^SKIP ' | head -1)
  else
    n=0; d=0
    verdict="(no verdict; rc=$rc)"
    bad="$bad $f"
  fi
  printf "%-52s %s\n" "$f" "$verdict"
  tot=$((tot+n)); denom_tot=$((denom_tot+d)); files=$((files+1))
done < <(list_offline_files)

node_test=recon/browser_ext/mock_harness.mjs
node_log=$(node "$node_test" 2>&1); node_rc=$?
node_verdict=$(printf '%s\n' "$node_log" | tail -1)
node_n=0
if [[ $node_rc == 0 && $node_verdict =~ ^([1-9][0-9]*)/([1-9][0-9]*)\ passed$ ]] && [[ ${BASH_REMATCH[1]} == "${BASH_REMATCH[2]}" ]]; then
  node_n=${BASH_REMATCH[1]}
  printf '%s\n' "$node_log" | grep '^SKIP ' || true
  printf '%-52s %s\n' "$node_test (OpenLumind)" "$node_verdict"
else
  printf '%s: failed (rc=%s)\n%s\n' "$node_test" "$node_rc" "$node_log" >&2
  bad="$bad $node_test"
fi
combined=$((tot+${node_n:-0}))
combined_denom=$((denom_tot+${node_n:-0}))
echo "------------------------------------------------------------"
echo "offline: $files files, $tot/$denom_tot python assertions, node ${node_n:-0}, combined $combined/$combined_denom (floor: files>=$MIN_FILES, assertions>=$MIN_COMBINED)"
if [ "${OPENLUMIND_OFFLINE_ALLOW_SHRINK:-0}" != "1" ]; then
  if [ "$files" -lt "$MIN_FILES" ]; then
    echo "FAIL: offline file count $files < floor $MIN_FILES" >&2
    bad="$bad [floor:files]"
  fi
  if [ "$combined" -lt "$MIN_COMBINED" ]; then
    echo "FAIL: combined assertions $combined < floor $MIN_COMBINED" >&2
    bad="$bad [floor:assertions]"
  fi
fi
[ -n "$bad" ] && { echo "FAILURES:$bad"; exit 1; } || { echo "ALL GREEN"; }

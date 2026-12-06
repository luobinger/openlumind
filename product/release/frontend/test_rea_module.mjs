import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rea = require('./ol_rea_module.js');

test('annotation-gated approval matches Phase 0 P0-4 findings (fail-closed)', () => {
  // Explicit readOnlyHint=true -> allow
  assert.equal(
    rea.shouldAutoApproveAnnotationGated({ readOnlyHint: true, destructiveHint: false }),
    true
  );
  // Static analysis writing retained session evidence (inspect_artifact / inspect_analysis_view) -> allow
  assert.equal(
    rea.shouldAutoApproveAnnotationGated({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }),
    true
  );
  // Destructive tools (frida / adb write / browser capture / open_binary) -> must confirm
  assert.equal(
    rea.shouldAutoApproveAnnotationGated({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true
    }),
    false
  );
  // Non-idempotent external device capture (capture_adb_screen / collect_adb_bugreport) -> must confirm
  assert.equal(
    rea.shouldAutoApproveAnnotationGated({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    }),
    false
  );
  // Missing annotations -> fail-closed
  assert.equal(rea.shouldAutoApproveAnnotationGated(null), false);
  assert.equal(rea.shouldAutoApproveAnnotationGated({}), false);

  // Non-REA server falls back untouched
  assert.equal(
    rea.computeToolAutoApprove({ __michael: { approve: 'auto' } }, { annotations: { destructiveHint: true } }, true),
    true
  );
  assert.equal(
    rea.computeToolAutoApprove(
      { __michael: { approve: 'annotation-gated' } },
      { annotations: { readOnlyHint: false, destructiveHint: true } },
      true
    ),
    false
  );
});

test('mergeReaIntoMcpConfig preserves other MCP servers and enforces hot-cold + off', () => {
  const merged = rea.mergeReaIntoMcpConfig(
    {
      servers: { existing: { command: 'uvx', args: ['foo'] } },
      disabled: ['existing-off', 'rea']
    },
    {
      nodePath: '/opt/homebrew/bin/node',
      entryPath: '/Users/u/.openlumind/tools/rea/node_modules/rea-agents/scripts/rea.mjs',
      requireConfirmNonReadonly: true
    }
  );
  assert.deepEqual(merged.mcpServers.existing, { command: 'uvx', args: ['foo'] });
  assert.equal(merged.mcpServers.rea.env.REA_MCP_TOOL_CATALOG_PROFILE, 'hot-cold');
  assert.equal(merged.mcpServers.rea.env.REA_MCP_OUTPUT_SCHEMA_PROFILE, 'off');
  assert.equal(merged.mcpServers.rea.env.MCP_TIMEOUT, '120000');
  assert.equal(merged.mcpServers.rea.env.MCP_TOOL_TIMEOUT, '300000');
  assert.equal(merged.mcpServers.rea.__michael.approve, 'annotation-gated');
  assert.deepEqual(merged.disabled, ['existing-off']);

  const disabled = rea.disableReaInMcpConfig({
    servers: merged.mcpServers,
    disabled: merged.disabled
  });
  assert.ok(disabled.mcpServers.rea);
  assert.deepEqual(disabled.disabled, ['existing-off', 'rea']);
});

test('controller enable/disable transaction enforces compliance, writes skill & cleans up on close', async () => {
  const calls = [];
  let state = {
    schema_version: 1,
    enabled: false,
    compliance_accepted_version: '',
    require_confirm_non_readonly: true,
    auto_disable_on_exit: true,
    active_session_dirty: false,
    source_mode: 'managed',
    custom_entry_path: '',
    pinned_version: '7.0.0'
  };
  let savedMcp = { servers: { keep: { command: 'echo' } }, disabled: [], parse_error: null };

  const invoke = async (cmd, args = {}) => {
    calls.push([cmd, args]);
    if (cmd === 'rea_module_state') return { ...state };
    if (cmd === 'rea_module_save_state') {
      state = { ...state, ...args.patch };
      return { ...state };
    }
    if (cmd === 'rea_probe_env') {
      return {
        node_path: '/opt/homebrew/bin/node',
        node_version: 'v26.13.0',
        node_supported: true,
        node_requirement: '^22.23.4 || ^24.22.1 || >=26.12.1',
        managed_installed: true,
        managed_version: '7.0.0',
        managed_entry: '/Users/u/.openlumind/tools/rea/node_modules/rea-agents/scripts/rea.mjs',
        custom_valid: false
      };
    }
    if (cmd === 'mcp_user_config') return savedMcp;
    if (cmd === 'mcp_save_user_config') {
      const parsed = JSON.parse(args.text);
      savedMcp = { servers: parsed.mcpServers, disabled: parsed.disabled, parse_error: null };
      return '/Users/u/.openlumind/mcp.json';
    }
    if (cmd === 'skills_write_file' || cmd === 'skills_delete' || cmd === 'mcp_disconnect') {
      return 'ok';
    }
    throw new Error('unexpected cmd ' + cmd);
  };

  const ctl = rea.createReaController(invoke);

  // First attempt without compliance acceptance must stop and ask for confirmation
  const r0 = await ctl.enableModule({ acceptCompliance: false });
  assert.equal(r0.ok, false);
  assert.equal(r0.needCompliance, true);
  assert.equal(state.enabled, false);

  // Enable with compliance accepted
  const r1 = await ctl.enableModule({ acceptCompliance: true });
  assert.equal(r1.ok, true);
  assert.equal(state.enabled, true);
  assert.equal(state.active_session_dirty, true);
  assert.ok(savedMcp.servers.keep);
  assert.ok(savedMcp.servers.rea);
  assert.ok(calls.some(([c, a]) => c === 'skills_write_file' && a.name === 'rea-reverse-engineering'));

  // Disable cleans up process, disabled list, skill and dirty flag
  const r2 = await ctl.disableModule({ roots: [''] });
  assert.equal(r2.ok, true);
  assert.equal(state.enabled, false);
  assert.equal(state.active_session_dirty, false);
  assert.ok(savedMcp.disabled.includes('rea'));
  assert.ok(calls.some(([c, a]) => c === 'mcp_disconnect' && a.name === 'rea'));
  assert.ok(calls.some(([c, a]) => c === 'skills_delete' && a.name === 'rea-reverse-engineering'));
});

test('summarizeDoctorReport parses rc=1 valid JSON report cleanly', () => {
  const sum = rea.summarizeDoctorReport({
    ok: true,
    exit_code: 1,
    report: {
      healthy: false,
      providerInspections: [
        { id: 'ghidra', available: false, configured: false, checks: [{ ok: false, detail: 'GHIDRA_INSTALL_DIR not set' }] },
        { id: 'hopper', available: true, configured: true, providerVersion: '5.16', checks: [{ ok: true }] }
      ]
    }
  });
  assert.equal(sum.ok, true);
  assert.equal(sum.providers.length, 2);
  assert.equal(sum.providers[0].id, 'ghidra');
  assert.equal(sum.providers[0].available, false);
  assert.equal(sum.providers[1].available, true);
  assert.equal(sum.providers[1].version, '5.16');
});

test('findMcpPanelHostIn mounts right after .ext-head for real "MCP 服务" heading', () => {
  const pageContainer = {
    querySelector: () => null
  };
  const header = { parentElement: pageContainer };
  const titleEl = {
    textContent: '  MCP 服务  ',
    parentElement: { parentElement: header },
    closest: (sel) => (sel === '.ext-head' ? header : null)
  };
  const fakeDoc = {
    querySelectorAll: () => [titleEl]
  };
  const res = rea.findMcpPanelHostIn(fakeDoc);
  assert.ok(res);
  assert.equal(res.container, pageContainer);
  assert.equal(res.anchor, header);
});

test('loadStateOnly reads local JSON without spawning rea_probe_env on startup', async () => {
  const seen = [];
  const ctl = rea.createReaController(async (cmd) => {
    seen.push(cmd);
    if (cmd === 'rea_module_state') return { enabled: false };
    throw new Error('should not invoke ' + cmd);
  });
  const st = await ctl.loadStateOnly();
  assert.equal(st.enabled, false);
  assert.deepEqual(seen, ['rea_module_state']);
});

test('findBadgeHostIn places badge before .desk-git-chip in Desktop chat header', () => {
  const chatHead = {};
  const gitChip = { parentNode: chatHead };
  const actions = { parentNode: chatHead };
  chatHead.querySelector = (sel) => {
    if (sel === '.desk-git-chip') return gitChip;
    if (sel === '.assistant__actions') return actions;
    return null;
  };
  const fakeDoc = {
    documentElement: { getAttribute: (k) => (k === 'data-ui-mode' ? 'desktop' : null) },
    body: { classList: { contains: () => false } },
    querySelector: (sel) => (sel === '.panel.assistant > .panel__head--assistant' ? chatHead : null)
  };
  const res = rea.findBadgeHostIn(fakeDoc);
  assert.equal(res.mode, 'topbar');
  assert.equal(res.container, chatHead);
  assert.equal(res.before, gitChip);
});

test('findBadgeHostIn falls back to .assistant__actions when no git chip, and .titlebar__actions on overlay/IDE', () => {
  const chatHead = {};
  const actions = { parentNode: chatHead };
  chatHead.querySelector = (sel) => (sel === '.assistant__actions' ? actions : null);
  const firstTitleAction = { id: 'panelBtn' };
  const titleActions = { firstChild: firstTitleAction };

  // Desktop without git chip -> right before .assistant__actions
  const desktopNoGit = {
    documentElement: { getAttribute: (k) => (k === 'data-ui-mode' ? 'desktop' : null) },
    body: { classList: { contains: () => false } },
    querySelector: (sel) => {
      if (sel === '.panel.assistant > .panel__head--assistant') return chatHead;
      if (sel === '.titlebar .titlebar__actions') return titleActions;
      return null;
    }
  };
  const r1 = rea.findBadgeHostIn(desktopNoGit);
  assert.equal(r1.mode, 'topbar');
  assert.equal(r1.container, chatHead);
  assert.equal(r1.before, actions);

  // Desktop with settings overlay -> moves into full-width .titlebar .titlebar__actions
  const desktopOverlay = {
    documentElement: { getAttribute: (k) => (k === 'data-ui-mode' ? 'desktop' : null) },
    body: { classList: { contains: (c) => c === 'has-feature-panel' } },
    querySelector: (sel) => {
      if (sel === '.panel.assistant > .panel__head--assistant') return chatHead;
      if (sel === '.titlebar .titlebar__actions') return titleActions;
      return null;
    }
  };
  const r2 = rea.findBadgeHostIn(desktopOverlay);
  assert.equal(r2.mode, 'topbar');
  assert.equal(r2.container, titleActions);
  assert.equal(r2.before, firstTitleAction);

  // IDE mode -> .titlebar .titlebar__actions
  const ideDoc = {
    documentElement: { getAttribute: (k) => (k === 'data-ui-mode' ? 'ide' : null) },
    body: { classList: { contains: () => false } },
    querySelector: (sel) => (sel === '.titlebar .titlebar__actions' ? titleActions : null)
  };
  const r3 = rea.findBadgeHostIn(ideDoc);
  assert.equal(r3.mode, 'topbar');
  assert.equal(r3.container, titleActions);
  assert.equal(r3.before, firstTitleAction);

  // Fallback when no topbar exists -> floating top-right on body
  const bareBody = { classList: { contains: () => false } };
  const bareDoc = {
    documentElement: { getAttribute: () => null },
    body: bareBody,
    querySelector: () => null
  };
  const r4 = rea.findBadgeHostIn(bareDoc);
  assert.equal(r4.mode, 'floating');
  assert.equal(r4.container, bareBody);
  assert.equal(r4.before, null);
});

test('buildBadgeButtonHtml renders pixel REA icon, 逆向 label, and status dot', () => {
  assert.equal(rea.REA_BADGE_ICON_SRC, '/assets/rea-icon.png');
  const closed = rea.buildBadgeButtonHtml(false);
  assert.match(closed, /aria-expanded="false"/);
  assert.match(closed, /class="ol-rea-badge__icon" src="\/assets\/rea-icon\.png" alt="REA"/);
  assert.match(closed, /class="ol-rea-badge__label ol-rea-badge__extra">逆向<\/span>/);
  assert.match(closed, /class="ol-rea-dot ol-rea-dot--on"/);

  const open = rea.buildBadgeButtonHtml(true);
  assert.match(open, /aria-expanded="true"/);
});

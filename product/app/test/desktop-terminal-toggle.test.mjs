import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const { applyDesktopDomState, deriveDesktopDomState, resolveTerminalToggleTarget } = await import(
  "../src-next/features/workbench/desktopState.ts"
);

describe("desktop terminal entry (desktopState.ts)", () => {
  test("desktop view.toggleTerminal targets the right terminal panel, not settings", () => {
    assert.equal(resolveTerminalToggleTarget("desktop"), "desktop-panel");
    assert.equal(resolveTerminalToggleTarget("ide"), "ide-terminal");
    assert.equal(resolveTerminalToggleTarget("unknown"), "settings");
  });

  test("deriveDesktopDomState mirrors original data-desk-* attributes", () => {
    assert.equal(deriveDesktopDomState("ide", true, true), null);
    assert.deepEqual(deriveDesktopDomState("desktop", false, true), {
      deskPanel: "closed",
      deskTerm: "0",
      deskFiles: "0",
      deskBrowser: "0",
      deskSurface: "code",
      deskSide: "open",
    });
    assert.deepEqual(deriveDesktopDomState("desktop", true, false), {
      deskPanel: "open",
      deskTerm: "1",
      deskFiles: "0",
      deskBrowser: "0",
      deskSurface: "code",
      deskSide: "collapsed",
    });
  });

  test("applyDesktopDomState writes desktop dataset and clears it in other modes", () => {
    const root = { dataset: {} };
    applyDesktopDomState(root, "desktop", true, true);
    assert.equal(root.dataset.deskPanel, "open");
    assert.equal(root.dataset.deskTerm, "1");
    assert.equal(root.dataset.deskFiles, "0");
    assert.equal(root.dataset.deskBrowser, "0");
    assert.equal(root.dataset.deskSurface, "code");
    assert.equal(root.dataset.deskSide, "open");

    applyDesktopDomState(root, "ide", false, false);
    assert.deepEqual(root.dataset, {});
  });
});

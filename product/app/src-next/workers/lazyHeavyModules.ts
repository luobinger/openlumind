/**
 * Lazy-loading entrypoints for heavy optional runtimes (`@xterm/*` and `three` / `globe.gl` /
 * `3d-force-graph`) so Vite 8 emits dedicated `vendor-terminal` and `vendor-3d` chunks
 * without pulling them into the startup entry chunk.
 */

export async function loadTerminalRuntime() {
  const [xterm, fitAddon, webLinksAddon, webglAddon] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
    import("@xterm/addon-web-links"),
    import("@xterm/addon-webgl"),
  ]);
  return { xterm, fitAddon, webLinksAddon, webglAddon };
}

export async function loadThreeRuntime() {
  const [three, forceGraph, globe] = await Promise.all([
    import("three"),
    import("3d-force-graph"),
    import("globe.gl"),
  ]);
  return { three, forceGraph, globe };
}

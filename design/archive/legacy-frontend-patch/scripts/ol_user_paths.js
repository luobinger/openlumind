// The desktop shell uses the same directory name for user-wide native state.
export const userStateDir = '.openlumind';

/** Default user-wide settings/plugins to ~/.openlumind while keeping project .mrdayone portable. */
export function settingsRelativePath(scope = 'user_settings') {
  return (scope === 'project_settings' || scope === 'project' ? '.mrdayone' : userStateDir) + '/settings.json';
}

/** Match the directory Rust adds to PATH after installing an npm-based adapter. */
export function npmInstallPrefix(windows) {
  return windows ? `%USERPROFILE%\\${userStateDir}\\npm-global` : `$HOME/${userStateDir}/npm-global`;
}

let _snapshotCache = null;
let _snapshotAt = 0;
let _snapshotPromise = null;
const SNAPSHOT_TTL_MS = 1200;

export function invalidatePluginUserConfigCache() {
  _snapshotCache = null;
  _snapshotAt = 0;
  _snapshotPromise = null;
}

export async function readPluginUserConfig(invoke, { force = false } = {}) {
  if (typeof invoke !== 'function') return null;
  const now = Date.now();
  if (!force && _snapshotCache && now - _snapshotAt < SNAPSHOT_TTL_MS) {
    return _snapshotCache;
  }
  if (!force && _snapshotPromise) {
    return _snapshotPromise;
  }
  const req = Promise.resolve()
    .then(() => invoke('plugin_user_config_read'))
    .then((snap) => {
      _snapshotCache = snap && typeof snap === 'object' ? snap : null;
      _snapshotAt = Date.now();
      return _snapshotCache;
    })
    .finally(() => {
      if (_snapshotPromise === req) _snapshotPromise = null;
    });
  _snapshotPromise = req;
  return req;
}

export async function readUserSettingsForPlugin(invoke, fallbackReadText, fullPath, opts) {
  if (typeof invoke === 'function') {
    const snap = await readPluginUserConfig(invoke, opts);
    if (snap) {
      if (snap.settingsError) throw new Error(String(snap.settingsError));
      return snap.settingsExists ? String(snap.settingsText || '') : '';
    }
  }
  return fallbackReadText(fullPath);
}

export async function readUserSettingsEntry(invoke, fallbackLoader, home, rels) {
  const rel = Array.isArray(rels) && rels.length ? rels[0] : settingsRelativePath('user_settings');
  if (typeof invoke === 'function') {
    const snap = await readPluginUserConfig(invoke);
    if (snap) {
      return {
        text: !snap.settingsError && snap.settingsExists ? String(snap.settingsText || '') : '',
        rel,
      };
    }
  }
  return fallbackLoader(home, rels);
}

export function createUserScopedFileReader(invoke, fallbackReadText) {
  return async (targetPath) => {
    const normalized = String(targetPath || '').replace(/\\/g, '/');
    if (typeof invoke === 'function' && /\/\.openlumind\/settings\.json$/i.test(normalized)) {
      const snap = await readPluginUserConfig(invoke);
      if (snap) {
        return !snap.settingsError && snap.settingsExists ? String(snap.settingsText || '') : null;
      }
    }
    return fallbackReadText(targetPath);
  };
}

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

export function createUserAgentsIo(invoke, fallbackReadDir, fallbackReadTextFile, expectedHome) {
  const homeNorm = normalizePath(expectedHome);
  const userAgentsDir = homeNorm ? `${homeNorm}/${userStateDir}/agents` : '';
  return {
    async readDir(dir) {
      const dirNorm = normalizePath(dir);
      if (typeof invoke === 'function' && userAgentsDir && dirNorm === userAgentsDir) {
        const snap = await readPluginUserConfig(invoke);
        if (snap) {
          return (snap.agents || []).map((a) => a.name);
        }
      }
      if (typeof invoke === 'function') {
        const snap = await readPluginUserConfig(invoke);
        if (snap && Array.isArray(snap.ccPlugins)) {
          const plugin = snap.ccPlugins.find((p) => `${normalizePath(p.root)}/agents` === dirNorm);
          if (plugin) {
            return (plugin.agentFiles || []).map((a) => a.name);
          }
        }
      }
      return fallbackReadDir(dir);
    },
    async readTextFile(filePath) {
      const fileNorm = normalizePath(filePath);
      if (typeof invoke === 'function' && userAgentsDir && fileNorm.startsWith(`${userAgentsDir}/`)) {
        const fileName = fileNorm.slice(userAgentsDir.length + 1);
        const snap = await readPluginUserConfig(invoke);
        if (snap) {
          const hit = (snap.agents || []).find((a) => a.name === fileName);
          if (hit) {
            if (hit.error) throw new Error(hit.error);
            return String(hit.text || '');
          }
          throw new Error(`agents/${fileName} not found`);
        }
      }
      if (typeof invoke === 'function') {
        const snap = await readPluginUserConfig(invoke);
        if (snap && Array.isArray(snap.ccPlugins)) {
          for (const plugin of snap.ccPlugins) {
            const prefix = `${normalizePath(plugin.root)}/agents/`;
            if (fileNorm.startsWith(prefix)) {
              const fileName = fileNorm.slice(prefix.length);
              const hit = (plugin.agentFiles || []).find((a) => a.name === fileName);
              if (hit) {
                if (hit.error) throw new Error(hit.error);
                return String(hit.text || '');
              }
              throw new Error(`${fileName} not found`);
            }
          }
        }
      }
      return fallbackReadTextFile(filePath);
    },
  };
}

export async function readCcPluginsList(invoke, fallbackLoad) {
  if (typeof invoke === 'function') {
    const snap = await readPluginUserConfig(invoke);
    if (snap && Array.isArray(snap.ccPlugins)) {
      return snap.ccPlugins.map((p) => ({
        dirName: p.dirName,
        root: p.root,
        record: p.record,
      }));
    }
  }
  return fallbackLoad();
}

/** The hooks file the Rust snapshot actually read for a plugin record. */
function hooksRelOf(record) {
  const hooks = record && typeof record.hooks === 'string' ? record.hooks.trim() : '';
  return (hooks || 'hooks/hooks.json').replace(/^\/+/, '');
}

export async function readCcPluginFile(invoke, fallbackReadText, plugin, rel) {
  if (typeof invoke === 'function' && plugin) {
    const snap = await readPluginUserConfig(invoke);
    if (snap && Array.isArray(snap.ccPlugins)) {
      const hit = snap.ccPlugins.find(
        (p) => (plugin.root && normalizePath(p.root) === normalizePath(plugin.root))
          || (plugin.dirName && p.dirName === plugin.dirName),
      );
      if (hit) {
        const relClean = String(rel || '').replace(/^\/+/, '');
        if (/^readme\.md$/i.test(relClean)) return String(hit.readme || '');
        // `record.hooks` may be absent on the caller side; the snapshot carries the record
        // that was actually read, so compare against that instead of trusting "any path".
        if (hit.hooksText && (relClean === 'hooks/hooks.json' || relClean === hooksRelOf(hit.record))) {
          return String(hit.hooksText || '');
        }
      }
    }
  }
  return fallbackReadText(`${plugin?.root || ''}/${rel}`);
}

export async function readPluginHookFile(invoke, fallbackReadText, filePath) {
  const fileNorm = normalizePath(filePath);
  if (typeof invoke === 'function') {
    const snap = await readPluginUserConfig(invoke);
    if (snap && Array.isArray(snap.ccPlugins)) {
      const hit = snap.ccPlugins.find((p) => {
        const root = normalizePath(p.root);
        return root && fileNorm === `${root}/${hooksRelOf(p.record)}`;
      });
      if (hit) {
        return String(hit.hooksText || '');
      }
    }
  }
  return fallbackReadText(filePath);
}

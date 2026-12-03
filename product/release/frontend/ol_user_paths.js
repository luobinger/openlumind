// The desktop shell uses the same directory name for user-wide native state.
export const userStateDir = '.openlumind';

/** Only user-wide settings move; project settings remain portable across tools. */
export function settingsRelativePath(scope) {
  return (scope === 'user_settings' ? userStateDir : '.mrdayone') + '/settings.json';
}

/** Match the directory Rust adds to PATH after installing an npm-based adapter. */
export function npmInstallPrefix(windows) {
  return windows ? `%USERPROFILE%\\${userStateDir}\\npm-global` : `$HOME/${userStateDir}/npm-global`;
}

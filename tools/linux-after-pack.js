'use strict';

// electron-builder afterPack hook for Linux:
// Wraps the unpacked Electron executable in a tiny POSIX shell script so AppImage launches
// automatically pass --ozone-platform=x11 --enable-transparent-visuals before Electron's C++
// main() parses flags (avoiding a re-exec on Wayland desktops like KDE Plasma / CachyOS).
// Users can override with --ozone-platform=<platform> or POE2UC_OZONE_PLATFORM=<platform>.

const fs = require('fs');
const path = require('path');

function wrapLinuxExecutable(appOutDir, executableName) {
  const exePath = path.join(appOutDir, executableName);
  const binPath = `${exePath}.bin`;
  if (!fs.existsSync(exePath)) {
    throw new Error(`linux-after-pack: executable not found at ${exePath}`);
  }
  // Idempotent if called again on the same directory
  if (fs.existsSync(binPath)) return false;
  fs.renameSync(exePath, binPath);
  fs.chmodSync(binPath, 0o755);

  const wrapper = [
    '#!/bin/sh',
    'DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
    'HAS_OZONE=0',
    'for arg in "$@"; do',
    '  case "$arg" in',
    '    --ozone-platform|--ozone-platform=*) HAS_OZONE=1; break ;;',
    '  esac',
    'done',
    'if [ -n "${DISPLAY:-}" ] && [ -z "${POE2UC_OZONE_PLATFORM:-}" ] && [ "$HAS_OZONE" -eq 0 ]; then',
    '  export POE2UC_X11_REEXEC=1',
    `  exec "$DIR/${executableName}.bin" --ozone-platform=x11 --enable-transparent-visuals "$@"`,
    'fi',
    `exec "$DIR/${executableName}.bin" "$@"`,
    '',
  ].join('\n');

  fs.writeFileSync(exePath, wrapper, { mode: 0o755 });
  fs.chmodSync(exePath, 0o755);
  return true;
}

module.exports = async function afterPack(context) {
  if (!context || context.electronPlatformName !== 'linux') return;
  const executableName = (context.packager && context.packager.executableName) || 'poe2-upgrade-checker';
  // In electron-builder 26, afterPack runs before doAddElectronFuses (and afterSign is skipped on Linux).
  // Apply fuses to the real Electron ELF binary now, before renaming it to .bin and writing the shell wrapper.
  if (context.packager && context.packager.config && context.packager.config.electronFuses
      && typeof context.packager.doAddElectronFuses === 'function') {
    await context.packager.doAddElectronFuses(context);
    context.packager.doAddElectronFuses = async () => {};
  }
  wrapLinuxExecutable(context.appOutDir, executableName);
};

module.exports.wrapLinuxExecutable = wrapLinuxExecutable;

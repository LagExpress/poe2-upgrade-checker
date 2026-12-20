'use strict';

// Wayland compatibility: Electron 45+ reads --ozone-platform in C++ before JS runs, so
// app.commandLine.appendSwitch('ozone-platform', 'x11') alone is too late on Wayland sessions.
// Ensure we run under X11 (XWayland) automatically when DISPLAY is set unless the user
// explicitly requested another platform via CLI or POE2UC_OZONE_PLATFORM.

const { spawnSync } = require('child_process');

function isWaylandSession(env = process.env) {
  return process.platform === 'linux' && (env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY);
}

function hasOzoneFlag(argv = process.argv) {
  return argv.some((a) => a === '--ozone-platform' || a.startsWith('--ozone-platform='));
}

function shouldForceX11(argv = process.argv, env = process.env) {
  return process.platform === 'linux'
    && !!env.DISPLAY
    && !env.POE2UC_OZONE_PLATFORM
    && !hasOzoneFlag(argv);
}

function ensureX11Platform() {
  if (!shouldForceX11()) return false;
  const { app } = require('electron');
  app.commandLine.appendSwitch('ozone-platform', 'x11');
  app.commandLine.appendSwitch('enable-transparent-visuals');
  if (isWaylandSession() && !process.env.POE2UC_X11_REEXEC) {
    const res = spawnSync(
      process.execPath,
      [...process.argv.slice(1), '--ozone-platform=x11', '--enable-transparent-visuals'],
      { stdio: 'inherit', env: { ...process.env, POE2UC_X11_REEXEC: '1' } },
    );
    process.exit(res.status == null ? 0 : res.status);
  }
  return true;
}

module.exports = { isWaylandSession, hasOzoneFlag, shouldForceX11, ensureX11Platform };

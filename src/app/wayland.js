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

// Under KDE Plasma Wayland (KWin + XWayland), an X11 overlay with focusable:false and no window
// type is treated as unmanaged and drops below fullscreen pointer hit-testing. type:'notification'
// places it above fullscreen windows while focusable:true (paired with showInactive()) keeps it
// KWin-managed so clicks work directly over PoE2 without stealing focus when shown.
function overlayWindowOptions(opts, platform = process.platform) {
  if (platform !== 'linux') return opts;
  return {
    ...opts,
    type: 'notification',
    focusable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
  };
}

function configureOverlayWindow(win, platform = process.platform) {
  if (!win) return;
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (_) {
    try { win.setAlwaysOnTop(true); } catch (__) { /* ignore */ }
  }
  if (platform === 'linux' && typeof win.setVisibleOnAllWorkspaces === 'function') {
    try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (_) { /* ignore */ }
  }
}

module.exports = {
  isWaylandSession,
  hasOzoneFlag,
  shouldForceX11,
  ensureX11Platform,
  overlayWindowOptions,
  configureOverlayWindow,
};

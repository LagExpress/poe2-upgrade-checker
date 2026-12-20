'use strict';

// Wayland compatibility: Electron 45+ reads --ozone-platform in C++ before JS runs, so
// app.commandLine.appendSwitch('ozone-platform', 'x11') alone is too late on Wayland sessions.
// Ensure we run under X11 (XWayland) automatically when DISPLAY is set unless the user
// explicitly requested another platform via CLI or POE2UC_OZONE_PLATFORM.

const { spawnSync, execFileSync } = require('child_process');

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

// Verified directly against KWin 6 source (window.cpp, x11window.cpp, input.cpp, pointer_input.cpp):
//   - _NET_WM_WINDOW_TYPE_NOTIFICATION sits in NotificationLayer (BELOW active fullscreen PoE2).
//   - override_redirect=1 sits in OverlayLayer, BUT X11Window::isClient() is false so KWin skips
//     pointer clicks in WindowActionInputFilter and PointerInputRedirection::focusUpdate().
//   - _KDE_NET_WM_WINDOW_TYPE_CRITICAL_NOTIFICATION is in SUPPORTED_MANAGED_WINDOW_TYPES_MASK:
//     KWin-managed (override_redirect=0, isClient()=true), frameless (m_wantsNoDecoration=true),
//     acceptsFocus()=true (focusable:true), and placed in CriticalNotificationLayer — strictly
//     ABOVE ActiveLayer (active fullscreen PoE2), so both visibility and clicks work directly!
function overlayWindowOptions(opts, platform = process.platform) {
  if (platform !== 'linux') return opts;
  return {
    ...opts,
    focusable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
  };
}

const PY_X11_OVERLAY = String.raw`
import ctypes, sys

cmd = sys.argv[1] if len(sys.argv) > 1 else ''
xid = int(sys.argv[2]) if len(sys.argv) > 2 else 0
if cmd != 'critical' or xid <= 0:
    sys.exit(0)

X = ctypes.CDLL('libX11.so.6')
c_void_p, c_char_p, c_int, c_ulong = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_ulong
POINTER, CFUNCTYPE = ctypes.POINTER, ctypes.CFUNCTYPE

ERR_HANDLER = CFUNCTYPE(c_int, c_void_p, c_void_p)
_noop_err = ERR_HANDLER(lambda d, e: 0)
X.XSetErrorHandler.argtypes = [ERR_HANDLER]
X.XSetErrorHandler.restype = c_void_p
X.XSetErrorHandler(_noop_err)

X.XOpenDisplay.restype = c_void_p
X.XOpenDisplay.argtypes = [c_char_p]
X.XCloseDisplay.argtypes = [c_void_p]
X.XInternAtom.argtypes = [c_void_p, c_char_p, c_int]
X.XInternAtom.restype = c_ulong
X.XChangeProperty.argtypes = [c_void_p, c_ulong, c_ulong, c_ulong, c_int, c_int, c_void_p, c_int]
X.XFlush.argtypes = [c_void_p]

XA_ATOM = 4
PropModeReplace = 0

d = X.XOpenDisplay(None)
if not d:
    sys.exit(0)
try:
    prop_type = X.XInternAtom(d, b'_NET_WM_WINDOW_TYPE', 0)
    atom_crit = X.XInternAtom(d, b'_KDE_NET_WM_WINDOW_TYPE_CRITICAL_NOTIFICATION', 0)
    atom_notif = X.XInternAtom(d, b'_NET_WM_WINDOW_TYPE_NOTIFICATION', 0)
    atoms = (c_ulong * 2)(atom_crit, atom_notif)
    X.XChangeProperty(d, xid, prop_type, XA_ATOM, 32, PropModeReplace, ctypes.byref(atoms), 2)
    X.XFlush(d)
finally:
    X.XCloseDisplay(d)
`;

function windowXid(win) {
  if (!win || typeof win.getNativeWindowHandle !== 'function') return 0;
  try {
    const buf = win.getNativeWindowHandle();
    return buf && buf.length >= 4 ? buf.readUInt32LE(0) : 0;
  } catch (_) {
    return 0;
  }
}

function applyCriticalWindowType(win, platform = process.platform) {
  if (platform !== 'linux' || !process.env.DISPLAY) return false;
  const xid = windowXid(win);
  if (!xid) return false;
  try {
    execFileSync('python3', ['-c', PY_X11_OVERLAY, 'critical', String(xid)], { timeout: 1000, stdio: 'ignore' });
    return true;
  } catch (_) {
    return false;
  }
}

function configureOverlayWindow(win, platform = process.platform) {
  if (!win) return;
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (_) {
    try { win.setAlwaysOnTop(true); } catch (__) { /* ignore */ }
  }
  if (platform === 'linux' && typeof win.setVisibleOnAllWorkspaces === 'function') {
    try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (_) { /* ignore */ }
  }
  applyCriticalWindowType(win, platform);
}

function raiseOverlayWindow(win, platform = process.platform) {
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
  windowXid,
  applyCriticalWindowType,
  configureOverlayWindow,
  raiseOverlayWindow,
  PY_X11_OVERLAY,
};

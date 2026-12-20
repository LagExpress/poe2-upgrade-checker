'use strict';

// Wayland compatibility: Electron 45+ reads --ozone-platform in C++ before JS runs, so
// app.commandLine.appendSwitch('ozone-platform', 'x11') alone is too late on Wayland sessions.
// Ensure we run under X11 (XWayland) automatically when DISPLAY is set unless the user
// explicitly requested another platform via CLI or POE2UC_OZONE_PLATFORM.

const { spawnSync, execFile, execFileSync } = require('child_process');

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

// Under KDE Plasma Wayland (KWin 6 + XWayland), active fullscreen PoE2 lives in ActiveLayer (7):
//   - type:'notification' puts the popup in NotificationLayer (6) -> hidden BEHIND fullscreen PoE2!
//   - focusable:false disables click/focus handling on X11.
// Setting X11 override_redirect=1 before mapping puts the window in UnmanagedLayer (10, strictly
// above fullscreen PoE2), while keeping focusable:true lets Chromium handle clicks normally.
// On hover we raise + XSetInputFocus to the overlay; on leave/hide we return focus to PoE2.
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
if not cmd or xid <= 0:
    sys.exit(0)

X = ctypes.CDLL('libX11.so.6')
c_void_p, c_char_p, c_int, c_long, c_ulong = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_long, ctypes.c_ulong
POINTER, byref, Structure, CFUNCTYPE = ctypes.POINTER, ctypes.byref, ctypes.Structure, ctypes.CFUNCTYPE

ERR_HANDLER = CFUNCTYPE(c_int, c_void_p, c_void_p)
_noop_err = ERR_HANDLER(lambda d, e: 0)
X.XSetErrorHandler.argtypes = [ERR_HANDLER]
X.XSetErrorHandler.restype = c_void_p
X.XSetErrorHandler(_noop_err)

class XSetWindowAttributes(Structure):
    _fields_ = [
        ('background_pixmap', c_ulong),
        ('background_pixel', c_ulong),
        ('border_pixmap', c_ulong),
        ('border_pixel', c_ulong),
        ('bit_gravity', c_int),
        ('win_gravity', c_int),
        ('backing_store', c_int),
        ('backing_planes', c_ulong),
        ('backing_pixel', c_ulong),
        ('save_under', c_int),
        ('event_mask', c_long),
        ('do_not_propagate_mask', c_long),
        ('override_redirect', c_int),
        ('colormap', c_ulong),
        ('cursor', c_ulong),
    ]

X.XOpenDisplay.restype = c_void_p
X.XOpenDisplay.argtypes = [c_char_p]
X.XCloseDisplay.argtypes = [c_void_p]
X.XDefaultRootWindow.argtypes = [c_void_p]
X.XDefaultRootWindow.restype = c_ulong
X.XChangeWindowAttributes.argtypes = [c_void_p, c_ulong, c_ulong, POINTER(XSetWindowAttributes)]
X.XRaiseWindow.argtypes = [c_void_p, c_ulong]
X.XSetInputFocus.argtypes = [c_void_p, c_ulong, c_int, c_ulong]
X.XGetInputFocus.argtypes = [c_void_p, POINTER(c_ulong), POINTER(c_int)]
X.XInternAtom.argtypes = [c_void_p, c_char_p, c_int]
X.XInternAtom.restype = c_ulong
X.XGetWindowProperty.argtypes = [c_void_p, c_ulong, c_ulong, c_long, c_long, c_int, c_ulong, POINTER(c_ulong), POINTER(c_int), POINTER(c_ulong), POINTER(c_ulong), POINTER(c_void_p)]
X.XFree.argtypes = [c_void_p]
X.XFlush.argtypes = [c_void_p]

CWOverrideRedirect = 1 << 9
RevertToParent = 2

d = X.XOpenDisplay(None)
if not d:
    sys.exit(0)
try:
    if cmd == 'override':
        attrs = XSetWindowAttributes()
        attrs.override_redirect = 1
        X.XChangeWindowAttributes(d, xid, CWOverrideRedirect, byref(attrs))
    elif cmd == 'raise':
        X.XRaiseWindow(d, xid)
    elif cmd == 'focus':
        X.XRaiseWindow(d, xid)
        X.XSetInputFocus(d, xid, RevertToParent, 0)
    elif cmd == 'blur':
        cur = c_ulong(0)
        rev = c_int(0)
        X.XGetInputFocus(d, byref(cur), byref(rev))
        if cur.value == xid:
            root = X.XDefaultRootWindow(d)
            atom = X.XInternAtom(d, b'_NET_ACTIVE_WINDOW', 0)
            at, af, n, rest, data = c_ulong(), c_int(), c_ulong(), c_ulong(), c_void_p()
            if X.XGetWindowProperty(d, root, atom, 0, 1, 0, 0, byref(at), byref(af), byref(n), byref(rest), byref(data)) == 0 and data.value:
                try:
                    if n.value > 0 and af.value == 32:
                        active = ctypes.cast(data, POINTER(c_ulong))[0]
                        if active and active != xid:
                            X.XSetInputFocus(d, active, RevertToParent, 0)
                finally:
                    X.XFree(data)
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

function runX11Overlay(cmd, win, sync, platform) {
  if (platform !== 'linux' || !process.env.DISPLAY) return false;
  const xid = windowXid(win);
  if (!xid) return false;
  const args = ['-c', PY_X11_OVERLAY, cmd, String(xid)];
  try {
    if (sync) execFileSync('python3', args, { timeout: 1000, stdio: 'ignore' });
    else execFile('python3', args, { timeout: 1000 }, () => {});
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
  runX11Overlay('override', win, true, platform);
}

function raiseOverlayWindow(win, platform = process.platform) {
  if (!win) return;
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (_) {
    try { win.setAlwaysOnTop(true); } catch (__) { /* ignore */ }
  }
  runX11Overlay('raise', win, false, platform);
}

function focusOverlayWindow(win, platform = process.platform) {
  if (!win) return;
  runX11Overlay('focus', win, false, platform);
}

function blurOverlayWindow(win, platform = process.platform) {
  if (!win) return;
  runX11Overlay('blur', win, false, platform);
}

module.exports = {
  isWaylandSession,
  hasOzoneFlag,
  shouldForceX11,
  ensureX11Platform,
  overlayWindowOptions,
  windowXid,
  configureOverlayWindow,
  raiseOverlayWindow,
  focusOverlayWindow,
  blurOverlayWindow,
  PY_X11_OVERLAY,
};

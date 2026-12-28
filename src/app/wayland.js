'use strict';

// Wayland compatibility: Electron 45+ reads --ozone-platform in C++ before JS runs, so
// app.commandLine.appendSwitch('ozone-platform', 'x11') alone is too late on Wayland sessions.
// Ensure we run under X11 (XWayland) automatically when DISPLAY is set unless the user
// explicitly requested another platform via CLI or POE2UC_OZONE_PLATFORM.

const { spawn, spawnSync, execFile, execFileSync } = require('child_process');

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
if cmd not in ('critical', 'activate', 'refocus-game') or xid <= 0:
    sys.exit(0)

X = ctypes.CDLL('libX11.so.6')
c_void_p, c_char_p, c_int, c_long, c_ulong = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_long, ctypes.c_ulong
POINTER, byref, Structure, Union, CFUNCTYPE = ctypes.POINTER, ctypes.byref, ctypes.Structure, ctypes.Union, ctypes.CFUNCTYPE

ERR_HANDLER = CFUNCTYPE(c_int, c_void_p, c_void_p)
_noop_err = ERR_HANDLER(lambda d, e: 0)
X.XSetErrorHandler.argtypes = [ERR_HANDLER]
X.XSetErrorHandler.restype = c_void_p
X.XSetErrorHandler(_noop_err)

class XClassHint(Structure):
    _fields_ = [('res_name', c_char_p), ('res_class', c_char_p)]

class XClientMessageEvent(Structure):
    _fields_ = [
        ('type', c_int), ('serial', c_ulong), ('send_event', c_int),
        ('display', c_void_p), ('window', c_ulong), ('message_type', c_ulong),
        ('format', c_int), ('l', c_long * 5),
    ]

class XEvent(Union):
    _fields_ = [('xclient', XClientMessageEvent), ('pad', c_long * 24)]

X.XOpenDisplay.restype = c_void_p
X.XOpenDisplay.argtypes = [c_char_p]
X.XCloseDisplay.argtypes = [c_void_p]
X.XDefaultRootWindow.argtypes = [c_void_p]
X.XDefaultRootWindow.restype = c_ulong
X.XInternAtom.argtypes = [c_void_p, c_char_p, c_int]
X.XInternAtom.restype = c_ulong
X.XChangeProperty.argtypes = [c_void_p, c_ulong, c_ulong, c_ulong, c_int, c_int, c_void_p, c_int]
X.XGetWindowProperty.argtypes = [c_void_p, c_ulong, c_ulong, c_long, c_long, c_int, c_ulong, POINTER(c_ulong), POINTER(c_int), POINTER(c_ulong), POINTER(c_ulong), POINTER(c_void_p)]
X.XGetClassHint.argtypes = [c_void_p, c_ulong, POINTER(XClassHint)]
X.XSendEvent.argtypes = [c_void_p, c_ulong, c_int, c_long, POINTER(XEvent)]
X.XFree.argtypes = [c_void_p]
X.XFlush.argtypes = [c_void_p]

XA_ATOM = 4
PropModeReplace = 0
GAME_HINTS = ('pathofexile', 'steam_app_2694490', 'steam_app_238960')

def prop32(d, w, name):
    a = X.XInternAtom(d, name, 0)
    at, af, n, rest, data = c_ulong(), c_int(), c_ulong(), c_ulong(), c_void_p()
    if X.XGetWindowProperty(d, w, a, 0, 128, 0, 0, byref(at), byref(af), byref(n), byref(rest), byref(data)) != 0 or not data.value:
        return []
    try:
        if af.value != 32 or n.value == 0:
            return []
        arr = ctypes.cast(data, POINTER(c_ulong))
        return [arr[i] for i in range(n.value)]
    finally:
        X.XFree(data)

def wm_class(d, w):
    h = XClassHint()
    if not w or not X.XGetClassHint(d, w, byref(h)):
        return ''
    out = ''
    for p in (h.res_name, h.res_class):
        if p:
            out += ctypes.string_at(p).decode('utf8', 'replace') + ' '
            X.XFree(p)
    return out.strip().lower()

def comm(pid):
    if not pid:
        return ''
    try:
        with open('/proc/%d/comm' % pid) as f:
            return f.read().strip().lower()
    except Exception:
        return ''

def activate(d, root, w):
    ev = XEvent()
    e = ev.xclient
    e.type = 33
    e.send_event = 1
    e.display = d
    e.window = w
    e.format = 32
    e.message_type = X.XInternAtom(d, b'_NET_ACTIVE_WINDOW', 0)
    e.l[0] = 2  # pager/tool request so KWin bypasses focus-stealing prevention
    e.l[1] = 0
    e.l[2] = 0
    X.XSendEvent(d, root, 0, (1 << 20) | (1 << 19), byref(ev))

d = X.XOpenDisplay(None)
if not d:
    sys.exit(0)
try:
    root = X.XDefaultRootWindow(d)
    if cmd == 'critical':
        prop_type = X.XInternAtom(d, b'_NET_WM_WINDOW_TYPE', 0)
        atom_crit = X.XInternAtom(d, b'_KDE_NET_WM_WINDOW_TYPE_CRITICAL_NOTIFICATION', 0)
        atom_notif = X.XInternAtom(d, b'_NET_WM_WINDOW_TYPE_NOTIFICATION', 0)
        atoms = (c_ulong * 2)(atom_crit, atom_notif)
        X.XChangeProperty(d, xid, prop_type, XA_ATOM, 32, PropModeReplace, ctypes.byref(atoms), 2)
    elif cmd == 'activate':
        activate(d, root, xid)
    elif cmd == 'refocus-game':
        active = prop32(d, root, b'_NET_ACTIVE_WINDOW')
        if active and active[0] == xid:
            for w in prop32(d, root, b'_NET_CLIENT_LIST'):
                if w == xid:
                    continue
                pids = prop32(d, w, b'_NET_WM_PID')
                s = wm_class(d, w) + ' ' + comm(pids[0] if pids else 0)
                if any(h in s for h in GAME_HINTS):
                    activate(d, root, w)
                    break
    X.XFlush(d)
finally:
    X.XCloseDisplay(d)
`;

const PY_X11_CLICK_WATCH = String.raw`
import ctypes, select, signal, sys, time

signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
signal.signal(signal.SIGINT, lambda *_: sys.exit(0))

X = ctypes.CDLL('libX11.so.6')
Xi = ctypes.CDLL('libXi.so.6')

c_void_p, c_char_p, c_int, c_long, c_ulong, c_ubyte, c_uint = (
    ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_long, ctypes.c_ulong, ctypes.c_ubyte, ctypes.c_uint
)
POINTER, byref, Structure, Union = ctypes.POINTER, ctypes.byref, ctypes.Structure, ctypes.Union

class XIEventMask(Structure):
    _fields_ = [('deviceid', c_int), ('mask_len', c_int), ('mask', POINTER(c_ubyte))]

class XGenericEventCookie(Structure):
    _fields_ = [
        ('type', c_int), ('serial', c_ulong), ('send_event', c_int),
        ('display', c_void_p), ('extension', c_int), ('evtype', c_int),
        ('cookie', c_uint), ('data', c_void_p),
    ]

class XEvent(Union):
    _fields_ = [('xcookie', XGenericEventCookie), ('pad', c_long * 24)]

class XIRawEvent(Structure):
    _fields_ = [
        ('type', c_int), ('serial', c_ulong), ('send_event', c_int),
        ('display', c_void_p), ('extension', c_int), ('evtype', c_int),
        ('time', c_ulong), ('deviceid', c_int), ('sourceid', c_int),
        ('detail', c_int), ('flags', c_int),
    ]

X.XOpenDisplay.restype = c_void_p
X.XOpenDisplay.argtypes = [c_char_p]
X.XCloseDisplay.argtypes = [c_void_p]
X.XDefaultRootWindow.argtypes = [c_void_p]
X.XDefaultRootWindow.restype = c_ulong
X.XConnectionNumber.argtypes = [c_void_p]
X.XConnectionNumber.restype = c_int
X.XPending.argtypes = [c_void_p]
X.XPending.restype = c_int
X.XNextEvent.argtypes = [c_void_p, POINTER(XEvent)]
X.XGetEventData.argtypes = [c_void_p, POINTER(XGenericEventCookie)]
X.XGetEventData.restype = c_int
X.XFreeEventData.argtypes = [c_void_p, POINTER(XGenericEventCookie)]
X.XQueryPointer.argtypes = [
    c_void_p, c_ulong, POINTER(c_ulong), POINTER(c_ulong),
    POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_uint)
]
X.XQueryPointer.restype = c_int
X.XSync.argtypes = [c_void_p, c_int]
Xi.XIQueryVersion.argtypes = [c_void_p, POINTER(c_int), POINTER(c_int)]
Xi.XIQueryVersion.restype = c_int
Xi.XISelectEvents.argtypes = [c_void_p, c_ulong, POINTER(XIEventMask), c_int]
Xi.XISelectEvents.restype = c_int

d = X.XOpenDisplay(None)
if not d:
    sys.exit(0)

try:
    root = X.XDefaultRootWindow(d)
    fd = X.XConnectionNumber(d)
    xi_ok = False
    maj, minv = c_int(2), c_int(0)
    if Xi.XIQueryVersion(d, byref(maj), byref(minv)) == 0:
        buf = (c_ubyte * 4)(0, 0, 0, 0)
        XI_RawButtonPress = 15
        buf[XI_RawButtonPress >> 3] |= (1 << (XI_RawButtonPress & 7))
        mask = XIEventMask(1, 4, buf)  # XIAllMasterDevices = 1
        xi_ok = (Xi.XISelectEvents(d, root, byref(mask), 1) == 0)
        X.XSync(d, 0)

    BTN_MASK = (1 << 8) | (1 << 9) | (1 << 10)  # Button1Mask | Button2Mask | Button3Mask
    rr, rc = c_ulong(), c_ulong()
    rx, ry, wx, wy = c_int(), c_int(), c_int(), c_int()
    mods = c_uint()
    last_emit = 0.0
    prev_down = False

    def emit():
        global last_emit
        now = time.monotonic()
        if now - last_emit < 0.06:
            return
        last_emit = now
        sys.stdout.write('click\n')
        sys.stdout.flush()

    if X.XQueryPointer(d, root, byref(rr), byref(rc), byref(rx), byref(ry), byref(wx), byref(wy), byref(mods)):
        prev_down = bool(mods.value & BTN_MASK)

    ev = XEvent()
    while True:
        if xi_ok:
            select.select([fd], [], [], 0.04)
            while X.XPending(d) > 0:
                X.XNextEvent(d, byref(ev))
                if ev.xcookie.type == 35 and X.XGetEventData(d, byref(ev.xcookie)):
                    try:
                        if ev.xcookie.evtype == 15:
                            raw = ctypes.cast(ev.xcookie.data, POINTER(XIRawEvent)).contents
                            if raw.detail in (1, 2, 3):
                                emit()
                    finally:
                        X.XFreeEventData(d, byref(ev.xcookie))
        else:
            time.sleep(0.03)
        if X.XQueryPointer(d, root, byref(rr), byref(rc), byref(rx), byref(ry), byref(wx), byref(wy), byref(mods)):
            down = bool(mods.value & BTN_MASK)
            if down and not prev_down:
                emit()
            prev_down = down
except (BrokenPipeError, KeyboardInterrupt, SystemExit):
    pass
finally:
    X.XCloseDisplay(d)
`;

function createOutsideClickWatcher(onClick, platform = process.platform) {
  if (platform !== 'linux' || !process.env.DISPLAY || typeof onClick !== 'function') {
    return { stop() {} };
  }
  let stopped = false;
  let proc = null;
  try {
    proc = spawn('python3', ['-u', '-c', PY_X11_CLICK_WATCH], { stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = '';
    proc.stdout.on('data', (chunk) => {
      if (stopped) return;
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.trim() === 'click') onClick();
      }
    });
    proc.on('error', () => { proc = null; });
    proc.on('exit', () => { proc = null; });
  } catch (_) {
    proc = null;
  }
  return {
    stop() {
      stopped = true;
      if (proc) {
        try { proc.kill('SIGTERM'); } catch (_) { /* ignore */ }
        proc = null;
      }
    },
  };
}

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

function applyCriticalWindowType(win, platform = process.platform) {
  return runX11Overlay('critical', win, true, platform);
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

function focusOverlayWindow(win, platform = process.platform) {
  if (!win) return;
  try { if (typeof win.focus === 'function') win.focus(); } catch (_) { /* ignore */ }
  runX11Overlay('activate', win, false, platform);
}

function blurOverlayWindow(win, platform = process.platform) {
  if (!win) return;
  if (platform === 'linux') {
    runX11Overlay('refocus-game', win, false, platform);
    return;
  }
  try { if (typeof win.isFocused === 'function' && win.isFocused() && typeof win.blur === 'function') win.blur(); } catch (_) { /* ignore */ }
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
  focusOverlayWindow,
  blurOverlayWindow,
  createOutsideClickWatcher,
  PY_X11_OVERLAY,
  PY_X11_CLICK_WATCH,
};

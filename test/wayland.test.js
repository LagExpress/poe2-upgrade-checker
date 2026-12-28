'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const wayland = require('../src/app/wayland');
const afterPack = require('../tools/linux-after-pack');
const { wrapLinuxExecutable } = afterPack;

test('wayland: detects Wayland session env vars', () => {
  if (process.platform !== 'linux') return;
  assert.equal(wayland.isWaylandSession({ XDG_SESSION_TYPE: 'wayland' }), true);
  assert.equal(wayland.isWaylandSession({ WAYLAND_DISPLAY: 'wayland-1' }), true);
  assert.equal(wayland.isWaylandSession({ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }), false);
  assert.equal(wayland.isWaylandSession({}), false);
});

test('wayland: shouldForceX11 respects DISPLAY, CLI flags and env override', () => {
  if (process.platform !== 'linux') return;
  assert.equal(wayland.shouldForceX11(['electron', '.'], { DISPLAY: ':0' }), true);
  assert.equal(wayland.shouldForceX11(['electron', '.'], {}), false);
  assert.equal(wayland.shouldForceX11(['electron', '--ozone-platform=wayland'], { DISPLAY: ':0' }), false);
  assert.equal(wayland.shouldForceX11(['electron', '--ozone-platform', 'wayland'], { DISPLAY: ':0' }), false);
  assert.equal(wayland.shouldForceX11(['electron', '.'], { DISPLAY: ':0', POE2UC_OZONE_PLATFORM: 'wayland' }), false);
});

test('linux-after-pack: wraps executable and forwards args cleanly', () => {
  if (process.platform !== 'linux') return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poe2uc-wrap-'));
  try {
    const exeName = 'poe2-upgrade-checker';
    const exePath = path.join(tmp, exeName);
    // Fake binary that prints received args and POE2UC_X11_REEXEC
    fs.writeFileSync(exePath, '#!/bin/sh\necho "REEXEC=${POE2UC_X11_REEXEC:-0} ARGS=$*"\n', { mode: 0o755 });

    assert.equal(wrapLinuxExecutable(tmp, exeName), true);
    assert.equal(fs.existsSync(`${exePath}.bin`), true);
    // Idempotent second run
    assert.equal(wrapLinuxExecutable(tmp, exeName), false);

    // Valid POSIX shell syntax
    const chk = spawnSync('sh', ['-n', exePath], { encoding: 'utf8' });
    assert.equal(chk.status, 0, chk.stderr);

    // Default with DISPLAY set: injects --ozone-platform=x11 --enable-transparent-visuals
    const r1 = spawnSync(exePath, ['--hidden'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, DISPLAY: ':1' },
    });
    assert.equal(r1.status, 0);
    assert.match(r1.stdout, /REEXEC=1/);
    assert.match(r1.stdout, /--ozone-platform=x11 --enable-transparent-visuals --hidden/);

    // Explicit --ozone-platform=wayland override: untouched
    const r2 = spawnSync(exePath, ['--ozone-platform=wayland', '--hidden'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, DISPLAY: ':1' },
    });
    assert.equal(r2.status, 0);
    assert.match(r2.stdout, /ARGS=--ozone-platform=wayland --hidden/);

    // POE2UC_OZONE_PLATFORM override: untouched
    const r3 = spawnSync(exePath, ['--hidden'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, DISPLAY: ':1', POE2UC_OZONE_PLATFORM: 'wayland' },
    });
    assert.equal(r3.status, 0);
    assert.equal(r3.stdout.trim(), 'REEXEC=0 ARGS=--hidden');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('linux-after-pack: runs doAddElectronFuses before wrapping and disables repeat run', async () => {
  if (process.platform !== 'linux') return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poe2uc-fuses-'));
  try {
    const exeName = 'poe2-upgrade-checker';
    const exePath = path.join(tmp, exeName);
    fs.writeFileSync(exePath, 'FAKE_ELF_BINARY', { mode: 0o755 });

    const calls = [];
    const packager = {
      executableName: exeName,
      config: { electronFuses: { runAsNode: false } },
      async doAddElectronFuses(ctx) {
        calls.push({
          binExists: fs.existsSync(`${exePath}.bin`),
          content: fs.readFileSync(exePath, 'utf8'),
          ctx,
        });
      },
    };
    const context = { electronPlatformName: 'linux', appOutDir: tmp, packager };
    await afterPack(context);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].binExists, false);
    assert.equal(calls[0].content, 'FAKE_ELF_BINARY');
    assert.equal(fs.readFileSync(`${exePath}.bin`, 'utf8'), 'FAKE_ELF_BINARY');
    assert.match(fs.readFileSync(exePath, 'utf8'), /^#!\/bin\/sh\n/);

    // Subsequent call by electron-builder is now a no-op
    await packager.doAddElectronFuses(context);
    assert.equal(calls.length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('wayland: overlayWindowOptions configures Linux overlays without notification layer demotion', () => {
  const base = {
    width: 400,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
  };
  const linux = wayland.overlayWindowOptions(base, 'linux');
  assert.equal(linux.type, undefined);
  assert.equal(linux.focusable, true);
  assert.equal(linux.minimizable, false);
  assert.equal(linux.maximizable, false);
  assert.equal(linux.fullscreenable, false);
  assert.equal(linux.frame, false);
  assert.equal(linux.transparent, true);
  assert.equal(linux.alwaysOnTop, true);
  assert.equal(linux.width, 400);

  const win = wayland.overlayWindowOptions(base, 'win32');
  assert.equal(win.focusable, false);
  assert.equal(win.type, undefined);
});

test('wayland: configureOverlayWindow and windowXid handle mock windows', () => {
  const calls = [];
  const mockWin = {
    setAlwaysOnTop(flag, level) { calls.push(['onTop', flag, level]); },
    setVisibleOnAllWorkspaces(flag, opts) { calls.push(['workspaces', flag, opts]); },
  };
  wayland.configureOverlayWindow(mockWin, 'linux');
  assert.deepEqual(calls, [
    ['onTop', true, 'screen-saver'],
    ['workspaces', true, { visibleOnFullScreen: true }],
  ]);

  const buf = Buffer.alloc(8);
  buf.writeUInt32LE(0x12345678, 0);
  assert.equal(wayland.windowXid({ getNativeWindowHandle: () => buf }), 0x12345678);
  assert.equal(wayland.windowXid({}), 0);
  assert.equal(wayland.windowXid(null), 0);
});

test('wayland: focusOverlayWindow and blurOverlayWindow handle mock windows safely', () => {
  let focused = 0;
  let blurred = 0;
  const mockWin = {
    focus() { focused++; },
    isFocused() { return true; },
    blur() { blurred++; },
  };
  wayland.focusOverlayWindow(mockWin, 'linux');
  assert.equal(focused, 1);
  wayland.blurOverlayWindow(mockWin, 'win32');
  assert.equal(blurred, 1);
  wayland.focusOverlayWindow(null, 'linux');
  wayland.blurOverlayWindow(null, 'linux');
});

test('wayland: PY_X11_OVERLAY compiles cleanly', () => {
  if (process.platform !== 'linux') return;
  const r = spawnSync('python3', ['-c', `
import sys
compile(sys.stdin.read(), 'PY_X11_OVERLAY', 'exec')
`], { input: wayland.PY_X11_OVERLAY, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('wayland: CriticalNotification window type applies cleanly and keeps override_redirect=0', () => {
  if (process.platform !== 'linux' || !process.env.DISPLAY) return;
  const r = spawnSync('python3', ['-c', `
import ctypes, subprocess, sys
src = sys.stdin.read()
X = ctypes.CDLL('libX11.so.6')
c_void_p, c_char_p, c_int, c_uint, c_long, c_ulong = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_uint, ctypes.c_long, ctypes.c_ulong
POINTER, byref = ctypes.POINTER, ctypes.byref
X.XOpenDisplay.restype = c_void_p
X.XOpenDisplay.argtypes = [c_char_p]
X.XCloseDisplay.argtypes = [c_void_p]
X.XDefaultRootWindow.argtypes = [c_void_p]
X.XDefaultRootWindow.restype = c_ulong
X.XCreateSimpleWindow.argtypes = [c_void_p, c_ulong, c_int, c_int, c_uint, c_uint, c_uint, c_ulong, c_ulong]
X.XCreateSimpleWindow.restype = c_ulong
X.XDestroyWindow.argtypes = [c_void_p, c_ulong]
X.XInternAtom.argtypes = [c_void_p, c_char_p, c_int]
X.XInternAtom.restype = c_ulong
X.XGetAtomName.argtypes = [c_void_p, c_ulong]
X.XGetAtomName.restype = c_char_p
X.XGetWindowProperty.argtypes = [c_void_p, c_ulong, c_ulong, c_long, c_long, c_int, c_ulong, POINTER(c_ulong), POINTER(c_int), POINTER(c_ulong), POINTER(c_ulong), POINTER(c_void_p)]
X.XFree.argtypes = [c_void_p]
X.XFlush.argtypes = [c_void_p]
class XWindowAttributes(ctypes.Structure):
    _fields_ = [
        ('x', c_int), ('y', c_int), ('width', c_int), ('height', c_int),
        ('border_width', c_int), ('depth', c_int),
        ('visual', c_void_p), ('root', c_ulong),
        ('c_class', c_int), ('bit_gravity', c_int), ('win_gravity', c_int),
        ('backing_store', c_int), ('backing_planes', c_ulong), ('backing_pixel', c_ulong),
        ('save_under', c_int), ('colormap', c_ulong), ('map_installed', c_int),
        ('map_state', c_int), ('all_event_masks', c_long), ('your_event_mask', c_long),
        ('do_not_propagate_mask', c_long), ('override_redirect', c_int), ('screen', c_void_p),
    ]
X.XGetWindowAttributes.argtypes = [c_void_p, c_ulong, POINTER(XWindowAttributes)]
d = X.XOpenDisplay(None)
assert d, 'XOpenDisplay failed'
try:
    root = X.XDefaultRootWindow(d)
    wid = X.XCreateSimpleWindow(d, root, 0, 0, 10, 10, 0, 0, 0)
    X.XFlush(d)
    try:
        subprocess.run(['python3', '-c', src, 'critical', str(wid)], check=True)
        prop = X.XInternAtom(d, b'_NET_WM_WINDOW_TYPE', 0)
        at, af, n, rest, data = c_ulong(), c_int(), c_ulong(), c_ulong(), c_void_p()
        rc = X.XGetWindowProperty(d, wid, prop, 0, 16, 0, 4, byref(at), byref(af), byref(n), byref(rest), byref(data))
        assert rc == 0 and data.value and n.value == 2
        arr = ctypes.cast(data, POINTER(c_ulong))
        names = [X.XGetAtomName(d, arr[i]).decode() for i in range(n.value)]
        X.XFree(data)
        assert names == ['_KDE_NET_WM_WINDOW_TYPE_CRITICAL_NOTIFICATION', '_NET_WM_WINDOW_TYPE_NOTIFICATION'], names
        wa = XWindowAttributes()
        assert X.XGetWindowAttributes(d, wid, byref(wa)) != 0
        assert wa.override_redirect == 0, f'expected override_redirect=0, got {wa.override_redirect}'
    finally:
        X.XDestroyWindow(d, wid)
        X.XFlush(d)
finally:
    X.XCloseDisplay(d)
`], { input: wayland.PY_X11_OVERLAY, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('wayland: PY_X11_CLICK_WATCH compiles cleanly and watcher is a no-op off Linux', () => {
  const noop = wayland.createOutsideClickWatcher(() => {}, 'win32');
  assert.equal(typeof noop.stop, 'function');
  noop.stop();
  if (process.platform === 'linux') {
    const r = spawnSync('python3', ['-c', 'import sys; compile(sys.stdin.read(), "click_watch.py", "exec")'], {
      input: wayland.PY_X11_CLICK_WATCH,
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
  }
});

test('keysender: Linux PY_SCRIPT compiles cleanly and syncs X11 key events', () => {
  const { PY_SCRIPT } = require('../src/keysender');
  assert.ok(PY_SCRIPT.includes('X.XSync(d, 0)'));
  assert.ok(PY_SCRIPT.includes('X.XQueryTree'));
  assert.ok(PY_SCRIPT.includes('X.XSetInputFocus'));
  assert.ok(PY_SCRIPT.includes('focus-fixed'));
  if (process.platform === 'linux') {
    const r = spawnSync('python3', ['-c', 'import sys; compile(sys.stdin.read(), "keysender.py", "exec")'], {
      input: PY_SCRIPT,
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
  }
});

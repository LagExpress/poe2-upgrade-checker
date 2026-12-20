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

test('wayland: overlayWindowOptions configures Linux overlays for KDE Wayland clickability', () => {
  const base = {
    width: 400,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
  };
  const linux = wayland.overlayWindowOptions(base, 'linux');
  assert.equal(linux.type, 'notification');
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

test('wayland: configureOverlayWindow sets screen-saver on-top and fullscreen workspaces on Linux', () => {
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

  const winCalls = [];
  const mockWin32 = {
    setAlwaysOnTop(flag, level) { winCalls.push(['onTop', flag, level]); },
    setVisibleOnAllWorkspaces(flag, opts) { winCalls.push(['workspaces', flag, opts]); },
  };
  wayland.configureOverlayWindow(mockWin32, 'win32');
  assert.deepEqual(winCalls, [['onTop', true, 'screen-saver']]);
});

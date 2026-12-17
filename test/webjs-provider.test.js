// Tests for the WhatsApp Web provider's login / logout / QR handling.
// A fake "whatsapp-web.js" is used, so no Chrome and no real WhatsApp account are needed.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { WebJsProvider } from '../src/providers/webjs.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

async function until(check, what, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await wait(15);
  }
  assert.fail(`Timed out waiting for: ${what}`);
}

/** What the fake WhatsApp does, changeable per test. */
let world;

class FakeLocalAuth {
  constructor({ dataPath }) {
    this.userDataDir = path.join(dataPath, 'session');
  }
}

class FakeClient extends EventEmitter {
  constructor(opts) {
    super();
    this.dir = opts.authStrategy.userDataDir;
    this.proc = { exitCode: null, signalCode: null, pid: 4242, kill: () => { this.proc.signalCode = 'SIGKILL'; this.killed = true; } };
    this.pupBrowser = { process: () => this.proc };
    this.info = { wid: { user: '919999999999' }, pushname: 'Tester' };
    world.clients.push(this);
  }

  async initialize() {
    if (world.init === 'hang') return new Promise(() => {});
    if (world.init === 'throw') throw new Error('net::ERR_INTERNET_DISCONNECTED');
    fs.mkdirSync(this.dir, { recursive: true });
    await wait(10);
    if (fs.existsSync(path.join(this.dir, 'logged-in'))) {
      this.emit('authenticated');
      this.emit('ready');
    } else {
      this.emit('qr', `QR-${world.clients.length}`);
    }
    return undefined;
  }

  /** The person scans the QR code with their phone. */
  scan() {
    fs.writeFileSync(path.join(this.dir, 'logged-in'), '1');
    this.emit('authenticated');
    this.emit('ready');
  }

  async logout() {
    if (world.logout === 'hang') return new Promise(() => {});
    // WhatsApp unlinks the device and the library announces it...
    setTimeout(() => this.emit('disconnected', 'LOGOUT'), 5);
    await wait(25);
    // ...then tries to delete the session folder, which Windows refuses while the browser is still open
    if (world.logout === 'ebusy') throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    fs.rmSync(this.dir, { recursive: true, force: true });
    return undefined;
  }

  async destroy() {
    await wait(world.destroyMs);
    this.proc.exitCode = 0;
  }
}

let tmp;
let provider;

beforeEach(() => {
  world = { clients: [], logout: 'ebusy', init: 'normal', destroyMs: 20 };
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-test-'));
  const sessionDir = path.join(tmp, 'wa-session');
  fs.mkdirSync(sessionDir);
  provider = new WebJsProvider({ config: { DIRS: { session: sessionDir }, AUTO_CONNECT: false }, logger: quietLogger });
  provider.lib = { Client: FakeClient, LocalAuth: FakeLocalAuth, MessageMedia: {} };
  provider.timing = { logout: 150, close: 150, startup: 250, authenticated: 250, backoff: 20, backoffMax: 60 };
});

afterEach(async () => {
  await provider.shutdown();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const current = () => world.clients.at(-1);
const sessionFiles = () => fs.readdirSync(path.join(tmp, 'wa-session'), { recursive: true });
const linkedIn = async () => {
  await provider.connect();
  await until(() => provider.state === 'qr' && provider.qr, 'first QR code');
  current().scan();
  await until(() => provider.state === 'ready', 'ready');
};

describe('WhatsApp Web login', () => {
  it('shows a QR code, then is ready after scanning', async () => {
    await provider.connect();
    await until(() => provider.state === 'qr', 'QR');
    assert.match(provider.qr, /^data:image\/png;base64,/);
    current().scan();
    await until(() => provider.state === 'ready', 'ready');
    assert.equal(provider.info.pushname, 'Tester');
    assert.equal(provider.qr, null);
  });

  it('comes back without a QR code when the login is saved', async () => {
    await linkedIn();
    await provider.shutdown();
    provider.shuttingDown = false;
    await provider.connect();
    await until(() => provider.state === 'ready', 'ready again without scanning');
    assert.equal(world.clients.length, 2);
  });
});

describe('logout always leads to a fresh QR code', () => {
  for (const mode of ['ok', 'ebusy', 'hang']) {
    it(`when the library logout is: ${mode}`, async () => {
      world.logout = mode;
      await linkedIn();
      const first = current();
      await provider.logout();

      assert.equal(sessionFiles().includes('logged-in'), false, 'the saved login must be gone');
      assert.ok(first.proc.exitCode === 0 || first.killed, 'the old browser must be closed');
      await until(() => provider.state === 'qr' && provider.qr, 'a new QR code after logout');
      assert.notEqual(current(), first, 'a new browser was started');
      assert.equal(world.clients.length, 2);
    });
  }

  it('ignores everything the old browser says after logout', async () => {
    await linkedIn();
    const first = current();
    await provider.logout();
    await until(() => provider.state === 'qr', 'new QR');
    first.emit('ready');
    first.emit('disconnected', 'NAVIGATION');
    first.emit('qr', 'OLD-QR');
    await wait(80);
    assert.equal(provider.state, 'qr');
    assert.equal(world.clients.length, 2, 'no extra browser was started');
  });

  it('survives two quick logout clicks', async () => {
    await linkedIn();
    await Promise.all([provider.logout(), provider.logout()]);
    await until(() => provider.state === 'qr', 'QR after double logout');
    assert.ok(world.clients.length <= 3);
  });

  it('keeps going when the session folder is locked for a while (Windows)', async () => {
    await linkedIn();
    const realRm = fs.promises.rm;
    let failures = 2;
    fs.promises.rm = async (...args) => {
      if (failures-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return realRm(...args);
    };
    try {
      await provider.logout();
    } finally {
      fs.promises.rm = realRm;
    }
    await until(() => provider.state === 'qr', 'QR after a locked folder');
    assert.equal(sessionFiles().includes('logged-in'), false);
  });

  it('shows a clear error (and no stale login) when the folder cannot be removed at all', async () => {
    await linkedIn();
    const realRm = fs.promises.rm;
    const realRename = fs.promises.rename;
    fs.promises.rm = async () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); };
    fs.promises.rename = async () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); };
    try {
      await provider.logout();
    } finally {
      fs.promises.rm = realRm;
      fs.promises.rename = realRename;
    }
    assert.equal(provider.state, 'error');
    assert.match(provider.error, /could not be removed/);
    await provider.reset(); // pressing "New QR code" once the lock is gone works
    await until(() => provider.state === 'qr', 'QR after reset');
  });
});

describe('recovering by itself', () => {
  it('gets a new QR code when the phone unlinks the device', async () => {
    await linkedIn();
    const first = current();
    first.emit('disconnected', 'LOGOUT');
    await until(() => provider.state === 'qr' && current() !== first, 'new QR after unlinking on the phone');
    assert.equal(sessionFiles().includes('logged-in'), false);
    assert.equal(provider.error, null);
  });

  it('keeps the login and reconnects after a network drop', async () => {
    await linkedIn();
    current().emit('disconnected', 'NAVIGATION');
    assert.match(provider.error, /Reconnecting/);
    await until(() => provider.state === 'ready' && world.clients.length === 2, 'reconnected without a new QR');
  });

  it('wipes a rejected login and shows a QR code (auth failure)', async () => {
    await linkedIn();
    current().emit('auth_failure', 'bad session');
    await until(() => provider.state === 'qr' && world.clients.length === 2, 'QR after auth failure');
  });

  it('restarts when starting gets stuck', async () => {
    world.init = 'hang';
    await provider.connect();
    await until(() => world.clients.length === 1, 'first start');
    world.init = 'normal';
    await until(() => provider.state === 'qr' && world.clients.length >= 2, 'restart by the watchdog');
  });

  it('retries after a start failure, and "Try again" works', async () => {
    world.init = 'throw';
    await provider.connect();
    await until(() => provider.state === 'error', 'error state');
    assert.match(provider.error, /No internet/);
    world.init = 'normal';
    await until(() => provider.state === 'qr', 'automatic retry reaches a QR code');
  });

  it('"New QR code" works when nothing is connected', async () => {
    await provider.reset();
    await until(() => provider.state === 'qr', 'QR after reset');
  });

  it('removes stale Chrome lock files left by a crash', async () => {
    const profile = path.join(tmp, 'wa-session', 'session');
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, 'SingletonLock'), '');
    await provider.connect();
    await until(() => provider.state === 'qr', 'QR');
    assert.equal(fs.existsSync(path.join(profile, 'SingletonLock')), false);
  });
});

describe('shutdown', () => {
  it('stops everything and does not reconnect', async () => {
    await linkedIn();
    await provider.shutdown();
    await wait(100);
    assert.equal(world.clients.length, 1);
    assert.ok(current().proc.exitCode === 0 || current().killed);
  });
});

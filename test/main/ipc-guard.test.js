'use strict';

/**
 * @file test/main/ipc-guard.test.js
 * @description Contract tests for src/main/ipc-guard.js (IPC sender checks,
 *              external URL policy).
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  LOCAL_PAGES_DIR,
  isLocalAppUrl,
  isLocalAppSender,
  isSafeExternalUrl,
  originOf,
  localPagesOnly,
} = require('../../src/main/ipc-guard');

const localUrl = (file) => pathToFileURL(path.join(LOCAL_PAGES_DIR, file)).toString();

// ── IPC sender checks ─────────────────────────────────────────────────────────

describe('ipc-guard.js – local page detection', () => {
  test('pages inside src/html are local', () => {
    assert.ok(isLocalAppUrl(localUrl('config.html')));
    assert.ok(isLocalAppUrl(localUrl('profile-select.html')));
    assert.ok(isLocalAppUrl(localUrl('index.html') + '?x=1#y'));
  });

  test('remote, other file: and malformed URLs are not local', () => {
    for (const url of [
      'https://192.168.1.1/protect/dashboard',
      'http://localhost/config.html',
      pathToFileURL('/tmp/config.html').toString(),
      pathToFileURL(path.join(LOCAL_PAGES_DIR, '..', 'main', 'ipc.js')).toString(),
      pathToFileURL(LOCAL_PAGES_DIR).toString(),
      'file:',
      '',
      null,
      undefined,
    ]) {
      assert.strictEqual(isLocalAppUrl(url), false, String(url));
    }
  });

  test('isLocalAppSender uses the sending frame', () => {
    assert.ok(isLocalAppSender({ senderFrame: { url: localUrl('config.html') } }));
    assert.ok(!isLocalAppSender({ senderFrame: { url: 'https://192.168.1.1/' } }));
    assert.ok(!isLocalAppSender({ senderFrame: null }));
    assert.ok(!isLocalAppSender({}));
    assert.ok(!isLocalAppSender(undefined));
  });

  test('localPagesOnly: runs for local, refuses and logs for remote', () => {
    const logged = [];
    const getLogger = () => ({ log: (_s, m) => logged.push(m) });
    const guarded = localPagesOnly('profilesLoad', (_e, x) => `ok:${x}`, getLogger);

    assert.strictEqual(guarded({ senderFrame: { url: localUrl('config.html') } }, 1), 'ok:1');
    assert.strictEqual(guarded({ senderFrame: { url: 'https://evil.example/' } }, 1), undefined);
    assert.strictEqual(logged.length, 1);
    assert.match(logged[0], /blocked IPC "profilesLoad".*evil\.example/);
  });
});

// ── External URLs / origins ───────────────────────────────────────────────────

describe('ipc-guard.js – URL helpers', () => {
  test('isSafeExternalUrl: https only', () => {
    assert.ok(isSafeExternalUrl('https://github.com/digital195/unifi-protect-viewer/issues'));
    for (const url of [
      'http://x.y',
      'file:///etc/passwd',
      'smb://h/s',
      'ms-msdt:x',
      'javascript:1',
      '',
      null,
    ]) {
      assert.strictEqual(isSafeExternalUrl(url), false, String(url));
    }
  });

  test('originOf', () => {
    assert.strictEqual(originOf('https://192.168.1.1/protect/x?y'), 'https://192.168.1.1');
    assert.strictEqual(originOf('https://h:8443/a'), 'https://h:8443');
    assert.strictEqual(originOf('file:///a/b.html'), null);
    assert.strictEqual(originOf('nope'), null);
  });
});

'use strict';

/**
 * @file test/js/preload-origin.test.js
 * @description The liveview automation (incl. auto-login) only runs on the
 *              configured Protect origin. On any other origin the preload
 *              redirects back and never touches the page's login form.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const preloadSource = fs.readFileSync(path.resolve(__dirname, '../../src/js/preload.js'), 'utf8');

const CONFIG = {
  id: 'p1',
  url: 'https://192.168.1.1/protect/dashboard/abc',
  username: 'viewer',
  password: 's3cret',
};

/**
 * Runs preload.js with `pageUrl` as the current document, fires `load`, and
 * reports what happened to the login form and window.location.
 */
async function runAutomation(pageUrl) {
  const filled = [];
  const timers = [];
  const track = (id, kind) => {
    timers.push({ id, kind });
    return id;
  };
  const listeners = {};
  const location = { href: pageUrl, reload: () => {} };
  const inputFor = (name) => ({
    name,
    set value(v) {
      filled.push({ name, value: v });
    },
    get value() {
      return '';
    },
    dispatchEvent: () => true,
  });

  const sandbox = {
    require: (mod) => {
      if (mod !== 'electron') throw new Error(`unexpected require: ${mod}`);
      return {
        contextBridge: { exposeInMainWorld: () => {} },
        ipcRenderer: {
          send: () => {},
          on: () => {},
          invoke: (ch) => Promise.resolve(ch === 'configLoad' ? CONFIG : undefined),
        },
      };
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    window: {
      addEventListener: (ev, h) => {
        (listeners[ev] = listeners[ev] || []).push(h);
      },
      location,
    },
    document: {
      URL: pageUrl,
      getElementById: () => null,
      createElement: () => ({ canPlayType: () => '', style: {}, classList: { add() {} } }),
      getElementsByTagName: () => [{ click: () => {} }],
      getElementsByName: (n) => [inputFor(n)],
      getElementsByClassName: () => [],
      querySelectorAll: () => [],
      querySelector: () => null,
      head: { appendChild: () => {} },
      body: { appendChild: () => {}, style: {} },
    },
    localStorage: { getItem: () => null },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location,
    URL,
    Event: class {},
    MouseEvent: class {},
    MediaSource: { isTypeSupported: () => false },
    // Real timers, compressed: the automation runs through its waits quickly.
    setTimeout: (fn, ms) => track(setTimeout(fn, Math.min(ms || 0, 5)), 't'),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (fn) => track(setInterval(fn, 1), 'i'),
    clearInterval: (id) => clearInterval(id),
  };

  vm.runInNewContext(preloadSource, sandbox);
  (listeners.load || []).forEach((h) => h());
  // Long enough for splash wait (1 s, compressed) → login form → fill → submit
  await new Promise((r) => setTimeout(r, 300));
  timers.forEach(({ id, kind }) => (kind === 'i' ? clearInterval(id) : clearTimeout(id)));
  return { filled, location };
}

describe('preload.js – automation is pinned to the configured origin', () => {
  test('foreign origin login page: no credentials are typed, redirect to configured URL', async () => {
    const { filled, location } = await runAutomation('https://evil.example/login?redirect=/x');
    assert.deepStrictEqual(filled, []);
    assert.strictEqual(location.href, CONFIG.url);
  });

  test('same host, different port: treated as foreign', async () => {
    const { filled, location } = await runAutomation('https://192.168.1.1:8443/login?redirect=/');
    assert.deepStrictEqual(filled, []);
    assert.strictEqual(location.href, CONFIG.url);
  });

  test('http downgrade of the configured host: treated as foreign', async () => {
    const { filled, location } = await runAutomation('http://192.168.1.1/login?redirect=/');
    assert.deepStrictEqual(filled, []);
    assert.strictEqual(location.href, CONFIG.url);
  });

  test('configured origin login page: no redirect, credentials ARE filled', async () => {
    const loginUrl = 'https://192.168.1.1/login?redirect=%2Fprotect%2Fdashboard%2Fabc';
    const { filled, location } = await runAutomation(loginUrl);
    assert.strictEqual(location.href, loginUrl);
    assert.deepStrictEqual(filled, [
      { name: 'username', value: 'viewer' },
      { name: 'password', value: 's3cret' },
    ]);
  });
});

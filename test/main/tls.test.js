'use strict';

/**
 * @file test/main/tls.test.js
 * @description Contract tests for src/main/tls.js (scoped certificate policy).
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const {
  CERT_TRUST,
  CERT_USE_CHROMIUM_RESULT,
  getTrustedCertHosts,
  createCertificateVerifyProc,
  installCertificatePolicy,
} = require('../../src/main/tls');

const PROFILES = [
  { id: 'a', url: 'https://192.168.1.1/protect/dashboard/x' },
  { id: 'b', url: 'https://NVR.Home.Lan:7443/protect/liveview' },
  { id: 'c', url: 'http://10.0.0.5/protect' }, // plain http – no TLS to trust
  { id: 'd', url: 'https://[fd00::1]/protect' },
  { id: 'e', url: 'not a url' },
];

// ── TLS ───────────────────────────────────────────────────────────────────────

describe('tls.js – certificate policy', () => {
  test('getTrustedCertHosts: https profile hostnames only, normalised', () => {
    assert.deepStrictEqual(
      [...getTrustedCertHosts(PROFILES)].sort(),
      ['192.168.1.1', 'fd00::1', 'nvr.home.lan'].sort(),
    );
  });

  test('getTrustedCertHosts: tolerates missing / malformed input', () => {
    assert.strictEqual(getTrustedCertHosts(undefined).size, 0);
    assert.strictEqual(getTrustedCertHosts([null, {}, { url: 42 }]).size, 0);
  });

  function verify(request, profiles = PROFILES) {
    let result;
    createCertificateVerifyProc(() => profiles)(request, (r) => (result = r));
    return result;
  }

  test('valid certificate: Chromium result is kept (any host)', () => {
    assert.strictEqual(verify({ hostname: 'example.com', errorCode: 0 }), CERT_USE_CHROMIUM_RESULT);
    assert.strictEqual(verify({ hostname: '192.168.1.1', errorCode: 0 }), CERT_USE_CHROMIUM_RESULT);
  });

  test('invalid certificate on a configured host: trusted', () => {
    assert.strictEqual(verify({ hostname: '192.168.1.1', errorCode: -202 }), CERT_TRUST);
    assert.strictEqual(verify({ hostname: 'nvr.home.lan', errorCode: -202 }), CERT_TRUST);
    assert.strictEqual(verify({ hostname: 'NVR.HOME.LAN', errorCode: -202 }), CERT_TRUST);
    assert.strictEqual(verify({ hostname: 'fd00::1', errorCode: -202 }), CERT_TRUST);
    assert.strictEqual(verify({ hostname: '[fd00::1]', errorCode: -202 }), CERT_TRUST);
  });

  test('invalid certificate on any other host: NOT trusted', () => {
    for (const hostname of [
      'example.com',
      'ui.com',
      '192.168.1.2',
      '10.0.0.5',
      'evil.nvr.home.lan',
    ]) {
      assert.strictEqual(verify({ hostname, errorCode: -202 }), CERT_USE_CHROMIUM_RESULT, hostname);
    }
  });

  test('profiles are re-read per request (newly added profile is honoured)', () => {
    const profiles = [];
    let result;
    const proc = createCertificateVerifyProc(() => profiles);
    proc({ hostname: '172.16.0.9', errorCode: -202 }, (r) => (result = r));
    assert.strictEqual(result, CERT_USE_CHROMIUM_RESULT);
    profiles.push({ url: 'https://172.16.0.9/protect' });
    proc({ hostname: '172.16.0.9', errorCode: -202 }, (r) => (result = r));
    assert.strictEqual(result, CERT_TRUST);
  });

  test('a throwing profile source falls back to Chromium verification', () => {
    let result;
    createCertificateVerifyProc(() => {
      throw new Error('store broken');
    })({ hostname: '192.168.1.1', errorCode: -202 }, (r) => (result = r));
    assert.strictEqual(result, CERT_USE_CHROMIUM_RESULT);
  });

  test('installCertificatePolicy registers a verify proc on the session', () => {
    let proc = null;
    installCertificatePolicy({ setCertificateVerifyProc: (p) => (proc = p) }, () => PROFILES);
    assert.strictEqual(typeof proc, 'function');
  });
});

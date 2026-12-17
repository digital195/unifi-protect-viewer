'use strict';

/**
 * @file test/main/credentials.test.js
 * @description Contract tests for src/main/credentials.js (safeStorage wrapper).
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const credentials = require('../../src/main/credentials');
const { ENC_PREFIX, encryptPassword, decryptPassword, isEncrypted, describeEncryption } =
  credentials;

/** Reversible fake: "ENC(" + s + ")" as bytes. */
function fakeSafeStorage({ available = true, backend } = {}) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from(`ENC(${s})`, 'utf8'),
    decryptString: (buf) => {
      const s = buf.toString('utf8');
      if (!s.startsWith('ENC(') || !s.endsWith(')')) throw new Error('bad ciphertext');
      return s.slice(4, -1);
    },
    ...(backend ? { getSelectedStorageBackend: () => backend } : {}),
  };
}

describe('credentials.js – with encryption available', () => {
  beforeEach(() => credentials._setSafeStorage(fakeSafeStorage()));

  test('round-trips a password', () => {
    const enc = encryptPassword('s3cret');
    assert.ok(enc.startsWith(ENC_PREFIX));
    assert.ok(!enc.includes('s3cret'), 'plaintext must not appear in the stored value');
    assert.strictEqual(decryptPassword(enc), 's3cret');
  });

  test('unicode and special characters round-trip', () => {
    for (const pw of ['pässwörd', '🔐 key', 'a:b:c', ENC_PREFIX.slice(0, -1)]) {
      assert.strictEqual(decryptPassword(encryptPassword(pw)), pw);
    }
  });

  test('empty / missing passwords stay empty', () => {
    assert.strictEqual(encryptPassword(''), '');
    assert.strictEqual(encryptPassword(undefined), '');
    assert.strictEqual(decryptPassword(''), '');
    assert.strictEqual(decryptPassword(undefined), '');
  });

  test('already-encrypted values are not double-encrypted', () => {
    const enc = encryptPassword('x');
    assert.strictEqual(encryptPassword(enc), enc);
  });

  test('legacy plaintext is returned as-is by decrypt', () => {
    assert.strictEqual(decryptPassword('legacy-plain'), 'legacy-plain');
  });

  test('undecryptable ciphertext yields "" (re-entry), never throws', () => {
    assert.strictEqual(decryptPassword(ENC_PREFIX + Buffer.from('garbage').toString('base64')), '');
  });

  test('isEncrypted', () => {
    assert.ok(isEncrypted(encryptPassword('x')));
    assert.ok(!isEncrypted('x'));
    assert.ok(!isEncrypted(null));
  });

  test('describeEncryption reports backend and flags basic_text as weak', () => {
    credentials._setSafeStorage(fakeSafeStorage({ backend: 'gnome_libsecret' }));
    assert.match(describeEncryption(), /available \(gnome_libsecret\)/);
    credentials._setSafeStorage(fakeSafeStorage({ backend: 'basic_text' }));
    assert.match(describeEncryption(), /^weak/);
    credentials._setSafeStorage(fakeSafeStorage());
    assert.strictEqual(describeEncryption(), 'available');
  });
});

describe('credentials.js – encryption unavailable', () => {
  beforeEach(() => credentials._setSafeStorage(fakeSafeStorage({ available: false })));

  test('encrypt falls back to plaintext', () => {
    assert.strictEqual(encryptPassword('s3cret'), 's3cret');
  });

  test('encrypted values cannot be read → ""', () => {
    credentials._setSafeStorage(fakeSafeStorage());
    const enc = encryptPassword('s3cret');
    credentials._setSafeStorage(fakeSafeStorage({ available: false }));
    assert.strictEqual(decryptPassword(enc), '');
  });

  test('no safeStorage at all (plain Node) behaves as unavailable', () => {
    credentials._setSafeStorage(undefined);
    assert.strictEqual(encryptPassword('p'), 'p');
    assert.match(describeEncryption(), /^unavailable/);
  });

  test('a throwing isEncryptionAvailable is treated as unavailable', () => {
    credentials._setSafeStorage({
      isEncryptionAvailable: () => {
        throw new Error('not ready');
      },
    });
    assert.strictEqual(encryptPassword('p'), 'p');
  });
});

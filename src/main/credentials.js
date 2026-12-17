'use strict';

/**
 * @file credentials.js
 * @description At-rest encryption of profile passwords via Electron safeStorage.
 *
 * safeStorage uses the OS credential store:
 *   - Windows: DPAPI (bound to the Windows user account)
 *   - macOS:   a key held in the Keychain
 *   - Linux:   libsecret (GNOME Keyring) or KWallet. Without a running secret
 *              service Chromium falls back to a hard-coded key ("basic_text"),
 *              which is obfuscation only – this is reported by describeEncryption().
 *
 * Encrypted values are stored as `upv-safe:v1:<base64>` in the profile's existing
 * `password` field, so the store schema is unchanged and legacy plaintext values
 * are recognised (and migrated) transparently.
 *
 * safeStorage is only usable after the app's `ready` event. Every store access
 * that needs it happens after ready (window creation, IPC handlers).
 */

const ENC_PREFIX = 'upv-safe:v1:';

let _safeStorage;
try {
  // Outside Electron (plain Node, tests) require('electron') yields a path string.
  const electron = require('electron');
  _safeStorage = electron && typeof electron === 'object' ? electron.safeStorage : undefined;
} catch {
  _safeStorage = undefined;
}

/** Test hook: replaces the safeStorage implementation. */
function _setSafeStorage(impl) {
  _safeStorage = impl;
}

/** True when safeStorage can encrypt/decrypt right now. */
function canEncrypt() {
  try {
    return Boolean(
      _safeStorage &&
      typeof _safeStorage.isEncryptionAvailable === 'function' &&
      _safeStorage.isEncryptionAvailable(),
    );
  } catch {
    return false;
  }
}

/** True when `stored` is an encrypted password value. */
function isEncrypted(stored) {
  return typeof stored === 'string' && stored.startsWith(ENC_PREFIX);
}

/**
 * Encrypts a plaintext password for storage. Empty values stay empty. When
 * encryption is unavailable the value is returned unchanged (plaintext).
 * Already-encrypted values pass through untouched.
 * @param {string} plain
 * @returns {string}
 */
function encryptPassword(plain) {
  if (typeof plain !== 'string' || plain === '') return plain ?? '';
  if (isEncrypted(plain)) return plain;
  if (!canEncrypt()) return plain;
  try {
    return ENC_PREFIX + _safeStorage.encryptString(plain).toString('base64');
  } catch {
    return plain;
  }
}

/**
 * Decrypts a stored password. Legacy plaintext is returned as-is. When an
 * encrypted value cannot be decrypted (no secret service, profile copied from
 * another user/machine) '' is returned – the user is asked to re-enter it.
 * @param {string} stored
 * @returns {string}
 */
function decryptPassword(stored) {
  if (!isEncrypted(stored)) return typeof stored === 'string' ? stored : '';
  if (!canEncrypt()) return '';
  try {
    return _safeStorage.decryptString(Buffer.from(stored.slice(ENC_PREFIX.length), 'base64'));
  } catch {
    return '';
  }
}

/**
 * Human-readable encryption status for the log.
 * @returns {string}
 */
function describeEncryption() {
  if (!canEncrypt()) return 'unavailable – passwords are stored in plaintext';
  let backend = null;
  try {
    if (typeof _safeStorage.getSelectedStorageBackend === 'function') {
      backend = _safeStorage.getSelectedStorageBackend();
    }
  } catch {
    backend = null;
  }
  if (backend === 'basic_text') {
    return 'weak – no secret service (GNOME Keyring / KWallet) found, Chromium fallback key in use';
  }
  return backend ? `available (${backend})` : 'available';
}

module.exports = {
  ENC_PREFIX,
  canEncrypt,
  isEncrypted,
  encryptPassword,
  decryptPassword,
  describeEncryption,
  _setSafeStorage,
};

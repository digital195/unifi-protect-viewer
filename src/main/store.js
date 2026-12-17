'use strict';

/**
 * @file store.js
 * @description Persistent configuration storage.
 *
 * Supports two modes:
 *  - Standard: config is stored in the OS user-data directory (default)
 *  - Portable: config is stored next to the executable (store/ directory).
 *
 * The portable flag is baked into src/build-config.json at build time by
 * scripts/build.js. This file is packaged into the asar and read at runtime,
 * so the flag is reliably available without relying on environment variables.
 *
 * Fallback: if build-config.json is absent (e.g. during development with
 * `npm start`), the UPV_PORTABLE env var is used instead.
 */

const path = require('node:path');
const fs = require('node:fs');
const Store = require('electron-store');
const credentials = require('./credentials');

// ── Portable detection ────────────────────────────────────────────────────────

function loadBuildConfig() {
  // __dirname is src/main/ inside the asar, so build-config.json is one level up
  const configPath = path.join(__dirname, '..', 'build-config.json');
  if (fs.existsSync(configPath)) {
    try {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (_) {
      // malformed file – fall through to env var fallback
    }
  }
  return null;
}

const buildConfig = loadBuildConfig();
const isPortable = buildConfig
  ? buildConfig.portable === true
  : process.env.UPV_PORTABLE === 'true';
const encryptionKey = buildConfig
  ? buildConfig.encryptionKey
  : process.env.UPV_ENCRYPTION_KEY || '****';

// process.resourcesPath is only available inside Electron; fall back for safety
const resourcesPath = process.resourcesPath ?? path.join(__dirname, '..', '..');
const portableDataDir = path.join(resourcesPath, 'store');

if (isPortable && !fs.existsSync(portableDataDir)) {
  fs.mkdirSync(portableDataDir, { recursive: true });
}

// ── Store instance ────────────────────────────────────────────────────────────
const store = isPortable
  ? new Store({
      name: 'storage',
      fileExtension: 'db',
      cwd: portableDataDir,
      encryptionKey,
    })
  : new Store();

// ── API ───────────────────────────────────────────────────────────────────────

// ── Migration ─────────────────────────────────────────────────────────────────
// If an old single-config entry exists and no profiles array yet, migrate it.
function migrateIfNeeded() {
  if (!store.has('profiles') && store.has('config')) {
    const old = store.get('config');
    const profile = {
      id: crypto.randomUUID(),
      name: 'Profile 1',
      url: old.url || '',
      username: old.username || '',
      password: old.password || '',
    };
    store.set('profiles', [profile]);
    store.set('activeProfileId', profile.id);
    store.delete('config');
  }
}

// ── Profiles ──────────────────────────────────────────────────────────────────

// ── Password encryption ───────────────────────────────────────────────────────
// Standard builds keep profile passwords encrypted at rest via Electron safeStorage
// (DPAPI / Keychain / libsecret – see credentials.js). Callers always see plaintext.
//
// Portable builds are exempt: safeStorage keys are bound to the OS user/machine,
// which would make a portable store unreadable on the next machine. Portable
// stores keep their existing build-time electron-store encryption.

function usesSafeStorage() {
  return !isPortable;
}

/** Encrypts any plaintext passwords still in the store (one-time migration). */
function encryptStoredPasswordsIfNeeded(raw) {
  if (!usesSafeStorage() || !credentials.canEncrypt()) return raw;
  const needsMigration = raw.some(
    (p) =>
      p && typeof p.password === 'string' && p.password && !credentials.isEncrypted(p.password),
  );
  if (!needsMigration) return raw;
  const migrated = raw.map((p) =>
    p ? { ...p, password: credentials.encryptPassword(p.password) } : p,
  );
  store.set('profiles', migrated);
  return migrated;
}

/** Returns all saved profiles (array), with passwords decrypted. */
function getProfiles() {
  migrateIfNeeded();
  const raw = encryptStoredPasswordsIfNeeded(store.get('profiles', []));
  if (!usesSafeStorage()) return raw;
  return raw.map((p) => (p ? { ...p, password: credentials.decryptPassword(p.password) } : p));
}

/**
 * Persists the profiles array, encrypting passwords.
 * An empty incoming password never overwrites a stored encrypted password that
 * could not be decrypted (e.g. secret service temporarily unavailable) – the
 * renderer only ever saw '' for it, so '' does not mean "cleared".
 */
function saveProfiles(profiles) {
  if (!usesSafeStorage() || !Array.isArray(profiles)) {
    store.set('profiles', profiles);
    return;
  }
  const storedById = new Map(
    store
      .get('profiles', [])
      .filter((p) => p && p.id !== undefined)
      .map((p) => [p.id, p]),
  );
  store.set(
    'profiles',
    profiles.map((p) => {
      if (!p) return p;
      const stored = storedById.get(p.id);
      if (
        !p.password &&
        stored &&
        credentials.isEncrypted(stored.password) &&
        credentials.decryptPassword(stored.password) === ''
      ) {
        return { ...p, password: stored.password };
      }
      return { ...p, password: credentials.encryptPassword(p.password) };
    }),
  );
}

/** Returns the active profile ID or undefined. */
function getActiveProfileId() {
  migrateIfNeeded();
  return store.get('activeProfileId');
}

/** Sets the active profile ID. */
function setActiveProfileId(id) {
  store.set('activeProfileId', id);
}

/** Returns the startup profile ID (auto-select on launch) or undefined.
 * @deprecated Prefer getStartupSettings().profileId
 */
function getStartupProfileId() {
  return getStartupSettings().profileId ?? store.get('startupProfileId');
}

/** Sets the startup profile ID. Pass null/undefined to clear.
 * @deprecated Prefer setStartupSettings({ profileId })
 */
function setStartupProfileId(id) {
  const current = getStartupSettings();
  setStartupSettings({ ...current, profileId: id || null });
}

// ── Global startup settings ────────────────────────────────────────────────────

/**
 * Returns the global startup settings object.
 * @returns {{ profileId: string|null, fullscreen: boolean, displayIndex: number }}
 */
function getStartupSettings() {
  return store.get('startupSettings', {
    profileId: null,
    fullscreen: false,
    displayIndex: 0,
  });
}

/**
 * Persists the global startup settings object.
 * Merges the provided partial object with the current settings.
 * @param {{ profileId?: string|null, fullscreen?: boolean, displayIndex?: number }} settings
 */
function setStartupSettings(settings) {
  const current = store.get('startupSettings', {
    profileId: null,
    fullscreen: false,
    displayIndex: 0,
  });
  const merged = { ...current, ...settings };
  store.set('startupSettings', merged);
  // Keep legacy key in sync for any code that still reads 'startupProfileId' directly
  if (merged.profileId) {
    store.set('startupProfileId', merged.profileId);
  } else {
    store.delete('startupProfileId');
  }
}

/** Returns the active profile object, or undefined. */
function getActiveProfile() {
  const profiles = getProfiles();
  const id = getActiveProfileId();
  return profiles.find((p) => p.id === id) || profiles[0];
}

/** Returns whether at least one profile has been saved. */
function hasConfig() {
  migrateIfNeeded();
  return getProfiles().length > 0;
}

/**
 * Compatibility shim – returns the active profile as a "config" object.
 * @deprecated Use getActiveProfile() instead.
 */
function getConfig() {
  return getActiveProfile();
}

/**
 * Compatibility shim – saves config as the active profile (or creates a new one).
 * @deprecated Use saveProfiles() instead.
 */
function saveConfig(config) {
  const profiles = getProfiles();
  const id = getActiveProfileId();
  const idx = profiles.findIndex((p) => p.id === id);
  if (idx >= 0) {
    profiles[idx] = { ...profiles[idx], ...config };
    saveProfiles(profiles);
  } else {
    const newProfile = {
      id: crypto.randomUUID(),
      name: 'Profile 1',
      url: config.url || '',
      username: config.username || '',
      password: config.password || '',
    };
    saveProfiles([newProfile]);
    setActiveProfileId(newProfile.id);
  }
}

/** Returns the saved window bounds, or undefined. */
function getWindowBounds() {
  return store.get('bounds');
}

/** Persists window bounds. Only called in non-portable mode. */
function saveWindowBounds(bounds) {
  if (!isPortable) {
    store.set('bounds', bounds);
  }
}

/** Returns whether the app has been initialised (first-run flag). */
function isInitialised() {
  return store.has('init');
}

/** Marks the app as initialised. */
function markInitialised() {
  store.set('init', true);
}

/** Clears the entire store (full reset). */
function clearAll() {
  store.clear();
}

module.exports = {
  isPortable,
  getConfig,
  saveConfig,
  hasConfig,
  getProfiles,
  saveProfiles,
  getActiveProfileId,
  setActiveProfileId,
  getStartupProfileId,
  setStartupProfileId,
  getStartupSettings,
  setStartupSettings,
  getActiveProfile,
  getWindowBounds,
  saveWindowBounds,
  isInitialised,
  markInitialised,
  clearAll,
};

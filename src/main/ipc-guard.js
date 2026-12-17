'use strict';

/**
 * @file ipc-guard.js
 * @description IPC trust boundary.
 *
 * Privileged IPC channels (profiles incl. passwords, settings, shell access,
 * DevTools, navigation) only answer to the app's own local pages in src/html/.
 * The remote Unifi Protect page – and anything injected into it – is refused.
 * Also holds the URL policies used by those handlers.
 */

const path = require('node:path');
const { fileURLToPath } = require('node:url');

/** Directory holding the app's own pages (config, profile-select, index). */
const LOCAL_PAGES_DIR = path.join(__dirname, '..', 'html');

/**
 * True when `url` is a file: URL inside the app's own html directory.
 * @param {string} url
 * @param {string} [pagesDir]
 * @returns {boolean}
 */
function isLocalAppUrl(url, pagesDir = LOCAL_PAGES_DIR) {
  if (typeof url !== 'string' || !url.startsWith('file:')) return false;
  try {
    const filePath = fileURLToPath(url);
    const rel = path.relative(pagesDir, filePath);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

/**
 * True when the IPC message comes from one of the app's own local pages.
 * Uses the sending frame (not the WebContents) so a sub-frame cannot borrow the
 * top-level page's identity.
 * @param {Electron.IpcMainEvent|Electron.IpcMainInvokeEvent} event
 * @returns {boolean}
 */
function isLocalAppSender(event) {
  const frame = event && event.senderFrame;
  return Boolean(frame) && isLocalAppUrl(frame.url);
}

/**
 * True when `url` may be handed to shell.openExternal (https only).
 * @param {string} url
 * @returns {boolean}
 */
function isSafeExternalUrl(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Origin of a URL, or null when unparsable / opaque.
 * @param {string} url
 * @returns {string|null}
 */
function originOf(url) {
  try {
    const origin = new URL(url).origin;
    return origin && origin !== 'null' ? origin : null;
  } catch {
    return null;
  }
}

/**
 * Wraps an IPC handler so that it only runs for messages sent by the app's own
 * local pages. Refused calls are logged and return undefined.
 * @param {string} channel
 * @param {Function} handler
 * @param {Function} [getLogger]
 * @returns {Function}
 */
function localPagesOnly(channel, handler, getLogger) {
  return function guardedHandler(event, ...args) {
    if (isLocalAppSender(event)) return handler(event, ...args);
    const logger = getLogger && getLogger();
    const from = (event && event.senderFrame && event.senderFrame.url) || 'unknown sender';
    if (logger) logger.log('app', `blocked IPC "${channel}" from non-local page: ${from}`);
    return undefined;
  };
}

module.exports = {
  LOCAL_PAGES_DIR,
  isLocalAppUrl,
  isLocalAppSender,
  isSafeExternalUrl,
  originOf,
  localPagesOnly,
};

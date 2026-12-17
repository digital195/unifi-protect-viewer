'use strict';

/**
 * @file tls.js
 * @description Scoped TLS policy.
 *
 * Unifi Protect consoles commonly use self-signed certificates. Instead of
 * disabling certificate verification app-wide (the former
 * `ignore-certificate-errors` switch – which also covered every third-party host
 * the page talked to), invalid certificates are tolerated only for the hosts of
 * the configured profiles. Every other host gets normal Chromium verification.
 */

// Chromium certificate verify proc results (Electron session.setCertificateVerifyProc)
const CERT_TRUST = 0;
const CERT_USE_CHROMIUM_RESULT = -3;

/** Lower-cases a hostname and strips IPv6 brackets. */
function normaliseHostname(hostname) {
  return String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
}

/**
 * Returns the normalised hostname of an https: URL, or null.
 * @param {string} url
 * @returns {string|null}
 */
function httpsHostname(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    return normaliseHostname(parsed.hostname) || null;
  } catch {
    return null;
  }
}

/**
 * Hostnames whose certificate errors are tolerated: those of the configured profiles.
 * @param {Array<{url?: string}>} profiles
 * @returns {Set<string>}
 */
function getTrustedCertHosts(profiles) {
  const hosts = new Set();
  for (const p of Array.isArray(profiles) ? profiles : []) {
    const host = httpsHostname(p && p.url);
    if (host) hosts.add(host);
  }
  return hosts;
}

/**
 * Builds the certificate verify proc for session.setCertificateVerifyProc.
 * Valid certificates keep Chromium's result. Invalid certificates are accepted
 * only for hosts of configured profiles; for everything else Chromium's failure
 * stands.
 * @param {() => Array<{url?: string}>} getProfiles
 * @param {Function} [getLogger]
 * @returns {(request: object, callback: (result: number) => void) => void}
 */
function createCertificateVerifyProc(getProfiles, getLogger) {
  const announced = new Set();

  return function verifyProc(request, callback) {
    try {
      if (!request || request.errorCode === 0) {
        callback(CERT_USE_CHROMIUM_RESULT);
        return;
      }
      const host = normaliseHostname(request.hostname);
      const trusted = getTrustedCertHosts(getProfiles());
      if (host && trusted.has(host)) {
        if (!announced.has(host)) {
          announced.add(host);
          const logger = getLogger && getLogger();
          if (logger) {
            logger.log(
              'app',
              `accepting untrusted certificate for configured host ${host} (${request.verificationResult})`,
            );
          }
        }
        callback(CERT_TRUST);
        return;
      }
      const logger = getLogger && getLogger();
      if (logger) {
        logger.log(
          'app',
          `rejected invalid certificate for ${host} (${request.verificationResult})`,
        );
      }
      callback(CERT_USE_CHROMIUM_RESULT);
    } catch {
      callback(CERT_USE_CHROMIUM_RESULT);
    }
  };
}

/**
 * Installs the scoped TLS policy on a session.
 * @param {Electron.Session} session
 * @param {() => Array<{url?: string}>} getProfiles
 * @param {Function} [getLogger]
 */
function installCertificatePolicy(session, getProfiles, getLogger) {
  session.setCertificateVerifyProc(createCertificateVerifyProc(getProfiles, getLogger));
}

module.exports = {
  CERT_TRUST,
  CERT_USE_CHROMIUM_RESULT,
  getTrustedCertHosts,
  createCertificateVerifyProc,
  installCertificatePolicy,
};

'use strict';

const { version: CURRENT_VERSION } = require('../package.json');

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Parse a semantic version into its parts.
 * Returns null when the string is not a valid version.
 */
function parseVersion(input) {
  if (typeof input !== 'string') return null;

  const match = SEMVER_RE.exec(input.trim());
  if (!match) return null;

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || null,
  };
}

/**
 * Compare two versions. Returns 1 when `a` is newer, -1 when `b` is newer, 0 when equal.
 * Throws on invalid input so callers never silently treat garbage as "up to date".
 */
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);

  if (!left) throw new Error(`Invalid version: ${a}`);
  if (!right) throw new Error(`Invalid version: ${b}`);

  for (const part of ['major', 'minor', 'patch']) {
    if (left[part] !== right[part]) return left[part] > right[part] ? 1 : -1;
  }

  if (left.prerelease === right.prerelease) return 0;
  // A release is always newer than its own pre-releases.
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;

  // Numeric, so beta.10 is newer than beta.9.
  return left.prerelease.localeCompare(right.prerelease, 'en', { numeric: true }) > 0 ? 1 : -1;
}

function isNewer(candidate, current = CURRENT_VERSION) {
  return compareVersions(candidate, current) > 0;
}

module.exports = { CURRENT_VERSION, parseVersion, compareVersions, isNewer };

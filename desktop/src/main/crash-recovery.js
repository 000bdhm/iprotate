'use strict';

/**
 * Startup recovery for the system proxy.
 *
 * The app writes a marker while it runs and a backup of the proxy settings it
 * found. If the marker is still there on the next launch, the previous session
 * ended without cleaning up — restore the backup instead of leaving the machine
 * pointed at a proxy that no longer exists.
 *
 * Two rules matter more than anything else here:
 *   1. Restore through the functions `src/platform.js` really exports. It has
 *      `applySystemProxy`/`resetSystemProxy`, not `setSystemProxy`; calling a
 *      missing function used to throw into a bare catch and then delete the
 *      backup anyway, losing the only record of what to restore.
 *   2. Only delete the marker and backup once the restore actually succeeded.
 *      If it failed, both stay so the next launch can try again.
 */

function removeFile(filesystem, file) {
  try {
    filesystem.unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

function readBackup(filesystem, backupPath) {
  try {
    const parsed = JSON.parse(filesystem.readFileSync(backupPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Apply a saved proxy state.
 *
 * Prefers an explicit `setSystemProxy` adapter when a caller supplies one, then
 * falls back to the real platform API. `backup.server` is the ProxyServer value
 * Windows had before (`socks=127.0.0.1:9050`), so it is applied as an endpoint.
 */
function restoreProxy(platform, backup) {
  if (!platform) throw new Error('A platform module is required to restore the proxy.');

  // Nothing to restore where there is no system proxy; treat it as done so
  // stale files are cleared.
  const supported =
    typeof platform.supportsSystemProxy === 'function'
      ? platform.supportsSystemProxy()
      : typeof platform.isWindows === 'function'
        ? platform.isWindows()
        : true;
  if (!supported) return;

  if (typeof platform.setSystemProxy === 'function') {
    platform.setSystemProxy(backup.enabled && backup.server ? backup.server : 'DIRECT');
    return;
  }

  // A saved PAC URL must be put back as a PAC URL, not as a proxy endpoint.
  if (backup.autoConfigUrl && typeof platform.restoreAutoconfig === 'function') {
    platform.restoreAutoconfig(backup.autoConfigUrl);
    return;
  }

  if (backup.enabled && backup.server) {
    platform.applySystemProxy({ endpoint: backup.server });
    return;
  }

  platform.resetSystemProxy();
}

/**
 * @param {object} deps - Dependency injection for testing
 * @param {object} deps.fs - File system module
 * @param {object} deps.platform - Platform module (applySystemProxy / resetSystemProxy)
 * @param {string} deps.markerPath - Path to running marker file
 * @param {string} deps.backupPath - Path to proxy backup file
 * @returns {object} { markerExisted, backupExisted, restored, clearedMarker, clearedBackup, restoreError }
 */
function startupRecovery(deps) {
  const { fs: filesystem, platform, markerPath, backupPath } = deps;

  const result = {
    markerExisted: false,
    backupExisted: false,
    restored: false,
    clearedMarker: false,
    clearedBackup: false,
    restoreError: null,
  };

  const markerExists = Boolean(filesystem.existsSync(markerPath));
  const backupExists = Boolean(filesystem.existsSync(backupPath));

  result.markerExisted = markerExists;
  result.backupExisted = backupExists;

  // No marker: the app was closed cleanly, so a leftover backup is just noise.
  if (!markerExists) {
    if (backupExists) result.clearedBackup = removeFile(filesystem, backupPath);
    return result;
  }

  // Marker without a backup: nothing to restore, but the marker must go.
  if (!backupExists) {
    result.clearedMarker = removeFile(filesystem, markerPath);
    return result;
  }

  const backup = readBackup(filesystem, backupPath);

  if (!backup) {
    // A corrupt backup cannot be restored. Clear both rather than retrying a
    // file that will never parse.
    result.restoreError = 'The saved proxy backup was unreadable.';
    result.clearedMarker = removeFile(filesystem, markerPath);
    result.clearedBackup = removeFile(filesystem, backupPath);
    return result;
  }

  try {
    restoreProxy(platform, backup);
    result.restored = true;
  } catch (err) {
    // Keep both files: the next launch gets another chance to restore.
    result.restoreError = err.message || String(err);
    return result;
  }

  result.clearedMarker = removeFile(filesystem, markerPath);
  result.clearedBackup = removeFile(filesystem, backupPath);

  return result;
}

/**
 * Save the current proxy state and write the running marker.
 *
 * Always records the state (enabled or not) and never overwrites an existing
 * backup, so a crash while the app is running cannot destroy the original.
 *
 * @param {object} deps - Dependency injection for testing
 * @param {object} deps.fs - File system module
 * @param {object} deps.platform - Platform module
 * @param {Function} deps.readSystemProxy - Returns { enabled, server }
 * @param {string} deps.markerPath - Path to running marker file
 * @param {string} deps.backupPath - Path to proxy backup file
 */
function saveProxyStateOnStart(deps) {
  const { fs: filesystem, readSystemProxy, readAutoconfig, markerPath, backupPath } = deps;

  const result = { backupSaved: false, markerWritten: false };

  try {
    if (!filesystem.existsSync(backupPath)) {
      const current = typeof readSystemProxy === 'function' ? readSystemProxy() : null;

      filesystem.writeFileSync(
        backupPath,
        JSON.stringify({
          server: current && current.server ? current.server : null,
          enabled: Boolean(current && current.enabled),
          // The PAC URL is separate state: restoring the endpoint alone would
          // leave the machine without the split-tunnel route.
          autoConfigUrl: typeof readAutoconfig === 'function' ? readAutoconfig() : null,
          timestamp: Date.now(),
        })
      );
      result.backupSaved = true;
    }

    filesystem.writeFileSync(markerPath, JSON.stringify({ started: true, timestamp: Date.now() }));
    result.markerWritten = true;
  } catch {
    /* best effort */
  }

  return result;
}

module.exports = { startupRecovery, saveProxyStateOnStart };

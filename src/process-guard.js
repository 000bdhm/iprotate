'use strict';

/**
 * Decide what a recorded rotation pid actually is before anything signals it.
 *
 * A pid on its own is not an identity: after a reboot or after Windows recycles
 * the number, `process.kill(pid)` can reach a process that has nothing to do
 * with iprotate. The command line is the cheapest thing that tells them apart.
 *
 * Returns:
 *   'stale'       the process is gone; the record should be cleared
 *   'reused'      something else owns the pid; never signal it
 *   'current'     the command line names iprotate
 *   'unverified'  the process exists but its command line could not be read
 */
function classifyRotationProcess({ alive, commandLine, marker = 'iprotate' } = {}) {
  if (!alive) return 'stale';

  if (typeof commandLine !== 'string' || commandLine.trim() === '') {
    return 'unverified';
  }

  return commandLine.toLowerCase().includes(String(marker).toLowerCase()) ? 'current' : 'reused';
}

module.exports = { classifyRotationProcess };

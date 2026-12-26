'use strict';

const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const STALL_MS = 60_000;

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Finds a newer version, downloads its installer in the background and compares it with
 * the checksum GitHub publishes for the file. Nothing is run before install().
 *
 * `find` resolves to a release from src/update-checker.js or null. With `canInstall` off
 * (Linux, development) a new version is only reported.
 */
function createUpdater({ dir, canInstall, find, fetch, run = spawn, stallMs = STALL_MS }) {
  let state = { status: 'idle' };
  let installer = null;
  let job = null;
  let running = Promise.resolve();

  async function download({ url, size, sha256: expected }, file, controller, onPercent) {
    // A copy left by an earlier session saves the download.
    if (fs.existsSync(file) && (await sha256(file)) === expected) return;

    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });

    // shortcut: an interrupted download starts over, resume with a Range request if that hurts
    const stalled = setTimeout(() => controller.abort(), stallMs);
    const part = `${file}.part`;
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);

      let received = 0;
      await pipeline(
        res.body,
        async function* count(source) {
          for await (const chunk of source) {
            stalled.refresh();
            received += chunk.length;
            onPercent(Math.min(100, Math.floor((received / size) * 100)));
            yield chunk;
          }
        },
        fs.createWriteStream(part),
        { signal: controller.signal }
      );
    } catch (err) {
      throw controller.signal.aborted ? new Error('The download stopped halfway.') : err;
    } finally {
      clearTimeout(stalled);
    }

    if ((await sha256(part)) !== expected) {
      fs.rmSync(part, { force: true });
      throw new Error('The download does not match the checksum on GitHub.');
    }
    fs.renameSync(part, file);
  }

  /** `fresh` drops what was found so far, for when the user switches channel. */
  function check({ fresh = false } = {}) {
    if (state.status === 'installing') return running;
    if (!fresh && ['checking', 'downloading'].includes(state.status)) return running;

    job?.abort();
    const mine = new AbortController();
    job = mine;
    // An aborted check may still finish; its result must not replace the newer one's.
    const set = next => {
      if (job === mine) state = next;
    };

    // A finished download stays installable while a later check runs, or fails.
    const ready = !fresh && state.status === 'ready' ? state : null;
    if (!ready) set({ status: 'checking' });

    const previous = running;
    running = (async () => {
      await previous;
      if (job !== mine) return;

      try {
        const found = await find();
        if (job !== mine || (ready && found?.version === ready.version)) return;

        if (!found) {
          set({ status: 'latest' });
          try {
            fs.rmSync(dir, { recursive: true, force: true });
          } catch {
            /* the installer that just updated us may still be closing */
          }
          return;
        }

        const { version, notes, url } = found;
        if (!canInstall || !found.installer) {
          set({ status: 'available', version, notes, url });
          return;
        }

        const file = path.join(dir, `iprotate-${version}-setup.exe`);
        set({ status: 'downloading', version, notes, url, percent: 0 });
        await download(found.installer, file, mine, percent =>
          set({ status: 'downloading', version, notes, url, percent })
        );
        if (job !== mine) return;
        installer = file;
        set({ status: 'ready', version, notes, url });
      } catch (err) {
        // The version tells a failed download from a failed check.
        if (!ready || state !== ready) {
          set({ status: 'error', version: state.version, error: err.message || String(err) });
        }
      }
    })();
    return running;
  }

  /**
   * Starts the silent installer. It closes whatever still runs from the install folder,
   * so the caller only has to quit. `restart` opens the new version afterwards.
   */
  async function install({ restart }) {
    if (state.status !== 'ready') throw new Error('No update is ready to install.');

    const before = state;
    state = { ...before, status: 'installing' };
    try {
      const args = ['/S', '--updated', ...(restart ? ['--force-run'] : [])];
      const child = run(installer, args, { detached: true, stdio: 'ignore' });
      await once(child, 'spawn');
      child.unref();
    } catch (err) {
      state = { ...before, status: 'error', error: err.message };
      throw err;
    }
  }

  return { check, install, state: () => state };
}

module.exports = { createUpdater };

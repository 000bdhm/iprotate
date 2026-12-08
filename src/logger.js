'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Append-only JSON Lines logger.
 *
 * One object per line keeps the log machine-readable:
 *   {"time":"2026-11-30T10:00:00.000Z","event":"rotation","ip":"…","proxy":"…"}
 *
 * The log holds every address the user was assigned, so it is capped: once the
 * file would grow past `maxBytes` it is moved to `<file>.1` (replacing any
 * previous one) and a fresh file is started. Writes are synchronous because a
 * rotation writes one line at most; that also means a log line can never be
 * lost when the process exits.
 *
 * Logging is best-effort: a read-only directory or a full disk must never take
 * down the rotation loop.
 */
class Logger {
  constructor(filePath, { debug = Boolean(process.env.IPROTATE_DEBUG), maxBytes = DEFAULT_MAX_BYTES } = {}) {
    this.filePath = filePath || null;
    this.debugEnabled = debug;
    this.maxBytes = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_BYTES;
    this.disabled = !this.filePath;

    if (this.disabled) return;

    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    } catch {
      this.disabled = true;
      return;
    }

    this.bytesWritten = this.currentSize();
  }

  currentSize() {
    try {
      return fs.statSync(this.filePath).size;
    } catch {
      return 0;
    }
  }

  log(entry) {
    const record = { time: new Date().toISOString(), ...entry };
    const line = `${JSON.stringify(record)}\n`;

    if (!this.disabled) this.write(line);
    if (this.debugEnabled) process.stdout.write(`[log] ${line}`);
  }

  write(line) {
    const bytes = Buffer.byteLength(line);

    try {
      if (this.bytesWritten > 0 && this.bytesWritten + bytes > this.maxBytes) this.rotate();

      fs.appendFileSync(this.filePath, line, 'utf8');
      this.bytesWritten += bytes;
    } catch {
      // A full disk or a locked file must not stop rotation.
      this.disabled = true;
    }
  }

  /** Keep exactly one previous file: enough to look back, bounded on disk. */
  rotate() {
    try {
      fs.rmSync(`${this.filePath}.1`, { force: true });
    } catch {
      /* nothing to remove */
    }

    let renamed = false;
    try {
      fs.renameSync(this.filePath, `${this.filePath}.1`);
      renamed = true;
    } catch {
      /* the file may not exist yet */
    }

    if (renamed) {
      this.bytesWritten = 0;
    } else {
      // Keep the accounting honest when the rename did not happen.
      this.bytesWritten = this.currentSize();
    }
  }

  debug(...args) {
    if (this.debugEnabled) console.error('[debug]', ...args);
  }

  /** Writes are synchronous, so there is nothing buffered to flush. */
  close() {
    this.disabled = true;
  }
}

module.exports = { Logger, DEFAULT_MAX_BYTES };

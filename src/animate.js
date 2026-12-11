'use strict';

const chalk = require('chalk');

/**
 * Terminal animation in the style of Claude Code.
 *
 *   ✻ Hopping… (4s · Testing proxy socks5h://127.0.0.1:9050)
 *
 *  - a glyph that "breathes" through · ✢ ∗ ✻ ✽ and back
 *  - a light sweep (shimmer) travelling across the label
 *  - a playful verb per task, with live detail and elapsed time in parentheses
 *  - a calm countdown line while waiting for the next rotation
 *
 * It is a drop-in for the small part of `ora` this project used
 * (start / text / succeed / fail / warn / info / stop), so callers barely
 * change. When output is not a TTY (pipes, CI, TERM=dumb, or
 * IPROTATE_NO_ANIMATION=1) nothing animates: only the final line is printed,
 * so logs stay clean.
 */

const INDENT = '  ';
const RENDER_MS = 50; // render tick, drives the shimmer
const GLYPH_MS = 120; // how long each glyph is held
const WAIT_GLYPH_MS = 260; // slower "breathing" while idle
const SHIMMER_MS_PER_CHAR = 55;
const SHIMMER_WIDTH = 4;
const SHIMMER_PAD = 6;
const SHOW_ELAPSED_AFTER_MS = 1000;

const BRIGHT = [235, 235, 235]; // spinner glyph (light gray / white)
const BASE = [128, 128, 128]; // label base (gray)
const GLOW = [255, 255, 255]; // shimmer highlight (white)

const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';
const CLEAR_LINE = '\r\x1b[2K';

const VERBS = [
  'Rerouting',
  'Hopping',
  'Bouncing',
  'Cloaking',
  'Slipping',
  'Shapeshifting',
  'Tunnelling',
  'Peeling the onion',
  'Moonwalking',
  'Rummaging',
  'Scrambling',
  'Wriggling',
];

let lastVerb = null;

function pickVerb(list = VERBS) {
  const pool = list.length > 1 ? list.filter(verb => verb !== lastVerb) : list;
  lastVerb = pool[Math.floor(Math.random() * pool.length)];
  return lastVerb;
}

function supportsUnicode() {
  if (process.platform !== 'win32') return process.env.TERM !== 'linux';

  return Boolean(
    process.env.WT_SESSION ||
      process.env.TERMINUS_SUBLIME ||
      process.env.ConEmuTask === '{cmd::Cmder}' ||
      process.env.TERM_PROGRAM === 'vscode' ||
      process.env.TERM === 'xterm-256color' ||
      process.env.TERM === 'alacritty' ||
      process.env.TERMINAL_EMULATOR === 'JetBrains-JediTerm'
  );
}

const UNICODE = supportsUnicode();

const pingPong = frames => [...frames, ...frames.slice(1, -1).reverse()];

const GLYPHS = pingPong(UNICODE ? ['·', '✢', '∗', '✻', '✽'] : ['.', 'o', 'O', '@']);
const SYMBOLS = {
  bullet: UNICODE ? '●' : '*',
  branch: UNICODE ? '⎿' : '`-',
};

function animationEnabled(stream) {
  return Boolean(stream && stream.isTTY) && !process.env.CI && process.env.TERM !== 'dumb' && !process.env.IPROTATE_NO_ANIMATION;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  if (total < 60) return `${total}s`;

  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

/** Count-up display: floors, so "1s" appears after one full second. */
function formatElapsed(ms) {
  const total = Math.floor(Math.max(0, ms) / 1000);
  if (total < 60) return `${total}s`;

  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function mix(from, to, amount) {
  return from.map((channel, index) => Math.round(channel + (to[index] - channel) * amount));
}

/** Per-character colour with a bright band sweeping left to right. */
function shimmer(text, now) {
  const chars = [...text];
  const center = ((now / SHIMMER_MS_PER_CHAR) % (chars.length + SHIMMER_PAD * 2)) - SHIMMER_PAD;

  return chars
    .map((char, index) => {
      const strength = Math.max(0, 1 - Math.abs(index - center) / SHIMMER_WIDTH);
      return chalk.rgb(...mix(BASE, GLOW, strength))(char);
    })
    .join('');
}

function clip(text, max) {
  if (max <= 0) return '';
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

// ---------------------------------------------------------------------------
// Terminal hygiene: never leave the cursor hidden, even on Ctrl+C or a crash.
// ---------------------------------------------------------------------------

const hiddenOn = new Set();
let hooked = false;

function restoreCursor() {
  for (const stream of hiddenOn) {
    try {
      stream.write(SHOW_CURSOR);
    } catch {
      /* the stream may already be closed */
    }
  }
  hiddenOn.clear();
}

function onSigint() {
  restoreCursor();
  process.removeListener('SIGINT', onSigint);

  // With no other handler, our listener replaced the default "exit on Ctrl+C",
  // so put that behaviour back.
  if (process.listenerCount('SIGINT') === 0) process.kill(process.pid, 'SIGINT');
}

function installHooks() {
  if (hooked) return;
  hooked = true;

  process.on('exit', restoreCursor);
  process.on('SIGINT', onSigint);
}

// ---------------------------------------------------------------------------

class Spinner {
  /**
   * @param {string|object} options  A label, or:
   *   text      string | () => string   label, or the detail when `verb` is set
   *   verb      true | string | string[]  show "<Verb>…" with `text` as detail
   *   elapsed   show "(12s)" after one second (default true)
   *   hint      constant trailing note, e.g. "ctrl+c to stop"
   *   calm      idle style: slower glyph, no shimmer, muted label
   */
  constructor(options = {}) {
    const opts = typeof options === 'string' ? { text: options } : options;

    this.stream = opts.stream || process.stderr;
    this.enabled = opts.enabled === undefined ? animationEnabled(this.stream) : Boolean(opts.enabled);
    this.text = opts.text || '';
    this.verbs = opts.verb === true ? VERBS : Array.isArray(opts.verb) ? opts.verb : opts.verb ? [opts.verb] : null;
    this.showElapsed = opts.elapsed !== false;
    this.hint = opts.hint || '';
    this.calm = Boolean(opts.calm);

    this.verb = null;
    this.timer = null;
    this.startedAt = 0;
    this.spinning = false;
  }

  get isSpinning() {
    return this.spinning;
  }

  start(text) {
    if (text !== undefined) this.text = text;
    if (this.spinning) return this;

    this.spinning = true;
    this.startedAt = Date.now();
    this.verb = this.verbs ? pickVerb(this.verbs) : null;

    if (!this.enabled) return this;

    installHooks();
    hiddenOn.add(this.stream);
    this.stream.write(HIDE_CURSOR);

    this.render();
    this.timer = setInterval(() => this.render(), RENDER_MS);

    return this;
  }

  currentText() {
    return typeof this.text === 'function' ? this.text() : String(this.text || '');
  }

  compose(now) {
    const text = this.currentText();
    const label = this.verb ? `${this.verb}…` : text;
    const detail = this.verb ? text : '';

    const parts = [];
    if (this.showElapsed && now - this.startedAt >= SHOW_ELAPSED_AFTER_MS) {
      parts.push(`${formatElapsed(now - this.startedAt)}`);
    }
    if (detail) parts.push(detail);
    if (this.hint) parts.push(this.hint);

    return { label, suffix: parts.length ? ` (${parts.join(' · ')})` : '' };
  }

  render() {
    const now = Date.now();
    const frames = GLYPHS;
    const glyphMs = this.calm ? WAIT_GLYPH_MS : GLYPH_MS;
    const glyph = frames[Math.floor((now - this.startedAt) / glyphMs) % frames.length];

    const columns = Math.max(20, (this.stream.columns || 80) - INDENT.length - 3);
    let { label, suffix } = this.compose(now);

    if (label.length >= columns) {
      label = clip(label, columns);
      suffix = '';
    } else {
      suffix = clip(suffix, columns - label.length);
    }

    const body = this.calm ? chalk.gray(label) : shimmer(label, now);
    const glyphColor = this.calm ? chalk.rgb(...BASE) : chalk.rgb(...BRIGHT);

    this.stream.write(`${CLEAR_LINE}${INDENT}${glyphColor(glyph)} ${body}${chalk.gray(suffix)}`);
  }

  /** Stop animating and remove the line without printing anything. */
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.enabled && this.spinning) {
      this.stream.write(CLEAR_LINE);
      this.stream.write(SHOW_CURSOR);
      hiddenOn.delete(this.stream);
    }

    this.spinning = false;
    return this;
  }

  /** Replace the spinner with a permanent line. */
  stopAndPersist({ symbol, text } = {}) {
    const finalText = text === undefined ? this.currentText() : text;
    this.stop();
    this.stream.write(`${INDENT}${symbol} ${finalText}\n`);
    return this;
  }

  succeed(text) {
    return this.stopAndPersist({ symbol: chalk.green(SYMBOLS.bullet), text });
  }

  fail(text) {
    return this.stopAndPersist({ symbol: chalk.red(SYMBOLS.bullet), text });
  }

  warn(text) {
    return this.stopAndPersist({ symbol: chalk.yellow(SYMBOLS.bullet), text });
  }

  info(text) {
    return this.stopAndPersist({ symbol: chalk.gray(SYMBOLS.bullet), text });
  }
}

/** A working spinner: `spinner('Starting Tor…').start()`. */
function spinner(options) {
  return new Spinner(options);
}

/**
 * A quiet line for idle time, e.g. a countdown. It disappears when stopped.
 * Pass a function so the text can change every frame.
 */
function waiter(text, { hint = 'ctrl+c to stop', stream } = {}) {
  return new Spinner({ text, hint, stream, elapsed: false, calm: true });
}

module.exports = { Spinner, spinner, waiter, formatDuration, formatElapsed, shimmer, pickVerb, SYMBOLS, VERBS, GLYPHS, INDENT };

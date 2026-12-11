'use strict';

const chalk = require('chalk');
const { SYMBOLS } = require('./animate');

const INDENT = '  ';
const MIN_PANEL_WIDTH = 26;
const MAX_VALUE_WIDTH = 64;

const style = {
  heading: chalk.bold.white,
  label: chalk.gray,
  value: chalk.cyan,
  accent: chalk.cyan,
  muted: chalk.gray,
  ok: chalk.green,
  warn: chalk.yellow,
  error: chalk.red,
};

function truncate(value, max = MAX_VALUE_WIDTH) {
  const text = String(value == null ? '' : value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function blank() {
  process.stdout.write('\n');
}

function line(text = '') {
  process.stdout.write(`${INDENT}${text}\n`);
}

function heading(text) {
  blank();
  line(style.heading(text));
}

function muted(text) {
  line(style.muted(text));
}

/** Indented detail under a result, like Claude Code's tool output: "  ⎿  text". */
function sub(text) {
  line(`  ${style.muted(SYMBOLS.branch)}  ${style.muted(text)}`);
}

function ok(text) {
  line(`${style.ok(SYMBOLS.bullet)} ${text}`);
}

function warn(text) {
  line(`${style.warn(SYMBOLS.bullet)} ${text}`);
}

function fail(text) {
  line(`${style.error(SYMBOLS.bullet)} ${text}`);
}

function info(text) {
  line(`${style.muted(SYMBOLS.bullet)} ${text}`);
}

/**
 * Aligned label/value block, no border. Good for status output.
 */
function kv(rows) {
  const labelWidth = rows.reduce((width, [label]) => Math.max(width, String(label).length), 0);

  for (const [label, value] of rows) {
    line(`${style.label(String(label).padEnd(labelWidth))}  ${style.value(truncate(value))}`);
  }
}

/**
 * Bordered panel whose width follows the content, so long values can never
 * break the right-hand border.
 */
function panel(title, rows = []) {
  const cells = rows.map(([label, value]) => ({
    label: String(label),
    value: truncate(value, MAX_VALUE_WIDTH - 20),
  }));

  const labelWidth = cells.reduce((width, cell) => Math.max(width, cell.label.length), 0) + 2;
  const contentWidth = cells.reduce(
    (width, cell) => Math.max(width, labelWidth + cell.value.length),
    title.length
  );
  const width = Math.max(contentWidth, MIN_PANEL_WIDTH);

  const border = (left, right) => style.muted(`${INDENT}${left}${'─'.repeat(width + 2)}${right}`);
  const body = (text, visibleLength) =>
    `${style.muted(`${INDENT}│`)} ${text}${' '.repeat(Math.max(0, width - visibleLength))} ${style.muted('│')}`;

  blank();
  process.stdout.write(`${border('┌', '┐')}\n`);
  process.stdout.write(`${body(style.heading(title), title.length)}\n`);
  process.stdout.write(`${border('├', '┤')}\n`);

  for (const cell of cells) {
    const visible = `${cell.label.padEnd(labelWidth)}${cell.value}`;
    const colored = `${style.label(cell.label.padEnd(labelWidth))}${style.value(cell.value)}`;
    process.stdout.write(`${body(colored, visible.length)}\n`);
  }

  process.stdout.write(`${border('└', '┘')}\n`);
}

/**
 * Two-column aligned table used by list/help style output.
 */
function table(headers, rows) {
  const widths = headers.map((header, index) =>
    Math.max(String(header).length, ...rows.map(row => String(row[index] ?? '').length))
  );

  const renderRow = (cells, paint) =>
    cells
      .map((cell, index) => paint(String(cell ?? '').padEnd(widths[index])))
      .join('  ')
      .trimEnd();

  blank();
  line(renderRow(headers, style.muted));
  line(style.muted(widths.map(width => '─'.repeat(width)).join('  ')));
  rows.forEach(row => line(renderRow(row, style.value)));
}

/**
 * Returns the header as text so it is only shown where callers place it (help).
 */
function banner(version) {
  return [
    '',
    `${INDENT}${chalk.bold.cyan('iprotate')} ${style.muted(`v${version}`)}`,
    `${INDENT}${style.muted('Rotate your outbound IP across Tor or a pool of proxies.')}`,
    '',
  ].join('\n');
}

module.exports = {
  style,
  truncate,
  blank,
  line,
  heading,
  muted,
  sub,
  ok,
  warn,
  fail,
  info,
  kv,
  panel,
  table,
  banner,
};

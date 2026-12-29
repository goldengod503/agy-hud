export const RESET = '\x1b[0m';

const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const MAGENTA = '\x1b[35m';
const CYAN = '\x1b[36m';
const BRIGHT_BLUE = '\x1b[94m';
const BRIGHT_MAGENTA = '\x1b[95m';
const CLAUDE_ORANGE = '\x1b[38;5;208m';

const ANSI_BY_NAME = {
  dim: DIM,
  red: RED,
  green: GREEN,
  yellow: YELLOW,
  magenta: MAGENTA,
  cyan: CYAN,
  brightBlue: BRIGHT_BLUE,
  brightMagenta: BRIGHT_MAGENTA,
};

function hexToAnsi(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `\x1b[38;2;${r};${g};${b}m`;
}

export function resolveAnsi(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number') return `\x1b[38;5;${value}m`;
  if (typeof value === 'string' && value.startsWith('#') && value.length === 7) {
    return hexToAnsi(value);
  }
  return ANSI_BY_NAME[value] ?? fallback;
}

function colorize(text, color) {
  return `${color}${text}${RESET}`;
}

function withOverride(text, value, fallback) {
  return colorize(text, resolveAnsi(value, fallback));
}

export const green = (text) => colorize(text, GREEN);
export const yellow = (text) => colorize(text, YELLOW);
export const red = (text) => colorize(text, RED);
export const cyan = (text) => colorize(text, CYAN);
export const magenta = (text) => colorize(text, MAGENTA);
export const dim = (text) => colorize(text, DIM);

export const model = (text, colors) => withOverride(text, colors?.model, CYAN);
export const project = (text, colors) => withOverride(text, colors?.project, YELLOW);
export const git = (text, colors) => withOverride(text, colors?.git, MAGENTA);
export const gitBranch = (text, colors) => withOverride(text, colors?.gitBranch, CYAN);
export const label = (text, colors) => withOverride(text, colors?.label, DIM);
export const custom = (text, colors) => withOverride(text, colors?.custom, CLAUDE_ORANGE);
export const warning = (text, colors) => colorize(text, resolveAnsi(colors?.warning, YELLOW));
export const critical = (text, colors) => colorize(text, resolveAnsi(colors?.critical, RED));

export function getContextColor(percent, colors, thresholds) {
  const crit = thresholds?.critical ?? 85;
  const warn = thresholds?.warning ?? 70;
  if (percent >= crit) return resolveAnsi(colors?.critical, RED);
  if (percent >= warn) return resolveAnsi(colors?.warning, YELLOW);
  return resolveAnsi(colors?.context, GREEN);
}

export function getQuotaColor(percent, colors, pace = null, thresholds) {
  const crit = thresholds?.critical ?? 90;
  const warn = thresholds?.warning ?? 75;
  if (percent >= crit || pace === 'critical') return resolveAnsi(colors?.critical, RED);
  if (percent >= warn || pace === 'warning') return resolveAnsi(colors?.usageWarning, BRIGHT_MAGENTA);
  return resolveAnsi(colors?.usage, BRIGHT_BLUE);
}

export function isPaceAlert(pace) {
  return pace === 'warning' || pace === 'critical';
}

export function formatQuotaPercent(percent, colors, mode = 'percent', pace = null, thresholds) {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) {
    return label('--', colors);
  }
  const color = getQuotaColor(percent, colors, pace, thresholds);
  const displayPercent = mode === 'remaining' ? Math.max(0, 100 - percent) : percent;
  const marker = isPaceAlert(pace) ? ` ${colorize('▲', getQuotaColor(0, colors, pace))}` : '';
  return `${color}${Math.round(displayPercent)}%${RESET}${marker}`;
}

export function quotaBar(percent, width = 10, colors, pace = null, thresholds) {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round((safePercent / 100) * safeWidth);
  const empty = safeWidth - filled;
  const color = getQuotaColor(safePercent, colors, pace, thresholds);
  const filledChar = colors?.barFilled ?? '█';
  const emptyChar = colors?.barEmpty ?? '░';
  return `${color}${filledChar.repeat(filled)}${DIM}${emptyChar.repeat(empty)}${RESET}`;
}

export function coloredBar(percent, width = 10, colors, thresholds) {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round((safePercent / 100) * safeWidth);
  const empty = safeWidth - filled;
  const color = getContextColor(safePercent, colors, thresholds);
  const filledChar = colors?.barFilled ?? '█';
  const emptyChar = colors?.barEmpty ?? '░';
  return `${color}${filledChar.repeat(filled)}${DIM}${emptyChar.repeat(empty)}${RESET}`;
}

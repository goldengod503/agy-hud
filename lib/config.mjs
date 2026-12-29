import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const MAX_CONFIG_BYTES = 64 * 1024;
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export const DEFAULT_ELEMENT_ORDER = [
  'project',
  'addedDirs',
  'context',
  'usage',
  'environment',
  'tools',
  'mcp',
  'agents',
  'todos',
];

export const DEFAULT_MERGE_GROUPS = [['context', 'usage']];

export const DEFAULT_CONFIG = {
  lineLayout: 'expanded',
  showSeparators: false,
  pathLevels: 1,
  maxWidth: null,
  forceMaxWidth: false,
  elementOrder: [...DEFAULT_ELEMENT_ORDER],
  gitStatus: {
    enabled: true,
    showDirty: true,
    showAheadBehind: true,
    showFileStats: true,
    showWorktree: false,
    branchOverflow: 'truncate',
    protectedBranches: [],
    pushWarningThreshold: 0,
    pushCriticalThreshold: 0,
  },
  display: {
    showModel: true,
    showProject: true,
    showAddedDirs: true,
    addedDirsLayout: 'inline',
    showContextBar: true,
    contextValue: 'percent',
    showConfigCounts: true,
    showDuration: true,
    showSpeed: true,
    showTokenBreakdown: true,
    showUsage: true,
    usageValue: 'percent',
    usageBarEnabled: true,
    showResetLabel: true,
    usageCompact: false,
    usagePace: false,
    showTools: true,
    showMcp: true,
    toolNameMaxLength: 0,
    toolsMaxVisible: 4,
    showAgents: true,
    showTodos: true,
    showSessionName: false,
    showVersion: false,
    showEffortLevel: false,
    showSessionTokens: false,
    showCompactions: true,
    hyperlinks: false,
    mergeGroups: DEFAULT_MERGE_GROUPS.map((g) => [...g]),
    contextWarningThreshold: 70,
    contextCriticalThreshold: 85,
    usageThreshold: 0,
    usageWarningThreshold: 75,
    usageCriticalThreshold: 90,
    sevenDayThreshold: 80,
    environmentThreshold: 0,
    modelFormat: 'full',
    modelOverride: '',
    customLine: '',
    customLinePosition: 'last',
    timeFormat: 'relative',
    autoCompactWindow: null,
  },
  colors: {
    context: 'green',
    usage: 'brightBlue',
    warning: 'yellow',
    usageWarning: 'brightMagenta',
    critical: 'red',
    model: 'cyan',
    project: 'yellow',
    git: 'magenta',
    gitBranch: 'cyan',
    label: 'dim',
    custom: 208,
    barFilled: '█',
    barEmpty: '░',
  },
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  const result = { ...base };
  if (!isPlainObject(override)) return result;
  for (const [key, val] of Object.entries(override)) {
    if (UNSAFE_KEYS.has(key) || val === undefined) continue;
    result[key] = isPlainObject(val) && isPlainObject(result[key])
      ? deepMerge(result[key], val)
      : val;
  }
  return result;
}

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (raw.length > MAX_CONFIG_BYTES) return null;
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function loadConfig(options = {}) {
  const userConfigPath = options.userConfigPath !== undefined
    ? options.userConfigPath
    : path.join(os.homedir(), '.gemini', 'antigravity-cli', 'agy-hud.json');
  const envConfigPath = options.envConfigPath !== undefined
    ? options.envConfigPath
    : (process.env.AGY_HUD_CONFIG || null);

  const candidates = [
    path.join(REPO_ROOT, 'config.json'),
    userConfigPath,
    envConfigPath,
    options.explicitPath || null,
  ].filter(Boolean);

  let merged = deepMerge(DEFAULT_CONFIG, {});
  for (const file of candidates) {
    const data = readJsonSafe(file);
    if (data) merged = deepMerge(merged, data);
  }
  return merged;
}

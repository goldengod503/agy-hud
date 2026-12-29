import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  coloredBar,
  critical,
  custom,
  cyan,
  dim,
  formatQuotaPercent,
  getContextColor,
  git as gitColor,
  gitBranch,
  green,
  label,
  magenta,
  model as modelColor,
  project as projectColor,
  quotaBar,
  red,
  RESET,
  warning,
  yellow,
} from './colors.mjs';
import {
  displayLabel,
  formatSessionDuration,
  formatTokens,
  sanitizeDisplayText,
  separatorLine,
  textWidth,
  truncateString,
  visibleWidth,
  wrapToWidth,
} from './ansi.mjs';
import { FIVE_HOUR_WINDOW_MS, resolveUsagePaces, SEVEN_DAY_WINDOW_MS } from './quota.mjs';
import { DEFAULT_ELEMENT_ORDER, DEFAULT_MERGE_GROUPS } from './config.mjs';

const ACTIVITY_SET = new Set(['tools', 'mcp', 'agents', 'todos']);
const BAR_LABEL_TEXTS = ['Context', 'Usage', 'Weekly'];
const MAX_AGENTS = 3;
const MAX_RECENT_COMPLETED = 2;
const COMPLETED_RETENTION_MS = 60_000;
const MAX_FILES = 6;
const MAX_ADDED_DIRS = 5;

function safeHyperlink(enabled, filePath, text) {
  if (!enabled || !filePath) return text;
  try {
    const href = pathToFileURL(filePath).href;
    return `\x1b]8;;${href}\x1b\\${text}\x1b]8;;\x1b\\`;
  } catch {
    return text;
  }
}

function barLabel(text, colors, align = false) {
  if (!align) return label(text, colors);
  const maxW = Math.max(...BAR_LABEL_TEXTS.map((t) => textWidth(t)));
  const pad = maxW - textWidth(text);
  return label(pad > 0 ? text + ' '.repeat(pad) : text, colors);
}

function resolveModelDisplayName(stdin, transcript, display) {
  if (display?.modelOverride?.trim()) return display.modelOverride.trim();
  const raw = typeof stdin?.model === 'string'
    ? stdin.model
    : (stdin?.model?.display_name || stdin?.model?.id || transcript?.model || 'Antigravity');
  let name = sanitizeDisplayText(raw) || 'Antigravity';
  if (display?.modelFormat === 'compact') {
    name = name.replace(/\s*\([^)]*context[^)]*\)\s*$/i, '').trim();
  } else if (display?.modelFormat === 'short') {
    name = name.replace(/^Gemini\s+/i, '').replace(/\s*\([^)]*context[^)]*\)\s*$/i, '').trim();
  }
  const effort = typeof stdin?.model === 'object' ? stdin?.model?.effort : null;
  if (display?.showEffortLevel && effort && !name.toLowerCase().includes(String(effort).toLowerCase())) {
    name = `${name} (${effort})`;
  }
  return name;
}

function modelBadge(f) {
  const name = resolveModelDisplayName(f.stdin, f.transcript, f.config.display);
  return modelColor(`[${name}]`, f.config.colors);
}

function pathSegments(p) {
  return String(p || '').split(/[/\\]/).filter(Boolean);
}

function formatProjectPath(cwd, pathLevels) {
  const safe = sanitizeDisplayText(cwd);
  const segments = pathSegments(safe);
  if (pathLevels !== 'full') {
    const n = typeof pathLevels === 'number' && pathLevels > 0 ? pathLevels : 1;
    return segments.slice(-n).join('/') || (/^[/\\]/.test(safe) ? '/' : safe);
  }
  if (/^[\\/]/.test(safe)) return segments.length > 0 ? `/${segments.join('/')}` : '/';
  return segments.join('/') || safe;
}

function addedDirs(f, prefix, joiner) {
  const dirs = f.stdin?.workspace?.added_dirs;
  if (!Array.isArray(dirs) || dirs.length === 0) return null;
  const hyper = f.config.display?.hyperlinks === true;
  const cleaned = dirs
    .filter((d) => typeof d === 'string' && d.length > 0)
    .map((dir) => {
      const segs = pathSegments(dir);
      const name = truncateString(sanitizeDisplayText(segs[segs.length - 1] ?? dir), 24, '…');
      return { dir, name };
    })
    .filter((x) => x.name.length > 0);
  if (cleaned.length === 0) return null;
  const shown = cleaned
    .slice(0, MAX_ADDED_DIRS)
    .map(({ dir, name }) => safeHyperlink(hyper, dir, dim(`${prefix}${name}`)));
  if (cleaned.length > MAX_ADDED_DIRS) shown.push(dim(`+${cleaned.length - MAX_ADDED_DIRS} more`));
  return shown.join(joiner);
}

function aheadCount(f, ahead) {
  const cfg = f.config.gitStatus;
  const colors = f.config.colors;
  const value = `↑${ahead}`;
  if (cfg.pushCriticalThreshold > 0 && ahead >= cfg.pushCriticalThreshold) return critical(value, colors);
  if (cfg.pushWarningThreshold > 0 && ahead >= cfg.pushWarningThreshold) return warning(value, colors);
  return gitBranch(value, colors);
}

function vcsPart(f, layout) {
  const status = f.gitStatus;
  const cfg = f.config.gitStatus;
  if (!status || !cfg?.enabled) return null;

  const colors = f.config.colors;
  const dirty = cfg.showDirty && status.isDirty;
  const branchText = `${sanitizeDisplayText(status.branch)}${dirty ? '*' : ''}`;
  const flagged = (cfg.protectedBranches ?? []).includes(status.branch);
  const branch = flagged ? critical(`🚨${branchText}🚨`, colors) : gitBranch(branchText, colors);
  const inner = [branch];

  if (cfg.showAheadBehind) {
    if (status.ahead > 0) inner.push(aheadCount(f, status.ahead));
    if (status.behind > 0) inner.push(gitBranch(`↓${status.behind}`, colors));
  }
  if (cfg.showFileStats) {
    if (layout === 'expanded' && status.lineDiff) {
      const diff = [
        status.lineDiff.added > 0 ? green(`+${status.lineDiff.added}`) : '',
        status.lineDiff.deleted > 0 ? red(`-${status.lineDiff.deleted}`) : '',
      ].filter(Boolean);
      if (diff.length > 0) inner.push(`[${diff.join(' ')}]`);
    }
    if (layout === 'compact' && status.fileStats) {
      const { modified, added, deleted, untracked } = status.fileStats;
      const counts = [[modified, '!'], [added, '+'], [deleted, '✘'], [untracked, '?']]
        .filter(([count]) => count > 0)
        .map(([count, sym]) => `${sym}${count}`);
      if (counts.length > 0) inner.push(gitBranch(counts.join(' '), colors));
    }
  }

  const worktreeName = cfg.showWorktree ? sanitizeDisplayText(f.stdin?.workspace?.git_worktree ?? '').trim() : '';
  const worktree = worktreeName ? ` ${gitColor(`⎇ ${worktreeName}`, colors)}` : '';
  return `${gitColor('git:(', colors)}${inner.join(' ')}${gitColor(')', colors)}${worktree}`;
}

function projectParts(f, layout) {
  const display = f.config.display;
  const colors = f.config.colors;
  const hyper = display?.hyperlinks === true;
  let proj = null;

  if (display.showProject !== false && f.cwd) {
    const formatted = formatProjectPath(f.cwd, f.config.pathLevels ?? 1);
    const text = projectColor(formatted, colors);
    proj = layout === 'expanded' ? safeHyperlink(hyper, f.cwd, text) : text;
  }
  if (layout === 'expanded' && display.showAddedDirs !== false && (display.addedDirsLayout ?? 'inline') === 'inline') {
    const dirs = addedDirs(f, '+', ' ');
    if (dirs) proj = proj ? `${proj} ${dirs}` : dirs;
  }

  const vcs = vcsPart(f, layout);
  if (proj && vcs) {
    return f.config.gitStatus?.branchOverflow === 'wrap' ? [proj, vcs] : [`${proj} ${vcs}`];
  }
  return [proj ?? vcs].filter(Boolean);
}

function getContextUsage(f) {
  const cw = f.stdin?.context_window;
  const latest = cw?.current_usage || f.transcript?.latestUsage;
  const windowSize = Number(cw?.context_window_size) || 0;
  const autoCompact = f.config.display?.autoCompactWindow;

  const currentTokens = latest
    ? (Number(latest.input_tokens) || 0)
      + (Number(latest.cache_read_input_tokens) || 0)
      + (Number(latest.cache_creation_input_tokens) || 0)
    : 0;

  let percent = 0;
  if (typeof autoCompact === 'number' && autoCompact > 0 && currentTokens > 0) {
    const cap = windowSize > 0 ? Math.min(autoCompact, windowSize) : autoCompact;
    percent = Math.min(100, Math.max(0, Math.round((currentTokens / cap) * 100)));
  } else if (typeof cw?.used_percentage === 'number' && Number.isFinite(cw.used_percentage)) {
    percent = Math.min(100, Math.max(0, Math.round(cw.used_percentage)));
  } else if (typeof cw?.remaining_percentage === 'number' && Number.isFinite(cw.remaining_percentage)) {
    percent = Math.min(100, Math.max(0, Math.round(100 - cw.remaining_percentage)));
  } else if (windowSize > 0 && currentTokens > 0) {
    percent = Math.min(100, Math.max(0, Math.round((currentTokens / windowSize) * 100)));
  }

  return {
    percent,
    tokens: currentTokens,
    windowSize: typeof autoCompact === 'number' && autoCompact > 0
      ? (windowSize > 0 ? Math.min(autoCompact, windowSize) : autoCompact)
      : windowSize,
    latest,
  };
}

function formatContextValue(ctx, mode) {
  if (mode === 'remaining') return `${Math.max(0, 100 - ctx.percent)}%`;
  if (mode === 'tokens' && ctx.windowSize > 0) {
    return `${formatTokens(ctx.tokens)}/${formatTokens(ctx.windowSize)}`;
  }
  if (mode === 'both' && ctx.windowSize > 0) {
    return `${ctx.percent}% (${formatTokens(ctx.tokens)}/${formatTokens(ctx.windowSize)})`;
  }
  return `${ctx.percent}%`;
}

function contextBarAndValue(f) {
  const display = f.config.display;
  const colors = f.config.colors;
  const ctx = getContextUsage(f);
  const thresholds = {
    warning: display.contextWarningThreshold,
    critical: display.contextCriticalThreshold,
  };
  const value = `${getContextColor(ctx.percent, colors, thresholds)}${formatContextValue(ctx, display.contextValue ?? 'percent')}${RESET}`;
  const bar = display.showContextBar !== false ? coloredBar(ctx.percent, f.barWidth, colors, thresholds) : null;
  return { bar, value, ctx };
}

function tokenBreakdown(f, ctx) {
  const display = f.config.display;
  if (display.showTokenBreakdown === false || !ctx.latest) return '';
  if (ctx.percent < (display.contextCriticalThreshold ?? 85)) return '';
  const input = formatTokens(ctx.latest.input_tokens ?? 0);
  const cache = formatTokens((ctx.latest.cache_creation_input_tokens ?? 0) + (ctx.latest.cache_read_input_tokens ?? 0));
  return label(` (in: ${input}, cache: ${cache})`, f.config.colors);
}

function contextLine(f, align = false) {
  const { bar, value, ctx } = contextBarAndValue(f);
  const prefix = barLabel('Context', f.config.colors, align);
  return `${prefix} ${bar ? `${bar} ` : ''}${value}${tokenBreakdown(f, ctx)}`;
}

function formatDurationMinutes(ms) {
  const totalMins = Math.ceil(ms / 60000);
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return hours % 24 > 0 ? `${days}d ${hours % 24}h` : `${days}d`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function formatResetTime(resetAt, mode, now) {
  if (!resetAt) return '';
  const remainingMs = resetAt.getTime() - now;
  if (remainingMs <= 0) return '';
  if (mode === 'relative') return formatDurationMinutes(remainingMs);
  const timeStr = resetAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sameDay = resetAt.toDateString() === new Date(now).toDateString();
  const abs = sameDay
    ? `at ${timeStr}`
    : `at ${resetAt.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${timeStr}`;
  return mode === 'absolute' ? abs : `${formatDurationMinutes(remainingMs)}, ${abs}`;
}

function formatUsageWindow(f, layout, w, align) {
  const display = f.config.display;
  const colors = f.config.colors;
  const timeFormat = display.timeFormat ?? 'relative';
  const thresholds = {
    warning: display.usageWarningThreshold,
    critical: display.usageCriticalThreshold,
  };
  const percent = formatQuotaPercent(w.percent, colors, display.usageValue ?? 'percent', w.pace, thresholds);
  const reset = formatResetTime(w.resetAt, timeFormat === 'absolute' || timeFormat === 'both' ? timeFormat : 'relative', f.now);

  if (display.usageCompact) {
    return reset
      ? `${label(`${w.label}:`, colors)} ${percent} ${label(`(${reset})`, colors)}`
      : `${label(`${w.label}:`, colors)} ${percent}`;
  }

  const wording = display.showResetLabel ?? true;
  const resetText = reset && wording
    ? `${timeFormat === 'absolute' ? 'resets' : 'resets in'} ${reset}`
    : reset;
  const styledLabel = w.alignLabel ? barLabel(w.label, colors, align) : label(w.label, colors);

  if (display.usageBarEnabled ?? true) {
    const barReset = layout === 'compact' && timeFormat === 'relative' && reset
      ? `${reset} / ${w.durationLabel ?? w.label}`
      : resetText;
    const body = `${quotaBar(w.percent ?? 0, f.barWidth, colors, w.pace, thresholds)} ${percent}${barReset ? ` (${barReset})` : ''}`;
    return w.forceLabel ? `${styledLabel} ${body}` : body;
  }
  return `${styledLabel} ${percent}${resetText ? ` (${resetText})` : ''}`;
}

function usageParts(f, layout, align = false) {
  const display = f.config.display;
  const usage = f.usageData;
  if (display.showUsage === false || !usage) return null;

  const colors = f.config.colors;
  const compact = layout === 'compact';
  const usageLabel = barLabel('Usage', colors, align);
  const withLabel = (part) => `${usageLabel} ${part}`;
  const paces = resolveUsagePaces(usage, display, f.now);

  if (usage.fiveHour === 100 || usage.sevenDay === 100) {
    const resetAt = usage.fiveHour === 100 ? usage.fiveHourResetAt : usage.sevenDayResetAt;
    const reset = formatResetTime(resetAt, 'relative', f.now);
    const suffix = reset ? ((display.showResetLabel ?? true) ? ` (resets in ${reset})` : ` (${reset})`) : '';
    const notice = critical(`⚠ Limit reached${suffix}`, colors);
    return [compact || display.usageCompact ? notice : withLabel(notice)];
  }

  const effective = Math.max(usage.fiveHour ?? 0, usage.sevenDay ?? 0);
  if (effective < (display.usageThreshold ?? 0) && !paces.alert) return null;

  const fiveHour = () => formatUsageWindow(f, layout, {
    label: '5h',
    percent: usage.fiveHour,
    resetAt: usage.fiveHourResetAt,
    windowMs: FIVE_HOUR_WINDOW_MS,
    pace: paces.fiveHour,
    forceLabel: !compact && !align && paces.showSevenDay,
    durationLabel: '5h',
  }, align);

  const sevenDay = () => formatUsageWindow(f, layout, {
    label: display.usageCompact ? '7d' : 'Weekly',
    alignLabel: !display.usageCompact,
    percent: usage.sevenDay,
    resetAt: usage.sevenDayResetAt,
    windowMs: SEVEN_DAY_WINDOW_MS,
    pace: paces.sevenDay,
    forceLabel: true,
    durationLabel: '7d',
  }, align);

  if (display.usageCompact) {
    const parts = [
      usage.fiveHour !== null ? fiveHour() : null,
      usage.sevenDay !== null && (usage.fiveHour === null || paces.showSevenDay) ? sevenDay() : null,
    ].filter(Boolean);
    return parts.length > 0 ? parts : null;
  }

  if (usage.fiveHour === null) {
    const weekly = sevenDay();
    return [compact ? weekly : withLabel(weekly)];
  }

  const parts = [withLabel(fiveHour())];
  if (paces.showSevenDay) parts.push(sevenDay());
  return parts;
}

function durationPart(f) {
  if (f.config.display.showDuration !== true) return null;
  let ms = f.stdin?.cost?.total_duration_ms;
  if (!Number.isFinite(ms) && f.transcript?.sessionStart) {
    ms = Math.max(0, f.now - f.transcript.sessionStart.getTime());
  }
  const text = formatSessionDuration(ms);
  return text ? label(`⏱ ${text}`, f.config.colors) : null;
}

function speedPart(f) {
  if (!f.config.display.showSpeed || f.outputSpeed === null || !Number.isFinite(f.outputSpeed)) return null;
  return label(`out: ${f.outputSpeed.toFixed(1)} tok/s`, f.config.colors);
}

function versionPart(f) {
  if (!f.config.display.showVersion || !f.stdin?.version) return null;
  return label(`agy v${sanitizeDisplayText(f.stdin.version)}`, f.config.colors);
}

function sessionNamePart(f) {
  if (!f.config.display.showSessionName) return null;
  const title = sanitizeDisplayText(f.stdin?.conversation_title || f.stdin?.title || f.stdin?.session_name || '');
  return title ? label(truncateString(title, 36), f.config.colors) : null;
}

function customLinePart(f, position) {
  const display = f.config.display;
  if (!display.customLine || (display.customLinePosition ?? 'last') !== position) return null;
  return custom(display.customLine, f.config.colors);
}

function configCountParts(f) {
  const display = f.config.display;
  const env = f.environment;
  if (!env || display.showConfigCounts !== true) return [];
  const total = env.docCount + env.rulesCount + env.mcpCount + env.hooksCount;
  if (total === 0 || total < (display.environmentThreshold ?? 0)) return [];
  const colors = f.config.colors;
  return [
    env.docCount > 0 ? label(`${env.docCount} ${env.docLabel}`, colors) : null,
    env.rulesCount > 0 ? label(`${env.rulesCount} rules`, colors) : null,
    env.mcpCount > 0 ? label(`${env.mcpCount} MCPs`, colors) : null,
    env.hooksCount > 0 ? label(`${env.hooksCount} hooks`, colors) : null,
  ].filter(Boolean);
}

function environmentLine(f) {
  const parts = configCountParts(f);
  return parts.length > 0 ? parts.join(' | ') : null;
}

function shortenToolName(rawName, maxLength) {
  const name = sanitizeDisplayText(rawName);
  if (maxLength === 0) return name;
  const shown = /^mcp__.+__.+$/.test(name) ? (name.split('__').pop() ?? name) : name;
  return truncateString(shown, maxLength, '…');
}

function shortenPath(target, maxLength = 20) {
  const normalized = sanitizeDisplayText(target).replace(/\\/g, '/');
  if (normalized.length <= maxLength) return normalized;
  const filename = normalized.split('/').pop() || normalized;
  return filename.length >= maxLength ? truncateString(filename, maxLength) : `.../${filename}`;
}

function toolsLine(f) {
  const display = f.config.display;
  if (display.showTools === false) return null;
  const colors = f.config.colors;
  const tools = f.transcript?.tools ?? [];
  const maxLength = display.toolNameMaxLength ?? 0;
  const maxVisible = display.toolsMaxVisible ?? 4;

  const parts = tools
    .filter((tool) => tool.status === 'running')
    .slice(-2)
    .map((tool) => {
      const isCmd = tool.name === 'run_command' || tool.name === 'Bash';
      const shown = !tool.target
        ? ''
        : (isCmd ? truncateString(sanitizeDisplayText(tool.target), 20) : shortenPath(tool.target));
      const target = shown ? label(`: ${shown}`, colors) : '';
      return `${yellow('◐')} ${cyan(shortenToolName(tool.name, maxLength))}${target}`;
    });

  const counts = new Map();
  for (const tool of tools) {
    if (tool.status !== 'running') counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const visible = maxVisible === 0 ? sorted : sorted.slice(0, maxVisible);
  for (const [name, count] of visible) {
    parts.push(`${green('✓')} ${shortenToolName(name, maxLength)} ${label(`×${count}`, colors)}`);
  }
  if (sorted.length > visible.length) parts.push(label(`+${sorted.length - visible.length} more`, colors));
  return parts.length > 0 ? parts.join(' | ') : null;
}

function mcpLine(f) {
  if (f.config.display.showMcp !== true) return null;
  const colors = f.config.colors;
  const names = (f.transcript?.mcpServers ?? []).map((n) => displayLabel(n, 64, '…')).filter(Boolean);
  if (names.length === 0) return null;
  const shown = names.slice(0, 4).map((n) => cyan(n));
  if (names.length > shown.length) shown.push(label(`+${names.length - shown.length} more`, colors));
  return `${green('✓')} MCPs ${label(`(${names.length})`, colors)}: ${shown.join(', ')}`;
}

function formatElapsed(agent, now) {
  const start = agent.startTime instanceof Date ? agent.startTime.getTime() : now;
  const end = agent.endTime instanceof Date ? agent.endTime.getTime() : now;
  const ms = Math.max(0, end - start);
  if (ms < 1000) return '<1s';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  if (mins < 60) return `${mins}m ${totalSec % 60}s`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function agentsLine(f) {
  if (f.config.display.showAgents === false) return null;
  const agents = f.transcript?.agents ?? [];
  const seen = new Set();
  const firstSighting = (a) => !seen.has(a.id) && !!seen.add(a.id);
  const running = agents.filter((a) => a.status === 'running').filter(firstSighting).slice(-MAX_AGENTS);
  const slots = Math.min(MAX_RECENT_COMPLETED, MAX_AGENTS - running.length);
  const recent = agents
    .filter((a) => {
      const endedAt = a.endTime?.getTime();
      return a.status === 'completed' && endedAt !== undefined && Number.isFinite(endedAt)
        && endedAt <= f.now && f.now - endedAt <= COMPLETED_RETENTION_MS;
    })
    .filter(firstSighting);
  const shown = [...running, ...(slots > 0 ? recent.slice(-slots) : [])];
  if (shown.length === 0) return null;

  const colors = f.config.colors;
  return shown.map((agent) => {
    const icon = agent.status === 'running' ? yellow('◐') : green('✓');
    const badge = agent.model ? ` ${label(`[${displayLabel(agent.model, 24)}]`, colors)}` : '';
    const desc = displayLabel(agent.description, 40, '...');
    return `${icon} ${magenta(displayLabel(agent.type, 24) || 'agent')}${badge}`
      + `${desc ? label(`: ${desc}`, colors) : ''} ${label(`(${formatElapsed(agent, f.now)})`, colors)}`;
  }).join('\n');
}

function todosLine(f) {
  if (f.config.display.showTodos === false) return null;
  const todos = f.transcript?.todos ?? [];
  if (todos.length === 0) return null;
  const colors = f.config.colors;
  const completed = todos.filter((t) => t.status === 'completed').length;
  const progress = label(`(${completed}/${todos.length})`, colors);
  const current = todos.find((t) => t.status === 'in_progress');
  if (current) return `${yellow('▸')} ${truncateString(sanitizeDisplayText(current.content), 50)} ${progress}`;
  return completed === todos.length ? `${green('✓')} All todos complete ${progress}` : null;
}

function compactionsPart(f) {
  const count = f.transcript?.compactionCount ?? 0;
  return f.config.display.showCompactions === true && count > 0
    ? label(`Compactions: ${count}`, f.config.colors)
    : null;
}

function sessionTokensSummary(f, prefix) {
  if (f.config.display.showSessionTokens !== true) return null;
  const t = f.transcript?.sessionTokens;
  if (!t) return null;
  const total = t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheCreationTokens;
  if (total <= 0) return null;
  const parts = [`in: ${formatTokens(t.inputTokens)}`, `out: ${formatTokens(t.outputTokens)}`];
  const cache = t.cacheReadTokens + t.cacheCreationTokens;
  if (cache > 0) parts.push(`cache: ${formatTokens(cache)}`);
  return label(`${prefix} ${formatTokens(total)} (${parts.join(', ')})`, f.config.colors);
}

function insideCwd(cwd, candidate) {
  const resolved = path.resolve(cwd, candidate);
  const rel = path.relative(path.resolve(cwd), resolved);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) ? resolved : null;
}

function gitFilesLine(f) {
  const stats = f.gitStatus?.fileStats;
  if (!(f.config.gitStatus?.showFileStats ?? false) || !stats) return null;
  if (stats.trackedFiles.length === 0 && stats.untracked === 0) return null;
  if (f.width !== null && f.width < 60) return null;

  const hyper = f.config.display?.hyperlinks === true;
  const files = stats.trackedFiles;
  const colorFor = { added: green, deleted: red, modified: yellow };
  const prefixFor = { added: '+', deleted: '-', modified: '~' };

  const entries = files.slice(0, MAX_FILES).map((file) => {
    const color = colorFor[file.type] || yellow;
    const resolved = f.cwd ? insideCwd(f.cwd, file.fullPath) : null;
    const name = color(sanitizeDisplayText(file.basename));
    let entry = `${color(prefixFor[file.type] || '~')}${safeHyperlink(hyper, resolved, name)}`;
    const diff = file.lineDiff;
    const diffParts = diff
      ? [diff.added > 0 ? green(`+${diff.added}`) : '', diff.deleted > 0 ? red(`-${diff.deleted}`) : ''].filter(Boolean)
      : [];
    if (diffParts.length > 0) entry += dim(`(${diffParts.join(' ')})`);
    return entry;
  });

  if (files.length > MAX_FILES) entries.push(dim(`+${files.length - MAX_FILES} more`));
  if (stats.untracked > 0) entries.push(dim(`?${stats.untracked}`));
  return entries.join('  ');
}

function projectLine(f) {
  const display = f.config.display;
  const parts = [];
  const add = (text) => { if (text) parts.push(text); };
  add(customLinePart(f, 'first'));
  if (display.showModel !== false) add(modelBadge(f));
  for (const part of projectParts(f, 'expanded')) add(part);
  add(sessionNamePart(f));
  add(versionPart(f));
  add(durationPart(f));
  add(speedPart(f));
  add(customLinePart(f, 'last'));
  return parts.length > 0 ? parts.join(' │ ') : null;
}

function addedDirsLine(f) {
  const display = f.config.display;
  if (display.showAddedDirs === false || (display.addedDirsLayout ?? 'inline') !== 'line') return null;
  const dirs = addedDirs(f, '', dim(', '));
  return dirs ? `${label('Added dirs:', f.config.colors)} ${dirs}` : null;
}

function elementLine(f, element, align = false) {
  switch (element) {
    case 'project': return projectLine(f);
    case 'addedDirs': return addedDirsLine(f);
    case 'context': return contextLine(f, align);
    case 'usage': return usageParts(f, 'expanded', align)?.join(' | ') ?? null;
    case 'environment': return environmentLine(f);
    case 'tools': return toolsLine(f);
    case 'mcp': return mcpLine(f);
    case 'agents': return agentsLine(f);
    case 'todos': return todosLine(f);
    case 'sessionTokens': return sessionTokensSummary(f, 'Tokens');
    case 'compactions': return compactionsPart(f);
    default: return null;
  }
}

function expandedLines(f) {
  const order = f.config.elementOrder ?? DEFAULT_ELEMENT_ORDER;
  const groups = new Map();
  for (const group of f.config.display?.mergeGroups ?? DEFAULT_MERGE_GROUPS) {
    const members = new Set(group);
    for (const el of group) if (!groups.has(el)) groups.set(el, members);
  }

  const rows = [];
  const seen = new Set();

  for (let i = 0; i < order.length; i++) {
    const el = order[i];
    if (seen.has(el)) continue;
    const group = groups.get(el);
    const sequence = [];
    for (let next = i; group && next < order.length && group.has(order[next]) && !seen.has(order[next]); next++) {
      sequence.push(order[next]);
    }

    if (sequence.length <= 1) {
      seen.add(el);
      const line = elementLine(f, el, false);
      if (line) rows.push({ line, activity: ACTIVITY_SET.has(el) });
      continue;
    }

    i += sequence.length - 1;
    sequence.forEach((m) => seen.add(m));
    const entries = sequence
      .map((member) => ({ element: member, line: elementLine(f, member, false) }))
      .filter((e) => !!e.line);

    if (entries.length === 0) continue;
    if (entries.length === 1) {
      rows.push({ line: entries[0].line, activity: ACTIVITY_SET.has(entries[0].element) });
      continue;
    }

    const combined = entries.map((e) => e.line).join(' │ ');
    if (f.width === null || visibleWidth(combined) <= f.width) {
      rows.push({ line: combined, activity: entries.some((e) => ACTIVITY_SET.has(e.element)) });
    } else {
      for (const { element: member } of entries) {
        const stacked = elementLine(f, member, true);
        if (stacked) rows.push({ line: stacked, activity: ACTIVITY_SET.has(member) });
      }
    }
  }

  const lines = rows.map((r) => r.line);
  const gitFiles = gitFilesLine(f);
  if (gitFiles) lines.push(gitFiles);

  if (!order.includes('sessionTokens')) {
    const tok = elementLine(f, 'sessionTokens');
    if (tok) lines.push(tok);
  }
  if (!order.includes('compactions')) {
    const comp = elementLine(f, 'compactions');
    if (comp) lines.push(comp);
  }

  const firstActivity = rows.findIndex((r) => r.activity);
  if (f.config.showSeparators && firstActivity > 0) {
    const widest = Math.max(...rows.slice(0, firstActivity).map((r) => visibleWidth(r.line)), 20);
    lines.splice(firstActivity, 0, separatorLine(f.width ? Math.min(widest, f.width) : widest));
  }

  return lines;
}

function compactLines(f) {
  const display = f.config.display;
  const { bar, value, ctx } = contextBarAndValue(f);
  const cluster = [display.showModel !== false ? modelBadge(f) : null, bar, value].filter(Boolean).join(' ');
  const parts = [];
  const add = (t) => { if (t) parts.push(t); };
  add(customLinePart(f, 'first'));
  add(cluster);
  for (const part of projectParts(f, 'compact')) add(part);
  add(sessionNamePart(f));
  add(versionPart(f));
  configCountParts(f).forEach(add);
  (usageParts(f, 'compact') ?? []).forEach(add);
  add(sessionTokensSummary(f, 'tok:'));
  add(compactionsPart(f));
  add(durationPart(f));
  add(speedPart(f));
  add(customLinePart(f, 'last'));
  const header = parts.join(' | ') + tokenBreakdown(f, ctx);

  const activity = ['tools', 'mcp', 'agents', 'todos']
    .map((el) => elementLine(f, el))
    .filter(Boolean);

  const lines = [header];
  if (f.config.showSeparators && activity.length > 0) {
    const widest = Math.max(visibleWidth(header), 20);
    lines.push(separatorLine(f.width ? Math.min(widest, f.width) : widest));
  }
  return [...lines, ...activity];
}

export function renderHud(ctx, columns, now = Date.now()) {
  const maxWidth = ctx.config.maxWidth ?? null;
  const width = ctx.config.forceMaxWidth && maxWidth !== null ? maxWidth : (columns ?? maxWidth);
  const barWidth = width === null || width >= 100 ? 10 : width >= 60 ? 6 : 4;
  const frame = { ...ctx, now, width, barWidth };

  const rawLines = (ctx.config.lineLayout ?? 'expanded') === 'expanded'
    ? expandedLines(frame)
    : compactLines(frame);

  return rawLines
    .flatMap((line) => line.split('\n'))
    .flatMap((line) => wrapToWidth(line, frame.width ?? 0))
    .map((line) => `${RESET}${line}`);
}

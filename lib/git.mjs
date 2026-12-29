import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PATH_FIELD = { '1': 8, '2': 9, u: 10 };

function pathAfterFields(record, fields) {
  let index = 0;
  for (let field = 0; field < fields; field++) {
    index = record.indexOf(' ', index) + 1;
  }
  return record.slice(index);
}

function classify(x, y) {
  if (x === 'A' || (x === 'U' && y === 'A')) return 'added';
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'M' || y === 'M' || x === 'R' || x === 'C' || x === 'U') return 'modified';
  return null;
}

export function parseStatus(output) {
  const parsed = {
    oid: null,
    head: null,
    ahead: 0,
    behind: 0,
    dirty: false,
    fileStats: { modified: 0, added: 0, deleted: 0, untracked: 0, trackedFiles: [] },
  };
  const stats = parsed.fileStats;
  const records = output.split('\0');

  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.startsWith('# branch.oid ')) {
      parsed.oid = record.slice('# branch.oid '.length);
    } else if (record.startsWith('# branch.head ')) {
      const head = record.slice('# branch.head '.length);
      parsed.head = head === '(detached)' ? null : head;
    } else if (record.startsWith('# branch.ab ')) {
      const match = /^\+(\d+) -(\d+)$/.exec(record.slice('# branch.ab '.length));
      if (match) {
        parsed.ahead = Number(match[1]);
        parsed.behind = Number(match[2]);
      }
    } else if (record.startsWith('? ')) {
      parsed.dirty = true;
      stats.untracked++;
    } else if (record[1] === ' ' && record[0] in PATH_FIELD) {
      parsed.dirty = true;
      const fullPath = pathAfterFields(record, PATH_FIELD[record[0]]);
      // Rename/copy records are followed by an extra NUL-terminated original path.
      if (record[0] === '2') i++;
      const type = classify(record[2], record[3]);
      if (!type) continue;
      stats[type]++;
      stats.trackedFiles.push({
        basename: fullPath.split('/').pop() ?? fullPath,
        fullPath,
        type,
      });
    }
  }
  return parsed;
}

export function parseNumstat(output) {
  const diffs = new Map();
  const records = output.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const first = record.indexOf('\t');
    const second = record.indexOf('\t', first + 1);
    if (first === -1 || second === -1) continue;
    let filePath = record.slice(second + 1);
    if (filePath === '') {
      filePath = records[i + 2] ?? '';
      i += 2;
    }
    const added = Number.parseInt(record.slice(0, first), 10);
    const deleted = Number.parseInt(record.slice(first + 1, second), 10);
    if (Number.isNaN(added) || Number.isNaN(deleted)) continue;
    diffs.set(filePath, { added, deleted });
  }
  return diffs;
}

async function runGit(cwd, args, timeoutMs = 800) {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', ...args],
      { cwd, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
    );
    return stdout;
  } catch {
    return null;
  }
}

export async function getGitStatus(cwd, stdinVcs = null, options = {}) {
  const fallbackFromStdin = () => {
    const branch = stdinVcs?.branch || stdinVcs?.head;
    if (!branch) return null;
    return {
      branch: String(branch),
      isDirty: Boolean(stdinVcs.dirty ?? stdinVcs.is_dirty ?? false),
      ahead: Number(stdinVcs.ahead ?? 0) || 0,
      behind: Number(stdinVcs.behind ?? 0) || 0,
    };
  };

  if (!cwd) return fallbackFromStdin();

  const statusOut = await runGit(cwd, ['status', '--porcelain=v2', '-z', '--branch']);
  if (statusOut === null) {
    const branchOnly = await runGit(cwd, ['symbolic-ref', '--short', 'HEAD'], 400);
    if (branchOnly && branchOnly.trim()) {
      return { branch: branchOnly.trim(), isDirty: false, ahead: 0, behind: 0 };
    }
    return fallbackFromStdin();
  }

  const parsed = parseStatus(statusOut);
  let branch = parsed.head;
  if (!branch) {
    const tag = await runGit(cwd, ['describe', '--tags', '--exact-match'], 400);
    if (tag && tag.trim()) {
      branch = tag.trim();
    } else if (parsed.oid && /^[0-9a-f]{7,}$/.test(parsed.oid)) {
      branch = `detached:${parsed.oid.slice(0, 7)}`;
    }
  }
  if (!branch) return fallbackFromStdin();

  const status = {
    branch,
    isDirty: parsed.dirty,
    ahead: parsed.ahead,
    behind: parsed.behind,
  };
  if (!parsed.dirty) return status;

  status.fileStats = parsed.fileStats;
  if (options.lineDiffs) {
    let numstat = await runGit(cwd, ['diff-index', '--numstat', '-z', 'HEAD']);
    if (numstat === null) {
      numstat = await runGit(cwd, ['diff', '--numstat', '-z']);
    }
    if (numstat !== null) {
      const diffs = parseNumstat(numstat);
      status.lineDiff = { added: 0, deleted: 0 };
      for (const diff of diffs.values()) {
        status.lineDiff.added += diff.added;
        status.lineDiff.deleted += diff.deleted;
      }
      for (const file of parsed.fileStats.trackedFiles) {
        const diff = diffs.get(file.fullPath);
        if (diff) file.lineDiff = diff;
      }
    }
  }
  return status;
}

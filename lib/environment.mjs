import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function countMarkdownFiles(dir) {
  try {
    if (!fs.existsSync(dir)) return 0;
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).length;
  } catch {
    return 0;
  }
}

function collectMcpNames(filePath, targetSet) {
  const data = readJsonSafe(filePath);
  if (!data || typeof data !== 'object') return;
  const servers = data.mcpServers || data.servers || data;
  if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
    for (const [key, val] of Object.entries(servers)) {
      if (val && typeof val === 'object' && val.disabled === true) continue;
      targetSet.add(key);
    }
  }
}

function countHooks(filePath) {
  const data = readJsonSafe(filePath);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 0;
  let count = 0;
  for (const val of Object.values(data)) {
    if (val && typeof val === 'object' && val.enabled !== false) count += 1;
  }
  return count;
}

function walkAncestorsToRepoRoot(startDir) {
  const dirs = [];
  if (!startDir) return dirs;
  let current = path.resolve(startDir);
  const visited = new Set();
  while (!visited.has(current)) {
    visited.add(current);
    dirs.push(current);
    if (fs.existsSync(path.join(current, '.git'))) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return dirs;
}

export function countEnvironment(cwd, options = {}) {
  const docPaths = new Set();
  const docCountsByName = { 'AGENTS.md': 0, 'GEMINI.md': 0, 'CLAUDE.md': 0 };
  const mcpNames = new Set();
  let rulesCount = 0;
  let hooksCount = 0;

  const trackDoc = (candidate, docName) => {
    try {
      if (!fs.existsSync(candidate)) return;
      const real = fs.realpathSync(candidate);
      if (docPaths.has(real)) return;
      docPaths.add(real);
      docCountsByName[docName] += 1;
    } catch {
      // ignore broken symlinks
    }
  };

  for (const dir of walkAncestorsToRepoRoot(cwd)) {
    for (const docName of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md']) {
      trackDoc(path.join(dir, docName), docName);
    }
    for (const sub of ['.agents', '.agent']) {
      const base = path.join(dir, sub);
      rulesCount += countMarkdownFiles(path.join(base, 'rules'));
      collectMcpNames(path.join(base, 'mcp_config.json'), mcpNames);
      hooksCount += countHooks(path.join(base, 'hooks.json'));
    }
  }

  const home = options.homeDir ?? os.homedir();
  const globalConfigDir = path.join(home, '.gemini', 'config');
  const cliDir = path.join(home, '.gemini', 'antigravity-cli');

  for (const docName of ['AGENTS.md', 'GEMINI.md']) {
    trackDoc(path.join(globalConfigDir, docName), docName);
  }
  rulesCount += countMarkdownFiles(path.join(globalConfigDir, 'rules'));
  collectMcpNames(path.join(globalConfigDir, 'mcp_config.json'), mcpNames);
  collectMcpNames(path.join(cliDir, 'mcp_config.json'), mcpNames);
  hooksCount += countHooks(path.join(globalConfigDir, 'hooks.json'));

  const totalDocs = docCountsByName['AGENTS.md'] + docCountsByName['GEMINI.md'] + docCountsByName['CLAUDE.md'];
  let docLabel = 'AGENTS.md';
  if (docCountsByName['GEMINI.md'] > 0 && docCountsByName['AGENTS.md'] === 0 && docCountsByName['CLAUDE.md'] === 0) {
    docLabel = 'GEMINI.md';
  } else if (docCountsByName['CLAUDE.md'] > 0 && docCountsByName['AGENTS.md'] === 0 && docCountsByName['GEMINI.md'] === 0) {
    docLabel = 'CLAUDE.md';
  }

  return {
    docCount: totalDocs,
    docLabel,
    rulesCount,
    mcpCount: mcpNames.size,
    hooksCount,
  };
}

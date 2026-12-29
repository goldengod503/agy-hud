import * as fs from 'node:fs';

function unwrapArg(val) {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith('[') && trimmed.endsWith(']'))
    || (trimmed.startsWith('{') && trimmed.endsWith('}'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return val;
    }
  }
  return val;
}

function getArg(args, ...keys) {
  if (!args || typeof args !== 'object') return undefined;
  for (const key of keys) {
    if (key in args && args[key] !== undefined && args[key] !== null) {
      return unwrapArg(args[key]);
    }
  }
  return undefined;
}

function extractToolTarget(name, args) {
  if (!args || typeof args !== 'object') return '';
  if (name === 'run_command' || name === 'Bash') {
    const cmd = getArg(args, 'CommandLine', 'command', 'cmd');
    return typeof cmd === 'string' ? cmd : '';
  }
  const filePath = getArg(args, 'Path', 'path', 'file_path', 'TargetFile', 'AbsolutePath', 'DirectoryPath', 'SearchPath');
  if (typeof filePath === 'string' && filePath) return filePath;
  const query = getArg(args, 'query', 'Query', 'Pattern', 'pattern', 'Url', 'url');
  if (typeof query === 'string' && query) return query;
  return '';
}

function extractMcpServer(toolName) {
  if (!toolName || typeof toolName !== 'string') return null;
  if (toolName.startsWith('mcp__')) {
    return toolName.split('__')[1] || null;
  }
  if (toolName.startsWith('mcp_')) {
    const rest = toolName.slice(4);
    const idx = rest.indexOf('_');
    return idx > 0 ? rest.slice(0, idx) : rest;
  }
  return null;
}

function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseCompletedAtFromContent(content) {
  if (typeof content !== 'string') return null;
  const match = /^Completed At:\s*(.+)$/m.exec(content);
  return match ? parseDate(match[1].trim()) : null;
}

function mapStepStatus(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'done' || s === 'completed') return 'completed';
  if (s === 'in_progress' || s === 'running') return 'in_progress';
  return 'pending';
}

export function parseTranscript(transcriptPath) {
  const result = {
    tools: [],
    agents: [],
    todos: [],
    mcpServers: [],
    compactionCount: 0,
    sessionStart: null,
    lastAssistantResponseAt: null,
    latestUsage: null,
    sessionTokens: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    },
    lastResponseSpeed: null,
    model: null,
  };

  if (!transcriptPath) return result;
  let raw;
  try {
    raw = fs.readFileSync(transcriptPath, 'utf8');
  } catch {
    return result;
  }

  const entries = [];
  const byIndex = new Map();
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      entries.push(obj);
      if (typeof obj.step_index === 'number') byIndex.set(obj.step_index, obj);
    } catch {
      // Ignore partial trailing line while agy is actively flushing the log.
    }
  }

  const mcpSet = new Set();
  const agentMap = new Map();

  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx];
    const createdAt = parseDate(entry.created_at);
    if (!result.sessionStart && createdAt) result.sessionStart = createdAt;

    const type = String(entry.type || '');
    if (/compact|summar|checkpoint/i.test(type)) result.compactionCount += 1;

    if (type !== 'PLANNER_RESPONSE') continue;

    if (entry.model) result.model = entry.model;
    if (createdAt) result.lastAssistantResponseAt = createdAt;

    const inTok = Number(entry.input_tokens) || 0;
    const outTok = Number(entry.output_tokens) || 0;
    const cacheRead = Number(entry.cache_read_tokens ?? entry.cache_read_input_tokens) || 0;
    const cacheCreate = Number(entry.cache_creation_tokens ?? entry.cache_creation_input_tokens) || 0;

    result.sessionTokens.inputTokens += inTok;
    result.sessionTokens.outputTokens += outTok;
    result.sessionTokens.cacheReadTokens += cacheRead;
    result.sessionTokens.cacheCreationTokens += cacheCreate;
    result.latestUsage = {
      input_tokens: inTok,
      output_tokens: outTok,
      cache_read_input_tokens: cacheRead,
      cache_creation_input_tokens: cacheCreate,
    };

    const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
    const baseStep = typeof entry.step_index === 'number' ? entry.step_index : null;

    // agy streams parallel tool calls as they are emitted, so the last tool call's created_at
    // approximates when output_tokens finished streaming.
    if (outTok > 0 && createdAt) {
      const endEntry = baseStep !== null && calls.length > 0
        ? (byIndex.get(baseStep + calls.length) || null)
        : (entries[idx + 1] || null);
      const endCreated = endEntry ? parseDate(endEntry.created_at) : null;
      if (endCreated) {
        const deltaMs = endCreated.getTime() - createdAt.getTime();
        if (deltaMs >= 500 && deltaMs < 10 * 60 * 1000) {
          result.lastResponseSpeed = outTok / (deltaMs / 1000);
        }
      }
    }

    for (let i = 0; i < calls.length; i++) {
      const tc = calls[i];
      if (!tc || !tc.name) continue;
      const name = String(tc.name);
      const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
      const resultStep = baseStep !== null ? byIndex.get(baseStep + 1 + i) : null;
      const stepStatus = resultStep ? String(resultStep.status || '').toUpperCase() : '';
      const isDone = resultStep != null && (stepStatus === 'DONE' || stepStatus === 'ERROR' || stepStatus === 'CANCELED');

      const mcpServer = extractMcpServer(name);
      if (mcpServer) mcpSet.add(mcpServer);

      if (name === 'update_steps') {
        const steps = getArg(args, 'steps');
        if (Array.isArray(steps)) {
          result.todos = steps
            .filter((s) => s && typeof s === 'object' && s.title)
            .map((s) => ({ content: String(s.title), status: mapStepStatus(s.status) }));
        }
        continue;
      }

      if (name === 'invoke_subagent') {
        const role = String(getArg(args, 'Role', 'TypeName') || 'subagent');
        const model = getArg(args, 'Model');
        const prompt = String(getArg(args, 'Prompt') || '');
        const id = `${baseStep ?? idx}:${i}`;
        const endTime = isDone
          ? (parseCompletedAtFromContent(resultStep?.content) || parseDate(resultStep?.created_at) || null)
          : null;
        agentMap.set(id, {
          id,
          type: role,
          model: model && model !== 'inherit' ? String(model) : undefined,
          description: prompt,
          status: isDone ? 'completed' : 'running',
          startTime: createdAt || new Date(),
          endTime,
        });
      }

      result.tools.push({
        name,
        target: extractToolTarget(name, args),
        status: isDone ? 'completed' : 'running',
      });
    }
  }

  result.mcpServers = [...mcpSet];
  result.agents = [...agentMap.values()];
  return result;
}

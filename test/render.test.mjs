import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { stripAnsi } from '../lib/ansi.mjs';
import { loadConfig } from '../lib/config.mjs';
import { extractUsageData } from '../lib/quota.mjs';
import { renderHud } from '../lib/render.mjs';

function makeBaseFrame(now, overrides = {}) {
  const config = loadConfig({ userConfigPath: '/nonexistent/user.json', envConfigPath: null });
  const stdin = {
    model: { id: 'gemini-4-neon-high', display_name: 'Gemini Neon (High)', effort: 'high', quota_bucket: 'gemini-5h' },
    conversation_title: 'Build agy-hud',
    context_window: {
      context_window_size: 1048576,
      used_percentage: 88,
      current_usage: { input_tokens: 12000, cache_read_input_tokens: 180000, cache_creation_input_tokens: 0 },
    },
    quota: {
      'gemini-5h': { remaining_fraction: 0.78, reset_in_seconds: 14400 },
      'gemini-weekly': { remaining_fraction: 0.16, reset_in_seconds: 180000 },
    },
    ...overrides.stdin,
  };
  return {
    stdin,
    cwd: '/workspace/agy-hud',
    config: overrides.config ?? config,
    gitStatus: {
      branch: 'main',
      isDirty: true,
      ahead: 2,
      behind: 1,
      lineDiff: { added: 52, deleted: 3 },
      fileStats: {
        modified: 1,
        added: 1,
        deleted: 0,
        untracked: 2,
        trackedFiles: [
          { basename: 'render.mjs', fullPath: 'lib/render.mjs', type: 'modified', lineDiff: { added: 12, deleted: 3 } },
          { basename: 'quota.mjs', fullPath: 'lib/quota.mjs', type: 'added', lineDiff: { added: 40, deleted: 0 } },
        ],
      },
    },
    transcript: {
      tools: [
        { name: 'read_file', target: '/a/b/foo.mjs', status: 'completed' },
        { name: 'read_file', target: '/a/b/bar.mjs', status: 'completed' },
        { name: 'run_command', target: 'node --test', status: 'running' },
      ],
      agents: [
        {
          id: '1:0',
          type: 'Code Researcher',
          model: 'flash',
          description: 'Inspect render pipeline',
          status: 'running',
          startTime: new Date(now - 12_000),
          endTime: null,
        },
      ],
      todos: [
        { content: 'Inspect config', status: 'completed' },
        { content: 'Build expanded renderer', status: 'in_progress' },
        { content: 'Test payloads', status: 'pending' },
      ],
      mcpServers: ['github'],
      compactionCount: 1,
      sessionStart: new Date(now - 4 * 60 * 1000),
      lastResponseSpeed: 96.4,
      sessionTokens: { inputTokens: 20000, outputTokens: 3000, cacheReadTokens: 180000, cacheCreationTokens: 0 },
    },
    environment: { docCount: 1, docLabel: 'AGENTS.md', rulesCount: 2, mcpCount: 3, hooksCount: 1 },
    usageData: extractUsageData(stdin, now),
    outputSpeed: 96.4,
    ...overrides,
  };
}

describe('renderHud', () => {
  it('wide terminal in expanded mode at critical context -> merges Context and Usage and shows token breakdown', () => {
    const now = Date.UTC(2026, 11, 29, 20, 15, 0);
    const ctx = makeBaseFrame(now);

    const lines = renderHud(ctx, 160, now).map(stripAnsi);
    const joined = lines.join('\n');

    assert.match(joined, /\[Gemini Neon \(High\)\] │ agy-hud git:\(main\* ↑2 ↓1 \[\+52 -3\]\) │ ⏱ 4m │ out: 96\.4 tok\/s/);
    assert.match(joined, /Context █████████░ 88% \(in: 12k, cache: 180k\) │ Usage 5h ██░░░░░░░░ 22% \(resets in 4h\) \| Weekly ████████░░ 84% \(resets in 2d 2h\)/);
    assert.match(joined, /1 AGENTS\.md \| 2 rules \| 3 MCPs \| 1 hooks/);
    assert.match(joined, /◐ run_command: node --test \| ✓ read_file ×2/);
    assert.match(joined, /✓ MCPs \(1\): github/);
    assert.match(joined, /◐ Code Researcher \[flash\]: Inspect render pipeline \(12s\)/);
    assert.match(joined, /▸ Build expanded renderer \(1\/3\)/);
    assert.match(joined, /~render\.mjs\(\+12 -3\)\s+\+quota\.mjs\(\+40\)\s+\?2/);
    assert.match(joined, /Compactions: 1/);
  });

  it('context below critical threshold -> omits token breakdown', () => {
    const now = Date.UTC(2026, 11, 29, 20, 15, 0);
    const ctx = makeBaseFrame(now, {
      stdin: {
        model: { display_name: 'Gemini Neon (High)', quota_bucket: 'gemini-5h' },
        context_window: {
          context_window_size: 1048576,
          used_percentage: 38.14,
          current_usage: { input_tokens: 2835, cache_read_input_tokens: 182323, cache_creation_input_tokens: 0 },
        },
        quota: { 'gemini-5h': { remaining_fraction: 0.87, reset_in_seconds: 16800 } },
      },
    });

    const joined = renderHud(ctx, 160, now).map(stripAnsi).join('\n');

    assert.match(joined, /Context ████░░░░░░ 38% │ Usage █░░░░░░░░░ 13% \(resets in 4h 40m\)/);
    assert.doesNotMatch(joined, /\(in:/);
  });

  it('narrow terminal (72 cols) -> stacks Context and Usage with aligned labels and 6-block bars', () => {
    const now = Date.UTC(2026, 11, 29, 20, 15, 0);
    const ctx = makeBaseFrame(now);

    const lines = renderHud(ctx, 72, now).map(stripAnsi);

    assert.ok(lines.some((l) => /^Context [█░]{6} 88%/.test(l)));
    assert.ok(lines.some((l) => /^Usage   [█░]{6} 22%/.test(l)));
  });

  it('compact layout with separators enabled -> renders single header line, divider, and activity lines', () => {
    const now = Date.UTC(2026, 11, 29, 20, 15, 0);
    const config = loadConfig({ userConfigPath: '/nonexistent/user.json', envConfigPath: null });
    config.lineLayout = 'compact';
    config.showSeparators = true;
    const ctx = makeBaseFrame(now, { config });

    const lines = renderHud(ctx, 300, now).map(stripAnsi);

    assert.match(lines[0], /^\[Gemini Neon \(High\)\] █████████░ 88% \| agy-hud git:\(main\* ↑2 ↓1 !1 \+1 \?2\)/);
    assert.match(lines[1], /^─+$/);
  });
});

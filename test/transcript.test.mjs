import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';

import { parseTranscript } from '../lib/transcript.mjs';

describe('parseTranscript', () => {
  it('agy JSONL with tools, update_steps, subagents, MCPs, compaction, and streaming speed -> extracts all fields', () => {
    const tmpFile = path.join(os.tmpdir(), `agy-hud-tr-${process.pid}.jsonl`);
    const lines = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: '2026-12-29T20:00:00Z' }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-29T20:00:00Z',
        model: 'gemini-4-neon-high',
        input_tokens: 12000,
        cache_read_tokens: 180000,
        output_tokens: 1000,
        tool_calls: [
          { name: 'read_file', args: { Path: '"/workspace/agy-hud/agy-hud.mjs"' } },
          { name: 'mcp__github__list_issues', args: { repo: '"agy-hud"' } },
          {
            name: 'update_steps',
            args: {
              steps: JSON.stringify([
                { title: 'Inspect config', status: 'done' },
                { title: 'Build renderer', status: 'in_progress' },
                { title: 'Run tests', status: 'pending' },
              ]),
            },
          },
          {
            name: 'invoke_subagent',
            args: { Role: '"Code Researcher"', Model: '"flash"', Prompt: '"Scan repo for config files"' },
          },
        ],
      }),
      JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: '2026-12-29T20:00:02Z' }),
      JSON.stringify({ step_index: 3, type: 'GENERIC', status: 'DONE', created_at: '2026-12-29T20:00:05Z' }),
      JSON.stringify({ step_index: 4, type: 'GENERIC', status: 'DONE', created_at: '2026-12-29T20:00:06Z' }),
      JSON.stringify({ step_index: 5, type: 'GENERIC', status: 'RUNNING', created_at: '2026-12-29T20:00:10Z' }),
      JSON.stringify({ step_index: 6, type: 'CONTEXT_COMPACTION', status: 'DONE', created_at: '2026-12-29T20:01:00Z' }),
      JSON.stringify({
        step_index: 7,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-29T20:01:02Z',
        model: 'gemini-4-neon-high',
        input_tokens: 5000,
        cache_read_tokens: 20000,
        output_tokens: 200,
        tool_calls: [{ name: 'run_command', args: { CommandLine: '"node --test"' } }],
      }),
      '{"truncated_partial_line": true',
    ];
    fs.writeFileSync(tmpFile, lines.join('\n') + '\n');

    let result;
    try {
      result = parseTranscript(tmpFile);
    } finally {
      fs.unlinkSync(tmpFile);
    }

    assert.equal(result.sessionStart.toISOString(), '2026-12-29T20:00:00.000Z');
    assert.equal(result.compactionCount, 1);
    assert.deepEqual(result.mcpServers, ['github']);
    assert.equal(result.todos.length, 3);
    assert.equal(result.todos[0].status, 'completed');
    assert.equal(result.todos[1].status, 'in_progress');
    assert.equal(result.agents.length, 1);
    assert.equal(result.agents[0].type, 'Code Researcher');
    assert.equal(result.agents[0].status, 'running');
    assert.equal(result.tools.filter((t) => t.status === 'running').length, 2);
    assert.equal(result.tools.find((t) => t.name === 'run_command').target, 'node --test');
    // Step 1 produced 1000 tokens over 10s (20:00:00 -> 20:00:10 at step 5, last tool call).
    assert.equal(Math.round(result.lastResponseSpeed), 100);
  });

  it('missing transcript path -> returns safe empty structure', () => {
    const result = parseTranscript('/nonexistent/transcript.jsonl');

    assert.equal(result.sessionStart, null);
    assert.deepEqual(result.tools, []);
    assert.deepEqual(result.todos, []);
    assert.equal(result.compactionCount, 0);
  });
});

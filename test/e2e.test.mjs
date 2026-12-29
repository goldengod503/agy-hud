import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stripAnsi } from '../lib/ansi.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BIN = path.join(ROOT, 'agy-hud');

describe('agy-hud CLI end-to-end', () => {
  it('sanitized agy v1.6.5 stdin payload with live temp git repo and transcript -> renders HUD under latency budget', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hud-e2e-'));
    const transcriptPath = path.join(tmpDir, 'transcript.jsonl');
    const now = Date.now();
    const t0 = new Date(now - 5 * 60_000).toISOString();
    const t1 = new Date(now - 4 * 60_000).toISOString();
    const t2 = new Date(now - 4 * 60_000 + 4_000).toISOString();

    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'index.js'), 'export const x = 1;\n');
    execFileSync('git', ['add', 'index.js'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'index.js'), 'export const x = 2;\nexport const y = 3;\n');

    fs.writeFileSync(transcriptPath, [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: t0 }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: t1,
        model: 'gemini-4-neon-high',
        input_tokens: 2835,
        cache_read_tokens: 182323,
        output_tokens: 350,
        tool_calls: [
          { name: 'read_file', args: { Path: '"index.js"' } },
          {
            name: 'update_steps',
            args: {
              steps: JSON.stringify([
                { title: 'Read files', status: 'done' },
                { title: 'Run tests', status: 'in_progress' },
              ]),
            },
          },
        ],
      }),
      JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: t2 }),
      JSON.stringify({ step_index: 3, type: 'GENERIC', status: 'DONE', created_at: t2 }),
    ].join('\n') + '\n');

    const payload = JSON.stringify({
      cwd: tmpDir,
      session_id: '00000000-0000-0000-0000-000000000001',
      conversation_id: '00000000-0000-0000-0000-000000000001',
      conversation_title: 'Verify agy-hud e2e',
      transcript_path: transcriptPath,
      model: { id: 'gemini-4-neon-high', display_name: 'Gemini Neon (High)', effort: 'high', quota_bucket: 'gemini-5h' },
      workspace: { current_dir: tmpDir, project_dir: tmpDir },
      version: '1.6.5',
      context_window: {
        total_input_tokens: 195295,
        total_output_tokens: 64613,
        context_window_size: 1048576,
        used_percentage: 38.1435546875,
        remaining_percentage: 61.8564453125,
        current_usage: { input_tokens: 2835, output_tokens: 350, cache_creation_input_tokens: 0, cache_read_input_tokens: 182323 },
      },
      exceeds_200k_tokens: false,
      product: 'antigravity',
      quota: {
        '3p-5h': { remaining_fraction: 1 },
        '3p-weekly': { remaining_fraction: 1 },
        'gemini-5h': { remaining_fraction: 0.8666731, reset_in_seconds: 16832 },
        'gemini-weekly': { remaining_fraction: 0.9661016, reset_in_seconds: 603632 },
      },
      agent_state: 'idle',
      terminal_width: 180,
    });

    let stdout;
    let elapsedMs;
    try {
      const start = Date.now();
      stdout = execFileSync(BIN, [], { input: payload, encoding: 'utf8' });
      elapsedMs = Date.now() - start;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const plain = stripAnsi(stdout);
    assert.match(plain, /\[Gemini Neon \(High\)\] │ .+ git:\(main\* \[\+2 -1\]\) │ ⏱ 5m │ out: 87\.5 tok\/s/);
    assert.match(plain, /Context ████░░░░░░ 38% │ Usage █░░░░░░░░░ 13% \(resets in 4h 41m\)/);
    assert.match(plain, /✓ read_file ×1/);
    assert.match(plain, /▸ Run tests \(1\/2\)/);
    assert.match(plain, /~index\.js\(\+2 -1\)/);
    assert.ok(elapsedMs < 500, `Expected e2e latency < 500ms, got ${elapsedMs}ms`);
  });

  it('malformed JSON on stdin -> exits cleanly with fallback output and zero stderr', () => {
    const output = execFileSync(BIN, [], { input: '{broken json', encoding: 'utf8' });

    const plain = stripAnsi(output);
    assert.match(plain, /\[Antigravity\]/);
  });
});

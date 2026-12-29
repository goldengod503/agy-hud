import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';

import { countEnvironment } from '../lib/environment.mjs';

describe('countEnvironment', () => {
  it('workspace with AGENTS.md, rules, MCP servers, hooks, and duplicate symlink -> counts each once', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hud-env-'));
    const fakeHome = path.join(tmpRoot, 'home');
    const repo = path.join(tmpRoot, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.agents', 'rules'), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'rules'), { recursive: true });

    const sharedDoc = path.join(tmpRoot, 'SHARED.md');
    fs.writeFileSync(sharedDoc, '# Shared\n');
    fs.symlinkSync(sharedDoc, path.join(repo, 'AGENTS.md'));
    fs.symlinkSync(sharedDoc, path.join(fakeHome, '.gemini', 'config', 'AGENTS.md'));
    fs.writeFileSync(path.join(repo, '.agents', 'rules', 'style.md'), '# Style\n');
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'rules', 'global.md'), '# Global\n');
    fs.writeFileSync(path.join(repo, '.agents', 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        graphiti: { url: 'http://localhost:8000' },
        disabledOne: { disabled: true },
      },
    }));
    fs.writeFileSync(path.join(repo, '.agents', 'hooks.json'), JSON.stringify({
      lint: { PostToolUse: [] },
      offHook: { enabled: false, PreToolUse: [] },
    }));

    let env;
    try {
      env = countEnvironment(repo, { homeDir: fakeHome });
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }

    assert.equal(env.docCount, 1);
    assert.equal(env.docLabel, 'AGENTS.md');
    assert.equal(env.rulesCount, 2);
    assert.equal(env.mcpCount, 1);
    assert.equal(env.hooksCount, 1);
  });
});

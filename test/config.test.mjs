import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';

import { DEFAULT_CONFIG, loadConfig } from '../lib/config.mjs';

describe('loadConfig', () => {
  it('default config file -> returns claude-hud parity defaults with null autoCompactWindow', () => {
    const config = loadConfig({ userConfigPath: '/nonexistent/user.json', envConfigPath: null });

    assert.equal(config.lineLayout, 'expanded');
    assert.equal(config.showSeparators, false);
    assert.equal(config.display.autoCompactWindow, null);
    assert.equal(config.display.showTools, true);
    assert.equal(config.display.showCompactions, true);
    assert.equal(config.gitStatus.showFileStats, true);
    assert.equal(config.gitStatus.showAheadBehind, true);
  });

  it('nested override file -> deep merges override while preserving sibling defaults', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hud-cfg-'));
    const overridePath = path.join(tmpDir, 'override.json');
    fs.writeFileSync(overridePath, JSON.stringify({
      lineLayout: 'compact',
      display: { autoCompactWindow: 200000 },
      colors: { model: '#00ffaa' },
    }));

    let config;
    try {
      config = loadConfig({ userConfigPath: overridePath, envConfigPath: null });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    assert.equal(config.lineLayout, 'compact');
    assert.equal(config.display.autoCompactWindow, 200000);
    assert.equal(config.display.showTools, DEFAULT_CONFIG.display.showTools);
    assert.equal(config.colors.model, '#00ffaa');
    assert.equal(config.colors.project, DEFAULT_CONFIG.colors.project);
  });

  it('malformed JSON or prototype-pollution keys -> ignores invalid file and strips unsafe keys', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hud-cfg-'));
    const badPath = path.join(tmpDir, 'bad.json');
    const unsafePath = path.join(tmpDir, 'unsafe.json');
    fs.writeFileSync(badPath, '{not valid json');
    fs.writeFileSync(unsafePath, '{"__proto__": {"polluted": true}, "display": {"showSpeed": false}}');

    let badConfig;
    let safeConfig;
    try {
      badConfig = loadConfig({ userConfigPath: badPath, envConfigPath: null });
      safeConfig = loadConfig({ userConfigPath: unsafePath, envConfigPath: null });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    assert.equal(badConfig.lineLayout, 'expanded');
    assert.equal(safeConfig.display.showSpeed, false);
    assert.equal(({}).polluted, undefined);
  });
});

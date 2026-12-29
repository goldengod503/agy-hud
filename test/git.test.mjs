import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';

import { getGitStatus, parseNumstat, parseStatus } from '../lib/git.mjs';

describe('git porcelain v2 and numstat parsers', () => {
  it('dirty porcelain v2 output with ahead/behind -> parses branch, counts, and tracked files', () => {
    const output = [
      '# branch.oid 1234567890abcdef',
      '# branch.head main',
      '# branch.ab +3 -1',
      '1 .M N... 100644 100644 100644 aaa bbb lib/render.mjs',
      '1 A. N... 000000 100644 100644 000 ccc lib/new.mjs',
      '1 .D N... 100644 000000 000000 ddd 000 lib/old.mjs',
      '2 R. N... 100644 100644 100644 eee fff R100 lib/renamed.mjs',
      'lib/orig.mjs',
      '? untracked.txt',
    ].join('\0');

    const parsed = parseStatus(output);

    assert.equal(parsed.head, 'main');
    assert.equal(parsed.ahead, 3);
    assert.equal(parsed.behind, 1);
    assert.equal(parsed.dirty, true);
    assert.equal(parsed.fileStats.modified, 2);
    assert.equal(parsed.fileStats.added, 1);
    assert.equal(parsed.fileStats.deleted, 1);
    assert.equal(parsed.fileStats.untracked, 1);
    assert.equal(parsed.fileStats.trackedFiles.length, 4);
    assert.equal(parsed.fileStats.trackedFiles[3].basename, 'renamed.mjs');
  });

  it('numstat output with text, rename, and binary records -> maps numeric diffs and skips binaries', () => {
    const output = [
      '12\t3\tlib/render.mjs',
      '5\t0\t',
      'lib/old.mjs',
      'lib/new.mjs',
      '-\t-\tassets/logo.png',
    ].join('\0');

    const diffs = parseNumstat(output);

    assert.deepEqual(diffs.get('lib/render.mjs'), { added: 12, deleted: 3 });
    assert.deepEqual(diffs.get('lib/new.mjs'), { added: 5, deleted: 0 });
    assert.equal(diffs.has('assets/logo.png'), false);
  });

  it('live temporary git repo with uncommitted edit and untracked file -> collects branch, lineDiff, and fileStats', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hud-git-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
      fs.writeFileSync(path.join(tmpDir, 'app.js'), 'line1\nline2\n');
      execFileSync('git', ['add', 'app.js'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' });
      fs.writeFileSync(path.join(tmpDir, 'app.js'), 'line1\nchanged\nadded\n');
      fs.writeFileSync(path.join(tmpDir, 'scratch.txt'), 'hi\n');

      const status = await getGitStatus(tmpDir, null, { lineDiffs: true });

      assert.equal(status.branch, 'main');
      assert.equal(status.isDirty, true);
      assert.deepEqual(status.lineDiff, { added: 2, deleted: 1 });
      assert.equal(status.fileStats.untracked, 1);
      assert.deepEqual(status.fileStats.trackedFiles[0].lineDiff, { added: 2, deleted: 1 });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

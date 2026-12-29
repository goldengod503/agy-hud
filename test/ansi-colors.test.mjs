import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatSessionDuration,
  formatTokens,
  stripAnsi,
  truncateToWidth,
  visibleWidth,
  wrapToWidth,
} from '../lib/ansi.mjs';
import {
  coloredBar,
  cyan,
  getContextColor,
  getQuotaColor,
  quotaBar,
  RESET,
} from '../lib/colors.mjs';

describe('ansi utilities', () => {
  it('colored text with ANSI escapes -> visibleWidth ignores escape sequences', () => {
    const styled = `${cyan('[Gemini Neon]')} │ Context`;

    const width = visibleWidth(styled);

    assert.equal(stripAnsi(styled), '[Gemini Neon] │ Context');
    assert.equal(width, '[Gemini Neon] │ Context'.length);
  });

  it('wide line with separators -> wrapToWidth splits at separators without overflowing width', () => {
    const line = `${cyan('[Gemini Neon (High)]')} │ agy-hud git:(main*) │ ⏱ 4m`;

    const wrapped = wrapToWidth(line, 30);

    assert.equal(wrapped.length, 2);
    assert.equal(stripAnsi(wrapped[0]), '[Gemini Neon (High)]');
    assert.equal(stripAnsi(wrapped[1]), 'agy-hud git:(main*) │ ⏱ 4m');
    for (const part of wrapped) {
      assert.ok(visibleWidth(part) <= 30);
    }
  });

  it('overflowing single token -> truncateToWidth clips cleanly and appends reset', () => {
    const styled = cyan('abcdefghijklmnopqrstuvwxyz');

    const clipped = truncateToWidth(styled, 10);

    assert.equal(visibleWidth(clipped), 10);
    assert.equal(stripAnsi(clipped), 'abcdefg...');
    assert.ok(clipped.endsWith(RESET));
  });

  it('token counts and durations -> formats human-readable units', () => {
    const tokSmall = formatTokens(450);
    const tokK = formatTokens(182323);
    const tokM = formatTokens(1500000);
    const durShort = formatSessionDuration(25_000);
    const durMins = formatSessionDuration(4 * 60_000);
    const durHours = formatSessionDuration(125 * 60_000);

    assert.equal(tokSmall, '450');
    assert.equal(tokK, '182k');
    assert.equal(tokM, '1.5M');
    assert.equal(durShort, '<1m');
    assert.equal(durMins, '4m');
    assert.equal(durHours, '2h 5m');
  });
});

describe('color and progress bar helpers', () => {
  it('context percentages across bands -> switches green (<70), yellow (>=70), red (>=85)', () => {
    const normal = getContextColor(40);
    const warn = getContextColor(70);
    const crit = getContextColor(85);

    assert.equal(normal, '\x1b[32m');
    assert.equal(warn, '\x1b[33m');
    assert.equal(crit, '\x1b[31m');
  });

  it('quota percentages across bands -> switches brightBlue (<75), brightMagenta (>=75), red (>=90)', () => {
    const normal = getQuotaColor(20);
    const warn = getQuotaColor(75);
    const crit = getQuotaColor(90);

    assert.equal(normal, '\x1b[94m');
    assert.equal(warn, '\x1b[95m');
    assert.equal(crit, '\x1b[31m');
  });

  it('coloredBar and quotaBar -> renders exact filled and empty block width', () => {
    const ctxBar = coloredBar(40, 10);
    const qBar = quotaBar(80, 5);

    assert.equal(stripAnsi(ctxBar), '████░░░░░░');
    assert.equal(stripAnsi(qBar), '████░');
  });
});

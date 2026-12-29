#!/usr/bin/env node
import * as fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { getGitStatus } from './lib/git.mjs';
import { parseTranscript } from './lib/transcript.mjs';
import { countEnvironment } from './lib/environment.mjs';
import { extractUsageData } from './lib/quota.mjs';
import { renderHud } from './lib/render.mjs';

async function readStdin() {
  if (process.stdin.isTTY) return {};
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  if (process.env.AGY_HUD_DEBUG === '1') {
    try {
      fs.writeFileSync('/tmp/agy-hud-last-stdin.json', raw);
    } catch {
      // ignore debug write errors
    }
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function resolveColumns(stdin) {
  const fromStdin = Number(stdin?.terminal_width);
  if (Number.isFinite(fromStdin) && fromStdin > 0) return Math.floor(fromStdin);
  const fromEnv = Number(process.env.COLUMNS);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
  if (process.stdout.isTTY && process.stdout.columns > 0) return process.stdout.columns;
  return null;
}

async function main() {
  const now = Date.now();
  const stdin = await readStdin();
  const config = loadConfig();

  const cwd = stdin.cwd || stdin.workspace?.current_dir || stdin.workspace?.project_dir || process.cwd();
  const transcriptPath = stdin.transcript_path || '';

  const [gitStatus, transcript, environment] = await Promise.all([
    config.gitStatus?.enabled !== false
      ? getGitStatus(cwd, stdin.vcs, { lineDiffs: config.gitStatus?.showFileStats === true && config.lineLayout === 'expanded' })
      : Promise.resolve(null),
    Promise.resolve(parseTranscript(transcriptPath)),
    config.display?.showConfigCounts !== false
      ? Promise.resolve(countEnvironment(cwd))
      : Promise.resolve(null),
  ]);

  const usageData = extractUsageData(stdin, now);
  const outputSpeed = config.display?.showSpeed ? (transcript?.lastResponseSpeed ?? null) : null;
  const columns = resolveColumns(stdin);

  const lines = renderHud({
    stdin,
    cwd,
    config,
    gitStatus,
    transcript,
    environment,
    usageData,
    outputSpeed,
  }, columns, now);

  if (lines.length > 0) {
    process.stdout.write(lines.join('\n') + '\n');
  }
}

main().catch(() => {
  process.exit(0);
});

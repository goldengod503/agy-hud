export const FIVE_HOUR_WINDOW_MS = 5 * 60 * 60 * 1000;
export const SEVEN_DAY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const MIN_USED_PERCENT = 10;
const WARNING_PROJECTED_PERCENT = 90;
const CRITICAL_PROJECTED_PERCENT = 100;

function extractUsedPercent(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  if (typeof bucket.used_percentage === 'number' && Number.isFinite(bucket.used_percentage)) {
    return Math.min(100, Math.max(0, Math.round(bucket.used_percentage)));
  }
  if (typeof bucket.used_fraction === 'number' && Number.isFinite(bucket.used_fraction)) {
    return Math.min(100, Math.max(0, Math.round(bucket.used_fraction * 100)));
  }
  if (typeof bucket.remaining_fraction === 'number' && Number.isFinite(bucket.remaining_fraction)) {
    return Math.min(100, Math.max(0, Math.round((1 - bucket.remaining_fraction) * 100)));
  }
  if (typeof bucket.remaining_percentage === 'number' && Number.isFinite(bucket.remaining_percentage)) {
    return Math.min(100, Math.max(0, Math.round(100 - bucket.remaining_percentage)));
  }
  return null;
}

function extractResetAt(bucket, now) {
  if (!bucket || typeof bucket !== 'object') return null;
  // Prefer exact ISO reset_time from agy v1.6.5 before falling back to relative seconds.
  const raw = bucket.reset_time ?? bucket.reset_at ?? bucket.resets_at;
  if (typeof raw === 'string' && raw) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw > 1e12 ? raw : raw * 1000);
  }
  if (typeof bucket.reset_in_seconds === 'number' && Number.isFinite(bucket.reset_in_seconds) && bucket.reset_in_seconds > 0) {
    return new Date(now + bucket.reset_in_seconds * 1000);
  }
  return null;
}

function isThirdPartyModel(modelName) {
  if (!modelName) return false;
  return /\b(claude|opus|sonnet|haiku|gpt|o1|o3|o4|codex)\b/i.test(modelName);
}

export function extractUsageData(stdin, now) {
  const quota = stdin?.quota;
  if (!quota || typeof quota !== 'object') return null;

  const modelObj = typeof stdin?.model === 'object' ? stdin.model : null;
  const activeBucketKey = typeof modelObj?.quota_bucket === 'string' ? modelObj.quota_bucket.trim() : '';
  const modelName = typeof stdin?.model === 'string'
    ? stdin.model
    : (modelObj?.display_name || modelObj?.id || '');
  const prefer3p = activeBucketKey
    ? activeBucketKey.startsWith('3p')
    : isThirdPartyModel(modelName);

  const keys = Object.keys(quota);
  const pickBucket = (preferredKeys, regex) => {
    for (const k of preferredKeys) {
      if (k && quota[k] && typeof quota[k] === 'object') return quota[k];
    }
    const found = keys.find((k) => regex.test(k) && quota[k] && typeof quota[k] === 'object');
    return found ? quota[found] : null;
  };

  const derivedWeeklyKey = activeBucketKey
    ? activeBucketKey.replace(/-5h$/i, '-weekly')
    : '';

  const fiveHourBucket = pickBucket(
    [
      activeBucketKey,
      ...(prefer3p ? ['3p-5h', 'gemini-5h', '5h'] : ['gemini-5h', '5h', '3p-5h']),
    ],
    /5h|five[_-]?hour/i,
  );
  const weeklyBucket = pickBucket(
    [
      derivedWeeklyKey !== activeBucketKey ? derivedWeeklyKey : '',
      ...(prefer3p ? ['3p-weekly', '3p-7d', 'gemini-weekly', 'weekly'] : ['gemini-weekly', 'gemini-7d', 'weekly', '3p-weekly']),
    ],
    /week|7d|seven[_-]?day/i,
  );

  const fiveHour = extractUsedPercent(fiveHourBucket);
  const sevenDay = extractUsedPercent(weeklyBucket);
  if (fiveHour === null && sevenDay === null) return null;

  return {
    fiveHour,
    sevenDay,
    fiveHourResetAt: extractResetAt(fiveHourBucket, now),
    sevenDayResetAt: extractResetAt(weeklyBucket, now),
  };
}

export function getUsagePace(percent, resetAt, windowMs, now) {
  if (percent === null || !resetAt) return null;
  const remainingMs = resetAt.getTime() - now;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0 || remainingMs >= windowMs) return null;
  if (percent < MIN_USED_PERCENT) return 'normal';
  const elapsedFraction = (windowMs - remainingMs) / windowMs;
  const projected = percent / elapsedFraction;
  if (projected > CRITICAL_PROJECTED_PERCENT) return 'critical';
  if (projected >= WARNING_PROJECTED_PERCENT) return 'warning';
  return 'normal';
}

export function resolveUsagePaces(usage, display, now) {
  const enabled = display?.usagePace === true;
  const paceOf = (percent, resetAt, windowMs) => (enabled ? getUsagePace(percent, resetAt, windowMs, now) : null);
  const fiveHour = paceOf(usage.fiveHour, usage.fiveHourResetAt, FIVE_HOUR_WINDOW_MS);
  const sevenDay = paceOf(usage.sevenDay, usage.sevenDayResetAt, SEVEN_DAY_WINDOW_MS);
  const sevenDayThreshold = display?.sevenDayThreshold ?? 80;
  const isAlert = (p) => p === 'warning' || p === 'critical';
  return {
    fiveHour,
    sevenDay,
    alert: isAlert(fiveHour) || isAlert(sevenDay),
    showSevenDay: usage.sevenDay !== null && (usage.sevenDay >= sevenDayThreshold || isAlert(sevenDay)),
  };
}

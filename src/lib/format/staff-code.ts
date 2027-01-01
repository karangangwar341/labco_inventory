/**
 * Generates the next sequential staff / employee code following an existing
 * project's pattern (e.g. EMP-101 -> EMP-102, RML-009 -> RML-010, STF05 -> STF06).
 * Falls back to "EMP-101" when no numeric pattern exists yet.
 */
export function suggestNextStaffNumber(existingCodes: readonly string[]): string {
  const cleaned = existingCodes
    .map((c) => (typeof c === 'string' ? c.trim() : ''))
    .filter(Boolean);

  if (cleaned.length === 0) {
    return 'EMP-101';
  }

  const usedLower = new Set(cleaned.map((c) => c.toLowerCase()));

  type PatternBucket = {
    prefix: string;
    count: number;
    maxNum: number;
    padWidth: number;
    lastIndex: number;
  };

  const buckets = new Map<string, PatternBucket>();
  const trailingNumberRe = /^(.*?)(\d+)$/;

  cleaned.forEach((code, idx) => {
    const match = trailingNumberRe.exec(code);
    if (!match) return;

    const prefix = match[1];
    const digits = match[2];
    const num = Number.parseInt(digits, 10);
    if (!Number.isFinite(num)) return;

    const key = prefix.toUpperCase();
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        prefix,
        count: 1,
        maxNum: num,
        padWidth: digits.length,
        lastIndex: idx,
      });
    } else {
      existing.count += 1;
      existing.lastIndex = idx;
      if (num > existing.maxNum) {
        existing.maxNum = num;
        existing.padWidth = Math.max(existing.padWidth, digits.length);
      } else {
        existing.padWidth = Math.max(existing.padWidth, digits.length);
      }
    }
  });

  if (buckets.size === 0) {
    let fallbackNum = 101;
    let candidate = `EMP-${fallbackNum}`;
    while (usedLower.has(candidate.toLowerCase())) {
      fallbackNum += 1;
      candidate = `EMP-${fallbackNum}`;
    }
    return candidate;
  }

  // Pick most frequent pattern; break ties by most recently seen code
  const best = Array.from(buckets.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.lastIndex - a.lastIndex;
  })[0];

  let nextNum = best.maxNum + 1;
  const format = (n: number) => `${best.prefix}${String(n).padStart(best.padWidth, '0')}`;
  let candidate = format(nextNum);
  while (usedLower.has(candidate.toLowerCase())) {
    nextNum += 1;
    candidate = format(nextNum);
  }
  return candidate;
}

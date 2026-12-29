interface PolledQuery {
  state: { dataUpdateCount: number; errorUpdateCount: number };
}

const GOLDEN_RATIO_CONJUGATE = 0.618033988749895;

const sessionPhase = Math.random();

export function jitteredInterval(baseMs: number, ratio = 0.2): (query: PolledQuery) => number {
  if (!Number.isFinite(baseMs) || baseMs <= 0) {
    throw new RangeError(
      `jitteredInterval: baseMs must be a positive finite number, got ${baseMs}`
    );
  }
  if (!Number.isFinite(ratio) || ratio < 0 || ratio >= 1) {
    throw new RangeError(`jitteredInterval: ratio must be within [0, 1), got ${ratio}`);
  }

  const spread = baseMs * ratio;
  return (query) => {
    const tick = query.state.dataUpdateCount + query.state.errorUpdateCount;
    const phase = (sessionPhase + tick * GOLDEN_RATIO_CONJUGATE) % 1;
    return Math.round(baseMs + (phase * 2 - 1) * spread);
  };
}

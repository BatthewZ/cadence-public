const BASE_62_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const BASE = BASE_62_DIGITS.length;

const SMALLEST_CHAR = BASE_62_DIGITS[0];

const MID_CHAR_INDEX = Math.floor(BASE / 2);

function charToIndex(c: string): number {
  const idx = BASE_62_DIGITS.indexOf(c);
  if (idx === -1) {
    throw new Error(`Invalid fractional index character: "${c}"`);
  }
  return idx;
}

function indexToChar(i: number): string {
  return BASE_62_DIGITS[i];
}

function getDigit(s: string, i: number): number {
  return i < s.length ? charToIndex(s[i]) : 0;
}

function buildPrefix(a: string, _b: string, end: number): string {
  let result = "";
  for (let i = 0; i < end; i++) {
    result += indexToChar(getDigit(a, i));
  }
  return result;
}

function midpoint(a: string, b: string): string {
  const maxLen = Math.max(a.length, b.length);

  for (let i = 0; i < maxLen; i++) {
    const da = getDigit(a, i);
    const db = getDigit(b, i);

    if (da === db) {
      continue;
    }

    if (da > db) {
      throw new Error(`midpoint: unexpected da > db at position ${i} (a="${a}", b="${b}")`);
    }

    const prefix = buildPrefix(a, b, i);

    if (db - da > 1) {
      const mid = Math.floor((da + db) / 2);
      return prefix + indexToChar(mid);
    }

    const aSuffix = i + 1 < a.length ? a.substring(i + 1) : "";
    const suffixResult = midpointSuffixAbove(aSuffix);
    return prefix + indexToChar(da) + suffixResult;
  }

  throw new Error(`midpoint: no space between "${a}" and "${b}"`);
}

function midpointSuffixAbove(suffix: string): string {
  if (suffix.length === 0) {
    return indexToChar(MID_CHAR_INDEX);
  }

  for (let i = suffix.length - 1; i >= 0; i--) {
    const d = charToIndex(suffix[i]);
    if (d < BASE - 1) {
      const mid = Math.ceil((d + 1 + (BASE - 1)) / 2);
      return suffix.slice(0, i) + indexToChar(Math.min(mid, BASE - 1));
    }
  }

  return suffix + indexToChar(MID_CHAR_INDEX);
}

function generateKeyAfter(s: string): string {
  for (let i = s.length - 1; i >= 0; i--) {
    const d = charToIndex(s[i]);
    if (d < BASE - 1) {
      const mid = Math.ceil((d + 1 + (BASE - 1)) / 2);
      return s.slice(0, i) + indexToChar(Math.min(mid, BASE - 1));
    }
  }

  return s + indexToChar(MID_CHAR_INDEX);
}

function generateKeyBefore(s: string): string {
  for (let i = s.length - 1; i >= 0; i--) {
    const d = charToIndex(s[i]);
    if (d > 1) {
      const mid = Math.max(Math.floor(d / 2), 1);
      return s.slice(0, i) + indexToChar(mid);
    }
    if (d === 1) {
      return s.slice(0, i) + SMALLEST_CHAR + indexToChar(MID_CHAR_INDEX);
    }
  }

  throw new Error(`Cannot generate a key before "${s}": all digits are at minimum`);
}

function validateKey(key: string, label: string): void {
  if (key.length === 0) {
    throw new Error(`${label} must not be empty`);
  }
  for (const c of key) {
    if (BASE_62_DIGITS.indexOf(c) === -1) {
      throw new Error(`${label} contains invalid character: "${c}"`);
    }
  }
}

export function generateKeyBetween(a: string | null, b: string | null): string {
  if (a !== null) validateKey(a, "a");
  if (b !== null) validateKey(b, "b");

  if (a !== null && b !== null) {
    if (a >= b) {
      throw new Error(`generateKeyBetween: a must be less than b (got a="${a}", b="${b}")`);
    }
    return midpoint(a, b);
  }

  if (a === null && b === null) {
    return "a0";
  }

  if (a === null) {
    return generateKeyBefore(b!);
  }

  return generateKeyAfter(a);
}

export function generateNKeysBetween(a: string | null, b: string | null, n: number): string[] {
  if (n < 0) {
    throw new Error("n must be non-negative");
  }

  if (n === 0) {
    return [];
  }

  if (n === 1) {
    return [generateKeyBetween(a, b)];
  }

  const mid = Math.floor(n / 2);
  const midKey = generateKeyBetween(a, b);

  const left = generateNKeysBetween(a, midKey, mid);
  const right = generateNKeysBetween(midKey, b, n - mid - 1);

  return [...left, midKey, ...right];
}

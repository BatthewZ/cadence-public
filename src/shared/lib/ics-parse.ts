export interface ParsedEvent {
  uid?: string;
  summary: string;
  description?: string;
  startDate?: string;
  endDate?: string;
}

export interface ParseICSResult {
  events: ParsedEvent[];
  warnings: string[];
}

const UNTITLED_SUMMARY = "(untitled event)";

const MS_PER_DAY = 86_400_000;

interface ContentLine {
  name: string;
  params: Map<string, string>;
  value: string;
}

interface RawEvent {
  ordinal: number;
  uid?: string;
  summary?: string;
  description?: string;
  dtstart?: ContentLine;
  dtend?: ContentLine;
  duration?: string;
}

interface ICSDateValue {
  date: string;
  dateOnly: boolean;
  ts: number;
}

function unfoldLines(text: string): string[] {
  const raw = text.split(/\r\n|\n|\r/);
  const out: string[] = [];
  for (const line of raw) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, ch: string) => (ch === "n" || ch === "N" ? "\n" : ch));
}

function parseContentLine(line: string): ContentLine | null {
  let inQuotes = false;
  let sep = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes) {
      sep = i;
      break;
    }
  }
  if (sep <= 0) return null;

  const head = line.slice(0, sep);
  const value = line.slice(sep + 1);

  const segments: string[] = [];
  let current = "";
  inQuotes = false;
  for (const ch of head) {
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ";" && !inQuotes) {
      segments.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  segments.push(current);

  const name = segments[0].trim().toUpperCase();
  if (name === "") return null;

  const params = new Map<string, string>();
  for (const segment of segments.slice(1)) {
    const eq = segment.indexOf("=");
    if (eq === -1) continue;
    const key = segment.slice(0, eq).trim().toUpperCase();
    let val = segment.slice(eq + 1).trim();
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
      val = val.slice(1, -1);
    }
    if (key !== "") params.set(key, val);
  }

  return { name, params, value };
}

function utcTimestamp(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  date.setUTCHours(h, mi, s, 0);
  return date.getTime();
}

function utcDateString(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return utcDateString(utcTimestamp(y, m, d + days));
}

const DATE_ONLY_RE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/;

function parseICSDateValue(rawValue: string): ICSDateValue | null {
  const value = rawValue.trim();

  let y: number;
  let mo: number;
  let d: number;
  let h = 0;
  let mi = 0;
  let s = 0;
  let dateOnly: boolean;

  const dateMatch = DATE_ONLY_RE.exec(value);
  if (dateMatch) {
    [y, mo, d] = [Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3])];
    dateOnly = true;
  } else {
    const dtMatch = DATE_TIME_RE.exec(value);
    if (!dtMatch) return null;
    [y, mo, d, h, mi, s] = [
      Number(dtMatch[1]),
      Number(dtMatch[2]),
      Number(dtMatch[3]),
      Number(dtMatch[4]),
      Number(dtMatch[5]),
      Number(dtMatch[6]),
    ];
    if (h > 23 || mi > 59 || s > 60) return null;
    if (s === 60) s = 59;
    dateOnly = false;
  }

  const ts = utcTimestamp(y, mo, d, h, mi, s);
  const check = new Date(ts);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    return null;
  }

  return { date: utcDateString(ts), dateOnly, ts };
}

const DURATION_RE = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

function parseDurationMs(rawValue: string): number | null {
  const match = DURATION_RE.exec(rawValue.trim());
  if (!match) return null;
  const [, w, d, h, mi, s] = match;
  if (
    w === undefined &&
    d === undefined &&
    h === undefined &&
    mi === undefined &&
    s === undefined
  ) {
    return null;
  }
  return (
    (Number(w ?? 0) * 7 + Number(d ?? 0)) * MS_PER_DAY +
    Number(h ?? 0) * 3_600_000 +
    Number(mi ?? 0) * 60_000 +
    Number(s ?? 0) * 1_000
  );
}

function recordProperty(event: RawEvent, line: ContentLine): void {
  switch (line.name) {
    case "UID":
      if (event.uid === undefined) event.uid = line.value;
      break;
    case "SUMMARY":
      if (event.summary === undefined) event.summary = line.value;
      break;
    case "DESCRIPTION":
      if (event.description === undefined) event.description = line.value;
      break;
    case "DTSTART":
      if (event.dtstart === undefined) event.dtstart = line;
      break;
    case "DTEND":
      if (event.dtend === undefined) event.dtend = line;
      break;
    case "DURATION":
      if (event.duration === undefined) event.duration = line.value;
      break;
    default:
      break;
  }
}

function finalizeEvent(raw: RawEvent, events: ParsedEvent[], warnings: string[]): void {
  const summaryText = raw.summary !== undefined ? unescapeText(raw.summary).trim() : "";
  const summary = summaryText === "" ? UNTITLED_SUMMARY : summaryText;
  const label =
    summaryText === "" ? `VEVENT #${raw.ordinal}` : `VEVENT #${raw.ordinal} ("${summaryText}")`;

  const descriptionText = raw.description !== undefined ? unescapeText(raw.description).trim() : "";
  const description = descriptionText === "" ? undefined : descriptionText;

  const uidText = raw.uid !== undefined ? unescapeText(raw.uid).trim() : "";
  const uid = uidText === "" ? undefined : uidText;

  if (raw.dtstart === undefined) {
    if (raw.dtend !== undefined || raw.duration !== undefined) {
      warnings.push(`${label}: has DTEND/DURATION but no DTSTART; imported without dates`);
    }
    events.push({ uid, summary, description });
    return;
  }

  const start = parseICSDateValue(raw.dtstart.value);
  if (start === null) {
    warnings.push(`${label} skipped: invalid DTSTART value "${raw.dtstart.value.trim()}"`);
    return;
  }

  let endDate: string;
  if (raw.dtend !== undefined) {
    const end = parseICSDateValue(raw.dtend.value);
    if (end === null) {
      warnings.push(`${label} skipped: invalid DTEND value "${raw.dtend.value.trim()}"`);
      return;
    }
    endDate = end.dateOnly ? addDays(end.date, -1) : end.date;
  } else if (raw.duration !== undefined) {
    const durationMs = parseDurationMs(raw.duration);
    if (durationMs === null) {
      warnings.push(`${label} skipped: invalid DURATION value "${raw.duration.trim()}"`);
      return;
    }
    if (start.dateOnly) {
      endDate = durationMs <= 0 ? start.date : utcDateString(start.ts + durationMs - 1);
    } else {
      endDate = utcDateString(start.ts + durationMs);
    }
  } else {
    endDate = start.date;
  }

  if (endDate < start.date) endDate = start.date;

  events.push({ uid, summary, description, startDate: start.date, endDate });
}

export function parseICS(text: string): ParseICSResult {
  const events: ParsedEvent[] = [];
  const warnings: string[] = [];

  if (text.trim() === "") {
    return { events, warnings: ["File is empty."] };
  }

  let current: RawEvent | null = null;
  let nestedDepth = 0;
  let ordinal = 0;
  let sawVevent = false;

  for (const line of unfoldLines(text)) {
    if (line === "") continue;
    const parsed = parseContentLine(line);
    if (parsed === null) continue;

    if (parsed.name === "BEGIN") {
      const component = parsed.value.trim().toUpperCase();
      if (component === "VEVENT") {
        if (current !== null) {
          warnings.push(
            `VEVENT #${current.ordinal} skipped: missing END:VEVENT before next BEGIN:VEVENT`
          );
        }
        ordinal += 1;
        sawVevent = true;
        current = { ordinal };
        nestedDepth = 0;
      } else if (current !== null) {
        nestedDepth += 1;
      }
      continue;
    }

    if (parsed.name === "END") {
      const component = parsed.value.trim().toUpperCase();
      if (component === "VEVENT") {
        if (current !== null) {
          finalizeEvent(current, events, warnings);
          current = null;
          nestedDepth = 0;
        }
      } else if (current !== null && nestedDepth > 0) {
        nestedDepth -= 1;
      }
      continue;
    }

    if (current !== null && nestedDepth === 0) {
      recordProperty(current, parsed);
    }
  }

  if (current !== null) {
    warnings.push(`VEVENT #${current.ordinal} skipped: missing END:VEVENT (file ended)`);
  }

  if (!sawVevent) {
    warnings.push("No events (VEVENT components) found in file.");
  }

  return { events, warnings };
}

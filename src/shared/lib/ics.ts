const textEncoder = new TextEncoder();

const MAX_LINE_OCTETS = 75;

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface ICSEvent {
  uid: string;
  summary: string;
  description?: string;
  url?: string;
  startDate: string;
  endDateExclusive: string;
  dtstamp: Date;
  status?: "COMPLETED";
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function toBasicDate(isoDate: string, field: string): string {
  if (!DATE_ONLY_PATTERN.test(isoDate)) {
    throw new Error(`Invalid ${field}: expected "YYYY-MM-DD", got "${isoDate}"`);
  }
  return isoDate.slice(0, 4) + isoDate.slice(5, 7) + isoDate.slice(8, 10);
}

function formatDtStampUtc(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    String(date.getUTCFullYear()).padStart(4, "0") +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    "T" +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z"
  );
}

function foldLine(line: string): string[] {
  if (textEncoder.encode(line).length <= MAX_LINE_OCTETS) {
    return [line];
  }

  const physicalLines: string[] = [];
  let current = "";
  let currentOctets = 0;
  let isContinuation = false;

  for (const codePoint of line) {
    const codePointOctets = textEncoder.encode(codePoint).length;
    const contentBudget = isContinuation ? MAX_LINE_OCTETS - 1 : MAX_LINE_OCTETS;
    if (currentOctets + codePointOctets > contentBudget) {
      physicalLines.push(isContinuation ? ` ${current}` : current);
      current = codePoint;
      currentOctets = codePointOctets;
      isContinuation = true;
    } else {
      current += codePoint;
      currentOctets += codePointOctets;
    }
  }
  physicalLines.push(isContinuation ? ` ${current}` : current);

  return physicalLines;
}

export function generateICS(opts: { calendarName: string; events: ICSEvent[] }): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Cadence//Cadence//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(opts.calendarName)}`,
  ];

  for (const event of opts.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeText(event.uid)}`,
      `DTSTAMP:${formatDtStampUtc(event.dtstamp)}`,
      `DTSTART;VALUE=DATE:${toBasicDate(event.startDate, "startDate")}`,
      `DTEND;VALUE=DATE:${toBasicDate(event.endDateExclusive, "endDateExclusive")}`,
      `SUMMARY:${escapeText(event.summary)}`
    );
    if (event.description) {
      lines.push(`DESCRIPTION:${escapeText(event.description)}`);
    }
    if (event.url) {
      lines.push(`URL:${event.url}`);
    }
    if (event.status === "COMPLETED") {
      lines.push("STATUS:COMPLETED");
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  return `${lines.flatMap(foldLine).join("\r\n")}\r\n`;
}

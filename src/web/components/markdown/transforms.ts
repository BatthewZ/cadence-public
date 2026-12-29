export interface MdSelection {
  value: string;
  start: number;
  end: number;
}

type InlineMarker = "**" | "_" | "`";

export function wrapInline(sel: MdSelection, marker: InlineMarker): MdSelection {
  const { value, start, end } = sel;
  const len = marker.length;

  if (start === end) {
    const next = value.slice(0, start) + marker + marker + value.slice(start);
    const caret = start + len;
    return { value: next, start: caret, end: caret };
  }

  const selected = value.slice(start, end);

  const outerBefore = value.slice(Math.max(0, start - len), start);
  const outerAfter = value.slice(end, end + len);
  if (outerBefore === marker && outerAfter === marker) {
    const next = value.slice(0, start - len) + selected + value.slice(end + len);
    const newStart = start - len;
    return { value: next, start: newStart, end: newStart + selected.length };
  }

  if (selected.length >= len * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(len, selected.length - len);
    const next = value.slice(0, start) + inner + value.slice(end);
    return { value: next, start, end: start + inner.length };
  }

  const next = value.slice(0, start) + marker + selected + marker + value.slice(end);
  const newStart = start + len;
  return { value: next, start: newStart, end: newStart + selected.length };
}

function lineSpan(
  value: string,
  start: number,
  end: number
): { lineStart: number; lineEnd: number } {
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  let lineEnd = value.indexOf("\n", end);
  if (lineEnd === -1) lineEnd = value.length;
  if (end > start && value[end - 1] === "\n") {
    lineEnd = end - 1;
  }
  return { lineStart, lineEnd };
}

function transformLines(sel: MdSelection, transform: (lines: string[]) => string[]): MdSelection {
  const { value, start, end } = sel;
  const { lineStart, lineEnd } = lineSpan(value, start, end);
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const nextBlock = transform(lines).join("\n");
  const next = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);
  return { value: next, start: lineStart, end: lineStart + nextBlock.length };
}

const HEADING_RE = /^(#{1,6})\s+/;

export function toggleHeading(sel: MdSelection, level: 0 | 1 | 2 | 3 | 4 | 5 | 6): MdSelection {
  const { value, start, end } = sel;
  const { lineStart } = lineSpan(value, start, end);
  const firstLineEnd = value.indexOf("\n", lineStart);
  const firstLine = value.slice(lineStart, firstLineEnd === -1 ? value.length : firstLineEnd);
  const firstMatch = firstLine.match(HEADING_RE);
  const firstLevel = firstMatch ? firstMatch[1].length : 0;
  const target = level !== 0 && firstLevel === level ? 0 : level;

  return transformLines(sel, (lines) =>
    lines.map((line) => {
      const stripped = line.replace(HEADING_RE, "");
      return target === 0 ? stripped : "#".repeat(target) + " " + stripped;
    })
  );
}

const BLOCKQUOTE_RE = /^>\s?/;

export function toggleBlockquote(sel: MdSelection): MdSelection {
  return transformLines(sel, (lines) => {
    const allQuoted = lines.every((line) => BLOCKQUOTE_RE.test(line));
    if (allQuoted) {
      return lines.map((line) => line.replace(BLOCKQUOTE_RE, ""));
    }
    return lines.map((line) => "> " + line.replace(BLOCKQUOTE_RE, ""));
  });
}

const UNORDERED_RE = /^[-*+]\s+/;
const ORDERED_RE = /^\d+\.\s+/;

export function toggleList(sel: MdSelection, ordered: boolean): MdSelection {
  return transformLines(sel, (lines) => {
    const matcher = ordered ? ORDERED_RE : UNORDERED_RE;
    const allMarked = lines.every((line) => matcher.test(line));
    if (allMarked) {
      return lines.map((line) => line.replace(matcher, ""));
    }
    return lines.map((line, i) => {
      const stripped = line.replace(UNORDERED_RE, "").replace(ORDERED_RE, "");
      return ordered ? `${i + 1}. ${stripped}` : `- ${stripped}`;
    });
  });
}

export function insertLink(sel: MdSelection, url?: string): MdSelection {
  const { value, start, end } = sel;
  const href = url ?? "https://";
  const usingDefault = url === undefined;
  const selected = value.slice(start, end);

  const inserted = `[${selected}](${href})`;
  const next = value.slice(0, start) + inserted + value.slice(end);

  if (start === end) {
    const caret = start + 1;
    return { value: next, start: caret, end: caret };
  }

  const urlStart = start + 1 + selected.length + 2;
  if (usingDefault) {
    const caret = urlStart + href.length;
    return { value: next, start: caret, end: caret };
  }
  const caret = urlStart + href.length + 1;
  return { value: next, start: caret, end: caret };
}

export function insertCodeBlock(sel: MdSelection): MdSelection {
  const { value, start, end } = sel;
  const body = value.slice(start, end);

  const atLineStart = start === 0 || value[start - 1] === "\n";
  const atLineEnd = end === value.length || value[end] === "\n";

  const leadingNl = atLineStart ? "" : "\n";
  const trailingNl = atLineEnd ? "" : "\n";

  const opening = leadingNl + "```\n";
  const closing = "\n```" + trailingNl;
  const inserted = opening + body + closing;
  const next = value.slice(0, start) + inserted + value.slice(end);

  const bodyStart = start + opening.length;
  return { value: next, start: bodyStart, end: bodyStart + body.length };
}

export function insertHr(sel: MdSelection): MdSelection {
  const { value, start, end } = sel;
  const atLineStart = start === 0 || value[start - 1] === "\n";

  const leadingNl = atLineStart ? "" : "\n";

  const inserted = leadingNl + "---\n";
  const next = value.slice(0, start) + inserted + value.slice(end);

  const caret = start + inserted.length;
  return { value: next, start: caret, end: caret };
}

const LIST_ITEM_RE = /^(\s*)(?:([-*+])|(\d+)\.)(\s+)(.*)$/;

export function handleListEnter(sel: MdSelection): MdSelection | null {
  const { value, start } = sel;
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  let lineEnd = value.indexOf("\n", lineStart);
  if (lineEnd === -1) lineEnd = value.length;
  const line = value.slice(lineStart, lineEnd);

  const match = line.match(LIST_ITEM_RE);
  if (!match) return null;

  const [, indent, bullet, orderedNum, gap, content] = match;

  if (content.length === 0) {
    const next = value.slice(0, lineStart) + value.slice(lineEnd);
    return { value: next, start: lineStart, end: lineStart };
  }

  let marker: string;
  if (bullet) {
    marker = `${indent}${bullet}${gap}`;
  } else {
    const nextNum = Number(orderedNum) + 1;
    marker = `${indent}${nextNum}.${gap}`;
  }

  const insertion = "\n" + marker;
  const next = value.slice(0, start) + insertion + value.slice(start);
  const caret = start + insertion.length;
  return { value: next, start: caret, end: caret };
}

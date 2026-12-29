export type MdInline =
  | { type: "text"; value: string }
  | { type: "strong"; children: MdInline[] }
  | { type: "em"; children: MdInline[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; children: MdInline[] }
  | { type: "mention"; name: string };

export type MdNode =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: MdInline[] }
  | { type: "paragraph"; children: MdInline[] }
  | { type: "blockquote"; children: MdInline[] }
  | { type: "code_block"; text: string }
  | { type: "hr" }
  | { type: "list"; ordered: boolean; items: MdInline[][] };

const MENTION_REGEX = /@"([^"]+)"|@(\w+)/;

const HEADING_RE = /^(#{1,6}) (.*)$/;
const FENCE_RE = /^```/;
const HR_RE = /^\s*-{3,}\s*$/;
const BLOCKQUOTE_RE = /^>\s?(.*)$/;
const UL_RE = /^[-*] (.*)$/;
const OL_RE = /^\d+\. (.*)$/;

function collectListItems(
  lines: string[],
  start: number,
  re: RegExp
): { items: MdInline[][]; next: number } {
  const items: MdInline[][] = [];
  let i = start;
  while (i < lines.length) {
    if (re.test(lines[i])) {
      const m = re.exec(lines[i]);
      items.push(parseInline(m ? m[1] : ""));
      i++;
      continue;
    }
    if (lines[i].trim() === "") {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === "") j++;
      if (j < lines.length && re.test(lines[j])) {
        i = j;
        continue;
      }
    }
    break;
  }
  return { items, next: i };
}

export function parseMarkdown(src: string): MdNode[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const nodes: MdNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (FENCE_RE.test(line)) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !FENCE_RE.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      nodes.push({ type: "code_block", text: codeLines.join("\n") });
      continue;
    }

    if (line.trim() === "") {
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      nodes.push({ type: "hr" });
      i++;
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      nodes.push({ type: "heading", level, children: parseInline(heading[2]) });
      i++;
      continue;
    }

    if (BLOCKQUOTE_RE.test(line)) {
      const quoteParts: string[] = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i])) {
        const m = BLOCKQUOTE_RE.exec(lines[i]);
        quoteParts.push(m ? m[1] : "");
        i++;
      }
      nodes.push({
        type: "blockquote",
        children: parseInline(quoteParts.join(" ")),
      });
      continue;
    }

    if (UL_RE.test(line)) {
      const { items, next } = collectListItems(lines, i, UL_RE);
      i = next;
      nodes.push({ type: "list", ordered: false, items });
      continue;
    }

    if (OL_RE.test(line)) {
      const { items, next } = collectListItems(lines, i, OL_RE);
      i = next;
      nodes.push({ type: "list", ordered: true, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const l = lines[i];
      if (
        l.trim() === "" ||
        FENCE_RE.test(l) ||
        HR_RE.test(l) ||
        HEADING_RE.test(l) ||
        BLOCKQUOTE_RE.test(l) ||
        UL_RE.test(l) ||
        OL_RE.test(l)
      ) {
        break;
      }
      paraLines.push(l);
      i++;
    }
    nodes.push({ type: "paragraph", children: parseInline(paraLines.join(" ")) });
  }

  return nodes;
}

const MAX_EMPHASIS_DEPTH = 2;
export function parseInline(src: string, depth = 0): MdInline[] {
  const out: MdInline[] = [];
  let buffer = "";
  let i = 0;

  const flush = () => {
    if (buffer) {
      out.push({ type: "text", value: buffer });
      buffer = "";
    }
  };

  while (i < src.length) {
    const ch = src[i];

    if (ch === "`") {
      const close = src.indexOf("`", i + 1);
      if (close !== -1) {
        flush();
        out.push({ type: "code", value: src.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
      buffer += ch;
      i++;
      continue;
    }

    if (ch === "@") {
      const m = MENTION_REGEX.exec(src.slice(i));
      if (m && m.index === 0) {
        flush();
        out.push({ type: "mention", name: m[1] ?? m[2] });
        i += m[0].length;
        continue;
      }
      buffer += ch;
      i++;
      continue;
    }

    if (ch === "[") {
      const link = parseLink(src, i);
      if (link) {
        flush();
        out.push(link.node);
        i = link.next;
        continue;
      }
      buffer += ch;
      i++;
      continue;
    }

    if (depth < MAX_EMPHASIS_DEPTH && src.startsWith("***", i)) {
      const close = src.indexOf("***", i + 3);
      if (close !== -1 && close > i + 3) {
        flush();
        const inner = src.slice(i + 3, close);
        out.push({
          type: "strong",
          children: [{ type: "em", children: parseInline(inner, depth + 1) }],
        });
        i = close + 3;
        continue;
      }
      buffer += ch;
      i++;
      continue;
    }

    if (depth < MAX_EMPHASIS_DEPTH && src.startsWith("**", i)) {
      const close = findClose(src, i + 2, "**");
      if (close !== -1) {
        flush();
        out.push({
          type: "strong",
          children: parseInline(src.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        continue;
      }
      buffer += ch;
      i++;
      continue;
    }

    if ((ch === "_" || ch === "*") && depth < MAX_EMPHASIS_DEPTH) {
      const close = findClose(src, i + 1, ch);
      if (close !== -1 && close > i + 1) {
        flush();
        out.push({
          type: "em",
          children: parseInline(src.slice(i + 1, close), depth + 1),
        });
        i = close + 1;
        continue;
      }
      buffer += ch;
      i++;
      continue;
    }

    buffer += ch;
    i++;
  }

  flush();
  return out;
}

function findClose(src: string, from: number, marker: "**" | "_" | "*"): number {
  if (marker === "**") {
    const idx = src.indexOf("**", from);
    return idx;
  }
  if (marker === "_") {
    const idx = src.indexOf("_", from);
    return idx;
  }
  let i = from;
  while (i < src.length) {
    if (src[i] === "*") {
      if (src[i + 1] === "*") {
        i += 2;
        continue;
      }
      return i;
    }
    i++;
  }
  return -1;
}

function parseLink(src: string, start: number): { node: MdInline; next: number } | null {
  const labelEnd = src.indexOf("]", start + 1);
  if (labelEnd === -1) return null;
  if (src[labelEnd + 1] !== "(") return null;
  let hrefEnd = -1;
  let openParens = 0;
  for (let j = labelEnd + 2; j < src.length; j++) {
    const c = src[j];
    if (c === "(") openParens++;
    else if (c === ")") {
      if (openParens === 0) {
        hrefEnd = j;
        break;
      }
      openParens--;
    }
  }
  if (hrefEnd === -1) return null;

  const label = src.slice(start + 1, labelEnd);
  const href = src.slice(labelEnd + 2, hrefEnd);
  return {
    node: { type: "link", href, children: parseInline(label) },
    next: hrefEnd + 1,
  };
}

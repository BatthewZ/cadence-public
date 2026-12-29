type MagicSignature = {
  bytes: number[];
  offset?: number;
  mime: string;
};

const SIGNATURES: MagicSignature[] = [
  { bytes: [0xff, 0xd8, 0xff], mime: "image/jpeg" },
  { bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], mime: "image/png" },
  { bytes: [0x47, 0x49, 0x46, 0x38], mime: "image/gif" },
  { bytes: [0x52, 0x49, 0x46, 0x46], mime: "_riff" },
  { bytes: [0x25, 0x50, 0x44, 0x46], mime: "application/pdf" },
  { bytes: [0x50, 0x4b, 0x03, 0x04], mime: "_zip" },
  { bytes: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], mime: "_ole2" },
];

function matchesBytes(data: Uint8Array, sig: MagicSignature): boolean {
  const offset = sig.offset ?? 0;
  if (data.length < offset + sig.bytes.length) return false;
  return sig.bytes.every((b, i) => data[offset + i] === b);
}

function classifyZip(data: Uint8Array): string {
  const searchLen = Math.min(data.length, 8000);
  const text = new TextDecoder("ascii", { fatal: false }).decode(data.subarray(0, searchLen));

  if (text.includes("word/"))
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (text.includes("xl/"))
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (text.includes("ppt/"))
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";

  return "application/zip";
}

function classifyOle2(data: Uint8Array): string {
  const searchLen = Math.min(data.length, 8000);
  const text = new TextDecoder("ascii", { fatal: false }).decode(data.subarray(0, searchLen));

  if (text.includes("Word.Document") || text.includes("W\0o\0r\0d")) return "application/msword";
  if (text.includes("Microsoft Excel") || text.includes("Workbook"))
    return "application/vnd.ms-excel";
  if (text.includes("PowerPoint") || text.includes("P\0o\0w\0e\0r"))
    return "application/vnd.ms-powerpoint";

  return "application/msword";
}

function classifyRiff(data: Uint8Array): string | null {
  if (
    data.length >= 12 &&
    data[8] === 0x57 &&
    data[9] === 0x45 &&
    data[10] === 0x42 &&
    data[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function isPlausibleText(data: Uint8Array): boolean {
  const checkLen = Math.min(data.length, 1024);
  for (let i = 0; i < checkLen; i++) {
    const byte = data[i];
    if (byte < 0x09) return false;
    if (byte > 0x0d && byte < 0x20 && byte !== 0x1b) return false;
  }
  return true;
}

function containsHtmlPatterns(data: Uint8Array): boolean {
  const text = new TextDecoder("utf-8", { fatal: false })
    .decode(data.subarray(0, Math.min(data.length, 4096)))
    .toLowerCase();

  return (
    text.includes("<script") ||
    text.includes("<html") ||
    text.includes("<!doctype") ||
    text.includes("<svg") ||
    text.includes("javascript:")
  );
}

export function detectMimeType(buffer: ArrayBuffer, claimedType: string): string | null {
  const data = new Uint8Array(buffer);
  if (data.length === 0) return null;

  for (const sig of SIGNATURES) {
    if (matchesBytes(data, sig)) {
      if (sig.mime === "_riff") {
        return classifyRiff(data);
      }
      if (sig.mime === "_zip") {
        return classifyZip(data);
      }
      if (sig.mime === "_ole2") {
        return classifyOle2(data);
      }
      return sig.mime;
    }
  }

  const textTypes = ["text/plain", "text/csv", "text/markdown"];
  if (textTypes.includes(claimedType)) {
    if (!isPlausibleText(data)) return null;
    if (containsHtmlPatterns(data)) return null;
    return claimedType;
  }

  return null;
}

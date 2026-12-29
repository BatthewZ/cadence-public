export type CsvValue = string | number | boolean | null | undefined;

const NEEDS_QUOTING = /[",\r\n]/;

const FORMULA_TRIGGERS = new Set(["=", "+", "-", "@", "\t", "\r"]);

function encodeField(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  let field: string;
  if (typeof value === "string") {
    field = FORMULA_TRIGGERS.has(value.charAt(0)) ? `'${value}` : value;
  } else {
    field = String(value);
  }
  if (NEEDS_QUOTING.test(field)) {
    return `"${field.replaceAll('"', '""')}"`;
  }
  return field;
}

export function toCsv<const H extends readonly string[]>(
  headers: H,
  rows: ReadonlyArray<Record<H[number], CsvValue>>
): string {
  const lines: string[] = [headers.map(encodeField).join(",")];
  for (const row of rows) {
    lines.push(headers.map((header: H[number]) => encodeField(row[header])).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

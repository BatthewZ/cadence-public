const PLAIN = /^(\d+\.?\d*|\.\d+)$/;
const WITH_THOUSANDS = /^\d{1,3}(,\d{3})+(\.\d*)?$/;

export const costText = (cents: number | null | undefined): string =>
  cents == null ? "" : (cents / 100).toFixed(2);

export function centsIn(text: string): number | null {
  const typed = text.trim();
  if (!typed) return null;
  const plain = WITH_THOUSANDS.test(typed) ? typed.replaceAll(",", "") : typed.replace(",", ".");
  const cents = PLAIN.test(plain) ? Math.round(Number(plain) * 100) : NaN;
  return Number.isSafeInteger(cents) ? cents : NaN;
}

export const problemWithCost = (text: string): string | null =>
  Number.isNaN(centsIn(text)) ? "Enter an amount like 12.50, or clear it" : null;

/** How a value shows in its field, and reads back when it is typed there. */
export interface ValueUnit {
  format: (value: number) => string;
  /** The value typed, in the field's own scale; null when the text is not a number. */
  parse: (text: string) => number | null;
}

const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-z%°×\s]*)$/i;

/** A number with an optional unit after it: "−3 dB", "50%", "1,5 s" and "1.2k" all read. */
export function parseNumber(text: string): { value: number; suffix: string } | null {
  const match = NUMBER.exec(text.trim().replace(/−/g, "-").replace(",", "."));
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? { value, suffix: match[2].trim().toLowerCase() } : null;
}

/** Text whose only comma is a decimal one, with a point instead: "2,5" becomes "2.5". */
export function withDecimalPoint(text: string): string {
  return text.replace(/^([+-]?\d*),(\d+)$/, "$1.$2");
}

/** Reads a number that shows `factor` times as large as it is, such as a share in percent. */
export function readScaled(factor: number): ValueUnit["parse"] {
  return (text) => {
    const parsed = parseNumber(text);
    return parsed ? parsed.value / factor : null;
  };
}

/**
 * Rough text metrics for the default draw.io font (Helvetica, 12px). Layout
 * only needs enough room for labels, not exact glyph widths.
 */
export const FONT_SIZE = 12;
export const LINE_HEIGHT = 16;

const NARROW = new Set("iljtfrI.,:;'|!()[] ");
const WIDE = new Set("mwMW@%");

export function textWidth(text: string, bold = false): number {
  const lines = text.split("\n");
  const widest = Math.max(
    ...lines.map((line) => {
      let w = 0;
      for (const ch of line) w += NARROW.has(ch) ? 3.5 : WIDE.has(ch) ? 10 : ch >= "A" && ch <= "Z" ? 8 : 6.8;
      return w;
    }),
  );
  return Math.ceil(widest * (bold ? 1.08 : 1));
}

export function textHeight(text: string): number {
  return text.split("\n").length * LINE_HEIGHT;
}

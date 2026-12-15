// US-CT-32: text must have a contrast of at least 4.5:1 with its background (WCAG 2.2, success criterion 1.4.3).
// Contrast ratio and relative luminance as defined by WCAG: (L1 + 0.05) / (L2 + 0.05), lighter colour first.

export const MIN_TEXT_CONTRAST = 4.5;

// The few colour names the control tower styles use, as hex
const NAMED_COLOURS: Record<string, string> = { white: '#ffffff', black: '#000000' };

// '#b00020', '#245' or 'white' -> [r, g, b]; null for anything else (inherit, rgba(), currentColor, …)
export function parseColour(value: string): [number, number, number] | null {
  const colour = NAMED_COLOURS[value.trim().toLowerCase()] ?? value.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(colour);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(colour);
  if (short) return [short[1], short[2], short[3]].map((digit) => parseInt(digit + digit, 16)) as [number, number, number];
  if (long) return [long[1], long[2], long[3]].map((pair) => parseInt(pair, 16)) as [number, number, number];
  return null;
}

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

// e.g. contrastRatio('#000000', '#ffffff') = 21; contrastRatio('#777777', '#ffffff') ≈ 4.48
export function contrastRatio(foreground: string, background: string): number {
  const fg = parseColour(foreground);
  const bg = parseColour(background);
  if (!fg || !bg) throw new Error(`Not a colour: ${fg ? background : foreground}`);
  const [lighter, darker] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface ColourRule {
  selector: string;
  color: string;
  // The rule's own background; null when it sets none, so its text is read on the box it sits in
  background: string | null;
}

// The CSS rules in a stylesheet or <style> block that set a text colour, with the background they set
export function colourRules(css: string): ColourRule[] {
  const rules: ColourRule[] = [];
  for (const match of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = Object.fromEntries(
      match[2].split(';').map((declaration) => declaration.split(':').map((part) => part.trim())).filter((pair) => pair.length >= 2 && pair[0]),
    );
    const color = declarations.color;
    if (!color || !parseColour(color)) continue;
    const background = [declarations['background-color'], declarations.background].find((value) => value && parseColour(value)) ?? null;
    rules.push({ selector: match[1].trim(), color, background });
  }
  return rules;
}

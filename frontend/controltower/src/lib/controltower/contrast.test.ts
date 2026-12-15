import { describe, expect, it } from 'vitest';
import { colourRules, contrastRatio, MIN_TEXT_CONTRAST, parseColour } from './contrast';

// US-CT-32: 4.5:1 contrast for all text in the control tower

describe('contrastRatio', () => {
  it('follows the WCAG formula', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#767676', 'white')).toBeGreaterThanOrEqual(4.5);
  });

  it('reads short hex and colour names', () => {
    expect(parseColour('#245')).toEqual([0x22, 0x44, 0x55]);
    expect(parseColour('white')).toEqual([255, 255, 255]);
    expect(parseColour('inherit')).toBeNull();
  });
});

describe('colourRules', () => {
  it('finds the text colour of each rule and the background it sets', () => {
    const css = '.alert { color: #b00020; background: #fff5f5 } /* note */ h2 { color: #555 } .bar { background: #166534 }';
    expect(colourRules(css)).toEqual([
      { selector: '.alert', color: '#b00020', background: '#fff5f5' },
      { selector: 'h2', color: '#555', background: null },
    ]);
  });

  it('reads CSS written without spaces, as in app.css', () => {
    expect(colourRules('.urgency { color:#594100;background:#fff2cd;padding:2px 8px; }')).toEqual([
      { selector: '.urgency', color: '#594100', background: '#fff2cd' },
    ]);
  });
});

// Every stylesheet of the control tower, read as text by Vite: the <style> block of each .svelte file and the shared
// styles in src/app.css (PR #275). A new colour with too little contrast makes this test fail.
const svelteFiles = import.meta.glob('../../**/*.svelte', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const cssFiles = import.meta.glob('../../**/*.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const stylesheets = [
  ...Object.entries(svelteFiles).map(([file, text]): [string, string] => [file, [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('\n')]),
  ...Object.entries(cssFiles),
].map(([file, css]) => ({ file: file.replace('../../', ''), css }));

// Text whose rule sets no background is read on the box it sits in. app.css makes the page grey (its :root background)
// with white cards, tables and forms on it, so that text is checked on both. The side menu is dark: the text of its
// classes (.ct-nav…, .ct-brand…) is checked on the menu.
const appRules = colourRules(cssFiles['../../app.css'] ?? '');
const PAGE = appRules.find((rule) => rule.selector === ':root')?.background ?? '#ffffff';
const SIDE_MENU = appRules.find((rule) => rule.selector === '.ct-nav')?.background ?? '#ffffff';
const backgroundsFor = (selector: string) => (/^\.ct-(nav|brand)\b/.test(selector) ? [SIDE_MENU] : [...new Set(['#ffffff', PAGE])]);

describe('all text colours in the control tower styles', () => {
  const checks = stylesheets.flatMap(({ file, css }) =>
    colourRules(css).flatMap((rule) =>
      (rule.background ? [rule.background] : backgroundsFor(rule.selector)).map((background) => ({
        name: `${file} ${rule.selector} on ${background}`,
        color: rule.color,
        background,
      })),
    ),
  );

  it('finds the colours to check, also in app.css', () => {
    expect(checks.length).toBeGreaterThan(5);
    expect(checks.filter((check) => check.name.startsWith('app.css ')).length).toBeGreaterThan(20);
    expect([PAGE, SIDE_MENU]).toEqual(['#f3f6fa', '#10243e']);
  });

  it.each(checks.map((check) => [check.name, check] as const))('%s has at least 4.5:1', (_name: string, check: (typeof checks)[number]) => {
    expect(contrastRatio(check.color, check.background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });
});

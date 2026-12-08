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
  it('finds the text colour of each rule and the background it is read on', () => {
    const css = '.alert { color: #b00020; background: #fff5f5 } /* note */ h2 { color: #555 } .bar { background: #166534 }';
    expect(colourRules(css)).toEqual([
      { selector: '.alert', color: '#b00020', background: '#fff5f5' },
      { selector: 'h2', color: '#555', background: '#ffffff' },
    ]);
  });
});

// Every <style> block of the control tower, read as text by Vite: a new colour with too little contrast makes this test fail
const svelteFiles = import.meta.glob('../../**/*.svelte', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('all text colours in the control tower pages', () => {
  const rules = Object.entries(svelteFiles).flatMap(([file, text]) => {
    const css = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('\n');
    return colourRules(css).map((rule) => ({ file: file.replace('../../', ''), ...rule }));
  });

  it('finds the colours to check', () => {
    expect(rules.length).toBeGreaterThan(5);
  });

  it.each(rules.map((rule) => [`${rule.file} ${rule.selector}`, rule] as const))('%s has at least 4.5:1', (_name: string, rule: (typeof rules)[number]) => {
    expect(contrastRatio(rule.color, rule.background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });
});

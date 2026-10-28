import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateTokensCss, HEADER, readTokens, TOKENS_CSS_PATH } from './tokens';

describe('tokens.css generator', () => {
  const tokens = readTokens();
  const css = generateTokensCss(tokens);

  it('matches the committed tokens.css byte for byte', () => {
    expect(readFileSync(TOKENS_CSS_PATH, 'utf8')).toBe(css);
  });

  it('is deterministic', () => {
    expect(generateTokensCss(readTokens())).toBe(css);
  });

  it('starts with the generated-file header', () => {
    expect(css.startsWith(HEADER)).toBe(true);
  });

  it('emits every color token as a CSS variable with its light value', () => {
    for (const token of tokens.color.tokens) {
      if (typeof token.value === 'string') continue;
      expect(css).toContain(`  --${token.name}: ${token.value.light};`);
    }
  });

  it('resolves alias tokens to var() references', () => {
    expect(css).toContain('--link: var(--pacific);');
    expect(css).toContain('--focus-ring: var(--pacific);');
    expect(css).not.toContain('{pacific}');
  });

  it('guards the dark values both ways', () => {
    expect(css).toContain(
      '@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {',
    );
    expect(css).toContain('\n:root[data-theme="dark"] {\n');
    expect(css).toContain('--surface: #0f1c2b;');
  });

  it('exposes colors, spacing and radii to Tailwind through @theme inline', () => {
    expect(css).toContain('@theme inline {');
    expect(css).toContain('--color-on-navy-muted: var(--on-navy-muted);');
    expect(css).toContain('--spacing-space-5: var(--space-5);');
    expect(css).toContain('--radius-md: 8px;');
    expect(css).toContain('--radius-pill: 999px;');
  });

  it('writes a type class for every style and steps the display styles down on narrow screens', () => {
    for (const group of tokens.type.groups) {
      for (const style of group.styles) {
        expect(css).toContain(`.t-${style.name} {\n  font-family: var(--font-${group.family});`);
      }
    }
    expect(css).toContain('.t-label {');
    expect(css).toMatch(/\.t-label \{[^}]*text-transform: uppercase;/);
    expect(css).toMatch(/\.t-stat \{[^}]*font-variant-numeric: tabular-nums;/);
    expect(css).toMatch(/\.t-quote \{[^}]*font-style: italic;/);
    expect(css).toContain(
      '@media (max-width: 639px) {\n  .t-display-xl {\n    font-size: 40px;\n    line-height: 44px;\n  }\n  .t-display {\n    font-size: 32px;\n    line-height: 38px;\n  }\n}',
    );
  });

  it('rejects an alias that points at a token that does not exist', () => {
    const broken = structuredClone(tokens);
    broken.color.tokens.push({ name: 'ghost', value: '{nothing}', usage: 'test' });
    expect(() => generateTokensCss(broken)).toThrow(/aliases "nothing"/);
  });
});

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FONT_FAMILIES,
  FONT_FACE_VARIABLES,
  generateTokensCss,
  HEADER,
  readTokens,
  TOKENS_CSS_PATH,
} from './tokens';

/** The body of the generated @theme inline block, one declaration per line. */
function themeBlock(css: string): string {
  const match = /\n@theme inline \{\n([\s\S]*?)\n\}\n/.exec(css);
  if (!match?.[1]) throw new Error('No @theme inline block');
  return match[1];
}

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

  it('carries the three font stacks from tokens.json in @theme inline, brand faces as next/font variables', () => {
    const theme = themeBlock(css);
    expect(theme).toContain(
      '  --font-serif: var(--font-newsreader), Georgia, "Times New Roman", serif;',
    );
    expect(theme).toContain(
      '  --font-sans: var(--font-public-sans), system-ui, -apple-system, "Segoe UI", sans-serif;',
    );
    expect(theme).toContain('  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;');
    // Declared once each, in that order, and nowhere else in the file.
    expect([...css.matchAll(/--font-(serif|sans|mono):/g)].map((m) => m[1])).toEqual([
      ...FONT_FAMILIES,
    ]);
    // The face names themselves never reach the CSS: next/font loads the files under other names.
    expect(css).not.toContain('"Newsreader"');
    expect(css).not.toContain('"Public Sans"');
  });

  it('builds each stack from tokens.json, so a changed fallback reaches the CSS', () => {
    const changed = structuredClone(tokens);
    changed.type.families.serif = '"Newsreader", Charter, serif';
    changed.type.families.mono = 'Menlo, monospace';
    const theme = themeBlock(generateTokensCss(changed));
    expect(theme).toContain('  --font-serif: var(--font-newsreader), Charter, serif;');
    expect(theme).toContain('  --font-mono: Menlo, monospace;');
  });

  it('maps each brand face to the variable src/app/fonts.ts declares', () => {
    const fonts = readFileSync(path.resolve(__dirname, '../src/app/fonts.ts'), 'utf8');
    for (const variable of Object.values(FONT_FACE_VARIABLES)) {
      expect(fonts).toContain(`variable: '--${variable}'`);
    }
    expect(Object.keys(FONT_FACE_VARIABLES).sort()).toEqual(
      tokens.type.fonts.map((font) => font.family).sort(),
    );
  });

  it('rejects a missing font stack and a brand face no stack names', () => {
    const missing = structuredClone(tokens);
    delete (missing.type.families as Partial<typeof missing.type.families>).sans;
    expect(() => generateTokensCss(missing)).toThrow(/no "sans" stack/);

    const renamed = structuredClone(tokens);
    renamed.type.families.sans = 'system-ui, sans-serif';
    expect(() => generateTokensCss(renamed)).toThrow(/no longer names "Public Sans"/);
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

  describe('gradients', () => {
    const gradients = tokens.gradient?.tokens ?? [];

    it('has the four gradients Luke added on November 1, 2026, each listing its text colors', () => {
      expect(gradients.map((g) => g.name)).toEqual([
        'gradient-hero',
        'gradient-band',
        'gradient-wash',
        'gradient-accent',
      ]);
      for (const g of gradients.filter((g) => g.name !== 'gradient-accent')) {
        expect(g.text.length, g.name).toBeGreaterThan(0);
      }
    });

    it('builds every stop from a color token, never a literal color', () => {
      // Each gradient is declared in :root and in both dark blocks.
      const lines = css.split('\n').filter((line) => line.trim().startsWith('--gradient-'));
      expect(lines.length).toBe(gradients.length * 3);
      for (const line of lines) {
        expect(line).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(line).not.toMatch(/rgba?\(/);
      }
    });

    it('turns an alpha into color-mix with transparent and a plain stop into var()', () => {
      expect(css).toContain(
        '--gradient-band: linear-gradient(160deg, var(--navy) 0%, var(--navy) 40%, color-mix(in srgb, var(--pacific) 35%, transparent) 100%);',
      );
    });

    it('gives each theme its own values in both dark blocks', () => {
      const darkBand =
        '--gradient-band: linear-gradient(160deg, var(--navy) 0%, var(--navy) 40%, color-mix(in srgb, var(--pacific) 12%, transparent) 100%);';
      expect(css.split(darkBand).length - 1).toBe(2);
    });

    it('writes a class per gradient with its flat fallback color underneath', () => {
      for (const g of gradients) {
        expect(css).toContain(
          `.vcn-${g.name} {\n  background-color: var(--${g.fallback});\n  background-image: var(--${g.name});\n}`,
        );
      }
    });

    it('rejects a stop or a fallback that is not a color token, and an alpha outside 0 to 1', () => {
      const badStop = structuredClone(tokens);
      badStop.gradient!.tokens[0]!.value.light[0]!.stops[0]!.color = 'sunset';
      expect(() => generateTokensCss(badStop)).toThrow(/uses "sunset"/);

      const badFallback = structuredClone(tokens);
      badFallback.gradient!.tokens[0]!.fallback = 'sunset';
      expect(() => generateTokensCss(badFallback)).toThrow(/falls back to "sunset"/);

      const badAlpha = structuredClone(tokens);
      badAlpha.gradient!.tokens[0]!.value.light[0]!.stops[0]!.alpha = 1.5;
      expect(() => generateTokensCss(badAlpha)).toThrow(/alpha outside 0 to 1/);
    });
  });
});

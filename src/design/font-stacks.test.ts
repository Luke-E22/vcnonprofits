import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The font stacks are tokens (tokens.json type.families), but next/font/local renames the two
// brand faces, so the CSS names them through the variables src/app/fonts.ts declares. scripts/tokens.ts
// writes the stacks into the @theme inline block of tokens.css with that swap made. These tests derive
// each stack from tokens.json on their own, check tokens.css carries it, and check no other stylesheet
// declares a stack by hand, so a token change cannot silently miss the site.

const ROOT = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

interface Families {
  serif: string;
  sans: string;
  mono: string;
}

const families = (JSON.parse(read('src/design/tokens.json')) as { type: { families: Families } })
  .type.families;

/** The next/font/local variable that stands in for each brand face named in tokens.json. */
const FACE_VARIABLES: Record<string, string> = {
  Newsreader: '--font-newsreader',
  'Public Sans': '--font-public-sans',
};

function normalize(stack: string): string {
  return stack
    .split(',')
    .map((part) => part.trim().replace(/'/g, '"'))
    .join(', ');
}

function expectedStack(family: keyof Families): string {
  return normalize(
    families[family]
      .split(',')
      .map((part) => {
        const name = part.trim().replace(/^["']|["']$/g, '');
        const variable = FACE_VARIABLES[name];
        return variable ? `var(${variable})` : part;
      })
      .join(','),
  );
}

/** Every value given to --font-<family> in a stylesheet, in order. */
function declarations(css: string, family: keyof Families): string[] {
  const pattern = new RegExp(`--font-${family}\\s*:\\s*([^;]+);`, 'g');
  return [...css.matchAll(pattern)].map((match) => normalize(match[1] ?? ''));
}

/** The body of the @theme inline block scripts/tokens.ts writes into tokens.css. */
function themeInline(css: string): string {
  const match = /\n@theme inline \{\n([\s\S]*?)\n\}\n/.exec(css);
  if (!match?.[1]) throw new Error('tokens.css has no @theme inline block');
  return match[1];
}

const TOKENS_CSS = 'src/design/tokens.css';
/** Every other stylesheet under src, which must leave the stacks to tokens.css. */
const HAND_WRITTEN = readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
  .map((file) => path.posix.join('src', ...file.split(path.sep)))
  .filter((file) => file.endsWith('.css') && file !== TOKENS_CSS)
  .sort();
const FAMILIES: Array<keyof Families> = ['serif', 'sans', 'mono'];

describe('font stacks', () => {
  it('names both brand faces in tokens.json, so the variable swap has something to replace', () => {
    expect(families.serif).toMatch(/^"Newsreader",/);
    expect(families.sans).toMatch(/^"Public Sans",/);
    expect(expectedStack('serif')).toBe(
      'var(--font-newsreader), Georgia, "Times New Roman", serif',
    );
  });

  it.each(FAMILIES)(
    'declares --font-%s once, from tokens.json, in the @theme inline block of tokens.css',
    (family) => {
      const css = read(TOKENS_CSS);
      expect(declarations(css, family)).toEqual([expectedStack(family)]);
      expect(declarations(themeInline(css), family)).toEqual([expectedStack(family)]);
    },
  );

  it('finds the hand-written stylesheets, globals.css among them', () => {
    expect(HAND_WRITTEN).toContain('src/app/globals.css');
  });

  it.each(HAND_WRITTEN)('leaves the stacks to tokens.css in %s', (file) => {
    const css = read(file);
    for (const family of FAMILIES) expect(declarations(css, family)).toEqual([]);
    expect(css).not.toMatch(/\bNewsreader\b|Public Sans/);
  });

  it('uses the variables src/app/fonts.ts declares for the two faces', () => {
    const fonts = read('src/app/fonts.ts');
    for (const variable of Object.values(FACE_VARIABLES)) {
      expect(fonts).toContain(`variable: '${variable}'`);
    }
  });
});

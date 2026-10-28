import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The font stacks are tokens (tokens.json type.families), but next/font/local renames the two
// brand faces, so the CSS names them through the variables src/app/fonts.ts declares. scripts/tokens.ts
// does not emit the stacks yet, so globals.css carries them. These tests tie every --font-* declaration
// in globals.css and tokens.css to tokens.json, so a token change cannot silently miss the site.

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

const STYLESHEETS = ['src/app/globals.css', 'src/design/tokens.css'];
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
    'declares --font-%s from tokens.json wherever the CSS declares it',
    (family) => {
      const found = STYLESHEETS.flatMap((file) => declarations(read(file), family));
      expect(found.length).toBeGreaterThan(0);
      for (const value of found) expect(value).toBe(expectedStack(family));
    },
  );

  it('uses the variables src/app/fonts.ts declares for the two faces', () => {
    const fonts = read('src/app/fonts.ts');
    for (const variable of Object.values(FACE_VARIABLES)) {
      expect(fonts).toContain(`variable: '${variable}'`);
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  ELLIPSIS,
  EXCERPT_MAX_LENGTH,
  excerptFromHtml,
  excerptFromMarkdown,
  excerptFromText,
  truncateAtWord,
} from './excerpt';

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

describe('truncateAtWord', () => {
  it('returns text at or under the limit unchanged, with no ellipsis', () => {
    const exact = 'a'.repeat(EXCERPT_MAX_LENGTH);
    expect(truncateAtWord(exact)).toBe(exact);
    expect(truncateAtWord('Short sentence.')).toBe('Short sentence.');
  });

  it('cuts at a word boundary and adds the single ellipsis character', () => {
    const text = words(60);
    const result = truncateAtWord(text);
    expect(result.length).toBeLessThanOrEqual(EXCERPT_MAX_LENGTH);
    expect(result.endsWith(ELLIPSIS)).toBe(true);
    const head = result.slice(0, -1);
    expect(text.startsWith(head)).toBe(true);
    expect(text[head.length]).toBe(' ');
  });

  it('drops trailing punctuation before the ellipsis', () => {
    const text = `${'x'.repeat(236)}, ${'y'.repeat(50)}`;
    expect(truncateAtWord(text)).toBe(`${'x'.repeat(236)}${ELLIPSIS}`);
  });

  it('hard cuts a single word longer than the limit', () => {
    const result = truncateAtWord('z'.repeat(300));
    expect(result.length).toBe(EXCERPT_MAX_LENGTH);
    expect(result.endsWith(ELLIPSIS)).toBe(true);
  });
});

describe('excerptFromText', () => {
  it('takes the first paragraph and joins its lines', () => {
    expect(excerptFromText('\n\nFirst line\nsecond line\n\nSecond paragraph')).toBe(
      'First line second line',
    );
  });

  it('returns an empty string for empty text', () => {
    expect(excerptFromText('  \n\n ')).toBe('');
  });
});

describe('excerptFromMarkdown', () => {
  it('skips headings and blank lines and strips emphasis, keeping link and code text', () => {
    const body =
      '# Title\n\n## Sub\n\nFirst **bold** and _em_ and *also* with a [link](https://example.org) and `code` here.\n\nSecond paragraph.';
    expect(excerptFromMarkdown(body)).toBe('First bold and em and also with a link and code here.');
  });

  it('drops images and image-only lines', () => {
    expect(excerptFromMarkdown('![alt](a.png)\n\nParagraph with ![pic](b.png) inside.')).toBe(
      'Paragraph with inside.',
    );
  });

  it('removes blockquote and list markers', () => {
    expect(excerptFromMarkdown('> Quoted *text*\n> continues')).toBe('Quoted text continues');
    expect(excerptFromMarkdown('- one\n- two')).toBe('one two');
    expect(excerptFromMarkdown('1. first\n2. second')).toBe('first second');
  });

  it('skips setext headings, rules and fenced code', () => {
    expect(excerptFromMarkdown('Title\n=====\n\nBody here.')).toBe('Body here.');
    expect(excerptFromMarkdown('---\n\nAfter the rule.')).toBe('After the rule.');
    expect(excerptFromMarkdown('```js\nconst a = 1;\n```\n\nAfter code.')).toBe('After code.');
  });

  it('keeps underscores inside words', () => {
    expect(excerptFromMarkdown('The file_name stays.')).toBe('The file_name stays.');
  });

  it('returns an empty string when there is no paragraph', () => {
    expect(excerptFromMarkdown('# Only a heading\n\n')).toBe('');
  });

  it('trims the first paragraph at a word boundary with the ellipsis', () => {
    const result = excerptFromMarkdown(`${words(80)}\n\nSecond`);
    expect(result.length).toBeLessThanOrEqual(EXCERPT_MAX_LENGTH);
    expect(result.endsWith(ELLIPSIS)).toBe(true);
    expect(result).not.toContain('Second');
  });
});

describe('excerptFromHtml', () => {
  it('skips headings and takes the first paragraph as plain text', () => {
    expect(
      excerptFromHtml('<h1>Title</h1><p>First &amp; <em>foremost</em>.</p><p>Second</p>'),
    ).toBe('First & foremost.');
  });

  it('adds the ellipsis only when something was cut', () => {
    expect(excerptFromHtml('<p>Short.</p>')).toBe('Short.');
    expect(excerptFromHtml(`<p>${words(80)}</p>`).endsWith(ELLIPSIS)).toBe(true);
  });
});

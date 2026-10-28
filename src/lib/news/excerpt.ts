// Excerpts for news_items (SPEC 9): the first paragraph of the body as plain text, trimmed to 240
// characters at a word boundary. Generated, never edited, so excerpts stay factual.

import { collapseToLine, dropElements, htmlToPlainText, normalizeWhitespace } from './plain-text';

export const EXCERPT_MAX_LENGTH = 240;
export const ELLIPSIS = '\u2026';

/**
 * Trim a line to `max` characters at a word boundary. The single ellipsis character is appended
 * only when something was cut, and the result including the ellipsis never exceeds `max`.
 */
export function truncateAtWord(text: string, max = EXCERPT_MAX_LENGTH): string {
  const line = collapseToLine(text);
  if (line.length <= max) return line;
  const room = max - ELLIPSIS.length;
  const window = line.slice(0, room + 1);
  const lastSpace = window.lastIndexOf(' ');
  const head = lastSpace > 0 ? window.slice(0, lastSpace) : line.slice(0, room);
  return head.replace(/[\s.,;:]+$/, '') + ELLIPSIS;
}

/** First non-empty paragraph of plain text (paragraphs are separated by a blank line), trimmed. */
export function excerptFromText(text: string, max = EXCERPT_MAX_LENGTH): string {
  const first = normalizeWhitespace(text)
    .split(/\n[ \t]*\n/)
    .map((paragraph) => collapseToLine(paragraph))
    .find((paragraph) => paragraph.length > 0);
  return first ? truncateAtWord(first, max) : '';
}

const HTML_HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

/**
 * Same as excerptFromText, from HTML: headings skipped, tags stripped, entities decoded, block
 * elements as paragraphs.
 */
export function excerptFromHtml(html: string, max = EXCERPT_MAX_LENGTH): string {
  return excerptFromText(htmlToPlainText(dropElements(html, HTML_HEADINGS)), max);
}

const FENCED_CODE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1[ \t]*$/gm;
const HEADING = /^#{1,6}(?:\s|$)/;
const THEMATIC_BREAK = /^(?:-[ \t]*){3,}$|^(?:\*[ \t]*){3,}$|^(?:_[ \t]*){3,}$/;
const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/;
const IMAGE_ONLY = /^!\[[^\]]*\]\([^)]*\)$/;
const HTML_ONLY = /^<[^>]+>$/;

function isSkippedLine(line: string): boolean {
  return (
    line === '' ||
    HEADING.test(line) ||
    THEMATIC_BREAK.test(line) ||
    IMAGE_ONLY.test(line) ||
    HTML_ONLY.test(line)
  );
}

/** Remove inline markdown markers from one paragraph, keeping link text and code text. */
export function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/(`+)([^`]*)\1/g, '$2')
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?=[^\w*]|$)/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?=[^\w_]|$)/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, '$1');
}

function stripLinePrefix(line: string): string {
  return line
    .replace(/^\s{0,3}(?:>\s?)+/, '')
    .replace(/^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, '');
}

/**
 * The first paragraph of a markdown body as plain text. Headings, blank lines, rules, fenced code
 * and image-only lines are skipped; emphasis markers go; link text stays.
 */
export function excerptFromMarkdown(body: string, max = EXCERPT_MAX_LENGTH): string {
  const paragraphs = body
    .replace(/\r\n?/g, '\n')
    .replace(FENCED_CODE, '')
    .split(/\n[ \t]*\n/);
  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n').map((line) => line.trim());
    if (lines.length >= 2 && SETEXT_UNDERLINE.test(lines[lines.length - 1])) continue;
    const kept = lines.filter((line) => !isSkippedLine(line)).map(stripLinePrefix);
    if (kept.length === 0) continue;
    const plain = collapseToLine(stripInlineMarkdown(kept.join(' ')));
    if (plain.length > 0) return truncateAtWord(plain, max);
  }
  return '';
}

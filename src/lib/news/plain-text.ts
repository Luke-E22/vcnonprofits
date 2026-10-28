// Plain text from HTML. Shared by the RSS parser (item summaries and titles) and the news excerpt
// helper. Nothing here editorializes: tags go, entities decode, whitespace settles.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  sbquo: '\u201a',
  ldquo: '\u201c',
  rdquo: '\u201d',
  bdquo: '\u201e',
  laquo: '\u00ab',
  raquo: '\u00bb',
  middot: '\u00b7',
  bull: '\u2022',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  deg: '\u00b0',
  times: '\u00d7',
  divide: '\u00f7',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  sect: '\u00a7',
  para: '\u00b6',
  agrave: '\u00e0',
  aacute: '\u00e1',
  acirc: '\u00e2',
  atilde: '\u00e3',
  auml: '\u00e4',
  aring: '\u00e5',
  ccedil: '\u00e7',
  egrave: '\u00e8',
  eacute: '\u00e9',
  ecirc: '\u00ea',
  euml: '\u00eb',
  igrave: '\u00ec',
  iacute: '\u00ed',
  icirc: '\u00ee',
  iuml: '\u00ef',
  ntilde: '\u00f1',
  ograve: '\u00f2',
  oacute: '\u00f3',
  ocirc: '\u00f4',
  otilde: '\u00f5',
  ouml: '\u00f6',
  ugrave: '\u00f9',
  uacute: '\u00fa',
  ucirc: '\u00fb',
  uuml: '\u00fc',
  Agrave: '\u00c0',
  Aacute: '\u00c1',
  Eacute: '\u00c9',
  Iacute: '\u00cd',
  Ntilde: '\u00d1',
  Oacute: '\u00d3',
  Ouml: '\u00d6',
  Uacute: '\u00da',
  Uuml: '\u00dc',
  szlig: '\u00df',
};

/**
 * Decode numeric and the common named HTML entities in one pass. One pass means "&amp;lt;" becomes
 * "&lt;", not "<", which is what a double-encoded feed intends.
 */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** Elements whose contents are not text: dropped whole, with everything inside them. */
const DROP_WITH_CONTENT = ['script', 'style', 'noscript', 'template', 'svg'];

/** Closing tags that end a paragraph. */
const BLOCK_END = new Set([
  'p',
  'div',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'tr',
  'pre',
  'section',
  'article',
  'header',
  'footer',
  'figure',
  'figcaption',
  'table',
  'ul',
  'ol',
  'dl',
  'dd',
  'dt',
  'aside',
  'nav',
]);

const TAG_NAME = /^\/?([a-z][a-z0-9]*)/i;

/** Remove HTML comments. An unclosed comment swallows the rest, as it does in a browser. */
export function stripComments(html: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const start = html.indexOf('<!--', i);
    if (start === -1) return out + html.slice(i);
    out += html.slice(i, start);
    const end = html.indexOf('-->', start + 4);
    if (end === -1) return out;
    i = end + 3;
  }
}

/**
 * Remove the named elements with everything inside them, in one forward pass. An opener whose
 * closing tag never comes is left for the tag stripper, and no closing tag is searched for twice,
 * so a document that is nothing but unclosed openers costs the same as a well formed one. (The
 * lazy regex this replaces was quadratic: a 2 MB feed description of "<script>" openers took
 * about a minute of the hourly cron.)
 */
export function dropElements(html: string, tags: readonly string[]): string {
  if (tags.length === 0) return html;
  const opener = new RegExp(`<(${tags.join('|')})\\b`, 'gi');
  const closers = new Map<string, RegExp>();
  const unclosed = new Set<string>();
  let out = '';
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = opener.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const openEnd = html.indexOf('>', match.index + match[0].length);
    if (openEnd === -1) break;
    opener.lastIndex = openEnd + 1;
    if (unclosed.has(tag) || html[openEnd - 1] === '/') continue;
    let closer = closers.get(tag);
    if (!closer) {
      closer = new RegExp(`</${tag}\\s*>`, 'gi');
      closers.set(tag, closer);
    }
    closer.lastIndex = openEnd + 1;
    const close = closer.exec(html);
    if (!close) {
      unclosed.add(tag);
      continue;
    }
    out += html.slice(cursor, match.index);
    cursor = close.index + close[0].length;
    opener.lastIndex = cursor;
  }
  return out + html.slice(cursor);
}

/**
 * Tags to text in one pass: <br> is a line break, a closing block tag ends a paragraph, every
 * other tag goes. A "<" that does not start a tag (a lone "<3", a "<" with no ">" after it) stays
 * as text.
 */
function stripTags(html: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const lt = html.indexOf('<', i);
    if (lt === -1) return out + html.slice(i);
    out += html.slice(i, lt);
    const first = html[lt + 1] === '/' ? html[lt + 2] : html[lt + 1];
    if (first === undefined || !/[a-z!?]/i.test(first)) {
      out += '<';
      i = lt + 1;
      continue;
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) return out + html.slice(lt);
    const inner = html.slice(lt + 1, gt);
    const name = TAG_NAME.exec(inner)?.[1].toLowerCase();
    if (inner.startsWith('/')) {
      if (name !== undefined && BLOCK_END.has(name)) out += '\n\n';
    } else if (name === 'br') {
      out += '\n';
    }
    i = gt + 1;
  }
}

/** Collapse runs of spaces and blank lines, trim every line, keep paragraph breaks as one blank line. */
export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0\u2000-\u200a\u202f\u205f\u3000]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** One line: every run of whitespace becomes a single space. For titles and excerpts. */
export function collapseToLine(text: string): string {
  return text.replace(/[\s\u00a0]+/g, ' ').trim();
}

/**
 * HTML to plain text. Block elements end a paragraph, line breaks end a line, every other tag is
 * removed, entities are decoded after the tags are gone so "&lt;b&gt;" stays as text.
 */
export function htmlToPlainText(html: string): string {
  const withoutTags = stripTags(dropElements(stripComments(html), DROP_WITH_CONTENT));
  return normalizeWhitespace(decodeHtmlEntities(withoutTags));
}

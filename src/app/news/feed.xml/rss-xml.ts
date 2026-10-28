// A small XML writer for the RSS 2.0 output (SPEC 9). Text and attribute values always pass
// through escapeXml, so a headline with "&" or "<" in it, or a stray control character from an
// imported feed, can never break the document. Element names come from this file, never from data.

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Drop the characters XML 1.0 does not allow anywhere in a document: C0 controls other than tab,
 * newline and carriage return, the noncharacters U+FFFE and U+FFFF, and unpaired surrogates.
 * A surrogate pair (an emoji, say) is kept whole.
 */
export function stripInvalidXmlChars(value: string): string {
  let out = '';
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (isHighSurrogate(code)) {
      if (isLowSurrogate(value.charCodeAt(index + 1))) {
        out += value.slice(index, index + 2);
        index++;
      }
      continue;
    }
    if (isLowSurrogate(code)) continue;
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) continue;
    if (code === 0xfffe || code === 0xffff) continue;
    out += value[index];
  }
  return out;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

/**
 * Text safe for an XML text node or a double-quoted attribute value (the only kind renderXml
 * writes). Apostrophes stay as they are: they need no escape there, and some readers that treat
 * a description as HTML do not know &apos;.
 */
export function escapeXml(value: string): string {
  return stripInvalidXmlChars(value).replace(/[&<>"]/g, (char) => ESCAPES[char]);
}

/**
 * Plain text as HTML. RSS readers treat an item's description as entity-encoded HTML, so plain
 * text goes through this first and escapeXml second: "<every night>" then reaches the reader as
 * those words, not as a tag. Apostrophes are left as they are, as in escapeXml.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ESCAPES[char]);
}

export type XmlAttributes = Record<string, string | null | undefined>;

/** An element: a name, optional attributes and children that are elements or plain text. */
export interface XmlElement {
  name: string;
  attributes?: XmlAttributes;
  children?: ReadonlyArray<XmlElement | string | null | undefined | false>;
}

const XML_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;

function checkName(name: string): string {
  if (!XML_NAME.test(name)) throw new Error(`Not an XML name: ${name}`);
  return name;
}

/** Shorthand for an element. Null, undefined and false children are left out. */
export function el(
  name: string,
  attributes?: XmlAttributes | null,
  ...children: Array<XmlElement | string | null | undefined | false>
): XmlElement {
  return { name, attributes: attributes ?? undefined, children };
}

function renderAttributes(attributes: XmlAttributes | undefined): string {
  if (!attributes) return '';
  return Object.entries(attributes)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([key, value]) => ` ${checkName(key)}="${escapeXml(value)}"`)
    .join('');
}

/**
 * Serialize an element. An element whose children are all text stays on one line; one with
 * element children puts each child on its own indented line. Empty elements self-close.
 */
export function renderXml(element: XmlElement, depth = 0): string {
  const name = checkName(element.name);
  const indent = '  '.repeat(depth);
  const open = `${indent}<${name}${renderAttributes(element.attributes)}`;
  const children = (element.children ?? []).filter(
    (child): child is XmlElement | string =>
      child !== null && child !== undefined && child !== false,
  );
  if (children.length === 0) return `${open}/>`;
  if (children.every((child) => typeof child === 'string')) {
    return `${open}>${children.map((child) => escapeXml(child as string)).join('')}</${name}>`;
  }
  const inner = children
    .map((child) =>
      typeof child === 'string'
        ? `${'  '.repeat(depth + 1)}${escapeXml(child)}`
        : renderXml(child, depth + 1),
    )
    .join('\n');
  return `${open}>\n${inner}\n${indent}</${name}>`;
}

/** A whole document: the XML declaration and the root element. */
export function renderXmlDocument(root: XmlElement): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${renderXml(root)}\n`;
}

/** RFC 822 dates, as RSS 2.0 asks for: "Tue, 06 Oct 2026 16:00:00 GMT". */
export function rfc822(date: Date): string {
  return date.toUTCString();
}

export interface RssChannel {
  title: string;
  /** The HTML page the feed mirrors. */
  link: string;
  description: string;
  language: string;
  lastBuildDate: Date;
  /** The feed's own address, for the atom:link rel="self" readers and validators look for. */
  selfUrl: string;
}

export interface RssItem {
  title: string;
  link: string;
  /** A stable id that is not a URL (isPermaLink="false"). */
  guid: string;
  pubDate: Date | null;
  /** HTML, as readers take it: plain text goes through escapeHtml before it gets here. */
  description: string | null;
  category: string | null;
  /**
   * Who published the item, as dc:creator. RSS 2.0's own source element names the RSS channel the
   * item came from by its feed address, which this site does not publish for a member's feed.
   */
  creator: string | null;
}

function itemElement(item: RssItem): XmlElement {
  return el(
    'item',
    null,
    el('title', null, item.title),
    el('link', null, item.link),
    el('guid', { isPermaLink: 'false' }, item.guid),
    item.pubDate && el('pubDate', null, rfc822(item.pubDate)),
    item.description && el('description', null, item.description),
    item.category && el('category', null, item.category),
    item.creator && el('dc:creator', null, item.creator),
  );
}

/** An RSS 2.0 document for a channel and its items, in the order given. */
export function rssDocument(channel: RssChannel, items: readonly RssItem[]): string {
  return renderXmlDocument(
    el(
      'rss',
      {
        version: '2.0',
        'xmlns:atom': 'http://www.w3.org/2005/Atom',
        'xmlns:dc': 'http://purl.org/dc/elements/1.1/',
      },
      el(
        'channel',
        null,
        el('title', null, channel.title),
        el('link', null, channel.link),
        el('description', null, channel.description),
        el('language', null, channel.language),
        el('lastBuildDate', null, rfc822(channel.lastBuildDate)),
        el('atom:link', { href: channel.selfUrl, rel: 'self', type: 'application/rss+xml' }),
        ...items.map(itemElement),
      ),
    ),
  );
}

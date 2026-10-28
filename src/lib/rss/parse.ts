// Feed parsing for the RSS import (SPEC 9). Handles RSS 2.0, RSS 1.0 (RDF) and Atom with
// fast-xml-parser, and returns plain text only: tags stripped, entities decoded.

import { XMLParser } from 'fast-xml-parser';
import { collapseToLine, decodeHtmlEntities, htmlToPlainText } from '@/lib/news/plain-text';

/** Thrown when the document is not XML we can read or is XML that is not a feed. */
export class FeedParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeedParseError';
  }
}

export type FeedItem = {
  guid: string | null;
  link: string | null;
  title: string;
  summary: string;
  publishedAt: Date | null;
};

export type FeedFormat = 'rss' | 'rdf' | 'atom';

export type ParsedFeed = {
  title: string;
  format: FeedFormat;
  items: FeedItem[];
};

type Node = unknown;
type Element = Record<string, Node>;

function isElement(node: Node): node is Element {
  return typeof node === 'object' && node !== null && !Array.isArray(node);
}

function asArray(node: Node): Node[] {
  if (node === undefined || node === null) return [];
  return Array.isArray(node) ? node : [node];
}

/** The text of a node: a string, the #text of an element, or the text of its children joined. */
function rawText(node: Node): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) {
    for (const entry of node) {
      const text = rawText(entry);
      if (text.trim()) return text;
    }
    return '';
  }
  if (isElement(node)) {
    const own = node['#text'];
    if (own !== undefined && own !== null) return rawText(own);
    return Object.entries(node)
      .filter(([key]) => !key.startsWith('@_'))
      .map(([, child]) => rawText(child))
      .filter((text) => text.trim())
      .join(' ');
  }
  return '';
}

function attribute(node: Node, name: string): string | null {
  if (!isElement(node)) return null;
  const value = node[`@_${name}`];
  if (value === undefined || value === null) return null;
  return String(value);
}

/** The first of several possible child names that is present, exact name first then any prefix. */
function child(element: Element, ...names: string[]): Node {
  for (const name of names) {
    if (element[name] !== undefined) return element[name];
  }
  for (const name of names) {
    const suffix = `:${name}`;
    const key = Object.keys(element).find((k) => k.endsWith(suffix));
    if (key !== undefined) return element[key];
  }
  return undefined;
}

function localName(key: string): string {
  const colon = key.indexOf(':');
  return colon === -1 ? key : key.slice(colon + 1);
}

/**
 * The HTML-bearing fields are parsed as stop nodes, so their raw XML arrives untouched: CDATA
 * sections unwrap as they are, everything else gets one round of XML entity decoding.
 */
export function xmlRawToHtml(raw: string): string {
  const open = '<![CDATA[';
  const close = ']]>';
  let out = '';
  let i = 0;
  for (;;) {
    const start = raw.indexOf(open, i);
    const end = start === -1 ? -1 : raw.indexOf(close, start + open.length);
    if (end === -1) return out + decodeHtmlEntities(raw.slice(i));
    out += decodeHtmlEntities(raw.slice(i, start)) + raw.slice(start + open.length, end);
    i = end + close.length;
  }
}

/** A one-line plain text value for a normally parsed node (titles). */
function plainLine(node: Node): string {
  return collapseToLine(htmlToPlainText(rawText(node)));
}

/** Plain text, paragraphs kept, for a stop node holding HTML (descriptions, summaries, content). */
function plainText(node: Node): string {
  return htmlToPlainText(xmlRawToHtml(rawText(node)));
}

function parseDate(raw: string | null): Date | null {
  if (!raw) return null;
  const date = new Date(raw.trim());
  return Number.isNaN(date.getTime()) ? null : date;
}

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;
const HTTP_URL = /^https?:\/\//i;

/**
 * Resolve a link against the feed address. Relative links resolve; absolute http(s) links pass
 * through unchanged; any other scheme is dropped so a feed cannot plant a javascript: link.
 */
export function resolveLink(raw: string | null | undefined, feedUrl: string): string | null {
  const link = raw?.trim();
  if (!link) return null;
  if (ABSOLUTE_URL.test(link)) return HTTP_URL.test(link) ? link : null;
  try {
    const resolved = new URL(link, feedUrl);
    return HTTP_URL.test(resolved.href) ? resolved.href : null;
  } catch {
    return null;
  }
}

function emptyToNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed ? trimmed : null;
}

function rssItem(node: Node, feedUrl: string): FeedItem {
  const element = isElement(node) ? node : {};
  const guidNode = child(element, 'guid');
  const guid = emptyToNull(rawText(guidNode));
  const isPermaLink = attribute(guidNode, 'isPermaLink')?.toLowerCase() !== 'false';
  let link = resolveLink(rawText(child(element, 'link')), feedUrl);
  if (!link && guid && isPermaLink && HTTP_URL.test(guid)) link = guid;
  const summaryNode = child(element, 'description', 'content:encoded', 'summary', 'encoded');
  return {
    guid,
    link,
    title: plainLine(child(element, 'title')),
    summary: plainText(summaryNode),
    publishedAt: parseDate(
      emptyToNull(rawText(child(element, 'pubDate', 'dc:date', 'date', 'published', 'updated'))),
    ),
  };
}

function rdfItem(node: Node, feedUrl: string): FeedItem {
  const element = isElement(node) ? node : {};
  const about = emptyToNull(attribute(element, 'rdf:about') ?? attribute(element, 'about') ?? '');
  let link = resolveLink(rawText(child(element, 'link')), feedUrl);
  if (!link && about && HTTP_URL.test(about)) link = about;
  return {
    guid: about,
    link,
    title: plainLine(child(element, 'title')),
    summary: plainText(child(element, 'description', 'content:encoded', 'encoded')),
    publishedAt: parseDate(emptyToNull(rawText(child(element, 'dc:date', 'date', 'pubDate')))),
  };
}

/**
 * Pick an Atom entry's link: rel="alternate" (or no rel), an HTML type first among those. A self
 * or enclosure link is never the story, so an entry without an alternate gets no link here and
 * falls back to its id when that is an http address.
 */
function atomLink(node: Node, feedUrl: string): string | null {
  const candidates = asArray(node)
    .map((link) =>
      typeof link === 'string'
        ? { href: link, rel: 'alternate', type: null as string | null }
        : {
            href: attribute(link, 'href'),
            rel: attribute(link, 'rel') ?? 'alternate',
            type: attribute(link, 'type'),
          },
    )
    .filter((link): link is { href: string; rel: string; type: string | null } => !!link.href);
  const alternates = candidates.filter((link) => link.rel.toLowerCase() === 'alternate');
  const html = alternates.find((link) => link.type === null || /html/i.test(link.type));
  const chosen = html ?? alternates[0];
  return chosen ? resolveLink(chosen.href, feedUrl) : null;
}

function atomEntry(node: Node, feedUrl: string): FeedItem {
  const element = isElement(node) ? node : {};
  const id = emptyToNull(rawText(child(element, 'id')));
  let link = atomLink(child(element, 'link'), feedUrl);
  if (!link && id && HTTP_URL.test(id)) link = id;
  return {
    guid: id,
    link,
    title: plainLine(child(element, 'title')),
    summary: plainText(child(element, 'summary', 'content')),
    publishedAt: parseDate(emptyToNull(rawText(child(element, 'published', 'updated', 'issued')))),
  };
}

function findRoot(document: Element): { format: FeedFormat; root: Element } | null {
  for (const [key, value] of Object.entries(document)) {
    if (!isElement(value)) continue;
    const name = localName(key);
    if (name === 'rss') return { format: 'rss', root: value };
    if (name === 'RDF') return { format: 'rdf', root: value };
    if (name === 'feed') return { format: 'atom', root: value };
  }
  return null;
}

function createParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    processEntities: true,
    stopNodes: ['*.description', '*.summary', '*.content', '*.content:encoded'],
  });
}

/**
 * Parse a feed document. Relative links resolve against `feedUrl`. A single item comes back as a
 * one-element array. Throws FeedParseError when the document is not a feed.
 */
export function parseFeed(xml: string, feedUrl: string): ParsedFeed {
  if (typeof xml !== 'string' || xml.trim() === '') {
    throw new FeedParseError('The feed is empty');
  }
  let document: Node;
  try {
    document = createParser().parse(xml);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unreadable XML';
    throw new FeedParseError(`Could not read the feed as XML: ${reason}`);
  }
  if (!isElement(document)) throw new FeedParseError('Not an RSS or Atom feed');
  const found = findRoot(document);
  if (!found) throw new FeedParseError('Not an RSS or Atom feed');
  const { format, root } = found;

  if (format === 'rss') {
    const channel = asArray(root.channel).find(isElement);
    if (!channel) throw new FeedParseError('The RSS feed has no channel');
    return {
      title: plainLine(channel.title),
      format,
      items: asArray(channel.item).map((item) => rssItem(item, feedUrl)),
    };
  }

  if (format === 'rdf') {
    const channel = asArray(root.channel).find(isElement);
    return {
      title: plainLine(channel?.title),
      format,
      items: asArray(root.item).map((item) => rdfItem(item, feedUrl)),
    };
  }

  return {
    title: plainLine(root.title),
    format,
    items: asArray(root.entry).map((entry) => atomEntry(entry, feedUrl)),
  };
}

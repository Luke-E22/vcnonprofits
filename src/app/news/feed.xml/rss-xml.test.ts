// @vitest-environment node
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';

import {
  el,
  escapeHtml,
  escapeXml,
  renderXml,
  renderXmlDocument,
  rfc822,
  rssDocument,
  stripInvalidXmlChars,
} from './rss-xml';

describe('escapeXml', () => {
  it('escapes ampersands, angle brackets and double quotes', () => {
    expect(escapeXml('Food & shelter <now> "today"')).toBe(
      'Food &amp; shelter &lt;now&gt; &quot;today&quot;',
    );
  });

  it('escapes an existing entity again instead of trusting it', () => {
    expect(escapeXml('&amp; &lt;')).toBe('&amp;amp; &amp;lt;');
  });

  it('keeps apostrophes, accents and emoji as they are', () => {
    expect(escapeXml("The county's río 🌊")).toBe("The county's río 🌊");
  });

  it('drops characters XML 1.0 forbids and keeps tab, newline and carriage return', () => {
    const control = String.fromCharCode(0, 1, 8, 11, 12, 31);
    expect(stripInvalidXmlChars(`a${control}b\t\n\rc`)).toBe('ab\t\n\rc');
    expect(stripInvalidXmlChars(`x${String.fromCharCode(0xfffe, 0xffff)}y`)).toBe('xy');
    // An unpaired surrogate goes; a pair (an emoji) stays whole.
    expect(stripInvalidXmlChars(`a${String.fromCharCode(0xd83c)}b`)).toBe('ab');
    expect(stripInvalidXmlChars(`a${String.fromCharCode(0xdf0a)}b`)).toBe('ab');
    expect(stripInvalidXmlChars('wave 🌊')).toBe('wave 🌊');
  });
});

describe('escapeHtml', () => {
  it('turns plain text into HTML that shows the same words', () => {
    expect(escapeHtml('Beds & meals <every night> "free"')).toBe(
      'Beds &amp; meals &lt;every night&gt; &quot;free&quot;',
    );
    expect(escapeXml(escapeHtml('<b>x</b>'))).toBe('&amp;lt;b&amp;gt;x&amp;lt;/b&amp;gt;');
    expect(escapeHtml("The county's plan")).toBe("The county's plan");
  });
});

describe('renderXml', () => {
  it('escapes text and attribute values and self-closes empty elements', () => {
    const xml = renderXml(
      el(
        'feed',
        { href: 'https://example.org/?a=1&b="2"' },
        el('title', null, 'A & B <C>'),
        el('empty'),
      ),
    );
    expect(xml).toBe(
      [
        '<feed href="https://example.org/?a=1&amp;b=&quot;2&quot;">',
        '  <title>A &amp; B &lt;C&gt;</title>',
        '  <empty/>',
        '</feed>',
      ].join('\n'),
    );
  });

  it('leaves out null, undefined and false children and null attributes', () => {
    expect(
      renderXml(el('item', { a: null, b: undefined, c: 'x' }, null, undefined, false, 'y')),
    ).toBe('<item c="x">y</item>');
  });

  it('refuses an element or attribute name that is not an XML name', () => {
    expect(() => renderXml(el('bad name'))).toThrow('Not an XML name');
    expect(() => renderXml(el('ok', { 'on<x': '1' }))).toThrow('Not an XML name');
  });

  it('writes the XML declaration before the root', () => {
    expect(renderXmlDocument(el('root'))).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<root/>\n');
  });
});

describe('rssDocument', () => {
  const channel = {
    title: 'Ventura County Nonprofits News',
    link: 'https://vcnonprofits.org/news',
    description: "What members publish and the coalition's own announcements, in one feed.",
    language: 'en-us',
    lastBuildDate: new Date('2026-10-16T18:30:00Z'),
    selfUrl: 'https://vcnonprofits.org/news/feed.xml',
  };

  it('writes a valid RSS 2.0 document whose text round-trips through a parser', () => {
    const xml = rssDocument(channel, [
      {
        title: 'Food & shelter <before> winter',
        link: 'https://example.org/story?id=1&ref=rss',
        guid: '11111111-1111-4111-8111-111111111111',
        pubDate: new Date('2026-10-16T18:30:00Z'),
        description: 'Fifty beds & a kitchen <open now>.',
        category: 'Food, housing and crisis',
        creator: 'Harbor & Hills Shelter',
      },
      {
        title: 'No extras',
        link: 'https://vcnonprofits.org/news/no-extras',
        guid: '22222222-2222-4222-8222-222222222222',
        pubDate: null,
        description: null,
        category: null,
        creator: null,
      },
    ]);
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain('<title>Food &amp; shelter &lt;before&gt; winter</title>');
    expect(xml).toContain('<guid isPermaLink="false">11111111-1111-4111-8111-111111111111</guid>');
    expect(xml).toContain('<pubDate>Fri, 16 Oct 2026 18:30:00 GMT</pubDate>');
    expect(xml).toContain(
      '<atom:link href="https://vcnonprofits.org/news/feed.xml" rel="self" type="application/rss+xml"/>',
    );

    const parsed = new XMLParser({ ignoreAttributes: false }).parse(xml);
    expect(parsed.rss['@_version']).toBe('2.0');
    const [first, second] = parsed.rss.channel.item;
    expect(first.title).toBe('Food & shelter <before> winter');
    expect(first.link).toBe('https://example.org/story?id=1&ref=rss');
    expect(first.description).toBe('Fifty beds & a kitchen <open now>.');
    expect(first['dc:creator']).toBe('Harbor & Hills Shelter');
    expect(parsed.rss['@_xmlns:dc']).toBe('http://purl.org/dc/elements/1.1/');
    expect(second.pubDate).toBeUndefined();
    expect(second.description).toBeUndefined();
    expect(second.category).toBeUndefined();
    expect(second['dc:creator']).toBeUndefined();
  });

  it('formats dates as RFC 822 in GMT', () => {
    expect(rfc822(new Date('2026-10-06T16:00:00Z'))).toBe('Tue, 06 Oct 2026 16:00:00 GMT');
  });
});

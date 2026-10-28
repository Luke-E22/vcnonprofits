import { describe, expect, it } from 'vitest';
import { FeedParseError, parseFeed, resolveLink, xmlRawToHtml } from './parse';

const FEED_URL = 'https://example.org/feed.xml';

const RSS2 = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Food Share of Ventura County &amp; friends</title>
    <link>https://example.org/</link>
    <description>Feed description</description>
    <item>
      <title>Warehouse opens in Oxnard</title>
      <link>/news/warehouse</link>
      <guid isPermaLink="false">post-1</guid>
      <description>&lt;p&gt;Tom &amp;amp; Jerry &lt;b&gt;visit&lt;/b&gt; the floor.&lt;/p&gt;&lt;p&gt;Second paragraph.&lt;/p&gt;</description>
      <pubDate>Mon, 06 Sep 2021 12:00:00 GMT</pubDate>
    </item>
    <item>
      <title><![CDATA[Volunteers needed <em>now</em>]]></title>
      <link>https://example.org/news/volunteers</link>
      <description><![CDATA[<p>Join us &nbsp;on Saturday &hellip;</p>]]></description>
      <content:encoded><![CDATA[<p>Full body</p>]]></content:encoded>
      <dc:date>2021-09-07T08:00:00Z</dc:date>
    </item>
    <item>
      <title>Permalink guid only</title>
      <guid>https://example.org/news/permalink</guid>
      <pubDate>not a date</pubDate>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">Startup Ventura</title>
  <link rel="self" href="https://example.org/atom.xml"/>
  <entry>
    <id>urn:uuid:1</id>
    <title type="html">Twelve startups &lt;em&gt;graduate&lt;/em&gt;</title>
    <link rel="self" type="application/atom+xml" href="https://example.org/entry/1.atom"/>
    <link rel="enclosure" href="https://example.org/photo.jpg"/>
    <link rel="alternate" type="text/html" href="/entry/1"/>
    <summary type="html">&lt;p&gt;Forty jobs stay in the county.&lt;/p&gt;</summary>
    <published>2026-10-01T17:00:00-07:00</published>
    <updated>2026-10-02T17:00:00-07:00</updated>
  </entry>
  <entry>
    <id>https://example.org/entry/2</id>
    <title>Second</title>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Body <strong>text</strong>.</p><p>Two</p></div></content>
    <updated>2026-10-03T00:00:00Z</updated>
  </entry>
</feed>`;

const RDF = `<?xml version="1.0"?>
<rdf:RDF xmlns="http://purl.org/rss/1.0/" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel rdf:about="https://example.org/">
    <title>Ojai Valley Land Conservancy</title>
  </channel>
  <item rdf:about="https://example.org/trail-reopens">
    <title>Trail reopens after the storm</title>
    <link>https://example.org/trail-reopens</link>
    <description>Four hundred volunteers &amp; a long weekend.</description>
    <dc:date>2026-03-01T09:00:00Z</dc:date>
  </item>
</rdf:RDF>`;

describe('parseFeed with RSS 2.0', () => {
  const feed = parseFeed(RSS2, FEED_URL);

  it('reads the channel title with entities decoded', () => {
    expect(feed.format).toBe('rss');
    expect(feed.title).toBe('Food Share of Ventura County & friends');
    expect(feed.items).toHaveLength(3);
  });

  it('reads guid, resolves a relative link and parses pubDate', () => {
    const item = feed.items[0];
    expect(item.guid).toBe('post-1');
    expect(item.link).toBe('https://example.org/news/warehouse');
    expect(item.title).toBe('Warehouse opens in Oxnard');
    expect(item.publishedAt?.toISOString()).toBe('2021-09-06T12:00:00.000Z');
  });

  it('strips tags and decodes entities in the summary, keeping paragraphs', () => {
    expect(feed.items[0].summary).toBe('Tom & Jerry visit the floor.\n\nSecond paragraph.');
  });

  it('handles CDATA titles and descriptions and dc:date', () => {
    const item = feed.items[1];
    expect(item.guid).toBeNull();
    expect(item.title).toBe('Volunteers needed now');
    expect(item.summary).toBe('Join us on Saturday …');
    expect(item.publishedAt?.toISOString()).toBe('2021-09-07T08:00:00.000Z');
  });

  it('uses a permalink guid as the link when there is no link, and nulls a bad date', () => {
    const item = feed.items[2];
    expect(item.link).toBe('https://example.org/news/permalink');
    expect(item.guid).toBe('https://example.org/news/permalink');
    expect(item.publishedAt).toBeNull();
    expect(item.summary).toBe('');
  });

  it('tolerates a single item that the parser returns as an object', () => {
    const single = parseFeed(
      '<rss><channel><title>One</title><item><title>Only</title><link>https://example.org/only</link></item></channel></rss>',
      FEED_URL,
    );
    expect(single.items).toHaveLength(1);
    expect(single.items[0].title).toBe('Only');
  });
});

describe('parseFeed with Atom', () => {
  const feed = parseFeed(ATOM, FEED_URL);

  it('reads the feed title and entries', () => {
    expect(feed.format).toBe('atom');
    expect(feed.title).toBe('Startup Ventura');
    expect(feed.items).toHaveLength(2);
  });

  it('prefers the alternate link from an array of links and resolves it', () => {
    expect(feed.items[0].link).toBe('https://example.org/entry/1');
  });

  it('reads id, an HTML title, the summary and published over updated', () => {
    const item = feed.items[0];
    expect(item.guid).toBe('urn:uuid:1');
    expect(item.title).toBe('Twelve startups graduate');
    expect(item.summary).toBe('Forty jobs stay in the county.');
    expect(item.publishedAt?.toISOString()).toBe('2026-10-02T00:00:00.000Z');
  });

  it('falls back to an http id as the link and flattens xhtml content', () => {
    const item = feed.items[1];
    expect(item.link).toBe('https://example.org/entry/2');
    expect(item.summary).toBe('Body text.\n\nTwo');
    expect(item.publishedAt?.toISOString()).toBe('2026-10-03T00:00:00.000Z');
  });

  it('accepts a single entry with a single link object', () => {
    const single = parseFeed(
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>S</title><entry><id>a</id><title>A</title><link href="https://example.org/a"/></entry></feed>',
      FEED_URL,
    );
    expect(single.items).toHaveLength(1);
    expect(single.items[0].link).toBe('https://example.org/a');
  });

  it('never links to a self or enclosure link: an http id wins, else the entry has no link', () => {
    const feed = parseFeed(
      [
        '<feed xmlns="http://www.w3.org/2005/Atom"><title>S</title>',
        '<entry><id>https://example.org/entry/9</id><title>Nine</title>',
        '<link rel="enclosure" type="image/jpeg" href="https://example.org/photo.jpg"/>',
        '<link rel="self" href="https://example.org/entry/9.atom"/></entry>',
        '<entry><id>urn:uuid:10</id><title>Ten</title>',
        '<link rel="enclosure" type="audio/mpeg" href="https://example.org/ten.mp3"/></entry>',
        '</feed>',
      ].join(''),
      FEED_URL,
    );
    expect(feed.items[0].link).toBe('https://example.org/entry/9');
    expect(feed.items[1].link).toBeNull();
  });
});

describe('parseFeed with RSS 1.0 (RDF)', () => {
  const feed = parseFeed(RDF, FEED_URL);

  it('reads items beside the channel, with rdf:about as the guid', () => {
    expect(feed.format).toBe('rdf');
    expect(feed.title).toBe('Ojai Valley Land Conservancy');
    expect(feed.items).toHaveLength(1);
    const item = feed.items[0];
    expect(item.guid).toBe('https://example.org/trail-reopens');
    expect(item.link).toBe('https://example.org/trail-reopens');
    expect(item.summary).toBe('Four hundred volunteers & a long weekend.');
    expect(item.publishedAt?.toISOString()).toBe('2026-03-01T09:00:00.000Z');
  });
});

describe('parseFeed errors', () => {
  it('throws FeedParseError on XML that is not a feed', () => {
    expect(() => parseFeed('<html><body><p>Not a feed</p></body></html>', FEED_URL)).toThrow(
      FeedParseError,
    );
    expect(() => parseFeed('<opml version="2.0"><body/></opml>', FEED_URL)).toThrow(FeedParseError);
  });

  it('throws FeedParseError on text that is not XML and on empty input', () => {
    expect(() => parseFeed('just some text', FEED_URL)).toThrow(FeedParseError);
    expect(() => parseFeed('', FEED_URL)).toThrow(FeedParseError);
  });

  it('names the error so callers can tell it from a network failure', () => {
    try {
      parseFeed('<html/>', FEED_URL);
    } catch (error) {
      expect(error).toBeInstanceOf(FeedParseError);
      expect((error as Error).name).toBe('FeedParseError');
    }
  });
});

describe('resolveLink', () => {
  it('resolves relative links against the feed address', () => {
    expect(resolveLink('/a/b', 'https://example.org/feeds/rss.xml')).toBe(
      'https://example.org/a/b',
    );
    expect(resolveLink('c', 'https://example.org/feeds/rss.xml')).toBe(
      'https://example.org/feeds/c',
    );
  });

  it('keeps absolute http links as written and drops other schemes', () => {
    expect(resolveLink('https://other.org/x?y=1', FEED_URL)).toBe('https://other.org/x?y=1');
    expect(resolveLink('javascript:alert(1)', FEED_URL)).toBeNull();
    expect(resolveLink('mailto:a@b.org', FEED_URL)).toBeNull();
    expect(resolveLink('  ', FEED_URL)).toBeNull();
  });
});

describe('xmlRawToHtml', () => {
  it('unwraps CDATA as is and decodes entities elsewhere', () => {
    expect(xmlRawToHtml('&lt;p&gt;a&lt;/p&gt;<![CDATA[<b>&amp;</b>]]>&amp;amp;')).toBe(
      '<p>a</p><b>&amp;</b>&amp;',
    );
  });
});

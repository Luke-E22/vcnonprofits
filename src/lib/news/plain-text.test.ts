import { describe, expect, it } from 'vitest';
import {
  collapseToLine,
  decodeHtmlEntities,
  dropElements,
  htmlToPlainText,
  stripComments,
} from './plain-text';

describe('decodeHtmlEntities', () => {
  it('decodes named, decimal and hex entities', () => {
    expect(decodeHtmlEntities('Tom &amp; Jerry &lt;3 &#169; &#x2026; &eacute; &Eacute;')).toBe(
      'Tom & Jerry <3 © … é É',
    );
  });

  it('decodes in one pass so a double-encoded entity comes down one level', () => {
    expect(decodeHtmlEntities('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;');
  });

  it('leaves unknown and out of range entities alone', () => {
    expect(decodeHtmlEntities('&unknown; &#0; &#x110000;')).toBe('&unknown; &#0; &#x110000;');
  });
});

describe('htmlToPlainText', () => {
  it('strips tags and decodes entities after the tags are gone', () => {
    expect(htmlToPlainText('<p>Tom &amp; Jerry <b>visit</b>.</p>')).toBe('Tom & Jerry visit.');
    expect(htmlToPlainText('Shows &lt;b&gt; as text')).toBe('Shows <b> as text');
  });

  it('keeps paragraph breaks from block elements and line breaks', () => {
    expect(htmlToPlainText('<p>One</p><p>Two</p><div>Three<br>Four</div>')).toBe(
      'One\n\nTwo\n\nThree\nFour',
    );
  });

  it('drops scripts, styles and comments with their contents', () => {
    expect(
      htmlToPlainText('<p>Keep</p><script>alert(1)</script><style>p{}</style><!-- gone -->'),
    ).toBe('Keep');
  });

  it('collapses runs of whitespace and no-break spaces', () => {
    expect(htmlToPlainText('Join us &nbsp;on   Saturday\n\n\n\nat noon')).toBe(
      'Join us on Saturday\n\nat noon',
    );
  });

  it('leaves an unclosed opener as a plain tag and keeps the text after it', () => {
    expect(htmlToPlainText('<script>Keep this')).toBe('Keep this');
    expect(htmlToPlainText('<svg/> after a self-closing svg <svg><circle/></svg> end')).toBe(
      'after a self-closing svg end',
    );
  });

  it('matches tag names in any case and treats a line break with attributes as a line break', () => {
    expect(htmlToPlainText('<P>One<BR class="x">Two</P><SCRIPT>x</SCRIPT><Style>y</STYLE >')).toBe(
      'One\nTwo',
    );
  });

  it('keeps a lone angle bracket as text', () => {
    expect(htmlToPlainText('We <3 volunteers and 2 < 3 < 4')).toBe(
      'We <3 volunteers and 2 < 3 < 4',
    );
    expect(htmlToPlainText('<b>bold</b> then a stray <b')).toBe('bold then a stray <b');
    expect(htmlToPlainText('<!-- open comment <p>gone')).toBe('');
  });

  it('runs in linear time on a document that is nothing but unclosed openers', () => {
    const started = performance.now();
    expect(htmlToPlainText(`${'<script>'.repeat(200_000)}x`)).toBe('x');
    expect(htmlToPlainText(`${'<h1>'.repeat(200_000)}x`)).toBe('x');
    expect(htmlToPlainText('<a '.repeat(200_000)).startsWith('<a <a <a')).toBe(true);
    expect(htmlToPlainText('< '.repeat(200_000)).startsWith('< < <')).toBe(true);
    expect(htmlToPlainText('<!--'.repeat(200_000))).toBe('');
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('dropElements and stripComments', () => {
  it('removes the named elements with their contents and nothing else', () => {
    expect(dropElements('<h1>Title</h1><p>Body</p><H2 class="x">Sub</H2>x', ['h1', 'h2'])).toBe(
      '<p>Body</p>x',
    );
    expect(dropElements('<h1>no close<p>stays</p>', ['h1'])).toBe('<h1>no close<p>stays</p>');
    expect(dropElements('<p>unchanged</p>', [])).toBe('<p>unchanged</p>');
  });

  it('removes comments and swallows an unclosed one', () => {
    expect(stripComments('a<!-- b -->c<!-- d')).toBe('ac');
  });
});

describe('collapseToLine', () => {
  it('makes one trimmed line', () => {
    expect(collapseToLine('  a\n b\t\tc  ')).toBe('a b c');
  });
});

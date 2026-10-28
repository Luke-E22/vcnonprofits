import { describe, expect, it } from 'vitest';
import tokens from '@/design/tokens.json';
import { escapeHtml, renderEmailLayout } from './layout';
import { SITE_NAME, siteUrl } from './site-url';
import { emailColor, emailRadius, emailSpace, emailType } from './tokens';

type ColorToken = { name: string; value: string | { light: string; dark: string } };
const colorTokens = tokens.color.tokens as unknown as ColorToken[];
const light = (name: string) => {
  const value = colorTokens.find((t) => t.name === name)?.value;
  return typeof value === 'string' ? value : value?.light;
};

describe('email tokens', () => {
  it('reads light hex values from tokens.json and resolves aliases', () => {
    expect(emailColor('surface')).toBe(light('surface'));
    expect(emailColor('navy')).toBe(light('navy'));
    expect(emailColor('link')).toBe(light('pacific'));
    expect(emailColor('navy', 'dark')).not.toBe(emailColor('navy'));
    expect(emailSpace('space-4')).toBe('16px');
    expect(emailRadius('radius-md')).toBe('8px');
    expect(emailType('body').fontSize).toBe('16px');
    expect(() => emailColor('not-a-token')).toThrow();
  });
});

describe('renderEmailLayout', () => {
  const html = renderEmailLayout({ title: 'A <test>', bodyHtml: '<p>Hello</p>' });

  it('uses the sand ground, navy text tokens, system fonts and a 16px body', () => {
    expect(html).toContain(`background:${light('surface')}`);
    expect(html).toContain(`color:${light('ink')}`);
    expect(html).toContain('font-size:16px');
    expect(html).toContain('system-ui');
    expect(html).toContain('<p>Hello</p>');
    expect(html).toContain('<title>A &lt;test&gt;</title>');
  });

  it('signs off with the site name and URL and makes no deductibility or lobbying claim', () => {
    expect(html).toContain(SITE_NAME);
    expect(html).toContain(siteUrl());
    expect(html.toLowerCase()).not.toMatch(/deduct|lobby|501\(c\)/);
  });

  it('has no em dash', () => {
    expect(html).not.toContain('\u2014');
  });
});

describe('escapeHtml', () => {
  it('escapes the five characters that matter', () => {
    expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;',
    );
  });
});

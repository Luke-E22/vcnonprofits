// Build the plain text and HTML versions of an email from one list of blocks, so the two never
// drift, and sign both off with the site name and URL.

import { escapeHtml, renderEmailLayout } from './layout';
import { SITE_NAME, siteUrl } from './site-url';
import { emailColor, emailRadius, emailSpace, emailTypeCss } from './tokens';

/** A status marker beside an entry title: the Tag component in email (gold Featured, kelp Verified). */
export type EmailTag = { label: string; color: 'gold' | 'kelp' };

export type EmailEntry = { title: string; href?: string; lines: string[]; tag?: EmailTag };

export type EmailBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'button'; label: string; href: string }
  | { type: 'list'; items: string[] }
  | { type: 'entries'; entries: EmailEntry[] }
  | { type: 'caption'; text: string };

export type EmailContent = { subject: string; text: string; html: string };

export type ComposeEmailInput = {
  subject: string;
  /** The heading at the top of the card. Defaults to the subject. */
  heading?: string;
  blocks: EmailBlock[];
};

export const paragraph = (text: string): EmailBlock => ({ type: 'paragraph', text });
export const heading = (text: string): EmailBlock => ({ type: 'heading', text });
export const button = (label: string, href: string): EmailBlock => ({
  type: 'button',
  label,
  href,
});
export const list = (items: string[]): EmailBlock => ({ type: 'list', items });
export const entries = (items: EmailEntry[]): EmailBlock => ({ type: 'entries', entries: items });
export const caption = (text: string): EmailBlock => ({ type: 'caption', text });

/** In plain text the tag label joins the first line: "Thousand Oaks, Featured". */
function linesWithTag(entry: EmailEntry): string[] {
  if (!entry.tag) return entry.lines;
  const [first, ...rest] = entry.lines;
  return first === undefined ? [entry.tag.label] : [`${first}, ${entry.tag.label}`, ...rest];
}

/** The Tag component in email: label style, uppercase, soft ground, pill radius, no icon. */
function tagHtml({ label, color }: EmailTag): string {
  return `<span style="display:inline-block;padding:${emailSpace('space-1')} ${emailSpace('space-3')};border-radius:${emailRadius('radius-pill')};background:${emailColor(`${color}-soft`)};color:${emailColor(color)};${emailTypeCss('label')};text-transform:uppercase;white-space:nowrap;">${escapeHtml(label)}</span>`;
}

function blockToText(block: EmailBlock): string {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
    case 'caption':
      return block.text;
    case 'button':
      return `${block.label}: ${block.href}`;
    case 'list':
      return block.items.map((item) => `- ${item}`).join('\n');
    case 'entries':
      return block.entries
        .map((entry) =>
          [entry.title, ...linesWithTag(entry), entry.href ?? ''].filter(Boolean).join('\n'),
        )
        .join('\n\n');
  }
}

function blockToHtml(block: EmailBlock): string {
  const gap = emailSpace('space-4');
  const bodyCss = `${emailTypeCss('body')};color:${emailColor('ink')}`;
  switch (block.type) {
    case 'paragraph':
      return `<p style="margin:0 0 ${gap};${bodyCss};">${escapeHtml(block.text)}</p>`;
    case 'heading':
      return `<h2 style="margin:${emailSpace('space-5')} 0 ${emailSpace('space-3')};${emailTypeCss('heading-2')};color:${emailColor('navy')};">${escapeHtml(block.text)}</h2>`;
    case 'button':
      return [
        `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 ${emailSpace('space-5')};">`,
        `<tr><td style="background:${emailColor('navy')};border:1px solid ${emailColor('navy-edge')};border-radius:${emailRadius('radius-md')};">`,
        `<a href="${escapeHtml(block.href)}" style="display:inline-block;padding:${emailSpace('space-3')} ${emailSpace('space-4')};${emailTypeCss('button')};color:${emailColor('on-navy')};text-decoration:none;">${escapeHtml(block.label)}</a>`,
        '</td></tr>',
        '</table>',
        `<p style="margin:0 0 ${gap};${emailTypeCss('body-sm')};color:${emailColor('ink-muted')};">Or open this link: <a href="${escapeHtml(block.href)}" style="color:${emailColor('link')};">${escapeHtml(block.href)}</a></p>`,
      ].join('\n');
    case 'list':
      return `<ul style="margin:0 0 ${gap};padding-left:${emailSpace('space-5')};${bodyCss};">${block.items
        .map((item) => `<li style="margin:0 0 ${emailSpace('space-2')};">${escapeHtml(item)}</li>`)
        .join('')}</ul>`;
    case 'entries':
      return block.entries
        .map((entry) => {
          const title = entry.href
            ? `<a href="${escapeHtml(entry.href)}" style="color:${emailColor('link')};">${escapeHtml(entry.title)}</a>`
            : escapeHtml(entry.title);
          const tag = entry.tag ? ` ${tagHtml(entry.tag)}` : '';
          const lines = entry.lines.map((line) => `<br>${escapeHtml(line)}`).join('');
          return `<p style="margin:0 0 ${gap};${bodyCss};"><strong style="${emailTypeCss('body-strong')};">${title}</strong>${tag}${lines}</p>`;
        })
        .join('\n');
    case 'caption':
      return `<p style="margin:0 0 ${gap};${emailTypeCss('caption')};color:${emailColor('ink-muted')};">${escapeHtml(block.text)}</p>`;
  }
}

/** Plain text and HTML from the same blocks. Both end with the site name and URL. */
export function composeEmail({ subject, heading: title, blocks }: ComposeEmailInput): EmailContent {
  const url = siteUrl();
  const cardTitle = title ?? subject;
  const text = [...blocks.map(blockToText), `${SITE_NAME}\n${url}`].join('\n\n');
  const bodyHtml = [
    `<h1 style="margin:0 0 ${emailSpace('space-4')};${emailTypeCss('heading-1')};color:${emailColor('navy')};">${escapeHtml(cardTitle)}</h1>`,
    ...blocks.map(blockToHtml),
  ].join('\n');
  return { subject, text, html: renderEmailLayout({ title: subject, bodyHtml }) };
}

/** "1 claim", "2 claims". */
export function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** "October 24, 2026" in Ventura County's time zone, the running-text format in BRAND.md. */
export function longDate(value: Date | string): string {
  if (typeof value === 'string') return value;
  return value.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/Los_Angeles',
  });
}

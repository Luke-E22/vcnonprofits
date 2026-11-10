import { describe, expect, it } from 'vitest';
import {
  dropHiddenElements,
  findDonateCandidates,
  isKnownDonationHost,
  markupWithoutCode,
  refreshLeavesSite,
  siteSection,
  verifyDonateLink,
  withoutTracking,
  type DonateCandidate,
} from './donate-link';
import type { PageFetcher, PageResponse } from './site-fetch';

const PAGE = 'https://www.example.org/';

function candidates(html: string, pageUrl = PAGE): DonateCandidate[] {
  return findDonateCandidates(html, pageUrl);
}

function urls(html: string, pageUrl = PAGE): string[] {
  return candidates(html, pageUrl).map((candidate) => candidate.url);
}

describe('findDonateCandidates', () => {
  it('finds a plain donate link and resolves it against the page', () => {
    expect(candidates('<a href="/donate">Donate</a>')).toEqual([
      { url: 'https://www.example.org/donate', via: 'own_site', score: 130 },
    ]);
  });

  it.each([
    ['single quotes', `<a href='/donate'>Donate now</a>`],
    ['no quotes', `<a href=/donate>Donate now</a>`],
    ['capitals', `<A HREF="/donate">DONATE NOW</A>`],
    [
      'an anchor split across lines',
      `<a\n  class="btn"\n  href="/donate"\n>\n  Donate\n  now\n</a>`,
    ],
    ['a nested span', `<a href="/donate"><span class="x"><b>Donate</b> now</span></a>`],
    ['a right angle inside an attribute', `<a data-x="a>b" href="/donate">Donate</a>`],
    ['an href encoded with entities', `<a href="&#x2F;donate">Donate</a>`],
    ['extra punctuation in the text', `<a href="/donate">Donate Now!!</a>`],
  ])('reads %s', (_label, html) => {
    expect(urls(html)).toEqual(['https://www.example.org/donate']);
  });

  it.each([
    ['a relative path', 'give/now.html', '/about/index.html', '/about/give/now.html'],
    ['a parent path', '../donate', '/about/team/', '/about/donate'],
    ['a path from the root', '/donate', '/about/team/', '/donate'],
  ])('resolves %s', (_label, href, pagePath, expected) => {
    const pageUrl = `https://www.example.org${pagePath}`;
    expect(urls(`<a href="${href}">Give now</a>`, pageUrl)).toEqual([
      `https://www.example.org${expected}`,
    ]);
  });

  it('honors a base tag when resolving', () => {
    const html = `<base href="https://www.example.org/en/"><a href="donate">Donate</a>`;
    expect(urls(html)).toEqual(['https://www.example.org/en/donate']);
  });

  it('rejects a link whose base tag sends it off the site', () => {
    const html = `<base href="https://stranger.example/"><a href="/donate">Donate</a>`;
    expect(urls(html)).toEqual([]);
  });

  it.each([
    ['text', '<a href="/our-page">Give today</a>'],
    ['make a donation', '<a href="/our-page">Make a donation</a>'],
    ['make a gift', '<a href="/our-page">Make a gift</a>'],
    ['contribute', '<a href="/our-page">Contribute</a>'],
    ['support us, the weak signal', '<a href="/our-page">Support us</a>'],
    ['donate inside a longer label', '<a href="/our-page">Click here to donate</a>'],
    ['an aria label on an icon link', '<a href="/our-page" aria-label="Donate"></a>'],
    ['the alt text of a button image', '<a href="/our-page"><img src="x.png" alt="Donate"></a>'],
    ['a tithe link', '<a href="/our-page">Tithe</a>'],
  ])('accepts a signal in the link text: %s', (_label, html) => {
    expect(urls(html)).toEqual(['https://www.example.org/our-page']);
  });

  it.each([
    '/donate',
    '/donations',
    '/give',
    '/giving',
    '/ways-to-give',
    '/contribute',
    '/donate-1',
    '/donate.html',
    '/support/donate/',
    '/Donate',
  ])('accepts a signal in the address: %s', (path) => {
    expect(urls(`<a href="${path}">Learn more</a>`)).toHaveLength(1);
  });

  it('treats a giving subdomain of the site as its own site', () => {
    const html = '<a href="https://give.example.org/spring">Donate</a>';
    expect(candidates(html)[0]).toMatchObject({
      url: 'https://give.example.org/spring',
      via: 'own_site',
    });
  });

  it.each([
    ['a mailto link', '<a href="mailto:give@example.org">Donate</a>'],
    ['a phone link', '<a href="tel:+18055550100">Donate</a>'],
    ['a javascript link', '<a href="javascript:void(0)">Donate</a>'],
    ['a fragment-only link', '<a href="#donate">Donate</a>'],
    ['an empty href', '<a href="">Donate</a>'],
    ['no href at all', '<a name="donate">Donate</a>'],
    ['a link back to this page', '<a href="https://www.example.org/#donate">Donate</a>'],
    ['the home page', '<a href="/">Donate</a>'],
    ['a commented-out link', '<!-- <a href="/donate">Donate</a> -->'],
    ['a link inside a script', '<script>var a = \'<a href="/donate">Donate</a>\';</script>'],
    ['a link inside a template', '<template><a href="/donate">Donate</a></template>'],
    ['a PDF of a mail-in form', '<a href="/files/donate.pdf">Donate</a>'],
    ['ordinary text', '<a href="/about">About us</a>'],
    ['a sentence that uses the word give', '<a href="/contact">Give us a call today</a>'],
    ['thanksgiving', '<a href="/events/thanksgiving">Thanksgiving dinner</a>'],
  ])('skips %s', (_label, html) => {
    expect(urls(html)).toEqual([]);
  });

  it.each([
    ['another nonprofit', '<a href="https://www.redcross.org/donate">Donate</a>'],
    [
      'another nonprofit on a lookalike',
      '<a href="https://example.org.stranger.example/donate">Donate</a>',
    ],
    ['a personal Venmo', '<a href="https://venmo.com/u/someone">Donate</a>'],
    ['a Cash App tag', '<a href="https://cash.app/$someone">Donate</a>'],
    ['a plain GoFundMe', '<a href="https://www.gofundme.com/f/someone">Donate</a>'],
    ['an Amazon list', '<a href="https://www.amazon.com/hz/wishlist/ls/ABC">Donate</a>'],
    ['a fake platform', '<a href="https://givebutter.com.stranger.example/x">Donate</a>'],
    [
      'a user name dressed as a platform',
      '<a href="https://paypal.com@stranger.example/donate">Donate</a>',
    ],
    ['the wrong PayPal page', '<a href="https://www.paypal.com/us/home">Donate</a>'],
  ])('rejects a link to %s', (_label, html) => {
    expect(urls(html)).toEqual([]);
  });

  it.each([
    'Donate a car',
    'Donate your car',
    'Donate your vehicle',
    'Boat donations',
    'Donate goods',
    'Donate clothing',
    'Donate furniture',
    'Donate food',
    'Donate blood',
    'Donate plasma',
    'Donate hair',
    'Donate items',
    'Donate household items',
    'In-kind donations',
    'Give in kind',
    'Our wish list',
    'Donate from our wish list',
    'Donate to our thrift store',
    'Shop and donate on Amazon',
    'Donate your time',
  ])('rejects a link that gives something other than money: %s', (label) => {
    expect(urls(`<a href="/our-page">${label}</a>`)).toEqual([]);
  });

  it.each([
    '/donate-a-car',
    '/donate/vehicle',
    '/car-donation',
    '/food-donations',
    '/donate/in-kind',
    '/donate/wish-list',
    '/give/blood',
    '/thrift/donate',
  ])('rejects an address that gives something other than money: %s', (path) => {
    expect(urls(`<a href="${path}">Donate</a>`)).toEqual([]);
  });

  it.each([
    ['a store', '/store/donate', 'Donate'],
    ['a shop', '/shop', 'Give'],
    ['a shop subdomain', 'https://shop.example.org/donate', 'Donate'],
    ['volunteering', '/volunteer', 'Volunteer and give'],
    ['a sponsorship page', '/sponsorship/donate', 'Donate'],
    ['a sponsor link', '/our-page', 'Become a sponsor, donate'],
    ['membership', '/membership/give', 'Give'],
    ['a request form for a donation', '/donation-requests', 'Donation requests'],
    ['planned giving', '/planned-giving', 'Planned giving'],
    ['an IRA rollover page', '/donate/ira_rollover_gifts/', 'IRA Rollover Gifts'],
    ['a giving tree', '/giving/tree', 'Giving tree'],
  ])('rejects %s link', (_label, href, text) => {
    expect(urls(`<a href="${href}">${text}</a>`)).toEqual([]);
  });

  it('keeps a recipient that happens to be named after a thing, on the site itself', () => {
    expect(urls('<a href="/support">Donate to Food Share</a>')).toEqual([
      'https://www.example.org/support',
    ]);
  });

  it('does not trust a recipient it cannot place on a platform', () => {
    expect(urls('<a href="https://givebutter.com/other-org">Donate to Hope House</a>')).toEqual([]);
  });

  it.each([
    ['words after the verb', '<a href="https://givebutter.com/h">Donate now to Hope House</a>'],
    ['today', '<a href="https://givebutter.com/h">Give today to Hope House</a>'],
    [
      'words before it too',
      '<a href="https://givebutter.com/h">Please donate directly to Hope</a>',
    ],
    ['a verb other than donate', '<a href="https://givebutter.com/h">Contribute now to Hope</a>'],
    ['the aria label', '<a href="https://givebutter.com/h" aria-label="Donate to Hope">Donate</a>'],
    ['the title', '<a href="https://givebutter.com/h" title="Give to Hope House">Give</a>'],
    [
      'the alt text',
      '<a href="https://givebutter.com/h"><img alt="Donate to Hope" src="a.png"></a>',
    ],
    ['our friends', '<a href="https://givebutter.com/h">Donate to our friends at Hope</a>'],
    ['our partners', '<a href="https://givebutter.com/h">Donate to our partner, Hope House</a>'],
  ])('reads a recipient on a platform from %s', (_label, html) => {
    expect(urls(html)).toEqual([]);
  });

  it.each(['Donate to us', 'Donate to our mission', 'Donate to this campaign', 'Donate now'])(
    'keeps a platform link that says: %s',
    (label) => {
      expect(urls(`<a href="https://givebutter.com/acme">${label}</a>`)).toHaveLength(1);
    },
  );

  it('leaves a recipient on our own page alone', () => {
    expect(urls('<a href="/support">Donate now to Hope House</a>')).toHaveLength(1);
  });

  it('accepts a known platform with a campaign of its own', () => {
    expect(candidates('<a href="https://givebutter.com/springdrive">Donate</a>')).toEqual([
      { url: 'https://givebutter.com/springdrive', via: 'platform', score: 100 },
    ]);
  });

  it('takes a donate path on a platform without any link text', () => {
    const html = `<a href="https://www.paypal.com/donate?hosted_button_id=ABC123"><span></span></a>`;
    expect(urls(html)).toEqual(['https://www.paypal.com/donate?hosted_button_id=ABC123']);
  });

  it('reads a PayPal button that is only a picture from its file name', () => {
    const html = `<a href="https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&amp;hosted_button_id=ABC123"><img src="/images/btn_donate_LG.gif"></a>`;
    expect(urls(html)).toEqual([
      'https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=ABC123',
    ]);
  });

  it('does not read a picture file name as a signal on the site itself', () => {
    expect(urls('<a href="/about"><img src="/donate-thermometer.png"></a>')).toEqual([]);
  });

  it.each([
    ['its home page', 'https://www.givelively.org/', 'Donate'],
    ['the home page with tracking only', 'https://www.zeffy.com/?utm_source=footer', 'Donate'],
    ['the home page with a referrer', 'https://www.zeffy.com/?ref=footer', 'Donate'],
    ['the home page in a language', 'https://givebutter.com/?lang=en', 'Donate'],
    ['the home page of a host it keeps', 'https://give.tithe.ly/?formId=abc-123', 'Give'],
    ['a language home page', 'https://donorbox.org/en', 'Donate'],
    ['a language home page with a region', 'https://www.zeffy.com/en-US/', 'Donate'],
    ['a help site it keeps', 'https://learn.zeffy.com/', 'Donate'],
    ['the home of a host it runs campaigns on', 'https://charity.gofundme.com/', 'Donate'],
    ['a footer credit', 'https://www.bloomerang.co/product', 'Powered by Bloomerang'],
  ])('rejects a platform link to %s', (_label, href, text) => {
    expect(urls(`<a href="${href}">${text}</a>`)).toEqual([]);
  });

  it('accepts an account that has a platform subdomain of its own', () => {
    expect(urls('<a href="https://acme.kindful.com/">Donate</a>')).toEqual([
      'https://acme.kindful.com/',
    ]);
  });

  it.each([
    ['a hosted button', 'https://www.paypal.com/donate?hosted_button_id=ABC123'],
    [
      'a hosted button on the old path',
      'https://www.paypal.com/cgi-bin/webscr?hosted_button_id=AB',
    ],
    ['a business', 'https://www.paypal.com/cgi-bin/webscr?cmd=_donations&amp;business=a%40b.org'],
    ['a campaign', 'https://www.paypal.com/donate?campaign_id=CAMP1'],
    ['a name after paypalme', 'https://www.paypal.com/paypalme/acme'],
    ['a short name', 'https://paypal.me/acme'],
  ])('accepts PayPal with %s', (_label, href) => {
    expect(urls(`<a href="${href}">Donate</a>`)).toHaveLength(1);
  });

  it.each([
    ['the bare donate page', 'https://www.paypal.com/donate'],
    ['the bare donate page with a slash', 'https://www.paypal.com/donate/'],
    ['the old path alone', 'https://www.paypal.com/cgi-bin/webscr'],
    ['the old path and a command', 'https://www.paypal.com/cgi-bin/webscr?cmd=_donations'],
    ['an empty button id', 'https://www.paypal.com/donate?hosted_button_id='],
    ['a blank business', 'https://www.paypal.com/donate?business=%20'],
    ['paypalme with no name', 'https://www.paypal.com/paypalme/'],
    ['a one-time token', 'https://www.paypal.com/donate?token=abc123'],
  ])('rejects PayPal with %s, which pays nobody in particular', (_label, href) => {
    expect(urls(`<a href="${href}">Donate</a>`)).toEqual([]);
  });

  it('rejects a ticketing form on a platform', () => {
    expect(urls('<a href="https://www.zeffy.com/en-US/ticketing/gala">Donate</a>')).toEqual([]);
  });

  it('sends a platform link over https even when the page says http', () => {
    expect(urls('<a href="http://donorbox.org/spring">Donate</a>')).toEqual([
      'https://donorbox.org/spring',
    ]);
  });

  it('upgrades a link on the site to https when the page came over https', () => {
    expect(urls('<a href="http://www.example.org/donate">Donate</a>')).toEqual([
      'https://www.example.org/donate',
    ]);
    expect(urls('<a href="/donate">Donate</a>', 'http://www.example.org/')).toEqual([
      'http://www.example.org/donate',
    ]);
  });

  it('strips utm parameters and keeps the rest byte for byte', () => {
    const html = `<a href="https://donorbox.org/spring?utm_source=site&amp;default_interval=o&amp;UTM_Medium=x&amp;a=%20b">Donate</a>`;
    expect(urls(html)).toEqual(['https://donorbox.org/spring?default_interval=o&a=%20b']);
  });

  it('removes the question mark when only tracking was there', () => {
    expect(urls('<a href="/donate?utm_campaign=fall">Donate</a>')).toEqual([
      'https://www.example.org/donate',
    ]);
  });

  it('lists the same link once, with its best score', () => {
    const html = `<a href="/donate">Learn more</a><a href="/donate/">Donate</a><a href="/donate">Donate</a>`;
    expect(candidates(html)).toEqual([
      { url: 'https://www.example.org/donate/', via: 'own_site', score: 130 },
    ]);
  });

  it('orders the best first and breaks a tie toward the site itself', () => {
    const html = `
      <a href="/support">Support us</a>
      <a href="https://donorbox.org/spring">Support us</a>
      <a href="/gifts">Give now</a>
      <a href="/donate">Donate</a>`;
    expect(urls(html)).toEqual([
      'https://www.example.org/donate',
      'https://www.example.org/gifts',
      'https://www.example.org/support',
      'https://donorbox.org/spring',
    ]);
    const tie = `<a href="https://donorbox.org/a">Learn</a><a href="/donate">Donate</a>`;
    expect(candidates(tie)[0].via).toBe('own_site');
  });

  it('gives a platform no bonus, so the same signal on our own page comes first', () => {
    const html = `<a href="https://donorbox.org/other">Donate</a><a href="/get-involved">Donate</a>`;
    expect(candidates(html)).toEqual([
      { url: 'https://www.example.org/get-involved', via: 'own_site', score: 100 },
      { url: 'https://donorbox.org/other', via: 'platform', score: 100 },
    ]);
  });

  it('on a shared host counts only the same full host as the site', () => {
    const page = 'https://acme.wixsite.com/home';
    expect(
      urls(
        `<a href="https://acme.wixsite.com/home/donate">Donate</a>
         <a href="https://stranger.wixsite.com/home/donate">Donate</a>`,
        page,
      ),
    ).toEqual(['https://acme.wixsite.com/home/donate']);
  });

  it('on Google Sites counts only the same site path', () => {
    const page = 'https://sites.google.com/view/acme/home';
    expect(
      urls(
        `<a href="/view/acme/donate">Donate</a><a href="/view/stranger/donate">Donate</a>`,
        page,
      ),
    ).toEqual(['https://sites.google.com/view/acme/donate']);
  });

  it.each([
    ['a Facebook page', 'https://www.facebook.com/acme', 'https://www.facebook.com/donate/999'],
    ['a GoFundMe page', 'https://www.gofundme.com/f/acme', 'https://www.gofundme.com/f/donate-bob'],
    ['a Medium profile', 'https://medium.com/@acme', 'https://medium.com/@stranger/donate'],
    ['a Linktree page', 'https://linktr.ee/acme', 'https://linktr.ee/donate'],
    [
      'an Eventbrite page',
      'https://www.eventbrite.com/o/acme-1',
      'https://www.eventbrite.com/donate',
    ],
    [
      'a Google document',
      'https://docs.google.com/document/d/abc',
      'https://docs.google.com/donate',
    ],
    ['an old home page', 'https://home.earthlink.net/~acme/', 'https://home.earthlink.net/donate'],
  ])('takes no link on the same host from %s, where the path is the tenant', (_l, page, href) => {
    expect(urls(`<a href="${href}">Donate</a>`, page)).toEqual([]);
  });

  it('takes no sibling campaign from a page that is itself on a platform', () => {
    const page = 'https://givebutter.com/acme';
    expect(urls('<a href="/some-other-org">Donate</a>', page)).toEqual([]);
  });

  it('still takes a platform link from a page where the path is the tenant', () => {
    const page = 'https://linktr.ee/acme';
    expect(urls('<a href="https://donorbox.org/acme">Donate</a>', page)).toEqual([
      'https://donorbox.org/acme',
    ]);
  });

  it.each([
    ['a Wix tenant', 'https://acme.wixsite.com/site', 'https://acme.wixsite.com/site/donate'],
    ['a Weebly tenant', 'https://acme.weebly.com', 'https://acme.weebly.com/donate.html'],
    [
      'an Eventbrite organizer',
      'https://acme.eventbrite.com',
      'https://acme.eventbrite.com/donate',
    ],
  ])('keeps a link on the same host for %s', (_label, page, href) => {
    expect(urls(`<a href="${href}">Donate</a>`, page)).toEqual([href]);
  });

  it.each([
    ['the host Wix keeps for itself', 'https://www.wix.com/acme', 'https://www.wix.com/donate'],
    ['the bare WordPress host', 'https://wordpress.com/acme', 'https://wordpress.com/donate'],
  ])('takes no link from %s', (_label, page, href) => {
    expect(urls(`<a href="${href}">Donate</a>`, page)).toEqual([]);
  });

  it('returns nothing for a page address it cannot read', () => {
    expect(findDonateCandidates('<a href="/donate">Donate</a>', 'not a url')).toEqual([]);
  });

  it('survives a page of unclosed tags without slowing down', () => {
    const started = Date.now();
    expect(urls('<a href="x'.repeat(200_000))).toEqual([]);
    expect(urls('<a '.repeat(200_000))).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('ignores an href too long to be a real link, however short it would be stored', () => {
    expect(urls(`<a href="/donate?utm_source=${'x'.repeat(2048)}">Donate</a>`)).toEqual([]);
    expect(urls(`<a href="/donate?utm_source=${'x'.repeat(1000)}">Donate</a>`)).toEqual([
      'https://www.example.org/donate',
    ]);
  });

  it('ignores a host longer than any real host name', () => {
    const tooLong = `https://${'a.'.repeat(130)}example.org/donate`;
    expect(urls(`<a href="${tooLong}">Donate</a>`)).toEqual([]);
    const longest = `https://${'a.'.repeat(100)}example.org/donate`;
    expect(urls(`<a href="${longest}">Donate</a>`)).toHaveLength(1);
  });

  it('reads an address just under the length a link may be', () => {
    const href = `/donate?a=${'x'.repeat(100)}`;
    expect(urls(`<a href="${href}">Donate</a>`)).toEqual([`https://www.example.org${href}`]);
  });

  it('never offers a link longer than the edit forms take', () => {
    const fits = `/donate?a=${'x'.repeat(500 - 'https://www.example.org/donate?a='.length)}`;
    expect(urls(`<a href="${fits}">Donate</a>`)).toHaveLength(1);
    expect(urls(`<a href="${fits}y">Donate</a>`)).toEqual([]);
  });

  it('stays fast on a host of dots and on a path of digits', () => {
    const started = Date.now();
    expect(urls(`<a href="https://a${'.'.repeat(1900)}b/x">Donate</a>`.repeat(1000))).toEqual([]);
    expect(urls(`<a href="/${'1'.repeat(2000)}x">Learn more</a>`.repeat(1000))).toEqual([]);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('reads the number off the end of a path word and nothing else', () => {
    expect(urls('<a href="/donate-2024">Learn more</a>')).toHaveLength(1);
    expect(urls('<a href="/donate_7">Learn more</a>')).toHaveLength(1);
    expect(urls('<a href="/give2">Learn more</a>')).toHaveLength(1);
    expect(urls('<a href="/2024">Learn more</a>')).toEqual([]);
  });

  it('stays fast on a label of combining marks', () => {
    const marks = '\u0301\u0323'.repeat(100_000);
    const started = Date.now();
    expect(urls(`<a href="/about" aria-label="a${marks}" title="a${marks}">x</a>`)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('findDonateCandidates on a page with several platform accounts', () => {
  it('takes no platform link when two platforms each have an account', () => {
    const html = `<a href="https://donorbox.org/harbor">Donate</a>
      <a href="https://www.zeffy.com/en-US/donation-form/food">Donate</a>`;
    expect(urls(html)).toEqual([]);
  });

  it('takes no platform link when one platform has two accounts', () => {
    const html = `<a href="https://donorbox.org/harbor">Donate</a>
      <a href="https://donorbox.org/food-share">Donate</a>`;
    expect(urls(html)).toEqual([]);
  });

  it("still takes the page's own link", () => {
    const html = `<a href="/donate">Donate</a><a href="https://donorbox.org/harbor">Give</a>
      <a href="https://givebutter.com/food-share">Give</a>`;
    expect(urls(html)).toEqual(['https://www.example.org/donate']);
  });

  it('counts every PayPal button as one account', () => {
    const html = `<a href="https://www.paypal.com/donate?hosted_button_id=A">Donate</a>
      <a href="https://www.paypal.com/donate?hosted_button_id=B">Give</a>
      <a href="https://paypal.me/acme">Give now</a>`;
    expect(urls(html)).toHaveLength(3);
  });

  it('counts PayPal and any other platform as two', () => {
    const html = `<a href="https://www.paypal.com/donate?hosted_button_id=A">Donate</a>
      <a href="https://donorbox.org/harbor">Give</a>`;
    expect(urls(html)).toEqual([]);
  });

  it('counts every Stripe payment link as one account', () => {
    const html = `<a href="https://donate.stripe.com/abc">Give $25</a>
      <a href="https://donate.stripe.com/def">Donate</a>
      <a href="https://buy.stripe.com/ghi">Donate</a>`;
    expect(urls(html)).toHaveLength(3);
  });

  it('counts two forms under one account subdomain as one', () => {
    const html = `<a href="https://acme.kindful.com/a">Donate</a>
      <a href="https://acme.kindful.com/b">Give</a>`;
    expect(urls(html)).toHaveLength(2);
  });

  it.each([
    [
      'campaigns of one organization on a giving site',
      'https://secure.givelively.org/donate/acme/spring',
      'https://secure.givelively.org/donate/acme/fall',
    ],
    [
      'one Zeffy form with and without a language',
      'https://www.zeffy.com/en-US/donation-form/acme',
      'https://www.zeffy.com/donation-form/acme',
    ],
    ['one form and its embed', 'https://donorbox.org/acme', 'https://donorbox.org/embed/acme'],
  ])('counts %s as one', (_label, first, second) => {
    const html = `<a href="${first}">Donate</a><a href="${second}">Give</a>`;
    expect(urls(html)).toHaveLength(2);
  });

  it('counts DonorPerfect forms with one name as one account on any of its hosts', () => {
    const html = `<a href="https://interland3.donorperfect.net/weblink/weblink.aspx?name=E1&amp;id=1">Donate</a>
      <a href="https://wl.donorperfect.net/weblink/weblink.aspx?name=E1&amp;id=9">Give</a>`;
    expect(urls(html)).toHaveLength(2);
  });

  it('counts DonorPerfect forms with different names as two accounts', () => {
    const html = `<a href="https://interland3.donorperfect.net/weblink/weblink.aspx?name=E1&amp;id=1">Donate</a>
      <a href="https://interland3.donorperfect.net/weblink/weblink.aspx?name=E2&amp;id=1">Give</a>`;
    expect(urls(html)).toEqual([]);
  });

  it('reads the path for the campaigns GoFundMe runs on its charity host', () => {
    const html = `<a href="https://charity.gofundme.com/o/en/campaign/acme">Donate</a>
      <a href="https://charity.gofundme.com/o/en/campaign/harbor">Give</a>`;
    expect(urls(html)).toEqual([]);
  });

  it('tells accounts apart by the query when that is all that says who', () => {
    const html = `<a href="https://crm.bloomerang.co/HostedDonation?ApiKey=a">Donate</a>
      <a href="https://crm.bloomerang.co/HostedDonation?ApiKey=b">Give</a>`;
    expect(urls(html)).toEqual([]);
  });

  it('counts an account the page says is someone else', () => {
    const html = `<a href="https://donorbox.org/acme">Donate</a>
      <a href="https://donorbox.org/hope">Donate to Hope House</a>`;
    expect(urls(html)).toEqual([]);
  });

  it('does not count a platform link that says nothing about money', () => {
    const html = `<a href="https://donorbox.org/acme">Donate</a>
      <a href="https://www.bloomerang.co/product">Powered by Bloomerang</a>
      <a href="https://www.zeffy.com/en-US/ticketing/gala">Tickets</a>`;
    expect(urls(html)).toEqual(['https://donorbox.org/acme']);
  });
});

describe('findDonateCandidates on links a visitor cannot use', () => {
  const link = '<a href="https://donorbox.org/acme">Donate</a>';
  const shown = ['https://donorbox.org/acme'];

  it.each([
    ['the hidden attribute', `<div hidden>${link}</div>`],
    ['an inline display none', `<div style="display:none">${link}</div>`],
    [
      'an inline display none with spaces',
      `<div style="color: red; display : none !important">${link}</div>`,
    ],
    ['an inline visibility hidden', `<div style="visibility:hidden">${link}</div>`],
    ['aria-hidden', `<div aria-hidden="true">${link}</div>`],
    ['hidden on the link itself', '<a hidden href="https://donorbox.org/acme">Donate</a>'],
    [
      'aria-hidden on the link itself',
      '<a aria-hidden="TRUE" href="https://donorbox.org/acme">Donate</a>',
    ],
    [
      'display none on the link itself',
      '<a style="display:none" href="https://donorbox.org/acme">Donate</a>',
    ],
    ['a hidden element a few levels up', `<section hidden><div><p>${link}</p></div></section>`],
    ['a textarea of embed code', `<textarea>${link}</textarea>`],
    ['the title element', `<title>${link}</title>`],
  ])('skips a platform link inside %s', (_label, html) => {
    expect(urls(html)).toEqual([]);
  });

  it.each(['ugc', 'nofollow ugc', 'UGC nofollow', 'ugc\tnoopener'])(
    'skips a link marked rel="%s"',
    (rel) => {
      expect(urls(`<a rel="${rel}" href="/donate">Donate</a>`)).toEqual([]);
      expect(urls(`<a rel="${rel}" href="https://donorbox.org/acme">Donate</a>`)).toEqual([]);
    },
  );

  it.each([
    ['aria-hidden false', `<div aria-hidden="false">${link}</div>`],
    ['a class that says hidden', `<div class="hidden">${link}</div>`],
    ['a data attribute', `<div data-hidden="true">${link}</div>`],
    ['visibility visible', `<div style="visibility:visible">${link}</div>`],
    ['a custom property', `<div style="--display:none">${link}</div>`],
    ['a rel of nofollow', '<a rel="nofollow" href="https://donorbox.org/acme">Donate</a>'],
    ['an element after a hidden one', `<div hidden>gone</div>${link}`],
    ['a body hidden until scripts run', `<body style="visibility:hidden">${link}</body>`],
    ['an element after a hidden image', `<img hidden src="x.png">${link}`],
  ])('keeps a platform link with %s', (_label, html) => {
    expect(urls(html)).toEqual(shown);
  });

  it('keeps a link to the site in a drop-down hidden until a visitor hovers', () => {
    const menu = '<ul style="display:none"><li><a href="/donate">Donate</a></li></ul>';
    expect(urls(menu)).toEqual(['https://www.example.org/donate']);
  });

  it('does not let an element with no closing tag start a hidden stretch', () => {
    expect(urls(`<img hidden src="x.png"><div hidden>${link}</div>`)).toEqual([]);
  });

  it('counts nesting, so what follows a nested hidden element survives', () => {
    const html = `<div hidden><div>one</div><a href="https://donorbox.org/old">Donate</a></div><a href="https://donorbox.org/give">Give</a>`;
    expect(urls(html)).toEqual(['https://donorbox.org/give']);
  });

  it('keeps the rest of the page when a hidden element is never closed', () => {
    expect(urls(`<div hidden>${link}`)).toEqual(shown);
  });
});

describe('dropHiddenElements on markup without code', () => {
  const shownMarkup = (html: string) => dropHiddenElements(markupWithoutCode(html));

  it('takes out comments, code, form text and hidden elements and keeps the title', () => {
    const html = `<title>Acme</title><!-- a --><script>b</script><style>c</style>
      <template>d</template><textarea>e</textarea><p hidden>f</p><p>g</p>`;
    const shown = shownMarkup(html);
    expect(shown).toContain('<title>Acme</title>');
    expect(shown).toContain('<p>g</p>');
    for (const gone of ['a', 'b', 'c', 'd', 'e', 'f']) {
      expect(shown).not.toContain(`>${gone}<`);
    }
  });

  it('is not fooled by a tag inside a script', () => {
    const html = `<script>var a = '<div hidden>';</script><p>Visible</p>`;
    expect(shownMarkup(html)).toContain('<p>Visible</p>');
  });

  it('reads a ">" inside an attribute as part of the tag', () => {
    expect(shownMarkup('<div data-a="x>y" hidden>gone</div><p>Kept</p>')).toBe('<p>Kept</p>');
  });

  it('stays fast on a page of nothing but hidden openers', () => {
    const started = Date.now();
    shownMarkup('<div hidden>'.repeat(170_000));
    shownMarkup('<div hidden></div>'.repeat(110_000));
    shownMarkup('<a \'"'.repeat(400_000));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('withoutTracking', () => {
  it.each([
    ['?utm_source=a', ''],
    ['?UTM_Medium=a&amp;x=1', '?amp;x=1'],
    ['?fbclid=abc', ''],
    ['?gclid=abc&id=2', '?id=2'],
    ['?msclkid=abc', ''],
    ['?usp=sharing', ''],
    ['', ''],
    ['?id=2', '?id=2'],
    ['?utmost=1', '?utmost=1'],
    ['?fbclidx=1', '?fbclidx=1'],
  ])('reads %j as %j', (search, expected) => {
    expect(withoutTracking(search)).toBe(expected);
  });
});

describe('findDonateCandidates on giving that is not money', () => {
  it.each([
    ['breast milk', '/donate-milk', 'Donate milk'],
    ['film', '/donate-film-tape/', 'Donate motion picture film'],
    ['cryptocurrency', '/donate-cryptocurrency/', 'Donate cryptocurrency'],
    ['bitcoin', '/bitcoin', 'Donate bitcoin'],
    ['an organ', '/organ', 'Donate an organ'],
  ])('ignores a link to give %s', (_label, href, text) => {
    expect(urls(`<a href="${href}">${text}</a>`)).toEqual([]);
  });

  it.each(['/category/donate/', '/tag/donate/', '/archives/donate/', '/author/donate/'])(
    'ignores a blog listing at %s',
    (href) => {
      expect(urls(`<a href="${href}">Donate</a>`)).toEqual([]);
    },
  );

  it('still reads film in the name of whoever gets the money', () => {
    expect(urls('<a href="/donate">Donate to Film Fest</a>')).toEqual([
      'https://www.example.org/donate',
    ]);
  });
});

describe('siteSection', () => {
  const section = (page: string, filed: string) => siteSection(new URL(page), new URL(filed));

  it.each([
    ['the root of its own domain', 'https://www.example.org/', 'https://example.org'],
    ['a home page by name', 'https://example.org/index.html', 'https://example.org/index.html'],
    ['a language home page', 'https://example.org/en-us/', 'https://example.org/en-us/'],
    [
      'its root forwarding within the site',
      'https://www.example.org/welcome',
      'https://example.org',
    ],
    ['a move to a new domain', 'https://newname.org/', 'https://oldname.org'],
    ['a new domain with a named home', 'https://newname.org/home', 'https://oldname.org'],
    [
      'a home address with tracking only',
      'https://www.example.org/?utm_source=irs',
      'https://www.example.org/?utm_source=irs',
    ],
    [
      'a filed subdomain that moved to its own domain',
      'https://acme.org/',
      'https://acme.oldhost.org',
    ],
    [
      'a shared host, which isSameSite handles',
      'https://acme.wixsite.com/acme',
      'https://acme.wixsite.com/acme',
    ],
  ])('treats %s as the whole site', (_label, page, filed) => {
    expect(section(page, filed)).toBeNull();
  });

  it.each([
    ['a home file with a query', 'https://www.school.org/index.php?page=pta'],
    ['a default page with an id', 'https://www.school.org/default.aspx?tabid=55'],
    ['the root with a query', 'https://www.school.org/?page_id=42'],
    ['a home page with a query', 'https://www.school.org/home.aspx?dept=pta'],
    ['a language root with a query', 'https://www.school.org/es/?page=pta'],
    ['a file in a folder with a query', 'https://www.school.org/site/Default.aspx?PageID=2086'],
    [
      'a page in a deep folder with a query',
      'https://www.school.org/apps/pages/index.jsp?uREC_ID=1',
    ],
  ])('admits nothing for %s, whose path says nothing about where it ends', (_label, url) => {
    expect(section(url, url)).toEqual({ host: 'school.org', path: '/', closed: true });
  });

  it.each([
    [
      'a filed section that forwards to the root of another host',
      'https://www.new.org/',
      'https://www.old.org/pta/',
    ],
    [
      'a filed section that forwards to the root of its host',
      'https://national.org/',
      'https://national.org/chapters/ventura',
    ],
    ['a filed section that forwards to a named home', 'https://new.org/home', 'https://old.org/x'],
    [
      'a filed subdomain that forwards to the root of its domain',
      'https://www.school.org/',
      'https://pta.school.org/',
    ],
    [
      'a filed subdomain that forwards to a named home',
      'https://www.school.org/home',
      'https://pta.school.org/',
    ],
    [
      'a filed subdomain and path that forward to the root',
      'https://www.national.org/',
      'https://chapter.national.org/ventura',
    ],
    [
      'a filed subdomain that forwards to a sibling root',
      'https://district.school.org/',
      'https://pta.school.org/',
    ],
  ])('admits nothing for %s', (_label, page, filed) => {
    const host = new URL(page).hostname.replace(/^www\./, '');
    expect(section(page, filed)).toEqual({ host, path: '/', closed: true });
  });

  it('keeps the host of a subdomain that a filed root forwarded to', () => {
    expect(section('https://pta.school.org/', 'https://school.org')).toEqual({
      host: 'pta.school.org',
      path: '/',
    });
  });

  it('confines a filed subdomain that moved to the root of a subdomain elsewhere', () => {
    expect(section('https://acme.newhost.org/', 'https://acme.oldhost.org')).toEqual({
      host: 'acme.newhost.org',
      path: '/',
    });
  });

  it('keeps a section when a filed subdomain moves below the root of another domain', () => {
    expect(section('https://bigcollege.edu/groups/acme/', 'https://acme.oldhost.org')).toEqual({
      host: 'bigcollege.edu',
      path: '/groups/acme/',
    });
  });

  it('finds the section a forward to a larger site landed in', () => {
    expect(section('https://www.csuci.edu/student-life/asi/', 'https://asi.csuci.edu')).toEqual({
      host: 'csuci.edu',
      path: '/student-life/asi/',
    });
  });

  it.each([
    ['/pta', '/pta/'],
    ['/pta/', '/pta/'],
    ['/pta/index.html', '/pta/'],
    ['/pta/default.aspx', '/pta/'],
    ['/schools/acacia/PTA.aspx', '/schools/acacia/PTA/'],
    ['/pages/pta.html', '/pages/pta/'],
    ['/pta.html', '/pta/'],
  ])('reads the filed path %s as the section %s', (filedPath, expected) => {
    const url = `https://www.school.org${filedPath}`;
    expect(section(url, url)).toEqual({ host: 'school.org', path: expected });
  });

  it('stays fast on a path of nothing but slashes', () => {
    const url = `https://www.school.org/x${'/'.repeat(200_000)}`;
    const trapped = `https://www.school.org/x${'/'.repeat(200_000)}y`;
    const started = Date.now();
    expect(section(url, url)).toEqual({ host: 'school.org', path: '/x/' });
    section(trapped, trapped);
    expect(Date.now() - started).toBeLessThan(100);
  });

  it('treats a subdomain of someone else as its own host and nothing more', () => {
    expect(section('https://asi.csuci.edu/', 'https://asi.csuci.edu')).toEqual({
      host: 'asi.csuci.edu',
      path: '/',
    });
  });
});

describe('findDonateCandidates on a section of a larger site', () => {
  const page = 'https://www.csuci.edu/student-life/asi/';
  const section = { host: 'csuci.edu', path: '/student-life/asi/' };
  const links = (html: string, at = page, inside = section) =>
    findDonateCandidates(html, at, inside).map((candidate) => candidate.url);

  it("ignores the larger site's giving page in the menu", () => {
    expect(links('<a href="https://www.csuci.edu/giving/index.html">Give</a>')).toEqual([]);
    expect(links('<a href="/giving">Give</a>')).toEqual([]);
  });

  it('keeps a Donate link inside the section', () => {
    expect(links('<a href="/student-life/asi/donate">Donate</a>')).toEqual([
      'https://www.csuci.edu/student-life/asi/donate',
    ]);
  });

  it("ignores a donation platform, which could be the larger site's", () => {
    expect(links('<a href="https://donorbox.org/university">Donate</a>')).toEqual([]);
  });

  it('on a subdomain ignores the parent domain and keeps its own host', () => {
    const at = 'https://asi.csuci.edu/';
    const inside = { host: 'asi.csuci.edu', path: '/' };
    expect(
      links(
        `<a href="https://www.csuci.edu/giving">Give</a><a href="/donate">Donate</a>`,
        at,
        inside,
      ),
    ).toEqual(['https://asi.csuci.edu/donate']);
  });

  it('takes nothing at all from a section that admits nothing', () => {
    const closed = { host: 'school.org', path: '/', closed: true };
    const at = 'https://www.school.org/index.php?page=pta';
    expect(
      links(
        `<a href="/index.php?page=giving">Donate</a><a href="/donate">Donate</a>
         <a href="https://donorbox.org/school">Donate</a>`,
        at,
        closed,
      ),
    ).toEqual([]);
  });

  it('keeps out a sibling file once a file is the section', () => {
    const at = 'https://www.school.org/pages/pta.html';
    const inside = { host: 'school.org', path: '/pages/pta/' };
    expect(
      links(
        '<a href="/pages/donate.html">Donate</a><a href="/pages/pta/donate.html">Give</a>',
        at,
        inside,
      ),
    ).toEqual(['https://www.school.org/pages/pta/donate.html']);
  });

  it('with no section still accepts a giving page on another host of the same domain', () => {
    expect(
      findDonateCandidates('<a href="https://give.example.org/annual">Donate</a>', PAGE).map(
        (candidate) => candidate.url,
      ),
    ).toEqual(['https://give.example.org/annual']);
  });
});

describe('isKnownDonationHost', () => {
  it.each([
    'https://givebutter.com/x',
    'https://www.zeffy.com/en-US/donation-form/x',
    'https://donorbox.org/x',
    'https://secure.givelively.org/donate/x',
    'https://www.classy.org/give/1',
    'https://acme.networkforgood.com/x',
    'https://secure.qgiv.com/for/x',
    'https://acme.app.neoncrm.com/forms/x',
    'https://host.nxt.blackbaud.com/donor-form',
    'https://app.etapestry.com/onlineforms/x',
    'https://secure.everyaction.com/x',
    'https://give.tithe.ly/?formId=1',
    'https://acme.churchcenter.com/giving',
    'https://acme.breezechms.com/give/online',
    'https://acme.ccbchurch.com/goto/giving',
    'https://onrealm.org/acme/give',
    'https://www.paypal.com/donate?hosted_button_id=1',
    'https://www.paypal.com/donate/?hosted_button_id=1',
    'https://www.paypal.com/us/donate?hosted_button_id=1',
    'https://www.paypal.com/cgi-bin/webscr?cmd=_donations',
    'https://paypal.me/acme',
    'https://www.paypal.com/paypalme/acme',
    'https://buy.stripe.com/abc',
    'https://donate.stripe.com/abc',
    'https://charity.gofundme.com/o/en/campaign/x',
  ])('accepts %s', (url) => {
    expect(isKnownDonationHost(new URL(url))).toBe(true);
  });

  it.each([
    'https://www.paypal.com/',
    'https://www.paypal.com/us/home',
    'https://www.paypal.com/signin',
    'https://paypal.me/',
    'https://stripe.com/payments',
    'https://checkout.stripe.com/c/pay/abc',
    'https://www.gofundme.com/f/someone',
    'https://gofundme.com/f/someone',
    'https://venmo.com/u/someone',
    'https://cash.app/$someone',
    'https://givebutter.com.stranger.example/x',
    'https://notgivebutter.com/x',
    'https://example.org/givebutter.com',
    'ftp://givebutter.com/x',
  ])('rejects %s', (url) => {
    expect(isKnownDonationHost(new URL(url))).toBe(false);
  });
});

function fetcher(answer: Partial<PageResponse> | { error: string }, url: string): PageFetcher {
  return async () => {
    if ('error' in answer) return answer;
    return {
      status: 200,
      finalUrl: url,
      contentType: 'text/html; charset=utf-8',
      body: '',
      ...answer,
    };
  };
}

function ownSite(url = 'https://www.example.org/donate'): DonateCandidate {
  return { url, via: 'own_site', score: 100 };
}

function platform(url = 'https://donorbox.org/spring'): DonateCandidate {
  return { url, via: 'platform', score: 100 };
}

const DONATE_PAGE = '<title>Donate</title><p>Your gift feeds a family.</p>';

describe('verifyDonateLink on the site itself', () => {
  async function verify(answer: Partial<PageResponse> | { error: string }, url?: string) {
    const candidate = ownSite(url);
    return verifyDonateLink(candidate, { fetchPage: fetcher(answer, candidate.url) });
  }

  it('passes a page that answers and asks for money', async () => {
    expect(await verify({ body: DONATE_PAGE })).toBe(true);
  });

  it.each([
    'Please donate today',
    'Online giving is easy',
    'Give to our mission',
    'Your donations matter',
    'Make a contribution',
  ])('passes a page that says: %s', async (text) => {
    expect(await verify({ body: `<p>${text}</p>` })).toBe(true);
  });

  it.each([404, 410, 500, 403, 302])('fails on HTTP %i', async (status) => {
    expect(await verify({ status, body: DONATE_PAGE })).toBe(false);
  });

  it('fails on a network error', async () => {
    expect(await verify({ error: 'Could not connect to the host' })).toBe(false);
  });

  it('fails when the page never mentions giving', async () => {
    expect(await verify({ body: '<title>About</title><p>Meet our staff.</p>' })).toBe(false);
  });

  it('fails when the mention is only in a script', async () => {
    expect(await verify({ body: '<p>Meet our staff.</p><script>donate()</script>' })).toBe(false);
  });

  it.each([
    'https://www.example.org/',
    'https://www.example.org/index.html',
    'https://www.example.org/home',
  ])('fails when it merely redirected to the home page at %s', async (finalUrl) => {
    expect(await verify({ finalUrl, body: DONATE_PAGE })).toBe(false);
  });

  it('passes a redirect to another page on the site', async () => {
    const finalUrl = 'https://example.org/about/donations/';
    expect(await verify({ finalUrl, body: DONATE_PAGE })).toBe(true);
  });

  it('passes a link that is really on the home page', async () => {
    const url = 'https://www.example.org/?form=general';
    expect(await verify({ body: DONATE_PAGE }, url)).toBe(true);
  });

  it('passes a redirect to a known platform', async () => {
    const finalUrl = 'https://donorbox.org/spring';
    expect(await verify({ finalUrl, body: '<div id="root"></div>' })).toBe(true);
  });

  it('fails a redirect to a site it does not know', async () => {
    const finalUrl = 'https://stranger.example/pay';
    expect(await verify({ finalUrl, body: DONATE_PAGE })).toBe(false);
  });

  it('fails a redirect to the bare home page of a platform', async () => {
    const finalUrl = 'https://www.zeffy.com/?ref=x';
    expect(await verify({ finalUrl, body: DONATE_PAGE })).toBe(false);
  });

  it('fails a redirect to PayPal with no recipient', async () => {
    const finalUrl = 'https://www.paypal.com/donate';
    expect(await verify({ finalUrl, body: DONATE_PAGE })).toBe(false);
  });

  it('counts a redirect home with only tracking on it as a redirect home', async () => {
    const finalUrl = 'https://www.example.org/?utm_source=old';
    expect(await verify({ finalUrl, body: DONATE_PAGE })).toBe(false);
  });

  it('fails a page that says it is missing, even with a donate menu', async () => {
    const body = '<title>Page not found</title><nav>Donate</nav>';
    expect(await verify({ body })).toBe(false);
  });

  it('fails a missing page named only in its main heading', async () => {
    const body = "<title>Acme</title><h1>Sorry, that page doesn't exist</h1><nav>Donate</nav>";
    expect(await verify({ body })).toBe(false);
  });

  it('fails when the answer is not HTML', async () => {
    expect(await verify({ contentType: 'application/pdf', body: 'donate' })).toBe(false);
  });
});

describe('verifyDonateLink on what a page must say', () => {
  const at = (path: string) => ownSite(`https://www.example.org${path}`);
  const verify = (path: string, body: string) => {
    const candidate = at(path);
    return verifyDonateLink(candidate, { fetchPage: fetcher({ body }, candidate.url) });
  };
  const menu = '<nav><a href="/donate">Donate</a></nav>';

  it('fails a page that only has Donate in its menu', async () => {
    const body = `<title>What We Do</title>${menu}<h1>Teaching ministry</h1><p>We serve families.</p>`;
    expect(await verify('/what-we-do', body)).toBe(false);
  });

  it('does not count a statement of 501(c)(3) status as asking for money', async () => {
    const body = `<title>Take Action</title>${menu}<p>We are a 501(c)(3) nonprofit.</p>`;
    expect(await verify('/take-action', body)).toBe(false);
  });

  it('passes a page whose title or main heading says donate', async () => {
    expect(await verify('/page', `<title>Donate | Example</title>${menu}`)).toBe(true);
    expect(await verify('/page', `<title>Example</title>${menu}<h1>Donate today</h1>`)).toBe(true);
  });

  it('passes an address that says donate on a page that mentions giving', async () => {
    expect(await verify('/donate', `<title>Contact</title><p>Thank you for giving.</p>`)).toBe(
      true,
    );
  });

  it('fails an address that says donate on a page that never mentions giving', async () => {
    expect(await verify('/donate', '<title>Contact</title><p>Write to us.</p>')).toBe(false);
  });

  it('needs an appeal behind a softer word such as Giving', async () => {
    const grants = '<title>Giving</title><p>We award grants to local schools.</p>';
    expect(await verify('/giving', grants)).toBe(false);
    const appeal = '<title>Giving</title><p>Your gift feeds a family.</p>';
    expect(await verify('/giving', appeal)).toBe(true);
  });

  it('passes a page with no such word when it plainly asks twice', async () => {
    const body =
      '<title>Get Involved</title><p>Make a donation to help. Every dollar goes to meals.</p>';
    expect(await verify('/get-involved', body)).toBe(true);
  });

  it.each([
    'This campaign is not currently accepting donations',
    'No longer accepting donations',
    'This fundraiser has ended',
    'The campaign is closed',
  ])('fails a closed campaign that says: %s', async (notice) => {
    expect(await verify('/donate', `<title>Donate</title><p>${notice}.</p>`)).toBe(false);
  });

  it('fails a closed campaign on a platform too', async () => {
    const candidate = platform('https://givebutter.com/spring');
    const fetchPage = fetcher(
      { body: '<p>This campaign is not currently accepting donations.</p>' },
      candidate.url,
    );
    expect(await verifyDonateLink(candidate, { fetchPage })).toBe(false);
  });
});

describe('verifyDonateLink on a forward the fetch cannot see', () => {
  const verify = (body: string, section: { host: string; path: string } | null = null) => {
    const candidate = ownSite();
    return verifyDonateLink(candidate, { fetchPage: fetcher({ body }, candidate.url), section });
  };
  const ask = '<title>Donate</title><p>Your gift feeds a family.</p>';
  const refresh = (content: string) => `<meta http-equiv="refresh" content="${content}">${ask}`;

  it.each([
    '0;url=https://stranger.example/pay',
    '0; URL=https://stranger.example/pay',
    "0;url='https://stranger.example/pay'",
    '5, url=https://stranger.example/pay',
    '0 https://stranger.example/pay',
    '0;url=//stranger.example/pay',
  ])('fails a meta refresh to a stranger: %s', async (content) => {
    expect(await verify(refresh(content))).toBe(false);
  });

  it('reads a meta tag written in capitals with its attributes the other way round', async () => {
    const body = `<META CONTENT="0;URL=https://stranger.example/" HTTP-EQUIV="Refresh">${ask}`;
    expect(await verify(body)).toBe(false);
  });

  it('passes a meta refresh to a form on a known platform, like a redirect', async () => {
    const stub = '<meta http-equiv="refresh" content="0;url=https://donorbox.org/acme">';
    expect(await verify(stub)).toBe(true);
  });

  it('fails a meta refresh to the bare home page of a platform', async () => {
    const stub = '<meta http-equiv="refresh" content="0;url=https://donorbox.org/?r=1">';
    expect(await verify(stub)).toBe(false);
  });

  it('fails a meta refresh back to the home page of the site', async () => {
    expect(await verify(refresh('0;url=/'))).toBe(false);
  });

  it('reads the page as usual when the refresh stays on the site', async () => {
    expect(await verify(refresh('0;url=/donate/form'))).toBe(true);
    expect(await verify(refresh('0;url=https://give.example.org/form'))).toBe(true);
  });

  it('fails a meta refresh that leaves the section', async () => {
    const section = { host: 'example.org', path: '/donate/' };
    expect(await verify(refresh('0;url=/giving'), section)).toBe(false);
  });

  it.each([
    ['a timer with no address', refresh('30')],
    [
      'a refresh inside noscript',
      `<noscript><meta http-equiv="refresh" content="0;url=https://stranger.example/"></noscript>${ask}`,
    ],
    [
      'a refresh in a comment',
      `<!-- <meta http-equiv="refresh" content="0;url=https://stranger.example/"> -->${ask}`,
    ],
    [
      'another kind of meta tag',
      `<meta name="refresh" content="0;url=https://stranger.example/">${ask}`,
    ],
  ])('ignores %s', async (_label, body) => {
    expect(await verify(body)).toBe(true);
  });

  it.each([
    'location.href = "https://stranger.example/pay"',
    "location='https://stranger.example/pay'",
    'window.location = "https://stranger.example/pay"',
    'window.location.href="https://stranger.example/pay";',
    'document.location.href = "//stranger.example/pay"',
    'top.location.href = "https://stranger.example/pay"',
    'window.top.location = "https://stranger.example/pay"',
    'location.replace("https://stranger.example/pay")',
    "window.location.assign('https://stranger.example/pay')",
    'location.href = "https:\\/\\/stranger.example\\/pay"',
  ])('fails a script that does: %s', async (code) => {
    expect(await verify(`${ask}<script>${code}</script>`)).toBe(false);
  });

  it('fails a script that sends a browser to another part of WordPress.com', async () => {
    const script = 'location.href = "https://wordpress.com/stranger"';
    expect(await verify(`${ask}<script>${script}</script>`)).toBe(false);
  });

  it.each([
    ['its own host', 'location.href = "https://www.example.org/thanks"'],
    [
      'the login page WordPress.com puts on every page it hosts',
      "if (msg) { window.location = 'https://wordpress.com/log-in?redirect_to=' + here; }",
    ],
    ['the same host without www', 'location.href = "https://example.org/thanks"'],
    ['a relative address', 'location.href = "/thanks"'],
    ['a comparison', 'if (location.href == "https://stranger.example/") go();'],
    ['another object', 'venue.location = "https://maps.example/x"'],
    ['a longer word', 'geolocation = "https://maps.example/x"'],
    ['a button handler outside a script', ''],
  ])('passes a script that goes to %s', async (_label, code) => {
    const handler = code ? '' : '<button onclick="location.href=\'https://x.example\'">Go</button>';
    expect(await verify(`${ask}${handler}<script>${code}</script>`)).toBe(true);
  });

  it('stays fast on a page of nothing but script openers', async () => {
    const started = Date.now();
    await verify('<script>'.repeat(250_000));
    await verify(`<script>${'location = '.repeat(200_000)}`);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('stays fast on page text of combining marks', async () => {
    const started = Date.now();
    await verify(`<title>Donate</title><p>a${'\u0301\u0323'.repeat(500_000)}</p>`);
    await verify(`<title>a${'\u0301\u0323'.repeat(500_000)}</title>`);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('verifyDonateLink with a test of its own from the caller', () => {
  it('fails when the caller refuses the page and passes what it was shown', async () => {
    const candidate = ownSite();
    const seen: string[] = [];
    const fetchPage = fetcher({ body: DONATE_PAGE }, candidate.url);
    const accept = (page: PageResponse, landed: URL) => {
      seen.push(`${page.status} ${landed.pathname}`);
      return false;
    };
    expect(await verifyDonateLink(candidate, { fetchPage, accept })).toBe(false);
    expect(seen).toEqual(['200 /donate']);
  });

  it('passes when the caller accepts the page', async () => {
    const candidate = platform();
    const fetchPage = fetcher({ status: 403 }, candidate.url);
    expect(await verifyDonateLink(candidate, { fetchPage, accept: () => true })).toBe(true);
  });

  it('never asks the caller about a page that does not work', async () => {
    const candidate = ownSite();
    const fetchPage = fetcher({ status: 404 }, candidate.url);
    const accept = () => {
      throw new Error('should not be asked');
    };
    expect(await verifyDonateLink(candidate, { fetchPage, accept })).toBe(false);
  });
});

describe('refreshLeavesSite', () => {
  const page = 'https://www.example.org/';
  const tag = (to: string) => `<meta http-equiv="refresh" content="0;url=${to}">`;

  it('names the host of a forward to another registrable domain', () => {
    expect(refreshLeavesSite(tag('https://Stranger.example/'), page)).toBe('stranger.example');
  });

  it.each([
    ['no refresh', '<p>Hello</p>'],
    ['the same site', tag('/home')],
    ['a subdomain of the site', tag('https://new.example.org/')],
    ['a known platform', tag('https://donorbox.org/acme')],
    ['an address that cannot be read', tag('https://')],
    ['another scheme', tag('mailto:a@b.org')],
  ])('is null for %s', (_label, html) => {
    expect(refreshLeavesSite(html, page)).toBeNull();
  });

  it('treats another tenant of a shared host as leaving the site', () => {
    expect(
      refreshLeavesSite(tag('https://stranger.wixsite.com/x'), 'https://acme.wixsite.com/site'),
    ).toBe('stranger.wixsite.com');
  });

  it('is null for a page address it cannot read', () => {
    expect(refreshLeavesSite(tag('https://stranger.example/'), 'not a url')).toBeNull();
  });
});

describe('verifyDonateLink inside a section', () => {
  const section = { host: 'school.org', path: '/pta/' };

  it('passes a link that stays in the section', async () => {
    const candidate = ownSite('https://school.org/pta/donate');
    const fetchPage = fetcher({ body: DONATE_PAGE }, candidate.url);
    expect(await verifyDonateLink(candidate, { fetchPage, section })).toBe(true);
  });

  it('fails a link that forwards out to the larger site', async () => {
    const candidate = ownSite('https://school.org/pta/donate');
    const fetchPage = fetcher(
      { finalUrl: 'https://school.org/giving', body: DONATE_PAGE },
      candidate.url,
    );
    expect(await verifyDonateLink(candidate, { fetchPage, section })).toBe(false);
  });

  it('passes a link in the section that forwards to a platform', async () => {
    const candidate = ownSite('https://school.org/pta/donate');
    const fetchPage = fetcher(
      { finalUrl: 'https://donorbox.org/pta', body: '<div id="root"></div>' },
      candidate.url,
    );
    expect(await verifyDonateLink(candidate, { fetchPage, section })).toBe(true);
  });
});

describe('verifyDonateLink on a platform', () => {
  async function verify(answer: Partial<PageResponse> | { error: string }, url?: string) {
    const candidate = platform(url);
    return verifyDonateLink(candidate, { fetchPage: fetcher(answer, candidate.url) });
  }

  it.each([200, 204, 401, 403, 429, 503])('passes on HTTP %i', async (status) => {
    expect(await verify({ status })).toBe(true);
  });

  it.each([404, 410, 400, 500, 502])('fails on HTTP %i', async (status) => {
    expect(await verify({ status })).toBe(false);
  });

  it('fails on a network error', async () => {
    expect(await verify({ error: 'Timed out after 12000 ms' })).toBe(false);
  });

  it('fails on a redirect that leaves the platform', async () => {
    expect(await verify({ finalUrl: 'https://stranger.example/pay' })).toBe(false);
  });

  it('fails on a redirect to a part of PayPal that is not a donation page', async () => {
    const url = 'https://www.paypal.com/donate?hosted_button_id=OLD';
    expect(await verify({ finalUrl: 'https://www.paypal.com/us/home' }, url)).toBe(false);
  });

  it('passes a redirect from paypal.me to the page it stands for', async () => {
    const finalUrl = 'https://www.paypal.com/paypalme/acme';
    expect(await verify({ finalUrl }, 'https://paypal.me/acme')).toBe(true);
  });

  it('fails a dead campaign that was sent back to the platform home page', async () => {
    expect(await verify({ finalUrl: 'https://donorbox.org/' })).toBe(false);
  });

  it.each([401, 403, 429, 503])(
    'fails a forward to the platform home even on HTTP %i',
    async (status) => {
      expect(await verify({ status, finalUrl: 'https://donorbox.org/' })).toBe(false);
    },
  );

  it('fails a forward to the platform home whatever its query says', async () => {
    expect(await verify({ finalUrl: 'https://www.donorbox.org/?ref=gone' })).toBe(false);
    expect(await verify({ status: 403, finalUrl: 'https://donorbox.org/en' })).toBe(false);
  });

  it('passes a form on an account subdomain that is the root of that subdomain', async () => {
    const url = 'https://acme.kindful.com/';
    expect(await verify({ finalUrl: url }, url)).toBe(true);
  });

  it('passes a PayPal button that came back with a one-time token', async () => {
    const url = 'https://www.paypal.com/cgi-bin/webscr?hosted_button_id=A';
    const finalUrl = 'https://www.paypal.com/donate/?token=abc';
    expect(await verify({ status: 403, finalUrl }, url)).toBe(true);
  });

  it('fails a PayPal button that came back with no recipient at all', async () => {
    const url = 'https://www.paypal.com/donate?hosted_button_id=A';
    expect(await verify({ finalUrl: 'https://www.paypal.com/donate' }, url)).toBe(false);
  });

  it('fails a campaign page that says it is missing', async () => {
    expect(await verify({ body: '<title>Campaign not found</title>' })).toBe(false);
  });
});

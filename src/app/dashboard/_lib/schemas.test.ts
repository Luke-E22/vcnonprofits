import { describe, expect, it } from 'vitest';

import {
  CAUSE_LIMIT_ERROR,
  FEATURED_CONFIRM_ERROR,
  FEED_URL_ERROR,
  LOGO_MAX_BYTES,
  LOGO_SIZE_ERROR,
  LOGO_SVG_ERROR,
  LOGO_TYPE_ERROR,
  MEMBER_NEWS_CATEGORIES,
  NEWS_STATUS_ERROR,
  PHONE_ERROR,
  SLIDER_ERROR,
  URL_ERROR,
  checkLogoFile,
  featuredConfirmSchema,
  feedUrlSchema,
  isHttpUrl,
  isLogoPathFor,
  isPhoneNumber,
  logoPathFor,
  matchVectorSlidersSchema,
  newsComposeFormInput,
  newsComposeSchema,
  newsStatusSchema,
  normalizeWebAddress,
  profileFormInput,
  profileSchema,
  signOnSchema,
  sliderFieldName,
  waitlistSchema,
} from './schemas';
import { CHECK_FIELDS_MESSAGE, fieldErrorsFrom, formValues } from './state';
import { formDataOf, ORG_ID } from './test-helpers';
import { EDITABLE_VECTOR_KEYS } from './vector-keys';

function sliders(value: string): Record<string, string> {
  return Object.fromEntries(EDITABLE_VECTOR_KEYS.map((key) => [sliderFieldName(key), value]));
}

function profileForm(overrides: Record<string, string | string[]> = {}): FormData {
  return formDataOf({
    mission: 'We feed families in Oxnard.',
    description: 'First paragraph.\r\n\r\nSecond paragraph.',
    website: 'example.org',
    phone: '805-555-0100',
    donate_url: 'https://example.org/give',
    cause_areas: ['basic_needs', 'health'],
    cities_served: ['Oxnard', 'Ventura'],
    countywide: 'on',
    ...sliders('50'),
    ...overrides,
  });
}

function parseProfile(overrides: Record<string, string | string[]> = {}) {
  return profileSchema.safeParse(profileFormInput(profileForm(overrides)));
}

function errorsOf(result: {
  success: boolean;
  error?: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> };
}) {
  return result.success ? {} : fieldErrorsFrom(result.error?.issues ?? []);
}

describe('web addresses', () => {
  it('adds https:// only when no scheme was typed', () => {
    expect(normalizeWebAddress('example.org')).toBe('https://example.org');
    expect(normalizeWebAddress('  www.example.org/give  ')).toBe('https://www.example.org/give');
    expect(normalizeWebAddress('example.org:8080/feed')).toBe('https://example.org:8080/feed');
    expect(normalizeWebAddress('http://example.org')).toBe('http://example.org');
    expect(normalizeWebAddress('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(normalizeWebAddress('   ')).toBeNull();
    expect(normalizeWebAddress(null)).toBeNull();
  });

  it('accepts http and https only, with a dotted host and no credentials', () => {
    expect(isHttpUrl('https://example.org')).toBe(true);
    expect(isHttpUrl('http://foodshare.org/donate?campaign=fall')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('ftp://example.org/file')).toBe(false);
    expect(isHttpUrl('mailto:director@example.org')).toBe(false);
    expect(isHttpUrl('data:text/html,hi')).toBe(false);
    expect(isHttpUrl('https://localhost')).toBe(false);
    expect(isHttpUrl('https://user:secret@example.org')).toBe(false);
    expect(isHttpUrl('not a url')).toBe(false);
  });
});

describe('profileSchema', () => {
  it('parses a complete form, trimming text and normalizing the website', () => {
    const result = parseProfile();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject({
      mission: 'We feed families in Oxnard.',
      description: 'First paragraph.\n\nSecond paragraph.',
      website: 'https://example.org',
      phone: '805-555-0100',
      donate_url: 'https://example.org/give',
      cause_areas: ['basic_needs', 'health'],
      cities_served: ['Oxnard', 'Ventura'],
      countywide: true,
    });
    expect(result.data.vector['cause.basic_needs']).toBe(50);
  });

  it('saves blank optional fields as null and an unchecked countywide as false', () => {
    const form = profileForm({
      mission: ' ',
      description: '',
      website: '',
      phone: '',
      donate_url: '',
    });
    form.delete('countywide');
    const result = profileSchema.safeParse(profileFormInput(form));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject({
      mission: null,
      description: null,
      website: null,
      phone: null,
      donate_url: null,
      countywide: false,
    });
  });

  it('refuses a website or donate page that is not http or https', () => {
    expect(errorsOf(parseProfile({ website: 'javascript:alert(1)' }))).toEqual({
      website: URL_ERROR,
    });
    expect(errorsOf(parseProfile({ donate_url: 'ftp://example.org' }))).toEqual({
      donate_url: URL_ERROR,
    });
    expect(errorsOf(parseProfile({ donate_url: 'mailto:give@example.org' }))).toEqual({
      donate_url: URL_ERROR,
    });
  });

  it('allows at most five cause areas, counting each once', () => {
    const five = ['arts_culture', 'education', 'youth', 'health', 'animals'];
    expect(parseProfile({ cause_areas: five }).success).toBe(true);
    expect(parseProfile({ cause_areas: [...five, 'animals'] }).success).toBe(true);
    expect(errorsOf(parseProfile({ cause_areas: [...five, 'seniors'] }))).toEqual({
      cause_areas: CAUSE_LIMIT_ERROR,
    });
  });

  it('refuses cause areas and cities that are not on the lists', () => {
    expect(errorsOf(parseProfile({ cause_areas: ['arts_culture', 'crypto'] }))).toHaveProperty(
      'cause_areas',
    );
    expect(errorsOf(parseProfile({ cities_served: ['Oxnard', 'Los Angeles'] }))).toHaveProperty(
      'cities_served',
    );
  });

  it('checks the phone number', () => {
    expect(isPhoneNumber('(805) 555-0100')).toBe(true);
    expect(isPhoneNumber('+1 805 555 0100 ext. 12')).toBe(true);
    expect(isPhoneNumber('555')).toBe(false);
    expect(isPhoneNumber('call us')).toBe(false);
    expect(errorsOf(parseProfile({ phone: 'call the office' }))).toEqual({ phone: PHONE_ERROR });
  });

  it('caps the mission and the description', () => {
    expect(errorsOf(parseProfile({ mission: 'a'.repeat(501) }))).toHaveProperty('mission');
    expect(errorsOf(parseProfile({ description: 'a'.repeat(10_001) }))).toHaveProperty(
      'description',
    );
  });
});

describe('the What you do sliders', () => {
  it('accepts whole numbers from 0 to 100 for every editable dimension', () => {
    const values = Object.fromEntries(EDITABLE_VECTOR_KEYS.map((key) => [key, '0']));
    values['cause.youth'] = '100';
    const result = matchVectorSlidersSchema.safeParse(values);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data['cause.youth']).toBe(100);
  });

  it.each([['101'], ['-1'], ['12.5'], ['abc'], ['']])('refuses %j', (value) => {
    const result = parseProfile({ [sliderFieldName('horizon.build')]: value });
    expect(errorsOf(result)).toEqual({ 'vector.horizon.build': SLIDER_ERROR });
  });

  it('treats a missing slider as an error, not as 0', () => {
    const form = profileForm();
    form.delete(sliderFieldName('giving.time'));
    const result = profileSchema.safeParse(profileFormInput(form));
    expect(errorsOf(result)).toEqual({ 'vector.giving.time': SLIDER_ERROR });
  });

  it('never reads giving.money or the size keys from the form', () => {
    expect(EDITABLE_VECTOR_KEYS).toHaveLength(18);
    expect(EDITABLE_VECTOR_KEYS).not.toContain('giving.money');
    expect(EDITABLE_VECTOR_KEYS).not.toContain('size.small');
    expect(EDITABLE_VECTOR_KEYS).not.toContain('size.established');
  });
});

describe('logo files', () => {
  it('accepts PNG, JPEG and WebP up to 2 MB, with the stored extension', () => {
    expect(checkLogoFile({ type: 'image/png', size: 1000 })).toEqual({
      ok: true,
      extension: 'png',
    });
    expect(checkLogoFile({ type: 'image/jpeg', size: LOGO_MAX_BYTES })).toEqual({
      ok: true,
      extension: 'jpg',
    });
    expect(checkLogoFile({ type: 'image/webp', size: 5 })).toEqual({ ok: true, extension: 'webp' });
  });

  it('refuses SVG, other types, empty files and files over 2 MB', () => {
    expect(checkLogoFile({ type: 'image/svg+xml', size: 10 })).toEqual({
      ok: false,
      message: LOGO_SVG_ERROR,
    });
    expect(checkLogoFile({ type: 'application/pdf', size: 10 })).toEqual({
      ok: false,
      message: LOGO_TYPE_ERROR,
    });
    expect(checkLogoFile({ type: 'image/png', size: 0 })).toEqual({
      ok: false,
      message: LOGO_TYPE_ERROR,
    });
    expect(checkLogoFile({ type: 'image/png', size: LOGO_MAX_BYTES + 1 })).toEqual({
      ok: false,
      message: LOGO_SIZE_ERROR,
    });
  });

  it('stores the logo at <org id>/logo.<ext> and recognizes only that path', () => {
    expect(logoPathFor(ORG_ID, 'png')).toBe(`${ORG_ID}/logo.png`);
    expect(isLogoPathFor(ORG_ID, `${ORG_ID}/logo.webp`)).toBe(true);
    expect(isLogoPathFor(ORG_ID, `${ORG_ID}/logo.svg`)).toBe(false);
    expect(isLogoPathFor(ORG_ID, `other-org/logo.png`)).toBe(false);
    expect(isLogoPathFor(ORG_ID, `${ORG_ID}/../x/logo.png`)).toBe(false);
  });
});

describe('newsComposeSchema', () => {
  const base = {
    headline: '  Food Share opens a second warehouse  ',
    body: 'We opened a second warehouse in Oxnard.\r\n\r\nMore below.',
    category: 'Food, housing and crisis',
    when: 'now',
    schedule_at: '',
  };

  it('parses a story, trimming the headline and normalizing line endings', () => {
    const result = newsComposeSchema.safeParse(newsComposeFormInput(formDataOf(base)));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.headline).toBe('Food Share opens a second warehouse');
    expect(result.data.body).toBe('We opened a second warehouse in Oxnard.\n\nMore below.');
    expect(result.data.schedule_at).toBeNull();
  });

  it('offers the ten cause areas and never Coalition', () => {
    expect(MEMBER_NEWS_CATEGORIES).toHaveLength(10);
    expect(MEMBER_NEWS_CATEGORIES).not.toContain('Coalition');
    const result = newsComposeSchema.safeParse({ ...base, category: 'Coalition' });
    expect(errorsOf(result)).toEqual({ category: 'Choose a category.' });
  });

  it('requires a headline and a body', () => {
    const result = newsComposeSchema.safeParse({ ...base, headline: ' ', body: '\n' });
    expect(errorsOf(result)).toEqual({ headline: 'Write a headline.', body: 'Write the story.' });
  });

  it('accepts now, schedule and draft only', () => {
    expect(newsComposeSchema.safeParse({ ...base, when: 'later' }).success).toBe(false);
    expect(newsComposeSchema.safeParse({ ...base, when: 'draft' }).success).toBe(true);
  });
});

describe('the small forms', () => {
  it('reads a story id and a hide or unhide status, and nothing else', () => {
    expect(
      newsStatusSchema.safeParse({ id: '33333333-3333-4333-8333-333333333333', status: 'hidden' })
        .success,
    ).toBe(true);
    expect(newsStatusSchema.safeParse({ id: 'nope', status: 'hidden' }).success).toBe(false);
    expect(
      newsStatusSchema.safeParse({
        id: '33333333-3333-4333-8333-333333333333',
        status: 'published',
      }).success,
    ).toBe(true);
    const moderated = newsStatusSchema.safeParse({
      id: '33333333-3333-4333-8333-333333333333',
      status: 'hidden',
      moderated: false,
    });
    expect(moderated.success && Object.keys(moderated.data)).toEqual(['id', 'status']);
    const draft = newsStatusSchema.safeParse({
      id: '33333333-3333-4333-8333-333333333333',
      status: 'draft',
    });
    expect(draft.success).toBe(false);
    expect(draft.error?.issues[0].message).toBe(NEWS_STATUS_ERROR);
  });

  it('normalizes a feed address and refuses anything but http or https', () => {
    expect(feedUrlSchema.parse({ url: 'example.org/feed' })).toEqual({
      url: 'https://example.org/feed',
    });
    expect(errorsOf(feedUrlSchema.safeParse({ url: 'file:///etc/passwd' }))).toEqual({
      url: FEED_URL_ERROR,
    });
    expect(errorsOf(feedUrlSchema.safeParse({ url: '' }))).toEqual({ url: FEED_URL_ERROR });
  });

  it('requires the Featured confirm box', () => {
    expect(featuredConfirmSchema.safeParse({ confirm: 'on' }).success).toBe(true);
    expect(errorsOf(featuredConfirmSchema.safeParse({ confirm: null }))).toEqual({
      confirm: FEATURED_CONFIRM_ERROR,
    });
  });

  it('checks the waitlist email', () => {
    expect(waitlistSchema.parse({ email: ' director@example.org ' })).toEqual({
      email: 'director@example.org',
    });
    expect(waitlistSchema.safeParse({ email: 'director' }).success).toBe(false);
  });

  it('reads a position id', () => {
    expect(
      signOnSchema.safeParse({ position_id: '44444444-4444-4444-8444-444444444444' }).success,
    ).toBe(true);
    expect(signOnSchema.safeParse({ position_id: '1; drop table' }).success).toBe(false);
  });
});

describe('state helpers', () => {
  it('echoes text values, lists for repeated names, and skips files', () => {
    const form = formDataOf({
      mission: 'Feed families',
      cause_areas: ['health'],
      logo: new File(['x'], 'logo.png', { type: 'image/png' }),
      $ACTION_ID_abc: '',
    });
    expect(formValues(form, ['cause_areas', 'cities_served'])).toEqual({
      mission: 'Feed families',
      cause_areas: ['health'],
      cities_served: [],
    });
  });

  it('keeps the first error per field and reports list entries on the list', () => {
    expect(
      fieldErrorsFrom([
        { path: ['cause_areas', 3], message: 'first' },
        { path: ['cause_areas'], message: 'second' },
        { path: ['vector', 'cause.youth'], message: 'slider' },
        { path: [], message: 'form' },
      ]),
    ).toEqual({ cause_areas: 'first', 'vector.cause.youth': 'slider' });
    expect(CHECK_FIELDS_MESSAGE).toBe('Check the fields marked above.');
  });
});

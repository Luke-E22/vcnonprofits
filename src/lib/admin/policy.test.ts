import { describe, expect, it } from 'vitest';

import {
  deleteRefusal,
  isPublicPolicyStatus,
  placeholderMarkerIn,
  policyFormSchema,
  publishBlockers,
  publishRefusal,
} from './policy';

/** The first position exactly as supabase/seed.sql seeds it. */
const SEEDED = {
  position_md:
    "Ventura County should study contracting more of its social services to the county's nonprofits instead of expanding direct agency delivery.",
  evidence_md:
    '> [PLACEHOLDER, CONFIRM with Luke: county budget figures for the relevant service lines]\n\n> [PLACEHOLDER, CONFIRM with Luke: cost comparisons between nonprofit contracting and direct county delivery]',
  ask_md:
    'The Board of Supervisors directs the County Executive Office to produce a public cost-and-outcomes study comparing nonprofit contracting with direct county delivery for [CONFIRM service lines], reporting by [CONFIRM date].',
};

const READY = {
  position_md: 'The county should study contracting.',
  evidence_md: 'The evidence, with its sources.',
  ask_md: 'The Board directs a study.',
};

describe('the publish guard', () => {
  it('refuses the seeded draft and names Evidence and The ask', () => {
    const blockers = publishBlockers(SEEDED);
    expect(blockers.map((blocker) => blocker.label)).toEqual(['Evidence', 'The ask']);
    expect(blockers[0].marker).toBe('[PLACEHOLDER');
    expect(blockers[1].marker).toBe('[CONFIRM');
    expect(publishRefusal(SEEDED)).toBe(
      'Evidence still contains [PLACEHOLDER. Replace it before publishing. The ask still contains [CONFIRM. Replace it before publishing.',
    );
  });

  it('allows a position with all three sections written', () => {
    expect(publishBlockers(READY)).toEqual([]);
    expect(publishRefusal(READY)).toBeNull();
  });

  it('names the Position section when only it has a marker', () => {
    const refusal = publishRefusal({ ...READY, position_md: 'We support [CONFIRM the program].' });
    expect(refusal).toBe('Position still contains [CONFIRM. Replace it before publishing.');
  });

  it('matches the markers without regard to case', () => {
    expect(placeholderMarkerIn('see [placeholder: figures]')).toBe('[PLACEHOLDER');
    expect(placeholderMarkerIn('by [Confirm date]')).toBe('[CONFIRM');
    expect(placeholderMarkerIn('A plain CONFIRM without a bracket')).toBeNull();
  });

  it('refuses an empty or missing section', () => {
    expect(publishRefusal({ ...READY, ask_md: '   ' })).toBe('The ask is empty.');
    expect(publishRefusal({ position_md: READY.position_md, ask_md: READY.ask_md })).toBe(
      'Evidence is empty.',
    );
  });

  it('treats published and adopted as public, draft and archived as not', () => {
    expect(isPublicPolicyStatus('published')).toBe(true);
    expect(isPublicPolicyStatus('adopted')).toBe(true);
    expect(isPublicPolicyStatus('draft')).toBe(false);
    expect(isPublicPolicyStatus('archived')).toBe(false);
  });
});

describe('policyFormSchema', () => {
  const base = {
    slug: 'fund-the-work',
    title: 'Fund the organizations already doing the work',
    summary: '',
    position_md: 'Position.',
    evidence_md: '',
    ask_md: 'Ask.',
    deadline: '',
    status: 'draft',
  };

  it('turns empty optional fields into null', () => {
    const parsed = policyFormSchema.parse(base);
    expect(parsed.summary).toBeNull();
    expect(parsed.evidence_md).toBeNull();
    expect(parsed.deadline).toBeNull();
  });

  it('rejects a slug with capitals or spaces', () => {
    const result = policyFormSchema.safeParse({ ...base, slug: 'Fund the work' });
    expect(result.success).toBe(false);
  });

  it('accepts a real date and refuses an impossible one', () => {
    expect(policyFormSchema.parse({ ...base, deadline: '2026-12-01' }).deadline).toBe('2026-12-01');
    expect(policyFormSchema.safeParse({ ...base, deadline: '2026-02-30' }).success).toBe(false);
  });

  it('refuses a status outside the four', () => {
    expect(policyFormSchema.safeParse({ ...base, status: 'live' }).success).toBe(false);
  });
});

describe('deleteRefusal', () => {
  it('keeps a public position and a signed one, and lets an unsigned draft or archive go', () => {
    expect(deleteRefusal('published', 0)).toBe(
      'The public can read this position. Set its status to archived first.',
    );
    expect(deleteRefusal('adopted', 0)).toMatch(/archived first/);
    expect(deleteRefusal('archived', 1)).toBe(
      '1 organization signed it. Keep it archived so the record of who signed stays.',
    );
    expect(deleteRefusal('draft', 3)).toMatch(/^3 organizations signed it/);
    expect(deleteRefusal('draft', 0)).toBeNull();
    expect(deleteRefusal('archived', 0)).toBeNull();
  });
});

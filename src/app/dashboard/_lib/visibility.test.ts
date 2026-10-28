import { describe, expect, it } from 'vitest';

import { hiddenProfileReason, profileVisibility } from './visibility';

describe('profileVisibility', () => {
  it('is public only while the IRS lists the organization as active and no admin has hidden it', () => {
    expect(profileVisibility({ irs_status: 'active', admin_hidden: false })).toBe('public');
    expect(profileVisibility({ irs_status: 'active' })).toBe('public');
    expect(profileVisibility({ irs_status: 'revoked', admin_hidden: false })).toBe('irs_hidden');
    expect(profileVisibility({ irs_status: 'unknown', admin_hidden: null })).toBe('irs_hidden');
    expect(profileVisibility({ irs_status: null })).toBe('irs_hidden');
  });

  it('puts an admin hide first, since the IRS refresh never undoes it', () => {
    expect(profileVisibility({ irs_status: 'active', admin_hidden: true })).toBe('admin_hidden');
    expect(profileVisibility({ irs_status: 'unknown', admin_hidden: true })).toBe('admin_hidden');
  });
});

describe('hiddenProfileReason', () => {
  it('names who hid the profile, and nothing for a public one', () => {
    expect(hiddenProfileReason('public')).toBeNull();
    expect(hiddenProfileReason('irs_hidden')).toBe(
      'The latest IRS file does not list your organization as active.',
    );
    expect(hiddenProfileReason('admin_hidden')).toBe('The coalition has hidden your profile.');
  });
});

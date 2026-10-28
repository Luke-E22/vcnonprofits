// Whether the public sees the member's organization: the IRS lists it as active (SPEC 7.3, 12) and
// no admin has hidden it (organizations.admin_hidden, set by a hide or a merge in /admin). A member
// still reads and edits their own row; the Directory, Donor Match and News leave a hidden one out,
// News stories included. Pure: the Profile, News and RSS tabs share it.

export type ProfileVisibility = 'public' | 'irs_hidden' | 'admin_hidden';

export interface VisibilityFields {
  irs_status: string | null;
  admin_hidden?: boolean | null;
}

/** An admin hide comes first: the next IRS refresh cannot undo it. */
export function profileVisibility(organization: VisibilityFields): ProfileVisibility {
  if (organization.admin_hidden === true) return 'admin_hidden';
  return organization.irs_status === 'active' ? 'public' : 'irs_hidden';
}

/** Why the profile is hidden, in one sentence, or null while the public sees it. */
export function hiddenProfileReason(visibility: ProfileVisibility): string | null {
  switch (visibility) {
    case 'irs_hidden':
      return 'The latest IRS file does not list your organization as active.';
    case 'admin_hidden':
      return 'The coalition has hidden your profile.';
    default:
      return null;
  }
}

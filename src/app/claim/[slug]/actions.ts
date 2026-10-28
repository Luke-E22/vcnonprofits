'use server';

// The two claim paths of SPEC 5.10. The work is in src/lib/claims/submit.ts; these wrappers pass
// in the real clients and turn the outcome into a redirect or a refreshed claim page.

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import type { ClaimFormState } from '@/lib/claims/form-state';
import { submitDocumentClaim, submitDomainClaim, type ClaimDeps } from '@/lib/claims/submit';
import { data } from '@/lib/data';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

async function claimDeps(): Promise<ClaimDeps> {
  return {
    supabase: await createClient(),
    admin: createAdminClient(),
    getOrganization: (slug) => data.getOrganizationBySlug(slug),
  };
}

/**
 * Path 1: approve on an email domain match, or record a dispute for an admin. An approval lands
 * back on the claim page, which now shows the owner panel and the membership offer SPEC 5.10
 * asks for right after approval.
 */
export async function claimByDomain(
  _previous: ClaimFormState,
  formData: FormData,
): Promise<ClaimFormState> {
  const outcome = await submitDomainClaim({ slug: formData.get('slug') }, await claimDeps());
  if (outcome.status === 'approved' || outcome.status === 'owner') {
    revalidatePath('/claim/[slug]', 'page');
    redirect(`/claim/${outcome.slug}`);
  }
  if (outcome.status === 'pending') revalidatePath('/claim/[slug]', 'page');
  return outcome;
}

/** Path 2: record a pending claim for a document the browser already uploaded. */
export async function claimByDocument(
  _previous: ClaimFormState,
  formData: FormData,
): Promise<ClaimFormState> {
  const state = await submitDocumentClaim(
    {
      slug: formData.get('slug'),
      evidencePath: formData.get('evidencePath'),
      note: formData.get('note'),
    },
    await claimDeps(),
  );
  if (state.status === 'pending') revalidatePath('/claim/[slug]', 'page');
  return state;
}

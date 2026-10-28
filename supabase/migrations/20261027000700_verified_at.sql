-- The verification date on a claimed profile (SPEC 5.5: "Verified by the organization" with the
-- verification date) and one open claim per organization per person (SPEC 5.10).
--
-- verified_at is written by the claim approval path in src/lib/claims/review.ts: an admin
-- approving a document claim, and the email domain match, which approves through the same code.
-- Both run on the service role client.
--
-- The member-edit guard (organizations_guard_member_update in the 0300 migration) needs no
-- change. It lets a write through when auth.uid() is null, which is true for the service role and
-- for direct database connections, and when the caller is an admin. verified_at is not in its
-- member-editable list, so a member still cannot set it on their own organization.

alter table public.organizations
  add column verified_at timestamptz;

comment on column public.organizations.verified_at is
  'When the current claim on this organization was approved. Set with verified and claimed_by by the claim approval path; null for an organization verified before claims existed, such as the founding partners.';

-- Organizations already verified through an approved claim take that claim's review date. Rows
-- verified any other way (the founding partner seed) stay null rather than get an invented date.
update public.organizations o
set verified_at = c.reviewed_at
from (
  select distinct on (org_id) org_id, user_id, reviewed_at
  from public.org_claims
  where status = 'approved' and reviewed_at is not null
  order by org_id, reviewed_at desc
) c
where o.id = c.org_id
  and o.verified
  and o.verified_at is null
  and o.claimed_by = c.user_id;

-- One open claim per organization per person: a pending or approved claim blocks a second one,
-- so a double submit cannot queue two reviews. A rejected claim does not, so the claimant can try
-- again with a better document.
create unique index org_claims_open_per_person_key on public.org_claims
  using btree (org_id, user_id) where status in ('pending', 'approved');

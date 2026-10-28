-- Storage buckets and their policies.
-- logos (public): a member uploads to logos/<org_id>/...; anyone can read. Raster formats only:
-- a public SVG can carry script, and the profile only needs a rendered image (SPEC 5.5).
-- claim-evidence (private): a claimant uploads to claim-evidence/<user_id>/... and reads their own;
-- admins read everything for the claims queue.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'logos',
  'logos',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'claim-evidence',
  'claim-evidence',
  false,
  10485760,
  array['application/pdf', 'image/png', 'image/jpeg']
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- logos
-- ---------------------------------------------------------------------------

create policy logos_public_read on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'logos');

create policy logos_member_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'logos'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = public.my_org_id()::text
    )
  );

create policy logos_member_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'logos'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = public.my_org_id()::text
    )
  )
  with check (
    bucket_id = 'logos'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = public.my_org_id()::text
    )
  );

create policy logos_member_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'logos'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = public.my_org_id()::text
    )
  );

-- ---------------------------------------------------------------------------
-- claim-evidence
-- ---------------------------------------------------------------------------

create policy claim_evidence_own_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'claim-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy claim_evidence_own_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'claim-evidence'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );

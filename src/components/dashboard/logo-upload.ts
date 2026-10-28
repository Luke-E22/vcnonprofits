// The logo goes from the browser straight to Supabase Storage, under the member's own session, so
// a 2 MB image never passes through a server action (Next.js caps an action's body at 1 MB). The
// logos_member_insert and logos_member_update policies allow only logos/<my org id>/..., and the
// bucket accepts PNG, JPEG and WebP up to 2 MB. The profile action then saves logo_path after
// checking it is this organization's own path.

import { LOGOS_BUCKET, checkLogoFile, logoPathFor } from '@/app/dashboard/_lib/schemas';
import { createClient } from '@/lib/supabase/client';

export const LOGO_UPLOAD_FAILED =
  'Your logo did not upload. Check that it is a PNG, JPEG or WebP image of 2 MB or less, then try again.';
export const LOGO_UPLOAD_NOT_CONFIGURED =
  'Logo uploads need a Supabase project. This preview has none.';

export type LogoUploadResult = { ok: true; path: string } | { ok: false; message: string };

/** The one Storage call the upload makes, so tests can pass a fake. */
export interface LogoStorageClient {
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        file: File,
        options: { upsert: boolean; contentType: string; cacheControl: string },
      ): Promise<{ error: { message: string } | null }>;
    };
  };
}

export async function uploadLogo(
  orgId: string,
  file: File,
  client: LogoStorageClient | null = createClient(),
): Promise<LogoUploadResult> {
  const checked = checkLogoFile(file);
  if (!checked.ok) return checked;
  if (!client) return { ok: false, message: LOGO_UPLOAD_NOT_CONFIGURED };
  const path = logoPathFor(orgId, checked.extension);
  const { error } = await client.storage.from(LOGOS_BUCKET).upload(path, file, {
    upsert: true,
    contentType: file.type,
    cacheControl: '3600',
  });
  if (error) return { ok: false, message: LOGO_UPLOAD_FAILED };
  return { ok: true, path };
}

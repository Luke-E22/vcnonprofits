// Admin hides that outlast the monthly IRS refresh (SPEC 5.12 "hide" and "merge duplicates", 7.4).
//
// An admin hides an organization by giving it IRS status revoked or unknown: the public
// organizations policy and both data backends show active rows only. A merge hides its source the
// same way. irs_status is one of the IRS refresh columns, though, so the monthly refresh sets it
// back to active for any EIN the IRS file still lists as active. Until a migration gives
// organizations a flag the refresh skips (an open question for the IRS unit), every admin hide is
// also recorded as a settings row under admin.hidden.<organization id>. Settings rows are admin
// only (settings_admin_all) and settings_get never returns an admin.* key, so the record is
// private, and the refresh never writes it. The Data screen lists the hides a refresh undid and
// puts them back, and the manual refresh puts them back as soon as it finishes.

import 'server-only';

import { z } from 'zod';

import { formatEin } from '@/lib/data/format';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

export const HIDE_KEY_PREFIX = 'admin.hidden.';

export type AdminHideReason = 'hidden' | 'merged';
export type HiddenIrsStatus = 'revoked' | 'unknown';

export interface AdminHide {
  orgId: string;
  ein: string;
  name: string;
  reason: AdminHideReason;
  /** The status the admin chose; putting the hide back restores it. */
  irsStatus: HiddenIrsStatus;
  /** The organization a merged one went into, nine digits. */
  targetEin: string | null;
  /** When the admin hid it, ISO 8601. */
  at: string;
}

const hideValueSchema = z.object({
  ein: z.string(),
  name: z.string(),
  reason: z.enum(['hidden', 'merged']),
  irs_status: z.enum(['revoked', 'unknown']),
  target_ein: z.string().nullable(),
  at: z.string(),
});

export function hideKey(orgId: string): string {
  return `${HIDE_KEY_PREFIX}${orgId}`;
}

/** The settings value a hide is stored as. */
export function hideValue(hide: AdminHide): z.input<typeof hideValueSchema> {
  return {
    ein: hide.ein,
    name: hide.name,
    reason: hide.reason,
    irs_status: hide.irsStatus,
    target_ein: hide.targetEin,
    at: hide.at,
  };
}

/** A settings row read back as a hide, or null when the key or the value is not one. */
export function parseHide(key: string, value: unknown): AdminHide | null {
  if (!key.startsWith(HIDE_KEY_PREFIX)) return null;
  const orgId = key.slice(HIDE_KEY_PREFIX.length);
  const parsed = hideValueSchema.safeParse(value);
  if (!orgId || !parsed.success) return null;
  const data = parsed.data;
  return {
    orgId,
    ein: data.ein,
    name: data.name,
    reason: data.reason,
    irsStatus: data.irs_status,
    targetEin: data.target_ein,
    at: data.at,
  };
}

export async function readHide(
  admin: AdminSupabaseClient,
  orgId: string,
): Promise<AdminHide | null> {
  const { data, error } = await admin
    .from('settings')
    .select('key, value')
    .eq('key', hideKey(orgId))
    .maybeSingle();
  if (error) throw new Error(`Could not read the admin hide: ${error.message}`);
  return data ? parseHide(String(data.key), data.value) : null;
}

export async function recordHide(admin: AdminSupabaseClient, hide: AdminHide): Promise<void> {
  const { error } = await admin
    .from('settings')
    .upsert({ key: hideKey(hide.orgId), value: hideValue(hide) }, { onConflict: 'key' });
  if (error) throw new Error(`Could not record the admin hide: ${error.message}`);
}

export async function clearHide(admin: AdminSupabaseClient, orgId: string): Promise<void> {
  const { error } = await admin.from('settings').delete().eq('key', hideKey(orgId));
  if (error) throw new Error(`Could not clear the admin hide: ${error.message}`);
}

/** Every recorded hide, oldest first. */
export async function listHides(admin: AdminSupabaseClient): Promise<AdminHide[]> {
  const { data, error } = await admin
    .from('settings')
    .select('key, value')
    .like('key', `${HIDE_KEY_PREFIX}%`)
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Could not read the admin hides: ${error.message}`);
  return ((data ?? []) as Array<{ key: string; value: unknown }>).flatMap((row) => {
    const hide = parseHide(row.key, row.value);
    return hide ? [hide] : [];
  });
}

/** The recorded hides whose organization is active again, which a refresh does. */
export async function listUndoneHides(admin: AdminSupabaseClient): Promise<AdminHide[]> {
  const hides = await listHides(admin);
  if (hides.length === 0) return [];
  const { data, error } = await admin
    .from('organizations')
    .select('id, irs_status')
    .in(
      'id',
      hides.map((hide) => hide.orgId),
    );
  if (error) throw new Error(`Could not read the hidden organizations: ${error.message}`);
  const active = new Set(
    ((data ?? []) as Array<{ id: string; irs_status: string }>)
      .filter((row) => row.irs_status === 'active')
      .map((row) => row.id),
  );
  return hides.filter((hide) => active.has(hide.orgId));
}

/**
 * Put the given hides back: each organization that is active again takes the status the admin
 * chose. Returns how many organizations were hidden again.
 */
export async function reapplyHides(
  admin: AdminSupabaseClient,
  hides: readonly AdminHide[],
): Promise<number> {
  let hidden = 0;
  for (const status of ['unknown', 'revoked'] as const) {
    const ids = hides.filter((hide) => hide.irsStatus === status).map((hide) => hide.orgId);
    if (ids.length === 0) continue;
    const { data, error } = await admin
      .from('organizations')
      .update({ irs_status: status })
      .in('id', ids)
      .eq('irs_status', 'active')
      .select('id');
    if (error) throw new Error(`Could not hide the organizations again: ${error.message}`);
    hidden += Array.isArray(data) ? data.length : 0;
  }
  return hidden;
}

/** One line for the admin: "Merged into 77-0406042" or "Hidden by an admin". */
export function hideReasonText(hide: Pick<AdminHide, 'reason' | 'targetEin'>): string {
  if (hide.reason === 'merged' && hide.targetEin) {
    return `Merged into ${formatEin(hide.targetEin)}`;
  }
  return hide.reason === 'merged' ? 'Merged' : 'Hidden by an admin';
}

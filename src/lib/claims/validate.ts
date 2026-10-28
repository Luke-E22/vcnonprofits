// The document path of a claim (SPEC 5.10): which files may be uploaded as evidence, where they
// are stored, and what a claimant may write beside them. Pure and safe in the browser, so the
// form checks a file before uploading it and the server action checks the stored path again.
//
// The rules match the claim-evidence bucket in supabase/migrations/20261027000500_storage.sql:
// private, 10 MB, PDF, PNG or JPEG.

import { z } from 'zod';

export const EVIDENCE_BUCKET = 'claim-evidence';

/** 10 MB, the bucket's file_size_limit. */
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;

/** The FileField accept attribute. */
export const EVIDENCE_ACCEPT = '.pdf,.png,.jpg,.jpeg';

/** Extension to the content type the bucket allows. */
export const EVIDENCE_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

/** "Anything we should know" is a short note to the reviewer, not a statement. */
export const CLAIM_NOTE_MAX_LENGTH = 1000;

/** The note on a second claim for an organization someone already claimed (SPEC 5.10). */
export const DISPUTE_NOTE = 'Dispute: organization already claimed';

export const EVIDENCE_ERRORS = {
  missing: 'Choose a file to upload.',
  empty: 'That file is empty. Choose the file again.',
  tooLarge: 'That file is larger than 10 MB. Upload a smaller copy, or a PDF.',
  wrongType: 'Upload a PDF, PNG or JPEG file.',
} as const;

/** What the browser tells us about a chosen file. File satisfies this. */
export interface EvidenceFileInfo {
  name: string;
  size: number;
  type: string;
}

export type EvidenceCheck =
  { ok: true; contentType: string; extension: string } | { ok: false; error: string };

function extensionOf(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim());
  return match ? match[1].toLowerCase() : '';
}

/**
 * Checks a chosen file against the bucket rules. The extension decides the content type; a
 * browser-reported type that names a different allowed type is refused, and a blank or generic
 * one (some browsers send application/octet-stream) is ignored.
 */
export function checkEvidenceFile(file: EvidenceFileInfo | null | undefined): EvidenceCheck {
  if (!file || !file.name) return { ok: false, error: EVIDENCE_ERRORS.missing };
  const extension = extensionOf(file.name);
  const contentType = EVIDENCE_TYPES[extension];
  if (!contentType) return { ok: false, error: EVIDENCE_ERRORS.wrongType };
  const reported = (file.type ?? '').trim().toLowerCase();
  if (reported && reported !== 'application/octet-stream' && reported !== contentType) {
    return { ok: false, error: EVIDENCE_ERRORS.wrongType };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: EVIDENCE_ERRORS.empty };
  }
  if (file.size > EVIDENCE_MAX_BYTES) return { ok: false, error: EVIDENCE_ERRORS.tooLarge };
  return { ok: true, contentType, extension };
}

/**
 * A storage-safe version of an uploaded file name: lowercase ASCII letters, digits, dots, dashes
 * and underscores, at most 80 characters before the extension, never empty.
 */
export function safeFileName(name: string): string {
  const extension = extensionOf(name);
  const stem = name
    .trim()
    .replace(/\.[a-z0-9]+$/i, '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/[-.]{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 80)
    .replace(/[-._]+$/g, '');
  const base = stem || 'document';
  return extension ? `${base}.${extension}` : base;
}

/** <user id>/<org id>/<timestamp>-<safe name>, the path the storage policy lets a claimant write. */
export function evidencePath(input: {
  userId: string;
  orgId: string;
  fileName: string;
  timestamp?: number;
}): string {
  const timestamp = Math.trunc(input.timestamp ?? Date.now());
  return `${input.userId}/${input.orgId}/${timestamp}-${safeFileName(input.fileName)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVIDENCE_FILE = /^(\d{10,16})-([a-z0-9][a-z0-9._-]{0,99})\.(pdf|png|jpg|jpeg)$/;

/**
 * True when a path a browser sends back is one evidencePath could have made for this person and
 * this organization, so a claim can never point at someone else's upload.
 */
export function isEvidencePathFor(path: string, userId: string, orgId: string): boolean {
  if (!UUID.test(userId) || !UUID.test(orgId)) return false;
  const parts = path.split('/');
  if (parts.length !== 3) return false;
  const [owner, org, file] = parts;
  return (
    owner.toLowerCase() === userId.toLowerCase() &&
    org.toLowerCase() === orgId.toLowerCase() &&
    EVIDENCE_FILE.test(file)
  );
}

/** The folder and file name of an evidence path, for a storage list call. */
export function splitEvidencePath(path: string): { folder: string; file: string } {
  const index = path.lastIndexOf('/');
  return { folder: path.slice(0, index), file: path.slice(index + 1) };
}

/** The optional note, trimmed, with blank as null. */
export const claimNoteSchema = z
  .string()
  .trim()
  .max(CLAIM_NOTE_MAX_LENGTH, `Keep the note under ${CLAIM_NOTE_MAX_LENGTH} characters.`)
  .optional()
  .transform((value) => (value ? value : null));

/** The note stored on a claim: the dispute marker first when the profile is already claimed. */
export function claimNote(note: string | null | undefined, dispute: boolean): string | null {
  const trimmed = note?.trim() || null;
  if (!dispute) return trimmed;
  return trimmed ? `${DISPUTE_NOTE}\n\n${trimmed}` : DISPUTE_NOTE;
}

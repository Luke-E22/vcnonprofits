import { describe, expect, it } from 'vitest';

import {
  DISPUTE_NOTE,
  EVIDENCE_ERRORS,
  EVIDENCE_MAX_BYTES,
  checkEvidenceFile,
  claimNote,
  claimNoteSchema,
  evidencePath,
  isEvidencePathFor,
  safeFileName,
  splitEvidencePath,
} from './validate';

const USER = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';

describe('checkEvidenceFile', () => {
  it('accepts a PDF, PNG or JPEG up to 10 MB', () => {
    expect(checkEvidenceFile({ name: 'letter.pdf', size: 1000, type: 'application/pdf' })).toEqual({
      ok: true,
      contentType: 'application/pdf',
      extension: 'pdf',
    });
    expect(checkEvidenceFile({ name: 'scan.PNG', size: 1000, type: 'image/png' })).toMatchObject({
      ok: true,
      contentType: 'image/png',
    });
    expect(checkEvidenceFile({ name: 'photo.jpeg', size: 1000, type: 'image/jpeg' })).toMatchObject(
      { ok: true, contentType: 'image/jpeg' },
    );
    expect(
      checkEvidenceFile({ name: 'photo.jpg', size: EVIDENCE_MAX_BYTES, type: 'image/jpeg' }),
    ).toMatchObject({ ok: true });
  });

  it('takes the type from the extension when the browser sends none or a generic one', () => {
    expect(checkEvidenceFile({ name: 'letter.pdf', size: 10, type: '' })).toMatchObject({
      ok: true,
      contentType: 'application/pdf',
    });
    expect(
      checkEvidenceFile({ name: 'letter.pdf', size: 10, type: 'application/octet-stream' }),
    ).toMatchObject({ ok: true, contentType: 'application/pdf' });
  });

  it('refuses a missing, empty, oversized or wrong file in plain words', () => {
    expect(checkEvidenceFile(null)).toEqual({ ok: false, error: EVIDENCE_ERRORS.missing });
    expect(checkEvidenceFile({ name: '', size: 0, type: '' })).toEqual({
      ok: false,
      error: EVIDENCE_ERRORS.missing,
    });
    expect(checkEvidenceFile({ name: 'letter.pdf', size: 0, type: 'application/pdf' })).toEqual({
      ok: false,
      error: EVIDENCE_ERRORS.empty,
    });
    expect(
      checkEvidenceFile({
        name: 'letter.pdf',
        size: EVIDENCE_MAX_BYTES + 1,
        type: 'application/pdf',
      }),
    ).toEqual({ ok: false, error: EVIDENCE_ERRORS.tooLarge });
    expect(checkEvidenceFile({ name: 'letter.docx', size: 10, type: '' })).toEqual({
      ok: false,
      error: EVIDENCE_ERRORS.wrongType,
    });
    expect(checkEvidenceFile({ name: 'logo.svg', size: 10, type: 'image/svg+xml' })).toEqual({
      ok: false,
      error: EVIDENCE_ERRORS.wrongType,
    });
    expect(checkEvidenceFile({ name: 'letter', size: 10, type: 'application/pdf' })).toEqual({
      ok: false,
      error: EVIDENCE_ERRORS.wrongType,
    });
    // A name that says PDF on a file the browser says is HTML.
    expect(checkEvidenceFile({ name: 'letter.pdf', size: 10, type: 'text/html' })).toEqual({
      ok: false,
      error: EVIDENCE_ERRORS.wrongType,
    });
  });
});

describe('safeFileName and evidencePath', () => {
  it('keeps a readable, storage-safe name with its extension', () => {
    expect(safeFileName('IRS Determination Letter (2019).PDF')).toBe(
      'irs-determination-letter-2019.pdf',
    );
    expect(safeFileName('Carta de determinación.pdf')).toBe('carta-de-determinacion.pdf');
    expect(safeFileName('../../etc/passwd.png')).toBe('etc-passwd.png');
    expect(safeFileName('....pdf')).toBe('document.pdf');
    expect(safeFileName(`${'a'.repeat(200)}.jpg`)).toBe(`${'a'.repeat(80)}.jpg`);
  });

  it('puts the file under the user id, then the organization id', () => {
    const path = evidencePath({
      userId: USER,
      orgId: ORG,
      fileName: 'Board resolution.pdf',
      timestamp: 1761670000000,
    });
    expect(path).toBe(`${USER}/${ORG}/1761670000000-board-resolution.pdf`);
    expect(isEvidencePathFor(path, USER, ORG)).toBe(true);
    expect(splitEvidencePath(path)).toEqual({
      folder: `${USER}/${ORG}`,
      file: '1761670000000-board-resolution.pdf',
    });
  });

  it('refuses a path for someone else, another organization or another shape', () => {
    const other = '33333333-3333-4333-8333-333333333333';
    const path = evidencePath({
      userId: USER,
      orgId: ORG,
      fileName: 'a.pdf',
      timestamp: 1761670000000,
    });
    expect(isEvidencePathFor(path, other, ORG)).toBe(false);
    expect(isEvidencePathFor(path, USER, other)).toBe(false);
    expect(isEvidencePathFor(`${USER}/${ORG}/../x.pdf`, USER, ORG)).toBe(false);
    expect(isEvidencePathFor(`${USER}/${ORG}/1761670000000-a.exe`, USER, ORG)).toBe(false);
    expect(isEvidencePathFor(`${USER}/${ORG}/a.pdf`, USER, ORG)).toBe(false);
    expect(isEvidencePathFor(`${USER}/${ORG}/x/1761670000000-a.pdf`, USER, ORG)).toBe(false);
    expect(isEvidencePathFor(path, 'not-a-uuid', ORG)).toBe(false);
  });
});

describe('claim notes', () => {
  it('trims the note, treats blank as none and caps the length', () => {
    expect(claimNoteSchema.parse('  I am the executive director.  ')).toBe(
      'I am the executive director.',
    );
    expect(claimNoteSchema.parse('   ')).toBeNull();
    expect(claimNoteSchema.parse(undefined)).toBeNull();
    expect(claimNoteSchema.safeParse('x'.repeat(1001)).success).toBe(false);
  });

  it('puts the dispute marker first on a claim for a claimed organization', () => {
    expect(claimNote('I am the director.', false)).toBe('I am the director.');
    expect(claimNote(null, false)).toBeNull();
    expect(claimNote(null, true)).toBe(DISPUTE_NOTE);
    expect(claimNote('I am the director.', true)).toBe(`${DISPUTE_NOTE}\n\nI am the director.`);
  });
});

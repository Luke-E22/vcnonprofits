import { describe, expect, it } from 'vitest';
import * as codes from './irs-codes';

describe('IRS code tables', () => {
  it('describe the foundation codes the IRS defines', () => {
    expect(codes.FOUNDATION_CODES['04']).toBe('Private non-operating foundation');
    expect(codes.FOUNDATION_CODES['00']).toBe('All organizations except 501(c)(3)');
    expect(codes.STATUS_CODES['01']).toBe('Unconditional exemption');
    expect(codes.FILING_REQ_CODES['02']).toContain('990-N');
    expect(codes.DEDUCTIBILITY_CODES['1']).toBe('Contributions are deductible');
  });

  it('contain no em dash', () => {
    expect(JSON.stringify(codes)).not.toContain(String.fromCharCode(0x2014));
  });

  it('label every 501(c) paragraph from 01 to 29 that the IRS lists, and no others', () => {
    const paragraphs = Array.from({ length: 29 }, (_, i) => String(i + 1).padStart(2, '0'));
    for (const code of paragraphs) {
      if (code === '28') {
        expect(codes.subsectionLabel(code), 'the IRS table has no 28').toBeNull();
        continue;
      }
      expect(codes.subsectionLabel(code), code).toBeTruthy();
      expect(codes.subsectionSection(code)).toBe(`501(c)(${Number(code)})`);
    }
    const other = Object.keys(codes.SUBSECTION_CODES).filter((code) => !paragraphs.includes(code));
    expect(other).toEqual(['40', '50', '60', '70', '71', '81', '92']);
    for (const code of other) expect(codes.subsectionSection(code) ?? '').not.toMatch(/^501\(c\)/);
    expect(codes.subsectionSection('99')).toBeNull();
  });
});

describe('isPrivateFoundation', () => {
  it('is true for 02, 03 and 04 only', () => {
    expect(codes.isPrivateFoundation('02')).toBe(true);
    expect(codes.isPrivateFoundation('03')).toBe(true);
    expect(codes.isPrivateFoundation('04')).toBe(true);
    expect(codes.isPrivateFoundation('00')).toBe(false);
    expect(codes.isPrivateFoundation('15')).toBe(false);
    expect(codes.isPrivateFoundation('16')).toBe(false);
    expect(codes.isPrivateFoundation('')).toBe(false);
    expect(codes.isPrivateFoundation(null)).toBe(false);
  });

  it('recognizes the public charity classifications', () => {
    expect(codes.isPublicCharity('15')).toBe(true);
    expect(codes.isPublicCharity('25')).toBe(true);
    expect(codes.isPublicCharity('04')).toBe(false);
    expect(codes.isPublicCharity('09')).toBe(false);
  });
});

describe('irsStatusFrom', () => {
  it('is active for 01, 02 and 25', () => {
    expect(codes.irsStatusFrom('01')).toBe('active');
    expect(codes.irsStatusFrom('02')).toBe('active');
    expect(codes.irsStatusFrom('25')).toBe('active');
  });

  it('is revoked for any other code the row carries, as SPEC 7.3 says', () => {
    expect(codes.irsStatusFrom('12')).toBe('revoked');
    expect(codes.irsStatusFrom('99')).toBe('revoked');
    expect(codes.irsStatusFrom(' 12 ')).toBe('revoked');
  });

  it('is unknown when the field is blank', () => {
    expect(codes.irsStatusFrom('')).toBe('unknown');
    expect(codes.irsStatusFrom('   ')).toBe('unknown');
    expect(codes.irsStatusFrom(null)).toBe('unknown');
    expect(codes.irsStatusFrom(undefined)).toBe('unknown');
  });
});

describe('isCharity and nonCharityNote', () => {
  it('treats subsection 03 as a charity', () => {
    expect(codes.isCharity('03')).toBe(true);
    expect(codes.isCharity('04')).toBe(false);
    expect(codes.isCharity(' 03 ')).toBe(true);
  });

  it('writes the note for 04 and 06 and nothing for others', () => {
    expect(codes.nonCharityNote('04')).toBe(
      'Not a charity. A 501(c)(4) social welfare organization.',
    );
    expect(codes.nonCharityNote('04', '1000')).toBe('Not a charity. A 501(c)(4) civic league.');
    expect(codes.nonCharityNote('06')).toBe('Not a charity. A 501(c)(6) business league.');
    expect(codes.nonCharityNote('06', '3000')).toBe(
      'Not a charity. A 501(c)(6) chamber of commerce.',
    );
    expect(codes.nonCharityNote('03')).toBeNull();
    expect(codes.nonCharityNote('07')).toBeNull();
    expect(codes.nonCharityNote(null)).toBeNull();
  });
});

describe('nteeMajorGroup', () => {
  it('returns the first letter when the IRS defines it', () => {
    expect(codes.nteeMajorGroup('A680')).toBe('A');
    expect(codes.nteeMajorGroup('S20')).toBe('S');
    expect(codes.nteeMajorGroup('t20')).toBe('T');
    expect(codes.nteeMajorGroup('')).toBeNull();
    expect(codes.nteeMajorGroup(null)).toBeNull();
    expect(codes.nteeMajorGroup('9')).toBeNull();
  });
});

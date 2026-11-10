import { describe, expect, it } from 'vitest';
import { EPOSTCARD_URL, latestPostcards, parsePostcardLine } from './epostcard';

function line(
  overrides: { ein?: string; year?: string; terminated?: string; website?: string } = {},
): string {
  const {
    ein = '123456789',
    year = '2024',
    terminated = 'F',
    website = 'www.example.org',
  } = overrides;
  return `${ein}|${year}|EXAMPLE FOOD PANTRY|T|${terminated}|01-01-${year}|12-31-${year}|${website}|Pat Example|1 Main St||Ojai||CA|93023|US|1 Main St||Ojai||CA|93023|US|||`;
}

describe('EPOSTCARD_URL', () => {
  it('is the IRS bulk download', () => {
    expect(EPOSTCARD_URL).toBe('https://apps.irs.gov/pub/epostcard/data-download-epostcard.zip');
  });
});

describe('parsePostcardLine', () => {
  it('reads the columns we use', () => {
    expect(parsePostcardLine(line())).toEqual({
      ein: '123456789',
      taxYear: 2024,
      legalName: 'EXAMPLE FOOD PANTRY',
      websiteText: 'www.example.org',
      terminated: false,
    });
  });

  it('pads an EIN that lost its leading zeros', () => {
    expect(parsePostcardLine(line({ ein: '12345' }))?.ein).toBe('000012345');
  });

  it('reads a terminated organization', () => {
    expect(parsePostcardLine(line({ terminated: 'T' }))?.terminated).toBe(true);
  });

  it('copes with a carriage return at the end of the line', () => {
    expect(parsePostcardLine(`${line()}\r`)?.websiteText).toBe('www.example.org');
  });

  it('treats an empty website as none and keeps the padding off a real one', () => {
    expect(parsePostcardLine(line({ website: '' }))?.websiteText).toBeNull();
    expect(parsePostcardLine(line({ website: '   ' }))?.websiteText).toBeNull();
    expect(parsePostcardLine(line({ website: ' example.org ' }))?.websiteText).toBe('example.org');
  });

  it('does not offer an email address as a website', () => {
    for (const website of [
      'someone1960@example.net',
      'info@example.org',
      'First.Last_2000@mail.example.co',
      'http://someone@gmail.com',
      'https://someone@gmail.com',
    ]) {
      expect(parsePostcardLine(line({ website }))?.websiteText).toBeNull();
    }
  });

  it('keeps a URL that happens to contain an at sign', () => {
    for (const website of ['https://www.youtube.com/@examplegroup', 'www.tiktok.com/@example']) {
      expect(parsePostcardLine(line({ website }))?.websiteText).toBe(website);
    }
  });

  it('leaves other filed text for the website check to judge', () => {
    expect(parsePostcardLine(line({ website: 'N/A' }))?.websiteText).toBe('N/A');
  });

  it('gives a null year when the year is not one', () => {
    expect(parsePostcardLine(line({ year: 'XXXX' }))?.taxYear).toBeNull();
  });

  it('returns null for a blank or malformed line', () => {
    expect(parsePostcardLine('')).toBeNull();
    expect(parsePostcardLine('\r')).toBeNull();
    expect(parsePostcardLine('123456789|2024|TOO FEW COLUMNS')).toBeNull();
    expect(parsePostcardLine(line({ ein: 'NOTANEIN' }))).toBeNull();
    expect(parsePostcardLine(line({ ein: '1234567890' }))).toBeNull();
  });
});

describe('latestPostcards', () => {
  const WANTED = new Set(['123456789', '000012345']);

  it('keeps the newest tax year per wanted EIN, in any file order', () => {
    const older = line({ year: '2021', website: 'old.example.org' });
    const newer = line({ year: '2024', website: 'new.example.org' });
    for (const lines of [
      [older, newer],
      [newer, older],
    ]) {
      expect(latestPostcards(lines, WANTED).get('123456789')?.websiteText).toBe('new.example.org');
    }
  });

  it('ignores EINs nobody asked for and matches a short EIN after padding', () => {
    const latest = latestPostcards(
      [line({ ein: '999999999' }), line({ ein: '12345' }), '', '\r'],
      WANTED,
    );
    expect([...latest.keys()]).toEqual(['000012345']);
  });

  it('prefers a line with a year over one without', () => {
    const undated = line({ year: 'XXXX', website: 'undated.example.org' });
    const dated = line({ year: '2019', website: 'dated.example.org' });
    expect(latestPostcards([dated, undated], WANTED).get('123456789')?.taxYear).toBe(2019);
    expect(latestPostcards([undated, dated], WANTED).get('123456789')?.taxYear).toBe(2019);
  });

  it('skips a malformed line for a wanted EIN', () => {
    expect(latestPostcards(['123456789|2024|TOO FEW'], WANTED).size).toBe(0);
  });

  it('reads an iterable of 1.5 million lines without gathering them first', () => {
    const total = 1_500_000;
    let produced = 0;
    function* lines(): Generator<string> {
      for (let i = 0; i < total; i++) {
        produced++;
        if (i === 10) yield line({ year: '2020', website: 'early.example.org' });
        else if (i === total - 1) yield line({ year: '2025', website: 'final.example.org' });
        else yield line({ ein: String(200_000_000 + i) });
      }
    }
    const latest = latestPostcards(lines(), WANTED);
    expect(produced).toBe(total);
    expect([...latest.keys()]).toEqual(['123456789']);
    expect(latest.get('123456789')?.websiteText).toBe('final.example.org');
  });
});

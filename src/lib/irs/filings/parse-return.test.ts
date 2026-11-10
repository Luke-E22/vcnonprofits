import { describe, expect, it } from 'vitest';
import { parseFiledReturn } from './parse-return';

const OBJECT_ID = '202400019349300918';

function returnXml(options: {
  type: string;
  form?: string;
  ein?: string;
  taxYear?: string;
  periodEnd?: string;
  beforeFiler?: string;
  schedules?: string;
}): string {
  const {
    type,
    form = '<ExpenseAmt>1</ExpenseAmt>',
    ein = '123456789',
    taxYear = '2023',
    periodEnd = '2024-06-30',
    beforeFiler = '',
    schedules = '',
  } = options;
  return `<?xml version="1.0" encoding="utf-8"?>
<Return returnVersion="2023v5.0" xmlns="http://www.irs.gov/efile">
  <ReturnHeader binaryAttachmentCnt="0">
    <TaxPeriodEndDt>${periodEnd}</TaxPeriodEndDt>
    <ReturnTypeCd>${type}</ReturnTypeCd>
    ${beforeFiler}
    <Filer>
      <EIN>${ein}</EIN>
      <BusinessName><BusinessNameLine1Txt>Example Food Pantry</BusinessNameLine1Txt></BusinessName>
    </Filer>
    <TaxYr>${taxYear}</TaxYr>
  </ReturnHeader>
  <ReturnData documentCnt="2">
    <IRS${type} documentId="IRS-1">${form}</IRS${type}>
    ${schedules}
  </ReturnData>
</Return>`;
}

const FULL_990 = `
  <WebsiteAddressTxt>WWW.EXAMPLE.ORG</WebsiteAddressTxt>
  <ActivityOrMissionDesc>Part one line one.</ActivityOrMissionDesc>
  <MissionDesc>Part three line one.</MissionDesc>
  <Desc>Program 4a.</Desc>
  <ExpenseAmt>100</ExpenseAmt>
  <ProgSrvcAccomActy2Grp><Desc>Program 4b.</Desc><ExpenseAmt>50</ExpenseAmt></ProgSrvcAccomActy2Grp>
  <ProgSrvcAccomActy3Grp><Desc>Program 4c.</Desc></ProgSrvcAccomActy3Grp>
  <ProgSrvcAccomActyOtherGrp><Desc>Program 4d one.</Desc></ProgSrvcAccomActyOtherGrp>
  <ProgSrvcAccomActyOtherGrp><Desc>Program 4d two.</Desc></ProgSrvcAccomActyOtherGrp>
  <OtherExpensesGrp><Desc>Insurance</Desc><TotalAmt>10</TotalAmt></OtherExpensesGrp>
  <OtherRevenueMiscGrp><Desc>Raffle</Desc></OtherRevenueMiscGrp>
`;

describe('parseFiledReturn on a Form 990', () => {
  it('reads each field from where the form puts it', () => {
    expect(parseFiledReturn(returnXml({ type: '990', form: FULL_990 }), OBJECT_ID)).toEqual({
      ein: '123456789',
      form: '990',
      taxYear: 2023,
      taxPeriod: '202406',
      objectId: OBJECT_ID,
      filerName: 'Example Food Pantry',
      missionText: 'Part three line one.',
      activityText: 'Part one line one.',
      programTexts: [
        'Program 4a.',
        'Program 4b.',
        'Program 4c.',
        'Program 4d one.',
        'Program 4d two.',
      ],
      scheduleO: [],
      websiteText: 'WWW.EXAMPLE.ORG',
      finalReturn: false,
    });
  });

  it('reads the Final return box as the IRS writes it', () => {
    // X is what the 1,550 real county returns have. true and 1 are the XML booleans.
    for (const mark of ['X', 'x', ' X ', 'true', '1']) {
      const form = `<FinalReturnInd>${mark}</FinalReturnInd>`;
      expect(parseFiledReturn(returnXml({ type: '990', form }), OBJECT_ID).finalReturn, mark).toBe(
        true,
      );
    }
  });

  it('reads an unchecked or missing Final return box as not final', () => {
    for (const form of [
      '<FinalReturnInd></FinalReturnInd>',
      '<FinalReturnInd>false</FinalReturnInd>',
      '<FinalReturnInd>0</FinalReturnInd>',
      '<InitialReturnInd>X</InitialReturnInd>',
    ]) {
      expect(parseFiledReturn(returnXml({ type: '990', form }), OBJECT_ID).finalReturn, form).toBe(
        false,
      );
    }
  });

  it('reads the Final return box on a 990-EZ and a 990-PF too', () => {
    const form = '<FinalReturnInd>X</FinalReturnInd>';
    for (const type of ['990EZ', '990PF']) {
      expect(parseFiledReturn(returnXml({ type, form }), OBJECT_ID).finalReturn, type).toBe(true);
    }
  });

  it('reads the filer name through Filer, not a preparer that comes first', () => {
    const beforeFiler =
      '<PreparerFirmGrp><PreparerFirmName><BusinessNameLine1Txt>Tax Firm LLP</BusinessNameLine1Txt></PreparerFirmName></PreparerFirmGrp>';
    expect(parseFiledReturn(returnXml({ type: '990', beforeFiler }), OBJECT_ID).filerName).toBe(
      'Example Food Pantry',
    );
  });

  it('joins the second line of a filer name', () => {
    const xml = returnXml({ type: '990' }).replace(
      '</BusinessNameLine1Txt>',
      '</BusinessNameLine1Txt><BusinessNameLine2Txt>DBA Hope Kitchen</BusinessNameLine2Txt>',
    );
    expect(parseFiledReturn(xml, OBJECT_ID).filerName).toBe('Example Food Pantry DBA Hope Kitchen');
  });

  it('leaves the filer name empty when the return has none', () => {
    const xml = returnXml({ type: '990' }).replace(/<BusinessName>[\s\S]*?<\/BusinessName>/, '');
    expect(parseFiledReturn(xml, OBJECT_ID).filerName).toBeNull();
  });

  it('never reads a Desc from deeper in the form', () => {
    const form = `<OtherExpensesGrp><Desc>Insurance</Desc></OtherExpensesGrp>
      <ProgSrvcAccomActy2Grp><Nested><Desc>Not a program</Desc></Nested></ProgSrvcAccomActy2Grp>`;
    expect(parseFiledReturn(returnXml({ type: '990', form }), OBJECT_ID).programTexts).toEqual([]);
  });

  it('copes with a program group that is empty or has no description', () => {
    const form = `<ProgSrvcAccomActy2Grp/><ProgSrvcAccomActy3Grp><ExpenseAmt>5</ExpenseAmt></ProgSrvcAccomActy3Grp>
      <ProgSrvcAccomActyOtherGrp/><ProgSrvcAccomActyOtherGrp><Desc>Kept.</Desc></ProgSrvcAccomActyOtherGrp>`;
    expect(parseFiledReturn(returnXml({ type: '990', form }), OBJECT_ID).programTexts).toEqual([
      'Kept.',
    ]);
  });

  it('gives null for the fields a return leaves out', () => {
    const filed = parseFiledReturn(
      returnXml({ type: '990', form: '<ExpenseAmt>1</ExpenseAmt>' }),
      OBJECT_ID,
    );
    expect(filed.missionText).toBeNull();
    expect(filed.activityText).toBeNull();
    expect(filed.websiteText).toBeNull();
    expect(filed.programTexts).toEqual([]);
  });

  it('treats an empty element as left out', () => {
    const form = '<MissionDesc></MissionDesc><WebsiteAddressTxt>   </WebsiteAddressTxt><Desc/>';
    const filed = parseFiledReturn(returnXml({ type: '990', form }), OBJECT_ID);
    expect(filed.missionText).toBeNull();
    expect(filed.websiteText).toBeNull();
    expect(filed.programTexts).toEqual([]);
  });
});

describe('parseFiledReturn on a Form 990-EZ', () => {
  it('reads the purpose, the website and each accomplishment', () => {
    const form = `<WebsiteAddressTxt>example.org</WebsiteAddressTxt>
      <PrimaryExemptPurposeTxt>Feeding families.</PrimaryExemptPurposeTxt>
      <ProgramSrvcAccomplishmentGrp><DescriptionProgramSrvcAccomTxt>Meals.</DescriptionProgramSrvcAccomTxt></ProgramSrvcAccomplishmentGrp>
      <ProgramSrvcAccomplishmentGrp><DescriptionProgramSrvcAccomTxt>Groceries.</DescriptionProgramSrvcAccomTxt></ProgramSrvcAccomplishmentGrp>`;
    expect(parseFiledReturn(returnXml({ type: '990EZ', form }), OBJECT_ID)).toMatchObject({
      form: '990-EZ',
      missionText: 'Feeding families.',
      activityText: null,
      programTexts: ['Meals.', 'Groceries.'],
      websiteText: 'example.org',
    });
  });

  it('reads a single accomplishment group', () => {
    const form = `<ProgramSrvcAccomplishmentGrp><DescriptionProgramSrvcAccomTxt>Only one.</DescriptionProgramSrvcAccomTxt></ProgramSrvcAccomplishmentGrp>`;
    expect(parseFiledReturn(returnXml({ type: '990EZ', form }), OBJECT_ID).programTexts).toEqual([
      'Only one.',
    ]);
  });
});

describe('parseFiledReturn on a Form 990-PF', () => {
  it('reads only the website', () => {
    const form = `<StatementsRegardingActyGrp><WebsiteAddressTxt>www.example.org</WebsiteAddressTxt></StatementsRegardingActyGrp>
      <SummaryOfDirectCharitableActyGrp><Description1Txt>Not used.</Description1Txt></SummaryOfDirectCharitableActyGrp>`;
    expect(parseFiledReturn(returnXml({ type: '990PF', form }), OBJECT_ID)).toMatchObject({
      form: '990-PF',
      missionText: null,
      activityText: null,
      programTexts: [],
      websiteText: 'www.example.org',
    });
  });

  it('gives a null website when the statements group has none', () => {
    const form = '<StatementsRegardingActyGrp><OtherInd>X</OtherInd></StatementsRegardingActyGrp>';
    expect(parseFiledReturn(returnXml({ type: '990PF', form }), OBJECT_ID).websiteText).toBeNull();
  });
});

describe('parseFiledReturn on Schedule O', () => {
  const detail = (ref: string, text: string) =>
    `<SupplementalInformationDetail><FormAndLineReferenceDesc>${ref}</FormAndLineReferenceDesc><ExplanationTxt>${text}</ExplanationTxt></SupplementalInformationDetail>`;

  it('reads every entry in document order', () => {
    const schedules = `<IRS990ScheduleO documentId="O-1">${detail('FORM 990, PART I, LINE 1:', 'First.')}${detail('Pt III, Line 31', 'Second.')}</IRS990ScheduleO>`;
    expect(parseFiledReturn(returnXml({ type: '990', schedules }), OBJECT_ID).scheduleO).toEqual([
      { ref: 'FORM 990, PART I, LINE 1:', text: 'First.' },
      { ref: 'Pt III, Line 31', text: 'Second.' },
    ]);
  });

  it('reads a single entry on any form that attaches one', () => {
    const schedules = `<IRS990ScheduleO>${detail('Part I Line 1', 'Only.')}</IRS990ScheduleO>`;
    expect(parseFiledReturn(returnXml({ type: '990EZ', schedules }), OBJECT_ID).scheduleO).toEqual([
      { ref: 'Part I Line 1', text: 'Only.' },
    ]);
  });

  it('keeps text with no reference and drops a reference with no text', () => {
    const schedules = `<IRS990ScheduleO>
      <SupplementalInformationDetail><ExplanationTxt>No ref.</ExplanationTxt></SupplementalInformationDetail>
      <SupplementalInformationDetail><FormAndLineReferenceDesc>No text</FormAndLineReferenceDesc></SupplementalInformationDetail>
    </IRS990ScheduleO>`;
    expect(parseFiledReturn(returnXml({ type: '990', schedules }), OBJECT_ID).scheduleO).toEqual([
      { ref: '', text: 'No ref.' },
    ]);
  });
});

describe('parseFiledReturn text handling', () => {
  function mission(raw: string): string | null {
    return parseFiledReturn(
      returnXml({ type: '990', form: `<MissionDesc>${raw}</MissionDesc>` }),
      OBJECT_ID,
    ).missionText;
  }

  it('leaves the text as filed', () => {
    expect(mission('SEE SCHEDULE O')).toBe('SEE SCHEDULE O');
    expect(mission('N/A')).toBe('N/A');
    expect(mission('Two  spaces and\na break.')).toBe('Two  spaces and\na break.');
    expect(mission('007')).toBe('007');
    expect(mission('1e5')).toBe('1e5');
  });

  it('decodes each XML escape exactly once', () => {
    expect(mission('Arts &amp; culture')).toBe('Arts & culture');
    expect(mission('Age &gt; 65 &lt; 90')).toBe('Age > 65 < 90');
    expect(mission('Literal &amp;lt; stays')).toBe('Literal &lt; stays');
  });

  it('decodes numeric character references', () => {
    expect(mission('Children&#8217;s home')).toBe('Children’s home');
    expect(mission('Children&#x2019;s home')).toBe('Children’s home');
  });

  it('reads CDATA text', () => {
    expect(mission('<![CDATA[Arts & culture]]>')).toBe('Arts & culture');
  });
});

describe('parseFiledReturn header handling', () => {
  it('keeps the leading zeros of an EIN', () => {
    expect(parseFiledReturn(returnXml({ type: '990', ein: '012345678' }), OBJECT_ID).ein).toBe(
      '012345678',
    );
  });

  it('reads the filer, not a paid preparer listed before it', () => {
    const beforeFiler = `<PreparerFirmGrp>
      <PreparerFirmEIN>987654321</PreparerFirmEIN>
      <EIN>987654321</EIN>
      <PreparerFirmName><BusinessNameLine1Txt>A Tax Firm LLP</BusinessNameLine1Txt></PreparerFirmName>
    </PreparerFirmGrp>`;
    expect(parseFiledReturn(returnXml({ type: '990', beforeFiler }), OBJECT_ID).ein).toBe(
      '123456789',
    );
  });

  it('takes the period from the end date, with or without a time zone', () => {
    expect(
      parseFiledReturn(returnXml({ type: '990', periodEnd: '2023-12-31-05:00' }), OBJECT_ID)
        .taxPeriod,
    ).toBe('202312');
  });

  it('gives null for a year or period it cannot read', () => {
    const filed = parseFiledReturn(
      returnXml({ type: '990', taxYear: 'unknown', periodEnd: '' }),
      OBJECT_ID,
    );
    expect(filed.taxYear).toBeNull();
    expect(filed.taxPeriod).toBeNull();
  });

  it('reads a return that starts with a byte order mark', () => {
    const bom = String.fromCharCode(0xfeff);
    expect(parseFiledReturn(`${bom}${returnXml({ type: '990' })}`, OBJECT_ID).form).toBe('990');
  });

  it('uses the same parse for many documents', () => {
    for (const type of ['990', '990EZ', '990PF', '990']) {
      expect(parseFiledReturn(returnXml({ type }), OBJECT_ID).ein).toBe('123456789');
    }
  });
});

describe('parseFiledReturn on documents that are not a return we read', () => {
  it('throws on an empty document', () => {
    expect(() => parseFiledReturn('', OBJECT_ID)).toThrow(`${OBJECT_ID}: not an IRS return`);
  });

  it('throws on other XML', () => {
    expect(() => parseFiledReturn('<rss><channel/></rss>', OBJECT_ID)).toThrow(/not an IRS return/);
    expect(() => parseFiledReturn('<Return><ReturnHeader/></Return>', OBJECT_ID)).toThrow(
      /not an IRS return/,
    );
  });

  it('throws on an HTML error page', () => {
    expect(() =>
      parseFiledReturn('<!doctype html><html><body><p>Not found</p></body></html>', OBJECT_ID),
    ).toThrow();
  });

  it('throws on a return type we do not read', () => {
    expect(() => parseFiledReturn(returnXml({ type: '990T' }), OBJECT_ID)).toThrow(
      /its type is "990T"/,
    );
  });

  it('throws when the form named in the header is not in the document', () => {
    const xml = returnXml({ type: '990' })
      .replace(/IRS990 documentId/, 'IRS990EZ documentId')
      .replace('</IRS990>', '</IRS990EZ>');
    expect(() => parseFiledReturn(xml, OBJECT_ID)).toThrow(/the 990 itself is missing/);
  });

  it('throws when the filer has no EIN', () => {
    expect(() => parseFiledReturn(returnXml({ type: '990', ein: '' }), OBJECT_ID)).toThrow(
      /no filer EIN/,
    );
    expect(() =>
      parseFiledReturn(returnXml({ type: '990', ein: '12-3456789' }), OBJECT_ID),
    ).toThrow(/no filer EIN/);
  });

  it('throws on a form element with nothing in it', () => {
    expect(() => parseFiledReturn(returnXml({ type: '990', form: '' }), OBJECT_ID)).toThrow(
      /the 990 itself is missing/,
    );
  });
});

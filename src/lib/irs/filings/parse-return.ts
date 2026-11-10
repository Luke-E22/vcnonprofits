// Read the fields we use out of one IRS e-file return. The text comes back exactly as filed, with
// placeholders like "N/A" and "See Schedule O" left in: deciding what is usable is a later step.

import { XMLParser } from 'fast-xml-parser';
import { efileFormForReturnType } from './filing-index';
import type { EfileForm, FiledReturn } from './types';

type FormFields = Pick<
  FiledReturn,
  'missionText' | 'activityText' | 'programTexts' | 'websiteText'
>;

const parser = new XMLParser({
  ignoreAttributes: true,
  // Values stay strings, so an EIN keeps its leading zeros.
  parseTagValue: false,
  // Also the switch for numeric references such as &#8217;, which are ordinary XML.
  htmlEntities: true,
});

type XmlElement = Record<string, unknown>;

function isElement(value: unknown): value is XmlElement {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One child comes back as a value and several as an array. An empty element is not an object. */
function elements(value: unknown): XmlElement[] {
  return (Array.isArray(value) ? value : [value]).filter(isElement);
}

function element(value: unknown): XmlElement | null {
  return elements(value)[0] ?? null;
}

function texts(value: unknown): string[] {
  const found: string[] = [];
  for (const item of Array.isArray(value) ? value : [value]) {
    const candidate = isElement(item) ? item['#text'] : item;
    if (typeof candidate === 'string' && candidate !== '') found.push(candidate);
  }
  return found;
}

function text(value: unknown): string | null {
  return texts(value)[0] ?? null;
}

function read990(form: XmlElement): FormFields {
  return {
    missionText: text(form.MissionDesc),
    activityText: text(form.ActivityOrMissionDesc),
    // Only these: a Desc anywhere deeper in the form is an expense or revenue line.
    programTexts: [
      ...texts(form.Desc),
      ...elements(form.ProgSrvcAccomActy2Grp).flatMap((group) => texts(group.Desc)),
      ...elements(form.ProgSrvcAccomActy3Grp).flatMap((group) => texts(group.Desc)),
      ...elements(form.ProgSrvcAccomActyOtherGrp).flatMap((group) => texts(group.Desc)),
    ],
    websiteText: text(form.WebsiteAddressTxt),
  };
}

function read990EZ(form: XmlElement): FormFields {
  return {
    missionText: text(form.PrimaryExemptPurposeTxt),
    activityText: null,
    programTexts: elements(form.ProgramSrvcAccomplishmentGrp).flatMap((group) =>
      texts(group.DescriptionProgramSrvcAccomTxt),
    ),
    websiteText: text(form.WebsiteAddressTxt),
  };
}

function read990PF(form: XmlElement): FormFields {
  return {
    missionText: null,
    activityText: null,
    programTexts: [],
    websiteText: text(element(form.StatementsRegardingActyGrp)?.WebsiteAddressTxt),
  };
}

const FORM_READERS: Record<EfileForm, (form: XmlElement) => FormFields> = {
  '990': read990,
  '990-EZ': read990EZ,
  '990-PF': read990PF,
};

function readScheduleO(data: XmlElement): FiledReturn['scheduleO'] {
  return elements(data.IRS990ScheduleO)
    .flatMap((schedule) => elements(schedule.SupplementalInformationDetail))
    .flatMap((detail) => {
      const explanation = text(detail.ExplanationTxt);
      return explanation === null
        ? []
        : [{ ref: text(detail.FormAndLineReferenceDesc) ?? '', text: explanation }];
    });
}

/** Line 2 of a name can carry the rest of it, or a "doing business as" name. */
function filerNameFrom(filer: XmlElement | null): string | null {
  const name = element(filer?.BusinessName);
  const lines = [text(name?.BusinessNameLine1Txt), text(name?.BusinessNameLine2Txt)];
  const joined = lines
    .filter((line) => line !== null)
    .join(' ')
    .trim();
  return joined === '' ? null : joined;
}

/** A checkbox on the form. The IRS writes a checked box as X, a yes-or-no field as true or 1. */
function isChecked(value: unknown): boolean {
  return /^(?:x|true|1)$/i.test(text(value)?.trim() ?? '');
}

function taxYearFrom(value: string | null): number | null {
  return value !== null && /^\d{4}$/.test(value) ? Number(value) : null;
}

function taxPeriodFrom(endDate: string | null): string | null {
  const match = endDate === null ? null : /^(\d{4})-(\d{2})/.exec(endDate);
  return match ? `${match[1]}${match[2]}` : null;
}

/** Throws on a document that is not a Form 990, 990-EZ or 990-PF return. */
export function parseFiledReturn(xml: string, objectId: string): FiledReturn {
  const parsed: unknown = parser.parse(xml);
  const root = isElement(parsed) ? element(parsed.Return) : null;
  const header = element(root?.ReturnHeader);
  const data = element(root?.ReturnData);
  if (!header || !data) throw new Error(`${objectId}: not an IRS return`);

  const returnType = text(header.ReturnTypeCd) ?? '';
  const form = efileFormForReturnType(returnType);
  if (!form) throw new Error(`${objectId}: not a return we read, its type is "${returnType}"`);
  const formData = element(data[`IRS${returnType}`]);
  if (!formData) throw new Error(`${objectId}: the ${form} itself is missing`);

  // Through Filer every time: a preparer's firm can come first in the document with its own EIN.
  const filer = element(header.Filer);
  const ein = text(filer?.EIN);
  if (ein === null || !/^\d{9}$/.test(ein)) throw new Error(`${objectId}: no filer EIN`);

  return {
    ein,
    form,
    taxYear: taxYearFrom(text(header.TaxYr)),
    taxPeriod: taxPeriodFrom(text(header.TaxPeriodEndDt)),
    objectId,
    filerName: filerNameFrom(filer),
    ...FORM_READERS[form](formData),
    scheduleO: readScheduleO(data),
    // The same element name on all three forms.
    finalReturn: isChecked(formData.FinalReturnInd),
  };
}

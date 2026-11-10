export type EfileForm = '990' | '990-EZ' | '990-PF';
export type FilingForm = EfileForm | '990-N';

/** The latest e-filed return for an organization, from the IRS index. */
export interface FilingRef {
  ein: string; // 9 digits
  form: EfileForm;
  taxPeriod: string; // YYYYMM
  objectId: string;
  batchId: string; // as the index spells it
  indexYear: number; // the /xml/<year>/ folder
}

/** A parsed return, text exactly as filed. */
export interface FiledReturn {
  ein: string;
  form: EfileForm;
  taxYear: number | null;
  taxPeriod: string | null; // YYYYMM from TaxPeriodEndDt
  objectId: string;
  /** The name on the return. A local club can file under its own name and sit in the IRS master file under its national body's. */
  filerName: string | null;
  /** Part III line 1 on a 990, primary exempt purpose on a 990-EZ, null on a 990-PF. */
  missionText: string | null;
  /** Part I line 1 on a 990, else null. */
  activityText: string | null;
  /** Program service descriptions in form order. Empty on a 990-PF. */
  programTexts: string[];
  scheduleO: { ref: string; text: string }[];
  websiteText: string | null;
  /** The filer checked "Final return" on the form, so the organization says it is winding up. */
  finalReturn?: boolean;
}

/** The latest Form 990-N for an organization. */
export interface PostcardFiling {
  ein: string;
  taxYear: number | null;
  legalName: string | null;
  websiteText: string | null;
  terminated: boolean;
}

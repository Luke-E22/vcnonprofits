import {
  composeEmail,
  count,
  entries,
  heading,
  longDate,
  paragraph,
  type EmailContent,
} from '../compose';

export type DigestClaim = {
  orgName: string;
  /** 'email_domain' | 'document', or any label the admin queue uses. */
  method: string;
  submittedOn?: Date | string;
  reviewUrl?: string;
  /** org_claims.status: 'pending', 'approved' or 'rejected'. Shown in words when given. */
  status?: string;
};

export type DigestImport = {
  orgName: string;
  feedUrl: string;
  itemsImported: number;
  /** The feed's last_status after the week's runs. */
  status: string;
};

export type AdminDigestInput = {
  newClaims: DigestClaim[];
  imports: DigestImport[];
  weekOf: Date | string;
};

const METHOD_LABELS: Record<string, string> = {
  email_domain: 'Email domain match',
  document: 'Document upload',
};

const STATUS_LABELS: Record<string, string> = {
  pending: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
};

/** The weekly admin digest of new claims and RSS imports (SPEC 8.3). */
export function adminDigest({ newClaims, imports, weekOf }: AdminDigestInput): EmailContent {
  const totalItems = imports.reduce((sum, entry) => sum + entry.itemsImported, 0);
  return composeEmail({
    subject: `Weekly digest for the week of ${longDate(weekOf)}`,
    blocks: [
      heading('New claims'),
      newClaims.length === 0
        ? paragraph('No new claims this week.')
        : entries(
            newClaims.map((claim) => ({
              title: claim.orgName,
              href: claim.reviewUrl,
              lines: [
                METHOD_LABELS[claim.method] ?? claim.method,
                ...(claim.submittedOn ? [`Submitted ${longDate(claim.submittedOn)}`] : []),
                ...(claim.status ? [STATUS_LABELS[claim.status] ?? claim.status] : []),
              ],
            })),
          ),
      heading('RSS imports'),
      imports.length === 0
        ? paragraph('No feeds were imported this week.')
        : paragraph(`${count(totalItems, 'item')} from ${count(imports.length, 'feed')}.`),
      ...(imports.length === 0
        ? []
        : [
            entries(
              imports.map((entry) => ({
                title: entry.orgName,
                lines: [
                  count(entry.itemsImported, 'item imported', 'items imported'),
                  entry.feedUrl,
                  `Status: ${entry.status}`,
                ],
              })),
            ),
          ]),
    ],
  });
}

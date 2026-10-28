import { button, composeEmail, paragraph, type EmailContent } from '../compose';

export type PaymentFailedInput = { orgName: string; portalUrl: string };

/** Sent on invoice.payment_failed. The 14 day grace period is SPEC 8.2. */
export function paymentFailed({ orgName, portalUrl }: PaymentFailedInput): EmailContent {
  return composeEmail({
    subject: 'Your membership payment did not go through',
    blocks: [
      paragraph(`We could not collect the membership payment for ${orgName}.`),
      paragraph(
        'Your profile stays verified. If the payment is not settled within 14 days, posting pauses and Featured placement is removed until it is.',
      ),
      button('Update your billing details', portalUrl),
      paragraph('If you already fixed this, you can ignore this email.'),
    ],
  });
}

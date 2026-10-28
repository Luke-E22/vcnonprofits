import type { InvoiceListResult } from '@/app/dashboard/_lib/invoices';
import { Notice } from '@/components/form';
import { formatDateCard } from '@/lib/data/format';

/**
 * The invoice list on the Membership tab (SPEC 5.11), from listMembershipInvoices: date, amount,
 * status and a link to Stripe's hosted invoice page. Shown only for a membership Stripe bills; a
 * site without a Stripe key shows nothing.
 */
export function MembershipInvoices({ result }: { result: InvoiceListResult }) {
  if (result.kind === 'unavailable') return null;

  return (
    <section aria-labelledby="invoices-heading" className="flex flex-col gap-space-4">
      <h2 id="invoices-heading" className="t-heading-2 text-ink">
        Invoices
      </h2>
      {result.kind === 'error' ? (
        <Notice tone="alert" title="We could not load your invoices. Reload the page in a minute.">
          <p>Manage billing opens Stripe&apos;s billing page, which lists them too.</p>
        </Notice>
      ) : result.invoices.length === 0 ? (
        <p className="t-body text-ink-muted">There are no invoices yet.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-md border border-line bg-surface-raised">
            <table className="t-body-sm w-full border-collapse text-left tabular-nums text-ink">
              <caption className="sr-only">Your most recent invoices, newest first</caption>
              <thead className="bg-surface-sunken">
                <tr>
                  <th scope="col" className="t-label px-space-4 py-space-3 text-ink-muted">
                    Date
                  </th>
                  <th scope="col" className="t-label px-space-4 py-space-3 text-ink-muted">
                    Amount
                  </th>
                  <th scope="col" className="t-label px-space-4 py-space-3 text-ink-muted">
                    Status
                  </th>
                  <th scope="col" className="t-label px-space-4 py-space-3 text-ink-muted">
                    Invoice
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.invoices.map((invoice) => {
                  const date = formatDateCard(invoice.issuedAt);
                  return (
                    <tr key={invoice.id} className="border-t border-line">
                      <td className="whitespace-nowrap px-space-4 py-space-3">{date}</td>
                      <td className="whitespace-nowrap px-space-4 py-space-3">{invoice.amount}</td>
                      <td className="whitespace-nowrap px-space-4 py-space-3">{invoice.status}</td>
                      {/* The link is 44px tall itself, so its cell drops the row padding. */}
                      <td className="whitespace-nowrap px-space-4 py-0">
                        {invoice.url ? (
                          <a
                            href={invoice.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-11 items-center text-link underline underline-offset-2"
                          >
                            {/* One inline span, so the flex container keeps the space before the
                                screen reader text. */}
                            <span>
                              View{' '}
                              <span className="sr-only">
                                the invoice of {date}
                                {invoice.number ? `, number ${invoice.number}` : ''} (opens in a new
                                tab)
                              </span>
                            </span>
                          </a>
                        ) : (
                          <span className="text-ink-muted">Not available</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="t-caption text-ink-muted">
            From Stripe, which bills your membership. Manage billing has every invoice.
          </p>
        </>
      )}
    </section>
  );
}

import Form from 'next/form';

import { Button, SearchField } from '@/components/ui';

export interface ClaimSearchFormProps {
  /** The current ?q= value, so the box shows what was searched. */
  defaultQuery: string;
}

/**
 * The organization search on /claim: a GET form to /claim?q=. The search box itself submits as q,
 * so the search works before the page hydrates and without JavaScript. The page keys this form by
 * the query, so Back and Forward show the query the results are for.
 */
export function ClaimSearchForm({ defaultQuery }: ClaimSearchFormProps) {
  return (
    <Form
      action="/claim"
      role="search"
      aria-label="Search for your organization"
      className="vcn-form"
    >
      <SearchField
        id="claim-search"
        name="q"
        label="Find your organization"
        hint="Search by name, or by EIN with or without the dash."
        placeholder="Organization name or EIN"
        defaultValue={defaultQuery}
      />
      <div className="vcn-form-actions">
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </div>
    </Form>
  );
}

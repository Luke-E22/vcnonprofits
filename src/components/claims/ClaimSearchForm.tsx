'use client';

import Form from 'next/form';
import { useState } from 'react';

import { Button, SearchField } from '@/components/ui';

export interface ClaimSearchFormProps {
  /** The current ?q= value, so the box shows what was searched. */
  defaultQuery: string;
}

/**
 * The organization search on /claim: a GET form to /claim?q=. SearchField has no name prop, so a
 * hidden input carries the typed value as q.
 */
export function ClaimSearchForm({ defaultQuery }: ClaimSearchFormProps) {
  const [query, setQuery] = useState(defaultQuery);
  return (
    <Form
      action="/claim"
      role="search"
      aria-label="Search for your organization"
      className="vcn-form"
    >
      <SearchField
        id="claim-search"
        label="Find your organization"
        hint="Search by name, or by EIN with or without the dash."
        placeholder="Organization name or EIN"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <input type="hidden" name="q" value={query} />
      <div className="vcn-form-actions">
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </div>
    </Form>
  );
}

-- Where organizations.revenue_amount came from (SPEC 7.1). The IRS import writes revenue from the
-- EO BMF; the ProPublica enrichment replaces it only with a newer filing, records which filing, and
-- links the organization's ProPublica page. propublica_checked_at lets the enrichment skip
-- organizations it looked at recently, whether or not that look changed anything.

alter table public.organizations
  add column revenue_source text not null default 'irs_bmf',
  add column revenue_tax_period text,
  add column propublica_url text,
  add column propublica_checked_at timestamptz;

alter table public.organizations
  add constraint organizations_revenue_source_check check (revenue_source in ('irs_bmf', 'propublica')),
  -- The IRS writes a tax period as YYYYMM; ProPublica's tax_prd uses the same form.
  add constraint organizations_revenue_tax_period_check check (
    revenue_tax_period is null or revenue_tax_period ~ '^[0-9]{6}$'
  );

comment on column public.organizations.revenue_source is
  'irs_bmf when revenue_amount is the EO BMF REVENUE_AMT, propublica when the enrichment replaced it with a newer filing.';
comment on column public.organizations.revenue_tax_period is
  'Tax period (YYYYMM) of the return revenue_amount was read from. From the IRS file it is the BMF TAX_PERIOD (the latest return filed, of any kind), written only when a Form 990 or 990-EZ filer reported REVENUE_AMT; null for Form 990-N filers, whose zero comes from no return line, and for a blank revenue. From ProPublica it is the filing that supplied the revenue.';
comment on column public.organizations.propublica_url is
  'The organization page on ProPublica Nonprofit Explorer, set by the enrichment when the EIN is listed there.';
comment on column public.organizations.propublica_checked_at is
  'When the ProPublica enrichment last looked at this organization. Null until the first look.';

create index organizations_propublica_checked_at_idx on public.organizations
  using btree (propublica_checked_at);

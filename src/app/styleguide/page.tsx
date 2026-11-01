import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import tokens from '@/design/tokens.json';
import { Container, Section } from '@/components/site';
import { Button, NewsItem, OrgCard, SearchField, Stat, Tag } from '@/components/ui';
import { Notice } from '@/components/form';
import { EmptyState, Markdown, Pagination } from '@/components/content';
import { FormDemo, QuizOptionDemo, SearchFieldDemo, TagChipsDemo } from './demos';

export const metadata: Metadata = {
  title: 'Styleguide',
  robots: { index: false, follow: false },
};

function Block({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-line py-space-7">
      <h2 id={id} className="t-heading-1 mb-space-5">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The light and dark values of a color token, or the token it aliases. */
function colorValues(value: string | { light: string; dark: string }): string {
  if (typeof value === 'string') return `alias of ${value.slice(1, -1)}`;
  return `${value.light} light · ${value.dark} dark`;
}

/** A short member profile in Markdown: a heading, a paragraph with links, a list, a quote and code. */
const MARKDOWN_SAMPLE = `# What your profile can include

Your profile in the [Directory](/directory) shows your mission, the cities you serve and the News you publish. You can check your exempt status in the [IRS Tax Exempt Organization Search](https://apps.irs.gov/app/eos/).

- Your mission in your own words
- Up to three cause areas
- A link to your own donation page

> The site never processes donations. Your Donate link goes to your organization's own page.

Write each city the way the Directory does, for example \`Port Hueneme\`.
`;

export default function StyleguidePage() {
  return (
    <>
      <Section className="pt-space-7">
        <Container>
          <h1 className="t-display">Styleguide</h1>
          <p className="t-lead vcn-prose mt-space-3 text-ink-muted">
            The components, the type ramp and the color tokens, each in the state the design kit
            previews. Figures shown here are illustrative, not published data. Switch themes with
            the toggle in the footer, the only one on the site.
          </p>
        </Container>
      </Section>

      <Container>
        <Block id="sg-button" title="Button">
          <div className="vcn-row">
            <Button>Take the quiz</Button>
            <Button variant="secondary">Claim your profile</Button>
            <Button variant="quiet" icon="arrow">
              Read the agenda
            </Button>
            <Button size="lg" icon="arrow">
              Find your match
            </Button>
            <Button disabled>Submitting</Button>
            <Button
              variant="secondary"
              href="https://apps.irs.gov/app/eos/"
              target="_blank"
              rel="noopener"
            >
              Check exempt status
              <span className="sr-only"> (opens in a new tab)</span>
            </Button>
          </div>
          <div className="vcn-row vcn-plate vcn-on-navy mx-space-4 mb-space-4">
            <Button>Sign the letter</Button>
            <Button variant="secondary">See who signed</Button>
          </div>
          <div className="vcn-col" id="sg-button-prose">
            <h3 className="t-heading-3">Inside running text</h3>
            <div className="t-body vcn-prose flex flex-col items-start gap-space-3">
              <p>
                Find your organization in the <Link href="/directory">Directory</Link>, then claim
                the profile. Links in running text are underlined in the link color. A Button that
                is a link keeps its own colors and no underline.
              </p>
              <div className="flex flex-wrap gap-space-3">
                <Button href="/claim">Claim your profile</Button>
                <Button variant="secondary" href="/join">
                  Join the coalition
                </Button>
              </div>
            </div>
          </div>
        </Block>

        <Block id="sg-tag" title="Tag">
          <div className="vcn-row">
            <Tag>Youth development</Tag>
            <Tag tone="pacific">Camarillo</Tag>
            <Tag tone="gold">Featured</Tag>
            <Tag tone="kelp" icon="check">
              Verified
            </Tag>
            <Tag tone="alert">Revoked</Tag>
          </div>
          <div className="vcn-col">
            <h3 className="t-heading-3">Filter chips</h3>
            <p className="t-body-sm vcn-prose text-ink-muted">
              A Tag with onClick is a button that reports aria-pressed. The pill stays 26px tall and
              the touch target around it is 44px. The second list draws each target as a dashed
              outline at the narrowest card width, where the chips wrap onto several rows.
            </p>
            <div className="grid gap-space-6 md:grid-cols-2 md:items-start">
              <TagChipsDemo label="Cause area" />
              <div className="w-[var(--card-min)] max-w-full">
                <TagChipsDemo label="Cause area, touch targets shown" showTargets />
              </div>
            </div>
          </div>
        </Block>

        <Block id="sg-search" title="SearchField">
          <div className="vcn-col gap-space-6">
            <SearchFieldDemo />
            <SearchField
              id="styleguide-search-error"
              label="Find your organization"
              placeholder="Name or EIN"
              hint="Search by name or by the nine-digit EIN, then choose your organization."
              defaultValue="Food Share"
              error="Choose your organization from the results."
            />
          </div>
        </Block>

        <Block id="sg-org" title="OrgCard">
          <div className="vcn-row items-stretch">
            <OrgCard
              name="Food Share of Ventura County"
              city="Oxnard"
              revenueBand="Revenue over $10M"
              causes={['Food security', 'Human services']}
              mission="The regional food bank, distributing food to a network of partner agencies across the county."
              verified
              href="#sg-org"
            />
            <OrgCard
              name="Ojai Valley Land Conservancy"
              city="Ojai"
              revenueBand="Revenue $1M to $5M"
              causes={['Environment', 'Open space', 'Trails']}
              mission="Preserves open space and trails in the Ojai Valley for the public."
              verified={false}
              href="#sg-org"
              cta="View profile"
            />
            <OrgCard
              name="Food Share of Ventura County"
              city="Oxnard"
              revenueBand="Revenue over $10M"
              causes={['Food security', 'Human services']}
              mission="The regional food bank, distributing food to a network of partner agencies across the county."
              verified
              featured
              href="#sg-org"
            />
          </div>
          <div className="vcn-col">
            <h3 className="t-heading-3">Verified and Featured at the narrowest width</h3>
            <p className="t-body-sm vcn-prose text-ink-muted">
              With both status Tags the card head wraps, so the Tags move below a name that needs
              the room. Hover keeps the gold top rule.
            </p>
            <div className="w-[var(--card-min)] max-w-full [&>.vcn-org]:min-w-0">
              <OrgCard
                name="Food Share of Ventura County"
                city="Oxnard"
                revenueBand="Revenue over $10M"
                causes={['Food security', 'Human services']}
                mission="The regional food bank, distributing food to a network of partner agencies across the county."
                verified
                featured
                href="#sg-org"
              />
            </div>
          </div>
        </Block>

        <Block id="sg-news" title="NewsItem">
          <div className="vcn-col">
            <NewsItem
              source="Boys & Girls Club of Greater Oxnard"
              date="Oct 24, 2026"
              category="Youth"
              headline="New teen center opens on Saviers Road"
              excerpt="The 12,000 square foot center adds after-school programming for 400 more teens on the south side of the city."
              href="#sg-news"
              external
            />
            <NewsItem
              source="Ventura Land Trust"
              date="Oct 22, 2026"
              category="Environment"
              headline="Harmon Canyon trail reopens after winter repairs"
              href="#sg-news"
              external
            />
            <NewsItem
              card
              featured
              source="Ventura County Nonprofits"
              date="Oct 20, 2026"
              headline="County supervisors adopt nonprofit indirect cost policy"
              excerpt="Member organizations asked for it in March. Here is what changes for county-funded contracts starting July 2027."
              href="#sg-news"
            />
          </div>
        </Block>

        <Block id="sg-quiz" title="QuizOption">
          <QuizOptionDemo />
        </Block>

        <Block id="sg-stat" title="Stat">
          <div className="vcn-row items-stretch">
            <Stat value="1,948" label="Registered nonprofits" source="IRS EO BMF, Sept 2026" />
            <Stat value="10" label="Cities, one voice" source="Ventura County" />
          </div>
          <div className="vcn-row vcn-plate vcn-on-navy mx-space-4 mb-space-4 items-stretch">
            <Stat value="$2.1B" label="Sector revenue" source="Form 990 filings, FY2024" />
          </div>
          <p className="t-caption px-space-4 text-ink-muted">
            Figures shown here are illustrative, not published data.
          </p>
        </Block>

        <Block id="sg-forms" title="Forms">
          <div className="vcn-col">
            <FormDemo />
          </div>
          <div className="vcn-col">
            <Notice tone="pacific" title="Your draft is saved">
              Publish it when you are ready.
            </Notice>
            <Notice tone="kelp" title="Profile updated">
              The Directory shows your changes.
            </Notice>
            <Notice tone="gold" title="Action needed on your claim">
              Add a document that shows you work for this organization.
            </Notice>
            <Notice tone="alert" title="We could not save your changes">
              Check the fields marked above and try again.
            </Notice>
          </div>
        </Block>

        <Block id="sg-content" title="Content">
          <div className="vcn-col">
            <h3 className="t-heading-3">Markdown</h3>
            <Markdown>{MARKDOWN_SAMPLE}</Markdown>
          </div>
          <div className="vcn-col" id="sg-pagination">
            <h3 className="t-heading-3">Pagination</h3>
            <Pagination
              page={3}
              totalPages={12}
              hrefFor={(page) => `/styleguide?page=${page}#sg-pagination`}
            />
          </div>
          <div className="vcn-col">
            <h3 className="t-heading-3">EmptyState</h3>
            <EmptyState
              title="No organizations match"
              body="Try a wider search or a different city."
              action={{ label: 'Clear filters', href: '/directory' }}
            />
          </div>
        </Block>

        <Block id="sg-type" title="Type ramp">
          <div className="flex flex-col gap-space-7">
            {tokens.type.groups.map((group) => (
              <div key={group.name}>
                <h3 className="t-heading-3">{group.name}</h3>
                <p className="t-body-sm vcn-prose mt-space-1 text-ink-muted">{group.note}</p>
                <ul className="mt-space-4">
                  {group.styles.map((style) => (
                    <li key={style.name} className="border-t border-line py-space-4">
                      <div className="t-label text-ink-muted">{style.name}</div>
                      <div className={`t-${style.name} mt-space-2 break-words`}>{style.sample}</div>
                      <p className="t-caption vcn-prose mt-space-2 text-ink-muted">{style.usage}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Block>

        <Block id="sg-color" title="Color">
          <ul className="grid gap-space-4 sm:grid-cols-2 lg:grid-cols-3">
            {tokens.color.tokens.map((token) => (
              <li
                key={token.name}
                className="flex gap-space-4 rounded-md border border-line bg-surface-raised p-space-4"
              >
                <span
                  aria-hidden="true"
                  className="block size-space-7 shrink-0 rounded-sm border border-line"
                  style={{ background: `var(--${token.name})` }}
                />
                <div className="min-w-0">
                  <div className="t-body-strong">{token.name}</div>
                  <div className="t-code text-ink-muted">{colorValues(token.value)}</div>
                  <p className="t-body-sm mt-space-1 text-ink-muted">{token.usage}</p>
                </div>
              </li>
            ))}
          </ul>
        </Block>

        <Block id="sg-gradient" title="Gradient">
          <ul className="grid gap-space-4 sm:grid-cols-2">
            {(tokens.gradient?.tokens ?? []).map((token) => (
              <li
                key={token.name}
                className="overflow-hidden rounded-md border border-line bg-surface-raised"
              >
                <span aria-hidden="true" className={`block h-space-9 vcn-${token.name}`} />
                <div className="p-space-4">
                  <div className="t-body-strong">{token.name}</div>
                  <div className="t-code text-ink-muted">.vcn-{token.name}</div>
                  <p className="t-body-sm mt-space-1 text-ink-muted">{token.usage}</p>
                  {token.text.length > 0 ? (
                    <p className="t-caption mt-space-1 text-ink-muted">
                      Text it carries at 4.5:1 or more: {token.text.join(', ')}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Block>
      </Container>
    </>
  );
}

// Shared pieces of the browser checks: the six key pages SPEC 10 names, a saved Donor Match
// result to open, and an axe run that prints every violation and returns the ones that fail.

import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

/** The WCAG rule sets axe checks: 2.0, 2.1 and 2.2 at levels A and AA. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Impacts that fail a page. SPEC 10: zero serious violations is the bar. */
const FAILING_IMPACTS: ReadonlySet<string> = new Set(['serious', 'critical']);

/**
 * A complete answer set for POST /api/match. Every donor answers the city question (q2) first
 * since bank version 2; Outside the county names no city.
 */
export const FIXED_ANSWERS: Readonly<Record<string, string>> = {
  q2: 'outside_county',
  q1: 'across_county',
  q3: 'culture',
  q4: 'whole_community',
  q5: 'kid_learns_instrument',
  q6: 'both',
  q7: 'no_preference',
  q8: 'people_stories',
  q9: 'volunteer_events',
  q10: 'youth_orchestra',
  q11: 'not_enough_for_kids',
  q12: 'both',
};

/** Saves a quiz result for FIXED_ANSWERS and returns the path of its results page. */
export async function createResultsPath(request: APIRequestContext): Promise<string> {
  const response = await request.post('/api/match', { data: { answers: FIXED_ANSWERS } });
  expect(response.status(), 'POST /api/match saves a result').toBe(201);
  const body = (await response.json()) as { id?: unknown };
  expect(typeof body.id, 'POST /api/match returns the result id').toBe('string');
  return `/match/results/${encodeURIComponent(String(body.id))}`;
}

export interface KeyPage {
  name: string;
  /** The path to open. The results page saves a fresh result first. */
  path: (request: APIRequestContext) => Promise<string>;
}

const fixed = (path: string) => async (): Promise<string> => path;

/** The six pages SPEC 10 and SPEC 13 Phase 9 hold to the axe and Lighthouse bar. */
export const KEY_PAGES: readonly KeyPage[] = [
  { name: 'home', path: fixed('/') },
  { name: 'directory', path: fixed('/directory') },
  { name: 'profile', path: fixed('/directory/new-west-symphony-association-thousand-oaks') },
  { name: 'quiz', path: fixed('/match') },
  { name: 'results', path: createResultsPath },
  { name: 'join', path: fixed('/join') },
];

/** Opens a page and waits until its scripts have loaded and the network is quiet. */
export async function openPage(page: Page, path: string): Promise<void> {
  const response = await page.goto(path, { waitUntil: 'networkidle' });
  expect(response?.status(), `${path} answers 200`).toBe(200);
}

type AxeResults = Awaited<ReturnType<AxeBuilder['analyze']>>;
type AxeViolation = AxeResults['violations'][number];

function describeViolation(violation: AxeViolation): string {
  const lines = [
    `[${violation.impact ?? 'unknown'}] ${violation.id}: ${violation.help} (${violation.nodes.length} ${violation.nodes.length === 1 ? 'node' : 'nodes'})`,
    `  ${violation.helpUrl}`,
  ];
  for (const node of violation.nodes) {
    lines.push(`  - ${node.target.join(' ')}`);
    if (node.failureSummary) {
      lines.push(...node.failureSummary.split('\n').map((line) => `      ${line}`));
    }
  }
  return lines.join('\n');
}

/**
 * Runs axe on the page as it stands, prints every violation of any impact under the label, attaches
 * the full results to the test, and returns a one-line summary of each serious or critical one.
 */
export async function axeFailures(
  page: Page,
  pageLabel: string,
  testInfo: TestInfo,
): Promise<string[]> {
  const label = `${pageLabel}, ${testInfo.project.name}`;
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const { violations, passes, incomplete } = results;

  // Rules axe could not decide (often contrast over a gradient or an overlap) are listed by id
  // so a person can look; they never fail the test.
  const review = incomplete.map((rule) => `${rule.id} x${rule.nodes.length}`).join(', ');
  const tally = `${passes.length} rules passed${review ? `; needs review: ${review}` : ''}`;
  if (violations.length === 0) {
    console.log(`axe ${label}: no violations (${tally})`);
  } else {
    console.log(
      `axe ${label}: ${violations.length} ${violations.length === 1 ? 'violation' : 'violations'} (${tally})\n${violations.map(describeViolation).join('\n')}`,
    );
  }
  await testInfo.attach(`axe ${label}.json`, {
    body: JSON.stringify(violations, null, 2),
    contentType: 'application/json',
  });

  return violations
    .filter((violation) => FAILING_IMPACTS.has(violation.impact ?? ''))
    .map(
      (violation) =>
        `${label}: [${violation.impact}] ${violation.id} on ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    );
}

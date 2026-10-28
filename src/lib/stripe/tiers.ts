// Membership tiers and the Featured add-on as data (SPEC 8.1). Nothing here talks to Stripe or
// reads the environment, so a client component can import it. Prices are never written here:
// they live in Stripe and reach a page through getDisplayPrices in prices.ts (SPEC 5.7).
//
// Whether the three tiers are a posting cadence or a billing frequency is open (SPEC 14 item 1).
// The code reads one Price per tier from the environment and does not care which: if the answer
// is monthly billing, the Prices change in Stripe and in the env, not here. The cadence lines
// below do care: they read the tiers as posting cadences, all billed annually, and are marked
// [CONFIRM] until Luke answers.

export const PAID_TIERS = ['quarterly', 'monthly', 'weekly'] as const;
export type PaidTier = (typeof PAID_TIERS)[number];

/** The env variable that holds each Price id (SPEC 11). */
export const PRICE_ENV_NAMES = {
  quarterly: 'STRIPE_PRICE_MEMBER_QUARTERLY',
  monthly: 'STRIPE_PRICE_MEMBER_MONTHLY',
  weekly: 'STRIPE_PRICE_MEMBER_WEEKLY',
  featured: 'STRIPE_PRICE_FEATURED',
} as const;
export type PriceKey = keyof typeof PRICE_ENV_NAMES;
export type PriceEnvName = (typeof PRICE_ENV_NAMES)[PriceKey];

export type TierDefinition = {
  tier: PaidTier;
  /** The product name as it reads on the plan card. */
  name: string;
  postsPerYear: number;
  envName: PriceEnvName;
  /**
   * One plain line about posting cadence for the plan card. [CONFIRM] SPEC 14 item 1: this copy
   * assumes the tiers are posting cadences billed annually. If they are billing frequencies, the
   * three lines change.
   */
  cadence: string;
};

export const TIERS: Record<PaidTier, TierDefinition> = {
  quarterly: {
    tier: 'quarterly',
    name: 'Member quarterly',
    postsPerYear: 4,
    envName: PRICE_ENV_NAMES.quarterly,
    cadence: 'Post to News four times a year.',
  },
  monthly: {
    tier: 'monthly',
    name: 'Member monthly',
    postsPerYear: 12,
    envName: PRICE_ENV_NAMES.monthly,
    cadence: 'Post to News twelve times a year, about once a month.',
  },
  weekly: {
    tier: 'weekly',
    name: 'Member weekly',
    postsPerYear: 52,
    envName: PRICE_ENV_NAMES.weekly,
    cadence: 'Post to News fifty-two times a year, about once a week.',
  },
};

export const FEATURED = {
  name: 'Featured add-on',
  envName: PRICE_ENV_NAMES.featured,
  line: 'Featured placement in Donor Match results and the gold Featured tag on your profile. Needs an active membership.',
} as const;

export function isPaidTier(value: unknown): value is PaidTier {
  return typeof value === 'string' && (PAID_TIERS as readonly string[]).includes(value);
}

/** Posts per membership year for a memberships.tier value. Founding partners are unlimited (null). */
export function postsPerYearForTier(tier: string): number | null {
  return isPaidTier(tier) ? TIERS[tier].postsPerYear : null;
}

/** The shape of Stripe's Price.recurring that formatPrice reads. */
export type PriceRecurring = { interval: string; interval_count?: number | null };

/** Currencies Stripe quotes in whole units rather than hundredths. */
const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
]);

function cadencePhrase(recurring: PriceRecurring | null | undefined): string | null {
  if (!recurring || !recurring.interval) return null;
  const count = recurring.interval_count ?? 1;
  if (count === 1) return `a ${recurring.interval}`;
  return `every ${count} ${recurring.interval}s`;
}

/**
 * "$240 a year" from a Stripe unit amount (in the currency's smallest unit) and currency code.
 * Whole amounts drop the cents, per BRAND.md money style. Null when the amount is unknown.
 */
export function formatPrice(
  unitAmount: number | null | undefined,
  currency: string,
  recurring: PriceRecurring | null = null,
): string | null {
  if (unitAmount === null || unitAmount === undefined || !Number.isFinite(unitAmount)) return null;
  const code = currency.toUpperCase();
  const amount = ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase())
    ? unitAmount
    : unitAmount / 100;
  const whole = Number.isInteger(amount);
  let money: string;
  try {
    money = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    money = `${amount} ${code}`;
  }
  const cadence = cadencePhrase(recurring);
  return cadence ? `${money} ${cadence}` : money;
}

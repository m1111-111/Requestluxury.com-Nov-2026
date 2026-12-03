/**
 * Membership: the three demonstration tiers shown on /membership and teased on the home page.
 *
 * Source: docs/REDESIGN_DEC2026_GEMINI.md, "Accepted" section 5 (it overrides the spec and the
 * stage prompt). The tiers are Collector, Patron and Private. Perks describe how the desk works
 * today; there are no partner perks we do not hold, no numbers we cannot honour, and no fees.
 * Membership is a demonstration and is not yet available: nothing here can be bought.
 *
 * Enquiries go through RequestInformationForm as lead_type 'concierge_service' with
 * metadata { service: 'membership', tier } (docs/REDESIGN_DEC2026_SPEC.md section 3).
 */

/** The tier names in display order. Use these for the enquiry form's "Membership tier" options. */
export const MEMBERSHIP_TIER_NAMES = ['Collector', 'Patron', 'Private'] as const;

export type MembershipTierName = (typeof MEMBERSHIP_TIER_NAMES)[number];

/** Metadata key and label used for the tier answer on the enquiry form. */
export const MEMBERSHIP_FORM = {
  service: 'membership',
  source: 'membership',
  interestKey: 'tier',
  interestLabel: 'Membership tier',
} as const;

/** The plain statement every membership surface shows. */
export const MEMBERSHIP_NOTICE =
  'Membership is a demonstration and is not yet available. Nothing on this page can be bought, and no fees are taken.';

/** Hero photograph for /membership: an empty library with burgundy leather armchairs. See docs/DEMO_IMAGES.md. */
export const MEMBERSHIP_HERO_IMAGE = 'https://images.unsplash.com/photo-1777714294844-54a1416d70fa?auto=format&fit=crop&w=1600&q=80';

export interface MembershipTier {
  slug: string;
  name: MembershipTierName;
  /** One line on who it is for and how you join (from the accepted table's "Who / terms"). */
  terms: string;
  /** What it costs. "Complimentary" or "On application": never a figure. */
  pricing: string;
  /** One or two sentences: who the tier suits. */
  whoItSuits: string;
  /** The perks this tier adds (each tier also includes everything in the tier before it). */
  adds: string[];
}

export const MEMBERSHIP_TIERS: readonly MembershipTier[] = [
  {
    slug: 'collector',
    name: 'Collector',
    terms: 'Complimentary, on registration',
    pricing: 'Complimentary',
    whoItSuits:
      'For anyone following the market: people who browse, save what they like and want to know the moment an auction moves or closes.',
    adds: ['Saved lists', 'Email outbid and closing alerts', 'The full sold-results archive', 'Condition-report requests'],
  },
  {
    slug: 'patron',
    name: 'Patron',
    terms: 'Vetted; terms on application',
    pricing: 'On application',
    whoItSuits:
      'For active buyers who bid regularly and want to see new consignments early, with checks completed before the moment matters.',
    adds: [
      'Early previews of new consignments',
      'Pre-approved bidding limits, after checks',
      'Direct callbacks from a specialist',
      'Priority arrangement of viewings',
    ],
  },
  {
    slug: 'private',
    name: 'Private',
    terms: 'By application',
    pricing: 'On application',
    whoItSuits:
      'For collectors and families who prefer one desk to handle everything, including what never reaches a public listing.',
    adds: [
      'A dedicated Private Office desk',
      'Off-market sourcing: "Request a lot"',
      'Private-treaty negotiation on passed lots',
      'Introductions to vetted partners',
    ],
  },
];

/** Every perk a tier holds: its own plus those of the tiers before it. */
export function membershipBenefits(name: MembershipTierName): string[] {
  const position = MEMBERSHIP_TIER_NAMES.indexOf(name);
  if (position < 0) return [];
  return MEMBERSHIP_TIERS.slice(0, position + 1).flatMap((tier) => tier.adds);
}

export function getMembershipTier(slugOrName: string): MembershipTier | undefined {
  const key = slugOrName.trim().toLowerCase();
  return MEMBERSHIP_TIERS.find((tier) => tier.slug === key || tier.name.toLowerCase() === key);
}

export interface MembershipComparisonRow {
  feature: string;
  /** Whether each tier, in MEMBERSHIP_TIER_NAMES order, includes the feature. */
  included: Record<MembershipTierName, boolean>;
}

/** The comparison table rows, built from the tiers so the table and the cards never disagree. */
export const MEMBERSHIP_COMPARISON: readonly MembershipComparisonRow[] = MEMBERSHIP_TIERS.flatMap((tier, position) =>
  tier.adds.map((feature) => ({
    feature,
    included: {
      Collector: position <= 0,
      Patron: position <= 1,
      Private: position <= 2,
    },
  })),
);

export interface MembershipFaq {
  question: string;
  answer: string;
}

export const MEMBERSHIP_FAQ: readonly MembershipFaq[] = [
  {
    question: 'Can I join today?',
    answer:
      'Not yet. Membership is a demonstration of how the desk plans to work and is not yet available. Register your interest with the form on this page and a specialist will write to you when it opens.',
  },
  {
    question: 'What does membership cost?',
    answer:
      'Collector is complimentary on registration. Patron and Private terms are given on application and would be set out in a written membership agreement before anything is agreed. No fees are taken before launch, and nothing can be paid through this page.',
  },
  {
    question: 'Do I need a membership to buy or bid?',
    answer:
      'No. Listings are open to everyone, and auctions are open to verified buyers, as they are today. Membership adds services around buying; it does not decide who may buy.',
  },
  {
    question: 'What does "Request a lot" mean?',
    answer:
      'You describe what you are looking for and the Private Office searches for it discreetly, including among owners who have not listed publicly. Sellers see the brief, not your name, until you choose to be introduced.',
  },
  {
    question: 'What is a private-treaty negotiation on a passed lot?',
    answer:
      'When an auction lot closes without reaching its reserve, the desk can, with the seller\'s agreement, negotiate a private sale with you after the auction has ended.',
  },
  {
    question: 'What checks come with Patron and Private?',
    answer:
      'Before bidding limits are agreed or off-market introductions are made, a specialist explains which checks apply and why. Nothing is agreed until you have seen them.',
  },
  {
    question: 'How are my details used?',
    answer:
      'Only to answer your request, as set out in our Privacy Notice. We never sell them.',
  },
];

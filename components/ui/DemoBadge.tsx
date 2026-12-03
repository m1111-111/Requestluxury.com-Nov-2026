/**
 * DemoBadge: the "Demonstration Listing" pill that every sample listing, venue, experience
 * and membership tier must show (docs/REDESIGN_DEC2026_SPEC.md section 1). The wording is
 * fixed on purpose; there is no prop to change it. Server-component friendly.
 *
 * Props
 *   tone?      'light' | 'night' | 'on-image'
 *              'light' (default) follows the page theme: burgundy on white by day and glow on
 *              night-raised inside a night wrapper. 'night' forces the dark colours anywhere.
 *              'on-image' is a solid white pill for placing over a photograph.
 *   className? string (for position, e.g. "absolute start-3 top-3")
 */
export const DEMO_LABEL = 'Demonstration Listing';

const TONES = {
  light: 'border-burgundy bg-surface text-burgundy',
  night: 'border-burgundy-glow bg-night-raised text-pearl',
  // Fixed burgundy: over a photograph the pill is white in both themes.
  'on-image': 'border-white bg-white text-[#7a1230]',
} as const;

export function DemoBadge({ tone = 'light', className = '' }: { tone?: keyof typeof TONES; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 border px-2.5 py-1 text-[10px] font-semibold uppercase leading-none tracking-[0.16em] whitespace-nowrap rtl:tracking-normal ${TONES[tone]} ${className}`.trim()}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 ${tone === 'night' ? 'bg-burgundy-glow' : tone === 'on-image' ? 'bg-[#7a1230]' : 'bg-burgundy'}`} />
      {DEMO_LABEL}
    </span>
  );
}

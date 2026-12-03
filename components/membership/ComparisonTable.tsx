import { Check } from 'lucide-react';
import { MEMBERSHIP_COMPARISON, MEMBERSHIP_TIER_NAMES, MEMBERSHIP_TIERS } from '@/lib/membership';

/**
 * ComparisonTable: an accessible comparison of the membership tiers. A real <table> with a
 * caption, column headers (scope="col") and row headers (scope="row"); each cell says "Included"
 * or "Not included" to screen readers, not only with an icon. Scrolls sideways on narrow screens
 * inside a focusable region. Server component.
 */
export function ComparisonTable({ captionId = 'membership-comparison' }: { captionId?: string }) {
  return (
    <div role="region" aria-labelledby={captionId} tabIndex={0} className="overflow-x-auto border-t border-ink focus-visible:outline-2 focus-visible:outline-burgundy">
      <table className="table-rl min-w-[40rem]">
        <caption id={captionId} className="sr-only">
          Membership tiers compared: what each tier includes. All tiers are a demonstration and not yet available.
        </caption>
        <thead>
          <tr>
            <th scope="col" className="w-[40%]">
              Service
            </th>
            {MEMBERSHIP_TIER_NAMES.map((name) => (
              <th key={name} scope="col" className="text-center">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className="!whitespace-normal !text-[13px] !font-normal !normal-case !tracking-normal text-ink">
              Terms
            </th>
            {MEMBERSHIP_TIERS.map((tier) => (
              <td key={tier.slug} className="text-center font-serif text-lg text-ink">
                {tier.pricing}
              </td>
            ))}
          </tr>
          {MEMBERSHIP_COMPARISON.map((row) => (
            <tr key={row.feature}>
              <th scope="row" className="!whitespace-normal !text-[13px] !font-normal !normal-case !tracking-normal text-ink">
                {row.feature}
              </th>
              {MEMBERSHIP_TIER_NAMES.map((name) => (
                <td key={name} className="text-center">
                  {row.included[name] ? (
                    <>
                      <Check aria-hidden="true" className="mx-auto h-4 w-4 text-burgundy" strokeWidth={1.75} />
                      <span className="sr-only">Included</span>
                    </>
                  ) : (
                    <>
                      <span aria-hidden="true" className="text-slate">
                        –
                      </span>
                      <span className="sr-only">Not included</span>
                    </>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

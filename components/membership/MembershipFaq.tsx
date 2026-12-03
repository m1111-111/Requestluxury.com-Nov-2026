import { Plus } from 'lucide-react';
import type { MembershipFaq as Faq } from '@/lib/membership';

/**
 * MembershipFaq: questions and answers as native <details>/<summary> (keyboard and screen-reader
 * friendly without script). Hairlines between items, no boxes. Server component.
 */
export function MembershipFaq({ items }: { items: readonly Faq[] }) {
  return (
    <div className="border-t border-line">
      {items.map((item) => (
        <details key={item.question} className="group border-b border-line">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-6 text-start font-serif text-xl leading-snug text-ink transition-colors hover:text-burgundy md:text-2xl [&::-webkit-details-marker]:hidden">
            {item.question}
            <Plus aria-hidden="true" className="h-5 w-5 shrink-0 text-burgundy transition-transform duration-300 group-open:rotate-45" strokeWidth={1.5} />
          </summary>
          <p className="max-w-3xl pb-7 text-[15px] leading-relaxed text-slate">{item.answer}</p>
        </details>
      ))}
    </div>
  );
}

# RequestLuxury redesign, December 2026: build specification

> **AMENDMENT, 3 Dec 2026 at 01:50 (it overrides anything below and anything in your stage prompt).**
> Read `docs/REDESIGN_DEC2026_GEMINI.md` and follow its "Accepted" section. In short:
> - Body font: **Jost**, not Plus Jakarta Sans. Prices, bids and countdowns use tabular figures.
> - No grey section bands: white with hairlines.
> - Home page:
>   - **six** core category tiles, not 12;
>   - **no awards strip**, only a small "How we rate" link under Dining;
>   - Membership is a single line inside the Private Office panel, not its own block.
>   - Follow the 7-section order in that file.
> - Membership tiers are **Collector, Patron and Private**, not Access, Signature and Private.
> - Experiences categories: Driving, Flying, On the Water, Wellbeing Retreats, Food & Wine, Adventure, Culture & Private Access, Occasions & Gifts.
> - Detail-page notice: "Demonstration Listing: illustrative only and not offered for sale."
> - Experiences and stays state that RequestLuxury acts only as an introducer.

Branch: `redesign-dec-2026`, from `phase1-safety-money`. Not for launch. It is a demonstration that Mario can show friends on a vercel.app link.
Demo database: Supabase project `requestluxury-demo-dec-2026` (ref `xynbkfxnsitarsweyhzr`, London). It holds Phase 1 `schema.sql` and `seed.sql` only; there is no real customer data. `.env.local` points at it. NEVER print, log, commit or copy the values in `.env.local`.

## 0. Mario's request (3 Dec 2026), the source of truth
Mario's words, condensed. His full note is in `Gemini advice inbox/Mario's RequestLuxury Thoughts on 3rd December 2026.md`.
1. The site must not look AI-made:
   - remove every beige background;
   - remove the numbered headings ("01, 02, 03").
2. Style: like https://www.lvmh.com/en/our-maisons/watches-jewelry/bulgari, but with more functionality and offerings (services and sales) like https://www.jamesedition.com/.
3. Colour: royal burgundy on a white background.
4. Contact form: inspired by the homepage contact form on https://www.netjets.com/en-gb/private-jet-access.
5. Membership: ideas from https://www.netjets.com/en-gb/private-jet-programmes.
6. Experiences: offer everything https://www.virginexperiencedays.co.uk/ offers, through partnership agreements.
7. Samples: two sample pages per category, each marked "Demonstration Listing".
8. Hosting: everything stays on vercel.app and Supabase.
9. Ideas from his Gemini chat:
   - WhatsApp/SMS outbid alerts;
   - a sold-results archive with permanent URLs;
   - absentee / maximum-bid logic;
   - a specialist "Request Condition Report" workflow;
   - dark mode for the watch and jewellery categories.

## 1. Hard rules (any breach is a defect)
- **No beige anywhere.** Remove `#faf9f6`, `#f3f0e8`, `#e8e4da`, cream, ivory, sand, alabaster, parchment and any warm off-white. Backgrounds are pure white `#FFFFFF`, or a cool grey `#F5F5F7` for alternate sections.
- **No numbered headings or step numbers** used as decoration ("01", "02", "Step 1"). Use one small italic serif label per section at most, like LVMH's "Identity". Do not put a label on every block.
- **Inspiration only.** Never copy LVMH, Bulgari, JamesEdition, NetJets or Virgin:
  - no names, logos or wording;
  - no layouts close enough to pass as theirs;
  - no "Share", "Card", "Owner" or "NetJets"-style product names;
  - no Michelin stars, rosettes or "Keys".
- **No invented facts.** No fake statistics ("780,000 listings", "1,400 flights a day"), awards, press quotes, reviews, addresses, phone numbers, staff names or founding dates.
- **Demonstration content is always labelled.** Every sample listing, venue, experience and membership tier carries a visible "Demonstration Listing" label: on cards, and as a notice on detail pages.
  - Database listings already flagged `is_showcase` must now say "Demonstration Listing" wherever the UI said "Showcase".
  - Demonstration pages are `noindex`.
- **Images.**
  - Use only Unsplash (free licence), hotlinked from `images.unsplash.com`, as the seed does.
  - Download and look at every new image before you use it. It must show what the page says.
  - No visible brand logos, badges or trade marks (car badges, watch dials with brand names, airline liveries, hotel signage).
  - No identifiable person as the main subject.
  - Record every new image in `docs/DEMO_IMAGES.md`: Unsplash page URL, `photo-…` id, what it shows, and where it is used.
- **No new payments.**
  - Stays, dining, experiences and membership are enquiry only. Partner checkout links are placeholders that say "Partner booking opens at launch". No money is taken.
  - One subject per enquiry, and no basket combining travel services: from 6 April 2027, two travel services chosen in one visit can form a package.
- **Awards are never sold.** On demonstration venues, a badge appears only with the words "Sample award, shown for demonstration".
  - The award legend wording is fixed. Copy it exactly, capitals included:
    - Emerald ★: Understated, Authentic, A Verified Hidden Gem. Places Rich In Soul and Local Character.
    - Sapphire ★★: Warm, Refined, Genuinely Distinctive.
    - Silver ★★★: Polished, Spirited, Consistently Impressive with Assured Service.
    - Gold ★★★★: Rare, Deeply Memorable, Among The Very Best In Its Class, Generous Hospitality.
    - Platinum ★★★★★: The Undisputed Pinnacle, Faultless, Once-in-a-Lifetime. Mastery, Honour and Defending The Highest Standard.
  - The stars show the order of the five distinctions. They are not hotel star ratings: say so on the page.
- **Privacy.** No personal names of Mario, his family or his friends anywhere. No photos of real private homes that could be identified.
- **Security stays as Phase 1 left it.**
  - Row Level Security stays on, and so do the rate limits, honeypots, CSP and admin MFA.
  - No new service-role use in public routes beyond what `docs/PHASE1_SPEC.md` section 0 rule 6 allows.
  - Never weaken a test to make it pass.
- **British English** in new copy (Jewellery, colour, organise), short plain sentences, calm luxury tone, no hype words ("unparalleled", "elevate", "curated experiences").

## 2. Visual system (LVMH-Bulgari structure, our own identity)
Reference observed on 3 Dec 2026:
- Bulgari maison page:
  - full-bleed hero image or video with a centred wordmark in thin, widely spaced capitals, and a small "Visit the website ↗" link;
  - a white "fact card" overlapping the bottom of the hero, with three columns (small italic serif label above a plain value);
  - white panels with an image on the left and text on the right;
  - a centred quotation block;
  - square corners, hairline borders, almost no shadow;
  - navy-black text, generous white space, and a slim bottom bar with an outlined button.
- JamesEdition: dark top band with logo and a category row (Real Estate, Cars, Watches…), a large hero with a serif headline and a small caps caption, then "Featured Categories" image tiles.
- NetJets "Request Information" form:
  - fields: First Name, Last Name, Country, City, Phone, Email, Your Query (optional), and "How did you hear about us?";
  - a consent line under Submit;
  - a "Call Us" alternative beside the form.

Tokens (replace the old ones in `app/globals.css` `@theme`, then sweep every usage):
| Token | Value | Use |
|---|---|---|
| `white` | #FFFFFF | page background |
| `mist` | #F5F5F7 | alternate sections, input fills (cool grey, not beige) |
| `line` | #E3E3E8 | hairlines, borders |
| `ink` | #0E1220 | headings and body text (navy-black) |
| `slate` | #5A6072 | secondary text |
| `burgundy` | #7A1230 | royal burgundy: primary buttons, links, active nav, focus ring, selection |
| `burgundy-deep` | #5A0C23 | hover/pressed |
| `burgundy-tint` | #F7ECEF | rare highlight (selected chip); never a section background |
| `night` | #0B0B0E | dark mode background (watches, jewellery) and footer |
| `night-raised` | #16161B | dark cards |
| `night-line` | #2A2A31 | dark hairlines |
| `pearl` | #EDEDF0 | text on dark |
| `burgundy-glow` | #C9506F | burgundy accent on dark backgrounds (must pass AA on `night`) |

- Remove the gold UI accent. Gold appears only inside the award medallion images.
- Shapes: square corners (`rounded-none`), 1px hairlines, no drop shadows except a very soft one on overlapping fact cards.
- Typography:
  - display headings: Cormorant Garamond, weight 300-400, sentence case, large;
  - section titles and card titles: Plus Jakarta Sans, weight 300, uppercase, letter-spacing 0.18em (the LVMH title style);
  - small labels: Cormorant italic;
  - body: Plus Jakarta Sans 300/400, 15-17px, line-height 1.6.
- Buttons, all 48px high:
  - primary: burgundy fill, white uppercase text, tracking 0.16em;
  - secondary: white with an ink 1px border;
  - text link: burgundy with a → or ↗ arrow.
- Motion: subtle fade-up only. Respect `prefers-reduced-motion`.
- Accessibility: WCAG 2.2 AA contrast; visible focus ring; 44px touch targets; keyboard-operable menus; a label on every form field.
- Dark mode for `/horology` and `/jewelry`, and for listing pages in those verticals:
  - `night` background, `pearl` text, `burgundy-glow` accents;
  - the header switches to dark on those pages;
  - forms stay legible.

## 3. Information architecture
Header (white, sticky, hairline bottom border):
- Utility row:
  - left: Private Office, Membership, Sell With Us;
  - right: currency and language switchers, Saved, Sign In.
- Centred wordmark `REQUESTLUXURY` in thin, widely spaced capitals (Logo component).
- Category row: Residences · Motor Cars · Yachts · Aviation · Watches · Jewellery · Stays · Dining · Experiences · Auctions · Journal.
  - Keep the existing routes (`/residences`, `/supercars`, `/yachts`, `/aviation`, `/horology`, `/jewelry`); only the labels change.
  - The mobile menu is a full-screen drawer.

Footer: `night` background with columns:
- Marketplace;
- Stays & Experiences;
- Private Office;
- Company & Legal;
- a newsletter line only if a working route exists; otherwise leave it out.

New and restyled pages:
| Route | What | Owner |
|---|---|---|
| `/` | Home: hero, fact card, featured categories, closing-soon auctions, featured listings, Stays/Dining/Experiences, Membership teaser, Awards strip, Journal, Request Information form | Home |
| `/[vertical]`, `/search`, `/auctions`, `/saved`, `/listing/[slug]`, `/dealer`, `/sponsor/[slug]` | JamesEdition-style marketplace: filters, sort, cards, gallery, specialist CTAs, dark mode for watches/jewellery | Marketplace |
| `/results`, `/results/[slug]` (or the listing page in sold state) | Sold-results archive with permanent URLs | Auctions |
| `/stays`, `/stays/[slug]` | Hotels, Villas, Chalets, Cottages: 2 demonstration listings each | Stays & Dining |
| `/dining`, `/dining/[slug]` | Restaurants and Bars (signature dishes and cocktails): 2 each | Stays & Dining |
| `/awards` | How We Rate: medallions from `public/awards/`, legend, notes | Stays & Dining |
| `/experiences`, `/experiences/[slug]` | Virgin-style breadth through partners: Driving, Flying, On the Water, Spa & Wellbeing, Food & Drink, Adventure, Days Out & Culture, Gifts & Occasions: 2 each | Experiences |
| `/membership` | NetJets-programme-inspired membership: three tiers, comparison, FAQ, Request Information | Membership & Private Office |
| `/concierge`, `/concierge/[service]` | Restyled; shown in navigation as "Private Office" | Membership & Private Office |
| `/sell-with-us`, `/contact`, `/journal`, `/journal/[slug]`, legal pages | Restyled to the new system | Membership & Private Office |

### Enquiries (no new lead types unless the database refuses)
Reuse the existing lead types with metadata:
| Enquiry | Lead type | Metadata |
|---|---|---|
| Home "Request Information" | `concierge_service` | `{ service: 'private_office', source: 'home', interest, country, city, heard_about }` |
| Membership | `concierge_service` | `{ service: 'membership', tier }` |
| Experiences | `concierge_service` | `{ service: 'experiences', experience: slug }` |
| Dining | `concierge_service` | `{ service: 'dining', venue: slug }` |
| Hotels | `concierge_service` | `{ service: 'hotels', hotel: slug }` |
| Villas, chalets, cottages | `stay_enquiry` | through the existing `/api/stays/enquiry` route |
| Condition report | `asset_inquiry` | `{ request: 'condition_report' }`, with the listing id |
| Private viewing | `asset_inquiry` | `{ request: 'private_viewing' }` |

Check `leads_before_insert` and `lib/leads.ts` for metadata whitelists before you rely on a key. If a key is refused, the Foundation stage adds it, with a migration and a test.

## 4. Demonstration content
- Each category gets at least 2 demonstration detail pages. The marketplace verticals already have 3 seeded each: keep them, but relabel them.
- Static content for stays, dining, experiences and membership lives in typed TypeScript modules in `lib/` (no new tables).
- Names are fictional and must not belong to a real business. Check a name with a quick web search before using it.
- Places may be real cities or regions.
- Each detail page needs:
  - a hero image and a 3-5 image gallery;
  - a short description (80-150 words);
  - the key facts (location, type, capacity or duration, "From £… on application" or "Price on request");
  - what is included;
  - partner note: "Delivered by an independent partner. Booked and paid with the partner directly." (on experiences);
  - the enquiry form;
  - "Demonstration Listing".

## 5. Engineering rules
- Next.js 15 App Router, React 19, Tailwind v4: global rules go in `@layer base` or `@layer components`.
- Client components must not import server-only modules.
- Route files export only HTTP methods and config.
- Must pass: `npm run lint`, `npx tsc --noEmit`, `npx vitest run`, `npm run build`, and the R740 SQL suites (`bash /c/Users/mario/tools/rl-phase1-dbtest.sh fresh tests/sql/*.sql` and `upgrade`).
- Every new route has a test where logic exists: validation, data lookups, 404 for unknown slugs.
- Parallel stages: change only the files your stage owns. If you need a shared file changed, write the change into your final report under "Requests for integration" instead.
- Do not run `next build`, `next dev` or `next start` in parallel stages; Integration does that.
- Commit at the end of your stage with a clear message on branch `redesign-dec-2026` (stage only your own files). Never push, never deploy, never touch any other Supabase project.

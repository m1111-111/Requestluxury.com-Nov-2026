# Gemini's critique of the redesign plan (3 Dec 2026), and what we accept

Asked in Mario's Gemini chat ("Luxury Online Auction Strategy", model Neon) at about 01:45 UK. Gemini's answer is testimony. Claude decided what to accept against Mario's own request, which wins wherever the two conflict. Every stage that starts after this file exists must follow the "Accepted" items. They override the spec where they differ.

## Accepted (do these)

### 1. Typography
- **Body/UI font:** change from Plus Jakarta Sans to **Jost** (next/font/google; weights 300, 400 and 500). Gemini says Plus Jakarta is overused in AI-generated landing pages. Jost's Futura-like thin capitals suit the LVMH title style.
  - The Integration stage makes this change in `app/layout.tsx` and the `--font-sans` token, if Foundation has not already done so.
  - Cormorant Garamond stays for display headings.
- **Numbers:** every price, bid, estimate, count and countdown uses `font-variant-numeric: tabular-nums`, so the figures never jitter.

### 2. No grey bands
- Do not alternate grey section backgrounds. Use pure white throughout, with 1px hairline rules (the `line` token) between sections, as a printed catalogue does.
- `mist` (#F5F5F7) is only for input fills and small UI surfaces, never for full-width section bands.
- Dark `night` sections are fine only for the footer and the watch and jewellery night theme.

### 3. Asymmetric editorial framing
- Full-bleed 3:2 photography with small, understated metadata (location, estimate) beside or under it.
- No drop shadows and no rounded corners. The only shadow allowed is a very soft one on the fact card that overlaps the hero.

### 4. Home page: shorter and in this order (Home stage)
1. Hero with search and the overlapping fact card.
2. **Six** core categories only: Residences, Motor Cars, Yachts, Aviation, Watches, Jewellery. Use an editorial 3x2 grid, not 12 tiles.
3. Closing-soon auctions.
4. Featured marketplace listings.
5. Private Office panel (image left, text right). It also carries one line about Membership with a link: Membership moves to the main navigation and the footer, with no big home block.
6. The Stays / Dining / Experiences triptych, plus two Journal stories. A small text link "How we rate: the RequestLuxury Awards →" sits under the Dining card.
   - Gemini advised removing the awards strip from home: pre-launch awards can look invented to a new visitor.
   - The awards stay on `/awards`, `/dining` and `/stays`.
7. The "Request Information" form.

### 5. Membership tiers (Membership and Home stages)
The names are **Collector, Patron and Private**, replacing Access, Signature and Private. Perks are honest, based on how we work, with no partner perks we do not hold:

| Tier | Who / terms | What it includes |
|---|---|---|
| **Collector** | Complimentary, registered | Saved lists, email outbid and closing alerts, the full sold-results archive, condition-report requests |
| **Patron** | Vetted; terms on application | Early previews of new consignments, pre-approved bidding limits after checks, direct specialist callbacks, priority arrangement of viewings |
| **Private** | By application | A dedicated Private Office desk, off-market sourcing ("Request a lot"), private-treaty negotiation on passed lots, vetted partner introductions |

- No fees are taken before launch.
- The page says plainly that membership is a demonstration and is not yet available.

### 6. Experiences (Experiences stage)
Mario asked for everything Virgin Experience Days offers, through partners, so we keep the breadth. We raise the level as Gemini advised:
- Lead each category with luxury flagships close to our assets, for example:
  - a private circuit day with a professional driver;
  - a factory or atelier visit described generically, with no brand names;
  - a superyacht sea trial or a "charter before you buy";
  - a private aviation itinerary;
  - a private vault viewing of watches;
  - a watchmaker's bench visit;
  - a closed-door cellar tasting.
- Category labels:
  - Driving;
  - Flying;
  - On the Water;
  - Wellbeing Retreats (not "Spa");
  - Food & Wine;
  - Adventure;
  - Culture & Private Access (not "Days Out");
  - Occasions & Gifts (not "Gifts").

### 7. Trust and legal wording
- **Demonstration notice on detail pages:** "Demonstration Listing: illustrative only and not offered for sale." Cards keep the short "Demonstration Listing" label.
- **Experiences and stays:** state that RequestLuxury acts only as an introducer, and that the experience or stay is supplied by the independent partner, who is responsible for it. This stays enquiry only, with no basket.
- **Request Information form consent line:**
  - It says we use the details only to answer the enquiry, and links to /privacy.
  - Any marketing opt-in is a separate, unticked checkbox (PECR).
- **Awards:** `/awards` is the published method. Badges appear on fictional demonstration venues only, with "Sample award, shown for demonstration". No real venue is rated.

## Not accepted, or deferred (and why)
- **Dropping Gifts, Days Out and Spa altogether:** not accepted, because Mario explicitly wants Virgin-level breadth. We renamed the categories and raised their level instead.
- **Holding the awards entirely until launch:** not accepted. Mario wants them. They are kept honest with the sample label and the published method.
- **The CMA drip-pricing check on buyer's premium display, and the cooling-off rules for membership fees:** deferred to a solicitor review before launch. No fees are taken in the demo.

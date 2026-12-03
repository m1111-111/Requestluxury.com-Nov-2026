# Demonstration images

Every image added in the December 2026 redesign is listed here (docs/REDESIGN_DEC2026_SPEC.md section 1).
Only Unsplash photographs, hotlinked from `images.unsplash.com`. Each one was downloaded and looked at
before use, and returned HTTP 200.

Columns: Unsplash page URL · `photo-…` id · what it shows · where it is used.

## Foundation

No new images were added in this stage.

Found while reviewing the new components (existing images, not added here; for the stage that owns
these pages to replace):

| Unsplash id | Where it is used | Problem |
|---|---|---|
| `photo-1662384197911-e82189f4dc60` | `lib/constants.ts` VERTICALS, horology (Watches tile and `/horology` hero) | The dial shows a watch maker's logo and model name, which section 1 rules out. |
| `photo-1777965758053-d6e0b6fef4ce` | `lib/constants.ts` VERTICALS, supercars (Motor Cars tile and `/supercars` hero) | A model-name decal is readable on the door. |

## Home

New images. Each was downloaded, looked at (and zoomed where text could hide) and returned HTTP 200
with `?auto=format&fit=crop&w=1600&q=80`. All are free-licence Unsplash photographs on `images.unsplash.com`.
Re-checked on 3 Dec 2026 at about 07:15 UK: all eleven home photographs in the two tables below returned HTTP 200
and were looked at again, and each Unsplash page in the first table resolves (through its `/download` redirect)
to the `photo-…` id recorded beside it.

| Unsplash page | Unsplash id | What it shows | Where it is used |
|---|---|---|---|
| https://unsplash.com/photos/infinity-pool-overlooking-turquoise-sea-KlDS3A6-Lyo | `photo-1790276319705-915c2b5585c9` | Infinity pool and glass balustrade on a villa terrace above a turquoise sea, a low island on the horizon. No people, no text. | Home hero (`components/home/home-content.ts` HERO_IMAGE), captioned as a Demonstration Listing |
| https://unsplash.com/photos/a-close-up-of-the-hood-of-a-red-car-2DBvG8EEXQY | `photo-1732840124994-5039972a9a8d` | Close-up of the red rear wing and engine cover of a sports car. No badge, decal or text. | Home "Motor Cars" category tile |
| https://unsplash.com/photos/a-close-up-of-a-watch-face-with-the-gears-missing-3dyDozzCORw | `photo-1633451238042-85d93d267866` | Macro of a mechanical watch movement: balance wheel, gold gear train, jewels. No maker's name or logo. | Home "Watches" category tile |
| https://unsplash.com/photos/white-and-brown-wooden-house-near-swimming-pool-during-daytime-jetnF4Xv4h8 | `photo-1596178067639-5c6e68aea6dc` | Private plunge pool, loungers and parasol beside a villa among palm trees, sea in the distance. No people, no signage (towels plain striped). | Home triptych, "Stays" tile |
| https://unsplash.com/photos/dining-table-set-with-candles-0hAdietsUrE | `photo-1562050344-f7ad946cee35` | Long candlelit dining table with white plates, napkins and glass bottles. No people; the menu cards are not legible. | Home triptych, "Dining" tile |
| https://unsplash.com/photos/a-long-arched-wine-cellar-with-rows-of-wooden-barrels-G6sTKvK2pPQ | `photo-1783443799512-c9aeb557496f` | Vaulted brick wine cellar with rows of large oak casks with red rims. No people. Small cooper's plates on the cask heads and a notice on the far wall are not legible at display size. | Home triptych, "Experiences" tile |
| https://unsplash.com/photos/a-room-filled-with-lots-of-books-and-a-desk--9-Mx6Gv89M | `photo-1687676627046-094d418e29c3` | A quiet study: writing desk, globe, lamp, library ladder and full bookshelves. No people, no legible text. | Home Private Office panel |

Existing images reused on the home page (already in `lib/constants.ts` VERTICALS; looked at again for this stage):

| Unsplash page | Unsplash id | What it shows | Where it is used |
|---|---|---|---|
| Not recorded (existing seed image) | `photo-1781795414968-8ece31826420` | Modern villa with a pool and palm trees (it appears to be an architectural rendering). No people, no text. | Home "Residences" category tile |
| Not recorded (existing seed image) | `photo-1569263979104-865ab7cd8d13` | Superyacht at anchor, dark hull. No legible name. | Home "Yachts" category tile |
| Not recorded (existing seed image) | `photo-1684838200815-36eef38f353c` | Business jet on an apron at dusk. No logo or livery; part of a registration mark shows on the tail when zoomed, not legible at tile size. | Home "Aviation" category tile |
| Not recorded (existing seed image) | `photo-1770722272510-ef28c6f57541` | Sapphire and diamond necklace and earrings on dark blue velvet. No people, no text. | Home "Jewellery" category tile |

Found while choosing images (not used on the home page; for the stages that own them):

| Unsplash id | Where it is used | Problem |
|---|---|---|
| `photo-1757356657991-c3fd6e2e812e` | Was the home hero poster (removed by this stage) | A photograph of a real private house at dusk with a lit sign in a window; replaced to avoid an identifiable home. |
| `photo-1757862351841-c6f7ac0b0201` | `lib/journal.ts`, "How a registered introduction protects you" | Two magazines with a readable trade mark lie on the shelf. The home page shows Journal stories as text only for this reason. |

## Membership, Private Office and content pages

New images. Each was downloaded and looked at (zoomed, through `images.unsplash.com` crops, where a
sign or plate could hide text), returned HTTP 200 with `?auto=format&fit=crop&w=1600&q=80`, and was
matched to its Unsplash page through the page's own `og:image` (every page is marked "Free Photo",
not Unsplash+). All are free-licence Unsplash photographs on `images.unsplash.com`.

| Unsplash page | Unsplash id | What it shows | Where it is used |
|---|---|---|---|
| https://unsplash.com/photos/a-grand-library-with-red-leather-sofas-and-extensive-bookshelves-KVd0EqJ91u4 | `photo-1777714294844-54a1416d70fa` | Stone-walled library with rows of burgundy leather chesterfield armchairs, timber ceiling, chandelier and bookcases. No people; book spines not legible. | `/membership` hero (`lib/membership.ts` MEMBERSHIP_HERO_IMAGE) |
| https://unsplash.com/photos/wooden-desk-in-library-with-bookshelves-U2gFC7OgHjQ | `photo-1793537661218-a00279be60da` | Panelled library reading room: oak table, chairs, leaded windows, pendant lamp. No people, no legible text. | `/concierge` (Private Office) hero (`lib/concierge.ts` PRIVATE_OFFICE_HERO) |
| https://unsplash.com/photos/small-jet-airplane-on-tarmac-at-sunset-mCubf8M3rms | `photo-1778107295992-345ca9e7eb3d` | Business jet on an apron at sunset, seen from behind (portrait frame; the jet sits at mid-height, so centre crops keep it). A plain cheatline only: no livery, logo or legible registration, checked on a full-resolution crop. | Private Jet Charter service (`lib/concierge.ts`): card and `/concierge/private-jet-charter` hero |
| https://unsplash.com/photos/a-scenic-view-of-a-lake-and-mountains-HX28MXjnPqc | `photo-1733950489653-17fbc292d34c` | Terraced vineyards and a railway above a large lake with mountains beyond (it appears to be Lake Geneva from the Lavaux side; inferred from the scenery, not stated by the photographer). Distant village houses only, no people, no text. | Swiss Finishing Schools service (`lib/concierge.ts`) |
| https://unsplash.com/photos/three-different-colored-diamonds-on-a-black-background-WR98S28oRLM | `photo-1653405507161-da7d205d86f4` | Three cut gemstones (blue, green, yellow-green) on black; a rendering. No text. | Asset Sourcing service (`lib/concierge.ts`) |
| https://unsplash.com/photos/gray-vault-1AucbckEJWk | `photo-1566254488277-aebfe9ebb6a8` | Round steel vault door in a museum-like hall. The small brass plate on it is not legible even at full resolution. Through the glass on the far left there is a dark, unidentifiable figure seen from behind and a green exit sign; neither is a subject or a trade mark. | Asset Insurance service (`lib/concierge.ts`) |
| https://unsplash.com/photos/empty-lecture-hall-with-wooden-paneling-maumJjRpAT8 | `photo-1795263215302-2558e9a22e95` | Empty lecture hall: oak panelling, tiered wooden seats, a projection screen, red curtains and pendant lamps. No people; two small period portrait paintings hang on the side walls; the only sign is an exit sign. | Executive MBAs service (`lib/concierge.ts`) |
| https://unsplash.com/photos/close-up-of-a-vintage-globe-showing-europe-aSoo4cSvG4A | `photo-1771797628950-13b9a9589f37` | Close-up of a desk globe over northern Europe in warm light, with its metal meridian ring. Only place names; no maker's name or logo in frame. | International FX Transfers service (`lib/concierge.ts`) |
| https://unsplash.com/photos/wooden-gavel-and-block-on-marble-6sl88x150Xs | `photo-1589391886645-d51941baf7fb` | Wooden gavel and sound block on white marble. No text. | Journal: "Fees, hold deposits and the buyer's premium, explained" (`lib/journal.ts`) |
| https://unsplash.com/photos/a-wax-stamp-on-a-piece-of-paper-KGDVTn9lYDE | `photo-1641477176034-1a3e10c343a8` | Handmade-paper envelope closed with a copper wax seal (a decorative "S" monogram, not a maker's mark) on dark wood. No people. | Journal: "How a registered introduction protects you" (`lib/journal.ts`), the Journal lead story |

Existing images kept in these files (looked at again for this stage):

| Unsplash id | Where it is used | What it shows |
|---|---|---|
| `photo-1779987680720-ca6e1b6fb4b0` | `lib/concierge.ts`, Yacht Charter | A grey motor yacht under way, coast behind. No legible name or builder's mark (the mark near the bow is a window, checked on a full-resolution crop); one crew member on the foredeck is tiny and seen from behind. |
| `photo-1781795414968-8ece31826420` | `lib/concierge.ts`, Golden Visas; `lib/journal.ts`, Trakheesi permits article | Modern villa with a pool (recorded by the Home stage above). |

Images replaced by this stage (no longer used in these files):

| Unsplash id | Was used in | Why it was replaced |
|---|---|---|
| `photo-1792500285805-8b9b8a9f00e0` | `lib/concierge.ts`, Private Jet Charter | An airline-style livery logo on the tail and winglet. |
| `photo-1662384197911-e82189f4dc60` | `lib/concierge.ts`, Asset Sourcing; `lib/journal.ts`, fees article | Watch dial with a maker's logo (Foundation flag). Still used by `lib/constants.ts` VERTICALS (not this stage's file). |
| `photo-1637718231776-382e68dc08df` | `lib/concierge.ts`, Asset Insurance | The dial shows a watch maker's name and model. |
| `photo-1697193303690-48521aa1b84d` | `lib/concierge.ts`, Swiss Finishing Schools | An Amalfi coast view (Italy), not Switzerland. |
| `photo-1757862351841-c6f7ac0b0201` | `lib/journal.ts`, registered-introduction article | Two magazines with a readable trade mark on the shelf (flagged by the Home stage; confirmed on a 1600 px view). |
| `photo-1704026437995-a4c44a5ebc1a` | `lib/concierge.ts`, Executive MBAs | Manhattan skyline: a green office tower carries a lit company wordmark (seen on a full-resolution crop). Still used in `supabase/seed.sql` (not this stage's file). |
| `photo-1667035100694-ff123f76f17d` | `lib/concierge.ts`, International FX Transfers | Manhattan skyline at dusk: lit company signs on several tower tops. Still used in `supabase/seed.sql` (not this stage's file). |

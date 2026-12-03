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

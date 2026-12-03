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

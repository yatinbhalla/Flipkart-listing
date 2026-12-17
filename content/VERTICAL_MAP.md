# Which vertical for which product

The verticals each product goes into on Flipkart, Shopsy and Meesho. Look a product up
here before searching the portals.

For a product that is not listed yet:

```
node tools/find-vertical.mjs <words describing it>
```

That searches the full saved catalogues in `content/verticals/` (every vertical on all
three storefronts, with Flipkart's own synonyms). Add the answer to the table below.
To refresh the catalogues, which only needs doing when a portal adds or renames
verticals, run `node tools/dump-verticals.mjs`. It takes about a minute and needs both
browser profiles signed in.

Catalogues saved 2026-10-12: Flipkart 3,954 verticals, Shopsy 1,600, Meesho 3,786.

## Product → vertical

| Product | Flipkart | Shopsy | Meesho |
|---|---|---|---|
| **Baby clothing set** (cap, jacket, bib, pyjamas) | Clothing / Co-ords and Combo Sets / Kids Apparel Combo `#7482` | Shopsy / Combo Sets / Shopsy Kids Apparel Combo `#5638` | Kids & Toys > Kids Clothing > Boys Clothing Sets > Clothing Set `#10284` (yellow, sky blue). Girls Clothing Sets > Clothing Set `#10285` (pink) |
| Baby hooded towel | Baby Care / Bath Care, Diapering & Potty / Bath Towels `#430` | Shopsy / Bathing Accessories / Shopsy Bath Towel | Home & Living > Baby Care > Baby Towels > Baby Towels `#11029` |
| Hand / face towel | Health & Beauty / Bath and Spa / Bath Towels `#407` | Shopsy / Bathing Accessories / Shopsy Bath Towel | Home & Kitchen > Home Furnishings > Bathroom Linen > Hand & Face Towels |
| Bath linen set | Home Furnishing / Bathing Accessories / Bath Linen Set `#448` | Shopsy / Bathing Accessories / Shopsy Bath Linen Set | (not mapped yet) |
| Baby muslin dohar / blanket | Baby Care / Baby Bedding & Gear / Blanket `#256` | Shopsy / Baby Bedding & Gear / Shopsy Blanket `#5380` | Home & Living > Baby Care > Baby Blanket > Baby Blanket `#11025` |
| Baby blanket with cap (plush, corner hood, 29x48 in) | Baby Care / Baby Bedding & Gear / Blanket `#256` (Type: Hooded Baby Blanket) | Shopsy / Baby Bedding & Gear / Shopsy Blanket `#5380` (Type: Hooded Baby Blanket) | Home & Living > Baby Care > Baby Blanket > Baby Blanket `#11025` |
| Table cover (net, PVC) | Home & Kitchen Accessories / Kitchen & Table Linen / Table Cover `#2791` | Shopsy / Baby Bedding & Gear / Shopsy Table Cover `#5409` | Home & Kitchen > Home Furnishings > Kitchen Linens > Table Cloths |
| Wall hanging organizer | Household Care & Supplies / Home Organizers & Storage / Hanging Organizers `#2392` | Shopsy / Home Organizers & Storage / Shopsy Hanging Organizer | Home & Kitchen > Home Decor > Decorative Accessories > Wall Decor & Hangings |
| Aasan / prayer mat | Home Furnishing / Floor Coverings / Mat `#1802` | Shopsy / Baby Bedding & Gear / Shopsy Mat `#5366` | Home & Kitchen > Home Furnishings > Carpets & Rugs > Pooja Mats |
| Kitchen apron (quilted, floral print) | Home & Kitchen Accessories / Kitchen & Table Linen / Apron `#2785` | Shopsy / Kitchen & Table Linen / Shopsy Apron `#5375` | Home & Kitchen > Home Furnishings > Kitchen Linens > Aprons `#13342` |
| Prayer kit | Home Decor / Festival Supplies / Prayer Kit `#1746` | Shopsy / Festival Supplies / Shopsy Prayer Kit | (not mapped yet) |
| Fridge top cover (quilted, with side pockets) | Home & Kitchen Accessories / Appliance Accessories / Appliance Cover `#50` (Type: Refrigerator; variant axis Color only) | Shopsy / Appliance Accessories / Shopsy Appliance Cover `#5387` (variant axis Brand Color only, so variants carry `shopsyAxis`) | Home & Kitchen > Home Furnishings > Appliance Cover > Appliance Cover `#12803` (Type: Fridge Cover). Not Home Decor > Appliance Covers > Fridge Cover `#13586`: its required Set offers only combos |
| Shelf liner / placemat roll (printed PVC, 18 inch x 5 m or 10 m) | Home & Kitchen Accessories / Kitchen & Table Linen / Table Placemat `#2793` (variant axis Color only) | Shopsy / Kitchen & Table Linen / Shopsy Table Placemat `#5566` | Home & Kitchen > Home Furnishings > Kitchen Linens > Place Mats `#13341` |
| Placemat (golden flower shape, PVC, 15 x 15 inch, pack of 1 / 2 / 6) | Home & Kitchen Accessories / Kitchen & Table Linen / Table Placemat `#2793` (variant axis Color only, so packs are separate listings) | Shopsy / Kitchen & Table Linen / Shopsy Table Placemat `#5566` (variant axis Pack of) | Home & Kitchen > Home Furnishings > Kitchen Linens > Place Mats `#13341` (Net Quantity carries the pack) |

`#n` is the portal's own vertical or category id, from the saved catalogues.

## How to read the catalogues

- **Shopsy shows the same vertical under a different branch.** Every Shopsy vertical is
  its Flipkart one with `shopsy_` on the internal name (`kids_apparel_combo` →
  `shopsy_kids_apparel_combo`), but the branch above it is often named differently.
  Flipkart's Kids Apparel Combo sits under *Co-ords and Combo Sets*, while Shopsy's sits
  under *Combo Sets*, separate from Shopsy's own *Co-ords and Combo Sets* branch, which
  holds only Co-ords and Twinning Set. So the obvious branch can miss the right vertical.
  Each entry in `FLIPKART_VERTICALS.json` carries its Shopsy twin in a `shopsy` field,
  and each Shopsy entry carries its Flipkart twin in a `flipkart` field. 1,583 of
  Shopsy's 1,600 verticals have a twin.
- **The portals' typeaheads are not a reliable way to find a vertical.** Flipkart's
  search returns nothing useful for "baby clothing set" or "new born set", and Shopsy's
  returns clotheslines. Only the saved tree and the synonyms in it give the right answer.
- **A Flipkart leaf name can exist in several branches.** Table Cover exists under Baby
  Care, Home Furnishing and Home & Kitchen Accessories, and Blanket and Bath Towels are
  the same. Store the full path in a config (`verticalPath`), not just the leaf.
- **Meesho has no unisex or infant leaf for clothing sets.** It splits kids' clothing by
  Boys/Girls. The only Infants branch (*Kids - Boys Western Wear > Infants*) holds just
  Bodysuit, Onesies & Rompers and Swimwear.

## Baby clothing set: why these verticals

Form schemas, read 2026-10-13:

- `KIDS_APPAREL_COMBO_SCHEMA.json`: Flipkart, 29 mandatory fields.
- `SHOPSY_KIDS_APPAREL_COMBO_SCHEMA.json`: Shopsy, 25 mandatory fields.
- `MEESHO_BOYS_CLOTHING_SET_SCHEMA.json` and `MEESHO_GIRLS_CLOTHING_SET_SCHEMA.json`:
  Meesho, including the per-size fields.

Learned from the live listings of 2026-10-14:

- **Colour variants use the Brand Color axis on both storefronts.** A pink parent with a
  Yellow variant lists cleanly on Flipkart and on Shopsy.
- **The size column is a locked label in the variant matrix, like the axis column.** It is
  Brand Size on Flipkart and Size on Shopsy. It inherits the parent's value and has no
  control, so a `variantColumns` entry for it stalls the run. Leave it out.
- **The two matrices differ in size.** Flipkart's has 34 columns. Shopsy's has 54, because
  the attributes Shopsy moves to Additional Description become per-variant columns there.
- **Flipkart pre-fills Key Features with 5 suggestions of its own.** The stored key
  features then do not fit, and the run reports the overflow rather than failing.

The product is a 5-piece newborn set (`E:\Flipkart\BS_5ST_YL`): cap, front-button
jacket, bib, plain pyjama and footed pyjama, in a yellow sports-ball and tiger print.

- **Flipkart: Kids Apparel Combo.** Its synonyms are "Kids Western Set", "Kids apparel
  combo" and "kids cloth set". Rejected:
  - Twinning Sets: matching outfits for two people.
  - Co-ords: women's western sets.
  - Kids Nightwear: sleepwear.
  - Kids Ethnic Set: kurta-pyjama.
  - Baby Care Combo: care products, not clothes.
  - Bibs and Kids Cap: single items.
- **Shopsy: Shopsy Kids Apparel Combo.** This is the direct twin of the Flipkart
  vertical. It is a better fit than Shopsy Twinning Set, the closest match found before,
  which is for matching sets.
- **Meesho: Boys Clothing Sets > Clothing Set for the yellow set (BS_5ST_YL), with girls'
  keywords in its description. Girls Clothing Sets > Clothing Set for the pink set
  (BS_5ST_PK).** This is the seller's decision of 2026-10-13. On Flipkart and Shopsy both
  colours are listed with Ideal For covering boys and girls. Rejected:
  - Onesies & Rompers and Bodysuit: single garments.
  - Nightsuits and Pyjamas: sleepwear.
  - Active Clothing set: sportswear.

## Baby blanket with cap: why these verticals

Checked 2026-11-22 for the BBC_* products (`E:\Flipkart\BBC_P`, `_SK`, `_BR` and the
pairs): a plush flannel baby blanket, 29 x 48 inch, with one corner sewn into a cap.

- **Flipkart: Baby Care / Baby Bedding & Gear / Blanket**, the same vertical as the
  muslin dohars. Its Type list has an exact value, *Hooded Baby Blanket*. Rejected:
  - Sleeping Bag and Baby Bunting Bag: zipped, enclosed bags, not an open blanket.
  - Home Furnishing / Bed Linen, Blankets & Accessories / Blanket: the adult branch.
- **Shopsy: Shopsy Blanket**, the twin. Also offers *Hooded Baby Blanket*.
- **Meesho: Baby Blanket > Baby Blanket**, as for the dohars, so all baby blankets sit in
  one category. Home Furnishings > Baby & Nursery Bedding > Blankets & Swaddlers also
  exists but was not used.

Both Flipkart and Shopsy schemas were re-read on 2026-11-22. The field sets had not
changed since September, but the old option lists were cut at 60 (no India in Country
Of Origin), and Flipkart's Type list has since gained Flannel Blanket.

## Shelf liner / placemat roll: why these verticals

Checked 2026-12-06 for the SL_* products (`E:\Flipkart\SL`): six printed PVC
designs, each sold as an 18 inch wide roll in 5 m (`SL_5_<code>`) and 10 m
(`SL_<code>`). The seller's own infographics call it "Shelf Cover / Placemat".

- **None of the storefronts has a shelf liner vertical.** Flipkart's catalogue has
  Trunk & Mat Liners (cars, pets) and Baking Mat Liner; Meesho has nothing under
  Racks, Shelves & Drawers that is a liner.
- **Flipkart: Table Placemat under Kitchen & Table Linen**, the branch the table
  covers and aprons already use (the Living Room Furnishing twin `#3200` was not
  used). Its form fits: Shape Rectangular, Material PVC, Pattern, Pack of, and
  Width/Height in cm, which take the roll's 46 cm and 500/1000 cm.
- **Its only variant axis is Color**, read off the live Variant tab with
  `tools/flipkart-variant-axes.mjs`. A 5 m and a 10 m roll of one design are
  therefore not variants of each other on Flipkart.
- **Shopsy: Shopsy Table Placemat**, the twin. Same fields; Items Included is Sales
  Package.
- **Meesho: Kitchen Linens > Place Mats.** Offers GST 18, HSN 392410, PVC and the
  generic name Place Mats. Schemas: `TABLE_PLACEMAT_SCHEMA.json`, its `SHOPSY_`
  twin and `MEESHO_PLACE_MATS_SCHEMA.json`.
- **Design variations do fit Flipkart.** The all-design 10 m and 5 m variations vary
  by Color, one listed colour per design: Dark Blue (circles, the parent), Grey
  (geometric), Blue (daisy), Multicolor (flower check), Orange (fruit print), Pink
  (floral). Shopsy has no Color axis, so those two are Flipkart + Meesho.

## Placemat: why these verticals

Checked 2026-12-08 for the PM_* products (`E:\Flipkart\PM`): one golden, flower-shaped
PVC mat, 15 x 15 inch, sold as `PM_1_GF`, `PM_2_GF` and `PM_6_GF`.

- **This is what the verticals are for**, so it uses the same three as the shelf liner.
  Shape Round (there is no flower or scalloped option), Color Gold, Material PVC,
  Pattern Floral, Diameter 15 inch, HSN 392410, GST 18.
- **A pack variation cannot go on Flipkart.** Table Placemat sits in two branches,
  Kitchen & Table Linen `#2793` and Living Room Furnishing `#3200`. Both were probed
  and both offer Color as the only axis. Pack of is not a column of the variant matrix
  either, so a pack hidden behind a made-up colour would go live as the parent's
  Pack of 1.
- **Shopsy's axis is Pack of**, so the 1 + 2 + 6 variation fits there, and on Meesho,
  where each pack is its own product in one catalogue.

# Meesho listing — behaviour requirements (from Yatin, 2026-09-28)

Entry point: **Catalog Uploads → Add Single Catalog**, then Select Category →
Add Product Details. One seller account only (Yatin's).
Field schemas: `content/MEESHO_*_SCHEMA.json`.

## Scope (changed 2026-10-31)

- **Multi-variant paths list as one Meesho catalog** with every variant as its own
  product — see *Variation catalogs* below. This replaces "first variant only".
- **There are no `_SET` paths any more.** The seller had the suffix dropped on both
  marketplaces: the wall organisers' `WH_P_SET`, `WH_P_SET_1`, `WH_P_SET_4` are now
  `WH_P`, `WH_1P`, `WH_4P` (the single paths' SKUs), and the dohar set's
  `BM_W_BL_TD_SET` … are `BM_W_BL_TD` …. They list on Meesho like any other variation.
- A variation path's `meesho` block holds the catalog's values. Each variant's own
  differences (price, Net Quantity, colour, clothing picks) sit in `variant.meesho`,
  copied from the single path that already lists that product on Meesho. A variant
  whose MRP differs from the parent's must state its own Meesho price; the run
  refuses rather than list a 60x90 at the 40x60's settlement.
- The clothing set's Pink single lists under *Girls Clothing Sets*, Sky and Yellow
  under *Boys*. One catalog has one category, so the variation catalog uses Boys
  ("Kid's Clothing Set") for all three.

## Variation catalogs (read off the live form, 2026-10-31)

The rule above ("first variant only") predates the seller asking for Meesho
variation listings. How Meesho does it, verified on Table Cloths:

- **A Meesho variation is a product inside one catalog.** "Add Product Images" at the
  category step is `#addImages`, a `multiple` file input. Each file becomes one
  product, and the modal says *"You can add minimum 1 and maximum 9 products to
  create a catalog"*. The cap is **9**, not 10.
- **Only front images go in at that step.** The modal says so ("Please add only front
  image of your product… you can add it in next step"). So N variants need N
  different front photos.
- **The form opens with a tab per product** (Product 1, Product 2, …) and a
  `+ Add Product` box beside them. Clicking the words "Add Product" opened no file
  chooser, so the driver should hand over every front at the category step instead.
- **"Add Images" on the right belongs to the selected product.** It is the per-product
  extras (`#addMoreImagesInput`), still capped at four images per product.
- **"Copy input details to all product"** is ticked by default. With it on, filling
  Product 1 carried GST, Product Name, Inventory and the Free Size row to Product 2.
  It did **not** carry Style code, Meesho Price, MRP, Return Discount, row SKU id or
  Color. Values stay put per product when you switch tabs and back. The safe driver
  fills every field on every product explicitly.
- **There is no size axis for most home categories.** Table Cloths, Aprons, Appliance
  Cover and Fridge Cover offer only Free Size. A 40x60 and a 60x90 cover therefore
  become two products in the catalog, each with its own front photo, not two size rows.
  Only the clothing sets have real sizes.
- **"Save and Go Back"** sits beside Submit Catalog, so a catalog can be left as a
  draft. **A filled form that is abandoned now leaves a draft too:** the fill-only
  pilot (submit off) showed up under Drafts with its 3 products. The note further down
  that abandoning leaves nothing is out of date for filled forms.
- **Proven end to end:** the mauve wall organiser went in as one 3-product catalog
  (`WH_P`, `WH_1P`, `WH_4P`), submitted via Update Changes → Proceed, and the
  Single Uploads list showed it at **QC Pass** about three minutes later.
- **Never write "Search keywords" in a description.** Meesho's brand check flags the
  word "keywords", removes it from the text it shows ("Search : kitchen apron…"), and
  then keeps the warning up with nothing highlighted and Update Changes disabled. The
  apron and hooded towel catalogs stalled on it three times before this was found. The
  keyword line is now labelled "Also called:". Other ordinary words it flagged
  (everyday, diamond, current, standard, ensure, cooler, navy) are swapped out up front
  by `scrubFlagged`. "an" is left in, since the modal clears it reliably.
- **Every failed submit leaves a Draft.** The stalled attempts are under Drafts in
  Single Uploads.
- **Verification:** `GET /api/meesho/catalogs` reads the Single Uploads list from the
  live session (`?status=QC Error` narrows it) and saves a screenshot to `data/runs/`.

## Categories

| Vertical | Meesho category |
|---|---|
| Table Cover | Home & Kitchen > Home Furnishings > Kitchen Linens > Table Cloths |
| Blanket | Home & Living > Baby Care > Baby Blanket > Baby Blanket |
| Hanging Organizers | Home & Kitchen > Home Decor > Decorative Accessories > Wall Decor & Hangings |
| Bath Linen Set | Home & Kitchen > Home Furnishings > Bathroom Linen > Hand & Face Towels |
| Apron | Home & Kitchen > Home Furnishings > Kitchen Linens > Aprons (Generic Name "Aprons", Cotton, HSN 630492, GST 5%) |
| Appliance Cover (fridge top) | Home & Kitchen > Home Furnishings > Appliance Cover > Appliance Cover (Generic Name "Appliance Cover", Type "Fridge Cover", Cotton, Checked, HSN 630492, GST 5%). Not Home Decor > Appliance Covers > Fridge Cover: its required `set` offers only combos (Fridge Top+Fridge Mat, Fridge Top+Handle Cover, …) with no single fridge top, read 2026-10-17 |

## Field values

- **SKU** goes in **both** `supplier_product_id` ("Style code/Product ID") and the
  **SKU ID** column of the price row.
- **Shipping packet**: Length 12, Breadth 10, Height 0.5, unit **inch**.
- **Product Name** and **Description** are AI generated; the description carries the
  search keywords inline. Meesho caps the description at 1400 characters.
- **Brand is left untouched.**
- **GST**: 18% for the PVC table covers, 5% for everything else.
- **Wrong / Defective Return Discount: ₹1** on every listing.
- **MRP** is the same as Flipkart. The selling price is NOT — it is set per price
  group by the seller.
- **Importer details are never filled.** Selecting India under Country Of Origin
  disables all three importer fields and fills them with "Not Required" (verified
  live), so Country Of Origin must be set BEFORE importer details are considered —
  and they are never typed into at all.

## Form mechanics that break naive automation

- **Price is gated behind Size.** Nothing priceable exists until a size is chosen.
  Picking Free Size takes the form from 30 fields to 36 and adds the row: Meesho
  Price*, Wrong/Defective Return Discount(₹), MRP*, Inventory*, SKU ID (optional).
- **Size options are DRAWN checkboxes.** There is no `input[type=checkbox]` on the
  page, and clicking the option's text does not tick it — both fail silently and
  Apply then closes having selected nothing. Click the box just left of the label.
- **Every "Select" field is a readonly MUI input.** `fill()` can never work on one;
  it must be clicked open and the option clicked. This applies to GST, HSN Code,
  Colour, Material, Country Of Origin and the rest.
- **Images cap at 4**: the front image chosen at the category step plus three more
  via "Add Images", after which the control disappears. The seller's choice is the
  run's Front View plus saved slots **img2, img3 and img5** — img4 does not fit.
- Abandoning the form leaves **no draft** behind, unlike Flipkart.

## Field mapping

Meesho's vocabulary is not the seller's. Every value below was checked against the
option list read off the live form; a value that is not on the list is rejected
silently, so none of these are guesses. Each in-scope path carries the resolved
values in a `meesho` block in its own config (kept local with the rest of
`data/paths`).

| Meesho field | Table Cloths | Baby Blanket | Wall Decor & Hangings |
|---|---|---|---|
| `generic_name` | Table Cloths | Baby Blanket | Wall Decor & Hangings |
| `supplier_gst_percent` | 18 PVC / 5 net | 5 | 5 |
| `material` | PVC or **Fabric** | — | Fabric |
| `pattern` | Printed / Solid / Checked / Embroidery | — | — |
| `type` | — | Dohar | Scenery |
| `fabric` | — | Cotton | — |
| `ideal_for` | — | Baby | All Purpose |
| `included_components` | — | — | cotton |
| `multipack` | 1 | — | 1 / 2 / 4 (the pack size) |
| `product_unit` / `weight_unit` | Inch / g | — | Inch / g |
| `hsn_code` | 392410 PVC / 630492 net | 611120 | 630492 |
| `color` | as the path already states | White | remapped, see below |

Two vocabulary gaps the seller settled:

- Meesho offers no "Cotton" and no "Net" material for table cloths, so the 14 net
  covers list as **Fabric**. The four PVC covers list as PVC.
- Meesho's pattern list has no "Floral". Printed is the catch-all; TC_BT is Solid,
  TC_NBR is Embroidery, and TC_MWCT_BGCK is Checked after its chequered lace.

Colours needed no work on two categories: every table cover colour (White, Red,
Multicolor, Brown, Beige, Black, Blue) and the blankets' White are already in
Meesho's lists. The organisers are the exception — theirs are descriptive
("Black Panda Print", "Charcoal Grey") and Meesho's palette is plain, so the
seller chose each mapping:

| Path colour | Meesho | | Path colour | Meesho |
|---|---|---|---|---|
| Charcoal Grey | Gray | | Black Panda Print | Gray |
| Royal Blue | Blue | | Black Multicolour Floral | Multicolor |
| Turquoise Blue | Green | | Black Blue Floral | Multicolor |
| Mauve | Pink | | Cream Multicolour Print | Multicolor |
| Pink Furry Check | Multi | | | |

Two consequences worth knowing: Royal Blue and Turquoise Blue no longer share a
colour, but four distinct prints all land on Multicolor, so those nine listings
are colour-identical on Meesho.

All three HSN codes the paths already use are offered by their Meesho category, so
they carry over unchanged — except the dohars. Their Flipkart HSN became 911120,
which Baby Blanket does not offer (searching `9111` finds nothing; read off the live
form 2026-10-10). The seller moved every dohar to **611120** on both marketplaces, so
Flipkart `hsn` and `meesho.hsn` match again.

Baby Blanket's dimensions are **Length Size\* (INCH)** and **Width Size\* (INCH)** in
the size row — dropdowns of whole inches only. The 85 cm dohar's 33.5 is not an
option, so the driver tries the exact value and falls back to the nearest inch (34).

**Wall Decor & Hangings does not describe these products.** `type` is mandatory and
offers only Festive Toran, God related, Horses, Peacock style, Religious and
Scenery — none of which is a three-pocket storage organiser. The seller chose to
stay in the category and list them as **Scenery**. The alternative categories
(Home Utility > Home Storage & Organization > Organisers, and Home & Living > Home
Utility > Organisers) were not explored.

## Bathroom Linen (added 2026-10-01)

Discovered live for the hand towel path. 31 fields before a size is chosen, 37 after —
the same "size gates the price row" behaviour as every other category.

**It is not shaped like the other three.** There is no `#pattern`, no `#fabric`, no
`#size`, and no `#weight` / `#weight_unit` at all. `createListing` skips a selector
that is not on the page, so none of those cost anything — but a value for them in a
path's `meesho` block would be silently inert.

| Meesho field | Value for the hand towels | Notes |
|---|---|---|
| `generic_name` | Hand & Face Towels | mandatory |
| `type` | Hand Towel | mandatory; offers only Hand Towel / Face Towel |
| `ideal_for` | Unisex | mandatory; Baby / Men / Unisex / Women |
| `material` | Cotton | mandatory |
| `multipack` | 4 | mandatory |
| `color` | Multicolor | mandatory |
| `country_of_origin` | India | mandatory |
| `print_or_pattern_type` | Floral | optional; the list has no "Printed" |
| `set` | Towel Set | optional; Towel / Towel Set / Gamcha / Gamcha Set |
| `supplier_gst_percent` | 5 | the list offers only 5 and 18 |
| `hsn_code` | 630260 | see below |

**The HSN list is three codes long: 630492, 630260, 520811.** A code that is not on it
cannot be entered at all — this is a short category-scoped dropdown, not the searchable
kind. The hand towel path was given 611120 by the seller, which Flipkart accepts as free
text and Meesho will not offer, so the two marketplaces carry different codes until that
is settled.

`product_length` / `product_breadth` / `product_height` are searchable dropdowns in 0.5
steps, and `product_unit` offers Ft / Inch / M / cm / mm. `createListing` hardcodes Inch,
so the towels go in as 20.5 x 13.5 Inch rather than 52 x 34 cm.

## Kids Clothing Set (added 2026-10-13)

Discovered live for the 5-piece baby set (BS_5ST_YL on Boys, BS_5ST_PK on Girls), with
`tools/meesho-discover.mjs … "0-3 Months"`. Schemas:
`MEESHO_BOYS_CLOTHING_SET_SCHEMA.json` and `MEESHO_GIRLS_CLOTHING_SET_SCHEMA.json`. The
two forms have the same 50 field ids. Only some option lists differ: Girls adds Frock,
Kurta, Dupatta, Palazzo and so on, and `generic_name` offers "Boy's Clothing Set" on one
form and "Girl's Clothing Set" on the other.

**It is not a Free Size category.** The size popup lists age ranges:

- Months: 0-2, 0-3, 0-6, 2-4, 3-6, 4-6, 6-9, 6-12, 9-12, 12-18 and 18-24.
- Years: 0-1, 1-2, then each year up to 15-16.
- Free Size.

`createListing` only ever ticks Free Size, so it has to learn to tick a named size
before it can list this category.

**Ticking a size adds 10 fields, not 5.** Besides the price row it adds per-size
garment measurements, all searchable dropdowns:

- `top_chest_size`, `top_length_size`, `bottom_waist_size` and `bottom_length_size`:
  numbers in 0.5 steps, the unit is not shown.
- `weight`: a band, e.g. 3-5, 5-8 or 8-10, presumably the baby's weight in kg.

The other new fields:

- `top_fabric`, `bottom_fabric`: mandatory. The list includes Cotton, Hosiery Cotton and
  Cotton Blend.
- `set_type`: mandatory. Top & Bottom Set / Winter Sets / Value Packs / Fancy Dress.
- `included_components`: mandatory free text.
- `multipack`: mandatory. "Single", "Pack Of 2" … "More than 10".
- Optional: `top_type`, `bottom_type`, `add_ons` (Cap, Booties, Jacket …), `neck`,
  `sleeve_length`, `occasion`, top/bottom colour, pattern, fit and closure.
- `hsn_code` is the searchable kind and offers 61112000 and 611120.

## Getting to the form at all (changed 2026-10-01)

`https://supplier.meesho.com/panel/v3/new/cataloging/vaqbo/catalogs/single/add` no longer
opens the category picker. It redirects to the catalog **list**, where the picker is
behind an **Add Single Catalog** button. The old code waited 40s for the search box on a
page that was loaded and fine, then failed with a message about the browser being signed
out — which it was not. `createListing` now waits 12s, clicks the button if the box has
not appeared, and only then waits the full time.

## The submission flow, and what the form does to you

Verified end to end on 2026-09-28 by listing TC_NBR (SKU TC_NBR/99634).

Submitting is not one click: **Submit Catalog -> tick the "I understand that all
products..." declaration -> Update Changes -> Proceed**, after which the panel
returns to the catalog list. The declaration is another drawn checkbox, so it is
clicked by its box, not its text.

Fields are addressed by **id**, which is what the recordings in the standalone
Meesho app use and is far steadier than label hunting:
`#supplier_gst_percent`, `#hsn_code`, `#product_weight_in_gms`,
`#supplier_product_id`, `#product_name`, `#meesho_price`, `#wdrp_discount`,
`#product_mrp`, `#inventory`, `#supplier_sku_id`, `#color`, `#generic_name`,
`#material`, `#multipack`, `#pattern`, `#product_length`, `#product_breadth`,
`#product_height`, `#product_unit`, `#size`, `#weight`, `#weight_unit`,
`#country_of_origin`, the manufacturer/packer fields, and `#comment`.

Traps that cost a run each:

- **The return discount is rewritten by Meesho.** Once a price exists it writes its
  own suggested value into `#wdrp_discount`, so a "1" typed beforehand became
  "141" and the form refused to submit: "Enter discount here, not price". Fill it
  LAST, clear it explicitly, type it, and read it back — it is the only field on
  the form that changes underneath you, so it is also re-checked immediately
  before submit.
- **Long dropdowns carry a search box** (`input.MuiInputBase-inputAdornedStart`) —
  HSN, product length and product breadth need it.
- **Short option values need a scoped match.** Looking for text "1" anywhere on the
  page finds a dozen things that are not options; the match has to be inside the
  open listbox.
- **Extra images go through the file input `#addMoreImagesInput`**, all three at
  once, and they are added AFTER the size is chosen.

Values that are not what they look like:

- `product_length` / `product_breadth` / `product_height` are the PRODUCT, not the
  shipping packet: a 40x60 inch cover is L 60, B 40, H 0, unit Inch. (The 12x10x0.5
  packet has no home on this form.)
- `#size` wants the product size as one string, "40x60 Inch". The Free Size
  checkbox is a different column entirely.
- `#weight` is 0.1 with `#weight_unit` kg — the same 100 g, said Meesho's way.
- The address fields take the town only ("Hansi"), not the full postal line.

## Field ids differ per category

The same attribute is not the same element in every category, so one set of
selectors cannot drive all three. Proven by listing one product in each.

| Attribute | Table Cloths / Wall Decor | Baby Blanket |
|---|---|---|
| Net Quantity | `#multipack` | `#pack_of` |
| Length / Breadth | `#product_length` / `#product_breadth` | **both pairs** — see below |

`#length_size` and `#width_size` do not exist until the size row is created, so a
field inventory taken earlier in the form will not list them. "Field absent"
therefore never means "field not required" — Baby Blanket reported *Mandatory
field, Please provide Length Size* for a field that was not on the page when the
form first loaded.

**Baby Blanket now carries all four (2026-12-05).** The category used to have the
size-row pair alone; it has since gained `#product_length`, `#product_breadth`,
`#product_unit` and a Size that comes up empty and has to be answered. Every one of
the four measurements is mandatory, and answering Size is what brings the size-row
pair onto the form — after the point where the driver used to fill measurements.

Nor can one of a pair being present be read as the other being absent. The driver
filled `#product_length` = 48, logged it truthfully, and stopped there; Meesho
refused all fifteen listings of the night of 2026-12-04 with *Mandatory field,
Please provide Length Size | Please provide Width Size*. It now fills every id the
category has, measures again once the size is answered, and reads the boxes back
before submitting — an empty one stops the catalog as a draft naming the field,
rather than spending a night finding out one listing at a time.
`tools/check-meesho-dimensions.mjs` holds the whole story as checks.

Baby Blanket also has no material, pattern, weight or weight unit at all. It had no
product unit either and its Product Details "Size" carried no asterisk; both have
since appeared — the paths now name `meesho.size` ("Crib") outright, and answering
it is what reveals Length Size and Width Size.

Product Weight is `#weight` on Table Cloths, Wall Decor and Appliance Cover but
`#product_weight` on Pooja Mats and Fridge Cover, where it is required. Reading only
`#weight` got every aasan listing refused with *Mandatory field, Please provide
Product Weight*. The Pooja Mats list runs 0.25, 0.5, 0.75 kg …, so `createListing`
tries the variant's `weightGrams` in g first, then nearby kg values, and sets
`#weight_unit` to the unit of the value that was accepted.

## Reading the errors

The submit banner counts errors without naming them, which costs a run per unknown.
The offending fields carry MUI error styling, so after a failed submit the helper
text under `.Mui-error, [aria-invalid="true"], .MuiFormHelperText-root` names them
outright. Worth doing before guessing.

## What has to be read back

A successful `fill()` is not evidence the value stuck. The price row is rewritten
by Meesho as its own figures settle, and three fields were observed to silently
lose or mangle their value: the return discount, the row SKU id, and the
inventory. All three are typed, read back, retried, and re-checked immediately
before submit — the description length is checked there too.

The description is capped at 1400 characters and the stored copy was written for
Flipkart's 5000, so some paths overflow on their own: the wall hanging's ran to
1652 and had to be trimmed to a sentence boundary before Meesho would accept it.

"Update Changes" appears for some categories and not others — the muslin went
straight from the declaration to Proceed. Both are treated as optional.

## Prices

Set per price group by the seller and stored per path. MRP matches Flipkart; the
selling price does not, and runs 26-52% below it.

### What the price field actually means (from Yatin, 2026-10-28)

**It is the settlement, not the customer's price.** The figure entered here is what
the seller wants to receive; Meesho adds its shipping charge on top of it for the
buyer. Flipkart works the other way round — see `content/APP_REQUIREMENTS.md` — so
the same number means opposite things on the two marketplaces, and a figure must
never be copied straight across.

**On top of that comes a per-piece deduction, and it is roughly flat rather than
proportional:**

| GST band | Deducted per piece | Paths on this band |
|---|---|---|
| 5% | about Rs10 | 79 of 83 |
| 18% | about Rs2 | 4 (the PVC covers) |

Flat rather than proportional is the part that matters: Rs10 off a Rs110 path is
**9% of settlement**, while Rs2 off a Rs250 PVC path is 0.8%. The cheapest paths
carry by far the heaviest proportional deduction, so they are where a few rupees
of price movement actually changes whether the listing is worth running.

This is why the price jitter uses a different band here. On Flipkart a listing may
draw below the seller's figure, because that figure is the customer's price and a
small dip is just a smaller margin. On Meesho the figure is a floor the seller
chose, so a listing only ever draws **upward** — see `JITTER_BANDS` in
`src/server/price.js`. The buyer still sees a varying price, because shipping is
added to whatever is set.

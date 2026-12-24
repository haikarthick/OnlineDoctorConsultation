# Nutrition data - licence register (NUT-140)

Written 2026-12-24 (owner: "use the available sources by doing the best research across the industry standards"). One row per
source the nutrition engine reads or was planned to read: what it is used for, what its owner allows, and whether it is loaded.
Plan: `docs/NUTRITION_PLAN.md` §2.4, §7 Phase 0, §12.1 row 4. Ledger: `docs/modules/nutrition-ledger.md` (NUT-140, NUT-141,
NUT-072, NUT-074, NUT-158, NUT-163). The licence pages were read on 2026-12-24; this is a record of what they say, not legal
advice - the owner's lawyer confirms before any commercial launch that depends on a row marked "cited".

## How the platform holds outside data

- **Facts with a citation, never a copied table.** Where a source is copyrighted, the database holds only single values or an
  equation (a factor, a target, "onion is unsafe for cats") with the source named in the row's `source` column. No table,
  chart, text or layout is reproduced. Values a vet has not confirmed stay `unvalidated` and say so on screen.
- **Licence words in the `licence` column** mean:
  - `public domain` - the owner waived rights (CC0) or the work is a government work with no copyright; free to use, credit given.
  - `cited reference` - a single value or equation taken from a copyrighted reference and cited; no table copied.
  - `typical values` - a common field value with no single named source; shown as "typical", the bag label or a vet wins, and
    the row is a candidate to be replaced by a named source (list below).
- **A permission-only source is not loaded until the owner has written permission** (owner decision 2026-11-22, NUT-141). The
  engine reads data, not code, so a source slots in later through Admin > Nutrition data without a release.
- **The owner sends the permission requests** (NUT-163, owner decision 2026-11-22); this register says to whom.

## Register

| # | Source | Used for | Owner's terms (read 2026-12-24) | Commercial use | Status here |
|---|---|---|---|---|---|
| L1 | USDA FoodData Central - https://fdc.nal.usda.gov/ | Energy and nutrients of people foods in pet diets (8 ingredients) | Public domain, published under CC0 1.0; USDA asks to be credited as the source | Yes | **Loaded**, licence `public domain` |
| L2 | MSD / Merck Veterinary Manual - https://www.msdvetmanual.com/ | Pet maintenance-energy factors (14 rows); toxic-food and plant facts (unsafe foods) | Copyright Merck & Co.; free to read | Facts only, cited | **Loaded as cited facts** |
| L3 | AAHA 2021 Nutrition and Weight Management Guidelines - https://www.aaha.org/ | Weight-loss energy factor (2 rows) | Copyright AAHA; free to read | Facts only, cited | **Loaded as cited facts** |
| L4 | National Research Council (National Academies Press): Nutrient Requirements of Dairy Cattle 2001, Small Ruminants 2007, Horses 2007, Dogs and Cats 2006 - https://nap.nationalacademies.org/ | Ruminant and horse energy equations and field targets (30 requirement sets); pet lactation multiples | Copyright National Academy of Sciences; reuse of tables is licensed through Copyright Clearance Center; free to read online | Equations and single values cited; **tables need a CCC licence** | **Loaded as cited equations / targets**; tables not loaded |
| L5 | NASEM Nutrient Requirements of Dairy Cattle, 8th ed. 2021 (and its R software; Python port `nasem_dairy`, MIT, says its equations come from NASEM's R code "under different licensing terms") | Stage 2 ration: metabolisable protein, amino acids (NUT-074) | Copyright 2021 National Academy of Sciences; paid book; R code under its own licence | Needs permission | **Not loaded** - waits for permission (NUT-074, NUT-141) |
| L6 | FEDIAF Nutritional Guidelines for cats and dogs (2024, 2025 editions) - https://europeanpetfood.org/nutritional-guidelines | Pet complete-and-balanced check (NUT-072) | "Protected by copyright"; may be copied for companies, authorities or private use; "any commercial use is prohibited and may only be allowed on a written application" | Written permission | **Not loaded** - owner to apply to FEDIAF |
| L7 | AAFCO Official Publication (dog and cat nutrient profiles) - https://www.aafco.org/ | Pet complete-and-balanced check (NUT-072) | Paid publication, copyright AAFCO | Needs permission | **Not loaded** |
| L8 | WSAVA Global Nutrition Guidelines, body and muscle condition charts - https://wsava.org/global-guidelines/global-nutrition-guidelines/ | Condition score pictures | Charts are copyright; WSAVA has a permission procedure | Needs permission | **Not loaded**; the platform's own 9-point wording is used |
| L9 | Feedipedia (INRAE, CIRAD, AFZ, FAO) - https://www.feedipedia.org/content/copyright | Feed composition of tropical feeds | Reuse "in non-commercial documents with limited circulation" with acknowledgement of INRA, CIRAD, AFZ and FAO; "resale and other commercial use rights should be addressed to AFZ" | Needs AFZ permission | **Not loaded** - owner to apply to AFZ |
| L10 | FAO feed resources (Tropical Feeds / AFRIS) - https://www.fao.org/contact-us/terms/en/ | Feed composition | Reuse "for use in non-commercial products or services" with FAO credited; commercial rights through FAO's licence request form | Needs FAO permission | **Not loaded** |
| L11 | ICAR Nutrient Requirements of Cattle and Buffalo (2013; 2024 edition) and ICAR-NIANP feed data (FeedBase, Feed Chart) - https://krishi.icar.gov.in/ | Indian requirement standards and Indian feed composition | Copyright ICAR; KRISHI repository items under the ICAR Data Use Licence (Indian law); the 2013 book is not openly available | Needs ICAR permission | **Not loaded** - the closest Indian standard; owner to apply to ICAR / NIANP |
| L12 | Open Food Facts / Open Pet Food Facts - https://world.openfoodfacts.org/terms-of-use | Possible: pet food bag lookup by barcode | ODbL 1.0 (database), DbCL 1.0 (contents), CC BY-SA 3.0 (images); commercial use allowed with attribution and share-alike; data "must not be used for medical purposes" | Yes, with conditions | **Not loaded** - the "not for medical purposes" condition conflicts with diet advice; may be used only to fill a product's name and label, never a nutrient decision |
| L13 | ASPCA Animal Poison Control - https://www.aspca.org/pet-care/animal-poison-control | Foods unsafe for pets (people foods, mushrooms, yeast dough, avocado in birds) | Website copyright ASPCA | Facts only, cited | **Loaded as cited facts** |
| L14 | The Donkey Sanctuary feeding guidance - https://www.thedonkeysanctuary.org.uk/ | Donkey energy as a share of a horse (1 set) | Copyright The Donkey Sanctuary | Fact only, cited | **Loaded as a cited fact** |
| L15 | ICAR-NRC on Camel, Bikaner (field targets) | Camel requirement sets (3) | Copyright ICAR | Facts only, cited | **Loaded as cited field targets**, unvalidated |
| L16 | BIS IS 2052 (compound cattle feed) - https://www.bis.gov.in/ | Mineral mixture and compound feed minimums (1 ingredient) | Indian Standard, copyright BIS, sold by BIS | Fact only, cited | **Loaded as typical values**; the bag label wins |
| L18 | Milk test alert limits: National Mastitis Council (200,000 cells/mL cut-point), Castiglioni 2006 and IDF (buffalo), Heuer et al. 1999 (fat:protein above 1.5); zebu milk composition (about 4.8-5.5% fat, 3.2-3.4% protein) for the indigenous-breed 1.7; EU Regulation (EC) No 853/2004 Annex III Section IX (raw cows' milk 400,000 cells/mL) for the herd milk limit | The milk test alert limits per species (migrations 150 and 151, NUT-253, NUT-255) | Published papers and guidance, copyright their publishers | Facts only, cited | **Loaded as cited facts** (two numbers per species, admin-editable), unvalidated |
| L19 | Aflatoxin in stored feed: NDDB booklet on aflatoxin (feed storage practice), Indian survey PMC6828985 (poor storage and no binder raise the odds of aflatoxin M1 in milk) | Which library feeds carry the risk, and the 30 / 14-day storage caution (migration 152, NUT-256) | Published guidance and paper, copyright their publishers | Facts only, cited | **Loaded as cited facts** (a yes / no per feed, two day counts), unvalidated |
| L17 | Local Government Directory - https://lgdirectory.gov.in/ | States and districts (NUT-231) | Government of India directory; terms not confirmed on 2026-12-24 | Not confirmed | **Loaded** (place names are facts); check the terms page before launch |

## Rows with no single named source (candidates to replace)

These hold common field values, are marked `typical values` or carry no licence, and are shown as typical with "use the bag
label" or a vet's confirmation winning. Replace each with a named source from the table above once one is licensed (L9-L11 are
the best fits for Indian feeds):

- Ingredients "Typical values, Indian feed composition literature" (13) and "Typical values, feed composition literature" (4).
- Ingredients "Typical values; use the bag label when you have it", "...sheep need a copper-free or low-copper mixture" (2).
- Aquaculture temperature factors "Typical aquaculture practice" (11).
- Unsafe-food facts named after the condition rather than a publisher: aflatoxicosis (mouldy feed, stored groundnut cake),
  foreign-body disease, lantana, parthenium, urea / non-protein nitrogen, glucosinolate meals, fermented clippings in horses,
  swill and African swine fever / FMD. These are textbook facts; L2 (Merck) covers each and is the citation to use when a vet
  reviews them.

## Who to ask (the owner sends these, NUT-163)

| Source | Ask | Where |
|---|---|---|
| L6 FEDIAF | Written permission for commercial use of the nutrient tables inside a software check | https://europeanpetfood.org (contact) |
| L9 Feedipedia | Commercial use rights for feed composition values | AFZ, via https://www.feedipedia.org/content/copyright |
| L10 FAO | Commercial use licence for AFRIS / Tropical Feeds values | https://www.fao.org/contact-us/licence-request/en/ |
| L11 ICAR / NIANP | Use of the 2024 Nutrient Requirements and NIANP feed data in a commercial app | ICAR DKMA / ICAR-NIANP Bengaluru |
| L4, L5 National Academies | CCC licence for the tables (NRC 2001, NASEM 2021) | https://nap.nationalacademies.org (Reprints and permissions) |
| L7 AAFCO, L8 WSAVA | Permission to use the nutrient profiles / condition charts | https://www.aafco.org, https://wsava.org |

## Keeping this true

`backend/scripts/runtime-verify.js` (journey "NUT-140") reads every `source` in the nutrition reference tables of a fresh
database and fails when one does not start with a prefix listed below. Adding a new source to seed data means adding its row
to the register and its prefix here.

<!-- register-prefixes:start -->
- USDA FoodData Central
- MSD Veterinary Manual
- Merck Veterinary Manual
- AAHA 2021
- NRC 2001
- NRC 2007
- Cattle values
- Common field targets
- Camel feeding literature
- Donkey energy
- ASPCA
- Typical values
- Typical aquaculture practice
- Aflatoxicosis
- Aflatoxin risk
- Foreign-body disease
- Plant toxicity
- Non-protein nitrogen
- Glucosinolate-rich meals
- Fermented clippings
- African swine fever
<!-- register-prefixes:end -->

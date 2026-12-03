# 04 — Bookings

Module `backend/src/modules/bookings`, route `/bookings`, perm module `bookings`. UI: `/bookings`, `/bookings/[id]`, `/bookings/import`, `/bookings/import-estimate`, `/bookings/new-manual`, `/bookings/manual/[id]`.

Reworked **2026-11-10** (`sprints/bookings-2026-11-10-sprint.md`, owner brief `prompt.txt`): the voyage is no longer chosen — it is **found by the server from the booking's own POL/POD**, a booking can carry a **Partner** label, partner users can enter their own bookings, the import is hardened (FL-02/03/04) and the discharge list is by **POL → POD**.

Two layers, deliberately separate:

| | **Layer 2 — `Booking`** | **Layer 1 — `ManualBooking`** |
|---|---|---|
| Meaning | Operational: **one row = one container**, full details | Estimated reservation with cargo rows; **light data**: used for estimated capacity, container count and type |
| Number | `BK-000001` | `MB-000001` |
| Created by | form or Excel import | form (sheet layout or detailed cargo rows) or the **estimate Excel import** (2026-12-02) |
| Required | agent, round, POL, POD, container no./type/status, rate, IMDG when hazardous | agent, round, POL, POD, ≥1 cargo row with container type + quantity (**rate optional**, default 0) |
| Counts toward capacity | Pending, Confirmed, Final Loading | same (planning indicator) |
| Counts as **revenue** | **Final Loading only** (reports, dashboard, invoicing) | never |

## Voyage auto-assignment (`voyageMatch.logic.js`, `bookingVoyage.service.js`)
- A voyage is a run over the round's legs (`docs/03`); `portCalls[]` lists its ports in travel order, so a westbound run lists them in reverse. A voyage **carries** a booking when it visits **POL and then, later in its run, POD**. Direction is implicit: P2→P3 matches the eastbound run, P3→P2 the westbound one; intermediate ports are fine. Since 2026-12-03 a voyage's calls can be a user-chosen subset / order of the round legs (`docs/03` "Custom port calls"); matching uses that list as it is, and changing it is refused while it would break a live booking's POL → POD.
- Repeated ports (A-B-C-A): the nearest POD after the POL; `polLegKey`/`podLegKey` (stored on the booking) pin the exact call and can be sent to disambiguate.
- Only live voyages of a Planned/Active, not closed round are candidates (Cancelled/Completed are skipped).
- One candidate → assigned. Several → ranked: not yet departed from POL first (call `etd`, else voyage status), then earliest departure; a strictly best one is assigned (`ranked: true`), a tie is **ambiguous**.
- Ambiguous: `POST /bookings` answers **`409 VOYAGE_AMBIGUOUS`** with `errors[]` = the candidates `{voyageId, voyageNumber, direction, status, polLegKey, podLegKey}`; resend with `voyageId` = the pick. `voyageId` is **only accepted as a pick among candidates** (a voyage that does not run POL → POD is `400`; it never forces anything).
- None → `400 VOYAGE_UNRESOLVED`. POL = POD → `400`.
- `POST /bookings/resolve-voyage {roundId, polId, podId}` previews the outcome without writing (form hint).
- Capacity is **per leg** (`docs/03`): a booking holds the legs between its POL and POD on its voyage, both layers count, and create/estimate pre-flight checks every leg (env `ENABLE_CAPACITY_ENFORCEMENT`).
- **Cancelling the voyage cancels its bookings** (L1 and L2, same transaction; refused while one is on a live invoice).

## Schema `Booking`
`bookingNumber` (unique), `voyageId` (server-assigned), `agentId`, `polId`, `podId` (**the booking's own ports**, chosen by the user / read from the Excel row, validated against the voyage's run, immutable after create), `polLegKey`, `podLegKey`, `containerTypeId`, `containerNumber` (upper-case, **import match key**), `freightRate` (per container), `totalFreight` (**server-set = freightRate**), `shipper`, `consignee`, `carrierName`, `commodity`, `vgm` (kg), `dg` (UI "Hazardous") + `imdgCode` (required when dg), `containerStatus` `Full|Empty`, `remarks`, `status`.
- **Partner:** `partnerId` (ref Partner, null = none), `source` `Staff|PartnerUser`. Reference label only, **no effect on money** (commission, settlement, invoices unchanged).
- `dischargeStatus` `Discharged|Remaining|null` + `dischargedAt` — **independent of `status`**, written only by the discharge import.
- V2 additive: `billToPartyId`, `customerId`, `shipperSource`, `paymentTerm`, `collectAgentId`.
Indexes: `bookingNumber` unique, `containerNumber`, `createdAt`, `(voyageId,status)`, `(agentId,status)`, `(partnerId,status)`, `(voyageId,polId,podId)`.
Mass assignment: create/update copy only schema fields minus `bookingNumber, voyageId, polId, podId, polLegKey, podLegKey, totalFreight, partnerId, source, dischargeStatus, dischargedAt, status(create)`.

## Schema `ManualBooking`
Header `bookingNumber, voyageId (server-assigned), agentId, customerId, polId, podId (own ports), polLegKey, podLegKey, partnerId, source, remarks, status`; `cargoRows[]` each `{containerTypeId, quantity ≥1, rate (optional, default 0), dg, dgValue, commodity, vgm, rowTotal = quantity×rate}`; server totals `totalFreight`, `totalTEU` (Σ qty × TEU(size)), `totalUnits`. Unknown container sizes default to 1 TEU and return `_teuWarnings`.

## Layer 1 `kind`: Estimate or Allocation (2026-11-19)
`ManualBooking.kind` = `Estimate` (default) or `Allocation` (a slot reserved for an agent on a voyage; **the agent stays required**, the partner is the optional label). It is set at creation and **cannot be changed** afterwards (`PUT` with `kind` = 400); partner users always create estimates. Pure rules in `kind.logic.js`.
- **Old estimates have no `kind` and need no migration.** They read as Estimate at read time (`withKind` on lists and `getById`), and every query asks `kind != "Allocation"` for estimates, never `kind == "Estimate"`. `GET /bookings/manual?kind=Estimate|Allocation` filters; any other value is a 400.
- An allocation **counts like any Layer 1 estimate**: in the capacity engine (`capacity.service.js` is unchanged), in Estimated TEU and in Estimated revenue. The Voyage page shows it as an **"of which allocation"** line (bookings count, TEU, revenue). It is part of Estimated, never added on top. Layer 1 table: a **Type** column and a Type filter (Bookings page and Voyage page).
- **Known limit: an allocation is not consumed or released when real bookings arrive.** Layer 1 and Layer 2 both count in capacity, so the space is counted twice until someone lowers or cancels the allocation by hand. Release dates, waiting lists and consumption are a later phase. A partner-only allocation (no agent) is not possible.
- **Port filter** `portLegKey` / `portId` on `GET /bookings` and `GET /bookings/manual` (bookings whose POL or POD is that port call; leg key first, port id for old data; bad id = 400) feeds the Voyage page port strip.

## Moving a booking, cancelling a loaded one, report ports (2026-11-19)
- **Move (BK-05).** `PUT /bookings/:id/move` and `PUT /bookings/manual/:id/move` with `{ voyageId }` (staff only; partner users are refused). Only **Pending or Confirmed** bookings move, only to another voyage of the **same round**, which must run the booking's own POL then POD (same check as create, so a Cancelled/Completed or wrong-direction voyage is refused), and the round must be open. Ports and status do not change; the capacity cache is cleared; the audit log gets an UPDATE entry with the old and new document (it is a PUT on purpose: the audit middleware logs POST as CREATE). Pure rules in `moveRules.logic.js`. Capacity is **not** pre-checked against the target voyage (create does that in `warn`/`strict` mode).
- **Cancel a Final Loading booking (FL-05).** `PUT` with `{ status: "Cancelled" }` **and nothing else** is accepted on a Final Loading booking (any other edit is still refused). Layer 2 is refused with 409 when the booking is on a live invoice (a locked `BookingItem` that contains it, or a non-cancelled legacy invoice line); Layer 1 is never invoiced. Revenue (Final Loading only) drops accordingly. The Bookings table (Operational tab) has a Cancel link on Final Loading rows. Pure rule in `cancelRules.logic.js`.
- **Report ports (BK-03).** The booking report (`/reports/bookings`) shows the booking's **own** POL → POD (a column in the report). The voyage-level reports show the voyage's ports. The invoice line snapshot (`buildLineItemSnapshot`, money code) still copies the **voyage's** ports: open, see the audit.

## Status flow (both layers)
`Pending → Confirmed → Final Loading`, any → `Cancelled` (L2 map: Pending→Confirmed|Final Loading|Cancelled; Confirmed→Final Loading|Cancelled; Final Loading→Cancelled; Cancelled terminal). `Final Loading` and `Cancelled` bookings **cannot be edited** (the Final Loading→Cancelled move is only reachable through the Final Loading import, FL-05 open). Create with status `Cancelled` is coerced to Pending.

## Routes
| Method | Path | Perm |
|---|---|---|
| GET/POST | `/bookings/manual`, GET/PUT/DELETE `/bookings/manual/:id` | `bookings` |
| POST | `/bookings/manual/import/preview`, `/bookings/manual/import/save` | `bookings:import` (partner users allowed, see "Estimate Excel import") |
| GET | `/bookings/manual/import/template[?roundId=]` | `bookings:import` — blank estimate template in the sheet layout (see "Estimate template") |
| GET | `/bookings/lookups?roundId=` | `bookings` read — agents, open rounds, container types, the round's ports (+ `legs[]` per port), partners (staff only). **Slim, no bank/money data**; every booking screen reads its pick-lists here |
| POST | `/bookings/resolve-voyage` | `bookings` read — preview, no write |
| GET | `/bookings/import/template-columns`, `/bookings/import/template` | `bookings:import` |
| POST | `/bookings/import/preview` | `bookings:import` |
| POST | `/bookings/import/save` | `bookings:import`; **plus `update` and `delete`** on bookings when `importType` is `finalLoading` or `discharge` (SuperAdmin exempt) |
| GET | `/bookings/discharge-list?roundId=&polId=&podId=&agentId=&voyageId=` | `bookings` read, **staff only** |
| GET | `/bookings/export/discharge-list` (same query) | `bookings:export`, **staff only** |
| GET | `/bookings/voyage-ports/:voyageId` | `bookings` (legacy) |
| GET | `/bookings/voyage-summary?tab=&roundId=&…` | `bookings` — one row per voyage with bookings of that kind (kept; the screens no longer use it) |
| GET | `/bookings/vessel-summary?tab=&search=&agentId=&partnerId=&status=&lifecycle=&includeClosed=&page=&limit=` | `bookings` — one row per vessel (`roundList`, rounds, voyages, bookings, total TEU, freight); see "Bookings page: vessel -> voyage" |
| GET | `/bookings/vessel-voyages?tab=&vesselId=&search=&agentId=&partnerId=&status=&lifecycle=&page=&limit=` | `bookings` — one row per voyage of the vessel (level 2, 2026-12-03); meta `pagination.vessel`; 400 without / bad `vesselId`, bad `tab` / `lifecycle` |
| GET | `/bookings/round-summary?tab=&vesselId=\|roundId=&…` | `bookings` — one row per round of a vessel (or the one round); kept for old `?round=` links |
| GET/POST | `/bookings`, GET/PUT/DELETE `/bookings/:id` | `bookings` |
Fixed-path routes are declared before `/:id`. List filters: `page, limit, search (booking no, shipper, consignee, container), roundId, voyageId, agentId, partnerId, status (comma list), dateFrom, dateTo, dischargeStatus`.

## Bookings page: vessel -> voyage (2026-12-03; sprint `sprints/bookings-vessel-voyage-2026-12-03-sprint.md`)
Each section (**Estimated** = Layer 1, **Operational** = Layer 2, **Discharged**, **Remaining**) opens on vessels, then the vessel's **voyages**, then the booking rows of one voyage (owner 2026-12-03: the rounds step was removed). The place is in the URL: `/bookings?tab=estimated|operational|discharged|remaining&vessel=&voyage=` (an old `?tab=manual` still lands on Estimated; an old `&round=` link still opens that round's rows with a voyage drop-down), so Back goes up one level. Analytics -> History -> Bookings (`BookingList lifecycle="history"`) uses the same three steps.
- **Live work only (owner D1):** the Operations page always sends **`lifecycle=current`** in all four sections: rounds Planned / Active and not financially Closed, voyages Scheduled / Departed / In Transit / Arrived, bookings not Cancelled (`utils/lifecycle.logic.js`). Finished, cancelled and completed work is under History (`lifecycle=history`). The old "Include completed rounds" checkbox is gone; `includeClosed` is still accepted by the API but ignored whenever `lifecycle` is sent.
- **Level 1 `vessel-summary`:** columns Vessel | Rounds | Bookings | Total TEU | Total Freight. "Rounds" = the row's **`roundList`** `[{roundId, roundNumber, roundName, status}]` (Active first, then by start date; with `lifecycle=current` only Active and Planned, owner D2). The `rounds` / `voyages` counts are still in the response but no longer shown.
- **Level 2 `vessel-voyages`** (`BookingVoyageList.jsx`): one row per voyage of the vessel: Voyage | Direction | Route (POL -> POD of the run) | Round | Status | ETD | ETA | Bookings | Total TEU | Total Freight. Order: under way (Departed / In Transit / Arrived) first, then Scheduled by ETD, then Completed, Cancelled.
- **Level 3** = `GET /bookings` / `/bookings/manual` with `voyageId` and the same `lifecycle`. Breadcrumb: Vessels > vessel > voyage · round. Import Estimated opens with the voyage's round preselected.
- **One source of totals:** `bookingSummary.service.js` has one filter builder (`bookingMatch`, same rules and partner scope as the lists) and one totals step (`totalsByVoyage`: Layer 1 stored `totalTEU`; Layer 2 container size through `teuResolver`). `roundRowsOf` builds the voyage set once and returns it with the totals; the round, vessel and voyage rows are pure roll-ups of it (`rollupRounds`, `rollupVessels`, `rollupVoyages` in `bookingSummary.logic.js`), so a vessel row = the sum of its voyage rows = the list of each voyage.
- **Zero rows:** Estimated and Operational also list vessels and live voyages with **0 bookings** so booking can start there (a Cancelled voyage only when it has bookings). Discharged / Remaining list only what has bookings. Any booking-level filter (search, agent, partner, status) or a partner user switches zero rows off.
- **Partner users:** only their own partner's bookings, so only vessels and voyages where they have a booking of that kind; never the rest of the fleet.
- **Export** sends the opened `voyageId` (old round links: `roundId`) and the same `lifecycle`, so the file holds the rows of the screen's side ([09](09-export.md)).
- `round-summary` and `BookingRoundList.jsx` are kept for old `?round=` links (breadcrumb names); no screen opens a round level any more. `voyage-summary` is unchanged and unused by screens.

## Create / update / delete rules
- **Create (L2 and L1):** body `{roundId, polId, podId, agentId, …}` (+ optional `polLegKey/podLegKey`, `voyageId` pick, `partnerId`). Round must exist, be Planned/Active and not closed; the voyage is resolved as above; round-lock; optional capacity pre-flight (env `ENABLE_CAPACITY_ENFORCEMENT`); then `invalidateRoundCache` and `bookingItem.scheduleSync({voyageIds})`.
- **Update:** voyage, ports, leg keys, `bookingNumber`, `totalFreight`, `dischargeStatus/At`, `source` are stripped; staff may change `partnerId` (`null` clears). A different route = a new booking.
- **Delete (hard):** refused if any non-Cancelled **Invoice** has the booking in `lineItems`; round-lock check. ManualBooking delete has no guard beyond the round lock.
- Every L2 mutation re-syncs BookingItems (see [06](06-invoices.md)).

## Partner label and partner users
- **Label:** any booking (L1/L2, form or import) can carry `partnerId` = the Partner that gave us the booking. Staff set it (an Active partner); the Excel import takes one optional partner for the whole file. A partner with labelled bookings or users cannot be deleted (`DEPENDENTS.partner`).
- **Partner user:** `Role.isPartnerRole` + `User.partnerId` (required for such a role, forbidden otherwise; the flag cannot be flipped while users hold the role). See [10](10-users-roles-rbac.md). Enforced in the API:
  - `rbac` refuses every module except `bookings` (whatever the permission rows say); the nav shows only Bookings.
  - Bookings list/get/create/update/delete are confined to `partnerId = their partner` (another partner's or an unlabelled booking reads as `404`); filters on another partner are ignored.
  - Create forces `partnerId` = theirs, `source: PartnerUser`, status `Pending`; they cannot change status, agent or label, cannot delete non-Pending bookings, cannot use the discharge list/export, and can only import `importType: booking` (rows labelled with their partner; a container already booked by someone else is rejected).

## Excel import (`bookingImport.service.js`, `importRules.logic.js`)
Three `importType`s share one template (`TEMPLATE_FIELDS` is the single source, served by `/import/template-columns`): Container Number*, Container Type*, Container Size, Container Status* (Full/Empty), POL*, POD*, Rate*, Booking Number, Shipper, Consignee, Carrier Name, Commodity, VGM, Hazardous (Yes/No), IMDG Code (required if Hazardous). Scope = **(Round + Agent)**; flow Agent → Round → import type → (partner) → file.

### `booking` and `finalLoading`
1. **Every row is analysed server-side** (`analyseRows`) from its raw fields — preview and save share it. **Save never trusts the preview echo** (`_resolved*`, `_rowStatus`, `_existingId` are ignored): ports, container type and voyage are re-resolved from the text (FL-02). Round must be bookable and open.
2. Per row: required fields, container type, POL/POD found in the system, POL ≠ POD, **voyage by POL/POD** (`voyageMatch`; `voyageOverrideId` is only the pick among an ambiguous row's candidates, validated against them).
3. Existing booking = same container number, same agent, in the round's voyages; a live booking wins, a Cancelled one is history (a new booking is created, never revived). `classifyExisting` (FL-03):
   - none → `valid` (booking) / `new` (finalLoading);
   - Pending/Confirmed and not invoiced → `update` (voyage, ports, rate, type, details follow the row);
   - **Final Loading or on a live invoice** → `invalid` for `booking`, `unchanged` for `finalLoading` (stays in the manifest, **nothing is overwritten**);
   - partner user and the booking is not theirs → `invalid` "already booked";
   - a container twice in one file → the later rows are `invalid`.
   Row statuses: `invalid | unresolved | ambiguous | valid | new | update | unchanged`.
4. **Save runs in one transaction** (all or nothing): `insertMany` (blank Booking Number auto-generated, status `Pending`, partner label from the file / the partner user), updates (only Pending/Confirmed), and for Final Loading the manifest steps below. A failed write rolls everything back.
5. **Final Loading = a manifest (FL-04).** Because it cancels every booking missing from the file, **every row must be valid** (`valid/new/update/unchanged`): one invalid/unresolved/ambiguous row refuses the whole file (`400 IMPORT_ROWS_INVALID`, nothing changed). Then, inside the transaction: manifest bookings → `Final Loading`; every other **live** booking of that agent anywhere in the Round → `Cancelled`; **before** cancelling, `409 BOOKING_INVOICED` if one of them is on a live invoice line not already `orphaned` (credit note first, F-07). Then `invalidateRoundCache` and `scheduleSync({roundId})`.
Result: `{created, updated, unchanged, failed, markedFinalLoading, cancelled, total}`.

### `discharge` — match-only (reworked)
Scope = **Round + Agent + POD (the port where the discharge happened) [+ POL] [+ Voyage]**: the Final Loading bookings that end at that POD. Preview classifies each row `match | not-found | wrong-voyage | wrong-status | port-mismatch` (a container booked to another port is `port-mismatch`, never changed; the row's POL/POD text must agree with the booking's own ports). Save re-analyses the rows, then in one transaction: matched → `dischargeStatus:'Discharged'` (+`dischargedAt`); every **other** Final Loading booking **of the same scope** → `'Remaining'`. A container booked to a later port is neither Discharged nor Remaining here. `status` is never touched, nothing is created. Re-running reflects the latest file. Staff only (partner users: 403).

## Estimate Excel import (Layer 1, 2026-12-02; sprint `sprints/estimate-import-2026-12-02-sprint.md`)
Imports **estimated bookings (`ManualBooking`, kind Estimate)** from the planner's sheet (example: `docs/booking/Booking_Senator-IND - 2605W...xlsx`). The Layer 2 imports above are not touched.
- **Layout:** two header rows (group + sub), found by name (Customer, POL, POD required; 20' / 40' volume required; Sr, Confirm/Prospect, Comm, Dry/DG, Tonnage Total optional). One row per customer with the 20' and 40' counts side by side. Blank template rows are skipped.
  **Merged header cells (fixed 2026-12-03):** in the sheet, Customer, POL, POD, Sr ... are merged down over both header rows. The browser reads the file with SheetJS, which keeps a merged cell's text only in its top-left cell, so the second header row has no Customer/POL/POD. `findLayout` therefore extends the header with any following row that has at least 2 sub-labels (20', 40', Teus, Confirm/Prospect, Dry/DG) and no number, and names each column by its lowest non-empty header cell. Before this fix every browser upload failed with "Columns not found: 20' volume, 40' volume" (the tests and the probe read the file with ExcelJS, which copies merged text into every cell, and passed). Tests and the probe now use the browser shape.
- **Owner rules:** Customer = the **agent** (matched by name or code, ignoring case, spaces and punctuation; unknown or ambiguous = row error, never a guess). **Quotation #, Booking # and Booking Party are never read.** **The sheet's TEU and revenue columns are never read**: TEU = server (20' = 1, 40' = 2, `computeTotals`), so an "OOG +3" row counts by size, its text goes to `remarks` with a preview warning. CONFIRMED -> Confirmed; PROSPECT, **PROJECTED** (the example sheet's own drop-down is "CONFIRMED, PROJECTED"; accepted since 2026-12-03) or empty -> Pending. Tonnage (t) is split between the row's cargo rows by TEU and stored as `vgm` kg. Rate 0. **No duplicate guard**: a re-import creates new estimates (delete them by hand once the Final Loading bookings are in).
- **Type column:** Normal -> Dry; `OT ...` -> Open Top (text kept in remarks); a DG word sets `dg`; anything else is Dry with the text in remarks. Container type = first by code with that size + type; **a missing type is a row error** (the test DB has no 40ft Open Top).
- **Ports:** name or code; short codes are translated by `config/data/port-aliases.json` (NSA -> INNSA, IXY -> INIXY, PZU -> SDPZU, JED -> SAJED), shown as a warning. INNSA was added to `seaports.json` (city Navi Mumbai).
- **Scope:** one Round per file (optional partner label for staff); each row's voyage is found by the server from its POL/POD (`voyageMatch`); ambiguous rows get a voyage pick (`voyageOverrideId`, validated against the candidates).
- **API:** body `{ matrix | rows, roundId, partnerId? }` (`matrix` = the sheet as array of arrays, read in the browser; `rows` = the parsed rows echoed back and **re-analysed on save**, FL-02 style). Save = all valid rows in **one transaction**; bad rows come back in `failed`; result `{ created, createdCount, totalTEU, failed, warnings }`. Partner users: rows forced to their partner, `source` PartnerUser, Pending, Estimate.
- **Code:** pure rules `estimateImport.logic.js` (layout, row checks, `buildCargoLines`, agent / port match, summary), DB side `estimateImport.service.js` (reuses `manualBooking.service` `computeTotals` / `fetchSizeMap`: one TEU calculation), `estimateImport.controller.js`.
- **UI:** `/bookings/import-estimate` (`EstimateImport.jsx`, button **Import Estimated** on the Bookings header, `?round=` prefill): round, partner (staff), file -> preview in the sheet layout (unknown agents / ports listed, totals line, voyage picker) -> save -> result with skipped rows. **Download template** button (see below).
- **Estimated table in the sheet layout:** `ManualBookingsTable.jsx` (Estimated tab and Voyage Details) shows Sr, Booking No, Vessel/Voy, Customer, Status, Comm, Type, POL, POD, 20', 40', TEU, Tonnage (t), Partner, Freight, with a totals line (`utils/estimateRow.js`; TEU = the stored server total).
- **Scroll and width (2026-12-03):** that table and the import preview sit in a scroll box (`overflow-auto`, max 70 % of the screen height, x and y) with the header row sticky on top and the totals line sticky at the bottom. The Bookings pages (`/bookings` and below) and Voyage Details (`/voyages/<id>`) use the full screen width with 8 px side padding (`app/(dashboard)/layout.jsx` `isFullWidth`); other pages keep the centred 1680 px column (owner: Bookings pages only).

### Estimate template (2026-12-03; sprint `sprints/estimate-import-fix-2026-12-03-sprint.md`)
`GET /bookings/manual/import/template[?roundId=]` (`bookings:import`, read-only, no audit; bad id 400, unknown round 404) -> `estimate-import-template[-R000003].xlsx`, built by the pure `modules/bookings/estimateTemplate.js` (ExcelJS) with lists from `bookingLookups.getLookups` (`estimateImport.service.js` `template()`).
- **Booking Template** sheet = the example sheet's 22 columns, two header rows and merges, blue headers; grey headers (with a note) = columns the system does not read (Vessel/Voy, Booking #, Quotation #, Booking Party, Teus, tonnage 20'/40', Slot Rev, Revenue); totals row (SUBTOTAL); header frozen; 200 numbered empty rows with the sheet's Teus / revenue formulas (rows without customer, ports and volume are skipped by the import). Drop-downs, other values still allowed: Status CONFIRMED / PROJECTED / PROSPECT, Type Normal / OT IG / OT OOG / OOG +1..3 / DG, Customer = the agents, POL / POD = the round's ports (only when a round was chosen).
- **How to fill** sheet: the rules of each column. **Lists** sheet: active agents (name, code), the round's ports, the Dry / Open Top 20ft-40ft container types.
- The template is read back by the import with no layout error (unit test in the browser shape); a downloaded-then-filled template imports (live check 2026-12-03).

### Estimate test data (2026-12-03)
`node scripts/seed-estimate-test-data.js [--remove]` (backend folder; needs the dev server; refuses a database other than `test`; every record through the real API). Creates 8 ZT test agents, vessel `ZTVEST` "ZT Estimate Test Vessel" (1100 TEU), service `ZTSEST` (route INNSA > INIXY > SAJED > SDPZU), Active round "ZT Estimate Test Round" with an East run and a West return, then 28 estimates written into the template and imported (281 x 20', 116 x 40', 513 TEU, 7,931 t; names and codes, CONFIRMED / PROJECTED / PROSPECT, short and UN/LOCODE ports, Normal / OT / OOG +3, intermediate ports). The filled sheet is saved to `docs/booking/ZT-estimate-test-data.xlsx` (importing it again creates the estimates again). A second run skips ("Already seeded"); `--remove` deletes exactly what it created, file included. On 2026-12-03 it left round R000261, voyages V0307E / V0308W, MB-000422 .. MB-000449 in the test DB.

## Estimate form: sheet layout (2026-12-03)
`ManualBookingForm.jsx` (New Estimated Booking, Voyage Details quick actions, edit): the Cargo card switches between **Sheet layout** (default for a new estimate: Comm, Type Normal / Open Top, Volume 20', Volume 40', Tonnage (t), Units / TEU preview) and **Detailed cargo rows** (any container type, rate, DG, VGM per row). Staff choose **Confirm / Prospect** on create (Confirmed / Pending, default Pending); partner users stay Pending. The agent field is the sheet's Customer; an OOG note goes in the remarks.
- `utils/estimateRow.js` `sheetToCargoRows` mirrors the import's `buildCargoLines` and container-type pick (the frontend cannot import backend code): checked identical on all 60 rows of the example sheet. A missing container type is a form error. The request is the normal `POST /bookings/manual` with cargo rows; TEU and totals are still computed by the server. No backend change.
- Edit opens in the sheet layout only when the rows fit it (one 20ft and/or one 40ft row, Dry or Open Top, one commodity, no DG, no rate); otherwise in detailed rows (`cargoRowsToSheet`).

## Discharge list (screen + Excel)
`GET /bookings/discharge-list` and `GET /bookings/export/discharge-list` take `roundId, polId, podId` (required) and `agentId, voyageId` (optional): **every Final Loading booking from that POL to that POD across all voyages of the round**, with its discharge state. Excel (ExcelJS, `Discharge_List_{round}_{POL}-{POD}.xlsx`, `X-Export-Count`): the template columns first (Container Number, Size, Type, POL, POD, Container Status, Carrier, Shipper, Consignee, Commodity, VGM, Hazardous, IMDG, Rate) then Booking Number, Voyage, Agent, Partner, Discharge Status — so the sheet can be re-uploaded with the Discharge import. 404 when empty. UI: the **Discharge List** modal on `/bookings` (round, agent, POL, POD → table + Export).

## Where the data goes next
- Final Loading Layer 2 bookings → `BookingItem` groups → invoices ([06](06-invoices.md)); handling charges per container move ([11](11-accounting.md)).
- Capacity engine ([03](03-rounds-voyages.md)); reports and dashboard revenue ([08](08-reports-dashboard.md)). Reports read the stored `polId/podId` — now the booking's own ports, not the voyage's first/last port.

## Tests and probes
`npm test` includes `voyageMatch.logic.test.js` (10) and `importRules.logic.test.js` (8). `node scripts/audit-probes/bookings-probe.js` (39 checks against a running dev server on the disposable DB: east/west/intermediate, ambiguity, FL-02/03/04, discharge scope, partner label, partner-user isolation). `seed:test-data` creates bookings through the new API shape (intermediate-port bookings, partner labels, partner role + `partner@logistics.com` / `Demo@123456`).
Estimate import: `estimateImport.logic.test.js` (14, incl. the real sheet read twice: ExcelJS shape and browser / SheetJS shape, 60 rows, 468 x 20ft, 137 x 40ft, 742 TEU, 16,876 t), `estimateTemplate.test.js` (4: the template is read by the import, lists, no round, a filled row imports) and `scripts/audit-probes/estimate-import-probe.js` (16 checks, running dev server, sends the sheet in the browser shape, builds and removes `ZE*` fixtures incl. a temporary 40ft Open Top type, partner-user path). Test data for the screens: `scripts/seed-estimate-test-data.js` (see "Estimate test data").
`scripts/audit-probes/vessel-drill-probe.js` (126 checks, read-only, 2026-11-23, section 7 added 2026-12-03: vessel-voyages for both sides x four tabs, vessel row = voyage rows = voyage lists, live voyages only and all listed for Estimated / Operational, roundList, 400/401, partner user): vessel-summary / round-summary for all four tabs x includeClosed (exact vessel set against the DB; vessel row = round rows = list totals = voyage-summary rows), zero rows, filters, paging, 400/401, partner user, export by roundId. Unit tests: `bookingSummary.logic.test.js` (roll-ups incl. `roundList` and `rollupVoyages`, `parseIncludeClosed`, `wantsZeroRows`).

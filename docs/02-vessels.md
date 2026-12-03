# 02 — Vessels

Module `modules/vessels`, route `/vessels`, perm module `vessels`. UI: `/vessels`, `/vessels/new`, `/vessels/[id]`, `/vessels/[id]/edit`. Form follows the proposal §11.2 sections A–D.

## Schema `Vessel`
| Section | Fields |
|---|---|
| A. Identity & specifications (one card in the form: identity + specifications + particulars) | `vesselCode` (unique, upper, ≤20), `vesselName`, `imoNumber` (unique, 7 digits), `flag`, `callSign` (**required**), `capacity` (TEU slot capacity, **required** — the number the capacity engine divides by), `reeferPlugs`, `particularsFileUrl` / `particularsOriginalName` (PDF), plus `dwt`, `builtYear`, `manager`, `loa`, `beam`, `summerDraft`, `grossTonnage`, `netTonnage`, `suezGT`, `suezNT` |
| B. C/P bunker consumption profile (all optional; one card incl. the tank capacities) | `mainEngineFuelType`, `auxEngineFuelType`, `consumptionSeaMtDay`, `consumptionPortIdleMtDay`, `consumptionPortWorkingMtDay`; existing tank capacities `totalBunkerCapacity`, `vlsfoCapacity`, `mdoCapacity`, `fwCapacity` |
| C. Ownership & charter | `ownershipType` ∈ `Owned|Time Charter|Voyage Charter` (**required**), `ownerName`, `ownershipDescription`, **`ownerContacts[]`** (`name` required, `title`, `phone`, `email`), **`charterHistory[]`** (see below), `charterStartDate`/`charterEndDate` (= the latest entry's Delivery / Redelivery date, set by the server; start empty while that entry has no delivery date), and `defaultDailyHireRateMinor` (USD cents; the API takes/returns decimal `defaultDailyHireRate`; **required**; moved into this card 2026-10-27). **For the two charter types the owner / hire rate / contacts / description are kept per Charter Party entry and the vessel fields hold the newest entry's values (2026-12-03, see below); for Owned vessels they are typed on the vessel as before.** |
| D. JV partners | the JV partner matrix (see below) |
| State | `status` ∈ `Active|Inactive|Under Maintenance|Sold`, `notes` |

Responses add derived fields (`vessel.logic.present`): `defaultDailyHireRate`, `redeliveryAlert`, `incompleteFields[]`; the detail response also has `sharesLocked`.

### Charter-party history (2026-10-27)
`charterHistory[]` entry: `charterPartyDate`, `deliveryDate` + `deliveryPriceMinor`, `redeliveryDate` (no redelivery price; USD minor units for the delivery price, the API takes/returns decimal `deliveryPrice`), `addedBy`, `createdAt`. It is an append-only history in practice: the form shows the **latest** entry, **View history** lists all, **Add new charter entry** appends. `PUT /vessels/:id` takes the whole list (entries keep their `_id`; `addedBy` is preserved); the **last** entry sets `charterStartDate`/`charterEndDate`, so the redelivery alert and the required-field rule for charter types keep working (a charter vessel needs at least one entry; redelivery after delivery; prices ≥ 0). Owned vessels send an empty list. `migrate:masterdata` builds one entry from existing charter dates.

### Charter Party holds the contract (2026-12-03, sprint `sprints/vessel-charter-party-2026-12-03-sprint.md`)
Owner decisions: D1 = each entry carries its own Ownership & Charter Contract, Ownership Type stays on the vessel; D2 = the charter start stays empty until a delivery date is entered; D3 = one PDF per entry.
- **Entry fields added:** `ownerName` (≤200), `dailyHireRateMinor` (API decimal `dailyHireRate`), `ownerContacts[]` (same shape as the vessel's, a contact needs a name), `ownershipDescription` (≤500), and the server-owned `contractFileUrl` / `contractOriginalName` (responses add `hasContractFile`). **`deliveryDate` is optional**; `redeliveryDate` stays required; the order check (redelivery after delivery) runs only when both dates exist.
- **Newest entry -> vessel** (`vessel.service` `prepare`, `vessel.logic.contractFromEntry`): when `charterHistory` is sent for a Time / Voyage Charter vessel, the vessel's `ownerName`, `defaultDailyHireRateMinor`, `ownerContacts`, `ownershipDescription` are taken from the newest entry and the body's own values are ignored; a field the newest entry leaves empty keeps the vessel's current value. `charterStartDate` = the newest entry's delivery date or null; `charterEndDate` = its redelivery date. Without `charterHistory` in the body the vessel fields save as before. The list, the detail header, the redelivery alert and the Excel export read the vessel fields, so they show the current contract unchanged.
- **Required fields:** a chartered vessel no longer needs `charterStartDate`; it needs the redelivery date (`charterEndDate`), and the daily hire rate (from its newest entry, or the vessel's existing value).
- **PDF per entry:** `GET /vessels/:id/charter/:entryId/file` (`vessels` read, inline PDF), `POST` same (`vessels` update, multipart field `file`, `pdfUpload('vessels/charter')`: PDF only, magic-byte checked, size limit, refused files are deleted; replacing deletes the old file), `DELETE` same (`vessels` update). Files live in `backend/src/uploads/vessels/charter/` (git-ignored). A body cannot set or change an entry's PDF. A save that drops an entry deletes its PDF after the save; deleting the vessel deletes all its C/P PDFs. **Switching a vessel to Owned sends an empty history, so its entries and their PDFs are removed** (the form warns first).
- **Screens:** card C of the vessel form shows, for chartered vessels, only the Charter Party block (vessel-level owner / hire / contacts / description hidden and not sent). The entry form holds C/P date, Vessel Owner, Delivery Date (no `*`), Delivery Price, Redelivery Date `*`, Daily Hire Rate `*`, Contacts, Description and the PDF; a new entry starts from the newest entry's contract. "Edit current entry" and Edit on any history row; unsaved rows can be removed. PDFs chosen / removed in the form are sent after the vessel save, matched to the saved entries by position (the server keeps the order); a failed file leaves the vessel saved and shows an error. History tables (form and detail page) show Owner, Daily hire, Contacts and a PDF link per entry.
- **Backfill:** `npm run migrate:charter-contract [-- --dry]` copies each chartered vessel's current owner / hire rate / contacts / description into its **newest** entry when that entry has none (older entries stay without; idempotent). Test DB 2026-12-03: 21 filled, a second run 0.
- **Checks:** `npm test` (3 tests in `vessel.logic.test.js`), `scripts/audit-probes/vessel-charter-probe.js` (33 checks, dev server + test DB, temporary `ZCP*`/`ZCQ*` vessels and their files removed). No browser pass yet.

## Routes
| Method | Path | Perm |
|---|---|---|
| GET | `/vessels` (page, limit, search, status) | `vessels` |
| GET | `/vessels/:id/stats` | `vessels` (declared before `/:id`) |
| GET | `/vessels/:id/partners` | `vessels` |
| PUT / DELETE | `/vessels/:id/partners` | `partners:manage` |
| GET / POST / DELETE | `/vessels/:id/particulars` — authenticated PDF download / upload (multipart field `file`, PDF only, magic-byte checked, stored in `uploads/vessels/`) / remove | `vessels` |
| GET / POST / DELETE | `/vessels/:id/charter/:entryId/file` — one C/P PDF per Charter Party entry (2026-12-03): download / upload (field `file`, PDF only, stored in `uploads/vessels/charter/`) / remove | GET `vessels`; POST / DELETE `vessels:update` |
| GET / POST / PUT / DELETE | `/vessels`, `/vessels/:id` | `vessels` |

`POST/PUT /vessels` also accept an optional `shares: [{partnerId, shareBp}]`, validated first and saved **in the same transaction** as the vessel (all or nothing).

## Rules
- Code and IMO uniqueness checked in the service (400) and by unique indexes.
- Required on **every create and update** (judged on the merged record): `vesselName`, `imoNumber`, `callSign`, `capacity`, `ownershipType`, `defaultDailyHireRate`; for the two charter types also the Redelivery date (the Delivery date is optional since 2026-12-03; when both exist, redelivery after delivery). Older vessels missing them show an `incompleteFields` list and must be completed before they can be edited (`npm run migrate:masterdata` prints the report).
- **Redelivery alert:** a chartered vessel whose redelivery date is within 30 days (or past) gets `redeliveryAlert {level:'red', daysLeft, message}`, computed on read, shown in red on the vessel list and detail. No job.
- A vessel can only be on **one Active round** at a time (checked in Round create/update).
- **Delete** refused when the vessel is on a `Planned` or `Active` round, then `DEPENDENTS.vessel` (partner share rows, any round). The particulars file and the Charter Party PDFs are removed with it.
- Updating/creating uses `pickFields(Vessel, data, ['particularsFileUrl','particularsOriginalName'])` — unknown keys and the file fields are not client-writable (the C/P entry PDF fields are dropped by `prepareCharterHistory` and kept from the stored entry).
- Migration: `Chartered` and `Leased` become `Time Charter`.

## Partner shares (`modules/partners/vesselPartner.model.js`, `vesselShares.js`)
`VesselPartner {vesselId, partnerId, shareBp (1–10000)}`; unique `(vesselId, partnerId)`. The form edits shares as a percentage with 2 decimals (basis points underneath) with a live total.
- `PUT /vessels/:id/partners` body `{shares:[{partnerId, shareBp}]}` **replaces the whole set** in one transaction. `vesselShares.validateShares` requires: ≥1 row, no duplicate partner, integer 1–10000 each, total exactly **10000** (`SHARES_NOT_100`). All partners must exist.
- `DELETE /vessels/:id/partners` clears them.
- **Lock** (`assertSharesUnlocked`, `409 VESSEL_SHARES_LOCKED`): PUT and DELETE are refused once **any ledger line exists on one of the vessel's Rounds** (its first accounting entry) or a `Final` PartnerSettlement exists. Open Rounds with no money posted do **not** lock, so shares can be set or fixed before anything is posted (audit F-01). Later changes need the authorised correction process (reopen/reverse).

The shares drive round-close profit sharing — see [11-accounting.md](11-accounting.md).

## Stats (`GET /vessels/:id/stats`, `getVesselStats`)
Detail-page payload, **uncached**: counts of rounds by status, voyages, bookings by status (Layer 1 + Layer 2 merged, Cancelled excluded from headline totals), `totalRevenue` (non-Cancelled L1+L2 freight — note: differs from the reports' Final-Loading-only definition), TEU `capacityUsed/capacityPct` from the active round's peak onboard TEU, top-10 agents by booking count, last 10 rounds/voyages, last 10 tracking entries and `lastPosition`.

## Capacity endpoints (module `capacity`)
`GET /capacity/vessel/:vesselId/active` (perm `vessels`) returns the capacity result for the vessel's Active round — see [03](03-rounds-voyages.md#capacity-engine).

## Related
Rounds reference `vesselId`; tracking entries must match the round's vessel; expenses/settlements pay out per vessel shares; `JvReserveMovement` is per vessel; a Service's `defaultVesselId` points here.

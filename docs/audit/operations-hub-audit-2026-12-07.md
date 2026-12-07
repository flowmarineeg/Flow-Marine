# Audit — Operations vessel hub, History layout, new Tracking, full width (2026-12-07)

Scope: the work of `sprints/operations-vessel-hub-2026-12-07-sprint.md` (Sprints A-F). Method: the `/code-review high` skill over the uncommitted diff, then fixes, then probes. Test DB only, nothing committed, **no browser pass**.

## 1. Code review findings (10) and what was done
| # | Severity | Finding | Result |
|---|---|---|---|
| OH-01 | important | Voyage delete silently hard-deleted its `PortCall` records (breaks the "no cascades" rule) | **Fixed.** `PortCall` is a blocker in `DEPENDENTS.voyage`; the `deleteMany` is gone from `voyage.service`. A round delete still removes its own voyages' port calls (the one allowed cascade), by filtering that blocker out in `round.service`. |
| OH-02 | important | Port call facts keyed by list position (`callIndex`): editing the voyage's port list re-attributed facts to another port | **Fixed.** Records are keyed by `voyageId + legKey` (stable key of the voyage port call); a record whose leg was removed is simply not shown; `portId` is no longer rewritten. Old unique index dropped (collection was empty). |
| OH-03 | important | Operations Rounds tab sent no `lifecycle`, so finished rounds showed but could not be filtered | **Fixed.** `VesselHub` passes `lifecycle || 'current'`. |
| OH-04 | important | Rounds export on the vessel tab ignored the vessel | **Fixed.** `vesselId` sent in the filters and applied in `export.service` rounds branch. |
| OH-05 | important | Tracking permissions inconsistent (UI gated on `update`, API on create/delete; bunker price writable without `vessels:update`) | **Fixed by rule:** every tracking write route needs `tracking:update` (adding or removing an off-hire / delay event is an edit of the port call). The bunker price is a tracking input and needs the same; it is documented, not moved to `vessels:update`. |
| OH-06 | important | The hub was reachable only through `voyages` read | **Fixed (2026-12-07, second pass).** `rbac.anyRead([voyages, rounds, tracking])` on `/voyages/vessel-overview[/:id]`; menu, `/operations`, `/history`, the `/bookings` redirect and the landing fallback use `utils/operationsAccess.js` (any of the three); the Bookings link shows only for users with none of them. Tabs still follow each module's own read permission. Not tested with a custom role (no such role in the test DB); admin path re-probed. |
| OH-07 | nit | The all-voyages list, its Excel export and bulk delete went with `VoyageList.jsx` | **Export fixed (second pass):** an Export button on the vessel Voyages tab (current and history), the export takes `vesselId` (live check: 200 with a workbook per vessel). Bulk delete stays dropped on purpose. |
| OH-08 | nit | Vessel detail "View all" tracking link, and booking pages' return links, lost their query on redirect | **Partly fixed.** Vessel detail link now goes to `/operations/<id>?view=tracking`. The `/bookings` redirect still drops query parameters for staff (back links land on `/operations`). |
| OH-09 | nit | A wait with EOSP but no ATB counted on for ever | **Fixed.** The wait stops at ATB, else ATD last line, else COSP; only then is it "ongoing". 1 new unit test. |
| OH-10 | nit | `cleanSpan` accepted `null` (1970) and absurd spans | **Fixed.** null / empty refused, span over one year refused. 1 new unit test. |

## 2. Verification after the fixes
`npm test` 247/247 (19 new for this work); `tracking-probe` 37/37; `operations-hub-probe` 28/28; `vessel-drill-probe` 126/126 and `history-split-probe` 110/110 (run before the fixes; the fixes touch neither); `rounds-voyages-probe` 64/64; `location-delete-probe` 16/16; `bookings-probe` 45/45; screen-request replay 226/226 (25 vessels, current and history, every tab); frontend eslint 0 errors on touched files (the `no-undef` scan reports only the known PermissionContext error), `next build` exit 0 on the second run. **Not re-run after the fixes:** `e2e-masterdata`, `voyage-details-probe`, `open-items-probe`, the frontend build (the last frontend edits were three small changes: `VesselHub`, `RoundList`, `VesselDetail`; lint clean).

## 3. Known limits (not defects of this change)
- **No browser pass.** The full-width change (no side padding, whole dashboard) is the largest unverified visual change.
- Tracking v1 omits the doc's noon reports, slow-steaming simulator, reefer fuel adder, cost per TEU, deadweight utilisation and overconsumption claim.
- `TrackingHistory` is kept as a read-only legacy model (vessel detail, voyage port strip, export, delete guards read it).
- The Operations list needs `voyages` read (OH-06). Partner users keep the standalone `/bookings`.
- Bunker price and waiting / terminal-delay costs use USD cents and the vessel's master data; a missing input is named on screen, no total without the daily hire.
- `BookingRoundList` and `round-summary` are kept unused (earlier decision).
- Old Excel export limits (search / partner filters ignored) are unchanged.

## 4. Next
Owner browser pass; then commit when told. Second pass checks: `operations-hub-probe` 28/28, eslint 0 errors on touched files, `next build` compiled (exit 0 on the second run).

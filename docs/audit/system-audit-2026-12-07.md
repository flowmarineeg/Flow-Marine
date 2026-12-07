# System audit, 2026-12-07 (code review + e2e run)

Scope: everything built since the last commit (operations vessel hub, tracking port calls, estimate import with agent picker, loading list / Final Loading import, operational columns + overview, import screens split, `DropSelect` over the whole UI). Code review with `/code-review`, fixes the same day, then the full probe run against the dev server + Atlas test DB. Earlier audit of the hub: `operations-hub-audit-2026-12-07.md`.

## Findings of the review and what was done
| # | Where | Finding | Severity | Status |
|---|---|---|---|---|
| CR-01 | `middleware/rbac.js` `anyRead` | ignored the `hidden` flag, so a role with the module hidden but `read` ticked could reach the vessel hub endpoints | important | **fixed**: `hasPermission` now returns false for a hidden module (same as `rbac()`); covers every caller |
| CR-02 | `voyages/voyage.controller.js` | vessel-overview is open to rounds / voyages / tracking readers but returned booking counts | important | **fixed**: `estimatedBookings` / `finalBookings` removed from the response unless the user has `bookings:read` |
| CR-03 | `rounds/round.service.js` `hardDelete` | `mongoose.model('PortCall')` threw `MissingSchemaError` when the model was not loaded | important | **fixed**: model required at the top of the service |
| CR-04 | `bookings/loadingList.logic.js` | every ISO type letter except U / P fell back to Dry (a 22R1 reefer imported as Dry) | nit | **fixed**: only G / V / B / S fall back to Dry, others need a container type with that ISO code; unit test added |
| CR-05 | `portCalls/portCall.service.js` | double submit of a first entry -> duplicate-key 500 | nit | **fixed**: 409 `PORT_CALL_CONFLICT` |
| CR-06 | `voyages/voyageSummary.service.js` | port strip `lastUpdate` used planned times (ETD) too | nit | **fixed**: actual events only |
| CR-07 | `bookingImport.service.js` | a `null` rate is now an error for plain booking rows (only loading-list rows may be blank) | nit | **open, by design**: confirm with the owner |
| CR-08 | `portCall.service.js` | calls are addressed by positional index, stored by `legKey`: an edit of the port list between load and save can hit another port | nit | **open**: send `legKey` from the screen and check it |
| CR-09 | `estimateImport.*` | dead agent-matching code (`buildAgentIndex`, `resolveAgent`, `unknownAgents`, unused `agents` param of the template); a partner user can pick any active agent | nit | **open** |
| CR-10 | round delete | removes recorded port calls (tracking facts) with the round | decision | **open**: decide whether recorded calls should block the delete |

## Probe expectations changed (not a code defect)
`history-split-probe` and `vessel-drill-probe` still expected the old hub rule (a vessel is listed only with an open voyage). The owner's rule since 2026-12-07 (D2) lists every vessel with a current (Planned / Active, not Closed) round, also with no open voyage. The probes now check that rule.

## E2E run (dev server + Atlas test DB, after the fixes)
`npm test` 257/257 · `e2e-masterdata` 136/136 · `history-split-probe` 111/111 · `vessel-drill-probe` 126/126 · `voyage-details-probe` 379/379 · `open-items-probe` 70/70 · `bookings-probe` 45 · `rounds-voyages-probe` 64 · `loading-list-probe` 9 · `estimate-import-probe` 18 · `round-code-probe` 10/10 · `vessel-charter-probe` 33/33 · `bunkers-probe` 44/44 · `voyage-port-calls-probe` 25/25. All 0 failures. Frontend: eslint 0 new errors (only the known `PermissionContext` one), `next build` OK on the second run.

## Not verified
No browser pass for any screen. Highest risk: `DropSelect` (140 selects replaced; hidden native select kept for react-hook-form: check pick + saved value + pre-filled edit forms), sticky tab bar of the vessel hub, loading list import preview with the real file, Tracking tab. `test:int` not run.

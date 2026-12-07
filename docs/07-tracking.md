# 07 — Tracking (rebuilt 2026-12-07)

Source design: `docs/tracking/tracking.md` (owner, Arabic). Plan + results: `sprints/operations-vessel-hub-2026-12-07-sprint.md`.
Module `modules/portCalls` (new), routes `/api/v1/tracking/...`, perm module `tracking`. UI: the **Tracking tab of the vessel page** (`/operations/<vesselId>?view=tracking`; History: `/history/<vesselId>?view=tracking`, view only). The old append-only entry screen and API (`TrackingHistory` list / latest / history / create) were **removed 2026-12-07**.

## What it does
One record per **port call** of a voyage (`PortCall`, unique `voyageId + callIndex`, the position in `Voyage.portCalls`). It stores the facts; **every cost is computed, never stored** (`portCall.logic.js`, pure, unit-tested).
- **14 timestamps** in four phases (pre-arrival, arrival & anchorage, berthing & cargo ops, departure): `etdLastPort, atdLastPort, etaNextPort, eosp, norTendered, etb, pobInbound, atb, opsCommenced, opsCompleted, etdCurrentPort, pobOutbound, atdLastLine, cosp`. The **actual** events must not go backwards (`ATD last port, EOSP, NOR, POB in, ATB, ops start, ops end, POB out, ATD last line, COSP`); ETA / ETB / ETD are plans and are not ordered. A bad order is refused with 400 and the message.
- **Stage** of the call: Not arrived / At Sea / At Anchorage / Alongside / Departed (from the events).
- **Waiting at anchorage** (doc 3a): from EOSP until ATB, or until now while she has not berthed (live ticker; the tab refreshes every minute). `cost = hours/24 x daily hire + hours/24 x idle MT/day x bunker price`, USD minor units (cents), each part rounded once. **Red alert** when she has waited more than 12 h; amber when ETB is more than 12 h after the ETA.
- **Berth stay and crane productivity** (doc 3b): gross = ATD last line - ATB; net = ops completed - ops commenced - deductible delays; BMPH = (discharge + load + shift) / gross. **Terminal delay**: with a terminal SLA (moves/h), delay = gross - moves / SLA (never negative), cost = delay/24 x (daily hire + port working MT/day x price).
- **Off-hire events** (from, to, reason): hours, and the amount to deduct from the hire statement (hours/24 x hire + idle fuel). **Delays** (port stoppages) are listed events; the deductible total is typed in.
- Also stored: arrival / departure ROB (VLSFO, MGO, fresh water), draft fore / aft, remarks.

## Where the numbers come from
Daily hire = `Vessel.defaultDailyHireRateMinor` (newest Charter Party entry). Consumption at sea / idle / port working = the vessel's master data (`consumptionSeaMtDay`, `consumptionPortIdleMtDay`, `consumptionPortWorkingMtDay`). **Bunker price** = `Vessel.bunkerPriceMinorPerMt` (new field, USD cents per MT), typed on the Tracking tab. A missing input is named on the screen ("needs bunker price") and its part stays empty; no total is shown without the hire.

## Routes (`/api/v1/tracking`, perm `tracking`; partner users are refused)
| Method | Path | Notes |
|---|---|---|
| GET | `/vessel/:vesselId?lifecycle=current\|history` | the vessel's open (or finished) voyages with every port call + computed figures, the cost profile, the open alerts |
| PUT | `/vessel/:vesselId/bunker-price` | `{ priceUsdPerMt }` |
| PUT | `/voyage/:voyageId/calls/:callIndex` | only the sent fields change (events, moves, deductibleDelayHours, terminalSlaMph, arrivalRob, departureRob, draft, remarks) |
| POST / DELETE | `/voyage/:voyageId/calls/:callIndex/off-hire[/:spanId]` | `{ from, to, reason }` |
| POST / DELETE | `/voyage/:voyageId/calls/:callIndex/delays[/:spanId]` | same |
Every write checks the round lock (409 `ROUND_CLOSED`) and refuses a Cancelled voyage; writes are audited (`audit('tracking')`).

## Other rules
- Deleting a voyage or a round deletes its `PortCall` records (they are working facts, like unlocked invoice items). A port that has port calls cannot be deleted (`DEPENDENTS.port`).
- If the voyage's port list is edited after a call was recorded, the record moves to the port now at that position and the screen shows "port list changed".
- The voyage port strip (Voyage Details) reads the old tracking entries (legacy, no new ones) **and** the new port calls (Alongside = At Port, At Anchorage = Anchored, Departed).

## Legacy
`TrackingHistory` (`modules/tracking/trackingHistory.model.js`) stays as a **read-only legacy model**: its old rows still feed the vessel detail page (`recentTracking`), the voyage port strip, the Excel export module `tracking` and the delete guards. Nothing writes to it any more.

## Not built (doc ideas, later)
Noon reports, speed vs bunker (slow steaming) simulator, reefer plug fuel adder, cost per TEU / per move, slot vs deadweight utilisation, arrival-report consumption-vs-warranty (overconsumption claim), the dashboard "port call cost summary". The data model has room for them (ROB, sea consumption, moves).

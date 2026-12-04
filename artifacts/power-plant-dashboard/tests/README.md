# Plant-reading regression checks

Run from the workspace root:

```sh
pnpm test:plant-readings
```

Or run separately:

```sh
pnpm --filter @workspace/power-plant-dashboard test:ui
pnpm --filter @workspace/power-plant-dashboard test:api
```

The HTTP suite also checks both date fields on `dashboard`, `plant-dashboard`
and `events`: missing, empty, malformed, impossible and reversed dates must
return JSON 400 errors identifying the invalid field or ordering rule.
Valid single-day and leap-day ranges remain accepted. Event checks compare
an inclusive multi-day range against its individual days, including events
after midnight on the final day, without creating or changing records.

The API checks require the existing **API Server** workflow and its seeded
development database. They make read-only HTTP requests through the shared
proxy (`http://localhost:80/api`). They do not seed, delete, or alter data.
For another running test instance, set `POWER_DASHBOARD_TEST_URL` to its origin.
An unavailable server or missing history fails explicitly; tests never fall
back to mocked API data. Fixed unit checks use 2026-01-21 through 2026-01-23
and 2026-01-31 through 2026-02-02. Aggregation checks also require February
2026 and the fixed year-to-date window ending 2026-06-30. Exact expected dates
and all existing aggregation assertions remain required; missing fixture rows
fail rather than being silently excluded. These checks do not require the
database to be extended every day.

`embedded-events-route.test.ts` is a separate, database-free route suite:

```sh
pnpm --filter @workspace/power-plant-dashboard exec vitest run --config vitest.config.ts tests/embedded-events-route.test.ts
```

It invokes the real portfolio/detail handlers and response schemas with mocked
database results: 64 events for one plant and interleaved events from two other
sites. It checks the distinct 12/50 caps, newest-first identities, plant/country
isolation, and the uncapped portfolio count. Timestamp ties inside results and
across both cutoffs are exercised in opposite storage orders; tied events need
not have an arbitrary secondary ordering. It also invokes `/events` with 620
matching events and interleaved other-site events, checking the default 100,
explicit 1, and maximum 500 limits, newest-first identities, and ties at each
cutoff in both storage orders. No stored history is read or changed.

The UI checks run locally in jsdom without a server. They render the actual
portfolio page and `PlantMetricGroups`, generally mocking only the API hooks with
distinct, stable readings. They use real select interactions for each of the
nine sites, check site values and unit table cells, and switch back to All
plants. They also verify that a country change clears stale plant readings.
This is a DOM interaction check, not a browser layout test.

`events.test.tsx` renders the events page with mocked successful query responses.
It checks exact combined date/severity/country/plant parameters and displayed row
identities for critical, warning and info, country-driven plant resets, clearing
severity to all, and a successful empty result. It uses local fixtures only and
does not read or change seeded data. Run it alone with:

```sh
pnpm --filter @workspace/power-plant-dashboard test -- tests/events.test.tsx
```

`events-search.test.tsx` separately checks case-insensitive searches across plant
names, categories, messages and statuses, including a no-match search while all
three filters remain selected. It asserts exact row identities and unchanged
server query parameters while typing:

```sh
pnpm --filter @workspace/power-plant-dashboard test -- tests/events-search.test.tsx
```

`portfolio-query.test.tsx` additionally runs the generated plant-dashboard hook
with a real, isolated QueryClient and deferred fetch responses. It resolves a
newer date request before an older one, then revisits successful ranges and a
second plant to check cache isolation by plant, start date and end date.
Only the unrelated catalog/portfolio hooks are fixtures; no API server is needed.

`portfolio-rejected-dates-query.test.tsx` keeps both generated dashboard hooks
and their HTTP transport real. It sends blank and reversed manual date ranges,
checks the APIs' 400 responses and blank query parameters, verifies cached
readings and exports stay hidden, then confirms corrected dates load again.

`plant-detail-query.test.tsx` covers the separate detail-page observer and query
options using the generated hook, a real QueryClient and deferred fetch responses.
It changes both dates while a request is pending, resolves the newest response
first, and verifies that a late response cannot replace the selected readings.
Successful cached-range revisits restore their own readings without more fetches.
Only the plant catalog is a fixture; no API server is needed.

`demo-hours.test.ts` runs without a database. It checks the real daily generator's
24-hour unit clocks, synchronized-hour bounds and site sums, then exercises the
selected-period response handler using generated rows. This is separate from the
read-only HTTP tests of existing stored history. A frozen 2026-03-01 clock
preserves full-calendar-year and history-end clipping coverage for both detail
and portfolio routes without requiring new stored rows as time passes. See
`artifacts/api-server/DEMO_DATA.md` for hour semantics and the explicit decision
not to refresh existing seeded records automatically.

## Source and scope

The independent checklist in `plant-requirements.ts` was transcribed from the
uploaded **Power Plant Dashboard Data** document:
`.local/conversation-workspace/files/attached_assets/Power_Plant_Dashboard_Data_1792379900245.docx`.
That upload may not be available in another checkout, so the checklist below
records the requirements used, rather than importing the document at test time
or generating expectations from the implementation.

| Document section | Plant(s) | Technology-specific requirements checked |
| --- | --- | --- |
| 1 | Yugadhanavi | GT01/GT02/ST power, reactive power, generation, status and synchronized hours; auxiliary power/energy, import, auxiliary ratio; HFO/LFO consumption and usable stock |
| 2 | Sobadhanavi | GT/ST power, reactive power, generation, status and synchronized hours; auxiliary power/energy and ratio; GT/boiler LFO consumption, stock; DM water stock/use |
| 3 | Pawandanavi | Individual turbine power/reactive power, generation, status, operating/stopped hours; wind speed/direction; turbines running/available; faults/feeder trips; bearing/gearbox temperature and vibration |
| 4–5 | Assupiniella, Belihuloya | Unit01/Unit02 power/reactive power, generation, status; water level/flow; availability; trips, outage duration, lost energy; bearing/generator temperature |
| 6 | Makari Gad | Individual unit power/reactive power, generation, status/hours; hydro readings above plus net head; generation target and achievement |
| 7–8 | Raj Lanka, Lakdhanavi Bangla | Individual engine power/reactive power, generation, status/hours; availability; fuel consumption/stock/cover; specific fuel consumption and heat rate; trips/outages; exhaust/bearing temperature and lube pressure |
| 9 | Feni Lanka | DG01–DG07 power/reactive power, generation, status/hours; engine/boiler fuel use, HFO/LFO stock and cover; efficiency; trips/outages and contractual outage energy; exhaust/bearing temperature and lube pressure |

All sites check plant power/reactive power, energy/export, auxiliary energy,
import, plant factor, availability, running/available units, target/achievement,
timestamp and data age. Every required metric must have the documented API key,
expected measurement unit, a finite non-null value and simulation provenance.
Every expected generating unit must be present (not merely those returned by
the API), with finite power/energy and status. Unit counts/names that the
document leaves unspecified are locked to the current nine-site demo inventory.

`*-status` is the thermal API's existing **synchronized-hours metric key**;
live running status is checked separately on each `units[]` entry.
Wind/hydro unit power must use kW/kVar rather than thermal/engine MW/MVar.
Zero is valid for a stopped unit or an event count; unit period generation is
checked as nonnegative, with a positive aggregate for each site in this seeded
window. Live status is not used to infer past-period generation.

## Historical aggregation checks

Read-only HTTP checks compare daily, monthly, calendar-year and custom
cross-month selections for all nine plants. Daily observations are the
independent arithmetic baseline, not imports from the server's formulas or
synthetic generator. Portfolio totals reconcile to daily observations, monthly
buckets, every cumulative point, countries and plant summaries. Generation,
export, auxiliary energy and grid import are additive; targets are prorated by
the actual number of calendar days in each covered month.

Per-unit selected-period generation, synchronized/operating hours and stopped
hours must equal the sum of single-day responses, independently of live unit
readings. Both the opening-history and cross-month windows are checked.
Makari Gad achievement uses **generation**; every other plant uses **export**.
This applies to metric groups, plant/current summaries and portfolio/country
achievement (summing each site's appropriate energy basis). Plant factor uses
selected generation divided by capacity × covered days × 24, not today's
factor or an unweighted average of sites.

Requests partially outside demo coverage must retain their requested dates but
only include covered days in history, targets and factor denominators.
Wholly pre-history and wholly future requests have empty trends and zero
selected-period energy/hours/targets, not invented readings. The immutable
history boundary is **2026-01-21**; the upper edge is the running API's UTC
date, so the API and test runner should share a clock. Live readings are
deliberately not asserted empty for historical requests.

`dashboard-period.test.tsx` freezes local calendar dates to verify Today,
month-to-date, year-to-date, rolling and custom windows preserve the user's
requested dates, including partial or unavailable demo history.

These checks do not claim to validate event descriptions, optional finance
calculations, or the physical accuracy of the synthetic telemetry. Update the
checklist from approved requirements when the documented plant inventory changes;
do not copy the API's list of metrics into test expectations.

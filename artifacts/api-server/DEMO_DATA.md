# Simulated daily hours and stored history

These are illustrative demo records, not SCADA/PLC telemetry. The history
boundary remains **2026-01-21**. Normal seeding only generates days from that
boundary through the current UTC day. API simulation labels and unavailable /
partial-period behavior remain in place.

## Daily-hour convention

- A daily unit record represents a 24-hour day, not a live elapsed-day counter.
- Running units get one operating duration rounded to hundredths of an hour and
  bounded to 0–24. Stopped hours are `24 - operatingHours`, rounded to hundredths.
- Standby and maintenance units have 0 operating, 24 stopped and 0 synchronized
  hours. Status is a simplified daily simulation, not a reconstruction of starts
  and stops within the day.
- Thermal and engine synchronized hours are a subset of operating hours (the
  simulated model allows unsynchronized operation). Wind and hydro synchronization
  is not modeled and remains zero; this does not mean they cannot connect to a grid.
- Site operating, stopped and synchronized hours are **sums of unit-hours**,
  not elapsed site clock hours. A site with N units has N × 24 daily unit-hours.
  Site totals use the rounded unit values without a second coarser rounding.
- Selected-period hours sum only the covered daily records. A missing daily row
  must not be repaired by inventing 24 hours or generating telemetry on read.

## Seeded-data refresh decision

**No existing daily records are refreshed by this change. No database reset or
reseed was performed as part of the fix.** Existing history may therefore retain
the previous inconsistent hour values. Read-only historical aggregation tests
continue to check what is actually stored; generator regression tests separately
check the corrected physical relationships on newly generated rows.

Normal `pnpm --filter @workspace/api-server seed:power-dashboard` runs now use
`ON CONFLICT DO NOTHING` for daily records. They fill missing dates in the demo
window but never replace an existing plant/day. Plant metadata and event seeding
retain their existing update behavior. The API never seeds history on read.

To apply corrected hours to an already-populated demo window, a separate,
explicitly approved data refresh is required. Before doing so: identify the exact
demo-only plants/dates, back up those rows, confirm no real telemetry is included,
and agree on the replacement window. Regenerate only that approved window, retain
the original coverage boundary and simulation provenance, and verify unit/site
hour reconciliation and selected-period sums. Do not delete or regenerate all
history as an automatic application startup or migration step. The changed random
draw sequence can also alter other unit telemetry on regenerated days; a refresh
must not be presented as an hours-only repair.

## Daily source lineage

`plant_daily_records.source` is one of `simulated`, `real`, or `unknown`.
The database default is **unknown**, never simulated. Adding the column gives
legacy rows unknown lineage without changing their readings; there is no
automatic historical classification, regeneration, or backfill to simulated.
Apply the additive schema with `pnpm --filter @workspace/db push` before running
the updated server, seed, or audits. A missing source column is a command failure,
not permission to fall back to a broad scan.

The demo generator explicitly supplies `source: "simulated"` on every new daily
row. The existing insert-only seed preserves any conflicting row and its source,
including real and unknown records. The seed is currently the only daily-record
ingestion path; there is no real-telemetry importer. Future trusted importers must
preserve reliable incoming lineage, explicitly mark verified measurements `real`,
and leave absent/unreliable lineage `unknown`. Never derive source from a plant
ID, date, reading values, or an untrusted client assertion. If replacing readings
in an approved import, replace their lineage together, never retain a previous
simulated marker for real data.

Both audits now default to a read-only scan of **only source=simulated rows**.
They also verify source at the pure audit boundary. Unknown, missing and
unrecognized markers are excluded from automatic scopes. Real rows are excluded
even if named in an operator manifest. Reports list excluded requested pairs
without inspecting their telemetry; they cannot become refresh candidates.
An automatic scan with no eligible rows exits 2, not a clean-history success.

Legacy unknown rows remain excluded until an operator confirms the exact
plant/day pairs using seed/import ownership evidence. The optional manifest below
is a read-only confirmation for that audit only: it neither relabels stored rows
nor approves a refresh. There is no automatic provenance rewrite.

## Read-only stored-hour and unit-rating audit

Run the audit before requesting a refresh:

```sh
pnpm --filter @workspace/api-server audit:demo-hours --help
pnpm --filter @workspace/api-server audit:demo-hours
pnpm --filter @workspace/api-server audit:demo-hours --scope /absolute/path/demo-scope.json
```

An optional legacy scope file must explicitly identify **only operator-confirmed simulated
plant/day pairs**, for example:

```json
{
  "provenance": "operator-confirmed-demo-only",
  "records": [
    { "plantId": "yugadhanavi", "day": "2026-01-21" },
    { "plantId": "yugadhanavi", "day": "2026-01-22" }
  ]
}
```

Confirm provenance from seed/import ownership records before creating this file.
Legacy rows default to unknown: a known demo plant ID or
plausible values **cannot** prove a row is simulated. Do not include real or
unconfirmed unknown-source rows; if provenance is uncertain, stop and resolve it first.
The default scan includes only positively marked simulated rows. The command
rejects unknown demo IDs, duplicate pairs, invalid dates, dates before
2026-01-21 and dates after the current UTC day.

With a manifest, the command uses a parameterized exact-pair SELECT; without
one it selects only source-marked simulated rows. Both run inside a repeatable-read,
read-only transaction, then rolls back. It never calls the seed routine or
generates missing days. JSON stdout includes plant names/IDs and dates, per-unit
field evidence, an explicit count of verified versus illustrative unit-rating
comparisons, affected plant/day/date counts, per-rule record counts (which
can overlap), and missing requested pairs separately. It checks finite hour
bounds, 24-hour unit clocks, non-running clocks, synchronization bounds
(including zero for wind/hydro), unit inventory, site-versus-unit totals, unit
active power against its illustrative rating, and unit energy against
illustrative rating × stored operating hours. Stopped units are expected to
have zero power and energy.

Unit MW/MWh thresholds use the documented illustrative ratings above and the
same conservative hundredth-unit floor as daily generation, including for
fractional ratings. Individual operator-provided nameplate documents are not
available in this project, so the separate evidence-backed rating registry is
currently empty. No unit rating is verified: reports explicitly count all
comparisons as illustrative simulator assumptions. Never infer a unit rating
from the confirmed installed plant total. If evidence becomes available, record
the specific unit, rated MW, document and page/section in the separate verified
rating source; only then may its comparisons be labeled verified. Findings are
not fault diagnoses or evidence of an actual equipment fault. Confirm operating
telemetry independently before making operational conclusions. The audit does
not infer row provenance from plant IDs or dates. Only floating-point noise up
to `1e-8` is tolerated, not hundredth-hour or hundredth-unit violations.

`proposedRefresh` is null if no stored violations exist. Otherwise it contains
overall and per-plant date bounds plus **exactRecords**, the precise inconsistent
pairs. Bounds are a planning aid, **not permission to replace intervening good
rows or fill missing dates**. The separate approval, backup, provenance and
post-refresh verification requirements above still apply. In particular, a
refresh may change other telemetry, not just hours.

Exit codes: **0** = all scoped rows exist and pass; **2** = inconsistent or
missing rows require review; **1** = invalid input or command/database failure.
Diagnostics go to stderr and the JSON report goes to stdout, allowing redirection
to an operator-selected report file. No database changes occur for any exit code.

Offline regression checks (no database access):

```sh
pnpm --filter @workspace/power-plant-dashboard exec vitest run --config vitest.config.ts tests/demo-hours-audit.test.ts
```

These cover legacy and corrected fixtures, mixed histories, exact scope
exclusion, bounded proposals, missing rows and read-only query/error handling.

## Power and energy allocation

New daily generation uses **illustrative unit ratings**, not independently
verified equipment nameplates. Confirmed installed plant capacities are unchanged.
The simulator's assumed ratings sum to each site's installed capacity:

| Plant | Assumed unit ratings (MW) |
| --- | --- |
| Yugadhanavi | GT01 112.5, GT02 112.5, ST 75 |
| Sobadhanavi | GT01 230, ST 120 |
| Pawandanavi | 12 × (10 / 12) |
| Assupiniella | 2 × 2 |
| Belihuloya | 2 × 1.1 |
| Makari Gad | 2 × 5 |
| Raj Lanka / Lakdhanavi Bangla | 6 × 8.7 each site |
| Feni Lanka | 7 × (114 / 7) |

Unequal gas/steam ratings are intentional; combined-cycle start sequencing and
steam dependency on gas turbines are not modeled. Each daily row first selects
its running units and rounded operating hours. Plant power is a load fraction of
that running set's rated power; energy uses the same load fraction of its
rating-times-operating-hours budget. Fuel, exports and plant factor derive from
that feasible generation, not from full installed capacity.

Largest-remainder allocation in integer hundredths reconciles each metric to its
plant total, weighted by rated power for MW and rated power × operating hours for
MWh. Each unit budget is floored to hundredths before allocation so rounding never
overloads a unit, including fractional ratings. Thus unit power is at most its
rating, and daily generation is at most rating × its actual operating hours
(and at most rating × 24). Stopped/maintenance units receive zero.
Invalid/missing ratings and infeasible requested totals fail explicitly; the
standalone generator does not silently reduce an impossible requested total.

Power and energy remain daily illustrative metrics, not an intraday load curve.
Sub-hour days remain all-stopped, with zero plant generation, power, fuel
consumption and exports. Auxiliary use and grid imports may remain.
The separate live simulator still uses relative dispatch shares: its plant/unit
power reconciles, but these new per-unit rating limits apply to daily generation
only. Historical and live simulation should not be confused with real telemetry.

This generator correction does not refresh stored records or extend coverage.

## Daily reactive-power convention

New daily `reactivePowerMvar` values represent **gross reactive generation by
units**, not net grid exchange or auxiliary/grid reactive demand. Each running
unit retains its illustrative reactive output derived from active power, rounded
to 0.01 MVar. The plant value is the sum of those stored unit hundredths; standby
and maintenance units contribute zero. All-stopped days therefore have zero
plant reactive generation even when auxiliary consumption or grid imports remain.
Those separate active-power/energy fields do not imply simulated reactive demand.

The obsolete independent plant-reactive random draw is still consumed so this
correction does not shift unrelated generated metrics. This convention applies
to newly generated daily rows only; it neither repairs existing history nor
changes the separate live simulator. No reseed, refresh or coverage expansion
is authorized by this correction.

## Read-only stored reactive-power audit

Run automatically against source-marked simulated rows, or use an exact
operator-confirmed manifest for legacy unknown rows:

```sh
pnpm --filter @workspace/api-server audit:demo-reactive --help
pnpm --filter @workspace/api-server audit:demo-reactive
pnpm --filter @workspace/api-server audit:demo-reactive --scope /absolute/path/demo-scope.json
```

The scope file uses the same exact manifest format and safeguards as the
stored-hours audit above:

```json
{
  "provenance": "operator-confirmed-demo-only",
  "records": [
    { "plantId": "yugadhanavi", "day": "2026-01-21" },
    { "plantId": "yugadhanavi", "day": "2026-01-22" }
  ]
}
```

The command reuses the hours audit's scope validation: its default scan requires
stored simulated lineage and never infers provenance. Explicit scopes reject duplicate pairs and dates
outside the demo history/current UTC day, and selects only exact manifest pairs
in a parameterized repeatable-read, read-only transaction and rolls back. The
JSON report includes plant/day findings, observed plant reactive power, summed
unit reactive power, and missing requested rows. It checks plant versus summed
unit MVar with only `1e-8` floating-point noise tolerance; a hundredth-MVar
mismatch remains reportable. If every stored unit is not running, both plant
and unit reactive generation must be zero. Missing rows are reported, never
generated. The audit never writes, seeds, refreshes, or proposes replacing history.
Exit codes: **0** = eligible rows exist and pass; **1** = invalid input or
command/database failure; **2** = inconsistent, missing, excluded, or no eligible rows require review.
JSON goes to stdout and diagnostics to stderr.

The same exit-code rules apply to both audit commands, including source-excluded
requests and an empty automatic scope.

Source-lineage regression checks (no database access):

```sh
pnpm --filter @workspace/power-plant-dashboard exec vitest run --config vitest.config.ts tests/demo-provenance.test.ts
```

These cover simulated writer markers, the unknown schema default, mixed-source
exclusion at both audit boundaries, exact legacy confirmation without overriding
real rows, empty automatic coverage, and source-filtered read-only queries and
rollback on failure.

Offline regression checks (no database access):

```sh
pnpm --filter @workspace/power-plant-dashboard exec vitest run --config vitest.config.ts tests/demo-reactive-audit.test.ts
```

These cover corrected generated fixtures, legacy independent plant totals,
all-stopped reactive output, hundredth-MVar precision, exact-scope exclusion,
missing rows, and read-only query/rollback behavior.

## Regression checks

`pnpm --filter @workspace/power-plant-dashboard exec vitest run --config vitest.config.ts tests/demo-allocation.test.ts`
independently exercises the generator across all sites over a year, rounding
residuals, single/multiple running units, tiny/zero totals, standby/maintenance,
all-stopped days, determinism and invalid allocations without database access.
An independent ratings fixture checks unit MW against its rating and daily MWh
against rating × operating hours, as well as aggregate running-set limits.
Exact-capacity gas-only/steam-only cases, infeasible requests, fractional-rating
rounding residuals and invalid ratings/hours are covered separately.
It also checks live readings across hourly dispatch changes for every site.
Daily checks also reconcile plant/unit reactive power at hundredth-MVar precision
across all sites, including partial and single-unit dispatch, standby/maintenance,
and explicit sub-hour and full-shutdown dates.
The selected-period response checks verify displayed live unit power (including
kW conversion) against plant power, and unit period energy against plant energy.

`pnpm --filter @workspace/power-plant-dashboard exec vitest run --config vitest.config.ts tests/demo-hours.test.ts`
checks the actual generator for every site over a year, explicit stopped /
maintenance units and the 24-hour clamp. It also invokes the actual selected-period
route with generated database results to verify unit metrics, site totals,
cross-month/month windows, partial/empty coverage and simulation labels, without
touching a database. A seed-write check locks daily conflicts to insert-only.

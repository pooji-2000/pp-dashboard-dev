import { useCallback, useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { useGetPlantEvents, useGetPlants } from '@workspace/api-client-react';
import type { Country, EventSeverity } from '@workspace/api-client-react';
import { DateRangeControls, EmptyHistory, PageActions, SectionEyebrow, StatusPill } from '@/components/dashboard-shell';
import { csvDownload, dateIsBeforeSeed, formatDate, formatNumber, usePeriod } from '@/lib/dashboard';

const severities = ['', 'critical', 'warning', 'info'] as const;

export default function EventsPage() {
  const period = usePeriod();
  const [country, setCountry] = useState('');
  const [plantId, setPlantId] = useState('');
  const [severity, setSeverity] = useState('');
  const [search, setSearch] = useState('');
  const plantsQuery = useGetPlants();
  const eventParams = useMemo(() => ({ startDate: period.startDate, endDate: period.endDate, limit: 500, ...(country ? { country: country as Country } : {}), ...(plantId ? { plantId } : {}), ...(severity ? { severity: severity as EventSeverity } : {}) }), [period.startDate, period.endDate, country, plantId, severity]);
  const query = useGetPlantEvents(eventParams);
  const busy = query.isLoading || query.isFetching;
  const refresh = useCallback(() => { void query.refetch(); void plantsQuery.refetch(); }, [query.refetch, plantsQuery.refetch]);
  const dataAvailable = !query.isError && query.data !== undefined;
  const events = query.isError ? [] : query.data ?? [];
  const filtered = events.filter((event) => `${event.plantName} ${event.category} ${event.message} ${event.status}`.toLowerCase().includes(search.toLowerCase()));
  const noHistory = dateIsBeforeSeed(period.startDate, period.endDate);
  const counts = useMemo(() => ({
    total: events.length,
    critical: events.filter((event) => event.severity === 'critical').length,
    active: events.filter((event) => event.status === 'active').length,
    lost: events.reduce((total, event) => total + event.lostEnergyMWh, 0),
  }), [events]);

  return <div className="rise-in space-y-7">
    <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-start"><div><SectionEyebrow>Reliability / 03</SectionEyebrow><h1 className="font-display text-[38px] leading-none tracking-[-.035em] sm:text-[44px]">Event <em className="text-primary">History.</em></h1><p className="mt-3 max-w-xl text-[13px] text-muted-foreground">Trips, faults, outages and planned maintenance across the generation fleet.</p><div className="mt-4 inline-flex rounded-full border border-sky-400/45 bg-sky-100 px-2.5 py-1 text-[9px] font-extrabold tracking-[.08em] text-sky-800 dark:bg-sky-950 dark:text-sky-200">SIMULATED EVENT HISTORY · DEMO ONLY</div></div><PageActions onRefresh={refresh} busy={busy} /></div>
    <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card/65 p-4 xl:flex-row xl:items-end">
      <DateRangeControls {...period} />
      <div className="flex flex-wrap gap-2">
        <label className="w-[155px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Country</span><select value={country} onChange={(event) => { setCountry(event.target.value); setPlantId(''); }} data-testid="select-event-country" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs"><option value="">All countries</option>{['Sri Lanka', 'Nepal', 'Bangladesh'].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="w-[190px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Plant</span><select value={plantId} onChange={(event) => setPlantId(event.target.value)} data-testid="select-event-plant" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs"><option value="">All plants</option>{(plantsQuery.data ?? []).filter((plant) => !country || plant.country === country).map((plant) => <option key={plant.id} value={plant.id}>{plant.name}</option>)}</select></label>
        <label className="w-[130px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Severity</span><select value={severity} onChange={(event) => setSeverity(event.target.value)} data-testid="select-event-severity" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs">{severities.map((value) => <option key={value} value={value}>{value ? `${value[0].toUpperCase()}${value.slice(1)}` : 'All severity'}</option>)}</select></label>
      </div>
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[['Events recorded', String(counts.total), 'selected range'], ['Critical events', String(counts.critical), 'priority review'], ['Currently active', String(counts.active), 'not yet resolved'], ['Lost energy', `${formatNumber(counts.lost)} MWh`, 'estimated · simulated']].map(([label, value, note]) => <div key={label} className="rounded-xl border border-border bg-card p-4"><p className="text-[10px] font-extrabold uppercase tracking-[.12em] text-muted-foreground">{label}</p><p className="mt-3 font-data text-2xl">{dataAvailable ? value : '—'}</p><p className="mt-1 text-[10px] text-muted-foreground">{query.isError ? 'unavailable' : note}</p></div>)}
    </div>
    {query.isError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5"><p className="font-semibold">Event history is unavailable.</p><p className="mt-1 text-xs text-muted-foreground">Previous results and CSV downloads are hidden until a refresh succeeds.</p><button onClick={refresh} disabled={busy} className="mt-3 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50">Retry</button></div>}
    {noHistory ? <EmptyHistory title="No events before the demo history" /> : <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-col justify-between gap-3 border-b border-border/70 px-5 py-4 md:flex-row md:items-center"><div><SectionEyebrow>Fleet record</SectionEyebrow><h2 className="text-[14px] font-extrabold">Operational events <span className="ml-1 font-data text-[10px] font-medium text-muted-foreground">({dataAvailable ? filtered.length : '—'})</span></h2></div><div className="flex items-center gap-2">
        <label className="relative block w-full md:w-[260px]"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search plant, event, message…" data-testid="input-event-search" className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-[11px] outline-none focus:border-primary" /></label>
        <button onClick={() => { if (dataAvailable) csvDownload('ltl-event-history.csv', filtered); }} disabled={!dataAvailable} aria-label="Export event history as CSV" title="Export event history as CSV" className="icon-button disabled:cursor-not-allowed disabled:opacity-50"><Download size={14} /></button>
      </div></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-muted/50 text-[9px] font-bold uppercase tracking-[.11em] text-muted-foreground"><tr>{['Time', 'Plant', 'Event / description', 'Severity', 'Duration', 'Lost energy', 'Status'].map((heading) => <th key={heading} className="px-4 py-3">{heading}</th>)}</tr></thead><tbody className="divide-y divide-border/70">{busy && !query.data ? Array.from({ length: 6 }, (_, index) => <tr key={index}><td colSpan={7} className="px-4 py-3"><div className="h-5 animate-pulse rounded bg-muted" /></td></tr>) : filtered.map((event) => <tr key={event.id} data-testid={`row-event-${event.id}`} className="hover:bg-muted/35"><td className="whitespace-nowrap px-4 py-3 font-data text-[10px]">{formatDate(event.occurredAt, { month: 'short', day: 'numeric', year: 'numeric' })}<span className="mt-1 block text-muted-foreground">{new Date(event.occurredAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span></td><td className="px-4 py-3"><span className="font-bold">{event.plantName}</span><span className="mt-1 block text-[10px] text-muted-foreground">{event.country}</span></td><td className="max-w-[390px] px-4 py-3"><span className="font-bold">{event.category}</span><p className="mt-1 leading-relaxed text-[10px] text-muted-foreground">{event.message}</p></td><td className="px-4 py-3"><StatusPill status={event.severity} /></td><td className="px-4 py-3 font-data">{formatNumber(event.durationHours)} h</td><td className="px-4 py-3 font-data">{formatNumber(event.lostEnergyMWh)} MWh</td><td className="px-4 py-3"><StatusPill status={event.status} /></td></tr>)}
      {query.isError && <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">Event records unavailable. Retry to load current results.</td></tr>}
      {!busy && dataAvailable && !filtered.length && <tr><td colSpan={7} className="p-8 text-center"><p className="font-display text-lg">Nothing found.</p><p className="mt-1 text-xs text-muted-foreground">Try another search or clear one of the filters.</p><button onClick={() => { setSearch(''); setCountry(''); setPlantId(''); setSeverity(''); }} className="mt-3 text-[10px] font-bold text-primary underline">Clear filters</button></td></tr>}</tbody></table></div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-5 py-3 text-[9px] text-muted-foreground"><span>Outage time and lost-energy amounts are estimates from synthetic demo history.</span><span>{dataAvailable ? `${filtered.length} records shown` : 'Record count unavailable'}</span></div>
    </section>}
    <div className="text-[9px] uppercase tracking-[.14em] text-muted-foreground">Synthetic demo history begins 21 Jan 2026 · All readings are simulated</div>
  </div>;
}

import { CaseSafeText } from '@/components/reading-label';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import {
  Activity, AlertTriangle, ArrowDownToLine, Check, ChevronDown, Command,
  Moon, Printer, RefreshCw, Sun, Zap,
} from 'lucide-react';
import { ltlHoldingsLogo } from '@/lib/plant-logos';

type ShellContextValue = { isDark: boolean };
const ShellContext = createContext<ShellContextValue>({ isDark: false });
export const useDashboardTheme = () => useContext(ShellContext);

const intervals = [
  { label: '5 minutes', value: 5 * 60_000 },
  { label: '15 minutes', value: 15 * 60_000 },
  { label: '1 hour', value: 60 * 60_000 },
];

export function DashboardShell({ children }: { children: ReactNode }) {
  const [isDark, setIsDark] = useState(() => localStorage.getItem('ltl-theme') === 'dark');
  const [location] = useLocation();
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('ltl-theme', isDark ? 'dark' : 'light');
  }, [isDark]);
  const isGrid = location.startsWith('/grid');
  const nav = [
    { href: '/', label: 'Portfolio', icon: Activity },
    { href: '/grid', label: 'Grid Curves', icon: Zap },
    { href: '/events', label: 'Event log', icon: AlertTriangle },
  ];
  return (
    <ShellContext.Provider value={{ isDark }}>
      <div className="dashboard-grain min-h-[100dvh] bg-background text-foreground">
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-[236px] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex print:hidden">
            <div className="flex h-[82px] flex-col justify-center gap-1.5 border-b border-sidebar-border px-5">
              <img src={ltlHoldingsLogo} alt="LTL Holdings — Local Engineering, at its Global best" className="h-[42px] w-full rounded bg-white object-contain px-1" />
              <div className="text-[9px] uppercase tracking-[.16em] text-sidebar-foreground/50">Generation portfolio</div>
          </div>
          <div className="px-4 pt-8">
            <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[.18em] text-sidebar-foreground/40">Workspace</p>
            <nav className="space-y-1">
              {nav.map(({ href, label, icon: Icon }) => {
                const active = href === '/' ? location === '/' || location.startsWith('/plant/') : location.startsWith(href);
                return (
                  <Link key={href} href={href} data-testid={`nav-${label.toLowerCase().replace(' ', '-')}`} className={`flex h-11 items-center gap-3 rounded-lg px-3 text-[13px] font-semibold transition-colors ${active ? 'bg-sidebar-primary/15 text-sidebar-primary' : 'text-sidebar-foreground/65 hover:bg-white/[.06] hover:text-sidebar-foreground'}`}>
                    <Icon size={17} strokeWidth={1.8} />{label}
                    {label === 'Portfolio' && <span className="ml-auto size-1.5 rounded-full bg-sidebar-primary" />}
                  </Link>
                );
              })}
            </nav>
          </div>
          <div className="mt-auto p-4">
            <div className="rounded-xl border border-sidebar-border bg-white/[.035] p-4">
              <div className="flex items-center gap-2 text-[11px] font-bold text-sidebar-primary"><span className="status-pulse size-1.5 rounded-full bg-sidebar-primary" /> {isGrid ? 'PUBLIC GRID DATA' : 'DEMO ENVIRONMENT'}</div>
              <p className="mt-2 text-[11px] leading-relaxed text-sidebar-foreground/55">{isGrid ? 'This tab shows PUCSL generation and estimated costs. Plant telemetry elsewhere stays simulated.' : 'All live-style values are simulated. No SCADA or PLC connection.'}</p>
              <div className="mt-3 border-t border-sidebar-border pt-3 font-data text-[10px] text-sidebar-foreground/35">{isGrid ? 'SRI LANKA · PUBLIC SOURCES' : 'HISTORY FROM 21 JAN 2026'}</div>
            </div>
            <div className="mt-4 flex items-center justify-between px-1 text-[10px] text-sidebar-foreground/35"><span>LTL OPERATIONS</span><span>v1.0</span></div>
          </div>
        </aside>
        <div className="lg:pl-[236px]">
          <header className="sticky top-0 z-20 flex h-[64px] items-center justify-between border-b border-border/80 bg-background/90 px-4 backdrop-blur-xl sm:px-7 lg:px-10 print:hidden">
            <div className="flex items-center gap-3">
              <img src={ltlHoldingsLogo} alt="LTL Holdings" className="h-7 w-[72px] rounded bg-white object-contain px-1 lg:hidden" />
              <span className="text-[11px] font-bold uppercase tracking-[.13em] text-muted-foreground">Operations intelligence</span>
              <span className="hidden text-muted-foreground/40 sm:inline">/</span>
              <span className="hidden text-[12px] font-semibold sm:inline">{location.startsWith('/plant') ? 'Plant detail' : location === '/events' ? 'Event History' : isGrid ? 'Grid Curves' : 'Portfolio overview'}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="hidden items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-[10px] font-bold uppercase tracking-[.08em] text-muted-foreground sm:flex">
                <span className="size-1.5 rounded-full bg-[#168cff]" /> {isGrid ? 'Official public data' : 'Simulated data'}
              </div>
              <button onClick={() => window.print()} aria-label="Export as PDF" data-testid="button-export-pdf" className="top-icon"><Printer size={15} /></button>
              <button onClick={() => setIsDark((value) => !value)} aria-label="Toggle dark mode" data-testid="button-theme-toggle" className="top-icon">{isDark ? <Sun size={15} /> : <Moon size={15} />}</button>
            </div>
          </header>
          <div className="lg:hidden border-b border-border bg-sidebar px-4 py-2.5 text-sidebar-foreground print:hidden">
            <div className="flex gap-2">{nav.map(({ href, label }) => <Link key={href} href={href} className={`rounded-md px-3 py-1.5 text-xs ${location === href ? 'bg-sidebar-primary/20 text-sidebar-primary' : 'text-sidebar-foreground/60'}`}>{label}</Link>)}</div>
          </div>
          <main className="mx-auto max-w-[1600px] px-4 pb-12 pt-7 sm:px-7 lg:px-10 lg:pt-9">{children}</main>
        </div>
      </div>
    </ShellContext.Provider>
  );
}

export function PageActions({ onRefresh, busy }: { onRefresh: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [interval, setIntervalValue] = useState(intervals[0].value);
  const dropdownRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (event: MouseEvent) => { if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(onRefresh, Math.max(interval, 5 * 60_000));
    return () => window.clearInterval(timer);
  }, [enabled, interval, onRefresh]);
  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <div className="flex items-center gap-2">
        <div className="relative" ref={dropdownRef}>
          <div className="flex h-9 overflow-hidden rounded-lg border border-border bg-card">
            <button onClick={onRefresh} disabled={busy} data-testid="button-refresh" className="flex items-center gap-2 px-3 text-[12px] font-bold text-foreground transition-colors hover:bg-muted disabled:opacity-50"><RefreshCw size={14} className={busy ? 'animate-spin' : ''} />Refresh</button>
            <div className="my-2 w-px bg-border" />
            <button onClick={() => setOpen((value) => !value)} aria-label="Auto-refresh options" data-testid="button-refresh-options" className="px-2.5 text-muted-foreground hover:bg-muted"><ChevronDown size={14} /></button>
          </div>
          {open && <div className="absolute right-0 top-11 z-40 w-60 rounded-xl border border-border bg-card p-3 shadow-xl">
            <div className="mb-3 flex items-center justify-between"><div><p className="text-xs font-bold">Auto-refresh</p><p className="mt-0.5 text-[10px] text-muted-foreground">Off by default · minimum 5 min</p></div><button onClick={() => setEnabled((value) => !value)} aria-pressed={enabled} className={`relative h-5 w-9 rounded-full transition-colors ${enabled ? 'bg-primary' : 'bg-muted-foreground/30'}`}><span className={`absolute top-0.5 size-4 rounded-full bg-white transition-transform ${enabled ? 'translate-x-4' : 'translate-x-0.5'}`} /></button></div>
            {intervals.map((choice) => <button key={choice.value} onClick={() => { setIntervalValue(choice.value); setEnabled(true); setOpen(false); }} className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{choice.label}{interval === choice.value && enabled ? <Check size={13} className="text-primary" /> : null}</button>)}
          </div>}
        </div>
        <button onClick={() => window.print()} aria-label="Print or save PDF" data-testid="button-print" className="top-icon"><Printer size={15} /></button>
      </div>
      <p className="text-[10px] text-muted-foreground">{enabled ? `Auto-refresh on · every ${intervals.find((item) => item.value === interval)?.label}` : 'Auto-refresh off'}</p>
    </div>
  );
}

export function CsvButton({ onClick, label = 'Download chart data as CSV' }: { onClick: () => void; label?: string }) {
  return <button onClick={onClick} aria-label={label} title={label} className="icon-button print:hidden"><ArrowDownToLine size={14} /></button>;
}

export function SectionEyebrow({ children }: { children: ReactNode }) {
  return <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[.18em] text-primary">{typeof children === 'string' ? <CaseSafeText text={children} /> : children}</p>;
}

export function BrandMark() {
  return <div className="flex items-center gap-2 text-xs font-bold"><Command size={14} /> LTL Holdings</div>;
}

export function DateRangeControls({ startDate, endDate, setStartDate, setEndDate, applyDays, applyPreset }: {
  startDate: string; endDate: string; setStartDate: (value: string) => void; setEndDate: (value: string) => void; applyDays: (days: number) => void; applyPreset: (preset: 'today' | 'month' | 'year') => void;
}) {
  return <div className="flex flex-wrap items-end gap-2.5">
    <label className="block w-[145px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">From</span><input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} data-testid="input-date-from" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs outline-none focus:border-primary" /></label>
    <label className="block w-[145px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">To</span><input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} data-testid="input-date-to" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs outline-none focus:border-primary" /></label>
    <div className="flex h-9 items-center gap-0.5 rounded-lg border border-border bg-card p-1">
      {([['Today', 'today'], ['MTD', 'month'], ['YTD', 'year']] as const).map(([label, preset]) => <button key={preset} onClick={() => applyPreset(preset)} data-testid={`button-period-${preset}`} className="h-full rounded-md px-2 text-[10px] font-bold text-muted-foreground hover:bg-muted hover:text-foreground">{label}</button>)}
      {[7, 30, 90].map((days) => <button key={days} onClick={() => applyDays(days)} data-testid={`button-period-${days}`} className="h-full rounded-md px-2 text-[10px] font-bold text-muted-foreground hover:bg-muted hover:text-foreground">{days}D</button>)}
    </div>
  </div>;
}

export function StatusPill({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const classes = normalized === 'running' || normalized === 'resolved' ? 'bg-primary/10 text-primary' : normalized === 'standby' || normalized === 'planned' ? 'bg-[#f4e8d5] text-[#93652e] dark:bg-[#4a3c29] dark:text-[#e2bd83]' : normalized === 'maintenance' || normalized === 'warning' ? 'bg-[#f6ead5] text-[#a16b22] dark:bg-[#493a27] dark:text-[#e3bd7b]' : 'bg-destructive/10 text-destructive';
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${classes}`}><span className="size-1.5 rounded-full bg-current" />{status}</span>;
}

export function LoadingBlocks({ count = 4 }: { count?: number }) {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: count }, (_, index) => <div key={index} className="h-[118px] animate-pulse rounded-xl border border-border bg-card p-4"><div className="h-2.5 w-20 rounded bg-muted" /><div className="mt-5 h-7 w-28 rounded bg-muted" /><div className="mt-3 h-2 w-14 rounded bg-muted" /></div>)}</div>;
}

export function EmptyHistory({ title = 'No history in this window', message }: { title?: string; message?: string }) {
  return <div className="flex min-h-[250px] flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 text-center"><div className="mb-4 flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground"><Activity size={20} /></div><h3 className="font-display text-xl">{title}</h3><p className="mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">{message ?? `Synthetic demo history begins ${new Date('2026-01-21T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Choose a date on or after that date to view recorded demo metrics.`}</p></div>;
}

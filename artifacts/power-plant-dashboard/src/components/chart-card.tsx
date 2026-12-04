import type { ReactNode } from 'react';
import { CsvButton, useDashboardTheme } from '@/components/dashboard-shell';
import { csvDownload } from '@/lib/dashboard';
import { CaseSafeText, ReadingLabel } from '@/components/reading-label';

export function ChartCard({ title, eyebrow, description, data, filename, children, live = false }: {
  title: string;
  eyebrow?: string;
  description?: string;
  data: object[];
  filename: string;
  children: ReactNode;
  live?: boolean;
}) {
  const { isDark } = useDashboardTheme();
  return <section className="overflow-hidden rounded-xl border border-border bg-card">
    <div className="flex min-h-[72px] items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
      <div><p className="text-[10px] font-bold uppercase tracking-[.14em] text-muted-foreground"><CaseSafeText text={eyebrow ?? 'Performance'} /></p><h2 className="mt-1 text-[13px] font-extrabold tracking-[-.02em]"><ReadingLabel label={title} live={live} /></h2>{description && <p className="mt-1 text-[10px] text-muted-foreground">{description}</p>}</div>
      <CsvButton label={`Export ${title} as CSV`} onClick={() => csvDownload(filename, data)} />
    </div>
    <div className={`p-4 pt-5 ${isDark ? 'chart-dark' : ''}`}>{children}</div>
  </section>;
}

export function ChartEmpty({ children = 'No chart data for this date range' }: { children?: ReactNode }) {
  return <div className="flex h-[250px] items-center justify-center text-center text-xs text-muted-foreground">{children}</div>;
}

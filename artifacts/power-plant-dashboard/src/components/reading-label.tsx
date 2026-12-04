const currentMetricKeys = new Set([
  'active-power', 'reactive-power', 'auxiliary-power', 'grid-import-power',
  'units-running-now', 'units-available', 'turbines-running', 'turbines-available',
  'wind-speed', 'wind-direction', 'water-level', 'water-flow', 'net-head',
  'generation-today', 'hfo-stock', 'lfo-stock', 'dm-water-stock',
]);

export function isLiveMetric(key: string) {
  return currentMetricKeys.has(key) || key.endsWith('-live') || /-(?:power|reactive|bearing|temperature|vibration|lube)$/.test(key);
}

const prefixLiveMetricKeys = new Set(['hfo-stock', 'lfo-stock', 'dm-water-stock']);

export function isLivePrefixMetric(key: string) {
  return prefixLiveMetricKeys.has(key);
}

const latestMetricKeys = new Set([
  'fuel-cover', 'fuel-stock', 'boiler-fuel-stock',
]);

export function isLatestMetric(key: string) {
  return latestMetricKeys.has(key);
}

const periodMetricKeys = new Set([
  'auxiliary-energy', 'auxiliary-ratio', 'grid-import', 'plant-factor', 'availability',
  'monthly-target', 'target-achievement', 'hfo-use', 'lfo-use', 'gt-lfo-use',
  'boiler-lfo-use', 'specific-fuel', 'heat-rate', 'dm-water-use', 'faults',
  'feeder-trips', 'trips', 'outage-duration', 'lost-energy', 'engine-fuel-use',
  'boiler-fuel-use', 'fuel-use', 'contractual-outage-energy',
]);

export function isPeriodMetric(key: string) {
  return periodMetricKeys.has(key) || key.endsWith('-period') || /-(?:generation|hours|stopped|exhaust|status)$/.test(key);
}

// Uppercase headings would otherwise turn units such as MWh into "MWH".
const unitPattern = /(\bkJ\/kWh\b|\bkg\/MWh\b|\b[kMG]Wh\b|\b[kM]VA?r\b|\b[kM]var\b|\b[kM]W\b|m³|\bm3\b|(?<=· )h\b|(?<=· )min\b|(?<=· )bar\b)/;

export function CaseSafeText({ text }: { text: string }) {
  const parts = text.split(new RegExp(unitPattern.source, 'g'));
  if (parts.length === 1) return <>{text}</>;
  return <>{parts.map((part, index) => index % 2 === 1
    ? <span key={index} className="normal-case">{part}</span>
    : part)}</>;
}

export function ReadingLabel({
  label,
  live = false,
  livePrefix = false,
  period = false,
  latest = false,
}: {
  label: string;
  live?: boolean;
  livePrefix?: boolean;
  period?: boolean;
  latest?: boolean;
}) {
  const hasSelectedPeriod = !live && (period || /\bselected[- ]period\b/i.test(label));
  const targetLabel = /\btarget\b/i.test(label);
  const selectedPeriod = hasSelectedPeriod && !targetLabel;
  const cleanLabel = (live
    ? label.replace(/\blive(?:-style)?\b/gi, '')
    : hasSelectedPeriod
      ? label.replace(/\s*[.·|]?\s*selected[- ]period\b/gi, '').replace(/\s*[.·|]\s*period\s*$/i, '')
      : label).replace(/^\s*[.·|]\s*|\s*[.·|]\s*$/g, '').trim();
  return <>{live
    ? livePrefix
      ? <><span className="whitespace-nowrap font-bold normal-case tracking-normal text-red-600 dark:text-red-400">Live</span> . <CaseSafeText text={cleanLabel} /></>
      : <><CaseSafeText text={cleanLabel} /> . <span className="whitespace-nowrap font-bold normal-case tracking-normal text-red-600 dark:text-red-400">Live</span></>
    : <CaseSafeText text={cleanLabel} />}{live
    ? null
    : selectedPeriod
      ? <span className="normal-case tracking-normal"> . selected period</span>
      : latest ? <span className="normal-case tracking-normal text-muted-foreground"> . latest</span> : null}</>;
}

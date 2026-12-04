import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { isLiveMetric, isLivePrefixMetric, isPeriodMetric, ReadingLabel } from '../src/components/reading-label';

afterEach(cleanup);

describe('current reading labels', () => {
  it.each(['Auxiliary power · live', 'Live auxiliary power', 'Auxiliary power Live Live'])('shows one red suffix without repeated wording: %s', (label) => {
    const { container } = render(<ReadingLabel label={label} live />);
    expect(screen.getAllByText('Live')).toHaveLength(1);
    expect(screen.getByText('Live').className).toContain('text-red-600');
    expect(container.textContent?.toLowerCase()).toBe('auxiliary power . live');
    expect(container.textContent?.match(/live/gi)).toHaveLength(1);
  });

  it.each(['Grid export', 'Grid export · selected period', 'Grid export · period'])('adds one selected-period suffix: %s', (label) => {
    const { container } = render(<ReadingLabel label={label} period />);
    expect(container.textContent).toBe('Grid export . selected period');
    expect(screen.queryByText('Live')).toBeNull();
    expect(container.querySelector('.text-red-600')).toBeNull();
  });

  it.each(['Target', 'Target · selected period', 'Target achievement'])('omits the selected-period suffix from target labels: %s', (label) => {
    const { container } = render(<ReadingLabel label={label} period />);
    expect(container.textContent).toBe(label.replace(/\s*[·.]?\s*selected period/i, ''));
  });

  it('only identifies values that depend on the date range as selected-period data', () => {
    for (const key of ['hfo-use', 'heat-rate', 'trips', 'auxiliary-ratio', 'generation-period', 'GT01-status', 'DG01-exhaust']) {
      expect(isPeriodMetric(key)).toBe(true);
    }
    for (const key of ['active-power', 'water-flow', 'hfo-stock', 'generation-today', 'fuel-cover']) {
      expect(isPeriodMetric(key)).toBe(false);
    }
  });

  it('does not mark historical data as current', () => {
    render(<ReadingLabel label="Generation · selected period" />);
    expect(screen.queryByText('Live')).toBeNull();
    for (const key of ['generation-period', 'bearing-temperature-period', 'wind-speed-period', 'DG01-exhaust']) {
      expect(isLiveMetric(key)).toBe(false);
    }
    for (const key of ['active-power', 'auxiliary-power', 'water-flow', 'wind-direction', 'GT01-power', 'bearing-temperature-live']) {
      expect(isLiveMetric(key)).toBe(true);
    }
  });

  it('marks stock readings as live before their labels', () => {
    for (const key of ['hfo-stock', 'lfo-stock', 'dm-water-stock']) {
      expect(isLiveMetric(key)).toBe(true);
      expect(isLivePrefixMetric(key)).toBe(true);
    }
    const { container } = render(<ReadingLabel label="Usable HFO stock" live livePrefix />);
    expect(container.textContent).toBe('Live . Usable HFO stock');
    expect(screen.getByText('Live').className).toContain('text-red-600');
  });
});

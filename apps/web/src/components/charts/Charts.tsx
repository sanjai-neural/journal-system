import React, { useId, useState } from 'react';
import { Table2, BarChart3 } from 'lucide-react';
import { Button, DataTable, Td, Th } from '../ui/index.js';

/**
 * Plain-HTML charts following the project's data-viz rules: one series hue, bars at most 24 px thick with a rounded
 * data end and a square baseline, the value written at the bar tip, hairline grid, text in text colours (never the
 * series colour), a hover tooltip, and a table view of the same numbers for everyone who prefers or needs it.
 */
export interface ChartDatum {
  label: string;
  /** null = no data: the row says so in words instead of drawing a zero-length bar. */
  value: number | null;
  /** The value as written next to the bar. */
  display: string;
  /** Extra line for the tooltip. */
  detail?: string;
}

export interface TableView {
  caption: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

interface TipState {
  x: number;
  y: number;
  text: string;
}

const useTip = () => {
  const [tip, setTip] = useState<TipState | null>(null);
  const show = (text: string) => (e: React.MouseEvent<HTMLElement>) => {
    const box = e.currentTarget.closest('[data-chart-root]')?.getBoundingClientRect();
    if (box) setTip({ x: e.clientX - box.left, y: e.clientY - box.top, text });
  };
  const node = tip ? (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-pre rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-white shadow-lg"
      style={{ left: tip.x, top: tip.y - 8 }}
    >
      {tip.text}
    </div>
  ) : null;
  return { show, hide: () => setTip(null), node };
};

/** A titled card with the chart, and a toggle to read the same numbers as a table. */
export const ChartCard: React.FC<{
  title: string;
  subtitle?: string;
  table: TableView;
  children: React.ReactNode;
  footnote?: React.ReactNode;
}> = ({ title, subtitle, table, children, footnote }) => {
  const [asTable, setAsTable] = useState(false);
  const id = useId();
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-sm"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
        <div>
          <h2 id={`${id}-title`} className="text-sm font-semibold text-slate-900">
            {title}
          </h2>
          {subtitle ? <p className="mt-0.5 text-[11px] text-slate-600">{subtitle}</p> : null}
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          icon={
            asTable ? (
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            )
          }
        >
          {asTable ? 'View chart' : 'View table'}
        </Button>
      </div>
      <div className="flex-1 p-5">
        {asTable ? (
          <DataTable caption={table.caption}>
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <Th key={c}>{c}</Th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {table.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <Td key={j} className={j === 0 ? 'font-medium text-slate-900' : 'tabular-nums'}>
                      {cell}
                    </Td>
                  ))}
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          children
        )}
      </div>
      {footnote ? (
        <p className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-600">
          {footnote}
        </p>
      ) : null}
    </section>
  );
};

/** Horizontal bars, one per row, in the order given (rank them before passing them in). */
export const HBarChart: React.FC<{ label: string; data: ChartDatum[]; max?: number }> = ({
  label,
  data,
  max,
}) => {
  const { show, hide, node } = useTip();
  const top = max ?? Math.max(1, ...data.map((d) => d.value ?? 0));
  return (
    <div className="relative" data-chart-root>
      <ul aria-label={label} className="space-y-2.5">
        {data.map((d) => (
          <li
            key={d.label}
            className="grid grid-cols-[minmax(7rem,11rem)_1fr] items-center gap-3 text-xs"
          >
            <span className="text-slate-700">{d.label}</span>
            {d.value === null || d.value === 0 ? (
              // nothing to draw: say it in words/number, never as a sliver of bar that implies something is there
              <span
                className={
                  d.value === null ? 'text-slate-600' : 'font-semibold tabular-nums text-slate-900'
                }
              >
                {d.display}
              </span>
            ) : (
              <span
                className="flex items-center gap-2"
                onMouseMove={show(
                  d.detail ? `${d.label}\n${d.detail}` : `${d.label}: ${d.display}`,
                )}
                onMouseLeave={hide}
              >
                <span
                  aria-hidden="true"
                  className="block h-5 min-w-[2px] rounded-r"
                  style={{
                    width: `${Math.max(0.5, (d.value / top) * 70)}%`,
                    backgroundColor: 'var(--viz-series-1)',
                  }}
                />
                <span className="whitespace-nowrap font-semibold tabular-nums text-slate-900">
                  {d.display}
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>
      {node}
    </div>
  );
};

const niceMax = (n: number): number => {
  if (n <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(n));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s * 4 >= n) ?? pow * 10;
  return Math.ceil(n / step) * step;
};

/** Vertical columns over time with a hairline grid. Only the peak is labelled; the tooltip and table carry the rest. */
export const ColumnChart: React.FC<{
  label: string;
  data: Array<{ label: string; short: string; value: number }>;
  unit: string;
}> = ({ label, data, unit }) => {
  const { show, hide, node } = useTip();
  const axisMax = niceMax(Math.max(1, ...data.map((d) => d.value)));
  const ticks = [0, axisMax / 2, axisMax];
  const peak = data.reduce((best, d) => (d.value > best.value ? d : best), data[0]);
  const every = Math.max(1, Math.ceil(data.length / 12));
  return (
    <figure className="relative" data-chart-root aria-label={label}>
      <p className="sr-only">
        {label}. Peak: {peak.label} with {peak.value} {unit}.
      </p>
      <div className="flex" aria-hidden="true">
        <div className="relative mr-2 h-40 w-8 shrink-0 text-right text-[10px] tabular-nums text-slate-600">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2"
              style={{ bottom: `${(t / axisMax) * 100}%` }}
            >
              {t}
            </span>
          ))}
        </div>
        <div className="relative h-40 flex-1">
          {ticks.map((t) => (
            <div
              key={t}
              className="absolute inset-x-0 border-t"
              style={{ bottom: `${(t / axisMax) * 100}%`, borderColor: 'var(--viz-grid)' }}
            />
          ))}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d) => (
              <div
                key={d.label}
                className="flex h-full flex-1 flex-col items-center justify-end"
                onMouseMove={show(`${d.label}\n${d.value} ${unit}`)}
                onMouseLeave={hide}
              >
                {d === peak && d.value > 0 ? (
                  <span className="mb-0.5 text-[10px] font-semibold tabular-nums text-slate-900">
                    {d.value}
                  </span>
                ) : null}
                <div
                  className="w-full max-w-[24px] rounded-t"
                  style={{
                    height: `${(d.value / axisMax) * 100}%`,
                    minHeight: d.value > 0 ? 2 : 0,
                    backgroundColor: 'var(--viz-series-1)',
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="ml-10 mt-1 flex gap-[2px] text-[10px] text-slate-600" aria-hidden="true">
        {data.map((d, i) => (
          <span key={d.label} className="flex-1 text-center">
            {i % every === 0 ? d.short : ''}
          </span>
        ))}
      </div>
      {node}
    </figure>
  );
};

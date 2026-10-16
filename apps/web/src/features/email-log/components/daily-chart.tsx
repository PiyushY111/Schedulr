import * as React from 'react';

import type { EmailStatsRow } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { dayLabel } from '../lib/stats.ts';

const WIDTH = 640;
const HEIGHT = 200;
const PAD = { top: 12, right: 8, bottom: 24, left: 36 };
const GAP = 2;
const RADIUS = 4;

const SERIES = [
  { key: 'delivered', label: 'Delivered', color: 'var(--chart-delivered)' },
  { key: 'problems', label: 'Bounced or spam', color: 'var(--chart-problem)' },
] as const;

const problemsOf = (row: EmailStatsRow) => row.bounced + row.complained;

/** A rounded top on the upper segment only (the data end), flat at the baseline. */
function topRounded(x: number, y: number, w: number, h: number): string {
  const r = Math.min(RADIUS, h, w / 2);
  return `M${String(x)},${String(y + h)}V${String(y + r)}Q${String(x)},${String(y)} ${String(x + r)},${String(y)}H${String(x + w - r)}Q${String(x + w)},${String(y)} ${String(x + w)},${String(y + r)}V${String(y + h)}Z`;
}

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}

/**
 * Phase 10 M7: emails per UTC day, delivered vs bounced or spam (stacked). Hover or focus a day
 * for its numbers; the same data is one click away as a table.
 */
export function DailyChart({ rows }: { rows: readonly EmailStatsRow[] }) {
  const [active, setActive] = React.useState<number | null>(null);
  const [asTable, setAsTable] = React.useState(false);
  const max = niceMax(Math.max(...rows.map((row) => row.delivered + problemsOf(row)), 0));
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(rows.length, 1);
  const barW = Math.min(36, slot * 0.6);
  const y = (value: number) => (value / max) * plotH;
  const description = `Emails per day, last ${String(rows.length)} days (UTC). ${rows
    .map(
      (row) =>
        `${dayLabel(row.key)}: ${String(row.delivered)} delivered, ${String(problemsOf(row))} bounced or spam`,
    )
    .join('. ')}.`;
  const focused = active === null ? null : rows[active];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul aria-label="Legend" className="flex flex-wrap gap-4 text-sm text-muted-foreground">
          {SERIES.map((series) => (
            <li key={series.key} className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-3 rounded-sm"
                style={{ backgroundColor: series.color }}
              />
              {series.label}
            </li>
          ))}
        </ul>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={asTable}
          onClick={() => {
            setAsTable((value) => !value);
          }}
        >
          {asTable ? 'Show as chart' : 'Show as table'}
        </Button>
      </div>
      {asTable ? (
        <div className="overflow-x-auto rounded-lg border">
          <table aria-label="Emails per day" className="w-full text-sm tabular-nums">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                {['Day (UTC)', 'Sent', 'Delivered', 'Retried', 'Bounced', 'Spam complaints'].map(
                  (h) => (
                    <th key={h} scope="col" className="px-3 py-2 font-medium">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {dayLabel(row.key)}
                  </th>
                  <td className="px-3 py-2">{row.sent}</td>
                  <td className="px-3 py-2">{row.delivered}</td>
                  <td className="px-3 py-2">{row.deferred}</td>
                  <td className="px-3 py-2">{row.bounced}</td>
                  <td className="px-3 py-2">{row.complained}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
            role="img"
            aria-label={description}
            className="w-full"
          >
            {[0, max / 2, max].map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  x2={WIDTH - PAD.right}
                  y1={PAD.top + plotH - y(tick)}
                  y2={PAD.top + plotH - y(tick)}
                  className="stroke-border"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 6}
                  y={PAD.top + plotH - y(tick) + 4}
                  textAnchor="end"
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {Math.round(tick)}
                </text>
              </g>
            ))}
            {rows.map((row, index) => {
              const x = PAD.left + slot * index + (slot - barW) / 2;
              const deliveredH = y(row.delivered);
              const problemH = y(problemsOf(row));
              const base = PAD.top + plotH;
              const gap = deliveredH > 0 && problemH > 0 ? GAP : 0;
              return (
                <g
                  key={row.key}
                  tabIndex={0}
                  className="outline-none focus-visible:[&>rect.hit]:stroke-ring"
                  onMouseEnter={() => {
                    setActive(index);
                  }}
                  onMouseLeave={() => {
                    setActive(null);
                  }}
                  onFocus={() => {
                    setActive(index);
                  }}
                  onBlur={() => {
                    setActive(null);
                  }}
                >
                  <rect
                    className="hit"
                    x={PAD.left + slot * index}
                    y={PAD.top}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    strokeWidth={2}
                  />
                  {deliveredH > 0 && (
                    <path
                      d={
                        problemH > 0
                          ? `M${String(x)},${String(base)}V${String(base - deliveredH)}H${String(x + barW)}V${String(base)}Z`
                          : topRounded(x, base - deliveredH, barW, deliveredH)
                      }
                      fill="var(--chart-delivered)"
                    />
                  )}
                  {problemH > 0 && (
                    <path
                      d={topRounded(x, base - deliveredH - gap - problemH, barW, problemH)}
                      fill="var(--chart-problem)"
                    />
                  )}
                  <text
                    x={x + barW / 2}
                    y={HEIGHT - 6}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[11px]"
                  >
                    {dayLabel(row.key)}
                  </text>
                </g>
              );
            })}
          </svg>
          {focused !== null && focused !== undefined && (
            <div
              role="status"
              className="pointer-events-none absolute right-2 top-2 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
            >
              <p className="font-medium">{dayLabel(focused.key)}</p>
              <p>{`${String(focused.delivered)} delivered`}</p>
              <p>{`${String(focused.bounced)} bounced · ${String(focused.complained)} spam`}</p>
              <p className="text-muted-foreground">{`${String(focused.deferred)} retried`}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

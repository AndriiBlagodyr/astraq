"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AreaSeries,
  LineSeries,
  LineStyle,
  createChart,
  type UTCTimestamp,
} from "lightweight-charts";
import type { ResultPoint } from "@/lib/backtest-view";
import {
  chartOptions,
  readChartPalette,
  withAlpha,
  type ChartPalette,
} from "@/lib/chart-theme";
import { utcMidnight } from "@/lib/dates";
import { formatMoney, plainPercent } from "@/lib/format";

const toTime = (date: string) =>
  (utcMidnight(date).getTime() / 1000) as UTCTimestamp;

/** A drawdown as the share lost: "12.5%", without a minus it doesn't need. */
const lost = (drawdown: number) => plainPercent.format(Math.abs(drawdown));

/**
 * A run's equity over buy-and-hold's (dashed), with both falls from their
 * peaks in a pane below on the same time scale (lightweight-charts, ADR
 * 0007). Amounts become numbers only here, at the drawing edge.
 */
export function BacktestChart({
  points,
  label,
}: {
  /** Oldest first, one per session. */
  points: ResultPoint[];
  label: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<ResultPoint | null>(null);
  const byTime = useMemo(
    () => new Map(points.map((point) => [toTime(point.date), point])),
    [points]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      ...chartOptions(readChartPalette()),
      autoSize: true,
    });
    const quiet = {
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    } as const;
    const share = {
      priceFormat: {
        type: "custom",
        minMove: 0.001,
        formatter: (value: number) => plainPercent.format(value),
      },
    } as const;

    const equity = chart.addSeries(AreaSeries, {
      lineWidth: 2,
      priceLineVisible: false,
    });
    const held = chart.addSeries(LineSeries, quiet);
    // Filled from the zero line down: the fall hangs from the peak.
    const fall = chart.addSeries(
      AreaSeries,
      {
        lineWidth: 1,
        invertFilledArea: true,
        lastValueVisible: false,
        priceLineVisible: false,
        ...share,
      },
      1
    );
    const heldFall = chart.addSeries(LineSeries, { ...quiet, ...share }, 1);
    chart.panes()[1]?.setHeight(120);

    equity.setData(
      points.map((point) => ({
        time: toTime(point.date),
        value: Number(point.equity),
      }))
    );
    fall.setData(
      points.map((point) => ({
        time: toTime(point.date),
        value: point.drawdown,
      }))
    );
    held.setData(
      points.flatMap((point) =>
        point.benchmark === null
          ? []
          : [{ time: toTime(point.date), value: Number(point.benchmark) }]
      )
    );
    heldFall.setData(
      points.flatMap((point) =>
        point.benchmarkDrawdown === null
          ? []
          : [{ time: toTime(point.date), value: point.benchmarkDrawdown }]
      )
    );

    const paint = (palette: ChartPalette) => {
      chart.applyOptions(chartOptions(palette));
      equity.applyOptions({
        lineColor: palette.marker,
        topColor: withAlpha(palette.marker, 0.28),
        bottomColor: withAlpha(palette.marker, 0.02),
      });
      held.applyOptions({ color: palette.axis });
      fall.applyOptions({
        lineColor: palette.down,
        topColor: withAlpha(palette.down, 0.05),
        bottomColor: withAlpha(palette.down, 0.3),
      });
      heldFall.applyOptions({ color: palette.axis });
    };
    paint(readChartPalette());
    chart.timeScale().fitContent();

    chart.subscribeCrosshairMove((param) => {
      setHovered(
        param.time ? (byTime.get(param.time as UTCTimestamp) ?? null) : null
      );
    });

    // Theme and mode live on <html>; repaint when either changes.
    const observer = new MutationObserver(() => paint(readChartPalette()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-mode", "class", "style"],
    });

    return () => {
      observer.disconnect();
      chart.remove();
    };
  }, [points, byTime]);

  const shown = hovered ?? points.at(-1);

  return (
    <figure className="m-0 grid gap-3">
      {shown ? (
        <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums text-secondary">
          <time dateTime={shown.date} className="text-foreground">
            {shown.date}
          </time>
          <span>
            Strategy {formatMoney(shown.equity)}, {lost(shown.drawdown)} below
            its peak
          </span>
          {shown.benchmark !== null && shown.benchmarkDrawdown !== null ? (
            <span>
              Buy and hold {formatMoney(shown.benchmark)},{" "}
              {lost(shown.benchmarkDrawdown)} below
            </span>
          ) : null}
        </p>
      ) : null}
      <div
        ref={containerRef}
        role="img"
        aria-label={label}
        className="h-[26rem] w-full sm:h-[30rem]"
      />
    </figure>
  );
}

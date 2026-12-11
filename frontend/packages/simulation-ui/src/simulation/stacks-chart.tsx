import type { MouseEvent } from "react";
import {
  getStacksOverTime,
  type SimulationEvent,
} from "@orbit/sim-view";

export interface StacksChartProps {
  events: readonly SimulationEvent[];
  currentDay: number;
  onPlaybackSeek?(day: number): void;
}

const SERIES_COLORS = [
  "#0072B2",
  "#D55E00",
  "#009E73",
  "#CC79A7",
  "#E69F00",
  "#56B4E9",
  "#000000",
  "#882255",
];

const WIDTH = 640;
const HEIGHT = 260;
const MARGIN = { top: 16, right: 16, bottom: 32, left: 44 };
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;

export function StacksChart({
  events,
  currentDay,
  onPlaybackSeek,
}: StacksChartProps) {
  const series = [...getStacksOverTime(events).entries()];

  if (series.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-neutral-500">
        Run a simulation to see stacks over time
      </p>
    );
  }

  let minDay = Number.POSITIVE_INFINITY;
  let maxDay = Number.NEGATIVE_INFINITY;
  let maxLevel = 0;
  for (const [, points] of series) {
    for (const point of points) {
      minDay = Math.min(minDay, point.day);
      maxDay = Math.max(maxDay, point.day);
      maxLevel = Math.max(maxLevel, point.level);
    }
  }
  const daySpan = maxDay - minDay;
  const levelMax = maxLevel > 0 ? maxLevel : 1;
  const cursorDay = Number.isFinite(currentDay)
    ? Math.min(maxDay, Math.max(minDay, currentDay))
    : minDay;

  const xForDay = (day: number) =>
    daySpan === 0
      ? MARGIN.left + PLOT_WIDTH / 2
      : MARGIN.left + ((day - minDay) / daySpan) * PLOT_WIDTH;
  const yForLevel = (level: number) =>
    MARGIN.top + PLOT_HEIGHT - (level / levelMax) * PLOT_HEIGHT;

  function handleClick(event: MouseEvent<SVGSVGElement>) {
    if (!onPlaybackSeek) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) {
      return;
    }
    const viewBoxX = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const ratio = (viewBoxX - MARGIN.left) / PLOT_WIDTH;
    const day = Math.round(minDay + ratio * daySpan);
    onPlaybackSeek(Math.min(maxDay, Math.max(minDay, day)));
  }

  return (
    <div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full cursor-pointer"
        role="img"
        aria-label="Buffer stacks over time. Click to seek to a day."
        onClick={handleClick}
      >
        <title>Stacks over time</title>
        {Array.from({ length: 4 }, (_, index) => {
          const level = (levelMax / 3) * index;
          const y = yForLevel(level);
          return (
            <g key={index}>
              <line
                x1={MARGIN.left}
                x2={MARGIN.left + PLOT_WIDTH}
                y1={y}
                y2={y}
                stroke="#e5e5e5"
                strokeWidth={1}
              />
              <text
                x={MARGIN.left - 6}
                y={y + 4}
                textAnchor="end"
                fontSize={11}
                fill="#737373"
              >
                {Math.round(level)}
              </text>
            </g>
          );
        })}
        <line
          x1={xForDay(cursorDay)}
          x2={xForDay(cursorDay)}
          y1={MARGIN.top}
          y2={MARGIN.top + PLOT_HEIGHT}
          stroke="#4f46e5"
          strokeWidth={2}
          strokeDasharray="4 3"
        />
        <text
          x={xForDay(cursorDay)}
          y={MARGIN.top - 4}
          textAnchor="middle"
          fontSize={11}
          fill="#4f46e5"
        >
          Day {cursorDay}
        </text>
        {series.map(([key, points], seriesIndex) => {
          const color =
            SERIES_COLORS[seriesIndex % SERIES_COLORS.length];
          const path = points
            .map(
              (point, pointIndex) =>
                `${pointIndex === 0 ? "M" : "L"} ${xForDay(point.day).toFixed(1)} ${yForLevel(point.level).toFixed(1)}`,
            )
            .join(" ");
          return (
            <g key={key}>
              <path
                d={path}
                fill="none"
                stroke={color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {points.map((point) => (
                <circle
                  key={point.day}
                  cx={xForDay(point.day)}
                  cy={yForLevel(point.level)}
                  r={3}
                  fill={color}
                >
                  <title>{`${key} — day ${point.day}: ${point.level}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
        <text
          x={MARGIN.left}
          y={HEIGHT - 8}
          fontSize={11}
          fill="#737373"
        >
          Day {minDay}
        </text>
        <text
          x={MARGIN.left + PLOT_WIDTH}
          y={HEIGHT - 8}
          textAnchor="end"
          fontSize={11}
          fill="#737373"
        >
          Day {maxDay}
        </text>
      </svg>
      <ul
        aria-label="Stack series"
        className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-600"
      >
        {series.map(([key], seriesIndex) => (
          <li key={key} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2 w-4 rounded-full"
              style={{
                backgroundColor:
                  SERIES_COLORS[seriesIndex % SERIES_COLORS.length],
              }}
            />
            <span className="font-mono">{key}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

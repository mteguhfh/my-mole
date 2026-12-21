import { useId } from "react";

export type LedTone =
  | "accent"
  | "purple"
  | "blue"
  | "emerald"
  | "amber"
  | "coral"
  | "thermal"
  | "pressure";

const TONE_VAR: Record<Exclude<LedTone, "thermal" | "pressure">, string> = {
  accent: "var(--accent)",
  purple: "var(--purple)",
  blue: "var(--blue)",
  emerald: "var(--emerald)",
  amber: "var(--amber)",
  coral: "var(--coral)",
};

function segmentColor(tone: LedTone, ratio: number): string {
  if (tone === "thermal" || tone === "pressure") {
    if (ratio < 0.48) return "var(--emerald)";
    if (ratio < 0.78) return "var(--amber)";
    return "var(--coral)";
  }
  return TONE_VAR[tone];
}

export function LedBar({
  value,
  segments = 24,
  orientation = "horizontal",
  tone = "accent",
  height = 10,
}: {
  value: number;
  segments?: number;
  orientation?: "horizontal" | "vertical";
  tone?: LedTone;
  height?: number;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const litCount = clamped <= 0 ? 0 : Math.max(1, Math.round((clamped / 100) * segments));
  const cells = Array.from({ length: segments }, (_, i) => i);

  if (orientation === "vertical") {
    return (
      <div
        className="led-bar led-vertical"
        style={{ height }}
        aria-label={`${clamped.toFixed(0)}%`}
      >
        {cells.map((i) => {
          const lit = i < litCount;
          const color = segmentColor(tone, (i + 0.5) / segments);
          return (
            <span
              key={i}
              className={lit ? "led-cell led-on" : "led-cell led-off"}
              style={lit ? { background: color, color } : undefined}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div
      className="led-bar led-horizontal"
      style={{ height }}
      aria-label={`${clamped.toFixed(0)}%`}
    >
      {cells.map((i) => {
        const lit = i < litCount;
        const color = segmentColor(tone, (i + 0.5) / segments);
        return (
          <span
            key={i}
            className={lit ? "led-cell led-on" : "led-cell led-off"}
            style={lit ? { background: color, color } : undefined}
          />
        );
      })}
    </div>
  );
}

export type ChartSeries = {
  label?: string;
  data: number[];
  color: string;
  dashed?: boolean;
  axis?: "left" | "right";
  fill?: boolean;
};

function computeAutoRange(values: number[]): [number, number] {
  if (values.length === 0) return [0, 1];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const span = max - min;
  const pad = span > 0.001 ? span * 0.22 : Math.max(Math.abs(max) * 0.12, 0.4);
  min = Math.max(0, min - pad);
  max = max + pad;
  if (max <= min) max = min + 1;
  return [min, max];
}

function buildCoords(
  series: number[],
  min: number,
  max: number,
  width: number,
  height: number,
  padY: number,
): { x: number; y: number }[] {
  if (series.length === 0) return [];
  const span = Math.max(max - min, 0.0001);
  const usableH = height - padY * 2;
  const clampY = (v: number) => {
    const norm = Math.max(0, Math.min(1, (v - min) / span));
    return height - padY - norm * usableH;
  };
  if (series.length === 1) {
    const y = clampY(series[0]);
    return [
      { x: 0, y },
      { x: width, y },
    ];
  }
  return series.map((v, i) => ({
    x: (i / (series.length - 1)) * width,
    y: clampY(Number.isFinite(v) ? v : 0),
  }));
}

export function OscilloscopeChart({
  series,
  height = 150,
  leftMax,
  leftMin = 0,
  rightMax = 110,
  rightMin = 0,
  leftLabels,
  rightLabels,
  gridCols = 12,
  gridRows = 4,
  showPointer = true,
  compact = false,
}: {
  series: ChartSeries[];
  height?: number;
  leftMax?: number;
  leftMin?: number | "auto";
  rightMax?: number;
  rightMin?: number;
  leftLabels?: [string, string, string];
  rightLabels?: [string, string, string];
  gridCols?: number;
  gridRows?: number;
  showPointer?: boolean;
  compact?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const width = 420;
  const svgH = Math.max(40, height);
  const padY = compact ? 3 : 6;

  const leftSeries = series.filter((s) => (s.axis ?? "left") === "left");
  const leftValues = leftSeries.flatMap((s) => s.data.filter(Number.isFinite));

  let lMin = 0;
  let lMax = leftMax ?? 100;
  if (leftMin === "auto") {
    [lMin, lMax] = computeAutoRange(leftValues);
    if (leftMax != null) lMax = leftMax;
  } else {
    lMin = leftMin;
    if (leftMax == null) {
      const peak = Math.max(...leftValues, 0.01);
      lMax = peak * 1.2;
    }
  }

  const hLines = Array.from({ length: gridRows + 1 }, (_, i) =>
    padY + (i / gridRows) * (svgH - padY * 2),
  );
  const vLines = Array.from({ length: gridCols + 1 }, (_, i) => (i / gridCols) * width);

  const rendered = series.map((s, idx) => {
    const isRight = s.axis === "right";
    const coords = buildCoords(
      s.data,
      isRight ? rightMin : lMin,
      isRight ? rightMax : lMax,
      width,
      svgH,
      padY,
    );
    const pts = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const areaPath =
      s.fill && coords.length >= 2
        ? `M ${coords[0].x.toFixed(1)},${(svgH - padY).toFixed(1)} L ${coords
            .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join(" L ")} L ${coords[coords.length - 1].x.toFixed(1)},${(svgH - padY).toFixed(1)} Z`
        : "";
    const last = coords.length > 0 ? coords[coords.length - 1] : null;
    return { s, idx, pts, areaPath, last };
  });

  return (
    <div className={compact ? "osc-wrap osc-compact" : "osc-wrap"} style={{ height }}>
      <svg
        className="osc-svg"
        viewBox={`0 0 ${width} ${svgH}`}
        preserveAspectRatio="none"
      >
        <defs>
          {rendered.map(({ s, idx }) =>
            s.fill ? (
              <linearGradient key={idx} id={`grad-${uid}-${idx}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.02" />
              </linearGradient>
            ) : null,
          )}
        </defs>

        {hLines.map((y, i) => (
          <line
            key={`h-${i}`}
            x1="0"
            y1={y.toFixed(1)}
            x2={width}
            y2={y.toFixed(1)}
            stroke="var(--grid-line)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {vLines.map((x, i) => (
          <line
            key={`v-${i}`}
            x1={x.toFixed(1)}
            y1={padY}
            x2={x.toFixed(1)}
            y2={svgH - padY}
            stroke="var(--grid-line)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {rendered.map(({ s, idx, pts, areaPath }) => (
          <g key={idx}>
            {areaPath && (
              <path d={areaPath} fill={`url(#grad-${uid}-${idx})`} stroke="none" />
            )}
            {pts && (
              <polyline
                fill="none"
                stroke={s.color}
                strokeWidth={compact ? "1.6" : "1.9"}
                strokeLinejoin="round"
                strokeLinecap="round"
                strokeDasharray={s.dashed ? "4 3" : undefined}
                vectorEffect="non-scaling-stroke"
                points={pts}
              />
            )}
          </g>
        ))}

        {showPointer &&
          rendered.map(({ s, idx, last }) => {
            if (!last) return null;
            const py = Math.max(padY + 3, Math.min(svgH - padY - 3, last.y));
            const size = compact ? 3.5 : 4.5;
            return (
              <polygon
                key={`ptr-${idx}`}
                points={`${width - size * 1.4},${py.toFixed(1)} ${width},${(py - size).toFixed(1)} ${width},${(py + size).toFixed(1)}`}
                fill={s.color}
                opacity="0.95"
              />
            );
          })}
      </svg>

      {leftLabels && !compact && (
        <div className="osc-axis osc-axis-left">
          <span>{leftLabels[0]}</span>
          <span>{leftLabels[1]}</span>
          <span>{leftLabels[2]}</span>
        </div>
      )}
      {rightLabels && !compact && (
        <div className="osc-axis osc-axis-right">
          <span>{rightLabels[0]}</span>
          <span>{rightLabels[1]}</span>
          <span>{rightLabels[2]}</span>
        </div>
      )}
    </div>
  );
}

export function MiniSparkBox({
  data,
  secondary,
  color,
  secondaryColor,
  borderColor,
  max,
  min = 0,
}: {
  data: number[];
  secondary?: number[];
  color: string;
  secondaryColor?: string;
  borderColor: string;
  max?: number;
  min?: number | "auto";
}) {
  const width = 76;
  const height = 34;
  const padY = 4;

  const all = [...data, ...(secondary ?? [])].filter(Number.isFinite);
  let yMin = 0;
  let yMax = max ?? 100;
  if (min === "auto") {
    [yMin, yMax] = computeAutoRange(all);
    if (max != null) yMax = max;
  } else {
    yMin = min;
    if (max == null) {
      yMax = Math.max(...all, 0.01) * 1.25;
    }
  }

  const c1 = buildCoords(data, yMin, yMax, width, height, padY);
  const c2 = secondary ? buildCoords(secondary, yMin, yMax, width, height, padY) : [];
  const last = c1.length > 0 ? c1[c1.length - 1] : null;

  return (
    <div className="mini-spark-box" style={{ borderColor }}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        <line
          x1="0"
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="var(--grid-line)"
          strokeWidth="0.8"
          vectorEffect="non-scaling-stroke"
        />
        {c2.length > 0 && secondaryColor && (
          <polyline
            fill="none"
            stroke={secondaryColor}
            strokeWidth="1.2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            points={c2.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}
          />
        )}
        {c1.length > 0 && (
          <polyline
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            points={c1.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}
          />
        )}
        {last && (
          <polygon
            points={`${width - 4.5},${Math.max(4, Math.min(height - 4, last.y)).toFixed(1)} ${width},${Math.max(1, Math.min(height - 7, last.y - 3)).toFixed(1)} ${width},${Math.max(7, Math.min(height - 1, last.y + 3)).toFixed(1)}`}
            fill={color}
          />
        )}
      </svg>
    </div>
  );
}

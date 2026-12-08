import React from 'react';

/* 1. Curva de eficiência com ponto brilhante + pill (estilo OxeliaMetrix Efficiency) */
export function SparkCurve({
  badge = '+100%',
  color = '#d8f852',
  points = [42, 36, 48, 22, 30, 14, 24],
}: {
  badge?: string;
  color?: string;
  points?: number[];
}) {
  const w = 160;
  const h = 56;
  const step = w / (points.length - 1);
  const coords = points.map((y, i) => [i * step, y] as const);
  const d = coords
    .map(([x, y], i) => {
      if (i === 0) return `M ${x} ${y}`;
      const [px, py] = coords[i - 1];
      const cx = (px + x) / 2;
      return `C ${cx} ${py}, ${cx} ${y}, ${x} ${y}`;
    })
    .join(' ');
  const area = `${d} L ${w} ${h} L 0 ${h} Z`;
  const peakIdx = points.reduce((best, val, idx) => (val < points[best] ? idx : best), 0);
  const [px, py] = coords[peakIdx];

  return (
    <div className="bento-viz">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="56" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={`grad-${badge.replace(/[^a-z0-9]/gi, '')}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.34" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#grad-${badge.replace(/[^a-z0-9]/gi, '')})`} />
        <path d={d} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
        <circle cx={px} cy={py} r="4.5" fill="#111215" stroke={color} strokeWidth="2.4" />
      </svg>
      <span className="bento-pill-float" style={{ background: color, color: '#111215' }}>
        {badge}
      </span>
    </div>
  );
}

/* 2. Barras verticais em pílula por dia da semana (estilo This week) */
export function WeekPillBars({
  values = [0, 0, 0, 0, 0, 0, 0],
  labels,
  activeIndex = 6,
  color = 'var(--lima)',
}: {
  values?: number[];
  labels?: string[];
  activeIndex?: number;
  color?: string;
}) {
  const days = labels && labels.length === values.length ? labels : ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  return (
    <div className="bento-week" aria-hidden="true">
      {values.map((v, i) => (
        <div key={i} className="bento-week-col">
          <div className="bento-week-track">
            <div
              className={`bento-week-fill ${i === activeIndex ? 'is-pico' : ''}`}
              style={{ height: `${v > 0 ? Math.max(12, Math.min(100, v)) : 0}%` }}
            />
          </div>
          <span className={`bento-week-day ${i === activeIndex ? 'on' : ''}`}>{days[i]}</span>
        </div>
      ))}
    </div>
  );
}

/* 3. Blocos verticais segmentados (estilo 57% widget) */
export function SegmentBlocks({
  filled = 3,
  total = 5,
  color = '#f97316',
}: {
  filled?: number;
  total?: number;
  color?: string;
}) {
  const heights = [100, 100, 72, 100, 100];
  return (
    <div className="bento-blocks" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => {
        const on = i < filled;
        return (
          <div key={i} className="bento-block-slot">
            <div
              className={`bento-block-fill ${on ? 'is-on' : ''}`}
              style={{ height: on ? `${heights[i % heights.length]}%` : '100%' }}
            />
          </div>
        );
      })}
    </div>
  );
}

/* 4. Anel circular de progresso SVG (estilo 64km / Sleep Time) */
export function RingGauge({
  percent = 72,
  label = '72%',
  color = '#3b82f6',
}: {
  percent?: number;
  label?: string;
  color?: string;
}) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(4, Math.min(100, percent));
  const offset = c - (clamped / 100) * c;
  return (
    <div className="bento-ring" aria-hidden="true">
      <svg width="56" height="56" viewBox="0 0 56 56">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--rebaixo)" strokeWidth="5.5" />
        <circle
          cx="28"
          cy="28"
          r={r}
          fill="none"
          stroke="var(--ci-acento, #f2553d)"
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform="rotate(-90 28 28)"
        />
      </svg>
      <span className="bento-ring-txt">{label}</span>
    </div>
  );
}

/* 5. Barra de energia / bateria (estilo Charging 68%) */
export function EnergyBar({
  percent = 98,
  color = '#d8f852',
}: {
  percent?: number;
  color?: string;
}) {
  const p = Math.max(8, Math.min(100, percent));
  return (
    <div className="bento-energy" aria-hidden="true">
      <div className="bento-energy-scale">
        <span>0</span>
        <span>50</span>
        <span>100%</span>
      </div>
      <div className="bento-energy-track">
        <div className="bento-energy-fill" style={{ width: `${p}%` }}>
          <span className="bento-energy-notch" />
        </div>
      </div>
    </div>
  );
}

/* 6. Forma de onda de áudio (estilo New Audio widget) */
export function AudioWave({ color = '#a78bfa' }: { color?: string }) {
  const bars = [22, 42, 70, 35, 92, 58, 84, 48, 96, 62, 40, 76, 30, 52, 26];
  return (
    <div className="bento-wave" aria-hidden="true">
      {bars.map((h, i) => (
        <span
          key={i}
          className="bento-wave-bar"
          style={{
            height: `${h}%`,
            background: i === 8 ? '#f97316' : i < 9 ? color : 'var(--rebaixo)',
          }}
        />
      ))}
    </div>
  );
}

/* 7. Onda líquida suave (estilo Hydration widget) */
export function LiquidWave({ color = '#3b82f6' }: { color?: string }) {
  return (
    <svg className="bento-liquid" viewBox="0 0 220 52" preserveAspectRatio="none" aria-hidden="true">
      <path
        d="M0 24 Q 55 8, 110 24 T 220 22 L 220 52 L 0 52 Z"
        fill={color}
        fillOpacity="0.22"
      />
      <path
        d="M0 30 Q 55 18, 110 30 T 220 28 L 220 52 L 0 52 Z"
        fill={color}
        fillOpacity="0.32"
      />
    </svg>
  );
}

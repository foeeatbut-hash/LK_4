import React, { useMemo, useState } from 'react';
import { PSY, type MollierIdResult, type MollierPoint } from '../../../utils/hvacCalculations';

interface MollierIdChartProps {
  data: MollierIdResult;
}

const CHART_W = 580;
const CHART_H = 420;
const X0 = 48;
const X1 = 556;
const Y0 = 386;
const Y1 = 28;
const D_MAX = 30;
const Y_MIN = -28;
const Y_MAX = 52;

function toX(d: number): number {
  return X0 + (d / D_MAX) * (X1 - X0);
}

function toY(t: number, d: number): number {
  // Oblique Mollier projection: vertical coordinate = i(t, d) - 2.501 * d = 1.006*t + 0.00186*t*d
  const yVal = PSY.i(t, d) - 2.501 * d;
  return Y0 - ((yVal - Y_MIN) / (Y_MAX - Y_MIN)) * (Y0 - Y1);
}

function toYi(enthalpy: number, d: number): number {
  const yVal = enthalpy - 2.501 * d;
  return Y0 - ((yVal - Y_MIN) / (Y_MAX - Y_MIN)) * (Y0 - Y1);
}

function getProcessStroke(kind: MollierIdResult['processes'][number]['kind']): string {
  switch (kind) {
    case 'heating':
      return 'var(--rose)';
    case 'cooling':
      return 'var(--sky)';
    case 'recuperation':
      return 'var(--accent)';
    case 'reheat':
      return 'var(--amber)';
  }
}

export const MollierIdChart: React.FC<MollierIdChartProps> = ({ data }) => {
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const p = data.baroPa;

  const grid = useMemo(() => {
    const dLines: Array<{ d: number; x: number }> = [];
    for (let d = 0; d <= D_MAX; d += 2) {
      dLines.push({ d, x: toX(d) });
    }

    const iLines: Array<{ i: number; x1: number; y1: number; x2: number; y2: number }> = [];
    for (let i = -20; i <= 110; i += 10) {
      iLines.push({
        i,
        x1: toX(0),
        y1: toYi(i, 0),
        x2: toX(D_MAX),
        y2: toYi(i, D_MAX),
      });
    }

    const tLines: Array<{ t: number; major: boolean; x1: number; y1: number; x2: number; y2: number }> = [];
    for (let t = -25; t <= 45; t += 5) {
      const dSat = Math.min(D_MAX, PSY.d(t, 100, p));
      tLines.push({
        t,
        major: t % 10 === 0,
        x1: toX(0),
        y1: toY(t, 0),
        x2: toX(dSat),
        y2: toY(t, dSat),
      });
    }

    const phiCurves: Array<{
      phi: number;
      path: string;
      labelX: number;
      labelY: number;
    }> = [];
    for (const phi of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
      let path = '';
      let lastX = X0;
      let lastY = Y0;
      for (let t = -25; t <= 45; t += 0.5) {
        const d = PSY.d(t, phi, p);
        if (d > D_MAX) break;
        const x = toX(d);
        const y = toY(t, d);
        path += `${path ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
        lastX = x;
        lastY = y;
      }
      if (path) {
        phiCurves.push({ phi, path, labelX: lastX, labelY: lastY });
      }
    }

    return { dLines, iLines, tLines, phiCurves };
  }, [p]);

  const pointMap = useMemo(() => {
    const map = new Map<string, MollierPoint>();
    for (const pt of data.points) {
      map.set(pt.code, pt);
    }
    return map;
  }, [data.points]);

  const activePoint = hoveredCode ? pointMap.get(hoveredCode) ?? null : null;

  return (
    <div
      data-testid="mollier-id-chart"
      className="bg-[var(--surface)] border border-[var(--line)] rounded-xl p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-[var(--text)]">
            i-d диаграмма Молье (косоугольные оси · p = {(p / 1000).toFixed(2).replace('.', ',')} кПа)
          </h3>
          <p className="text-[11px] text-[var(--text-3)]">
            Наведите на точку процесса, чтобы увидеть параметры t, φ, d, i и точку росы tр
          </p>
        </div>

        {/* Process Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-2)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded bg-[var(--rose)]" aria-hidden="true" />
            Нагрев
          </span>
          {data.recuperationPowerKw > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 rounded bg-[var(--accent)]" aria-hidden="true" />
              Рекуперация
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded bg-[var(--sky)]" aria-hidden="true" />
            Охлаждение
          </span>
          {data.reheatPowerKw > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 rounded bg-[var(--amber)]" aria-hidden="true" />
              Подогрев
            </span>
          )}
        </div>
      </div>

      {/* Responsive SVG Mollier chart */}
      <div className="relative rounded-lg border border-[var(--line)] bg-[var(--side)]/50 p-1.5 sm:p-2 overflow-hidden">
        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          className="w-full h-auto max-h-[430px] select-none block"
          role="img"
          aria-label="i-d диаграмма влажного воздуха с точками и процессами обработки"
        >
          <defs>
            <clipPath id="veza-mollier-clip">
              <rect x={X0} y={Y1} width={X1 - X0} height={Y0 - Y1} />
            </clipPath>
            <marker
              id="veza-mollier-arrow-heat"
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8z" fill="var(--rose)" />
            </marker>
            <marker
              id="veza-mollier-arrow-cool"
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8z" fill="var(--sky)" />
            </marker>
            <marker
              id="veza-mollier-arrow-rec"
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8z" fill="var(--accent)" />
            </marker>
            <marker
              id="veza-mollier-arrow-reheat"
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8z" fill="var(--amber)" />
            </marker>
          </defs>

          {/* Chart frame */}
          <rect
            x={X0}
            y={Y1}
            width={X1 - X0}
            height={Y0 - Y1}
            fill="var(--surface)"
            stroke="var(--line-2)"
            strokeWidth="1"
          />

          <g clipPath="url(#veza-mollier-clip)">
            {/* Constant d vertical lines */}
            {grid.dLines.map((l) => (
              <line
                key={`d-${l.d}`}
                x1={l.x}
                y1={Y0}
                x2={l.x}
                y2={Y1}
                stroke="var(--line)"
                strokeWidth={l.d % 10 === 0 ? 0.9 : 0.5}
                opacity={l.d % 10 === 0 ? 0.75 : 0.45}
              />
            ))}

            {/* Oblique iso-enthalpy i lines */}
            {grid.iLines.map((l) => (
              <g key={`i-${l.i}`}>
                <line
                  x1={l.x1}
                  y1={l.y1}
                  x2={l.x2}
                  y2={l.y2}
                  stroke="var(--line-2)"
                  strokeWidth="0.65"
                  strokeDasharray="3 3"
                  opacity="0.55"
                />
                {l.y1 >= Y1 + 10 && l.y1 <= Y0 - 6 && (
                  <text
                    x={X0 + 4}
                    y={l.y1 - 2}
                    fontSize="8.5"
                    fill="var(--text-3)"
                    fontFamily="var(--font-mono)"
                  >
                    {l.i}
                  </text>
                )}
              </g>
            ))}

            {/* Isotherms t */}
            {grid.tLines.map((l) => (
              <line
                key={`t-${l.t}`}
                x1={l.x1}
                y1={l.y1}
                x2={l.x2}
                y2={l.y2}
                stroke={l.t === 0 ? 'var(--text-3)' : 'var(--line-2)'}
                strokeWidth={l.t === 0 ? 1 : l.major ? 0.85 : 0.45}
                strokeDasharray={l.t === 0 ? '4 2' : undefined}
                opacity={l.t === 0 ? 0.55 : l.major ? 0.65 : 0.4}
              />
            ))}

            {/* Relative humidity curves φ */}
            {grid.phiCurves.map((c) => (
              <g key={`phi-${c.phi}`}>
                <path
                  d={c.path}
                  fill="none"
                  stroke={c.phi === 100 ? 'var(--sky)' : 'var(--text-3)'}
                  strokeWidth={c.phi === 100 ? 1.6 : 0.75}
                  opacity={c.phi === 100 ? 0.85 : 0.4}
                />
                {(c.phi === 20 || c.phi === 40 || c.phi === 60 || c.phi === 80 || c.phi === 100) && (
                  <text
                    x={Math.min(X1 - 24, c.labelX + 2)}
                    y={Math.max(Y1 + 12, c.labelY - 3)}
                    fontSize="8.5"
                    fontWeight={c.phi === 100 ? 600 : 400}
                    fill={c.phi === 100 ? 'var(--sky)' : 'var(--text-3)'}
                    fontFamily="var(--font-mono)"
                  >
                    {c.phi}%
                  </text>
                )}
              </g>
            ))}

            {/* Process arrows */}
            {data.processes.map((pr) => {
              const fromPt = pointMap.get(pr.fromCode);
              const toPt = pointMap.get(pr.toCode);
              if (!fromPt || !toPt) return null;
              const markerId =
                pr.kind === 'heating'
                  ? 'veza-mollier-arrow-heat'
                  : pr.kind === 'cooling'
                    ? 'veza-mollier-arrow-cool'
                    : pr.kind === 'recuperation'
                      ? 'veza-mollier-arrow-rec'
                      : 'veza-mollier-arrow-reheat';
              return (
                <line
                  key={pr.id}
                  x1={toX(fromPt.dGKg)}
                  y1={toY(fromPt.tC, fromPt.dGKg)}
                  x2={toX(toPt.dGKg)}
                  y2={toY(toPt.tC, toPt.dGKg)}
                  stroke={getProcessStroke(pr.kind)}
                  strokeWidth="2.4"
                  markerEnd={`url(#${markerId})`}
                />
              );
            })}

            {/* State points */}
            {data.points.map((pt) => {
              const cx = toX(pt.dGKg);
              const cy = toY(pt.tC, pt.dGKg);
              const isHovered = hoveredCode === pt.code;
              const fill =
                pt.season === 'winter'
                  ? 'var(--rose)'
                  : pt.season === 'summer'
                    ? 'var(--sky)'
                    : 'var(--accent)';
              const labelDx = cx > X1 - 55 ? -26 : 8;
              const labelDy = cy < Y1 + 20 ? 14 : -7;
              return (
                <g
                  key={pt.code}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredCode(pt.code)}
                  onMouseLeave={() => setHoveredCode(null)}
                >
                  <circle cx={cx} cy={cy} r={isHovered ? 11 : 8} fill={fill} opacity={isHovered ? 0.22 : 0.1} />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isHovered ? 5.5 : 4.2}
                    fill={fill}
                    stroke="var(--surface)"
                    strokeWidth="1.6"
                  />
                  <text
                    x={cx + labelDx}
                    y={cy + labelDy}
                    fontSize="11"
                    fontWeight="700"
                    fill="var(--text)"
                    fontFamily="var(--font-sans)"
                  >
                    {pt.code}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Left axis t labels */}
          {grid.tLines.map((l) => (
            <text
              key={`tlab-${l.t}`}
              x={X0 - 6}
              y={l.y1 + 3}
              textAnchor="end"
              fontSize="9"
              fill="var(--text-3)"
              fontFamily="var(--font-mono)"
            >
              {l.t}
            </text>
          ))}

          {/* Bottom axis d labels */}
          {[0, 5, 10, 15, 20, 25, 30].map((d) => (
            <text
              key={`dlab-${d}`}
              x={toX(d)}
              y={Y0 + 14}
              textAnchor="middle"
              fontSize="9"
              fill="var(--text-3)"
              fontFamily="var(--font-mono)"
            >
              {d}
            </text>
          ))}

          {/* Axis captions */}
          <text x={X0 - 6} y={16} textAnchor="end" fontSize="10" fontWeight="600" fill="var(--text-2)">
            t, °C
          </text>
          <text x={X1} y={16} textAnchor="end" fontSize="9.5" fill="var(--text-3)">
            пунктир — энтальпия i, кДж/кг
          </text>
          <text x={X1} y={Y0 + 29} textAnchor="end" fontSize="10" fontWeight="600" fill="var(--text-2)">
            Влагосодержание d, г/кг сух. возд.
          </text>
        </svg>

        {activePoint && (
          <div className="mt-2 px-3 py-1.5 rounded-md bg-[var(--surface)] border border-[var(--line-2)] text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text)]">
              {activePoint.code} — {activePoint.name}
            </span>
            <span className="font-mono-tech text-[var(--text-2)]">
              t = {activePoint.tC} °C · φ = {activePoint.phiPct} % · d = {activePoint.dGKg} г/кг · i ={' '}
              {activePoint.iKjKg} кДж/кг · tр ={' '}
              {Number.isFinite(activePoint.tdpC) ? `${activePoint.tdpC} °C` : '—'}
            </span>
          </div>
        )}
      </div>

      {/* State Points Table */}
      <div className="overflow-x-auto border border-[var(--line)] rounded-lg">
        <table className="w-full text-xs text-left">
          <thead className="bg-[var(--side)] text-[var(--text-3)] border-b border-[var(--line)]">
            <tr>
              <th className="px-2.5 py-1.5 font-medium">Точка</th>
              <th className="px-2.5 py-1.5 font-medium">Назначение</th>
              <th className="px-2.5 py-1.5 font-medium text-right">t, °C</th>
              <th className="px-2.5 py-1.5 font-medium text-right">φ, %</th>
              <th className="px-2.5 py-1.5 font-medium text-right">d, г/кг</th>
              <th className="px-2.5 py-1.5 font-medium text-right">i, кДж/кг</th>
              <th className="px-2.5 py-1.5 font-medium text-right">tр, °C</th>
              <th className="px-2.5 py-1.5 font-medium text-right">ρ, кг/м³</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {data.points.map((pt) => (
              <tr
                key={pt.code}
                onMouseEnter={() => setHoveredCode(pt.code)}
                onMouseLeave={() => setHoveredCode(null)}
                className={`transition-colors ${
                  hoveredCode === pt.code ? 'bg-[var(--accent-soft)]/50' : 'hover:bg-[var(--hover)]/60'
                }`}
              >
                <td className="px-2.5 py-1.5 font-semibold text-[var(--text)]">{pt.code}</td>
                <td className="px-2.5 py-1.5 text-[var(--text-2)]">{pt.name}</td>
                <td className="px-2.5 py-1.5 text-right font-mono-tech text-[var(--text)]">
                  {String(pt.tC).replace('.', ',')}
                </td>
                <td className="px-2.5 py-1.5 text-right font-mono-tech text-[var(--text)]">
                  {String(pt.phiPct).replace('.', ',')}
                </td>
                <td className="px-2.5 py-1.5 text-right font-mono-tech text-[var(--text)]">
                  {String(pt.dGKg).replace('.', ',')}
                </td>
                <td className="px-2.5 py-1.5 text-right font-mono-tech font-medium text-[var(--text)]">
                  {String(pt.iKjKg).replace('.', ',')}
                </td>
                <td className="px-2.5 py-1.5 text-right font-mono-tech text-[var(--text-2)]">
                  {Number.isFinite(pt.tdpC) ? String(pt.tdpC).replace('.', ',') : '—'}
                </td>
                <td className="px-2.5 py-1.5 text-right font-mono-tech text-[var(--text-3)]">
                  {String(pt.rhoKgM3).replace('.', ',')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

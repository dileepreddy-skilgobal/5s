import React, { useMemo } from 'react';
import type { PhaseHealth } from '../../types/projects';
import { addDays, daysBetween, fmtDate, PHASE_HEALTH_LABELS } from './projectUi';

export interface GanttRow {
  phase: number;
  title: string;
  plannedStart: Date | null;
  plannedEnd: Date | null;
  /** Share of the phase's steps done (0 - 100); omitted in previews. */
  percent?: number;
  health?: PhaseHealth;
  sub?: string;
}

interface ProjectGanttProps {
  rows: GanttRow[];
  kaizen?: { start: Date; end: Date } | null;
  /** Hide the today marker (e.g. previews of a plan that has not started). */
  showToday?: boolean;
}

/**
 * Phase timeline: one bar per phase from its planned start to end, filled by the share of steps done, red when the
 * phase is past its end and not done. Month gridlines, the kaizen days and today are drawn across all rows.
 */
export const ProjectGantt: React.FC<ProjectGanttProps> = ({ rows, kaizen, showToday = true }) => {
  const { start, totalDays, months } = useMemo(() => {
    const dated = rows.filter((r) => r.plannedStart && r.plannedEnd);
    const minTime = Math.min(...dated.map((r) => (r.plannedStart as Date).getTime()), ...(kaizen ? [kaizen.start.getTime()] : []));
    const maxTime = Math.max(...dated.map((r) => (r.plannedEnd as Date).getTime()), ...(kaizen ? [kaizen.end.getTime()] : []));
    // Whole months on either side keep the gridlines readable
    const first = new Date(Number.isFinite(minTime) ? minTime : Date.now());
    const s = new Date(first.getFullYear(), first.getMonth(), 1);
    const last = new Date(Number.isFinite(maxTime) ? maxTime : Date.now());
    const e = new Date(last.getFullYear(), last.getMonth() + 1, 1);
    const total = Math.max(1, daysBetween(s, e));
    const list: Array<{ label: string; left: number; width: number }> = [];
    for (let m = new Date(s); m < e; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
      const next = new Date(m.getFullYear(), m.getMonth() + 1, 1);
      list.push({
        label: m.toLocaleDateString('en-IN', { month: 'short', year: m.getMonth() === 0 || list.length === 0 ? '2-digit' : undefined }),
        left: (daysBetween(s, m) / total) * 100,
        width: (daysBetween(m, next) / total) * 100,
      });
    }
    return { start: s, totalDays: total, months: list };
  }, [rows, kaizen]);

  const pos = (d: Date) => Math.min(100, Math.max(0, (daysBetween(start, d) / totalDays) * 100));
  const today = new Date();
  const todayPos = daysBetween(start, today) >= 0 && daysBetween(start, today) <= totalDays ? pos(today) : null;

  return (
    <div>
      <div className="pj-gantt" role="figure" aria-label="Project plan by phase">
        <div className="pj-gantt-inner">
          <div className="pj-gantt-head">
            <div className="pj-gantt-label">
              <span>Phase</span>
            </div>
            <div className="pj-gantt-months">
              {months.map((m) => (
                <div key={m.left} className="pj-gantt-month" style={{ left: `${m.left}%`, width: `${m.width}%` }}>
                  {m.label}
                </div>
              ))}
            </div>
          </div>
          {rows.map((r) => {
            const dated = r.plannedStart && r.plannedEnd;
            const left = dated ? pos(r.plannedStart as Date) : 0;
            const right = dated ? pos(addDays(r.plannedEnd as Date, 1)) : 0;
            const cls = r.health === 'DONE' ? ' is-done' : r.health === 'LATE' ? ' is-late' : '';
            // The label sits at the bar's start, so it needs white text once the fill reaches past it
            const onFill = r.percent !== undefined && r.percent >= 20 ? ' on-fill' : '';
            const range = dated ? `${fmtDate(r.plannedStart, false)} – ${fmtDate(r.plannedEnd)}` : 'No dates';
            const tip = [`Phase ${r.phase}: ${r.title}`, range, r.percent !== undefined ? `${r.percent}% of steps done` : null, r.health ? PHASE_HEALTH_LABELS[r.health] : null]
              .filter(Boolean)
              .join(' · ');
            return (
              <div key={r.phase} className="pj-gantt-row">
                <div className="pj-gantt-label">
                  <strong title={r.title}>
                    {r.phase}. {r.title}
                  </strong>
                  <span>{r.sub ?? range}</span>
                </div>
                <div className="pj-gantt-track">
                  {months.map((m) => (
                    <span key={m.left} className="pj-gantt-grid" style={{ left: `${m.left}%` }} aria-hidden="true" />
                  ))}
                  {kaizen && r.phase === 1 && (
                    <span
                      className="pj-gantt-kaizen"
                      style={{ left: `${pos(kaizen.start)}%`, width: `${Math.max(0.4, pos(addDays(kaizen.end, 1)) - pos(kaizen.start))}%` }}
                      title={`Kaizen days ${fmtDate(kaizen.start, false)} – ${fmtDate(kaizen.end)}`}
                    />
                  )}
                  {dated && (
                    <div className={`pj-gantt-bar${cls}${onFill}`} style={{ left: `${left}%`, width: `${Math.max(0.6, right - left)}%` }} title={tip}>
                      {r.percent !== undefined && <span className="pj-gantt-fill" style={{ width: `${r.percent}%` }} />}
                      <span className="pj-gantt-bar-text">{r.percent !== undefined ? `${r.percent}%` : ''}</span>
                    </div>
                  )}
                  <span className="sr-only">{tip}</span>
                </div>
              </div>
            );
          })}
          {showToday && todayPos !== null && (
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: 'var(--pj-label-w)', right: 0, pointerEvents: 'none' }}>
              <span className="pj-gantt-today" style={{ left: `${todayPos}%` }}>
                <span className="pj-gantt-today-label">Today</span>
              </span>
            </div>
          )}
        </div>
      </div>
      <div className="pj-gantt-legend">
        <span>
          <span className="pj-legend-swatch" style={{ background: 'var(--color-info)' }} />
          Steps done
        </span>
        <span>
          <span className="pj-legend-swatch" style={{ background: 'var(--color-success)' }} />
          Phase complete
        </span>
        <span>
          <span className="pj-legend-swatch" style={{ background: 'var(--color-danger)' }} />
          Behind plan
        </span>
        {kaizen && (
          <span>
            <span className="pj-legend-swatch" style={{ background: 'rgba(91, 63, 181, 0.25)', borderColor: 'var(--color-purple-border)' }} />
            Kaizen days
          </span>
        )}
      </div>
    </div>
  );
};

import React from 'react';
import { CheckCircle2, Circle, CircleDot } from 'lucide-react';
import type { PhaseDefinition, PhaseHealth, ProjectStatus, StepStatus } from '../../types/projects';

/** Shared labels, chips and helpers for the 5S project pages. */

export const STEP_STATUS_LABELS: Record<StepStatus, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', DONE: 'Done' };
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = { ACTIVE: 'Active', ON_HOLD: 'On hold', COMPLETED: 'Completed' };
export const PHASE_HEALTH_LABELS: Record<PhaseHealth, string> = {
  DONE: 'Done',
  LATE: 'Behind plan',
  ACTIVE: 'In its planned window',
  UPCOMING: 'Upcoming',
  UNPLANNED: 'No dates',
};

export const projectStatusVariant = (s: ProjectStatus) => (s === 'ACTIVE' ? 'info' : s === 'COMPLETED' ? 'success' : 'warning');

/** Compact status chip: icon + label, coloured by status. */
export const StepStatusChip: React.FC<{ status: StepStatus; label?: string; compact?: boolean; title?: string }> = ({ status, label, compact, title }) => (
  <span className={`pj-chip pj-chip-${status.toLowerCase()}${compact ? ' pj-chip-compact' : ''}`} title={title}>
    <StepStatusIcon status={status} size={compact ? 12 : 13} />
    <span>{label ? `${label}: ${STEP_STATUS_LABELS[status]}` : STEP_STATUS_LABELS[status]}</span>
  </span>
);

export const StepStatusIcon: React.FC<{ status: StepStatus; size?: number }> = ({ status, size = 14 }) =>
  status === 'DONE' ? <CheckCircle2 size={size} aria-hidden="true" /> : status === 'IN_PROGRESS' ? <CircleDot size={size} aria-hidden="true" /> : <Circle size={size} aria-hidden="true" />;

/** A dot for dense grids (area x phase); the label is in the title and for screen readers. */
export const StatusDot: React.FC<{ status: StepStatus; label: string }> = ({ status, label }) => (
  <span className={`pj-dot pj-dot-${status.toLowerCase()}`} title={`${label}: ${STEP_STATUS_LABELS[status]}`}>
    <span className="sr-only">{`${label}: ${STEP_STATUS_LABELS[status]}`}</span>
  </span>
);

const DAY_MS = 86400000;

export const fmtDate = (value: string | Date | null | undefined, withYear = true): string => {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
};

/** yyyy-mm-dd in local time, for <input type="date">. */
export const toInputDate = (value: string | Date | null | undefined): string => {
  if (!value) return '';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY_MS);
export const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY_MS);

/**
 * Same default schedule the server generates (implementation-plan.ts defaultPhasePlan): the phases follow each
 * other, scaled to fit between the start and the target end. Used to preview the Gantt chart before creating.
 */
export function previewPhasePlan(phases: PhaseDefinition[], start: Date, end: Date): Array<{ phase: number; plannedStart: Date; plannedEnd: Date }> {
  const totalDays = Math.max(phases.length, daysBetween(start, end));
  const totalWeeks = phases.reduce((sum, p) => sum + p.weeks, 0) || 1;
  let cursor = 0;
  return phases.map((p, i) => {
    const days = i === phases.length - 1 ? Math.max(1, totalDays - cursor) : Math.max(1, Math.round((p.weeks / totalWeeks) * totalDays));
    const plannedStart = addDays(start, cursor);
    cursor += days;
    return { phase: p.phase, plannedStart, plannedEnd: addDays(start, cursor - 1) };
  });
}

/** Saves a downloaded file through a temporary link. */
export const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** Fills a catalogue link template with the area's location. */
export const stepLink = (template: string | undefined, locationId: string | null): string | null => {
  if (!template) return null;
  if (template.includes('{locationId}')) return locationId ? template.replace('{locationId}', encodeURIComponent(locationId)) : null;
  return template;
};

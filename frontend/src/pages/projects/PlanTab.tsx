import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Hand, RotateCcw, Zap } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getApiErrorMessage } from '../../services/api';
import { projectsApi } from '../../services/api-projects';
import type { ProjectArea, StepDefinition, StepResult } from '../../types/projects';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { FormField } from '../../components/ui/FormField';
import { ProgressBar } from '../../components/ui/ProgressBar';
import type { ProjectTabProps } from './ProjectDetailPage';
import { fmtDate, PHASE_HEALTH_LABELS, stepLink, StepStatusChip } from './projectUi';

interface PlanTabProps extends ProjectTabProps {
  onOpenStoryboard: (areaId: string) => void;
  onOpenAreas: () => void;
  onOpenSettings: () => void;
}

interface ConfirmTarget {
  step: StepDefinition;
  area: ProjectArea | null;
}

const HEALTH_VARIANT = { DONE: 'success', LATE: 'danger', ACTIVE: 'info', UPCOMING: 'neutral', UNPLANNED: 'neutral' } as const;
/** Steps worked on inside this project's own tabs rather than elsewhere in the app. */
const STORYBOARD_STEPS = ['2.2', '2.4'];
const TEAM_STEPS = ['1.2'];
const SETTINGS_STEPS = ['1.4', '1.6', '3.1', '3.2'];

/**
 * The client's plan, phase by phase: every step with how it is completed and its live status. Project steps show one
 * status; area steps show one row per area. Steps with no record to check can be confirmed by hand.
 */
export const PlanTab: React.FC<PlanTabProps> = ({ project, catalogue, onUpdated, onOpenStoryboard, onOpenAreas, onOpenSettings }) => {
  const { addToast } = useApp();
  const [open, setOpen] = useState<Set<number>>(() => new Set(project.currentPhase ? [project.currentPhase] : [1]));
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState<string | null>(null);

  const toggle = (phase: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(phase)) next.delete(phase);
      else next.add(phase);
      return next;
    });

  const save = async (step: StepDefinition, area: ProjectArea | null, done: boolean, text?: string) => {
    const key = `${step.key}|${area?.id ?? 'P'}`;
    setSaving(key);
    try {
      onUpdated(await projectsApi.setStep(project.id, step.key, { areaId: area?.id, done, note: text?.trim() || undefined }));
      addToast({ type: 'success', title: done ? 'Step confirmed' : 'Confirmation removed', message: `${step.key} ${step.title}${area ? ` · ${area.location.name}` : ''}` });
      setConfirm(null);
      setNote('');
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: getApiErrorMessage(err, 'The step could not be updated.') });
    } finally {
      setSaving(null);
    }
  };

  /** Where the work for a step is done: a tab of this project, or a page elsewhere in the app. */
  const goTo = (step: StepDefinition, area: ProjectArea | null) => {
    if (area && STORYBOARD_STEPS.includes(step.key)) {
      return (
        <Button variant="ghost" size="sm" onClick={() => onOpenStoryboard(area.id)}>
          Open storyboard
        </Button>
      );
    }
    if (TEAM_STEPS.includes(step.key)) {
      return (
        <Button variant="ghost" size="sm" onClick={onOpenAreas}>
          Choose team
        </Button>
      );
    }
    if (SETTINGS_STEPS.includes(step.key) && project.permissions.canManage) {
      return (
        <Button variant="ghost" size="sm" onClick={onOpenSettings}>
          Edit
        </Button>
      );
    }
    const href = stepLink(step.link, area?.location.id ?? null);
    if (!href) return null;
    return (
      <Link to={href} className="btn btn-ghost btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        Go <ExternalLink size={13} />
      </Link>
    );
  };

  const manualControls = (step: StepDefinition, result: StepResult, area: ProjectArea | null) => {
    if (step.manual === 'NONE') return null;
    const allowed = area ? area.canEdit : project.permissions.canManage;
    if (!allowed) return null;
    const key = `${step.key}|${area?.id ?? 'P'}`;
    if (result.manual) {
      return (
        <Button variant="ghost" size="sm" icon={<RotateCcw size={13} />} onClick={() => save(step, area, false)} loading={saving === key}>
          Undo
        </Button>
      );
    }
    if (result.status === 'DONE') return null;
    return (
      <Button
        variant="outline"
        size="sm"
        icon={<CheckCircle2 size={13} />}
        onClick={() => {
          setNote('');
          setConfirm({ step, area });
        }}
      >
        Confirm
      </Button>
    );
  };

  const manualInfo = (r: StepResult) =>
    r.manual ? (
      <span className="pj-manual-note">
        <Hand size={12} /> Confirmed by {r.manual.completedBy?.name ?? 'a former user'} on {fmtDate(r.manual.completedAt)}
      </span>
    ) : null;

  const modeBadge = (step: StepDefinition) =>
    step.manual === 'ONLY' ? (
      <span className="pj-tag-scope" title="Confirmed by hand">
        <Hand size={11} style={{ verticalAlign: '-1px' }} /> By hand
      </span>
    ) : (
      <span className="pj-tag-scope" title={step.manual === 'CONFIRM' ? 'Tracked automatically; can also be confirmed by hand' : 'Tracked automatically'}>
        <Zap size={11} style={{ verticalAlign: '-1px' }} /> Automatic
      </span>
    );

  return (
    <div>
      {project.phases.map((phase) => {
        const steps = catalogue.steps.filter((s) => s.phase === phase.phase);
        const isOpen = open.has(phase.phase);
        return (
          <section key={phase.phase} className="pj-phase" aria-labelledby={`phase-${phase.phase}`}>
            <button type="button" className="pj-phase-head" onClick={() => toggle(phase.phase)} aria-expanded={isOpen}>
              {isOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
              <span className={`pj-phase-num${phase.status === 'DONE' ? ' is-done' : ''}`}>{phase.phase}</span>
              <span style={{ minWidth: 0 }}>
                <span id={`phase-${phase.phase}`} className="pj-phase-title">
                  Phase {phase.phase}: {phase.title}
                </span>
                <span className="pj-phase-sub" style={{ display: 'block' }}>
                  {phase.plannedStart ? `${fmtDate(phase.plannedStart, false)} – ${fmtDate(phase.plannedEnd)}` : 'No dates'} · {steps.length} step{steps.length === 1 ? '' : 's'}
                </span>
              </span>
              <span className="pj-phase-progress">
                <Badge variant={HEALTH_VARIANT[phase.health]}>{PHASE_HEALTH_LABELS[phase.health]}</Badge>
                <span style={{ width: 110 }}>
                  <ProgressBar value={phase.percent} height={6} color={phase.health === 'LATE' ? 'danger' : phase.status === 'DONE' ? 'success' : 'primary'} ariaLabel={`Phase ${phase.phase} steps done`} />
                </span>
                <span style={{ fontSize: '12px', fontWeight: 600, minWidth: 48, textAlign: 'right' }}>
                  {phase.done}/{phase.total}
                </span>
              </span>
            </button>

            {isOpen &&
              steps.map((step) => {
                if (step.scope === 'PROJECT') {
                  const r = project.projectSteps.find((s) => s.key === step.key);
                  if (!r) return null;
                  return (
                    <div key={step.key} className="pj-step">
                      <div className="pj-step-head">
                        <span className="pj-step-key">{step.key}</span>
                        <div style={{ flex: 1, minWidth: 220 }}>
                          <div className="pj-step-title">{step.title}</div>
                          <div className="pj-step-how">
                            {modeBadge(step)} · Whole project · {step.how}
                          </div>
                          <div className="pj-step-detail">{r.detail}</div>
                          {manualInfo(r)}
                        </div>
                        <div className="pj-step-side">
                          <StepStatusChip status={r.status} />
                          {goTo(step, null)}
                          {manualControls(step, r, null)}
                        </div>
                      </div>
                    </div>
                  );
                }
                const rows = project.areas.map((a) => ({ area: a, r: a.steps.find((s) => s.key === step.key) })).filter((x): x is { area: ProjectArea; r: StepResult } => !!x.r);
                const done = rows.filter((x) => x.r.status === 'DONE').length;
                const started = rows.filter((x) => x.r.status === 'IN_PROGRESS').length;
                const overall = rows.length && done === rows.length ? 'DONE' : done || started ? 'IN_PROGRESS' : 'NOT_STARTED';
                return (
                  <div key={step.key} className="pj-step">
                    <div className="pj-step-head">
                      <span className="pj-step-key">{step.key}</span>
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div className="pj-step-title">{step.title}</div>
                        <div className="pj-step-how">
                          {modeBadge(step)} · Every area · {step.how}
                        </div>
                      </div>
                      <div className="pj-step-side">
                        <StepStatusChip status={overall} label={`${done} of ${rows.length} areas`} />
                      </div>
                    </div>
                    {rows.length > 0 && (
                      <div className="pj-step-areas">
                        {rows.map(({ area, r }) => (
                          <div key={area.id} className="pj-step-area">
                            <span style={{ fontWeight: 600 }}>{area.location.name}</span>
                            <StepStatusChip status={r.status} compact />
                            <span className="pj-step-area-detail">
                              {r.detail}
                              {r.manual && (
                                <>
                                  <br />
                                  {manualInfo(r)}
                                </>
                              )}
                            </span>
                            <span style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                              {goTo(step, area)}
                              {manualControls(step, r, area)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
          </section>
        );
      })}

      <Modal
        isOpen={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm ? `Confirm step ${confirm.step.key}` : ''}
        subtitle={confirm ? `${confirm.step.title}${confirm.area ? ` · ${confirm.area.location.name}` : ''}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              icon={<CheckCircle2 size={16} />}
              loading={!!confirm && saving === `${confirm.step.key}|${confirm.area?.id ?? 'P'}`}
              onClick={() => confirm && save(confirm.step, confirm.area, true, note)}
            >
              Confirm
            </Button>
          </>
        }
      >
        {confirm && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>{confirm.step.how}</div>
            <FormField label="Note" hint="What was done, so others can see it later (shown with the step).">
              {(c) => <textarea {...c} className="form-textarea" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
            </FormField>
          </div>
        )}
      </Modal>
    </div>
  );
};

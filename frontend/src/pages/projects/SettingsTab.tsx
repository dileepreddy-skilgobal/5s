import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarRange, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { api, getApiErrorMessage } from '../../services/api';
import { areasApi } from '../../services/api-areas';
import { projectsApi } from '../../services/api-projects';
import type { Location, User } from '../../types';
import type { ProjectStatus } from '../../types/projects';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { FormField } from '../../components/ui/FormField';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import type { ProjectTabProps } from './ProjectDetailPage';
import { fmtDate, PROJECT_STATUS_LABELS, toInputDate } from './projectUi';

/**
 * Project settings for managers: details, status, dates, the launch and sort decisions (kaizen days, vision, sorting
 * criteria, red-tag area) and the phase dates behind the Gantt chart. Others see the same values read-only.
 */
export const SettingsTab: React.FC<ProjectTabProps> = ({ project, onUpdated }) => {
  const navigate = useNavigate();
  const { addToast } = useApp();
  const canManage = project.permissions.canManage;
  const [users, setUsers] = useState<User[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [saving, setSaving] = useState(false);
  const [savingPhases, setSavingPhases] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initial = useMemo(
    () => ({
      name: project.name,
      description: project.description ?? '',
      status: project.status,
      championId: project.champion?.id ?? '',
      startDate: toInputDate(project.startDate),
      targetEndDate: toInputDate(project.targetEndDate),
      kaizenStartDate: toInputDate(project.kaizenStartDate),
      kaizenEndDate: toInputDate(project.kaizenEndDate),
      vision: project.vision ?? '',
      sortingCriteria: project.sortingCriteria ?? '',
      redTagAreaId: project.redTagArea?.id ?? '',
    }),
    [project],
  );
  const [form, setForm] = useState(initial);
  useEffect(() => setForm(initial), [initial]);

  const initialPhases = useMemo(
    () => project.phases.map((p) => ({ phase: p.phase, title: p.title, plannedStart: toInputDate(p.plannedStart), plannedEnd: toInputDate(p.plannedEnd) })),
    [project],
  );
  const [phases, setPhases] = useState(initialPhases);
  useEffect(() => setPhases(initialPhases), [initialPhases]);

  useEffect(() => {
    if (!canManage) return;
    Promise.all([api.getUsers(), areasApi.getLocations({ status: 'ACTIVE' })])
      .then(([u, l]) => {
        setUsers(u.filter((x) => x.status === 'ACTIVE'));
        // Red-tag zones first: they are the natural choice for step 3.2
        setLocations([...l].sort((a, b) => Number(b.locationType === 'RED_TAG_ZONE') - Number(a.locationType === 'RED_TAG_ZONE') || a.name.localeCompare(b.name)));
      })
      .catch(() => undefined);
  }, [canManage]);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const phasesDirty = JSON.stringify(phases) !== JSON.stringify(initialPhases);

  const save = async () => {
    if (form.name.trim().length < 3) return setError('The project name needs at least 3 characters.');
    if (!form.startDate || !form.targetEndDate || form.targetEndDate <= form.startDate) return setError('The target end date must be after the start date.');
    if (!!form.kaizenStartDate !== !!form.kaizenEndDate) return setError('Set both kaizen days (first and last), or neither.');
    if (form.kaizenStartDate && form.kaizenEndDate < form.kaizenStartDate) return setError('The last kaizen day must not be before the first.');
    setError(null);
    setSaving(true);
    try {
      onUpdated(
        await projectsApi.update(project.id, {
          name: form.name.trim(),
          description: form.description.trim() || null,
          status: form.status,
          championId: form.championId || null,
          startDate: form.startDate,
          targetEndDate: form.targetEndDate,
          kaizenStartDate: form.kaizenStartDate || null,
          kaizenEndDate: form.kaizenEndDate || null,
          vision: form.vision.trim() || null,
          sortingCriteria: form.sortingCriteria.trim() || null,
          redTagAreaId: form.redTagAreaId || null,
        }),
      );
      addToast({ type: 'success', title: 'Project saved', message: project.code });
    } catch (err) {
      setError(getApiErrorMessage(err, 'The project could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const savePhases = async () => {
    const bad = phases.find((p) => !p.plannedStart || !p.plannedEnd || p.plannedEnd < p.plannedStart);
    if (bad) {
      addToast({ type: 'warning', title: 'Check the dates', message: `Phase ${bad.phase} needs a start and an end on or after the start.` });
      return;
    }
    setSavingPhases(true);
    try {
      onUpdated(await projectsApi.setPhases(project.id, phases.map(({ phase, plannedStart, plannedEnd }) => ({ phase, plannedStart, plannedEnd }))));
      addToast({ type: 'success', title: 'Phase dates saved', message: 'The Gantt chart is updated.' });
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: getApiErrorMessage(err, 'The phase dates could not be saved.') });
    } finally {
      setSavingPhases(false);
    }
  };

  const resetPhases = async () => {
    setSavingPhases(true);
    try {
      onUpdated(await projectsApi.resetPhases(project.id));
      addToast({ type: 'success', title: 'Phase dates recalculated', message: 'Spread over the project start and target end.' });
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: getApiErrorMessage(err, 'The phase dates could not be recalculated.') });
    } finally {
      setSavingPhases(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await projectsApi.remove(project.id);
      addToast({ type: 'success', title: 'Project deleted', message: project.code });
      navigate('/projects');
    } catch (err) {
      addToast({ type: 'error', title: 'Not deleted', message: getApiErrorMessage(err, 'The project could not be deleted.') });
      setDeleting(false);
    }
  };

  if (!canManage) {
    return (
      <Card title="Project settings" subtitle="Only an organization administrator, plant head or 5S coordinator can change these.">
        <dl className="pj-kv">
          <dt>Status</dt>
          <dd>{PROJECT_STATUS_LABELS[project.status]}</dd>
          <dt>Dates</dt>
          <dd>
            {fmtDate(project.startDate)} – {fmtDate(project.targetEndDate)}
          </dd>
          <dt>Champion</dt>
          <dd>{project.champion?.name ?? '—'}</dd>
          <dt>Kaizen days</dt>
          <dd>{project.kaizenStartDate ? `${fmtDate(project.kaizenStartDate)} – ${fmtDate(project.kaizenEndDate)}` : '—'}</dd>
          <dt>Vision</dt>
          <dd>{project.vision ?? '—'}</dd>
          <dt>Sorting criteria</dt>
          <dd>{project.sortingCriteria ?? '—'}</dd>
          <dt>Red-tag area</dt>
          <dd>{project.redTagArea ? `${project.redTagArea.name} (${project.redTagArea.areaCode})` : '—'}</dd>
          <dt>Created by</dt>
          <dd>{project.createdBy?.name ?? '—'}</dd>
        </dl>
      </Card>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Card
        title="Project details"
        actions={
          <Button variant="primary" size="sm" icon={<Save size={14} />} onClick={save} loading={saving} disabled={!dirty}>
            Save changes
          </Button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="pj-form-grid">
            <FormField label="Project name" required>
              {(c) => <input {...c} className="form-input" value={form.name} onChange={set('name')} maxLength={120} />}
            </FormField>
            <FormField label="Status">
              {(c) => (
                <select {...c} className="form-select" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as ProjectStatus }))}>
                  {(Object.keys(PROJECT_STATUS_LABELS) as ProjectStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {PROJECT_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
            <FormField label="Programme champion">
              {(c) => (
                <select {...c} className="form-select" value={form.championId} onChange={set('championId')}>
                  <option value="">Not chosen</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.firstName} {u.lastName}
                    </option>
                  ))}
                  {form.championId && !users.some((u) => u.id === form.championId) && <option value={form.championId}>{project.champion?.name}</option>}
                </select>
              )}
            </FormField>
          </div>
          <FormField label="Objective">{(c) => <textarea {...c} className="form-textarea" rows={2} maxLength={1000} value={form.description} onChange={set('description')} />}</FormField>
          <div className="pj-form-grid">
            <FormField label="Start date" required>
              {(c) => <input {...c} type="date" className="form-input" value={form.startDate} onChange={set('startDate')} />}
            </FormField>
            <FormField label="Target end date" required>
              {(c) => <input {...c} type="date" className="form-input" value={form.targetEndDate} min={form.startDate} onChange={set('targetEndDate')} />}
            </FormField>
            <FormField label="First kaizen day" hint="Step 1.4">
              {(c) => <input {...c} type="date" className="form-input" value={form.kaizenStartDate} onChange={set('kaizenStartDate')} />}
            </FormField>
            <FormField label="Last kaizen day">
              {(c) => <input {...c} type="date" className="form-input" value={form.kaizenEndDate} min={form.kaizenStartDate || undefined} onChange={set('kaizenEndDate')} />}
            </FormField>
          </div>
          <FormField label="5S vision for the factory" hint="Step 1.6. Confirm the step on the Plan tab once it has been communicated.">
            {(c) => <textarea {...c} className="form-textarea" rows={2} maxLength={1000} value={form.vision} onChange={set('vision')} />}
          </FormField>
          <FormField label="Criteria for sorting" hint="Step 3.1: what counts as unneeded, e.g. not used in 30 days, broken, surplus, no owner.">
            {(c) => <textarea {...c} className="form-textarea" rows={3} maxLength={2000} value={form.sortingCriteria} onChange={set('sortingCriteria')} />}
          </FormField>
          <FormField label="Red-tag area" hint="Step 3.2: where red-tagged items are taken while a decision is made.">
            {(c) => (
              <select {...c} className="form-select" value={form.redTagAreaId} onChange={set('redTagAreaId')}>
                <option value="">Not chosen</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.areaCode}){l.locationType === 'RED_TAG_ZONE' ? ' · red-tag zone' : ''}
                  </option>
                ))}
                {form.redTagAreaId && !locations.some((l) => l.id === form.redTagAreaId) && project.redTagArea && (
                  <option value={project.redTagArea.id}>
                    {project.redTagArea.name} ({project.redTagArea.areaCode})
                  </option>
                )}
              </select>
            )}
          </FormField>
          {error && (
            <div className="pj-alert pj-alert-danger" role="alert">
              {error}
            </div>
          )}
        </div>
      </Card>

      <Card
        title="Phase dates"
        subtitle="The bars of the Gantt chart. Phases may overlap."
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={resetPhases} loading={savingPhases && !phasesDirty}>
              Recalculate from project dates
            </Button>
            <Button variant="primary" size="sm" icon={<CalendarRange size={14} />} onClick={savePhases} loading={savingPhases && phasesDirty} disabled={!phasesDirty}>
              Save phase dates
            </Button>
          </div>
        }
        noPadding
      >
        <div className="enterprise-table-container">
          <table className="enterprise-table">
            <thead>
              <tr>
                <th>Phase</th>
                <th>Planned start</th>
                <th>Planned end</th>
                <th>Length</th>
              </tr>
            </thead>
            <tbody>
              {phases.map((p, i) => {
                const days = p.plannedStart && p.plannedEnd ? Math.round((new Date(p.plannedEnd).getTime() - new Date(p.plannedStart).getTime()) / 86400000) + 1 : null;
                return (
                  <tr key={p.phase}>
                    <td style={{ fontWeight: 600 }}>
                      {p.phase}. {p.title}
                    </td>
                    <td>
                      <input
                        type="date"
                        className="form-input"
                        aria-label={`Phase ${p.phase} start`}
                        value={p.plannedStart}
                        onChange={(e) => setPhases(phases.map((x, j) => (j === i ? { ...x, plannedStart: e.target.value } : x)))}
                      />
                    </td>
                    <td>
                      <input
                        type="date"
                        className="form-input"
                        aria-label={`Phase ${p.phase} end`}
                        value={p.plannedEnd}
                        min={p.plannedStart || undefined}
                        onChange={(e) => setPhases(phases.map((x, j) => (j === i ? { ...x, plannedEnd: e.target.value } : x)))}
                      />
                    </td>
                    <td style={{ whiteSpace: 'nowrap', color: days !== null && days < 1 ? 'var(--color-danger)' : undefined }}>{days !== null ? `${days} day${days === 1 ? '' : 's'}` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Delete project" subtitle="The project, its plan and slides are removed from the list. Area records (audits, red tags, photos) are not affected.">
        <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => setDeleteOpen(true)}>
          Delete project
        </Button>
      </Card>

      <ConfirmDialog
        isOpen={deleteOpen}
        title={`Delete ${project.code}?`}
        message={`"${project.name}" will be removed. This is kept in the activity history.`}
        confirmLabel="Delete project"
        tone="danger"
        busy={deleting}
        onConfirm={remove}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
};

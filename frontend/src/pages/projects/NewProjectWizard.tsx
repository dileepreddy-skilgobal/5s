import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, FileSpreadsheet, MapPin } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { api, getApiErrorMessage } from '../../services/api';
import { areasApi } from '../../services/api-areas';
import { projectsApi } from '../../services/api-projects';
import type { Location, User } from '../../types';
import type { ProjectCatalogue } from '../../types/projects';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { FormField } from '../../components/ui/FormField';
import { LoadingState } from '../../components/ui/StateViews';
import { AreaImportModal, AreaPicker } from './AreaPicker';
import { ProjectGantt } from './ProjectGantt';
import { addDays, previewPhasePlan, toInputDate } from './projectUi';

interface NewProjectWizardProps {
  isOpen: boolean;
  onClose: () => void;
  catalogue: ProjectCatalogue | null;
}

const STEPS = ['Identify the project', 'Zones & areas', 'Plan'] as const;
/** Default rollout length when the target end is not chosen yet (the default phase plan adds up to 18 weeks). */
const DEFAULT_WEEKS = 18;

/**
 * Project identification → project creation, in three steps: what the project is, which zones and areas it covers
 * (picked or imported from Excel), and the plan (Gantt preview from the dates, plus the kaizen days).
 */
export const NewProjectWizard: React.FC<NewProjectWizardProps> = ({ isOpen, onClose, catalogue }) => {
  const navigate = useNavigate();
  const { addToast, can } = useApp();
  const [step, setStep] = useState(0);
  const [locations, setLocations] = useState<Location[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const today = toInputDate(new Date());
  const [form, setForm] = useState({
    name: '',
    description: '',
    vision: '',
    championId: '',
    startDate: today,
    targetEndDate: toInputDate(addDays(new Date(), DEFAULT_WEEKS * 7)),
    kaizenStartDate: '',
    kaizenEndDate: '',
  });
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const loadLocations = async () => {
    const list = await areasApi.getLocations({ status: 'ACTIVE' });
    setLocations(list);
    return list;
  };

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setError(null);
    Promise.all([loadLocations(), api.getUsers()])
      .then(([, u]) => setUsers(u.filter((x) => x.status === 'ACTIVE')))
      .catch((err) => setError(getApiErrorMessage(err, 'Areas and people could not be loaded.')))
      .finally(() => setLoading(false));
  }, [isOpen]);

  const reset = () => {
    setStep(0);
    setSelected(new Set());
    setError(null);
    setForm((f) => ({ ...f, name: '', description: '', vision: '', championId: '', kaizenStartDate: '', kaizenEndDate: '' }));
  };

  const close = () => {
    reset();
    onClose();
  };

  const datesValid = form.startDate && form.targetEndDate && form.targetEndDate > form.startDate;
  const kaizenValid = (!form.kaizenStartDate && !form.kaizenEndDate) || (form.kaizenStartDate && form.kaizenEndDate && form.kaizenEndDate >= form.kaizenStartDate);
  const stepError = (): string | null => {
    if (step === 0) {
      if (form.name.trim().length < 3) return 'Give the project a name (at least 3 characters).';
      if (!datesValid) return 'The target end date must be after the start date.';
    }
    if (step === 2 && !kaizenValid) return 'Set both kaizen days (first and last), or leave both empty.';
    return null;
  };

  const next = () => {
    const problem = stepError();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const preview = useMemo(() => {
    if (!catalogue || !datesValid) return [];
    const plan = previewPhasePlan(catalogue.phases, new Date(`${form.startDate}T00:00:00`), new Date(`${form.targetEndDate}T00:00:00`));
    return plan.map((p) => ({ ...p, title: catalogue.phases.find((d) => d.phase === p.phase)?.title ?? `Phase ${p.phase}` }));
  }, [catalogue, datesValid, form.startDate, form.targetEndDate]);

  const create = async () => {
    const problem = stepError();
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const project = await projectsApi.create({
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        vision: form.vision.trim() || undefined,
        championId: form.championId || undefined,
        startDate: form.startDate,
        targetEndDate: form.targetEndDate,
        kaizenStartDate: form.kaizenStartDate || undefined,
        kaizenEndDate: form.kaizenEndDate || undefined,
        locationIds: [...selected],
      });
      addToast({ type: 'success', title: 'Project created', message: `${project.code} is ready. Next: choose each area's team.` });
      reset();
      onClose();
      navigate(`/projects/${project.id}`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'The project could not be created.'));
    } finally {
      setSaving(false);
    }
  };

  const onImported = async (areaCodes: string[]) => {
    setImportOpen(false);
    try {
      const list = await loadLocations();
      const codes = new Set(areaCodes);
      const added = list.filter((l) => codes.has(l.areaCode.toUpperCase())).map((l) => l.id);
      setSelected((prev) => new Set([...prev, ...added]));
      addToast({ type: 'success', title: 'Areas imported', message: `${added.length} area${added.length === 1 ? '' : 's'} added and ticked for this project.` });
    } catch (err) {
      setError(getApiErrorMessage(err, 'The areas were imported but could not be reloaded.'));
    }
  };

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={close}
        title="New 5S project"
        subtitle="Identify the project, choose its zones and areas, then confirm the plan."
        maxWidth="820px"
        footer={
          <>
            {step > 0 ? (
              <Button variant="secondary" icon={<ArrowLeft size={16} />} onClick={() => setStep((s) => s - 1)}>
                Back
              </Button>
            ) : (
              <Button variant="secondary" onClick={close}>
                Cancel
              </Button>
            )}
            {step < STEPS.length - 1 ? (
              <Button variant="primary" icon={<ArrowRight size={16} />} onClick={next}>
                Next
              </Button>
            ) : (
              <Button variant="primary" icon={<Check size={16} />} onClick={create} loading={saving}>
                Create project
              </Button>
            )}
          </>
        }
      >
        <ol className="pj-stepper" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label} className={`pj-stepper-item${i === step ? ' is-active' : ''}${i < step ? ' is-done' : ''}`} aria-current={i === step ? 'step' : undefined}>
              <span className="pj-stepper-num">{i < step ? <Check size={13} /> : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>

        {loading ? (
          <LoadingState label="Loading areas and people…" />
        ) : (
          <>
            {step === 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <FormField label="Project name" required>
                  {(c) => <input {...c} className="form-input" value={form.name} onChange={set('name')} maxLength={120} placeholder="e.g. Plant 1 5S rollout" />}
                </FormField>
                <FormField label="Objective" hint="What the project should achieve, in a sentence or two.">
                  {(c) => <textarea {...c} className="form-textarea" rows={2} value={form.description} onChange={set('description')} maxLength={1000} />}
                </FormField>
                <div className="pj-form-grid">
                  <FormField label="Programme champion" hint="Sponsor who leads the initiative (phase 1).">
                    {(c) => (
                      <select {...c} className="form-select" value={form.championId} onChange={set('championId')}>
                        <option value="">Choose later</option>
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.firstName} {u.lastName}
                            {u.jobTitle ? ` · ${u.jobTitle}` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                  </FormField>
                  <FormField label="Start date" required>
                    {(c) => <input {...c} type="date" className="form-input" value={form.startDate} onChange={set('startDate')} />}
                  </FormField>
                  <FormField label="Target end date" required>
                    {(c) => <input {...c} type="date" className="form-input" value={form.targetEndDate} min={form.startDate} onChange={set('targetEndDate')} />}
                  </FormField>
                </div>
                <FormField label="5S vision for the factory" hint="Step 1.6. You can also write it later.">
                  {(c) => (
                    <textarea
                      {...c}
                      className="form-textarea"
                      rows={2}
                      value={form.vision}
                      onChange={set('vision')}
                      maxLength={1000}
                      placeholder="e.g. A safe, clean plant where anyone can find what they need within 30 seconds."
                    />
                  )}
                </FormField>
              </div>
            )}

            {step === 1 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ fontSize: '13px', color: 'var(--text-secondary)', flex: 1, minWidth: 240 }}>
                    Step 1.1: tick the areas this project covers. Areas are grouped by their zone. {selected.size} selected.
                  </div>
                  {can('ORG_ADMINS') && (
                    <Button variant="outline" size="sm" icon={<FileSpreadsheet size={15} />} onClick={() => setImportOpen(true)}>
                      Import areas from Excel
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" icon={<MapPin size={15} />} onClick={() => window.open('/locations', '_blank', 'noopener')}>
                    Open locations
                  </Button>
                </div>
                <AreaPicker locations={locations} selected={selected} onChange={setSelected} />
                {selected.size === 0 && (
                  <div className="pj-alert pj-alert-info">You can create the project without areas and add them later, but steps 1.2 onwards need areas.</div>
                )}
              </div>
            )}

            {step === 2 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  The seven phases are spread over the project dates. You can move each phase's dates after creating the project.
                </div>
                {preview.length > 0 && (
                  <ProjectGantt
                    rows={preview.map((p) => ({ phase: p.phase, title: p.title, plannedStart: p.plannedStart, plannedEnd: p.plannedEnd }))}
                    kaizen={form.kaizenStartDate && form.kaizenEndDate && kaizenValid ? { start: new Date(`${form.kaizenStartDate}T00:00:00`), end: new Date(`${form.kaizenEndDate}T00:00:00`) } : null}
                  />
                )}
                <div className="pj-form-grid">
                  <FormField label="First kaizen day" hint="Step 1.4: freeze the days for the kaizen program.">
                    {(c) => <input {...c} type="date" className="form-input" value={form.kaizenStartDate} min={form.startDate} max={form.targetEndDate} onChange={set('kaizenStartDate')} />}
                  </FormField>
                  <FormField label="Last kaizen day">
                    {(c) => <input {...c} type="date" className="form-input" value={form.kaizenEndDate} min={form.kaizenStartDate || form.startDate} max={form.targetEndDate} onChange={set('kaizenEndDate')} />}
                  </FormField>
                </div>
                <div className="pj-alert pj-alert-info">
                  {selected.size} area{selected.size === 1 ? '' : 's'} will be added. Each area's owner becomes its first champion; you can change the champion and team next.
                </div>
              </div>
            )}
          </>
        )}

        {error && (
          <div className="pj-alert pj-alert-danger" role="alert" style={{ marginTop: '16px' }}>
            {error}
          </div>
        )}
      </Modal>
      <AreaImportModal isOpen={importOpen} onClose={() => setImportOpen(false)} onImported={(codes) => void onImported(codes)} />
    </>
  );
};

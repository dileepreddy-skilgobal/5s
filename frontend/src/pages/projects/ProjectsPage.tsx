import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarRange, FolderKanban, Plus, Rocket, Users } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getApiErrorMessage } from '../../services/api';
import { projectsApi } from '../../services/api-projects';
import type { ProjectCatalogue, ProjectListItem } from '../../types/projects';
import { PageHeader } from '../../components/ui/PageHeader';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { ProgressBar } from '../../components/ui/ProgressBar';
import { SummaryCard, SummaryGrid } from '../../components/ui/SummaryCard';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { NewProjectWizard } from './NewProjectWizard';
import { fmtDate, PROJECT_STATUS_LABELS, projectStatusVariant } from './projectUi';
import './projects.css';

/** 5S implementation projects: one card per project with its progress, current phase and first-two-S status. */
export const ProjectsPage: React.FC = () => {
  const { currentTenant, can } = useApp();
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [catalogue, setCatalogue] = useState<ProjectCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const canCreate = can('PROJECT_MANAGERS');

  const load = useCallback(async () => {
    if (!currentTenant) return;
    setLoading(true);
    setError(null);
    try {
      const [list, cat] = await Promise.all([projectsApi.list(), projectsApi.getCatalogue()]);
      setProjects(list);
      setCatalogue(cat);
    } catch (err) {
      setError(getApiErrorMessage(err, 'The projects could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [currentTenant]);

  useEffect(() => {
    load();
  }, [load]);

  const phaseTitle = (n: number | null) => (n ? catalogue?.phases.find((p) => p.phase === n)?.title ?? `Phase ${n}` : '—');
  const active = projects.filter((p) => p.status === 'ACTIVE');
  const totals = useMemo(
    () => ({
      areas: active.reduce((s, p) => s + p.areaCount, 0),
      late: active.filter((p) => p.latePhases > 0).length,
      avg: active.length ? Math.round(active.reduce((s, p) => s + p.progress.percent, 0) / active.length) : 0,
    }),
    [active],
  );

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <PageHeader
        title="5S projects"
        description="Roll out 5S area by area with the seven-phase plan: launch, workplace scan, sort, set in order, shine, standardize and sustain."
        actions={
          canCreate ? (
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => setWizardOpen(true)}>
              New project
            </Button>
          ) : undefined
        }
      />

      {loading ? (
        <LoadingState label="Loading projects…" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={<Rocket size={28} />}
          title="No 5S projects yet"
          description="Create a project, choose its zones and areas, and the app tracks every step of the plan as the work is recorded."
          action={
            canCreate ? (
              <Button variant="primary" icon={<Plus size={16} />} onClick={() => setWizardOpen(true)}>
                New project
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <SummaryGrid>
            <SummaryCard icon={<FolderKanban size={18} />} tone="primary" label="Active projects" value={active.length} />
            <SummaryCard icon={<Users size={18} />} tone="info" label="Areas in active projects" value={totals.areas} />
            <SummaryCard icon={<CalendarRange size={18} />} tone="success" label="Average progress" value={`${totals.avg}%`} hint="Share of plan steps done" />
            <SummaryCard icon={<AlertTriangle size={18} />} tone={totals.late ? 'danger' : 'neutral'} label="Behind plan" value={totals.late} hint="Projects with a phase past its end date" />
          </SummaryGrid>

          <div className="pj-grid">
            {projects.map((p) => (
              <Link key={p.id} to={`/projects/${p.id}`} className="pj-card" aria-label={`${p.name}, ${p.progress.percent}% done`}>
                <div className="pj-card-cover">
                  {p.coverPhotoUrl && <img src={p.coverPhotoUrl} alt="" loading="lazy" />}
                  <div className="pj-card-cover-text">
                    <span className="pj-card-code">{p.code}</span>
                    <Badge variant={projectStatusVariant(p.status)}>{PROJECT_STATUS_LABELS[p.status]}</Badge>
                  </div>
                </div>
                <div className="pj-card-body">
                  <h3 className="pj-card-title">{p.name}</h3>
                  <div className="pj-card-meta">
                    <span>
                      {fmtDate(p.startDate, false)} – {fmtDate(p.targetEndDate)}
                    </span>
                    {p.champion?.name && <span>Champion: {p.champion.name}</span>}
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '6px', color: 'var(--text-secondary)' }}>
                      <span>
                        {p.status === 'ACTIVE' && p.currentPhase ? `Now: ${p.currentPhase}. ${phaseTitle(p.currentPhase)}` : `${p.progress.done} of ${p.progress.total} steps done`}
                      </span>
                      <strong style={{ color: 'var(--text-primary)' }}>{p.progress.percent}%</strong>
                    </div>
                    <ProgressBar value={p.progress.percent} color={p.latePhases > 0 && p.status === 'ACTIVE' ? 'warning' : 'primary'} ariaLabel="Plan steps done" />
                    {p.latePhases > 0 && p.status === 'ACTIVE' && (
                      <div style={{ fontSize: '12px', color: 'var(--color-warning)', marginTop: '6px', display: 'flex', gap: '4px', alignItems: 'center' }}>
                        <AlertTriangle size={13} /> {p.latePhases} phase{p.latePhases === 1 ? '' : 's'} behind plan
                      </div>
                    )}
                  </div>
                  <div className="pj-card-stats">
                    <div className="pj-stat">
                      <div className="pj-stat-value">{p.areaCount}</div>
                      <div className="pj-stat-label">Areas</div>
                    </div>
                    <div className="pj-stat">
                      <div className="pj-stat-value">
                        {p.sortDone}/{p.areaCount}
                      </div>
                      <div className="pj-stat-label">Sorted</div>
                    </div>
                    <div className="pj-stat">
                      <div className="pj-stat-value">
                        {p.setInOrderDone}/{p.areaCount}
                      </div>
                      <div className="pj-stat-label">Set in order</div>
                    </div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}

      <NewProjectWizard isOpen={wizardOpen} onClose={() => setWizardOpen(false)} catalogue={catalogue} />
    </div>
  );
};

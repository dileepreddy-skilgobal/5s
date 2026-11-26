import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarRange, Download, Filter, Flag, LayoutDashboard, ListChecks, Presentation, Settings, Sparkles, Users } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getApiErrorMessage, getBlobApiErrorMessage } from '../../services/api';
import { projectsApi } from '../../services/api-projects';
import type { ProjectCatalogue, ProjectDetail, StoryboardFormat } from '../../types/projects';
import { PageHeader } from '../../components/ui/PageHeader';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Tabs, TabItem } from '../../components/ui/Tabs';
import { ProgressBar } from '../../components/ui/ProgressBar';
import { SummaryCard, SummaryGrid } from '../../components/ui/SummaryCard';
import { ErrorState, LoadingState, EmptyState } from '../../components/ui/StateViews';
import { ProjectGantt } from './ProjectGantt';
import { PlanTab } from './PlanTab';
import { AreasTab } from './AreasTab';
import { StoryboardTab } from './StoryboardTab';
import { SettingsTab } from './SettingsTab';
import { fmtDate, PROJECT_STATUS_LABELS, projectStatusVariant, saveBlob, StatusDot, StepStatusChip } from './projectUi';
import './projects.css';

type TabId = 'overview' | 'plan' | 'areas' | 'storyboard' | 'settings';
const TAB_IDS: TabId[] = ['overview', 'plan', 'areas', 'storyboard', 'settings'];

export interface ProjectTabProps {
  project: ProjectDetail;
  catalogue: ProjectCatalogue;
  /** Replaces the project with the version a change returned. */
  onUpdated: (next: ProjectDetail) => void;
  /** Reloads the project (e.g. while a picture is being made). */
  onRefresh: () => Promise<void>;
}

export const ProjectDetailPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const [params, setParams] = useSearchParams();
  const { addToast } = useApp();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [catalogue, setCatalogue] = useState<ProjectCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<StoryboardFormat | null>(null);
  const [storyArea, setStoryArea] = useState<string | null>(params.get('area'));

  const tabParam = params.get('tab') as TabId | null;
  const activeTab: TabId = tabParam && TAB_IDS.includes(tabParam) ? tabParam : 'overview';
  const selectTab = (tab: string, extra?: Record<string, string>) => {
    const next = new URLSearchParams(params);
    if (tab === 'overview') next.delete('tab');
    else next.set('tab', tab);
    next.delete('area');
    Object.entries(extra ?? {}).forEach(([k, v]) => next.set(k, v));
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      const [p, c] = await Promise.all([projectsApi.get(id), catalogue ? Promise.resolve(catalogue) : projectsApi.getCatalogue()]);
      setProject(p);
      setCatalogue(c);
    } catch (err) {
      setError(getApiErrorMessage(err, 'The project could not be loaded.'));
    } finally {
      setLoading(false);
    }
    // The catalogue never changes while the page is open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const exportDeck = async (format: StoryboardFormat) => {
    if (!project) return;
    setExporting(format);
    try {
      const { blob, filename } = await projectsApi.downloadStoryboard(project.id, format);
      saveBlob(blob, filename);
      addToast({ type: 'success', title: 'Storyboard ready', message: `${filename} downloaded.` });
    } catch (err) {
      addToast({ type: 'error', title: 'Export failed', message: await getBlobApiErrorMessage(err, 'The storyboard could not be exported.') });
    } finally {
      setExporting(null);
    }
  };

  const openStoryboard = (areaId: string) => {
    setStoryArea(areaId);
    selectTab('storyboard', { area: areaId });
  };

  const stats = useMemo(() => {
    if (!project) return null;
    const n = project.areas.length;
    return {
      sorted: project.areas.filter((a) => a.sortStatus === 'DONE').length,
      setInOrder: project.areas.filter((a) => a.setInOrderStatus === 'DONE').length,
      late: project.phases.filter((p) => p.health === 'LATE').length,
      slides: project.areas.filter((a) => a.slide.complete).length,
      n,
    };
  }, [project]);

  if (loading) return <LoadingState label="Loading project…" />;
  if (error || !project || !catalogue || !stats) return <ErrorState message={error ?? 'The project could not be loaded.'} onRetry={load} />;

  const current = project.phases.find((p) => p.phase === project.currentPhase);
  const tabs: TabItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={15} /> },
    { id: 'plan', label: 'Plan & steps', icon: <ListChecks size={15} />, badge: `${project.progress.percent}%` },
    { id: 'areas', label: 'Areas & teams', icon: <Users size={15} />, badge: stats.n || undefined },
    { id: 'storyboard', label: 'Storyboard', icon: <Presentation size={15} />, badge: stats.n ? `${stats.slides}/${stats.n}` : undefined },
    { id: 'settings', label: 'Settings', icon: <Settings size={15} /> },
  ];
  const tabProps: ProjectTabProps = { project, catalogue, onUpdated: setProject, onRefresh: load };

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <PageHeader
        breadcrumbs={[{ label: '5S projects', to: '/projects' }, { label: project.code }]}
        title={project.name}
        description={project.description ?? undefined}
        meta={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', fontSize: '13px', color: 'var(--text-secondary)' }}>
            <Badge variant={projectStatusVariant(project.status)}>{PROJECT_STATUS_LABELS[project.status]}</Badge>
            <span className="code-tag">{project.code}</span>
            <span>
              {fmtDate(project.startDate, false)} – {fmtDate(project.targetEndDate)}
            </span>
            {project.champion && <span>Champion: {project.champion.name}</span>}
          </div>
        }
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Button variant="outline" icon={<Download size={16} />} onClick={() => exportDeck('pdf')} loading={exporting === 'pdf'} disabled={!stats.n}>
              Storyboard PDF
            </Button>
            <Button variant="outline" icon={<Presentation size={16} />} onClick={() => exportDeck('pptx')} loading={exporting === 'pptx'} disabled={!stats.n}>
              Storyboard PPT
            </Button>
          </div>
        }
      />

      <Tabs tabs={tabs} activeTab={activeTab} onChange={(t) => selectTab(t)} ariaLabel="Project sections" />

      {activeTab === 'overview' && (
        <>
          <SummaryGrid min={170}>
            <SummaryCard icon={<ListChecks size={18} />} tone="primary" label="Plan progress" value={`${project.progress.percent}%`} hint={`${project.progress.done} of ${project.progress.total} steps done`} />
            <SummaryCard
              icon={<Flag size={18} />}
              tone="info"
              label="Current phase"
              value={current ? `${current.phase}. ${current.title}` : '—'}
              hint={current?.plannedEnd ? `Planned to end ${fmtDate(current.plannedEnd)}` : undefined}
            />
            <SummaryCard icon={<Filter size={18} />} tone="success" label="Sort done" value={`${stats.sorted} of ${stats.n}`} hint="Areas with every tagged item moved out" />
            <SummaryCard icon={<Sparkles size={18} />} tone="purple" label="Set in order done" value={`${stats.setInOrder} of ${stats.n}`} hint="Map, plan and apply complete" />
            <SummaryCard icon={<AlertTriangle size={18} />} tone={stats.late ? 'danger' : 'neutral'} label="Phases behind plan" value={stats.late} />
          </SummaryGrid>

          <Card title="Implementation plan" subtitle="Bars run from each phase's planned start to end; the fill is the share of its steps done." actions={<CalendarRange size={18} color="var(--text-tertiary)" />}>
            <ProjectGantt
              rows={project.phases.map((p) => ({
                phase: p.phase,
                title: p.title,
                plannedStart: p.plannedStart ? new Date(p.plannedStart) : null,
                plannedEnd: p.plannedEnd ? new Date(p.plannedEnd) : null,
                percent: p.percent,
                health: p.health,
                sub: `${p.done} of ${p.total} steps done${p.inProgress ? ` · ${p.inProgress} in progress` : ''}`,
              }))}
              kaizen={project.kaizenStartDate && project.kaizenEndDate ? { start: new Date(project.kaizenStartDate), end: new Date(project.kaizenEndDate) } : null}
            />
          </Card>

          <Card
            title="Status by area"
            subtitle="Sort and Set in order change automatically as red tags, layout maps, plans and before / after photos are recorded."
            noPadding
            actions={
              <Button variant="ghost" size="sm" onClick={() => selectTab('plan')}>
                See every step
              </Button>
            }
          >
            {project.areas.length === 0 ? (
              <EmptyState title="No areas in this project" description="Add areas on the Areas & teams tab." />
            ) : (
              <div className="enterprise-table-container">
                <table className="enterprise-table pj-matrix">
                  <thead>
                    <tr>
                      <th>Area</th>
                      <th>Champion</th>
                      <th>Sort</th>
                      <th>Set in order</th>
                      {catalogue.phases.map((ph) => (
                        <th key={ph.phase} className="pj-matrix-cell" title={ph.title}>
                          P{ph.phase}
                        </th>
                      ))}
                      <th style={{ minWidth: 140 }}>Progress</th>
                    </tr>
                  </thead>
                  <tbody>
                    {project.areas.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <div className="pj-matrix-area">
                            {a.slide.beforePhotoUrl || a.location.heroPhotoUrl ? (
                              <img className="pj-thumb" src={(a.slide.beforePhotoUrl ?? a.location.heroPhotoUrl) as string} alt="" loading="lazy" />
                            ) : (
                              <span className="pj-thumb" aria-hidden="true" />
                            )}
                            <div>
                              <Link to={`/locations/${a.location.id}`} style={{ fontWeight: 600 }}>
                                {a.location.name}
                              </Link>
                              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                                {a.location.areaCode}
                                {a.location.zone ? ` · ${a.location.zone.name}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{a.champion?.name ?? <span style={{ color: 'var(--text-tertiary)' }}>Not chosen</span>}</td>
                        <td>
                          <StepStatusChip status={a.sortStatus} title={a.steps.find((s) => s.key === '3.3')?.detail} />
                        </td>
                        <td>
                          <StepStatusChip
                            status={a.setInOrderStatus}
                            title={a.steps
                              .filter((s) => ['4.1', '4.2', '4.3'].includes(s.key))
                              .map((s) => `${s.key}: ${s.detail}`)
                              .join('\n')}
                          />
                        </td>
                        {catalogue.phases.map((ph) => (
                          <td key={ph.phase} className="pj-matrix-cell">
                            <StatusDot status={a.phaseStatus[String(ph.phase)] ?? 'NOT_STARTED'} label={`Phase ${ph.phase} ${ph.title}`} />
                          </td>
                        ))}
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <div style={{ flex: 1 }}>
                              <ProgressBar value={a.progress.percent} height={6} ariaLabel={`${a.location.name} steps done`} />
                            </div>
                            <span style={{ fontSize: '12px', fontWeight: 600, minWidth: 34, textAlign: 'right' }}>{a.progress.percent}%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Project basics" subtitle="Set on the Settings tab.">
            <dl className="pj-kv">
              <dt>5S vision</dt>
              <dd>{project.vision ?? <span style={{ color: 'var(--text-tertiary)' }}>Not written yet (step 1.6)</span>}</dd>
              <dt>Kaizen days</dt>
              <dd>
                {project.kaizenStartDate && project.kaizenEndDate ? (
                  `${fmtDate(project.kaizenStartDate, false)} – ${fmtDate(project.kaizenEndDate)}`
                ) : (
                  <span style={{ color: 'var(--text-tertiary)' }}>Not set (step 1.4)</span>
                )}
              </dd>
              <dt>Sorting criteria</dt>
              <dd>{project.sortingCriteria ?? <span style={{ color: 'var(--text-tertiary)' }}>Not written yet (step 3.1)</span>}</dd>
              <dt>Red-tag area</dt>
              <dd>
                {project.redTagArea ? (
                  <Link to={`/locations/${project.redTagArea.id}`}>
                    {project.redTagArea.name} ({project.redTagArea.areaCode})
                  </Link>
                ) : (
                  <span style={{ color: 'var(--text-tertiary)' }}>Not chosen (step 3.2)</span>
                )}
              </dd>
            </dl>
          </Card>
        </>
      )}

      {activeTab === 'plan' && <PlanTab {...tabProps} onOpenStoryboard={openStoryboard} onOpenAreas={() => selectTab('areas')} onOpenSettings={() => selectTab('settings')} />}
      {activeTab === 'areas' && <AreasTab {...tabProps} onOpenStoryboard={openStoryboard} />}
      {activeTab === 'storyboard' && <StoryboardTab {...tabProps} selectedAreaId={storyArea} onSelectArea={setStoryArea} />}
      {activeTab === 'settings' && <SettingsTab {...tabProps} />}
    </div>
  );
};

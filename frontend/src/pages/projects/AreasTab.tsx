import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, FileSpreadsheet, Plus, Presentation, Trash2, UserCog } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { api, getApiErrorMessage } from '../../services/api';
import { areasApi } from '../../services/api-areas';
import { projectsApi } from '../../services/api-projects';
import type { Location, User } from '../../types';
import type { ProjectArea } from '../../types/projects';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { FormField, SearchInput } from '../../components/ui/FormField';
import { ProgressBar } from '../../components/ui/ProgressBar';
import { EmptyState, LoadingState } from '../../components/ui/StateViews';
import { RowActionsMenu } from '../../components/ui/RowActionsMenu';
import type { ProjectTabProps } from './ProjectDetailPage';
import { AreaImportModal, AreaPicker } from './AreaPicker';
import { StepStatusChip } from './projectUi';

interface AreasTabProps extends ProjectTabProps {
  onOpenStoryboard: (areaId: string) => void;
}

/** Areas in the project with their champion and team (step 1.2), Sort / Set in order status and progress. */
export const AreasTab: React.FC<AreasTabProps> = ({ project, onUpdated, onOpenStoryboard }) => {
  const { addToast, can } = useApp();
  const [users, setUsers] = useState<User[]>([]);
  const [teamArea, setTeamArea] = useState<ProjectArea | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [removeArea, setRemoveArea] = useState<ProjectArea | null>(null);
  const [removing, setRemoving] = useState(false);
  const { canManage, canEditTeams } = project.permissions;

  useEffect(() => {
    if (!canEditTeams) return;
    api
      .getUsers()
      .then((u) => setUsers(u.filter((x) => x.status === 'ACTIVE')))
      .catch(() => setUsers([]));
  }, [canEditTeams]);

  const remove = async () => {
    if (!removeArea) return;
    setRemoving(true);
    try {
      onUpdated(await projectsApi.removeArea(project.id, removeArea.id));
      addToast({ type: 'success', title: 'Area removed', message: `${removeArea.location.name} is no longer in this project.` });
      setRemoveArea(null);
    } catch (err) {
      addToast({ type: 'error', title: 'Not removed', message: getApiErrorMessage(err, 'The area could not be removed.') });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <Card
        title="Areas & teams"
        subtitle="Step 1.2: every area needs a champion and team members. Training (7.1) is tracked for the same people."
        noPadding
        actions={
          canManage ? (
            <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={() => setAddOpen(true)}>
              Add areas
            </Button>
          ) : undefined
        }
      >
        {project.areas.length === 0 ? (
          <EmptyState title="No areas yet" description="Add the zones' areas this project covers." />
        ) : (
          <div className="enterprise-table-container">
            <table className="enterprise-table">
              <thead>
                <tr>
                  <th>Area</th>
                  <th>Owner</th>
                  <th>Champion</th>
                  <th>Team</th>
                  <th>Sort</th>
                  <th>Set in order</th>
                  <th style={{ minWidth: 130 }}>Progress</th>
                  <th style={{ width: '1%' }}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {project.areas.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link to={`/locations/${a.location.id}`} style={{ fontWeight: 600 }}>
                        {a.location.name}
                      </Link>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                        {a.location.areaCode}
                        {a.location.zone ? ` · ${a.location.zone.name}` : ''}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{a.location.owner?.name ?? <span style={{ color: 'var(--text-tertiary)' }}>None</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {a.champion ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {a.champion.name}
                          {a.championCertified && <Award size={14} color="var(--color-success)" aria-label="Certified" />}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--color-warning)' }}>Not chosen</span>
                      )}
                    </td>
                    <td>
                      {a.team.length === 0 ? (
                        <span style={{ color: 'var(--color-warning)' }}>No members</span>
                      ) : (
                        <span title={a.team.map((m) => `${m.name}${m.certified ? ' (certified)' : ''}`).join('\n')}>
                          {a.team
                            .slice(0, 2)
                            .map((m) => m.name)
                            .join(', ')}
                          {a.team.length > 2 ? ` +${a.team.length - 2}` : ''}
                        </span>
                      )}
                    </td>
                    <td>
                      <StepStatusChip status={a.sortStatus} compact />
                    </td>
                    <td>
                      <StepStatusChip status={a.setInOrderStatus} compact />
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1 }}>
                          <ProgressBar value={a.progress.percent} height={6} ariaLabel={`${a.location.name} steps done`} />
                        </div>
                        <span style={{ fontSize: '12px', fontWeight: 600 }}>{a.progress.percent}%</span>
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        {canEditTeams && (
                          <Button variant="outline" size="sm" icon={<UserCog size={14} />} onClick={() => setTeamArea(a)}>
                            Team
                          </Button>
                        )}
                        <RowActionsMenu
                          label={`More actions for ${a.location.name}`}
                          actions={[
                            { label: 'Open storyboard', icon: <Presentation size={14} />, onSelect: () => onOpenStoryboard(a.id) },
                            ...(canManage ? [{ label: 'Remove from project', icon: <Trash2 size={14} />, danger: true, separated: true, onSelect: () => setRemoveArea(a) }] : []),
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {teamArea && <TeamModal area={teamArea} users={users} projectId={project.id} onClose={() => setTeamArea(null)} onSaved={onUpdated} />}
      {addOpen && <AddAreasModal projectId={project.id} existing={project.areas.map((a) => a.location.id)} canImport={can('ORG_ADMINS')} onClose={() => setAddOpen(false)} onSaved={onUpdated} />}
      <ConfirmDialog
        isOpen={!!removeArea}
        title="Remove area from the project?"
        message={removeArea ? `${removeArea.location.name} leaves the project, with its team, storyboard slide and confirmed steps. The area itself and its records stay.` : ''}
        confirmLabel="Remove area"
        tone="danger"
        busy={removing}
        onConfirm={remove}
        onCancel={() => setRemoveArea(null)}
      />
    </>
  );
};

const TeamModal: React.FC<{
  area: ProjectArea;
  users: User[];
  projectId: string;
  onClose: () => void;
  onSaved: ProjectTabProps['onUpdated'];
}> = ({ area, users, projectId, onClose, onSaved }) => {
  const { addToast } = useApp();
  const [championId, setChampionId] = useState(area.champion?.id ?? '');
  const [team, setTeam] = useState<Set<string>>(new Set(area.team.map((m) => m.id)));
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => u.id !== championId && (!q || `${u.firstName} ${u.lastName} ${u.jobTitle ?? ''} ${u.department ?? ''}`.toLowerCase().includes(q)));
  }, [users, search, championId]);

  const save = async () => {
    setSaving(true);
    try {
      const members = [...team].filter((id) => id !== championId);
      onSaved(await projectsApi.updateArea(projectId, area.id, { championId: championId || null, teamMemberIds: members }));
      addToast({ type: 'success', title: 'Team saved', message: area.location.name });
      onClose();
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: getApiErrorMessage(err, 'The team could not be saved.') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Team for ${area.location.name}`}
      subtitle="The champion leads 5S in the area; team members carry it out. All of them are expected to complete training."
      maxWidth="560px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} loading={saving}>
            Save team
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <FormField label="Area champion">
          {(c) => (
            <select {...c} className="form-select" value={championId} onChange={(e) => setChampionId(e.target.value)}>
              <option value="">Not chosen</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.firstName} {u.lastName}
                  {u.jobTitle ? ` · ${u.jobTitle}` : ''}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <div>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Team members ({[...team].filter((id) => id !== championId).length})</div>
          <SearchInput label="Search people" placeholder="Search by name, job title or department" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="pj-picker" style={{ marginTop: 8, maxHeight: 280 }}>
            {visible.length === 0 && <div style={{ padding: 12, fontSize: 13, color: 'var(--text-secondary)' }}>No people match.</div>}
            {visible.map((u) => (
              <label key={u.id} className="pj-picker-row" style={{ paddingLeft: 12 }}>
                <input
                  type="checkbox"
                  checked={team.has(u.id)}
                  onChange={(e) =>
                    setTeam((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(u.id);
                      else next.delete(u.id);
                      return next;
                    })
                  }
                />
                <span>
                  {u.firstName} {u.lastName}
                  <span style={{ color: 'var(--text-tertiary)', marginLeft: 8, fontSize: 12 }}>{[u.jobTitle, u.department].filter(Boolean).join(' · ')}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
};

const AddAreasModal: React.FC<{
  projectId: string;
  existing: string[];
  canImport: boolean;
  onClose: () => void;
  onSaved: ProjectTabProps['onUpdated'];
}> = ({ projectId, existing, canImport, onClose, onSaved }) => {
  const { addToast } = useApp();
  const [locations, setLocations] = useState<Location[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const locked = useMemo(() => new Set(existing), [existing]);

  const load = async () => {
    const list = await areasApi.getLocations({ status: 'ACTIVE' });
    setLocations(list);
    return list;
  };

  useEffect(() => {
    load().catch((err) => {
      setLocations([]);
      addToast({ type: 'error', title: 'Areas not loaded', message: getApiErrorMessage(err, 'The areas could not be loaded.') });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    if (selected.size === 0) return;
    setSaving(true);
    try {
      onSaved(await projectsApi.addAreas(projectId, [...selected]));
      addToast({ type: 'success', title: 'Areas added', message: `${selected.size} area${selected.size === 1 ? '' : 's'} added. Choose their teams next.` });
      onClose();
    } catch (err) {
      addToast({ type: 'error', title: 'Not added', message: getApiErrorMessage(err, 'The areas could not be added.') });
    } finally {
      setSaving(false);
    }
  };

  const onImported = async (codes: string[]) => {
    setImportOpen(false);
    const list = await load();
    const set = new Set(codes);
    setSelected((prev) => new Set([...prev, ...list.filter((l) => set.has(l.areaCode.toUpperCase())).map((l) => l.id)]));
  };

  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        title="Add areas"
        subtitle="Tick the areas to add. Each area's owner becomes its first champion."
        maxWidth="680px"
        footer={
          <>
            {canImport && (
              <Button variant="outline" icon={<FileSpreadsheet size={16} />} onClick={() => setImportOpen(true)} style={{ marginRight: 'auto' }}>
                Import from Excel
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} loading={saving} disabled={selected.size === 0}>
              {selected.size ? `Add ${selected.size} area${selected.size === 1 ? '' : 's'}` : 'Add areas'}
            </Button>
          </>
        }
      >
        {locations === null ? <LoadingState label="Loading areas…" /> : <AreaPicker locations={locations} selected={selected} onChange={setSelected} locked={locked} />}
      </Modal>
      <AreaImportModal isOpen={importOpen} onClose={() => setImportOpen(false)} onImported={(codes) => void onImported(codes)} />
    </>
  );
};

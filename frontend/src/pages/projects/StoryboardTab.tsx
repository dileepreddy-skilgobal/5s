import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Download, Info, Loader2, Plus, Presentation, Save, Sparkles, Trash2, Upload, Wand2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getApiErrorMessage, getBlobApiErrorMessage } from '../../services/api';
import { projectsApi } from '../../services/api-projects';
import { compressPhotoFile } from '../../components/common/evidencePhoto';
import type { ProjectArea, ProjectDetail, StoryboardFormat, UpdateAreaPayload } from '../../types/projects';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { FormField } from '../../components/ui/FormField';
import { EmptyState } from '../../components/ui/StateViews';
import type { ProjectTabProps } from './ProjectDetailPage';
import { fmtDate, saveBlob, STEP_STATUS_LABELS, StepStatusChip } from './projectUi';

interface StoryboardTabProps extends ProjectTabProps {
  selectedAreaId: string | null;
  onSelectArea: (areaId: string) => void;
}

type PhotoField = 'beforePhotoUrl' | 'proposedAfterPhotoUrl' | 'actualAfterPhotoUrl';
const MAX_ITEMS = 12;
const POLL_MS = 5000;

interface Draft {
  beforeCaption: string;
  afterCaption: string;
  keyImprovements: string[];
  expectedBenefits: string[];
  sustainmentPoints: string[];
}

const listOrBlank = (items: string[]) => (items.length ? [...items] : ['']);
const draftOf = (a: ProjectArea): Draft => ({
  beforeCaption: a.slide.beforeCaption ?? '',
  afterCaption: a.slide.afterCaption ?? '',
  keyImprovements: listOrBlank(a.slide.keyImprovements),
  expectedBenefits: listOrBlank(a.slide.expectedBenefits),
  sustainmentPoints: listOrBlank(a.slide.sustainmentPoints),
});
const clean = (items: string[]) => items.map((s) => s.trim()).filter(Boolean);
const normalised = (d: Draft) => [d.beforeCaption.trim(), d.afterCaption.trim(), clean(d.keyImprovements), clean(d.expectedBenefits), clean(d.sustainmentPoints)];
const sameDraft = (a: Draft, b: Draft) => JSON.stringify(normalised(a)) === JSON.stringify(normalised(b));
/** Captions used when none is written (the export uses the same). */
const defaultCaptions = (a: ProjectArea) => ({
  before: 'Current condition',
  after: a.slide.actualAfterPhotoUrl ? 'Condition after 5S' : 'Proposed condition after 5S',
});

/**
 * One slide per area: before photo, proposed (AI or uploaded) or actual after photo, key improvements, expected
 * benefits, and the standardization and sustainment plan. The preview mirrors the exported PDF / PowerPoint slide.
 */
export const StoryboardTab: React.FC<StoryboardTabProps> = ({ project, catalogue, onUpdated, onRefresh, selectedAreaId, onSelectArea }) => {
  const { addToast } = useApp();
  const area = project.areas.find((a) => a.id === selectedAreaId) ?? project.areas[0] ?? null;
  const [draft, setDraft] = useState<Draft | null>(area ? draftOf(area) : null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<PhotoField | null>(null);
  const [exporting, setExporting] = useState<StoryboardFormat | null>(null);
  const [writing, setWriting] = useState(false);
  const [dragOver, setDragOver] = useState<PhotoField | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingField = useRef<PhotoField | null>(null);

  // A fresh draft whenever another area is opened
  useEffect(() => {
    setDraft(area ? draftOf(area) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area?.id]);

  // While a picture is being made, reload the project until it is ready
  const generating = project.areas.some((a) => a.slide.ai.status === 'PENDING');
  useEffect(() => {
    if (!generating) return;
    const timer = window.setInterval(() => void onRefresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [generating, onRefresh]);

  const lastAi = useRef<string | null>(null);
  useEffect(() => {
    if (!area) return;
    const key = `${area.id}|${area.slide.ai.status}`;
    if (lastAi.current && lastAi.current.startsWith(`${area.id}|PENDING`) && key !== lastAi.current) {
      if (area.slide.ai.status === 'READY') addToast({ type: 'success', title: 'Proposed picture ready', message: area.location.name });
      if (area.slide.ai.status === 'FAILED') addToast({ type: 'error', title: 'Picture not made', message: area.slide.ai.error ?? 'Try again or upload a photo.' });
    }
    lastAi.current = key;
  }, [area, addToast]);

  const dirty = !!(area && draft && !sameDraft(draft, draftOf(area)));

  if (!area || !draft) {
    return <EmptyState icon={<Presentation size={28} />} title="No areas yet" description="Add areas to the project to build their storyboard slides." />;
  }

  const select = (id: string) => {
    if (id === area.id) return;
    if (dirty && !window.confirm('Discard the unsaved changes to this slide?')) return;
    onSelectArea(id);
  };

  const patch = async (payload: UpdateAreaPayload, success: string) => {
    onUpdated(await projectsApi.updateArea(project.id, area.id, payload));
    addToast({ type: 'success', title: success, message: area.location.name });
  };

  const saveText = async () => {
    setSaving(true);
    try {
      await patch(
        {
          beforeCaption: draft.beforeCaption.trim() || null,
          afterCaption: draft.afterCaption.trim() || null,
          keyImprovements: clean(draft.keyImprovements),
          expectedBenefits: clean(draft.expectedBenefits),
          sustainmentPoints: clean(draft.sustainmentPoints),
        },
        'Slide saved',
      );
    } catch (err) {
      addToast({ type: 'error', title: 'Not saved', message: getApiErrorMessage(err, 'The slide could not be saved.') });
    } finally {
      setSaving(false);
    }
  };

  const pickPhoto = (field: PhotoField) => {
    pendingField.current = field;
    fileRef.current?.click();
  };

  const onFile = async (file: File | undefined) => {
    const field = pendingField.current;
    if (fileRef.current) fileRef.current.value = '';
    if (!file || !field) return;
    if (!file.type.startsWith('image/')) {
      addToast({ type: 'warning', title: 'Not an image', message: 'Choose a JPG, PNG or WEBP photo.' });
      return;
    }
    setUploading(field);
    try {
      const { dataUrl } = await compressPhotoFile(file);
      await patch({ [field]: dataUrl }, 'Photo added');
    } catch (err) {
      addToast({ type: 'error', title: 'Photo not added', message: getApiErrorMessage(err, err instanceof Error ? err.message : 'The photo could not be added.') });
    } finally {
      setUploading(null);
    }
  };

  const removePhoto = async (field: PhotoField) => {
    setUploading(field);
    try {
      await patch({ [field]: null }, 'Photo removed');
    } catch (err) {
      addToast({ type: 'error', title: 'Not removed', message: getApiErrorMessage(err, 'The photo could not be removed.') });
    } finally {
      setUploading(null);
    }
  };

  const generate = async () => {
    try {
      onUpdated(await projectsApi.generateProposedAfter(project.id, area.id));
      addToast({ type: 'info', title: 'Making the proposed picture', message: 'This usually takes under a minute. You can keep working.' });
    } catch (err) {
      addToast({ type: 'error', title: 'Could not start', message: getApiErrorMessage(err, 'The proposed picture could not be started.') });
    }
  };

  /** AI drafts the captions and the three lists from the before photo; the user reviews them, then saves. */
  const writeWithAi = async () => {
    const hasText = !!(draft.beforeCaption.trim() || draft.afterCaption.trim() || clean(draft.keyImprovements).length || clean(draft.expectedBenefits).length || clean(draft.sustainmentPoints).length);
    if (hasText && !window.confirm('Replace the captions and points below with new ones written by AI? Nothing is saved until you choose Save slide.')) return;
    setWriting(true);
    try {
      const s = await projectsApi.suggestSlideText(project.id, area.id);
      setDraft({
        beforeCaption: s.beforeCaption,
        afterCaption: s.afterCaption,
        keyImprovements: listOrBlank(s.keyImprovements),
        expectedBenefits: listOrBlank(s.expectedBenefits),
        sustainmentPoints: listOrBlank(s.sustainmentPoints),
      });
      addToast({ type: 'success', title: 'Points written', message: 'Check and edit them, then choose Save slide.' });
    } catch (err) {
      addToast({ type: 'error', title: 'Points not written', message: getApiErrorMessage(err, 'The points could not be written.') });
    } finally {
      setWriting(false);
    }
  };

  const exportSlide = async (format: StoryboardFormat) => {
    setExporting(format);
    try {
      const { blob, filename } = await projectsApi.downloadStoryboard(project.id, format, area.id);
      saveBlob(blob, filename);
    } catch (err) {
      addToast({ type: 'error', title: 'Export failed', message: await getBlobApiErrorMessage(err, 'The slide could not be exported.') });
    } finally {
      setExporting(null);
    }
  };

  const ai = area.slide.ai;
  const pending = ai.status === 'PENDING';
  const editable = area.canEdit;

  /** Drag-and-drop: the dropped photo goes to the card it was dropped on. */
  const dropPhoto = (field: PhotoField) => (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    if (!editable || uploading) return;
    pendingField.current = field;
    void onFile(e.dataTransfer.files?.[0]);
  };

  const photoCard = (field: PhotoField, title: string, tone: 'before' | 'proposed' | 'actual', hint: string, url: string | null, ai?: { canGenerate: boolean; label: string }) => {
    const busy = uploading === field || (field === 'proposedAfterPhotoUrl' && pending);
    return (
      <div
        className={`pj-pcard${dragOver === field ? ' is-drag' : ''}`}
        onDragOver={(e) => {
          if (!editable) return;
          e.preventDefault();
          setDragOver(field);
        }}
        onDragLeave={() => setDragOver(null)}
        onDrop={dropPhoto(field)}
      >
        <div className="pj-pcard-head">
          <span className={`pj-pcard-dot is-${tone}`} aria-hidden="true" />
          <strong>{title}</strong>
          <span className="pj-pcard-hint">{hint}</span>
        </div>
        <div className="pj-pcard-media">
          {busy ? (
            <div className="pj-pcard-busy">
              <Loader2 size={22} className="animate-spin" />
              <span>{field === 'proposedAfterPhotoUrl' && pending ? 'Making the picture…' : 'Saving…'}</span>
            </div>
          ) : url ? (
            <>
              <img src={url} alt={title} />
              {editable && (
                <div className="pj-pcard-tools">
                  {ai?.canGenerate && (
                    <button type="button" className="pj-tool pj-tool-ai" onClick={generate} disabled={!!uploading} title="Make a new proposed picture from the before photo">
                      <Sparkles size={14} />
                      <span>Regenerate</span>
                    </button>
                  )}
                  <button type="button" className="pj-tool" onClick={() => pickPhoto(field)} disabled={!!uploading} title={`Replace the ${title.toLowerCase()} photo`} aria-label={`Replace the ${title.toLowerCase()} photo`}>
                    <Camera size={15} />
                  </button>
                  <button type="button" className="pj-tool pj-tool-danger" onClick={() => removePhoto(field)} disabled={!!uploading} title={`Remove the ${title.toLowerCase()} photo`} aria-label={`Remove the ${title.toLowerCase()} photo`}>
                    <Trash2 size={15} />
                  </button>
                </div>
              )}
            </>
          ) : editable ? (
            <div className="pj-pcard-empty">
              <button type="button" className="pj-pcard-upload" onClick={() => pickPhoto(field)} disabled={!!uploading}>
                <Upload size={20} />
                <strong>Upload photo</strong>
                <span>or drag one here</span>
              </button>
              {ai?.canGenerate && (
                <button type="button" className="pj-pcard-generate" onClick={generate} disabled={!!uploading} title="Make a proposed after picture from the before photo">
                  <Sparkles size={15} /> {ai.label}
                </button>
              )}
            </div>
          ) : (
            <div className="pj-pcard-busy">
              <span>No photo yet</span>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="pj-story">
      <nav className="pj-story-list" aria-label="Areas">
        {project.areas.map((a) => (
          <button key={a.id} type="button" className={`pj-story-item${a.id === area.id ? ' is-active' : ''}`} onClick={() => select(a.id)} aria-current={a.id === area.id ? 'true' : undefined}>
            {a.slide.beforePhotoUrl ? <img className="pj-thumb" src={a.slide.beforePhotoUrl} alt="" loading="lazy" /> : <span className="pj-thumb" aria-hidden="true" />}
            <span style={{ minWidth: 0 }}>
              <span className="pj-story-item-name" style={{ display: 'block' }}>
                {a.location.name}
              </span>
              <span className="pj-story-item-sub">{a.slide.complete ? 'Slide complete' : a.slide.ai.status === 'PENDING' ? 'Making picture…' : 'Slide in progress'}</span>
            </span>
            <span style={{ marginLeft: 'auto' }}>
              <StepStatusChip status={a.slide.complete ? 'DONE' : a.slide.beforePhotoUrl || a.slide.keyImprovements.length ? 'IN_PROGRESS' : 'NOT_STARTED'} compact />
            </span>
          </button>
        ))}
      </nav>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontWeight: 700 }}>{area.location.name}</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Slide preview, as it appears in the exported deck</div>
          </div>
          <Button variant="outline" size="sm" icon={<Download size={14} />} onClick={() => exportSlide('pdf')} loading={exporting === 'pdf'}>
            This slide (PDF)
          </Button>
          <Button variant="outline" size="sm" icon={<Presentation size={14} />} onClick={() => exportSlide('pptx')} loading={exporting === 'pptx'}>
            This slide (PPT)
          </Button>
        </div>

        <SlidePreview project={project} area={area} draft={draft} />

        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void onFile(e.target.files?.[0])} />

        <Card title="Photos" subtitle="Before and after are shown side by side. The actual after photo replaces the proposed one once the work is done.">
          <div className="pj-photo-grid">
            {photoCard('beforePhotoUrl', 'Before', 'before', 'Step 2.2', area.slide.beforePhotoUrl)}
            {photoCard(
              'proposedAfterPhotoUrl',
              'Proposed after',
              'proposed',
              area.slide.proposedAfterSource === 'AI' ? 'Made with AI' : area.slide.proposedAfterPhotoUrl ? 'Uploaded' : 'AI or upload',
              area.slide.proposedAfterPhotoUrl,
              catalogue.aiImageGeneration && area.slide.beforePhotoUrl ? { canGenerate: true, label: 'Generate with AI' } : undefined,
            )}
            {photoCard('actualAfterPhotoUrl', 'Actual after', 'actual', 'When the work is done', area.slide.actualAfterPhotoUrl)}
          </div>
          {editable && (
            <div className="pj-ai-note" style={{ marginTop: 12 }}>
              <Info size={14} style={{ flex: 'none', marginTop: 1 }} />
              {catalogue.aiImageGeneration ? (
                <span>
                  The AI picture keeps the same view and shows the area sorted, cleaned, labelled and marked out; the key improvements below guide it. It is a proposal: check it
                  before sharing. The before photo is sent to the image service to make it.
                  {ai.status === 'FAILED' && ai.error ? <strong style={{ color: 'var(--color-danger)', display: 'block', marginTop: 4 }}>Last attempt failed: {ai.error}</strong> : null}
                  {ai.status === 'PENDING' && ai.requestedAt ? <span style={{ display: 'block', marginTop: 4 }}>Started {fmtDate(ai.requestedAt)}; this page updates when it is ready.</span> : null}
                </span>
              ) : (
                <span>AI picture generation is not set up on this server, so upload a proposed photo or sketch instead. An administrator can turn it on in the server settings.</span>
              )}
            </div>
          )}
        </Card>

        <Card
          title="Slide text"
          subtitle="Short points read best on a slide: up to six are shown in the export."
          actions={
            editable ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {catalogue.aiSlideText && (
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<Wand2 size={14} />}
                    onClick={writeWithAi}
                    loading={writing}
                    disabled={!area.slide.beforePhotoUrl || saving}
                    title={area.slide.beforePhotoUrl ? 'Write the captions and points from the before photo' : 'Add the before photo first'}
                  >
                    Write with AI
                  </Button>
                )}
                <Button variant="primary" size="sm" icon={<Save size={14} />} onClick={saveText} loading={saving} disabled={!dirty}>
                  Save slide
                </Button>
              </div>
            ) : undefined
          }
        >
          {editable ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="pj-form-grid">
                <FormField label="Before photo caption" hint="Shown in the red BEFORE bar.">
                  {(c) => (
                    <input {...c} className="form-input" maxLength={80} placeholder={defaultCaptions(area).before} value={draft.beforeCaption} onChange={(e) => setDraft({ ...draft, beforeCaption: e.target.value })} />
                  )}
                </FormField>
                <FormField label="After photo caption" hint="Shown in the green AFTER bar.">
                  {(c) => (
                    <input {...c} className="form-input" maxLength={80} placeholder={defaultCaptions(area).after} value={draft.afterCaption} onChange={(e) => setDraft({ ...draft, afterCaption: e.target.value })} />
                  )}
                </FormField>
              </div>
              <div className="pj-editor">
                <ListEditor label="Key improvements" items={draft.keyImprovements} onChange={(items) => setDraft({ ...draft, keyImprovements: items })} placeholder="e.g. Shadow board for every tool" />
                <ListEditor label="Expected benefits" items={draft.expectedBenefits} onChange={(items) => setDraft({ ...draft, expectedBenefits: items })} placeholder="e.g. Tool search under 1 minute" />
                <ListEditor
                  label="Standardisation & sustainment"
                  items={draft.sustainmentPoints}
                  onChange={(items) => setDraft({ ...draft, sustainmentPoints: items })}
                  placeholder="e.g. Daily shadow-board check by the team leader"
                />
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Only the area's owner or champion, or a manager, can edit this slide.</div>
          )}
          {dirty && <div style={{ fontSize: 12, color: 'var(--color-warning)', marginTop: 10 }}>Unsaved changes</div>}
        </Card>
      </div>
    </div>
  );
};

const ListEditor: React.FC<{ label: string; items: string[]; onChange: (items: string[]) => void; placeholder: string }> = ({ label, items, onChange, placeholder }) => (
  <div className="pj-list-editor">
    <div style={{ fontWeight: 600, fontSize: 13 }}>{label}</div>
    {items.map((item, i) => (
      <div key={i} className="pj-list-editor-row">
        <input
          className="form-input"
          value={item}
          maxLength={200}
          placeholder={placeholder}
          aria-label={`${label} ${i + 1}`}
          onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
        />
        <Button variant="ghost" size="sm" icon={<X size={14} />} aria-label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => onChange(items.length > 1 ? items.filter((_, j) => j !== i) : [''])} />
      </div>
    ))}
    {items.length < MAX_ITEMS && (
      <Button variant="ghost" size="sm" icon={<Plus size={14} />} onClick={() => onChange([...items, ''])} style={{ alignSelf: 'flex-start' }}>
        Add point
      </Button>
    )}
  </div>
);

const PILLARS = [
  { label: 'Sort', color: '#2E9E5B' },
  { label: 'Set in Order', color: '#F2B705' },
  { label: 'Shine', color: '#1E88E5' },
  { label: 'Standardize', color: '#7E57C2' },
  { label: 'Sustain', color: '#F57C00' },
];

/** HTML version of the exported slide: same proportions, sections and colours as the PDF / PowerPoint export. */
const SlidePreview: React.FC<{ project: ProjectDetail; area: ProjectArea; draft: Draft }> = ({ project, area, draft }) => {
  const isActual = !!area.slide.actualAfterPhotoUrl;
  const after = area.slide.actualAfterPhotoUrl ?? area.slide.proposedAfterPhotoUrl;
  const captions = defaultCaptions(area);
  const lists = useMemo(
    () => [
      { title: isActual ? 'Key improvements' : 'Key improvements (proposed)', tone: 'navy', marker: 'number', items: clean(draft.keyImprovements).slice(0, 6) },
      { title: 'Expected benefits', tone: 'green', marker: 'check', items: clean(draft.expectedBenefits).slice(0, 6) },
      { title: 'Standardisation & sustainment', tone: 'navy', marker: 'dot', items: clean(draft.sustainmentPoints).slice(0, 6) },
    ],
    [draft, isActual],
  );
  const number = project.areas.findIndex((a) => a.id === area.id) + 1;
  const subtitle = [area.location.areaCode, area.location.zone?.name, area.champion ? `Champion: ${area.champion.name}` : null].filter(Boolean).join('  •  ');
  const status = [
    `Sort: ${STEP_STATUS_LABELS[area.sortStatus]}`,
    `Set in order: ${STEP_STATUS_LABELS[area.setInOrderStatus]}`,
    area.baseline ? `Initial score ${Math.round(area.baseline.score)}%` : 'No audit score yet',
    area.latest ? `Latest ${Math.round(area.latest.score)}%` : null,
  ]
    .filter(Boolean)
    .join('   ·   ');

  return (
    <div className="pj-slide" role="img" aria-label={`Storyboard slide for ${area.location.name}`}>
      <div className="pj-slide-head">
        <div className="pj-slide-num">{number}</div>
        <div className="pj-slide-titles">
          <div className="pj-slide-title">
            5S IMPLEMENTATION – <span>{area.location.name.toUpperCase()}</span>
          </div>
          <div className="pj-slide-sub">{subtitle}</div>
        </div>
        <div className="pj-slide-pillars">
          {PILLARS.map((p, i) => {
            const st = area.phaseStatus[String(i + 3)] ?? 'NOT_STARTED';
            return (
              <div key={p.label} className="pj-slide-pillar" title={`${p.label}: ${STEP_STATUS_LABELS[st]}`}>
                <span style={{ background: p.color, opacity: st === 'NOT_STARTED' ? 0.3 : 1 }}>{st === 'DONE' ? '✓' : `${i + 1}S`}</span>
                <small>{p.label}</small>
              </div>
            );
          })}
        </div>
      </div>
      <div className="pj-slide-photos">
        {[
          { cls: 'is-before', main: 'BEFORE', sub: '', caption: draft.beforeCaption.trim() || captions.before, url: area.slide.beforePhotoUrl, empty: 'No before photo yet', ai: false },
          {
            cls: 'is-after',
            main: 'AFTER',
            sub: isActual ? '' : ' (PROPOSED)',
            caption: draft.afterCaption.trim() || captions.after,
            url: after,
            empty: 'No after photo yet',
            ai: !isActual && area.slide.proposedAfterSource === 'AI',
          },
        ].map((p) => (
          <div key={p.cls} className={`pj-slide-photo ${p.cls}`}>
            <div className="pj-slide-photo-head">
              <strong>{p.main}</strong>
              {p.sub && <em>{p.sub}</em>}
              <span className="pj-slide-pill">{p.caption}</span>
            </div>
            <div className="pj-slide-photo-img">
              {p.url ? <img src={p.url} alt="" /> : <span className="pj-slide-photo-empty">{p.empty}</span>}
              {p.ai && <span className="pj-slide-ai">AI-generated proposal</span>}
            </div>
          </div>
        ))}
      </div>
      <div className="pj-slide-panels">
        {lists.map((l) => (
          <div key={l.title} className={`pj-slide-panel is-${l.tone}`}>
            <div className="pj-slide-panel-head">{l.title.toUpperCase()}</div>
            <div className="pj-slide-panel-body">
              {l.items.length === 0 ? (
                <span className="pj-slide-empty-text">Not written yet</span>
              ) : (
                l.items.map((text, i) => (
                  <div key={i} className="pj-slide-row">
                    <span className={`pj-slide-marker is-${l.marker}`}>{l.marker === 'number' ? i + 1 : l.marker === 'check' ? '✓' : ''}</span>
                    <span>{text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="pj-slide-foot">
        <span>{status}</span>
        <span>
          {project.code} · {number + 1} / {project.areas.length + 1}
        </span>
      </div>
    </div>
  );
};

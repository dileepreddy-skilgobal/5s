import React, { useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { api, getApiErrorMessage, getBlobApiErrorMessage } from '../../services/api';
import type { DryRunResult, Location } from '../../types';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { SearchInput } from '../../components/ui/FormField';
import { EmptyState } from '../../components/ui/StateViews';
import { locationTypeLabel } from '../../constants/labels';
import { saveBlob } from './projectUi';

interface AreaPickerProps {
  locations: Location[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  /** Locations already in the project: shown ticked and locked. */
  locked?: Set<string>;
}

/** Areas grouped by their zone (organization unit), with a tick box per area and per zone. */
export const AreaPicker: React.FC<AreaPickerProps> = ({ locations, selected, onChange, locked }) => {
  const [search, setSearch] = useState('');
  const zones = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, { id: string; name: string; items: Location[] }>();
    for (const loc of locations) {
      if (q && !`${loc.name} ${loc.areaCode} ${loc.orgNode?.name ?? ''}`.toLowerCase().includes(q)) continue;
      const key = loc.orgNode?.id ?? loc.orgNodeId ?? 'none';
      if (!map.has(key)) map.set(key, { id: key, name: loc.orgNode?.name ?? 'No zone', items: [] });
      map.get(key)?.items.push(loc);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [locations, search]);

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (locked?.has(id)) continue;
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange(next);
  };

  if (locations.length === 0) {
    return <EmptyState title="No areas yet" description="Add areas in Locations, or import them from Excel." />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <SearchInput label="Search areas" placeholder="Search by area, code or zone" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="pj-picker" role="group" aria-label="Zones and areas">
        {zones.length === 0 && <div style={{ padding: '16px', color: 'var(--text-secondary)', fontSize: '13px' }}>No areas match the search.</div>}
        {zones.map((zone) => {
          const ids = zone.items.map((l) => l.id);
          const ticked = ids.filter((id) => selected.has(id) || locked?.has(id)).length;
          return (
            <div key={zone.id} className="pj-picker-zone">
              <label className="pj-picker-zone-head">
                <input
                  type="checkbox"
                  checked={ticked === ids.length}
                  ref={(el) => {
                    if (el) el.indeterminate = ticked > 0 && ticked < ids.length;
                  }}
                  onChange={(e) => toggle(ids, e.target.checked)}
                />
                <span>{zone.name}</span>
                <span style={{ marginLeft: 'auto', fontWeight: 500, color: 'var(--text-secondary)', fontSize: '12px' }}>
                  {ticked} of {ids.length}
                </span>
              </label>
              {zone.items.map((loc) => (
                <label key={loc.id} className="pj-picker-row">
                  <input
                    type="checkbox"
                    checked={selected.has(loc.id) || !!locked?.has(loc.id)}
                    disabled={!!locked?.has(loc.id)}
                    onChange={(e) => toggle([loc.id], e.target.checked)}
                  />
                  <span>
                    {loc.name}
                    <span style={{ color: 'var(--text-tertiary)', marginLeft: 8, fontSize: '12px' }}>{locationTypeLabel(loc.locationType)}</span>
                    {locked?.has(loc.id) && <span style={{ color: 'var(--text-tertiary)', marginLeft: 8, fontSize: '12px' }}>Already in the project</span>}
                  </span>
                  <span className="code-tag">{loc.areaCode}</span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface AreaImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called with the area codes that were created. */
  onImported: (areaCodes: string[]) => void;
}

/**
 * Imports zones' areas from the standard locations spreadsheet (the same import as Bulk import → Locations):
 * download the template, upload it, check the rows, then import them all at once.
 */
export const AreaImportModal: React.FC<AreaImportModalProps> = ({ isOpen, onClose, onImported }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<DryRunResult | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setResult(null);
    setFileName('');
    setError(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const close = () => {
    reset();
    onClose();
  };

  const downloadTemplate = async () => {
    try {
      saveBlob(await api.downloadImportTemplate('locations'), 'locations-import-template.xlsx');
    } catch (err) {
      setError(await getBlobApiErrorMessage(err, 'The template could not be downloaded.'));
    }
  };

  const check = async (file: File | undefined) => {
    if (!file) return;
    setChecking(true);
    setError(null);
    setResult(null);
    setFileName(file.name);
    try {
      setResult(await api.bulkImportDryRunFile('locations', file));
    } catch (err) {
      setError(getApiErrorMessage(err, 'The spreadsheet could not be checked.'));
    } finally {
      setChecking(false);
    }
  };

  const commit = async () => {
    if (!result || result.errorCount > 0 || result.validCount === 0) return;
    setImporting(true);
    setError(null);
    try {
      const rows = result.parsedData as Record<string, string>[];
      await api.bulkImportCommit('locations', rows);
      onImported(rows.map((r) => String(r.areaCode ?? '').trim().toUpperCase()).filter(Boolean));
      reset();
    } catch (err) {
      setError(getApiErrorMessage(err, 'The areas could not be imported.'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="Import areas from Excel"
      subtitle="Each row creates an area in an existing zone. Imported areas are ticked for this project."
      maxWidth="640px"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Upload size={16} />} onClick={commit} loading={importing} disabled={!result || result.errorCount > 0 || result.validCount === 0}>
            {result && result.validCount > 0 ? `Import ${result.validCount} area${result.validCount === 1 ? '' : 's'}` : 'Import'}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <ol style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <li>
            Download the template and fill one row per area. <strong>OrgNodeCode</strong> is the code of the zone (organization unit) the area belongs to.
          </li>
          <li>Upload the file. Nothing is saved until every row is valid and you choose Import.</li>
        </ol>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <Button variant="outline" icon={<Download size={16} />} onClick={downloadTemplate}>
            Download template
          </Button>
          <Button variant="secondary" icon={<FileSpreadsheet size={16} />} onClick={() => fileRef.current?.click()} loading={checking}>
            {fileName ? 'Choose another file' : 'Choose spreadsheet'}
          </Button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => void check(e.target.files?.[0])} />
        </div>
        {fileName && <div style={{ fontSize: '13px' }}>File: {fileName}</div>}
        {result && (
          <div className={result.errorCount ? 'pj-alert pj-alert-danger' : 'pj-alert pj-alert-success'} role="status" style={{ fontSize: '13px' }}>
            {result.errorCount === 0
              ? `${result.validCount} of ${result.totalRows} rows are ready to import.`
              : `${result.errorCount} problem${result.errorCount === 1 ? '' : 's'} found. Fix the spreadsheet and upload it again.`}
            {result.errorCount > 0 && (
              <ul style={{ margin: '8px 0 0', paddingLeft: '18px' }}>
                {result.errors.slice(0, 8).map((e, i) => (
                  <li key={i}>
                    Row {e.rowNumber}, {e.field}: {e.message}
                  </li>
                ))}
                {result.errors.length > 8 && <li>…and {result.errors.length - 8} more</li>}
              </ul>
            )}
          </div>
        )}
        {error && (
          <div className="pj-alert pj-alert-danger" role="alert" style={{ fontSize: '13px' }}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
};

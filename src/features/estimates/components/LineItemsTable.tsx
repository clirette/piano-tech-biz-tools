import React, { useState, useEffect, useRef } from 'react';
import { LineItem, LineItemPhoto } from '../../../types';
import { Button } from '../../../components/Button';
import { formatCurrency, parseToCents } from '../../../utils/currency';
import { lineItemTotal } from '../../../utils/calculations';
import { generateId } from '../../../utils/generateId';
import { compressPhoto } from '../../../utils/photo';

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return isDesktop;
}

const PRESETS: Array<Omit<LineItem, 'id'>> = [
  { description: 'Standard Tuning', type: 'labor', quantity: 1, unitPriceCents: 18000 },
  { description: 'Pitch Raise', type: 'labor', quantity: 1, unitPriceCents: 5000 },
  { description: 'Regulation', type: 'labor', quantity: 1, unitPriceCents: 30000 },
  { description: 'Voicing', type: 'labor', quantity: 1, unitPriceCents: 20000 },
  { description: 'Hammer Replacement', type: 'parts', quantity: 88, unitPriceCents: 300 },
  { description: 'String Repair', type: 'parts', quantity: 1, unitPriceCents: 5000 },
  { description: 'Damper Regulation', type: 'labor', quantity: 1, unitPriceCents: 15000 },
  { description: 'Action Cleaning', type: 'labor', quantity: 1, unitPriceCents: 10000 },
  { description: 'Pedal Repair', type: 'labor', quantity: 1, unitPriceCents: 7500 },
  { description: 'Key Re-covering', type: 'parts', quantity: 52, unitPriceCents: 400 },
];

interface LineItemsTableProps {
  lineItems: LineItem[];
  /** Return false when the change could not be saved, so a photo that doesn't fit is rolled back. */
  onChange: (items: LineItem[]) => boolean | void;
  /** Show the attach-photo control on each item */
  allowPhotos?: boolean;
}

const STORAGE_FULL_MESSAGE =
  "There isn't enough storage space left on this device to add that photo. " +
  'Remove some photos, or export a backup and delete old invoices, then try again.';

export function LineItemsTable({ lineItems, onChange, allowPhotos = false }: LineItemsTableProps) {
  const isDesktop = useIsDesktop();
  const photoInputRef = useRef<HTMLInputElement>(null);
  /** Which item the open file picker is attaching to */
  const photoTargetRef = useRef<string | null>(null);
  /** Latest items, for code that resumes after awaiting image compression */
  const lineItemsRef = useRef(lineItems);
  lineItemsRef.current = lineItems;
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState('');
  const [showPresets, setShowPresets] = useState(false);
  // Track which rows have their notes textarea expanded
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(
    () => new Set(lineItems.filter(i => i.lineNotes).map(i => i.id)),
  );

  // Controlled price string state — keeps mobile card and desktop table in sync
  const [localPrices, setLocalPrices] = useState<Record<string, string>>(
    () => Object.fromEntries(lineItems.map(item => [item.id, formatCurrency(item.unitPriceCents)])),
  );

  // Controlled quantity string state — allows clearing the field mid-edit
  const [localQuantities, setLocalQuantities] = useState<Record<string, string>>(
    () => Object.fromEntries(lineItems.map(item => [item.id, String(item.quantity)])),
  );

  // Sync localPrices and localQuantities when items are added or removed
  useEffect(() => {
    setLocalPrices(prev => {
      const next: Record<string, string> = {};
      for (const item of lineItems) {
        next[item.id] = item.id in prev ? prev[item.id] : formatCurrency(item.unitPriceCents);
      }
      return next;
    });
    setLocalQuantities(prev => {
      const next: Record<string, string> = {};
      for (const item of lineItems) {
        next[item.id] = item.id in prev ? prev[item.id] : String(item.quantity);
      }
      return next;
    });
  }, [lineItems]);

  function toggleNotes(id: string) {
    setExpandedNotes(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addBlankItem() {
    onChange([...lineItems, { id: generateId(), description: '', type: 'labor', quantity: 1, unitPriceCents: 0 }]);
  }

  function addPreset(preset: Omit<LineItem, 'id'>) {
    onChange([...lineItems, { ...preset, id: generateId() }]);
    setShowPresets(false);
  }

  function updateItem(id: string, changes: Partial<LineItem>) {
    onChange(lineItems.map(item => (item.id === id ? { ...item, ...changes } : item)));
  }

  function removeItem(id: string) {
    onChange(lineItems.filter(item => item.id !== id));
  }

  function pickPhotos(id: string) {
    photoTargetRef.current = id;
    setPhotoError('');
    photoInputRef.current?.click();
  }

  async function handlePhotoFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ''; // so picking the same file again still fires onChange
    const id = photoTargetRef.current;
    if (!id || files.length === 0) return;

    setPhotoBusyId(id);
    const added: LineItemPhoto[] = [];
    const unreadable: string[] = [];
    for (const file of files) {
      try {
        added.push(await compressPhoto(file));
      } catch {
        unreadable.push(file.name);
      }
    }
    setPhotoBusyId(null);

    const errors: string[] = [];
    if (unreadable.length) {
      errors.push(`Couldn't read ${unreadable.join(', ')} as a photo. Try a JPEG or PNG.`);
    }
    const current = lineItemsRef.current;
    if (added.length && current.some(item => item.id === id)) {
      const next = current.map(item =>
        item.id === id ? { ...item, photos: [...(item.photos ?? []), ...added] } : item,
      );
      if (onChange(next) === false) {
        onChange(current); // put back what was saved, so the screen matches storage
        errors.push(STORAGE_FULL_MESSAGE);
      }
    }
    setPhotoError(errors.join(' '));
  }

  function removePhoto(itemId: string, photoId: string) {
    const item = lineItems.find(i => i.id === itemId);
    const photos = (item?.photos ?? []).filter(p => p.id !== photoId);
    updateItem(itemId, { photos: photos.length ? photos : undefined });
    setPhotoError('');
  }

  function renderPhotos(item: LineItem) {
    const photos = item.photos ?? [];
    const busy = photoBusyId === item.id;
    if (!allowPhotos || (photos.length === 0 && !busy)) return null;
    return (
      <div className="flex flex-wrap gap-2">
        {photos.map((photo, i) => (
          <div key={photo.id} className="relative">
            <img
              src={photo.dataUrl}
              alt={`Photo ${i + 1} for ${item.description || 'this item'}`}
              className="h-16 w-16 rounded border border-slate-200 object-cover bg-white"
            />
            <button
              onClick={() => removePhoto(item.id, photo.id)}
              className="absolute -top-2 -right-2 h-5 w-5 rounded-full bg-white border border-slate-300 text-slate-500 hover:text-red-500 hover:border-red-300 text-xs leading-none shadow-sm"
              title="Remove photo"
            >
              ×
            </button>
          </div>
        ))}
        {busy && (
          <div className="h-16 w-16 rounded border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-400">
            Adding…
          </div>
        )}
      </div>
    );
  }

  function photoButton(item: LineItem, className: string) {
    if (!allowPhotos) return null;
    const count = item.photos?.length ?? 0;
    return (
      <button
        onClick={() => pickPhotos(item.id)}
        disabled={photoBusyId !== null}
        className={`${className} transition-colors leading-none disabled:opacity-40 ${
          count ? 'text-brand-500 hover:text-brand-700' : 'text-slate-300 hover:text-slate-500'
        }`}
        title="Attach photo"
        aria-label={count ? `Attach photo (${count} attached)` : 'Attach photo'}
      >
        📷
      </button>
    );
  }

  function handlePriceBlur(id: string, rawValue: string) {
    const cents = parseToCents(rawValue) || 0;
    updateItem(id, { unitPriceCents: cents });
    setLocalPrices(prev => ({ ...prev, [id]: formatCurrency(cents) }));
  }

  function handleQuantityBlur(id: string, rawValue: string) {
    const qty = Math.max(1, parseInt(rawValue, 10) || 1);
    updateItem(id, { quantity: qty });
    setLocalQuantities(prev => ({ ...prev, [id]: String(qty) }));
  }

  const cellInput = 'rounded border border-slate-200 px-2 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white';

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-5 space-y-4">
      {/*
        The Quick Add panel anchors to this row, not to the button. Anchoring it
        to the button put its right edge mid-screen on mobile, so a fixed-width
        panel ran off the left of the viewport and hid the service names.
      */}
      <div className="relative flex items-center justify-between flex-wrap gap-2">
        <h2 className="font-semibold text-slate-700">Services &amp; Parts</h2>
        <div className="flex gap-2">
          {/* Positioned from sm up, so the panel anchors to this button on
              desktop and to the header row on mobile. */}
          <div className="sm:relative">
            <Button variant="secondary" size="sm" onClick={() => setShowPresets(p => !p)}>
              ＋ Quick Add
            </Button>
            {showPresets && (
              <div className="absolute top-full inset-x-0 sm:inset-x-auto sm:right-0 sm:w-72 mt-1 z-10 bg-white border border-slate-200 rounded-xl shadow-lg py-1 max-h-[60vh] overflow-y-auto">
                {PRESETS.map(preset => (
                  <button
                    key={preset.description}
                    className="w-full text-left px-4 py-2.5 text-sm hover:bg-slate-50 flex justify-between items-center gap-2"
                    onClick={() => addPreset(preset)}
                  >
                    <span className="min-w-0 truncate">{preset.description}</span>
                    <span className="text-slate-500 text-xs shrink-0">{formatCurrency(preset.unitPriceCents)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <Button size="sm" onClick={addBlankItem}>
            ＋ Add Item
          </Button>
        </div>
      </div>

      {allowPhotos && (
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handlePhotoFiles}
          data-testid="line-item-photo-input"
        />
      )}
      {photoError && (
        <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {photoError}
        </p>
      )}

      {lineItems.length === 0 ? (
        <p className="text-sm text-slate-400 py-4 text-center">
          No items yet — use Quick Add or Add Item above.
        </p>
      ) : isDesktop ? (
        /* ── Desktop table layout ── */
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="pb-2 pr-3 w-full">Description</th>
                <th className="pb-2 pr-3 whitespace-nowrap">Type</th>
                <th className="pb-2 pr-3 whitespace-nowrap">Qty</th>
                <th className="pb-2 pr-3 whitespace-nowrap">Hours</th>
                <th className="pb-2 pr-3 whitespace-nowrap">Unit Price</th>
                <th className="pb-2 pr-3 whitespace-nowrap text-right">Total</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lineItems.map(item => (
                <React.Fragment key={item.id}>
                <tr>
                  <td className="py-2 pr-3">
                    <input
                      className="w-full rounded border border-slate-200 px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
                      value={item.description}
                      onChange={e => updateItem(item.id, { description: e.target.value })}
                      placeholder="Service description"
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <select
                      className="rounded border border-slate-200 px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
                      value={item.type}
                      onChange={e => updateItem(item.id, { type: e.target.value as LineItem['type'] })}
                    >
                      <option value="labor">Labor</option>
                      <option value="parts">Parts</option>
                    </select>
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      className="w-16 rounded border border-slate-200 px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
                     value={localQuantities[item.id] ?? String(item.quantity)}
                     onChange={e => setLocalQuantities(prev => ({ ...prev, [item.id]: e.target.value }))}
                     onBlur={e => handleQuantityBlur(item.id, e.target.value)}
                   />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={0.25}
                      className="w-16 rounded border border-slate-200 px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
                      value={item.hours ?? ''}
                      placeholder="—"
                      onChange={e => {
                        const val = e.target.value;
                        updateItem(item.id, { hours: val === '' ? undefined : Math.max(0, Number(val)) });
                      }}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      className="w-24 rounded border border-slate-200 px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
                      inputMode="decimal"
                      value={localPrices[item.id] ?? ''}
                      onChange={e => setLocalPrices(prev => ({ ...prev, [item.id]: e.target.value }))}
                      onBlur={e => handlePriceBlur(item.id, e.target.value)}
                      placeholder="$0.00"
                    />
                  </td>
                  <td className="py-2 pr-3 text-right font-medium text-slate-700 whitespace-nowrap">
                    {formatCurrency(lineItemTotal(item))}
                  </td>
                  <td className="py-2">
                    <div className="flex items-center gap-1">
                      {photoButton(item, 'text-sm px-1')}
                      <button
                        onClick={() => toggleNotes(item.id)}
                        className={`transition-colors text-sm leading-none px-1 ${
                          expandedNotes.has(item.id) || item.lineNotes
                            ? 'text-brand-500 hover:text-brand-700'
                            : 'text-slate-300 hover:text-slate-500'
                        }`}
                        title={expandedNotes.has(item.id) ? 'Hide note' : 'Add note'}
                      >
                        ✎
                      </button>
                      <button
                        onClick={() => removeItem(item.id)}
                        className="text-slate-400 hover:text-red-500 transition-colors text-base leading-none"
                        title="Remove item"
                      >
                        ×
                      </button>
                    </div>
                  </td>
                </tr>
                {expandedNotes.has(item.id) && (
                  <tr className="bg-slate-50">
                    <td colSpan={7} className="px-3 pb-3 pt-1">
                      <textarea
                        className="w-full rounded border border-slate-200 px-2 py-1.5 text-sm text-slate-700 placeholder-slate-400 resize-y min-h-[3.5rem] focus:outline-none focus:ring-1 focus:ring-brand-500"
                        rows={2}
                        placeholder="Add a note for this line item…"
                        value={item.lineNotes ?? ''}
                        onChange={e => updateItem(item.id, { lineNotes: e.target.value || undefined })}
                      />
                    </td>
                  </tr>
                )}
                {renderPhotos(item) && (
                  <tr className="bg-slate-50">
                    <td colSpan={7} className="px-3 pb-3 pt-2">
                      {renderPhotos(item)}
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* ── Mobile card layout ── */
        <div className="space-y-3">
          {lineItems.map(item => (
            <React.Fragment key={item.id}>
              <div className="border border-slate-200 rounded-lg p-3 space-y-2.5 bg-slate-50/50">
                {/* Description + action buttons */}
                <div className="flex gap-2 items-center">
                  <input
                    className={`flex-1 ${cellInput}`}
                    value={item.description}
                    onChange={e => updateItem(item.id, { description: e.target.value })}
                    placeholder="Service description"
                  />
                  {photoButton(item, 'p-2 rounded text-base')}
                  <button
                    onClick={() => toggleNotes(item.id)}
                    className={`p-2 rounded transition-colors text-base leading-none ${
                      expandedNotes.has(item.id) || item.lineNotes
                        ? 'text-brand-500 hover:text-brand-700'
                        : 'text-slate-300 hover:text-slate-500'
                    }`}
                    title={expandedNotes.has(item.id) ? 'Hide note' : 'Add note'}
                  >
                    ✎
                  </button>
                  <button
                    onClick={() => removeItem(item.id)}
                    className="p-2 rounded text-slate-400 hover:text-red-500 transition-colors text-xl leading-none"
                    title="Remove item"
                  >
                    ×
                  </button>
                </div>

                {/* Type + Qty + Hours */}
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    className={`flex-1 min-w-[90px] ${cellInput}`}
                    value={item.type}
                    onChange={e => updateItem(item.id, { type: e.target.value as LineItem['type'] })}
                  >
                    <option value="labor">Labor</option>
                    <option value="parts">Parts</option>
                  </select>
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-slate-500 whitespace-nowrap">Qty</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      className={`w-16 ${cellInput}`}
                      value={localQuantities[item.id] ?? String(item.quantity)}
                      onChange={e => setLocalQuantities(prev => ({ ...prev, [item.id]: e.target.value }))}
                      onBlur={e => handleQuantityBlur(item.id, e.target.value)}
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-slate-500 whitespace-nowrap">Hrs</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={0.25}
                      className={`w-16 ${cellInput}`}
                      value={item.hours ?? ''}
                      placeholder="—"
                      onChange={e => {
                        const val = e.target.value;
                        updateItem(item.id, { hours: val === '' ? undefined : Math.max(0, Number(val)) });
                      }}
                    />
                  </div>
                </div>

                {/* Unit Price + Total */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 shrink-0">Price</span>
                    <input
                      className={`w-28 ${cellInput}`}
                      inputMode="decimal"
                      value={localPrices[item.id] ?? ''}
                      onChange={e => setLocalPrices(prev => ({ ...prev, [item.id]: e.target.value }))}
                      onBlur={e => handlePriceBlur(item.id, e.target.value)}
                      placeholder="$0.00"
                    />
                  </div>
                  <span className="font-semibold text-slate-700 whitespace-nowrap">
                    {formatCurrency(lineItemTotal(item))}
                  </span>
                </div>

                {/* Line notes */}
                {expandedNotes.has(item.id) && (
                  <textarea
                    className="w-full rounded border border-slate-200 px-2 py-2 text-sm text-slate-700 placeholder-slate-400 resize-y min-h-[3.5rem] focus:outline-none focus:ring-1 focus:ring-brand-500"
                    rows={2}
                    placeholder="Add a note for this line item…"
                    value={item.lineNotes ?? ''}
                    onChange={e => updateItem(item.id, { lineNotes: e.target.value || undefined })}
                  />
                )}

                {/* Photos */}
                {renderPhotos(item)}
              </div>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

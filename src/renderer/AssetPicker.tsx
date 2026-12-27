import { immutableAuthoringIndex } from './authoring-index';
import { lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useId } from 'react';
import { AssetImportContext } from './AssetImportContext';
import { createPortal } from 'react-dom';
import { Image, Music2, Film, Type, Bone, Search, X, Check, Folder, Play, Square, FileCode2, Crop, Scissors } from 'lucide-react';
import type { Asset, AssetCategory, Project } from '../core/model';
import type { AudioClip } from '../core/audio-clip';
import { previewAudioGain, previewClipGain } from '../core/preview-audio';
import { assetCategories, assetCategoryNames, categoryAcceptsKind, groupedAssets } from '../core/asset-library';
import type { AssetUrl } from './StageEditor';
import { completionScore } from '../core/text-completion';
import './asset-picker-extensions.css';
import './asset-detail-preview.css';
import { isAssetAudioPreviewOwner, ownAssetAudioPreview, releaseAssetAudioPreview, stopAssetAudioPreview } from './asset-audio-preview-owner';
export { stopAssetAudioPreview } from './asset-audio-preview-owner';

const ResourceSpinePreview = lazy(() => import('./SpinePreview').then(module => ({ default: module.ResourceSpinePreview })));
const AssetImageEditor = lazy(() => import('./AssetImageEditor').then(module => ({ default: module.AssetImageEditor })));
const AssetAudioEditor = lazy(() => import('./AssetAudioEditor').then(module => ({ default: module.AssetAudioEditor })));

const kindNames = { image: '图片', audio: '音频', video: '视频', font: '字体', spine: '骨骼', script: '旧脚本（已停用）', all: '资源' };
const ASSET_PAGE_SIZE = 80;
const categoryCache = new WeakMap<Project, Map<string, AssetCategory>>();

export function AssetAudioPreview({ assetId, src, label, compact = false, disabled = false, volume, clip }: {
  assetId: string; src?: string; label: string; compact?: boolean; disabled?: boolean; volume?: number; clip?: AudioClip;
}) {
  const player = useRef<HTMLAudioElement>(null);
  const request = useRef(0);
  const [playing, setPlaying] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => {
    const audio = player.current;
    if (!audio) return;
    request.current += 1;
    // Development StrictMode can reuse this element after its cleanup.
    if (src && audio.getAttribute('src') !== src) audio.src = src;
    setPlaying(false); setFailed(false);
    return () => {
      request.current += 1;
      releaseAssetAudioPreview(audio);
      audio.pause(); audio.removeAttribute('src'); audio.load();
    };
  }, [src, assetId, clip?.instanceId, clip?.offset, clip?.duration]);
  useEffect(() => {
    const audio = player.current;
    if (!audio) return;
    if (!clip) {
      if (volume !== undefined && Number.isFinite(volume)) audio.volume = Math.max(0, Math.min(1, volume));
      return;
    }
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      if (audio.paused || !isAssetAudioPreviewOwner(audio)) return;
      const elapsed = audio.currentTime - clip.offset;
      if (elapsed >= clip.duration) { audio.pause(); return; }
      audio.volume = clip.volume * previewAudioGain(elapsed, 0, Math.min(clip.duration, clip.fadeIn)) * previewClipGain(elapsed, { at: 0, duration: clip.duration, fadeOut: clip.fadeOut });
      frame = requestAnimationFrame(tick);
    };
    tick();
    const stop = () => { if (audio.currentTime >= clip.offset + clip.duration) audio.pause(); };
    audio.addEventListener('timeupdate', stop);
    return () => { cancelAnimationFrame(frame); audio.removeEventListener('timeupdate', stop); };
  }, [src, assetId, volume, playing, clip]);
  useEffect(() => {
    if (!disabled) return;
    request.current += 1;
    const audio = player.current;
    if (audio) { releaseAssetAudioPreview(audio); audio.pause(); }
    setPlaying(false);
  }, [disabled]);
  const toggle = () => {
    const audio = player.current;
    if (!audio || !src || disabled) return;
    const currentRequest = ++request.current;
    if (!audio.paused) { audio.pause(); if (audio.readyState > 0) audio.currentTime = 0; return; }
    if (clip) {
      if (clip.duration <= 0 || clip.offset >= audio.duration) { setFailed(true); return; }
      audio.volume = clip.fadeIn ? 0 : clip.volume;
      audio.currentTime = clip.offset;
    }
    setFailed(false); ownAssetAudioPreview(audio);
    void audio.play().catch(error => {
      if (error?.name === 'AbortError' || request.current !== currentRequest || player.current !== audio || audio.getAttribute('src') !== src || !isAssetAudioPreviewOwner(audio)) return;
      releaseAssetAudioPreview(audio);
      setPlaying(false); setFailed(true);
    });
  };
  return <span className={`asset-audio-preview${compact ? ' asset-audio-preview-compact' : ''}`} data-asset-audio-playing={String(playing)}>
    <audio ref={player} data-asset-audio-preview={assetId} aria-label={label} controls={!compact && !disabled} hidden={compact} preload="metadata" src={src}
      onPlay={event => {
        const audio = event.currentTarget;
        if (disabled) { audio.pause(); return; }
        if (audio.paused) return;
        ownAssetAudioPreview(audio); setPlaying(true); setFailed(false);
      }} onPause={event => { releaseAssetAudioPreview(event.currentTarget); setPlaying(false); }}
      onEnded={event => { releaseAssetAudioPreview(event.currentTarget); setPlaying(false); }}
      onError={event => { releaseAssetAudioPreview(event.currentTarget); setPlaying(false); setFailed(true); }} />
    {compact && <button type="button" className="ui-sound-audition" aria-label={playing ? `停止${label}` : label} title={!src ? '音频文件不可用' : playing ? '停止试听' : label} aria-pressed={playing} disabled={disabled || !src} onClick={toggle}>
      {playing ? <Square size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
    </button>}
    {failed && <small className="asset-audio-preview-error" role="status">无法试听，请检查音频文件。</small>}
  </span>;
}

export interface UiAssetPickerPreset { id: string; label: string; description?: string; assetId?: string }

function previewCategories(project: Project) {
  let result = categoryCache.get(project);
  if (!result) { result = assetCategories(project); categoryCache.set(project, result); }
  return result;
}

function assetAnchorIsVisible(anchor: HTMLElement) {
  const bounds = anchor.getBoundingClientRect();
  let left = Math.max(0, bounds.left), right = Math.min(innerWidth, bounds.right);
  let top = Math.max(0, bounds.top), bottom = Math.min(innerHeight, bounds.bottom);
  const clips = (value: string) => value === 'auto' || value === 'scroll' || value === 'hidden' || value === 'clip';
  for (let ancestor = anchor.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    const rect = ancestor.getBoundingClientRect();
    if (clips(style.overflowX)) { left = Math.max(left, rect.left); right = Math.min(right, rect.right); }
    if (clips(style.overflowY)) { top = Math.max(top, rect.top); bottom = Math.min(bottom, rect.bottom); }
    if (right <= left || bottom <= top) return false;
  }
  return right > left && bottom > top;
}

type PreviewDialogProps = { asset: Asset; assetUrl: AssetUrl; onClose: () => void };
export function ResourcePreviewDialog(props: PreviewDialogProps) {
  return <ResourcePreviewSession key={`${props.asset.id}:${props.assetUrl(props.asset.id)}`} {...props} />;
}

function ResourcePreviewSession({ asset, assetUrl, onClose }: PreviewDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState(false), [saved, setSaved] = useState(''), [saving, setSaving] = useState(false);
  const url = assetUrl(asset.id);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    if (asset.kind === 'audio') stopAssetAudioPreview();
    dialog.current?.showModal();
    return () => previous?.focus({ preventScroll: true });
  }, []);
  const cancel = () => { if (!saving) { if (editing) setEditing(false); else onClose(); } };
  return createPortal(<dialog ref={dialog} className="asset-picker-dialog resource-preview-dialog" aria-label={`资源详情 ${asset.name}`} onCancel={event => { event.preventDefault(); cancel(); }} onClick={event => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) cancel();
  }}>
    <header><div><strong>{asset.name}</strong><span>{asset.category ? assetCategoryNames[asset.category] : kindNames[asset.kind]}{asset.width && asset.height ? ` · ${asset.width} × ${asset.height}` : ''}</span></div><button className="icon-button" aria-label="关闭资源预览" disabled={saving} onClick={onClose}><X size={18} /></button></header>
    <Suspense fallback={<div className="resource-preview-media" role="status">正在加载预览…</div>}>
      {editing && url ? asset.kind === 'audio' ? <AssetAudioEditor key={url} url={url} name={asset.name} onBusy={setSaving} onCancel={() => setEditing(false)} onSaved={file => { setSaved(file); setEditing(false); }} /> : <AssetImageEditor key={url} url={url} name={asset.name} onBusy={setSaving} onCancel={() => setEditing(false)} onSaved={file => { setSaved(file); setEditing(false); }} />
        : asset.kind === 'spine' ? <ResourceSpinePreview key={asset.id} asset={asset} url={url} />
        : <div className="resource-preview-media"><AssetPicture asset={asset} assetUrl={assetUrl} detail /></div>}
    </Suspense>
    {saved && !editing && <p className="asset-copy-saved" role="status">副本已另存为 {saved}。可通过资源管理器的「导入」添加到作品。</p>}
    {!editing && <footer><code>{asset.sourcePath ?? asset.path}</code>{asset.kind === 'image' && url && <button type="button" className="asset-crop-open" onClick={() => { setEditing(true); setSaved(''); }}><Crop size={15} />裁剪与旋转</button>}{asset.kind === 'audio' && url && <button type="button" className="asset-crop-open" onClick={() => { stopAssetAudioPreview(); setEditing(true); setSaved(''); }}><Scissors size={15} />剪辑与调音</button>}<button type="button" onClick={onClose}>关闭</button></footer>}
  </dialog>, document.body);
}

function AssetPicture({ asset, assetUrl, detail = false }: { asset?: Asset; assetUrl: AssetUrl; detail?: boolean }) {
  const [failed, setFailed] = useState(false);
  const url = assetUrl(asset?.id);
  useEffect(() => setFailed(false), [url]);
  if (!asset) return <Image size={22} aria-hidden="true" />;
  if (asset.kind === 'script') return <><FileCode2 size={detail ? 42 : 22} aria-hidden="true" />{detail && <span role="status">旧脚本仅供查阅，Godot 无法执行。</span>}</>;
  if (asset.kind === 'image' && url && !failed) return <img src={url} alt={detail ? asset.name : ''} loading={detail ? 'eager' : 'lazy'} draggable={false} onError={() => setFailed(true)} />;
  if (detail && asset.kind === 'audio') return <AssetAudioPreview assetId={asset.id} label={`试听 ${asset.name}`} src={url} />;
  if (detail && asset.kind === 'video' && url && !failed) return <video aria-label={`预览 ${asset.name}`} controls preload="metadata" src={url} onError={() => setFailed(true)} />;
  if (detail && (asset.kind === 'image' || asset.kind === 'video') && (failed || !url)) return <span className="asset-preview-recovery"><span role="status">{kindNames[asset.kind]}无法预览，请检查素材文件。</span>{url && <button type="button" className="small-button" onClick={() => setFailed(false)}>重新加载预览</button>}</span>;
  if (detail && asset.kind === 'font') return <><style>{`@font-face { font-family: "picker_${asset.id}"; src: url(${JSON.stringify(url)}); }`}</style><span className="asset-picker-font" style={{ fontFamily: `"picker_${asset.id}", sans-serif` }}>春江潮水连海平<br />中文字体预览 Aa 123</span></>;
  const Icon = asset.kind === 'audio' ? Music2 : asset.kind === 'video' ? Film : asset.kind === 'font' ? Type : asset.kind === 'spine' ? Bone : Image;
  return <><Icon size={detail ? 42 : 22} aria-hidden="true" />{failed && <small>图片无法预览</small>}</>;
}

/** Keep the compact keyboard selector, with a visual browser for large asset libraries. */
export function UiAssetSelect({ project, kind, value, onChange, assetUrl, label, empty = '沿用默认', category = kind === 'image' ? 'ui' : kind === 'audio' ? 'bgm' : kind, allowedIds, importExtensions, buttonOnly = false, onBrowserOpenChange, allowEmpty = true,
  presets, selectedPreset, onPresetChange, buttonLabel, buttonTitle, confirmSelection = false, allowImport = true, disabled = false }: {
  project: Project; kind: Asset['kind'] | 'all'; value?: string; onChange: (value?: string) => void; assetUrl: AssetUrl; label?: string; empty?: string; category?: AssetCategory | 'all'; allowedIds?: string[]; importExtensions?: string[]; buttonOnly?: boolean; onBrowserOpenChange?: (open: boolean) => void; allowEmpty?: boolean;
  presets?: readonly UiAssetPickerPreset[]; selectedPreset?: string; onPresetChange?: (id: string) => void;
  buttonLabel?: string; buttonTitle?: string; confirmSelection?: boolean; allowImport?: boolean; disabled?: boolean;
}) {
  const displayLabel = label ?? `选择${kindNames[kind]}`;
  const FileIcon = kind === 'audio' ? Music2 : kind === 'font' ? Type : kind === 'script' ? FileCode2 : undefined;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [candidate, setCandidate] = useState<string>();
  const [candidatePreset, setCandidatePreset] = useState<string>();
  const importAsset = useContext(AssetImportContext);
  const [importing, setImporting] = useState(false), [importError, setImportError] = useState('');
  const [importedSelection, setImportedSelection] = useState<string>();
  const [scopeCategory, setScopeCategory] = useState<AssetCategory | 'all'>(category);
  const [group, setGroup] = useState('');
  const [visibleCount, setVisibleCount] = useState(ASSET_PAGE_SIZE);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLSpanElement>(null), input = useRef<HTMLInputElement>(null), suggestions = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const listId = useId();
  const [inlineOpen, setInlineOpen] = useState(false), [inlineQuery, setInlineQuery] = useState(''), [optionIndex, setOptionIndex] = useState(0);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 200, maxHeight: 236, above: false });
  const index = immutableAuthoringIndex.assets(project);
  const allowed = useMemo(() => allowedIds ? new Set(allowedIds) : undefined, [allowedIds]);
  const resolveAsset = (id?: string) => {
    const asset = index.byId.get(id ?? '');
    return asset && (kind === 'all' || asset.kind === kind) && (!allowed || allowed.has(asset.id)) ? asset : undefined;
  };
  // A closed field needs only its selected identity, not project-wide categorization/filtering.
  const categories = useMemo(() => open || inlineOpen ? previewCategories(project) : undefined, [project, open, inlineOpen]);
  const assets = useMemo(() => {
    if (!open && !inlineOpen) return [];
    if (kind === 'script') return [];
    const items = kind === 'all' ? index.all.filter(asset => asset.kind !== 'script') : index.byKind.get(kind) ?? [];
    return allowed ? items.filter(asset => allowed.has(asset.id)) : items;
  }, [index, kind, allowed, open, inlineOpen]);
  const compact = inlineOpen ? assets.filter(asset => category === 'all' || categories?.get(asset.id) === category || asset.id === value) : [];
  const inlineChoices = inlineOpen ? compact.map(asset => ({ asset, score: completionScore(asset.name, inlineQuery, [asset.path, asset.sourcePath ?? '']) })).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 60).map(item => item.asset) : [];
  const options = allowEmpty && !inlineQuery.trim() ? [undefined, ...inlineChoices] : inlineChoices;
  const groups = useMemo(() => open ? groupedAssets(project, assets.filter(asset => scopeCategory === 'all' || categories?.get(asset.id) === scopeCategory)) : [], [open, project, assets, scopeCategory, categories]);
  const selected = resolveAsset(value);
  const inspectedPreset = presets?.find(preset => preset.id === candidatePreset);
  const inspected = resolveAsset(inspectedPreset?.assetId ?? candidate);
  const filteredGroups = useMemo(() => groups.filter(item => !group || item.name === group).map(item => !query.trim() ? item : { ...item, assets: item.assets.filter(asset => completionScore(asset.name, query, [asset.path, asset.sourcePath ?? '', item.name]) > 0) }).filter(item => item.assets.length), [groups, group, query]);
  const filteredCount = useMemo(() => filteredGroups.reduce((count, item) => count + item.assets.length, 0), [filteredGroups]);
  const visibleGroups: typeof filteredGroups = [];
  let remaining = visibleCount;
  for (const item of filteredGroups) {
    if (remaining <= 0) break;
    const visibleAssets = item.assets.slice(0, remaining);
    visibleGroups.push({ ...item, assets: visibleAssets });
    remaining -= visibleAssets.length;
  }
  useEffect(() => setVisibleCount(ASSET_PAGE_SIZE), [open, query, scopeCategory, group]);
  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    return () => { if (!onBrowserOpenChange) trigger.current?.focus({ preventScroll: true }); };
  }, [open]);
  const close = () => { if (importing) return; if (kind === 'audio') stopAssetAudioPreview(); dialog.current?.close(); setOpen(false); onBrowserOpenChange?.(false); };
  const choose = (id?: string) => { if (disabled || importing || !id && !allowEmpty) return; if (id && !resolveAsset(id)) { setImportError('素材类型不适用于当前选项。'); return; } onChange(id); close(); };
  const choosePreset = () => { if (disabled || importing || !inspectedPreset || !onPresetChange) return; onPresetChange(inspectedPreset.id); close(); };
  const inspectAsset = (id?: string) => { if (kind === 'audio' && (candidate !== id || candidatePreset)) stopAssetAudioPreview(); setCandidatePreset(undefined); setCandidate(id); };
  useEffect(() => { if (disabled) { setInlineOpen(false); if (open) close(); } }, [disabled, open]);
  useEffect(() => {
    if (!importing && importedSelection && index.byId.has(importedSelection)) {
      setImportedSelection(undefined); choose(importedSelection);
    }
  }, [project, importedSelection, importing]);
  const pickInline = (id?: string) => { if (disabled) return; setInlineOpen(false); setInlineQuery(''); onChange(id); };
  const openInline = () => { setInlineQuery(''); setInlineOpen(true); setOptionIndex(0); };
  useLayoutEffect(() => {
    if (!inlineOpen) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const anchor = input.current;
      if (!anchor?.isConnected || !assetAnchorIsVisible(anchor)) { setInlineOpen(false); return; }
      const bounds = anchor.getBoundingClientRect();
      const margin = 8, gap = 3, availableWidth = Math.max(0, innerWidth - margin * 2);
      const width = Math.min(availableWidth, Math.max(220, bounds.width));
      const left = Math.max(margin, Math.min(bounds.left, innerWidth - margin - width));
      const aboveSpace = Math.max(0, bounds.top - margin - gap);
      const belowSpace = Math.max(0, innerHeight - margin - bounds.bottom - gap);
      const above = aboveSpace > belowSpace;
      const maxHeight = Math.min(236, above ? aboveSpace : belowSpace);
      const top = above ? bounds.top : bounds.bottom + gap;
      setPosition(current => current.left === left && current.top === top && current.width === width && current.maxHeight === maxHeight && current.above === above
        ? current
        : { left, top, width, maxHeight, above });
    };
    const schedulePlace = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    window.addEventListener('resize', schedulePlace);
    document.addEventListener('scroll', schedulePlace, true);
    window.visualViewport?.addEventListener('resize', schedulePlace);
    window.visualViewport?.addEventListener('scroll', schedulePlace);
    const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedulePlace);
    if (input.current) {
      resizeObserver?.observe(input.current);
      for (let ancestor = input.current.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) resizeObserver?.observe(ancestor);
    }
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!input.current?.contains(target) && !trigger.current?.contains(target) && !suggestions.current?.contains(target)) setInlineOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', schedulePlace);
      document.removeEventListener('scroll', schedulePlace, true);
      window.visualViewport?.removeEventListener('resize', schedulePlace);
      window.visualViewport?.removeEventListener('scroll', schedulePlace);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [inlineOpen]);
  useEffect(() => { suggestions.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [optionIndex]);
  return <span className={`ui-asset-field ${buttonOnly ? 'asset-browse-only' : ''}`} ref={field}>
    {!buttonOnly && <><span className="ui-asset-mini" aria-hidden="true"><AssetPicture asset={selected} assetUrl={assetUrl} /></span><input ref={input} role="combobox" aria-label={displayLabel} disabled={disabled} aria-autocomplete="list" aria-expanded={inlineOpen} aria-controls={inlineOpen ? listId : undefined} aria-activedescendant={inlineOpen && options.length ? `${listId}-${optionIndex}` : undefined} value={inlineOpen ? inlineQuery : selected?.name ?? (value ? '素材已丢失' : '')} placeholder={selected?.name ?? empty} onFocus={openInline} onClick={() => { if (!inlineOpen) openInline(); }} onChange={event => { setInlineQuery(event.target.value); setInlineOpen(true); setOptionIndex(0); }} onBlur={() => { composing.current = false; setInlineOpen(false); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
      if ((event.key === 'Escape' || event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) { event.stopPropagation(); return; }
      if (event.key === 'Escape') { event.stopPropagation(); setInlineOpen(false); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setInlineOpen(true); setOptionIndex(index => Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))); }
      if (event.key === 'Enter' && inlineOpen) { event.preventDefault(); event.stopPropagation(); if (optionIndex < options.length) pickInline(options[optionIndex]?.id); }
    }} /></>}
    <button type="button" ref={trigger} className="ui-asset-thumbnail" aria-label={`浏览${displayLabel}`} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} title={buttonTitle ?? (selected ? `${selected.name}\n${selected.sourcePath ?? selected.path}\n点击浏览${kindNames[kind]}` : `浏览${kindNames[kind]}`)} onClick={() => { if (kind === 'audio') stopAssetAudioPreview(); setInlineOpen(false); setCandidate(value); setCandidatePreset(selectedPreset); setQuery(''); setImportError(''); setScopeCategory(category); setGroup(''); onBrowserOpenChange?.(true); setOpen(true); }}>
      <Folder size={15} />{buttonOnly && <span>{buttonLabel ?? selected?.name ?? (value ? '素材已丢失' : '选择资源…')}</span>}
    </button>
    {inlineOpen && createPortal(<div className="asset-combobox-options" ref={suggestions} id={listId} role="listbox" aria-label={`${displayLabel}搜索结果`} style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight, transform: position.above ? 'translateY(calc(-100% - 3px))' : undefined }} onMouseDown={event => event.preventDefault()} onWheel={event => event.stopPropagation()}>{options.map((asset, index) => <button type="button" role="option" key={asset?.id ?? 'empty'} id={`${listId}-${index}`} aria-selected={optionIndex === index} onClick={() => pickInline(asset?.id)}><span className="ui-asset-mini"><AssetPicture asset={asset} assetUrl={assetUrl} /></span><span>{asset?.name ?? empty}<small>{asset?.path}</small></span></button>)}{!options.length && <p>没有匹配的资源</p>}</div>, field.current?.closest('dialog') ?? document.body)}
    {open && createPortal(<dialog className="asset-picker-dialog" aria-label={`${displayLabel}资源浏览器`} ref={dialog} onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) { const r = event.currentTarget.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close(); } }}>
      <header><div><strong>选择{kindNames[kind]}</strong><span>{displayLabel} · {assets.length} 项{kind === 'all' ? '资源' : '可用' + kindNames[kind]}</span></div><button type="button" className="icon-button" aria-label="关闭资源浏览器" onClick={close}><X size={18} /></button></header>
      {!!presets?.length && <div className="asset-picker-presets" role="group" aria-label={`${displayLabel}默认选项`}>{presets.map(preset => <button type="button" key={preset.id} data-asset-picker-preset={preset.id} className={candidatePreset === preset.id ? 'selected' : undefined} aria-label={preset.label} aria-pressed={candidatePreset === preset.id} disabled={disabled || importing || !onPresetChange} onClick={() => { if (kind === 'audio' && candidatePreset !== preset.id) stopAssetAudioPreview(); setCandidate(undefined); setCandidatePreset(preset.id); }}>
        <span>{preset.label}</span>{preset.description && <small>{preset.description}</small>}{candidatePreset === preset.id && <Check size={14} aria-hidden="true" />}
      </button>)}</div>}
      <div className="asset-picker-search"><Search size={16} /><input autoFocus aria-label="搜索可选资源" placeholder="搜索名称、角色或文件夹…" value={query} onChange={event => setQuery(event.target.value)} /><select aria-label="可选素材分类" value={scopeCategory} onChange={event => { setScopeCategory(event.target.value as typeof scopeCategory); setGroup(''); }}><option value="all">全部{kindNames[kind]}</option>{(Object.entries(assetCategoryNames) as [AssetCategory, string][]).filter(([key]) => key !== 'script' && (kind === 'all' || categoryAcceptsKind(key, kind))).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select><span role="status">{filteredCount} 项</span></div>
      <div className="asset-picker-body"><nav className="asset-picker-folders" aria-label="可选素材文件夹"><button type="button" className={!group ? 'active' : ''} onClick={() => setGroup('')}><Folder size={14} />当前分类全部</button>{groups.map(item => <button type="button" key={item.name} className={group === item.name ? 'active' : ''} title={item.name} onClick={() => setGroup(item.name)}><Folder size={14} /><span>{item.name}</span><small>{item.assets.length}</small></button>)}</nav><div className={`asset-picker-grid${FileIcon ? ' asset-picker-file-list' : ''}`} role="group" aria-label="可选资源">
        {allowEmpty && <button type="button" className={`asset-picker-card ${!candidate && !candidatePreset ? 'selected' : ''}`} aria-pressed={!candidate && !candidatePreset} onClick={() => inspectAsset(undefined)} onDoubleClick={confirmSelection ? undefined : () => choose(undefined)}>{FileIcon ? <X size={14} /> : <span className="asset-picker-card-image"><X size={24} /></span>}<span>{empty}</span></button>}
        {visibleGroups.map(group => <div className="asset-picker-group" key={group.name}><h3>{group.name}</h3><div>{group.assets.map(asset => <button type="button" key={asset.id} className={`asset-picker-card ${!candidatePreset && candidate === asset.id ? 'selected' : ''}`} aria-label={`预览资源 ${asset.name}`} aria-description={FileIcon ? asset.sourcePath ?? asset.path : undefined} aria-pressed={!candidatePreset && candidate === asset.id} onClick={() => inspectAsset(asset.id)} onDoubleClick={confirmSelection ? undefined : () => choose(asset.id)}>
          {FileIcon ? <>{!candidatePreset && candidate === asset.id ? <Check size={15} /> : <FileIcon size={15} />}<span title={asset.name}>{asset.name}</span><small className="asset-picker-file-path" title={asset.sourcePath ?? asset.path}><bdi>{asset.sourcePath ?? asset.path}</bdi></small></> : <><span className="asset-picker-card-image"><AssetPicture asset={asset} assetUrl={assetUrl} />{!candidatePreset && candidate === asset.id && <Check className="asset-picker-check" size={15} />}</span><span title={asset.name}>{asset.name}</span>{asset.width && asset.height ? <small>{asset.width} × {asset.height}</small> : <small>{asset.path.split('.').at(-1)?.toUpperCase()}</small>}</>}
        </button>)}</div></div>)}
        {filteredCount > visibleCount && <div className="asset-picker-more"><span>已显示 {visibleCount} / {filteredCount} 项</span><button type="button" aria-label="继续显示可选资源" disabled={disabled || importing} onClick={() => setVisibleCount(count => Math.min(filteredCount, count + ASSET_PAGE_SIZE))}>继续显示</button></div>}
        {!filteredCount && <div className="asset-picker-empty"><span role="status">{assets.length ? `没有匹配的${kindNames[kind]}` : `当前没有可选${kindNames[kind]}`}</span>{!!assets.length && <button type="button" className="small-button" onClick={() => { setQuery(''); setGroup(''); setScopeCategory('all'); }}>显示全部可选{kindNames[kind]}</button>}</div>}
      </div><aside className="asset-picker-detail" aria-label="资源预览">
        <div className="asset-picker-large" key={candidatePreset ?? candidate ?? 'empty'}><AssetPicture asset={inspected} assetUrl={assetUrl} detail /></div>
        <strong>{inspectedPreset?.label ?? inspected?.name ?? empty}</strong>{inspectedPreset?.description && <span>{inspectedPreset.description}</span>}{inspected && <><span>{assetCategoryNames[categories?.get(inspected.id) ?? 'other']}{inspected.width && inspected.height ? ` · ${inspected.width} × ${inspected.height}` : ''}</span><code>{inspected.sourcePath ?? inspected.path}</code></>}
        <small>{confirmSelection ? `选中候选后可${(inspected?.kind ?? kind) === 'audio' ? '试听' : '预览'}，点击下方按钮确认。` : '单击查看预览，双击使用资源。'}</small>
      </aside></div>
      {importError && <p role="alert" className="export-errors">{importError}</p>}
      <footer>{allowImport && importAsset && kind !== 'spine' && kind !== 'script' && (!allowedIds || importExtensions) && <button type="button" disabled={importing || disabled} title={project.resourceSettings?.importMode === 'reference' ? '按项目设置引用原文件' : '按项目设置复制进素材文件夹'} onClick={async () => {
        setImporting(true); setImportError('');
        try { const extensions = importExtensions ?? ({ image: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif'], audio: ['ogg', 'opus', 'wav', 'mp3', 'flac'], video: ['webm', 'mp4', 'ogv'], font: ['ttf', 'otf'], all: undefined }[kind]); const asset = await importAsset({ single: true, extensions, category: category === 'all' ? undefined : category }); if (asset) setImportedSelection(asset.id); }
        catch (error) { setImportError(error instanceof Error ? error.message : String(error)); }
        finally { setImporting(false); }
      }}><Folder size={15} />{importing ? '正在导入…' : '选择项目外素材'}</button>}<span className="spacer" /><button type="button" disabled={importing} onClick={close}>取消</button><button type="button" className="primary" disabled={disabled || importing || (inspectedPreset ? !onPresetChange : !!candidate && !inspected || !candidate && !allowEmpty)} onClick={() => inspectedPreset ? choosePreset() : choose(candidate)}>{inspectedPreset ? `使用${inspectedPreset.label}` : !candidate && !allowEmpty ? '请选择素材' : '使用' + (inspected ? '所选资源' : empty)}</button></footer>
    </dialog>, document.body)}
  </span>;
}

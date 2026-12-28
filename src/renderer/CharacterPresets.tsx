import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Check, Frame, ImageOff, MapPin, Plus, Star } from 'lucide-react';
import { effectiveCharacter, makeId, type Character, type CharacterFramingPreset, type Project } from '../core/model';
import { characterDisplayPreset, characterDisplayPresets, characterFramingPreset, characterFramingPresets, displayPresetPlacement } from '../core/character-presets';
import { previewPortrait, useActorMotionCanvas } from './actor-motion-canvas';
import { useStoryCanvasDraft } from './useStoryCanvasDraft';
import { portraitGeometry } from '../core/portrait';
import { NumberInput } from './NumberInput';
import type { AssetUrl } from './StageEditor';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import './character-placement.css';

type SelectProps = { project: Project; characterId?: string; value?: string; label?: string; onChange: (value: string) => void; allowManual?: boolean };
export function CharacterPresetSelect({ project, characterId = '', value = '', onChange, label = '站位预设', allowManual = true }: SelectProps) {
  const items = characterDisplayPresets(project, characterId);
  return <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
    <option value="default">角色默认（{characterDisplayPreset(project, characterId)?.name ?? '默认站位'}）</option>
    {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    {allowManual && <option value="">手动变换</option>}{value && value !== 'default' && !items.some(item => item.id === value) && <option value={value}>自定义站位：{value}</option>}
  </select>;
}
export function CharacterFramingSelect({ project, characterId = '', value, onChange, label = '立绘构图' }: SelectProps) {
  const items = characterFramingPresets(project, characterId);
  return <select aria-label={label} value={value || 'default'} onChange={event => onChange(event.target.value)}>
    <option value="default">角色默认（{characterFramingPreset(project, characterId)?.name ?? '默认构图'}）</option>
    {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    {value && value !== 'default' && !items.some(item => item.id === value) && <option value={value}>自定义构图：{value}</option>}
  </select>;
}

type Preset = { id: string; name: string };

function PresetList({ title, items, selected, defaultId, ownDefaultId, onSelect, onDefault, onAdd, canAdd }: { title: string; items: Preset[]; selected: string; defaultId?: string; ownDefaultId?: string; onSelect: (id: string) => void; onDefault: (id: string) => void; onAdd: () => void; canAdd: boolean }) {
  const Icon = title === '角色站位' ? MapPin : Frame;
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = list.current, row = container?.querySelector('[data-selected="true"]');
    if (!container || !row) return;
    const visible = container.getBoundingClientRect(), target = row.getBoundingClientRect();
    if (target.top < visible.top) container.scrollTop += target.top - visible.top;
    if (target.bottom > visible.bottom) container.scrollTop += target.bottom - visible.bottom;
  }, [selected]);
  return <>
    <header className="portrait-preset-heading">
      <h3><Icon size={15} />{title}</h3>
      <button type="button" aria-label={'新增' + title} title={canAdd ? '以当前项为起点新增' : '已达 64 个自定义预设上限'} onClick={onAdd} disabled={!canAdd}><Plus size={14} />新增</button>
    </header>
    <div ref={list} className="portrait-preset-list" role="list" aria-label={`${title}列表`}>
      {items.map(item => <div className="portrait-preset-row" role="listitem" key={item.id} data-selected={selected === item.id}>
        <button type="button" className="portrait-preset-name" aria-pressed={selected === item.id} title={item.name} onClick={() => onSelect(item.id)}>{item.name}</button>
        <button type="button" className="portrait-preset-default" aria-label={`${item.name}设为默认${title}`} title={ownDefaultId === item.id ? '当前默认' : '设为当前角色的默认预设'} aria-pressed={defaultId === item.id} onClick={() => { if (ownDefaultId !== item.id) onDefault(item.id); }}>
          {defaultId === item.id ? <><Check size={13} />默认</> : <><Star size={13} />设为默认</>}
        </button>
      </div>)}
    </div>
  </>;
}

function PresetName({ label, item, inherited, disabled, onChange }: { label: string; item: Preset; inherited: boolean; disabled: boolean; onChange: (name: string) => void }) {
  const [draftName, setDraftName] = useState<string>();
  return <label className="portrait-name-field">
    <span>{label}{inherited && <small title="修改后仅覆盖当前角色">继承</small>}</span>
    <input aria-label={label} value={draftName ?? item.name} maxLength={80} disabled={disabled} onChange={event => setDraftName(event.target.value)} onBlur={() => {
      const name = draftName?.trim();
      setDraftName(undefined);
      if (name && name !== item.name) onChange(name);
    }} onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
      if (event.key === 'Escape' && draftName !== undefined) { event.preventDefault(); event.stopPropagation(); setDraftName(undefined); }
    }} />
  </label>;
}

function PresetNumber({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (value: number) => void }) {
  return <label className="portrait-value-field"><span className="field-label">{label}</span><span className="portrait-number">
    <NumberInput type="number" aria-label={label} step={1} value={+(value * 100).toPrecision(8)} disabled={disabled} onChange={event => {
      if (Number.isFinite(event.target.valueAsNumber)) onChange(event.target.valueAsNumber / 100);
    }} /><span aria-hidden="true">%</span>
  </span></label>;
}

function upsertPreset<Item extends Preset>(items: Item[] = [], next: Item) {
  return items.some(item => item.id === next.id) ? items.map(item => item.id === next.id ? next : item) : [...items, next];
}

type FramingEdge = 'top' | 'bottom';
type FramingDrag = TimelinePointerCapture & { edge: FramingEdge; startY: number; height: number; min: number; max: number; frame: CharacterFramingPreset };

export function CharacterPresets({ project, character, assetUrl, onChange }: { project: Project; character: Character; assetUrl: AssetUrl; onChange: (patch: Partial<Character>) => void }) {
  const effective = effectiveCharacter(project, character.id)!, positions = characterDisplayPresets(project, character.id), frames = characterFramingPresets(project, character.id);
  const defaultPosition = characterDisplayPreset(project, character.id), defaultFrame = characterFramingPreset(project, character.id);
  const base = character.baseCharacterId ? effectiveCharacter(project, character.baseCharacterId) : undefined;
  const [positionId, setPositionId] = useState(defaultPosition?.id ?? 'center');
  const [frameId, setFrameId] = useState(defaultFrame?.id ?? 'half'), [expressionId, setExpressionId] = useState('');
  const position = positions.find(item => item.id === positionId) ?? defaultPosition ?? positions[0];
  const frame = frames.find(item => item.id === frameId) ?? defaultFrame ?? frames[0];
  const expression = effective.expressions.find(item => item.id === expressionId) ?? effective.expressions.find(item => item.id === effective.defaultExpressionId) ?? effective.expressions[0];
  const image = portraitGeometry(project.assets.find(item => item.id === expression?.assetId), project.width, project.height);
  const imageSource = expression && assetUrl(expression.assetId);
  const canvasActions = useMemo(() => {
    if (!expression) return;
    const placement = displayPresetPlacement(project, character.id, expression.id, position.id, frame.id);
    return [previewPortrait(character.id, expression.id, placement)];
  }, [project, character.id, expression, position.id, frame.id]);
  const godot = useActorMotionCanvas(project, canvasActions, 0, false);
  const ownPosition = character.displayPresets?.some(item => item.id === position.id), ownFrame = character.framingPresets?.some(item => item.id === frame.id);
  const canAddPosition = (character.displayPresets?.length ?? 0) < 64, canAddFrame = (character.framingPresets?.length ?? 0) < 64;
  const canEditPosition = !!ownPosition || canAddPosition, canEditFrame = !!ownFrame || canAddFrame;
  const saveFrame = (next: CharacterFramingPreset) => onChange({ framingPresets: upsertPreset(character.framingPresets, next) });
  const savePosition = (next: typeof position) => onChange({ displayPresets: upsertPreset(character.displayPresets, next) });
  const offsetY = position.y - 1;
  const preview = useRef<HTMLDivElement>(null);
  const drag = useRef<FramingDrag | undefined>(undefined);
  const [draft, setDraft] = useState<CharacterFramingPreset>();
  const clearDrag = () => {
    const current = drag.current;
    drag.current = undefined;
    releaseTimelinePointer(current);
    setDraft(undefined);
  };
  useTimelineGestureCancellation(clearDrag, () => [drag.current], [project, position.id, frame.id, expression?.id]);
  const viewMin = drag.current?.min ?? Math.min(-.08, frame.top + offsetY - .12);
  const viewMax = drag.current?.max ?? Math.max(1.08, frame.bottom + offsetY + .12), span = viewMax - viewMin;
  const local = draft ?? frame, zoom = project.height * (local.bottom - local.top) / image.bounds.height;
  const previewX = position.x + (image.width / 2 - image.bounds.x - image.bounds.width / 2) * zoom / project.width;
  const previewY = local.top + offsetY + (image.height - image.bounds.y) * zoom / project.height;
  useStoryCanvasDraft(draft && { kind: 'actor', id: character.id, x: previewX, y: previewY, scale: zoom }, godot.preview);
  const nextFrame = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (event.clientY === current.startY) return current.frame;
    const value = current.frame[current.edge] + (event.clientY - current.startY) / current.height;
    return { ...current.frame, [current.edge]: current.edge === 'top' ? Math.min(current.frame.bottom - .001, value) : Math.max(current.frame.top + .001, value) };
  };
  const beginDrag = (edge: FramingEdge, event: PointerEvent<HTMLButtonElement>) => {
    const height = preview.current?.getBoundingClientRect().height;
    if (event.button !== 0 || drag.current || !height) return;
    const element = event.currentTarget;
    event.preventDefault();
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    drag.current = { element, pointerId: event.pointerId, edge, startY: event.clientY, height: height / span, min: viewMin, max: viewMax, frame };
    setDraft(frame);
  };
  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const next = nextFrame(event);
    if (!next) return;
    clearDrag();
    if (next.top !== frame.top || next.bottom !== frame.bottom) saveFrame(next);
  };
  return <section className="portrait-composer" aria-label="构图与站位">
    <div className="portrait-workbench">
      <section className="portrait-preview-pane" aria-label="预览">
        <header className="portrait-preview-toolbar">
          <h3>组合预览</h3>{godot.retry}
          <label>预览表情<select aria-label="预览表情" value={expression?.id ?? ''} disabled={!expression} onChange={event => setExpressionId(event.target.value)}>
            {!expression && <option value="">无表情</option>}
            {effective.expressions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        </header>
        <div ref={preview} className="portrait-preview" role="group" aria-label="站位与构图组合预览" data-position={position.id} data-framing={frame.id} style={{ aspectRatio: `${project.width}/${project.height}`, width: `min(100%, ${project.width / project.height * 49}vh, ${project.width / project.height * 410}px)` }}>
          <div className="portrait-preview-screen" style={{ width: `${100 / span}%`, height: `${100 / span}%`, top: `${-viewMin / span * 100}%` }}>
            <span className="portrait-screen-caption">画面范围</span>
            {imageSource ? <img alt={effective.name} src={imageSource} draggable={false} style={{ width: `${image.width * zoom / project.width * 100}%`, height: `${image.height * zoom / project.height * 100}%`, left: `${previewX * 100}%`, top: `${previewY * 100}%` }} /> : <span className="portrait-preview-empty"><ImageOff size={18} />无立绘</span>}
            {/* 屏幕之外继续显示立绘的完整边界，帮助作者调整构图。 */}
            {godot.surface}
          </div>
          {(['top', 'bottom'] as const).map(edge => <div key={edge} className="portrait-guide" data-edge={edge} data-dragging={!!draft && drag.current?.edge === edge} style={{ top: `${(local[edge] + offsetY - viewMin) / span * 100}%` }}>
            <button type="button" aria-label={edge === 'top' ? '拖动立绘顶部' : '拖动立绘底部'} title={edge === 'top' ? '上下拖动调整立绘顶部' : '上下拖动调整立绘底部'} disabled={!canEditFrame} onPointerDown={event => beginDrag(edge, event)} onPointerMove={event => {
              const next = nextFrame(event);
              if (next) setDraft(next);
            }} onPointerUp={finishDrag} onBlur={() => { if (drag.current?.edge === edge) clearDrag(); }}><span>{edge === 'top' ? '顶部' : '底部'}</span></button>
          </div>)}
        </div>
      </section>
      <div className="portrait-preset-panels">
        <section className="portrait-preset-panel" aria-label="角色站位">
          <PresetList title="角色站位" items={positions} selected={position.id} defaultId={defaultPosition?.id} ownDefaultId={character.defaultDisplayPresetId} onSelect={setPositionId} onDefault={defaultDisplayPresetId => onChange({ defaultDisplayPresetId })} canAdd={canAddPosition} onAdd={() => {
            const next = { ...position, id: makeId('pose'), name: `自定义站位 ${positions.length - 2}`, scale: 1, useDefaultFraming: true };
            savePosition(next); setPositionId(next.id);
          }} />
          <section className="portrait-preset-fields">
            <PresetName key={position.id} label="站位名称" item={position} inherited={!ownPosition && !!base?.displayPresets?.some(item => item.id === position.id)} disabled={!canEditPosition} onChange={name => savePosition({ ...position, name })} />
            <div className="portrait-position-fields">
              <PresetNumber label="横向位置" value={position.x} disabled={!canEditPosition} onChange={x => { if (x !== position.x) savePosition({ ...position, x }); }} />
              <PresetNumber label="纵向偏移" value={offsetY} disabled={!canEditPosition} onChange={offset => { if (1 + offset !== position.y) savePosition({ ...position, y: 1 + offset }); }} />
            </div>
          </section>
        </section>
        <section className="portrait-preset-panel" aria-label="立绘构图">
          <PresetList title="立绘构图" items={frames} selected={frame.id} defaultId={defaultFrame?.id} ownDefaultId={character.defaultFramingId} onSelect={setFrameId} onDefault={defaultFramingId => onChange({ defaultFramingId })} canAdd={canAddFrame} onAdd={() => {
            const next = { ...frame, id: makeId('framing'), name: `自定义构图 ${frames.length - 1}` };
            saveFrame(next); setFrameId(next.id);
          }} />
          <section className="portrait-preset-fields">
            <PresetName key={frame.id} label="构图名称" item={frame} inherited={!ownFrame && !!base?.framingPresets?.some(item => item.id === frame.id)} disabled={!canEditFrame} onChange={name => saveFrame({ ...frame, name })} />
            <div className="portrait-position-fields">
              <PresetNumber label="立绘顶部" value={local.top} disabled={!canEditFrame} onChange={top => { if (top < frame.bottom && top !== frame.top) saveFrame({ ...frame, top }); }} />
              <PresetNumber label="立绘底部" value={local.bottom} disabled={!canEditFrame} onChange={bottom => { if (bottom > frame.top && bottom !== frame.bottom) saveFrame({ ...frame, bottom }); }} />
            </div>
          </section>
        </section>
      </div>
    </div>
  </section>;
}

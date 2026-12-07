import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Clapperboard, Copy, FilePlus2, GitBranch, Link2, Pencil, Plus } from 'lucide-react';
import type { Project, UiAnimationClip } from '../core/model';
import { builtinUiAnimationPresets, findUiAnimationPreset, isBuiltinUiAnimationPresetId } from '../core/ui-animation-presets';
import { newUiAnimationPresetDraft, saveUiAnimationPresetDraft } from '../core/ui-animation-preset-authoring';
import { createPageClipFromPreset } from '../core/ui-animation-preset-to-clip';
import { applyDesignerPresetUsage, designerPresetClickAvailable, designerPresetUsage, detachDesignerPresetUsage } from '../core/ui-designer-preset-usage';
import { usePanelSplit } from './usePanelSplit';
import type { Commit } from './editor';
import './ui-designer-animation.css';

export type DesignerAnimationTarget = { kind: 'clip'; id: string } | { kind: 'preset'; id: string; editable: boolean };
const defaultHeight = 66;
const heightKey = 'vns-ui-designer-animation-top';
function readHeight() {
  try { const value = Number(localStorage.getItem(heightKey)); if (value >= 35 && value <= 82) return value; } catch { /* Storage is optional. */ }
  return defaultHeight;
}

export function UiDesignerAnimationShelf({ children, editor, timelineRef, project, pageId, componentId, clips, target, select, open, toggle, createClip, disabled, commit, openGraph }: {
  children: ReactNode; editor: ReactNode; timelineRef(element: HTMLDivElement | null): void; project: Project; pageId?: string; componentId?: string; clips: UiAnimationClip[]; target?: DesignerAnimationTarget;
  select(target?: DesignerAnimationTarget): void; open: boolean; toggle(): void; createClip(): void; disabled: boolean; commit: Commit; openGraph(graph: string, node: string): void;
}) {
  const [height, setHeight] = useState(readHeight), split = usePanelSplit(open);
  const [trigger, setTrigger] = useState<'show' | 'click'>('show'), [notice, setNotice] = useState('');
  const preset = open && target?.kind === 'preset' ? findUiAnimationPreset(project.ui, target.id) : undefined;
  const editable = target?.kind === 'preset' && target.editable && !!preset && !isBuiltinUiAnimationPresetId(preset.id);
  const clickAvailable = useMemo(() => !!preset && !!pageId && !!componentId && designerPresetClickAvailable(project, pageId, componentId), [preset, project, pageId, componentId]);
  const effectiveTrigger = clickAvailable ? trigger : 'show';
  const usage = useMemo(() => preset && pageId && componentId ? designerPresetUsage(project, pageId, componentId, preset.id, effectiveTrigger) : undefined, [preset, project, pageId, componentId, effectiveTrigger]);
  const canWrite = !disabled && !!pageId;
  useEffect(() => { setNotice(''); }, [target?.kind, target?.id, componentId, pageId, open, editable, effectiveTrigger]);
  const change = (work: () => void) => { try { setNotice(''); work(); } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); } };
  const choosePreset = (id: string) => select({ kind: 'preset', id, editable: false });
  const createPreset = (copy: boolean) => change(() => {
    if (!canWrite) return;
    let id = '';
    const result = commit(copy ? '复制共享动画预设' : '新建共享动画预设', draft => {
      const original = copy && preset ? findUiAnimationPreset(draft.ui, preset.id) : undefined;
      if (copy && !original) throw new Error('预设已不存在。');
      id = saveUiAnimationPresetDraft(draft, newUiAnimationPresetDraft(draft, original)).id;
    }, { separate: true });
    if (result !== false && id) select({ kind: 'preset', id, editable: true });
  });
  const apply = () => change(() => {
    if (!canWrite || !pageId || !componentId || !preset) return;
    const result = commit('应用共享动画预设', draft => { applyDesignerPresetUsage(draft, pageId, componentId, preset.id, effectiveTrigger); }, { separate: true });
    if (result !== false) setNotice('已关联到事件图。');
  });
  const localize = () => change(() => {
    if (!canWrite || !pageId || !componentId || !preset) return;
    let id = '';
    const result = commit('复制动画预设到本页', draft => {
      const clip = createPageClipFromPreset(draft, pageId, componentId, preset.id);
      if (usage) detachDesignerPresetUsage(draft, usage, clip);
      id = clip.id;
    }, { separate: true });
    if (result !== false && id) select({ kind: 'clip', id });
  });
  const top = split.preview?.value ?? height;
  const setSplit = (value: number) => { setHeight(value); try { localStorage.setItem(heightKey, String(value)); } catch { /* The current session still resizes. */ } };
  return <div className="ui-designer-body" ref={split.root} style={{ gridTemplateRows: open ? `minmax(120px,${top}fr) 6px minmax(110px,${100 - top}fr)` : 'minmax(0,1fr) auto' }}>
    {children}
    {open && split.divider({ axis: 'top', label: '调整动画时间轴高度', className: 'ui-designer-motion-divider', value: height, initial: defaultHeight, limits: [35,82], onCommit: setSplit })}
    <section className="ui-designer-animation-shelf" aria-label="动画时间轴" data-expanded={open} data-motion-workspace={open ? preset ? 'preset' : 'page' : undefined}>
      <header className="ui-designer-animation-bar">
        <button type="button" className="ui-designer-motion-toggle" aria-label="动画" aria-expanded={open} aria-controls="ui-designer-animation-body" disabled={!pageId} onClick={toggle}>{open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}<Clapperboard size={15}/>动画</button>
        {open && <><select aria-label="当前页面动画" value={target?.kind === 'clip' ? target.id : ''} onChange={event => { if (event.target.value) select({ kind: 'clip', id: event.target.value }); }}><option value="" disabled>{clips.length ? '本页动画' : '暂无本页动画'}</option>{clips.map(clip => <option key={clip.id} value={clip.id}>{clip.name}</option>)}</select>
        <button type="button" className="icon-button" aria-label="新建页面动画" title="新建页面动画" disabled={!canWrite || (project.ui.animations?.length ?? 0) >= 256} onClick={() => change(createClip)}><Plus size={15}/></button>
        <button type="button" className="small-button" aria-pressed={!!preset} disabled={!pageId} onClick={() => preset ? select(clips[0] ? { kind: 'clip', id: clips[0].id } : undefined) : choosePreset(builtinUiAnimationPresets[0].id)}><Clapperboard size={14}/>应用预设</button>
        {preset && <span className="ui-designer-scope" data-editing-shared={editable}>{editable ? '编辑共享预设 · 所有引用生效' : '共享预设 · 只读预览'}</span>}</>}
      </header>
      {open && <div className="ui-designer-animation-body" id="ui-designer-animation-body">
        {preset && <div className="ui-designer-preset-bar" role="group" aria-label="预设操作">
          <select aria-label="选择动画预设" value={preset.id} onChange={event => choosePreset(event.target.value)}><optgroup label="官方预设">{builtinUiAnimationPresets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup><optgroup label="我的预设">{project.ui.animationPresets?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup></select>
          <select aria-label="触发时机" value={effectiveTrigger} onChange={event => setTrigger(event.target.value as 'show' | 'click')}><option value="show">显示页面时</option><option value="click" disabled={!clickAvailable}>点击对象时</option></select>
          {usage ? <button type="button" className="small-button" onClick={() => openGraph(usage.graphId, usage.nodeId)}><GitBranch size={14}/>查看事件图</button> : <button type="button" className="small-button" disabled={!canWrite || !componentId} title={componentId ? '让此对象在选定事件播放该共享预设' : '请先选择对象'} onClick={apply}><Link2 size={14}/>在事件图使用</button>}
          <button type="button" className="small-button" disabled={!canWrite || !componentId || !!usage?.detachProblem || (project.ui.animations?.length ?? 0) >= 256} onClick={localize} title={usage?.detachProblem ?? (usage ? '仅替换此事件的引用，其他使用处不变' : '为选中对象建立独立页面动画，不改共享预设')}><Copy size={14}/>复制到本页编辑</button>
          {!isBuiltinUiAnimationPresetId(preset.id) && <button type="button" className="small-button" disabled={!canWrite} aria-pressed={editable} onClick={() => select({ kind: 'preset', id: preset.id, editable: !editable })}><Pencil size={14}/>{editable ? '结束共享编辑' : '编辑共享预设'}</button>}
          <button type="button" className="small-button" disabled={!canWrite || (project.ui.animationPresets?.length ?? 0) >= 256} onClick={() => createPreset(true)}><Copy size={14}/>{isBuiltinUiAnimationPresetId(preset.id) ? '另存为我的预设' : '复制共享预设'}</button>
          <button type="button" className="icon-button" aria-label="新建共享预设" title="新建共享预设" disabled={!canWrite || (project.ui.animationPresets?.length ?? 0) >= 256} onClick={() => createPreset(false)}><FilePlus2 size={15}/></button>
        </div>}
        {notice && <div className="ui-event-notice" role="status">{notice}</div>}
        <div className="ui-designer-motion-tracks" ref={timelineRef}>{!target && <span className="ui-designer-motion-empty">此页还没有动画。</span>}</div>{editor}
      </div>}
    </section>
  </div>;
}

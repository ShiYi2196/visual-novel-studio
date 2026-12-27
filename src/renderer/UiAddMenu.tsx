import { useId, useMemo, useRef, useState } from 'react';
import { Boxes, Library, Plus, SquareDashed } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { preferenceInfo, sliderPreferences } from '../core/preferences';
import { uiComponentCatalog, uiPaletteKinds } from '../core/ui-component-catalog';
import { uiPlaybackComponent, uiPlaybackGuidance, uiPlaybackPlacementHint } from '../core/ui-player-capabilities';
import { uiParameterCandidates } from '../core/ui-parameter-object-authoring';
import { uiObjectRecipeKinds, uiObjectRecipeProblem, uiObjectRecipes, type UiObjectRecipeKind } from '../core/ui-object-recipes';

interface Props {
  project: Project; page: UiComponent['page']; pageId?: string; canAdd: boolean;
  add: (kind?: UiComponent['kind'], patch?: Partial<UiComponent>) => void;
  addPreset: (kind: UiObjectRecipeKind) => void;
  openPrefabLibrary?: () => void;
  confirmation?: () => void;
}

export function UiAddMenu({ project, page, pageId, canAdd, add, addPreset, openPrefabLibrary, confirmation }: Props) {
  const id = useId(), menu = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(''), [parameterId, setParameterId] = useState(''), [open, setOpen] = useState(false);
  const presets = useMemo(() => open && pageId ? uiObjectRecipeKinds.map(key => ({ key, ...uiObjectRecipes[key], problem: uiObjectRecipeProblem(project, pageId, key) })) : [], [open, project, pageId]);
  const parameters = useMemo(() => open ? uiParameterCandidates(project) : [], [open, project]);
  const search = query.trim().normalize('NFKC').toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = (...labels: string[]) => search.every(term => labels.join(' ').normalize('NFKC').toLocaleLowerCase().includes(term));
  const create = (run: () => void) => { menu.current?.hidePopover(); run(); };
  const showEmpty = matches('空对象', '布局区域 容器 自定义');
  const showLibrary = openPrefabLibrary && matches('预制体库', '预制件 复用 官方基础界面');
  const visiblePresets = presets.filter(preset => matches(preset.name, preset.summary, '对象预设'));
  const playbackHint = open ? uiPlaybackPlacementHint(project, page, pageId) : undefined;
  const items: { kind: UiComponent['kind']; name: string; problem?: string; hint?: string; patch?: Partial<UiComponent> }[] = [];
  const item = (kind: UiComponent['kind'], name = uiComponentCatalog[kind].name, patch?: Partial<UiComponent>) => {
    const definition = uiComponentCatalog[kind];
    if (!matches(name, definition.name, definition.description, '单组件对象', kind === 'image' ? '图片 底图 底板 地板 色块 背景 边框 圆角' : '')) return;
    const hint = uiPlaybackComponent(kind) ? playbackHint : undefined;
    const missing = definition.asset && definition.asset !== 'image' && !project.assets.some(asset => asset.kind === definition.asset);
    items.push({ kind, name, patch, hint, problem: missing ? '请先导入' + definition.name + '素材' : undefined });
  };
  for (const kind of uiPaletteKinds(page)) if (!Object.hasOwn(uiObjectRecipes, kind)) item(kind);
  for (const preference of sliderPreferences) item('preference', preferenceInfo(project, preference).name, { preference, text: '' });
  item('preferenceChoice');
  const showConfirmation = !!confirmation && matches('创建确认框布局', '页面布局预设 面板 文字 确定 取消 点击交互');
  const showParameter = matches('变量输入 参数 开关 滑条 文字输入 选项组', ...parameters.map(parameter => parameter.name));
  return <>
    <button type="button" className="icon-button ui-add-component" aria-label="创建对象" title="创建对象或从预制体库添加" disabled={!canAdd && !openPrefabLibrary} popoverTarget={id} onClick={event => {
      const bounds = event.currentTarget.getBoundingClientRect();
      setQuery('');
      if (menu.current) {
        const width = Math.min(310, window.innerWidth - 16), height = Math.min(440, window.innerHeight - 16);
        Object.assign(menu.current.style, { width: `${width}px`, maxHeight: `${height}px`, left: `${Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(bounds.bottom + 4, window.innerHeight - height - 8))}px` });
      }
    }}><Plus size={16} /></button>
    <div id={id} ref={menu} popover="auto" className="ui-add-menu" aria-label="创建对象菜单" onDragStart={event => event.stopPropagation()} onToggle={event => { setOpen(event.currentTarget.matches(':popover-open')); setParameterId(''); }}>
      <input autoFocus aria-label="搜索可创建的对象" placeholder="搜索对象、组件或预制体…" value={query} onChange={event => setQuery(event.target.value)} />
      {showLibrary && <button type="button" className="ui-add-template" onClick={() => create(openPrefabLibrary)}><Library size={16} aria-hidden="true"/><span>预制体库…</span></button>}
      {showEmpty && <button type="button" disabled={!canAdd} className="ui-add-template" data-ui-create-empty="true" aria-label="空对象" onClick={() => create(() => add(undefined, { name: '空对象', x: .32, y: .42, width: .36, height: .12 }))}>
        <SquareDashed size={16} /><span>空对象<small>只创建布局区域，之后按需添加组件</small></span>
      </button>}
      {!!visiblePresets.length && <div role="group" aria-label="对象预设"><strong className="ui-add-group-title">对象预设 · 组件可分别装卸</strong>
        {visiblePresets.map(preset => <button key={preset.key} type="button" className="ui-add-template" data-ui-create-preset={preset.key} data-ui-create-kind={preset.key === 'button' ? 'button' : undefined} aria-label={preset.name} title={preset.problem ?? preset.summary} disabled={!canAdd || !!preset.problem} onClick={() => create(() => addPreset(preset.key))}>
          <Boxes size={16} /><span>{preset.name}<small>{preset.problem ?? preset.summary}</small></span>
        </button>)}
      </div>}
      {!!items.length && <div role="group" aria-label="带单个组件的对象"><strong className="ui-add-group-title">创建对象并装上一个组件</strong>
        {items.map(({ kind, name, patch, problem, hint }) => <button key={kind + '/' + name} type="button" className="ui-add-template" data-ui-create-kind={kind}
          disabled={!canAdd || !!problem} aria-label={name} aria-description={hint}
          title={[problem, hint ? uiPlaybackGuidance : uiComponentCatalog[kind].description].filter(Boolean).join('。')}
          onClick={() => create(() => add(kind, patch))}><span>{name}{hint && <small>{hint}</small>}</span></button>)}
      </div>}
      {showParameter && <div role="group" aria-label="变量输入控件"><strong className="ui-add-group-title">带变量输入组件的对象</strong>
        <select aria-label="新控件关联变量" value={parameterId} onChange={event => setParameterId(event.target.value)}><option value="">请选择要控制的变量…</option>{parameters.map(parameter => <option key={parameter.id} value={parameter.id}>{parameter.name} · {parameter.type === 'number' ? '数值' : parameter.type === 'boolean' ? '开关' : '文字'}</option>)}</select>
        <button type="button" disabled={!canAdd || !parameterId} onClick={() => { const parameter = parameters.find(option => option.id === parameterId); if (parameter) create(() => add('preference', { name: parameter.name, text: '', preference: undefined, parameterId: parameter.id })); }}>创建变量输入对象</button>
        {!parameters.length && <small>先在变量栏创建数值、开关或文字变量。</small>}
      </div>}
      {showConfirmation && confirmation && <div role="group" aria-label="页面布局预设"><strong className="ui-add-group-title">页面布局预设</strong><button type="button" disabled={!canAdd} onClick={() => create(confirmation)}>创建确认框布局</button></div>}
      {!showLibrary && !showEmpty && !visiblePresets.length && !items.length && !showParameter && !showConfirmation && <p>没有匹配的对象预设或组件。</p>}
    </div>
  </>;
}

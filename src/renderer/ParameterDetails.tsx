import { useContext, useId, useMemo, useState } from 'react';
import { Gauge, LocateFixed, Monitor, Trash2 } from 'lucide-react';
import { variableAssetKind, type Project, type Variable } from '../core/model';
import { createParameterHud, createParameterProgress, parameterHudPlacement, parameterProgressProblem, parameterProgressRange, parameterProgressSettings, parameterProgressSource, updateParameterProgress, type ProgressRange } from '../core/parameter-hud';
import { parameterKindNames, parameterNameProblem, parameterRange, parameterResetsWithSettings, parameterSets, parameterSetFor, type ParameterKind } from '../core/parameter-sets';
import { createParameterControl, parameterControlPageProblem, parameterControlPlacement } from '../core/ui-parameter-object-authoring';
import { changeParameterStorage, parameterExtensionProtection, parameterUsages, type ParameterUsageEntry } from '../core/parameter-usages';
import { gameDataEntry, gameListEntry } from '../core/game-data';
import { displayScale } from '../core/preferences';
import { uiAuthoringPages as uiPages } from '../core/ui-page-authoring-visibility';
import { formatUiText } from '../core/ui-text-format';
import type { Commit } from './editor';
import { Field, ParameterKindSelect, ValueInput } from './components';
import { GameRuntimeNavigation } from './game-runtime-navigation';
import { NumberInput } from './NumberInput';
import { ParameterNameInput } from './ParameterNameInput';
import { ParameterUsageList } from './ParameterUsageList';
import { ParameterBehaviorFields } from './ParameterBehaviorFields';
import { ParameterHudVisibility } from './ParameterHudVisibility';
import { RuntimeParameterObservation } from './ParameterNavigation';

type EditParameter = (change: (variable: Variable) => void) => void;

/** Numeric presentation belongs to an explicitly placed control, independently of storage. */
function ParameterNumberControlFields({ variable, edit }: { variable: Variable; edit: EditParameter }) {
  const scale = displayScale(variable.setting ?? {});
  return <>
    <h4>滑条范围</h4>
    <p className="parameter-help">限制玩家操作控件时的范围，剧情与蓝图仍可写入其他数值。步长是每次调整的间隔。</p>
    <div className="field-row parameter-range-fields">{(['min', 'max', 'step'] as const).map(key => <Field key={key} label={{ min: '最小值', max: '最大值', step: '步长' }[key]}>
      <NumberInput type="number" step="any" aria-label={{ min: '滑条最小值', max: '滑条最大值', step: '滑条步长' }[key]} value={+(parameterRange(variable)[key] * scale).toFixed(6)} onChange={event => {
        const next = event.target.valueAsNumber / scale;
        if (!Number.isFinite(next)) return;
        edit(v => {
          const range = parameterRange(v);
          range[key] = key === 'step' ? Math.max(.0001, next) : next;
          if (range.min >= range.max) { if (key === 'min') range.max = range.min + range.step; else range.min = range.max - range.step; }
          v.setting = { ...v.setting, ...range };
        });
      }} />
    </Field>)}</div>
    <div className="parameter-inline-fields parameter-display-fields">
      <Field label="显示方式" hint="百分比按 0～1 保存，在这里按 0～100% 显示和输入。"><select aria-label="数值显示方式" value={variable.setting?.display ?? 'number'} onChange={event => {
        const display = event.target.value as 'number' | 'percent';
        edit(v => {
          const moved = display === 'percent' && !v.setting?.display && parameterRange(v).max > 1 && v.setting?.max === undefined;
          v.setting = { ...v.setting, display: display === 'percent' ? display : undefined, ...(display === 'percent' ? { unit: undefined } : {}), ...(moved ? { min: 0, max: 1, step: .01 } : {}) };
        });
      }}><option value="number">数值</option><option value="percent">百分比</option></select></Field>
      {variable.setting?.display !== 'percent' && <Field label="单位" hint="显示在数值后面，例如秒、点、字/秒。"><input aria-label="数值单位" maxLength={12} value={variable.setting?.unit ?? ''} onChange={event => {
        const unit = event.target.value;
        edit(v => { v.setting = { ...v.setting, unit: unit || undefined }; });
      }} /></Field>}
    </div>
  </>;
}

type PlaceHud = (label: string, memberId: string | undefined, create: (draft: Project) => { memberId: string }) => void;

type ProgressPlacementProps = { project: Project; variable: Variable; place: PlaceHud; commit: Commit };

function ParameterProgressPlacement(props: ProgressPlacementProps) {
  const { project, variable } = props;
  const { pageId, memberId, saved, locked, problem } = useMemo(() => parameterProgressSettings(project, variable.id), [project, variable.id]);
  const identity = [project.id, pageId, memberId, saved?.min, saved?.max, locked].join(':');
  return <ParameterProgressForm key={identity} {...props} memberId={memberId} saved={saved} locked={locked} problem={problem} />;
}

function ParameterProgressForm({ project, variable, place, commit, memberId, saved, locked, problem }: ProgressPlacementProps & {
  memberId?: string; saved?: ProgressRange; locked: boolean; problem?: string;
}) {
  const [draft, setDraft] = useState<{ min?: string; max?: string }>({});
  const [error, setError] = useState('');
  const hintId = useId(), errorId = useId();
  const percent = variable.setting?.display === 'percent';
  const unit = percent ? '' : variable.setting?.unit ?? '';
  const defaults = saved ?? parameterProgressRange(variable);
  const min = draft.min ?? String(defaults.min), max = draft.max ?? String(defaults.max);
  const range = { min: min === '' ? NaN : Number(min), max: max === '' ? NaN : Number(max) };
  const rangeProblem = parameterProgressProblem(range);
  const initial = rangeProblem ? 0 : parameterProgressSource(variable, range).initial;
  const issue = problem || error || ((!memberId || saved) ? rangeProblem : undefined);
  const changed = !!saved && (saved.min !== range.min || saved.max !== range.max);
  const reset = () => { setDraft({}); setError(''); };
  const apply = () => {
    if (!saved || !memberId || !changed || rangeProblem) return;
    try {
      const result = commit('修改进度条范围', current => {
        if (current.id !== project.id) throw new Error('当前作品已变化，请重新选择参数。');
        updateParameterProgress(current, variable.id, memberId, saved, range);
      }, { separate: true });
      if (result !== false) reset();
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <div className="parameter-hud-row">
    <button type="button" className="small-button" data-parameter-progress-action={memberId ? 'locate' : 'create'} disabled={!memberId && !!issue}
      aria-describedby={issue ? errorId : hintId} onClick={() => place('添加进度条', memberId, current => createParameterProgress(current, variable.id, range))}>
      {memberId ? <><LocateFixed size={14} aria-hidden="true" />定位到进度条</> : <><Gauge size={14} aria-hidden="true" />添加进度条</>}
    </button>
    {memberId && (locked || !saved) ? <p id={hintId} className="parameter-help">
      {locked ? '进度条或所属对象已锁定。' : '进度条使用常驻画布中的自定义公式。'}
    </p> : <details className="parameter-progress-range">
      <summary id={hintId}>{rangeProblem ? '修改进度条范围' : `范围 ${range.min}～${range.max}${unit} · 初始进度 ${formatUiText(initial, { version: 1, number: 'percent' })}`}{changed && ' · 未应用'}</summary>
      <div className="parameter-progress-fields">
        {(['min', 'max'] as const).map(key => {
          const label = key === 'min' ? '最小值' : '最大值';
          return <Field key={key} layout="stacked" label={unit ? `${label}（${unit}）` : label}>
            <input type="number" step="any" aria-label={`进度条${label}`} aria-invalid={!!rangeProblem} aria-describedby={issue ? errorId : undefined}
              value={key === 'min' ? min : max} onChange={event => { setError(''); setDraft({ ...draft, [key]: event.currentTarget.value }); }} />
          </Field>;
        })}
      </div>
      <p className="parameter-help">{percent && '百分比按 0～1 填写，0.5 表示 50%。'}最小值对应 0%，最大值对应 100%。范围只影响显示。</p>
      {saved && <div className="parameter-progress-actions">
        <button type="button" className="small-button" disabled={!changed || !!issue} onClick={apply}>应用范围</button>
        <button type="button" className="small-button" disabled={!changed && !error} onClick={reset}>取消修改</button>
      </div>}
    </details>}
    {memberId && !locked && <ParameterHudVisibility project={project} variableId={variable.id} kind="progress" commit={commit} />}
    {issue && <p id={errorId} className="parameter-form-error" role="alert">{issue}</p>}
  </div>;
}

function ParameterHudPlacement({ project, variable, commit }: { project: Project; variable: Variable; commit: Commit }) {
  const openGameRuntime = useContext(GameRuntimeNavigation);
  const { memberId, problem } = useMemo(() => parameterHudPlacement(project, variable.id), [project, variable.id]);
  const [error, setError] = useState('');
  const hintId = useId();
  if (!openGameRuntime) return null;
  const place: PlaceHud = (label, existing, create) => {
    setError('');
    try {
      let target = existing;
      if (!target) {
        const result = commit(label, draft => {
          if (draft.id !== project.id) throw new Error('当前作品已变化，请重新选择参数。');
          target = create(draft).memberId;
        }, { separate: true });
        if (result === false) return;
      }
      if (target) openGameRuntime({ uiComponentId: target, pageView: 'design' });
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <section className="parameter-detail-section parameter-hud-placement" aria-label="游戏画面">
    <div className="parameter-hud-row">
      <button type="button" className="small-button" data-parameter-hud-action={memberId ? 'locate' : 'create'} aria-describedby={hintId} disabled={!memberId && !!problem}
        onClick={() => place('显示在游戏画面', memberId, draft => createParameterHud(draft, variable.id))}>
        {memberId ? <><LocateFixed size={14} aria-hidden="true" />定位到常驻画布</> : <><Monitor size={14} aria-hidden="true" />显示在游戏画面</>}
      </button>
      <p id={hintId} className="parameter-help">{problem || (memberId ? '文字已关联这个参数。' : '在常驻画布添加文字，游戏中随参数值自动更新。')}</p>
      {memberId && <ParameterHudVisibility project={project} variableId={variable.id} kind="text" commit={commit} />}
    </div>
    {variable.type === 'number' && <ParameterProgressPlacement key={variable.setting?.display} project={project} variable={variable} place={place} commit={commit} />}
    {error && <p className="parameter-form-error" role="alert">{error}</p>}
  </section>;
}

function ParameterControlPlacement({ project, variable, commit, openUi }: {
  project: Project; variable: Variable; commit: Commit; openUi: (id: string, pageId?: string) => void;
}) {
  const pages = useMemo(() => uiPages(project).filter(page => !parameterControlPageProblem(project, page.id)), [project]);
  const [requestedPageId, setRequestedPageId] = useState('ui:preferences');
  const [error, setError] = useState('');
  const target = pages.find(page => page.id === requestedPageId) ?? pages[0];
  const { control, full } = target ? parameterControlPlacement(project, target.id, variable.id) : { control: undefined, full: false };
  const place = () => {
    if (!target) return;
    setError('');
    try {
      if (control) { openUi(control.id, target.id); return; }
      let id = '';
      if (commit('添加参数控件', draft => { id = createParameterControl(draft, variable.id, target.id); }, { separate: true }) === false) return;
      openUi(id, target.id);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <div className="parameter-control-placement">
    <Field label="目标界面"><select aria-label="目标界面" value={target?.id ?? ''} disabled={!pages.length} onChange={event => { setRequestedPageId(event.target.value); setError(''); }}>
      {!pages.length && <option value="">暂无可用界面</option>}
      {pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
    </select></Field>
    <button type="button" className="small-button" data-parameter-control-action={control ? 'locate' : 'create'} disabled={!target || full} onClick={place}>
      {control ? `定位“${target!.name}”中的输入组件` : `在“${target?.name ?? '界面'}”中创建输入对象`}
    </button>
    {full && <p className="parameter-help">创建对象和输入组件需要两个空位，当前页面或方案的剩余位置不足。</p>}
    {!pages.length && <p className="parameter-help">先在界面库中添加或启用一个界面。</p>}
    {error && <p className="parameter-form-error" role="alert">{error}</p>}
  </div>;
}

export function ParameterDetails({ project, variable, edit, commit, onRename, move, remove, changeKind, openUi, locate, copyReference }: {
  project: Project; variable: Variable; edit: EditParameter; commit: Commit;
  onRename: (name: string) => void;
  move: (setId: string) => void; remove: () => void; changeKind: (kind: ParameterKind) => void;
  openUi?: (id: string, pageId?: string) => void; locate?: (usage: ParameterUsageEntry) => void; copyReference: () => void;
}) {
  const usages = useMemo(() => parameterUsages(project, variable.id), [project, variable.id]);
  const boundToTrigger = usages.some(({ location }) => location.kind === 'sceneObject' || location.kind === 'scenePrefab');
  const observed = useContext(RuntimeParameterObservation);
  const observation = observed?.projectId === project.id ? observed : undefined;
  const runtimeValue = observation?.values && Object.hasOwn(observation.values, variable.id) ? observation.values[variable.id] : undefined;
  const valueText = (value: typeof variable.initial | undefined) => value === undefined ? '尚无采样' : variable.type === 'asset' ? project.assets.find(asset => asset.id === value)?.name ?? (value || '无') : value === true ? '开启' : value === false ? '关闭' : value === '' ? '空文字' : String(value);
  const sets = parameterSets(project), set = parameterSetFor(project, variable);
  const asset = variableAssetKind(variable);
  // The game supplies this value: only its name, group and design-time sample are the author's.
  const game = variable.source ? gameDataEntry(variable.source) : undefined;
  const storageProtection = parameterExtensionProtection(project, variable.id, '更改保存方式');
  const resetWithSettings = parameterResetsWithSettings(project, variable);
  const scale = displayScale(variable.setting ?? {}), unit = variable.setting?.display === 'percent' ? '%' : variable.setting?.unit;
  return <aside className="parameter-detail parameter-variable-detail" aria-label="参数设置" data-game-data={game?.key}>
    <header><div><small>{game ? '游戏数据' : '参数'}</small><h2>{variable.name || '未命名参数'}</h2></div></header>
    <details className="ui-property-group parameter-advanced"><summary>使用位置 · {usages.length} 处</summary><ParameterUsageList usages={usages} locate={locate} /></details>
    {!game && <details className="ui-property-group parameter-advanced"><summary>运行值{observation?.active ? ' · 试玩中' : ''}</summary><dl className="parameter-runtime-values"><dt>设计初始值</dt><dd>{valueText(variable.initial)}</dd><dt>{variable.persistent ? '本机值采样' : '试玩值采样'}</dt><dd>{valueText(runtimeValue)}</dd></dl><p className="parameter-help">{runtimeValue === undefined ? '启动试玩并运行到剧情位置后可查看。' : `最近采样${observation?.receivedAt ? '：' + new Date(observation.receivedAt).toLocaleTimeString() : ''}。${observation?.active ? '显示游戏上次回报的值。' : '试玩已停止，保留上次采样。'}`} 此处只读，不写回初始值。</p></details>}
    <section className="parameter-detail-section parameter-common-fields" aria-label="通用属性">
      {game && <p className="parameter-help parameter-game-data-note">由游戏提供：{game.description}只能读取，剧情、蓝图和控件都不能修改它。</p>}
      <Field label="参数名称"><ParameterNameInput label="参数名称" value={variable.name} problem={name => parameterNameProblem(project, name, variable.id)} onCommit={onRename} /></Field>
      {game ? <Field label="参数类型" hint="游戏数据的类型由游戏决定。"><output aria-label="参数类型">{parameterKindNames[game.type]}</output></Field>
        : <Field label="参数类型" hint="改变类型会重置初始值，并清除原来的控件范围或选项。"><ParameterKindSelect variable={variable} onKindChange={changeKind} /></Field>}
      <Field label={(game ? '示例值' : '初始值') + (unit ? `（${unit}）` : '')} hint={game ? '只在编辑器里设计界面时显示，游戏中显示实际内容。' : undefined}>
        {variable.type === 'number' && scale !== 1
          ? <NumberInput aria-label={game ? '示例值' : '初始值'} type="number" step="any" value={+(Number(variable.initial) * scale).toFixed(4)} onChange={event => {
            const next = event.target.valueAsNumber;
            if (Number.isFinite(next)) edit(v => { v.initial = next / scale; });
          }} />
          : <ValueInput label={game ? '示例值' : '初始值'} project={project} variable={variable} value={variable.initial} onChange={value => edit(v => { v.initial = value; })} />}
      </Field>
      {!game && <><ParameterBehaviorFields storageReadOnly={!!storageProtection} value={{ persistent: variable.persistent, resetWithSettings }} onChange={next => {
        commit('参数保存与恢复配置', draft => {
          changeParameterStorage(draft, variable.id, next.persistent);
          const parameter = draft.variables.find(item => item.id === variable.id);
          if (parameter) parameter.resetWithSettings = next.resetWithSettings;
        }, { separate: true });
      }} />
      {storageProtection && <p className="parameter-help">{storageProtection}</p>}
      <p className="parameter-help parameter-lifecycle-summary">{variable.persistent ? '跨存档保留本机已有值，开始新游戏也保留。' : '开始新游戏时使用初始值，读档时恢复存档中的值。'}</p>
      <details className="parameter-lifecycle-details"><summary>保存行为说明</summary>
        <dl className="parameter-lifecycle">
          <div><dt>开始新游戏</dt><dd>{variable.persistent ? '保留本机已有值' : '恢复初始值'}</dd></div>
          <div><dt>读取存档</dt><dd>{variable.persistent ? '保留本机已有值，不随旧存档回退' : '恢复该存档中的值'}</dd></div>
          <div><dt>退出后重新打开</dt><dd>{variable.persistent ? '继续保留本机已有值' : '读档可继续；新游戏从初始值开始'}</dd></div>
          <div><dt>恢复初始设置</dt><dd>{resetWithSettings ? '恢复这个参数的初始值' : '保持这个参数的值'}</dd></div>
        </dl>
        <p className="parameter-help">这里编辑的是初始值，不会立即改变正在试玩的游戏。未保存的剧情进度不会单独保存；返回标题不等于删除存档。</p>
      </details></>}
    </section>
    {!variable.source && !variable.persistent && variable.type !== 'asset' && <ParameterHudPlacement key={variable.id} project={project} variable={variable} commit={commit} />}
    {game ? <section className="parameter-detail-section"><h3>如何使用</h3>
      {game.list ? <ul className="parameter-usage" data-game-list={game.list}>
        <li>先做一行：在界面里选中一个面板，把属性面板中“按数据重复”的数据来源选为「{gameListEntry(game.list).name}」。游戏会为每条记录显示一份这个面板，外面的面板是列表所在的区域。</li>
        <li>在这一行里的控件上：右键属性名称，选择“关联参数…”，用“单向跟随参数”选这一项；显示条件里也可以选它。</li>
        <li>它说的是正在显示的那一行的记录，所以行外的控件、剧情和蓝图读不到。</li>
      </ul> : <ul className="parameter-usage">
        <li>界面控件：在属性名称上点右键，选择“关联参数…”，用“单向跟随参数”选这一项。例如让任意文字控件显示它。</li>
        <li>显示、启用和选中条件：在条件里选择这一项。</li>
        <li>蓝图：用“读取状态”取出，再连到分支或其他节点。</li>
      </ul>}
    </section> : asset ? <section className="parameter-detail-section"><h3>如何使用</h3>
      <p className="parameter-help">{{ image: '保存一张图片，例如玩家选择的头像或结局插图。', audio: '保存一段音频，例如当前主题曲。', video: '保存一段视频，例如解锁的过场动画。' }[asset]}</p>
      <ul className="parameter-usage">
        {asset !== 'audio' && <li>界面中的{parameterKindNames[asset]}组件：把“{asset === 'video' ? '视频' : '图片'}来源”选为这个参数，参数改变时自动更新。</li>}
        <li>剧情中：<code>@设置：{variable.name}=素材名</code> 换成其他{parameterKindNames[asset]}，写“无”清空。</li>
        <li>蓝图中：用“读取状态”取出后连到{{ image: '显示背景、设置控件属性', audio: '播放音乐、播放音效（参数为空时不播放）', video: '设置控件属性' }[asset]}。</li>
      </ul>
    </section> : <details className="ui-property-group parameter-advanced"><summary>界面控件（可选）</summary>
      <p className="parameter-help">参数可以只供剧情或蓝图使用。需要让玩家调整时，再选择界面并添加控件；此处的配置不会自动生成菜单。</p>
      {variable.type === 'number' && <ParameterNumberControlFields variable={variable} edit={edit} />}
      {variable.type === 'string' && <Field label="可选项" layout="stacked" hint="每行一个选项；留空时，玩家可以自由输入文字。"><textarea aria-label="可选项" value={variable.setting?.options?.join('\n') ?? ''} onChange={event => {
        const options = event.target.value ? event.target.value.split('\n').slice(0, 64).map(value => value.slice(0, 200)) : undefined;
        edit(v => { v.setting = { ...v.setting, options }; });
      }} /></Field>}
      {variable.type === 'boolean' && <p className="parameter-help">开关参数使用开启／关闭控件，无需配置范围。</p>}
      {openUi && <ParameterControlPlacement project={project} variable={variable} commit={commit} openUi={openUi} />}
    </details>}
    <details className="ui-property-group parameter-advanced"><summary>分组与文本引用</summary>
      <div className="parameter-inline-fields"><Field label="所属参数集"><select aria-label="所属参数集" value={set.id} onChange={event => move(event.target.value)}>{sets.map(set => <option key={set.id} value={set.id} disabled={boundToTrigger && set.kind !== 'story'}>{set.name}</option>)}</select></Field></div>
      {boundToTrigger && <p className="parameter-help">场景触发器绑定的开关只能移至故事参数集。可在「使用位置」调整绑定。</p>}
      <p className="parameter-help">移动分组保留已有引用、保存和恢复配置。这里列出直接绑定；控件事件会继续沿用控件的绑定。</p>
      {!game && <button type="button" className="small-button" onClick={copyReference}>复制文本引用</button>}
    </details>
    <footer><button type="button" className="small-button danger-text" onClick={remove}><Trash2 size={13} />删除参数</button></footer>
  </aside>;
}

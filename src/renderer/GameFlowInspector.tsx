import { presentedUiPageId, uiPage } from '../core/ui-pages';
import type { PreviewFlowStart } from '../core/preview-engines';
import { uiAuthoringPages as uiPages } from '../core/ui-page-authoring-visibility';
import { systemPageTarget } from '../core/ui-system-presenters';
import { UiPageArgumentsEditor } from './UiPageArgumentsEditor';
import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Plus, Settings2, Trash2 } from 'lucide-react';
import type { Project } from '../core/model';
import { gameFlowDiagnostics, newStartupPage, startupMenuForPage, startupPageProblem, startupPageTargetProblem } from '../core/game-flow';
import { StartupMenuSummary, startupMenuHints, StartupPageCompletion, StartupPageExit, type StartupPageOptions } from './StartupPageFields';
import { editGameFlowSteps, findFlowStep, flowExit, flowNodeIds, flowNodeName, flowPhases, flowSourcePhase, flowStepNodeId, gameFlow, gameFlowAttachments, gameFlowConnectionProblem, gameFlowConnections, gameFlowSteps } from '../core/game-flow-graph';
import { gameFlowRepeatNames, type GameFlowPhase, type GameFlowStep } from '../core/game-flow-schema';
import { flowTransitionSummary } from '../core/flow-transitions';
import { gameFlowTransition } from '../core/game-flow-transitions';
import { projectGraphs } from '../core/project-resources';
import { BlueprintValueInput } from './BlueprintValueInput';
import { useBlueprintInputSources } from './BlueprintInputSources';
import { BlueprintCallResults } from './BlueprintCallResults';
import { Field } from './components';
import { NodePicker, type NodePickerItem } from './NodePicker';
import type { Commit } from './editor';
import './game-flow.css';
import { flowPageOpening, flowPageOpeningOverrides, setFlowPageOpening, startupPageOpening } from '../core/ui-page-opening';
import { UiPageOpeningFields } from './UiPageOpeningFields';

export interface GameFlowFocus { phase: GameFlowPhase; stepId?: string; request: number }
export type FlowStepInput = Partial<GameFlowStep> & { kind: GameFlowStep['kind'] };
export const flowStepKindNames = { page: '页面', blueprint: '蓝图演出', video: '视频' } as const;

function startupPages(project: Project) {
  const choices = uiPages(project).filter(page => !startupPageTargetProblem(project, page)).map(page => {
    const menu = startupMenuForPage(project, page.id);
    const presentedId = presentedUiPageId(project, page.id);
    const customName = presentedId !== page.id ? uiPage(project, presentedId)?.name : undefined;
    const label = menu === 'load' ? page.name + '（仅读档）' : page.name;
    const name = customName && customName !== page.name ? label + ' · ' + customName : label;
    return { id: page.id, name, menu, presentedId };
  });
  const overrides = new Set(choices.filter(page => page.id !== page.presentedId).map(page => page.presentedId));
  return choices.filter(page => !overrides.has(page.id));
}

/** Only the selected-node inspector; every node lives on the shared story canvas. */
export function GameFlowInspector({ project, nodeId, commit, openPage, openBlueprint, openStory, preview, busy, connect, add, remove, editTransition, locate }: {
  project: Project; nodeId: string; commit: Commit; openPage: (id: string, saveMode?: 'save' | 'load') => void; openBlueprint: (id: string) => void; openStory: () => void;
  preview: (start: PreviewFlowStart) => void; busy?: boolean; connect: (source: string, target?: string) => void;
  add: (kind: GameFlowStep['kind'], after: string) => void; remove: (id: string) => void; editTransition: (source: string) => void; locate?: (id: string) => void;
}) {
  const flow = gameFlow(project), found = findFlowStep(project, nodeId), step = found?.step;
  const phase = flowSourcePhase(project, nodeId);
  const attachment = useMemo(() => gameFlowAttachments(project).get(nodeId), [project, nodeId]);
  const destinations = useMemo(() => phase ? [...flowPhases.flatMap(p => gameFlowSteps(project, p).map(s => flowStepNodeId(s.id))), flowExit.beforeTitle, flowExit.beforeNewGame]
    .filter(id => id !== nodeId).map(id => ({ id, problem: gameFlowConnectionProblem(project, nodeId, id) })) : [], [project, nodeId, phase]);
  const nextId = phase ? gameFlowConnections(project)[nodeId] : undefined;
  const nextName = nextId && destinations.some(item => item.id === nextId) ? flowNodeName(project, nextId) : undefined;
  const graphs = useMemo(() => projectGraphs(project).filter(g => !g.uiPageId), [project.blueprints, project.timelinePresets]);
  const diagnostics = useMemo(() => gameFlowDiagnostics(project), [project]);
  const graph = step?.kind === 'blueprint' ? graphs.find(g => g.id === step.graphId) : undefined;
  const sources = useBlueprintInputSources(project, graph, step?.kind === 'blueprint' ? { nodeId, step, commit } : undefined);
  const menu = step?.kind === 'page' ? startupMenuForPage(project, step.pageId) : undefined;
  const opening = step?.kind === 'page' && !menu ? flowPageOpening(project, step) : undefined;
  const pageProblem = step?.kind === 'page' ? startupPageProblem(project, step) : undefined;
  const pages = step?.kind === 'page' ? startupPages(project) : [];
  const selectedPage = step?.kind === 'page' ? pages.find(page => page.id === step.pageId || page.presentedId === step.pageId) : undefined;
  const nodeIssues = diagnostics.filter(issue => issue.gameFlow?.phase === phase && issue.gameFlow?.stepId === step?.id);
  const menuIssue = menu && pageProblem ? nodeIssues.find(issue => issue.code === 'gameFlow.' + phase) : undefined;
  const menuContent = nodeIssues.find(issue => issue.code === 'gameFlow.menuContent');
  const edit = (change: (step: GameFlowStep) => void) => commit('编辑流程节点', draft => {
    if (!found) return;
    const target = editGameFlowSteps(draft, found.phase).find(s => s.id === found.step.id); if (target) change(target);
  });
  const editPage = (patch: Partial<StartupPageOptions>) => edit(target => {
    if (target.kind === 'page') Object.assign(target, patch);
  });
  const changePage = (pageId: string) => edit(target => {
    if (target.kind !== 'page') return;
    delete target.inputs;
    delete target.saveMode;
    if (menu || startupMenuForPage(project, pageId)) {
      delete target.modal;
      delete target.opening;
      Object.assign(target, newStartupPage(project, pageId));
      return;
    }
    target.pageId = pageId;
    setFlowPageOpening(target, startupPageOpening(flowPageOpeningOverrides(target)));
  });
  return <aside className="inspector game-flow-inspector" aria-label="流程节点属性">
    <div className="panel-heading"><Settings2 size={15} /><h2>{step ? flowStepKindNames[step.kind] : '流程节点'}</h2></div>
    <div className="inspector-scroll">
      <h3>{flowNodeName(project, nodeId)}</h3>
      {nodeId === flowNodeIds.launch && <>
        <Field label="执行时机"><select aria-label="启动节点执行时机" value={flow.beforeTitle.repeat} onChange={e => commit('启动节点执行时机', draft => { (draft.gameFlow ??= gameFlow(draft)).beforeTitle.repeat = e.target.value as typeof flow.beforeTitle.repeat; })}>{Object.entries(gameFlowRepeatNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
        {flow.beforeTitle.repeat === 'version' && <Field label="首次执行版本"><input aria-label="首次执行版本" maxLength={120} value={flow.beforeTitle.revision} onChange={e => commit('启动节点首次版本', draft => { (draft.gameFlow ??= gameFlow(draft)).beforeTitle.revision = e.target.value; })} /></Field>}
        <p className="muted">默认每次应用启动执行一次。返回标题时，只有“每次进入标题”会重播连接的内容；其他情况直接显示标题。预览的首次记录与玩家资料隔离。</p>
        <button className="small-button" disabled={busy} onClick={() => preview('launch')}>从启动预览</button>
      </>}
      {nodeId === flowNodeIds.title && <><p className="muted">启动内容完成后显示标题。出口来自实际菜单按钮；双击标题卡片查看页面事件，按钮外观在界面设计中编辑。</p><button className="text-button" onClick={() => openPage(systemPageTarget(project, 'main'))}><ExternalLink size={14} />编辑标题菜单</button><button className="small-button" disabled={busy} onClick={() => preview('title')}>从标题预览</button></>}
      {nodeId === flowNodeIds.newGame && <>
        <p className="muted">新游戏会重置本局变量，保留持久玩家设置，再沿连线执行开场内容。读档不会经过这里。</p>
        <button className="small-button" disabled={busy} onClick={() => preview('newGame')}>从新游戏预览</button>
        <p className="muted">跳过片头和标题，单独保存本次起点的试玩存档。</p>
      </>}
      {nodeId === flowNodeIds.load && <><p className="muted">打开读档页面。选择存档后恢复保存时的剧情位置与状态，不重新执行启动内容或新游戏内容。</p><button className="text-button" onClick={() => openPage(systemPageTarget(project, 'save'), 'load')}><ExternalLink size={14} />编辑读档页面</button></>}
      {nodeId === flowNodeIds.story && <><p className="muted">故事入口位于其他场景，当前节点是同一入口的导航引用。</p><button className="text-button" onClick={openStory}><ExternalLink size={14} />进入故事入口所在场景</button></>}
      {step && <>
        <p className="muted">{attachment === 'beforeTitle' ? '游戏启动 → 标题菜单' : attachment === 'beforeNewGame' ? '新游戏 → 故事入口' : '尚未接入流程。把入口或其他模块的出口连到这里，再连接后续模块。'}</p>
        <Field label="节点说明"><input aria-label="流程节点说明" placeholder="可选，例如：首次语言选择" maxLength={120} value={step.name ?? ''} onChange={e => edit(s => { s.name = e.target.value; })} /></Field>
        {step.kind === 'page' ? <>
          {pageProblem && !menu && <p className="game-flow-error" role="alert">{pageProblem}</p>}
          <Field label="页面"><select aria-label="节点页面" value={selectedPage?.id ?? step.pageId} onChange={event => changePage(event.target.value)}>
            {!selectedPage && <option value={step.pageId} disabled>{uiPage(project, step.pageId)?.name ?? '页面已不存在'}</option>}
            {pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
          </select></Field>
          {menuContent && <p role="alert" className="game-flow-error">{menuContent.message}</p>}
          <button className="text-button" disabled={!uiPage(project, step.pageId)} onClick={() => openPage(presentedUiPageId(project, step.pageId), menu === 'load' ? 'load' : undefined)}><ExternalLink size={14} />{menuContent ? menu === 'gallery' ? '编辑画廊页面' : '编辑剧情流程图页面' : '编辑页面与内部事件'}</button>
          {menu && <>
            <StartupMenuSummary menu={menu} />
            {pageProblem && <>
              <p className="game-flow-error" role="alert">{menuIssue?.message ?? pageProblem}</p>
              <button type="button" className="small-button" onClick={() => changePage(step.pageId)}>重置为菜单默认方式</button>
            </>}
          </>}
          {opening && <>
            {!opening.wait && <button type="button" className="small-button" onClick={() => edit(target => {
              if (target.kind === 'page') setFlowPageOpening(target, startupPageOpening(flowPageOpeningOverrides(target)));
            })}>改为等待关闭</button>}
            <UiPageArgumentsEditor project={project} pageId={step.pageId} values={step.inputs} label="页面步骤输入" onChange={values => edit(target => { if (target.kind === 'page') target.inputs = values; })} />
            <UiPageOpeningFields project={project} pageId={step.pageId} value={flowPageOpeningOverrides(step)} label="节点" waitOnly onChange={value => edit(target => { if (target.kind === 'page') setFlowPageOpening(target, startupPageOpening(value)); })} />
            {opening.wait && <>
              <StartupPageCompletion project={project} step={step} label="节点" onChange={editPage} />
              <StartupPageExit step={step} label="节点" onChange={editPage} />
            </>}
          </>}
        </> : step.kind === 'blueprint' ? <>
          <Field label="调用蓝图"><select aria-label="节点蓝图" value={step.graphId} onChange={event => {
            const graphId = event.target.value;
            commit('切换流程蓝图', draft => {
              const target = findFlowStep(draft, nodeId)?.step;
              if (target?.kind !== 'blueprint' || target.graphId !== step.graphId || target.graphId === graphId) return;
              target.graphId = graphId;
              target.inputs = {};
              delete target.inputBindings;
              delete target.outputs;
            }, { separate: true });
          }}>{!graph && <option value={step.graphId}>蓝图已不存在或属于页面事件</option>}{graphs.filter(item => !item.native || item.id === step.graphId).map(item => <option key={item.id} value={item.id} disabled={!!item.native}>{item.name}{item.native && '（旧脚本已停用）'}</option>)}</select></Field>
          {graph?.native ? <p role="alert">Godot 无法执行原 Ren’Py 入口，请更换蓝图。</p> : graph && <>
            <button className="text-button" onClick={() => openBlueprint(graph.id)}><ExternalLink size={14} />编辑入口蓝图</button>
            {graph.exposedInputs.map(pin => {
              const source = sources.forPin(pin);
              const editor = <BlueprintValueInput project={project} type={pin.dataType} label={'节点参数 ' + pin.name}
                value={step.inputs?.[pin.id] ?? pin.defaultValue} onChange={value => edit(target => {
                  if (target.kind !== 'blueprint' || target.graphId !== step.graphId || Object.hasOwn(target.inputBindings ?? {}, pin.id)) return;
                  target.inputs ??= {};
                  if (value === undefined) delete target.inputs[pin.id];
                  else target.inputs[pin.id] = value;
                })} />;
              return <Field key={pin.id} label={pin.name} trailingAction={source?.bound ? undefined : source?.select}>
                {source?.bound ? source.select : editor}
              </Field>;
            })}
          </>}
          {sources.notices}
          {graph && !graph.native && <BlueprintCallResults key={graph.id} project={project} nodeId={nodeId} graph={graph} outputs={step.outputs} beforeTitle={attachment === 'beforeTitle'} commit={commit} />}
        </> : <Field label="视频素材"><BlueprintValueInput project={project} type="asset" assetKind="video" label="节点视频" value={step.assetId} onChange={v => { if (typeof v === 'string' && v) edit(s => { if (s.kind === 'video') s.assetId = v; }); }} /></Field>}
        {step.kind !== 'page' && <label className="game-flow-check"><input type="checkbox" checked={step.allowSkip} onChange={e => edit(s => { s.allowSkip = e.target.checked; })} />允许玩家跳过这一项</label>}
        {step.kind === 'blueprint' && <p className="muted">跳过时会缩短等待，蓝图中的赋值仍会执行。</p>}
        {step.kind === 'video' && <p className="muted">视频等比居中播放，画面空白处显示黑色。</p>}
      </>}
      {phase && <>
        <Field label="完成后"><select aria-label="流程后续节点" value={nextId ?? ''} onChange={e => connect(nodeId, e.target.value || undefined)}>
          <option value="">未连接</option>
          {destinations.map(({ id, problem }) => <option key={id} value={id} disabled={!!problem} title={problem}>{flowNodeName(project, id)}</option>)}
        </select></Field>
        {locate && nextId && nextName && <button type="button" className="text-button game-flow-locate-next" aria-label={`定位后续节点：${nextName}`} onClick={() => locate(nextId)}><ExternalLink size={14} /><span>定位后续：{nextName}</span></button>}
        <p className="muted">{nextId ? '拖动出口可改接；断线只取消连接，保留节点。' : '此出口未连接。选择「完成后」的目标，或在下面插入一个模块。'}</p>
        <button type="button" className="game-flow-transition-summary" aria-label="编辑后续过渡" onClick={() => editTransition(nodeId)}><span>后续过渡<strong>{flowTransitionSummary(gameFlowTransition(project, nodeId))}</strong></span><ExternalLink size={14} /></button>
        <div className="game-flow-add" aria-label="在此出口插入模块">{(['page', 'blueprint', 'video'] as const).map(kind => <button key={kind} className="small-button" title="在此出口插入，自动衔接原来的后续模块" disabled={gameFlowSteps(project, phase).length >= 64} onClick={() => add(kind, nodeId)}><Plus size={14} />插入{flowStepKindNames[kind]}</button>)}</div>
      </>}
      {nodeIssues.filter(issue => issue !== menuIssue && issue !== menuContent && !(pageProblem && issue.message.endsWith(pageProblem))).map((issue, index) => <p key={index} className="game-flow-error" role="alert">{issue.message}</p>)}
      {step && <div className="inspector-footer-actions"><button className="small-button danger" onClick={() => remove(nodeId)}><Trash2 size={14} />删除节点并衔接前后</button></div>}
    </div>
  </aside>;
}

export function GameFlowModulePicker({ project, kind, after, x, y, onClose, onAdd }: { project: Project; kind?: GameFlowStep['kind']; after?: string; x: number; y: number; onClose: () => void; onAdd: (input: FlowStepInput, after?: string) => void }) {
  const returnFocus = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => () => { if ((!document.activeElement || document.activeElement === document.body) && returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true }); }, []);
  const phase = after ? flowSourcePhase(project, after) : undefined;
  const full = after ? !phase || gameFlowSteps(project, phase).length >= 64 : flowPhases.every(p => gameFlowSteps(project, p).length >= 64);
  const items: NodePickerItem[] = [
    ...(!kind || kind === 'page' ? startupPages(project).map(page => ({
      id: 'page:' + page.id, name: page.name, category: page.menu ? '系统菜单' : '页面',
      hint: page.menu ? startupMenuHints[page.menu] : '显示页面，可等待关闭或计时后继续', disabled: full,
      choose: () => onAdd(newStartupPage(project, page.id), after),
    })) : []),
    ...(!kind || kind === 'blueprint' ? projectGraphs(project).filter(graph => !graph.native && !graph.uiPageId).map(graph => ({
      id: 'blueprint:' + graph.id, name: graph.name, category: '动画演出', hint: '调用已有演出，执行完成后继续', disabled: full,
      choose: () => onAdd({ kind: 'blueprint', graphId: graph.id }, after),
    })) : []),
    ...(!kind || kind === 'video' ? project.assets.filter(asset => asset.kind === 'video').map(asset => ({
      id: 'video:' + asset.id, name: asset.name, category: '视频', hint: '播放视频，播放结束后继续', disabled: full,
      choose: () => onAdd({ kind: 'video', assetId: asset.id }, after),
    })) : []),
  ];
  const transition = after ? gameFlowTransition(project, after) : undefined;
  const description = full ? '可容纳的模块数量已满，请先移除不需要的模块。' : after
    ? `插入“${flowNodeName(project, after)}”的出口，自动衔接原后续模块。${transition ? `原出口的${flowTransitionSummary(transition)}用于进入新模块。` : ''}`
    : '选择后放到画布，再拖动出口连接模块。';
  return createPortal(<NodePicker x={x} y={y} items={items} onClose={onClose} ariaLabel="添加流程节点" title={after ? '在此出口插入' : '添加模块'} description={description}
    emptyMessage={items.length ? undefined : '暂无可用资源。请先创建页面或演出，或导入视频素材。'} />, document.body);
}

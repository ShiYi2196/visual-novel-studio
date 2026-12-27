import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, X } from 'lucide-react';
import type { Project } from '../core/model';
import { uiPage, uiPageOpenProblem } from '../core/ui-pages';
import { startupMenuContentProblem } from '../core/ui-menu-content';
import { uiPageInputValues } from '../core/ui-page-interface';
import { emptyPageCall, PageCallFields, pageCallNeedsWait, pageCallOptions } from './PageCallFields';
import { addGameFlowStep, connectPageToButton, connectPageToStory, customUiPageRemovalProblem, newStartupPage, pageButtonProject, pageConnectionButtons, startupMenuForPage, startupPageProblem, startupPageTargetProblem, uiPageUsages, type UiPageUsage } from '../core/game-flow';
import { StartupMenuSummary, StartupPageConnection } from './StartupPageFields';
import { gameFlowPhaseNames, type GameFlowPhase } from '../core/game-flow-schema';
import { uiButtonPrimaryActionEditProblem, uiClickHandlers } from '../core/ui-logic';
import { uiButtonClickPlan } from '../core/ui-click-plan-structure';
import { projectGraphs } from '../core/project-resources';
import { actionName } from './UiNames';
import { Field, IconButton } from './components';
import type { Commit } from './editor';
import './game-flow.css';
import { builtinUiPageRemovalProblem } from '../core/ui-page-removal';

function buttonOperations(project: Project, button: ReturnType<typeof pageConnectionButtons>[number]) {
  const { component, pageId, instanceId } = button;
  const scoped = pageButtonProject(project, instanceId);
  const steps = uiButtonClickPlan(scoped.ui, component);
  const graphs = projectGraphs(scoped);
  const actions = uiClickHandlers(scoped, pageId, component.id, [component])
    .filter(handler => !steps || handler.source !== 'action')
    .map(handler => graphs.find(graph => graph.id === handler.graphId)?.name ?? '蓝图已不存在');
  if (steps) actions.push('点击步骤' + (steps.plan ? '「' + steps.plan.name + '」' : '') + (steps.mount.enabled === false ? '（已停用）' : ''));
  else if (component.action && (component.action !== 'blueprint' || !component.blueprintId)) actions.push(actionName(component.action));
  const keep = !!steps || !!uiButtonPrimaryActionEditProblem(scoped, pageId, component.id);
  return { actions, keep };
}

export function PageConnectionDialog({ project, pageId, commit, textPending, storyPosition, onClose, onLocate, onOpenGameFlow, onDelete, usages: providedUsages }: {
  project: Project; pageId: string; commit: Commit; textPending: boolean; storyPosition?: { nodeId?: string; lineId?: string };
  onClose: () => void; onLocate?: (usage: UiPageUsage) => void; onOpenGameFlow?: (phase: GameFlowPhase, stepId?: string) => void; onDelete?: () => void;
  usages?: UiPageUsage[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef(document.activeElement as HTMLElement | null);
  const page = uiPage(project, pageId), openProblem = uiPageOpenProblem(project, pageId);
  const deleting = !!onDelete;
  const removalProblem = useMemo(() => deleting ? page?.template ? builtinUiPageRemovalProblem(project, pageId) : customUiPageRemovalProblem(project, pageId) : undefined, [project, pageId, deleting, page?.template]);
  const usages = useMemo(() => providedUsages ?? uiPageUsages(project, pageId), [project, pageId, providedUsages]);
  const entries = usages.filter(use => !use.reference && !use.inactive), references = usages.filter(use => use.reference || use.inactive);
  const showList = !!page?.template || entries.length > 0 || references.length > 0;
  const [adding, setAdding] = useState(() => !deleting && !openProblem && !showList);
  const [destination, setDestination] = useState<'story' | 'button' | GameFlowPhase>('story');
  const [call, setCall] = useState(emptyPageCall);
  const [flowStep, setFlowStep] = useState(() => newStartupPage(project, pageId));
  const [saveMode, setSaveMode] = useState<'save' | 'load'>('load');
  const [nodeId, setNodeId] = useState(storyPosition?.nodeId ?? ''), [lineId, setLineId] = useState(storyPosition?.lineId ?? '');
  const [buttonKey, setButtonKey] = useState(''), [buttonMode, setButtonMode] = useState<'append' | 'replace'>('append');
  const [error, setError] = useState(''), [success, setSuccess] = useState<UiPageUsage>();
  const buttons = useMemo(() => adding && destination === 'button' ? pageConnectionButtons(project).filter(item => item.pageId !== pageId) : [], [project, pageId, adding, destination]);
  const button = buttons.find(item => item.key === buttonKey);
  const operations = useMemo(() => button && buttonOperations(project, button), [project, button]);
  const node = project.nodes.find(item => item.id === nodeId && item.kind === 'passage');
  const lines = node?.kind === 'passage' ? node.lines : [];
  const storyBlocked = destination === 'story' && textPending;
  const isFlow = destination === 'beforeTitle' || destination === 'beforeNewGame';
  const allowBindings = !!page && !page.template && !isFlow;
  const needsWait = allowBindings && pageCallNeedsWait(project, pageId, call);
  const flowUnavailable = !page || !!startupPageTargetProblem(project, page);
  const menu = isFlow ? startupMenuForPage(project, flowStep.pageId) : undefined;
  const flowProblem = isFlow ? startupPageProblem(project, flowStep) : undefined;
  const contentProblem = useMemo(() => menu && startupMenuContentProblem(project, menu), [project, menu]);
  const { inputs, opening } = call;
  const usageList = (items: UiPageUsage[]) => items.map(use => (use.setting || use.phase || use.componentId || use.storyNodeId || use.graphId || use.pageId) && onLocate
    ? <button className="text-button" key={use.key} onClick={() => locate(use)}><span>{use.label}</span><ArrowUpRight size={14} aria-hidden="true" /></button>
    : <p className="muted" key={use.key}>{use.label}</p>);
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    return () => { element?.close(); if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true }); };
  }, []);
  const startAdding = () => {
    setError(''); setSuccess(undefined); setButtonKey(''); setButtonMode('append');
    setCall(emptyPageCall()); setFlowStep(newStartupPage(project, pageId)); setAdding(true);
  };
  const connect = () => {
    if (storyBlocked || needsWait || flowProblem) return;
    try {
      if (openProblem) throw new Error(openProblem);
      if (!allowBindings && !menu) uiPageInputValues(project, pageId, isFlow ? flowStep.inputs : inputs);
      if (pageId === 'ui:save' && saveMode === 'save' && destination === 'button' && button?.pageId === 'ui:main') throw new Error('标题宿主没有可保存的游戏进度；请选择读取存档。');
      let created: UiPageUsage | undefined;
      const result = commit('添加页面入口', draft => {
        const options = allowBindings ? pageCallOptions(draft, pageId, call) : { inputs, opening, saveMode };
        if (destination === 'story') {
          if (!node || !lines.length) throw new Error('请选择要接入的剧情段落。');
          const selectedLine = lineId ? lines.find(line => line.id === lineId) : lines[0];
          if (!selectedLine) throw new Error('台词已变更，请重新选择播放位置。');
          const graph = connectPageToStory(draft, pageId, node.id, selectedLine.id, undefined, undefined, options);
          created = { key: graph.id, label: '已接入剧情 · ' + node.name, graphId: graph.id, storyNodeId: node.id, lineId: selectedLine.id };
        } else if (destination === 'button') {
          if (!button) throw new Error('请选择要绑定的按钮。');
          const mode = operations?.actions.length && !operations.keep ? buttonMode : 'append';
          const graph = connectPageToButton(draft, pageId, button.pageId, button.component.id, mode, undefined, undefined, button.instanceId, options);
          created = { key: graph.id, label: '已接入按钮 · ' + button.label, graphId: graph.id, componentId: button.component.id, pageId: button.pageId, instanceId: button.instanceId };
        } else {
          const problem = startupPageProblem(draft, flowStep);
          if (problem) throw new Error(problem);
          const step = addGameFlowStep(draft, destination, flowStep);
          created = { key: step.id, label: '已加入' + gameFlowPhaseNames[destination], phase: destination, stepId: step.id };
        }
      }, { separate: true, storyEdit: destination === 'story' ? 'performance' : undefined });
      if (result === false || !created) throw new Error('未能添加入口，请确认工程可编辑后重试。');
      setSuccess(created); setAdding(false); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const locate = (usage: UiPageUsage) => { onClose(); onLocate?.(usage); };
  return createPortal(<dialog ref={dialog} className="page-connection-dialog" aria-label={onDelete ? '删除页面及影响' : '页面入口'} onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => {
    if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && ['s', 'z', 'y'].includes(event.key.toLowerCase())) event.stopPropagation();
  }}>
    <header><h2>{onDelete ? '删除页面' : '页面入口'} · {page?.name ?? '页面已不存在'}</h2><div className="spacer" /><IconButton title={onDelete ? '关闭删除页面' : '关闭页面入口'} onClick={onClose}><X size={17} /></IconButton></header>
    <div className="page-connection-body" onChangeCapture={() => setError('')}>
      {onDelete ? (removalProblem ? <p role="alert">{removalProblem}</p> : <p>{page?.template ? <>
        删除该页在全部界面方案中的对象与私有数据，可撤销。共享素材保留。
        {page.kind === 'pause' && project.ui.menuShortcutPage === 'pause' && '菜单快捷键会改用可用的存读档或设置页面。'}
        {page.kind === 'chapterSelect' && '剧情章节和阅读进度会保留。'}
      </> : '删除后，以下位置将无法打开此页面。可先定位修改，或在问题面板中逐项处理。'}</p>) : adding ? <>
        <Field label="何时打开"><select aria-label="何时打开" value={destination} onChange={event => setDestination(event.target.value as typeof destination)}>
          <option value="story">某句台词前</option><option value="button">点击按钮时</option>
          {!flowUnavailable && <><option value="beforeTitle">游戏启动后，显示标题前</option><option value="beforeNewGame">开始新游戏后，进入剧情前</option></>}
        </select></Field>
        {storyBlocked && <p className="game-flow-error" role="alert">剧本文本有尚未同步的修改。请先同步剧本，再插入页面。</p>}
        {destination === 'story' && !storyBlocked && <>
          <Field label="段落"><select aria-label="页面接入段落" value={node?.id ?? ''} onChange={event => { setNodeId(event.target.value); setLineId(''); }}><option value="">选择段落</option>{project.nodes.filter(item => item.kind === 'passage').map(item => <option key={item.id} value={item.id}>{item.name}{item.id === storyPosition?.nodeId ? '（当前位置）' : ''}</option>)}</select></Field>
          {node && <Field label="台词"><select aria-label="页面接入台词" value={lineId || lines[0]?.id || ''} onChange={event => setLineId(event.target.value)}>{lines.map((line, index) => <option key={line.id} value={line.id}>{index + 1}. {line.text.slice(0, 60) || '演出'}{line.id === storyPosition?.lineId ? '（当前台词）' : ''}</option>)}</select></Field>}
          {!page?.template && <p className="muted">也可以在剧本里右键台词，选择「在这句前插入页面」。</p>}
        </>}
        {destination === 'button' && <>
          <Field label="选择按钮"><select aria-label="页面接入按钮" value={buttonKey} onChange={event => { setButtonKey(event.target.value); setButtonMode('append'); }}><option value="">{buttons.length ? '选择按钮' : '其他页面还没有按钮'}</option>{buttons.map(item => <option key={item.key} value={item.key}>{item.label}{item.disabled ? '（已停用）' : ''}</option>)}</select></Field>
          {button?.disabled && <p className="muted">按钮已停用，启用后玩家才能通过它打开页面。</p>}
          {!!operations?.actions.length && <>
            <p className="page-connection-bindings">{operations.keep ? '将保留原有操作' : '原有操作'} · {operations.actions.join('、')}</p>
            {!operations.keep && <Field label="点击后"><select aria-label="页面接入按钮方式" value={buttonMode} onChange={event => setButtonMode(event.target.value as typeof buttonMode)}><option value="append">打开页面，保留原有操作</option><option value="replace">只打开页面，停用原有操作</option></select></Field>}
          </>}
        </>}
        {isFlow ? <>
          {menu ? <StartupMenuSummary menu={menu} /> : <StartupPageConnection project={project} step={flowStep} onChange={patch => setFlowStep(previous => ({ ...previous, ...patch }))} />}
          {flowProblem && <p role="alert" className="game-flow-error">{flowProblem}</p>}
          {!flowProblem && contentProblem && <p role="alert" className="game-flow-error">{contentProblem} 可以先加入流程，试玩前请补齐内容。</p>}
        </> : !storyBlocked && <>
          {pageId === 'ui:save' && <Field label="存读档用途"><select aria-label="接入存读档用途" value={saveMode} onChange={event => setSaveMode(event.target.value as 'save' | 'load')}><option value="load">读取存档</option><option value="save">保存游戏（游戏内）</option></select></Field>}
          <PageCallFields project={project} pageId={pageId} value={call} onChange={setCall} allowBindings={allowBindings} />
        </>}
      </> : success ? <div role="status" className="page-entry-success"><strong>{success.label}</strong>
        {success.phase ? <button className="text-button" onClick={() => { onClose(); onOpenGameFlow?.(success.phase!, success.stepId); }}>在流程蓝图中查看</button> : <button className="text-button" onClick={() => locate({ ...success, componentId: undefined, storyNodeId: undefined })}>查看入口蓝图</button>}
      </div> : <>
        <p className="muted">{page?.template ? '只改页面外观时，保存即可，无需额外设置。' : entries.length ? '这里列出了会打开此页的剧情、按钮和流程。点击可跳到对应位置。' : !openProblem && '添加入口，选择玩家何时看到这个页面。'}</p>
        {openProblem && <p role="status" className="muted">{openProblem}</p>}
      </>}
      {!adding && <>
        <details className="page-connection-usage" open><summary>打开位置 · {entries.length}</summary>{entries.length ? usageList(entries) : <p className="muted">{references.some(use => use.dynamic) ? '此页可能由蓝图运行时选择。' : '暂时没有固定入口。'}</p>}</details>
        {references.length > 0 && <details className="page-connection-usage" open={deleting}><summary>其他引用 · {references.length}</summary><p className="muted">这些引用可能来自其他界面方案或未连接的蓝图。</p>{usageList(references)}</details>}
      </>}
    </div>
    <footer>
      {error && <span role="alert" className="game-flow-error">{error}</span>}
      <div className="spacer" />
      {onDelete ? <><button className="small-button" onClick={onClose}>取消</button><button className="primary" disabled={!!removalProblem} onClick={onDelete}>删除页面</button></>
        : adding ? <><button className="small-button" onClick={showList ? () => { setAdding(false); setError(''); } : onClose}>{showList ? '返回列表' : '取消'}</button><button className="primary" disabled={!page || storyBlocked || needsWait || !!openProblem || !!flowProblem} onClick={connect}>{destination === 'story' ? '插入页面' : destination === 'button' ? '绑定按钮' : '加入流程'}</button></>
        : <>{!openProblem && <button className="small-button" onClick={startAdding}>添加入口</button>}<button className="primary" onClick={onClose}>完成</button></>}
    </footer>
  </dialog>, document.body);
}

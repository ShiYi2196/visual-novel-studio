import { cloneData } from "../core/project-mutation";
import {
  ChevronRight,
  MessageSquare,
  MoreHorizontal,
  PencilLine,
  Plus,
} from "lucide-react";
import {
  makeId,
  type NodeKind,
  type Project,
  type StoryNode,
  type StoryLine,
} from "../core/model";
import { formatCondition, nodeNames, type Commit } from "./editor";
import { Empty } from "./components";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { copyStoryModule, createStoryModule, insertStoryModule, removeStoryModule, type ModuleKind, type ModulePlacement } from '../core/story-modules';
import { LineEffects } from './LineEffects';
import { Inspector } from './Inspector';
import type { AssetUrl } from './StageEditor';
import { editorPalette, readEditorTheme } from './editor-theme';
import { isStandaloneNode } from '../core/standalone-performance';
import type { PerformanceTarget } from '../core/performance-workspace';
import { sameScriptRowContext } from '../core/script-row-context';
import { ScriptLine, type ScriptTextSelection } from './ScriptLine';
import { useStableCallbacks } from './useStableCallbacks';
import { scriptModuleExitIndex, type ScriptModuleExit } from '../core/script-module-exits';
import { storyTransitionPorts } from '../core/flow-transitions';
import { storyConnectionTargets } from '../core/story-connection-edit';
import { ScriptModuleConnection } from './ScriptModuleConnection';
import './script-module-connections.css';
import './story-authoring-controls.css';

function AddStoryNode({ addNode }: { addNode: (kind: NodeKind) => void }) {
  return <select aria-label="添加剧情节点" value="" onChange={event => { if (event.target.value) addNode(event.target.value as NodeKind); }}>
    <option value="">更多情节…</option>
    {(['choice', 'condition', 'set', 'call', 'return', 'interaction', 'end'] as const).map(kind => <option key={kind} value={kind}>{nodeNames[kind]}</option>)}
    <optgroup label="更多流程"><option value="jump">独立跳转</option></optgroup>
  </select>;
}

export function ScriptEditorActions({ project, sceneId, addNode }: { project: Project; sceneId: string; addNode: (kind: NodeKind) => void }) {
  const count = useMemo(() => {
    let total = 0;
    for (const node of project.nodes) if (node.sceneId === sceneId && node.kind === 'passage') for (const line of node.lines) if (!line.silent) total++;
    return total;
  }, [project.nodes, sceneId]);
  return <div className="story-module-actions"><span className="muted module-line-count">{count} 行对白</span><button type="button" className="small-button" title="添加段落" onClick={() => addNode('passage')}><Plus size={15} />段落</button><AddStoryNode addNode={addNode} /></div>;
}

export function ScriptEditor({
  project,
  sceneId,
  selectedNodeId,
  selectedLineId,
  revealRequest,
  commit,
  playbackCommit,
  select,
  addNode,
  modeControls,
  embedded = false,
  assetUrl,
  openBlueprint,
  openPerformance,
}: {
  project: Project;
  sceneId: string;
  selectedNodeId?: string;
  selectedLineId?: string;
  /** Directory requests also reveal a destination that is already selected. */
  revealRequest?: number;
  commit: Commit;
  playbackCommit?: Commit;
  select: (nodeId: string, lineId?: string) => void;
  addNode: (kind: NodeKind) => void;
  modeControls?: ReactNode;
  embedded?: boolean;
  assetUrl: AssetUrl;
  openBlueprint?: (id: string) => void;
  openPerformance?: (target: PerformanceTarget) => void;
}) {
  const nodes = useMemo(() => project.nodes.filter(node => node.sceneId === sceneId), [project.nodes, sceneId]);
  const nodesById = useMemo(() => new Map(project.nodes.map(node => [node.id, node])), [project.nodes]);
  const [properties, setProperties] = useState<string>();
  const [activeTarget, setActiveTarget] = useState<string>();
  const [textSelection, setTextSelection] = useState<ScriptTextSelection>();
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set());
  const toggleLine = (id: string) => setOpenLines(current => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const renameTrigger = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const menuPanel = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId?: string; lineId?: string; problem?: string }>();
  const [clipboard, setClipboard] = useState<StoryNode>();
  const [lineClipboard, setLineClipboard] = useState<StoryLine>();
  const localSelection = useRef<{ projectId: string; nodeId: string; lineId: string; request?: number } | undefined>(undefined);
  const revealFrame = useRef<number | undefined>(undefined);
  const activateLine = (nodeId: string, lineId: string) => {
    // A click or native focus already reached this row. Revealing its complete
    // (possibly very tall) settings again forces layout and moves the viewport.
    if (revealFrame.current !== undefined) cancelAnimationFrame(revealFrame.current);
    revealFrame.current = undefined;
    localSelection.current = nodeId !== selectedNodeId || lineId !== selectedLineId ? { projectId: project.id, nodeId, lineId, request: revealRequest } : undefined;
    select(nodeId, lineId);
  };
  const rowContext = useRef(project);
  if (!sameScriptRowContext(rowContext.current, project)) rowContext.current = project;
  const moduleContext = rowContext.current;
  const exits = useMemo(() => scriptModuleExitIndex(moduleContext), [moduleContext]);
  const hasActiveTarget = activeTarget !== undefined;
  const targetOptions = useMemo(() => hasActiveTarget ? storyConnectionTargets(moduleContext) : [], [moduleContext, hasActiveTarget]);
  const selectedCardId = selectedNodeId && (exits.passageIdByInlineJumpId.get(selectedNodeId) ?? selectedNodeId);
  const inspectModule = (id: string, toggle = true) => {
    const cardId = exits.passageIdByInlineJumpId.get(id) ?? id;
    setCollapsed(current => { if (!current.has(cardId)) return current; const next = new Set(current); next.delete(cardId); return next; });
    setProperties(current => toggle && current === id ? undefined : id);
  };
  const handlers = useStableCallbacks({
    getProject: () => project, commit, playbackCommit: playbackCommit ?? commit, assetUrl, select, activate: activateLine,
    openBlueprint: (id: string) => openBlueprint?.(id),
    openPerformance: (target: PerformanceTarget) => openPerformance?.(target),
    focus: (nodeId: string, lineId: string) => { activateLine(nodeId, lineId); setTextSelection(current => current?.lineId === lineId ? current : undefined); },
    toggle: (nodeId: string, lineId: string) => { activateLine(nodeId, lineId); toggleLine(lineId); },
    contextMenu: (nodeId: string, lineId: string, x: number, y: number) => { menuTrigger.current = null; setMenu({ nodeId, lineId, x, y }); },
    selectText: (lineId: string, start: number, end: number) => {
      setTextSelection(current => end <= start ? undefined : current?.lineId === lineId && current.start === start && current.end === end ? current : { lineId, start, end });
      if (end > start) setOpenLines(current => current.has(lineId) ? current : new Set(current).add(lineId));
    },
  });
  useEffect(() => { setCollapsed(new Set()); setOpenLines(new Set()); setTextSelection(undefined); setClipboard(undefined); setLineClipboard(undefined); setMenu(undefined); setProperties(undefined); setActiveTarget(undefined); }, [project.id]);
  useEffect(() => { setActiveTarget(undefined); setProperties(undefined); setRenaming(undefined); setMenu(undefined); }, [project.id, sceneId]);
  useLayoutEffect(() => {
    if (menu && menuTrigger.current) menuPanel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => { if (!(event.target as Element).closest('.module-context-menu, [data-module-menu-trigger]')) setMenu(undefined); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.isComposing) { setMenu(undefined); menuTrigger.current?.focus(); } };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [menu]);
  const toggle = (id: string) => setCollapsed(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const finishRename = (apply: boolean, restoreFocus = true) => {
    if (!renaming) return;
    const name = renaming.name.trim();
    const oldName = nodesById.get(renaming.id)?.name;
    if (apply && !name) return;
    if (apply && oldName !== undefined && name !== oldName) {
      if (commit('重命名模块', draft => { const node = draft.nodes.find(node => node.id === renaming.id); if (node) node.name = name; }) === false) return;
    }
    setRenaming(undefined);
    if (restoreFocus) renameTrigger.current?.focus();
  };
  const insert = (kind: ModuleKind | 'paste', placement: ModulePlacement, anchorId = menu?.nodeId) => {
    if (kind === 'paste' && !clipboard) return;
    const node = kind === 'paste' ? copyStoryModule(clipboard!) : createStoryModule(kind, sceneId);
    commit(kind === 'paste' ? '粘贴模块' : '添加模块', draft => { insertStoryModule(draft, node, sceneId, anchorId, placement); });
    select(node.id); setMenu(undefined);
  };
  const insertLine = (placement: ModulePlacement, paste = false) => {
    if (!menu?.nodeId || !menu.lineId || paste && !lineClipboard) return;
    const { nodeId, lineId } = menu;
    const line: StoryLine = { ...(paste ? cloneData(lineClipboard!) : { text: '', actions: [] }), id: makeId('line') };
    commit(paste ? '粘贴台词' : '插入台词', draft => {
      const node = draft.nodes.find(node => node.id === nodeId);
      if (node?.kind === 'passage') node.lines.splice(node.lines.findIndex(line => line.id === lineId) + (placement === 'below' ? 1 : 0), 0, line);
    });
    select(nodeId, line.id); setMenu(undefined);
  };
  const menuNode = project.nodes.find(node => node.id === menu?.nodeId);
  const removeModule = (node: StoryNode, cut: boolean) => {
    try {
      let removed = false;
      if (commit(cut ? '剪切模块' : '删除模块', draft => { removed = removeStoryModule(draft, node.id); }) === false) return;
      if (cut && removed) setClipboard(cloneData(node));
      setMenu(undefined);
    } catch (error) {
      setMenu(current => current && { ...current, problem: error instanceof Error ? error.message : String(error) });
    }
  };
  const menuLine = menuNode?.kind === 'passage' ? menuNode.lines.find(line => line.id === menu?.lineId) : undefined;
  const [palette, setPalette] = useState(() => editorPalette(readEditorTheme()));
  useEffect(() => {
    const refresh = () => setPalette(editorPalette(readEditorTheme()));
    window.addEventListener('editor-theme-change', refresh);
    return () => window.removeEventListener('editor-theme-change', refresh);
  }, []);
  useLayoutEffect(() => {
    const local = localSelection.current;
    localSelection.current = undefined;
    if (local && local.projectId === project.id && local.nodeId === selectedNodeId && local.lineId === selectedLineId && local.request === revealRequest) return;
    if (selectedCardId) setCollapsed(current => {
      if (!current.has(selectedCardId)) return current;
      const next = new Set(current); next.delete(selectedCardId); return next;
    });
    // Directory navigation and newly inserted/copied rows still reveal their
    // destination, after React has committed its layout for this selection.
    revealFrame.current = requestAnimationFrame(() => {
      revealFrame.current = undefined;
      const section = selectedCardId ? document.getElementById(`node-${selectedCardId}`) : undefined;
      const target = (selectedLineId ? document.getElementById(`line-${selectedLineId}`) : undefined)
        ?? (selectedCardId !== selectedNodeId && selectedNodeId ? document.getElementById(`node-${selectedNodeId}`) : undefined)
        ?? section?.querySelector('.passage-heading-row') ?? section;
      target?.scrollIntoView({ block: 'nearest' });
    });
    return () => {
      if (revealFrame.current !== undefined) cancelAnimationFrame(revealFrame.current);
      revealFrame.current = undefined;
    };
  }, [project.id, selectedNodeId, selectedCardId, selectedLineId, sceneId, revealRequest]);
  return (
    <div className="script-workspace story-module-workspace">
      {!embedded && <div className="workspace-toolbar">
        {modeControls ?? <span>
          <MessageSquare size={16} />
          {project.scenes.find((s) => s.id === sceneId)?.name ?? "剧本"}
        </span>}
        <span className="muted">
          {nodes.reduce(
            (n, node) => n + (node.kind === "passage" ? node.lines.filter(line => !line.silent).length : 0),
            0,
          )}{" "}
          行
        </span>
        <div className="spacer" />
        <button className="small-button" onClick={() => addNode("passage")}>
          <Plus size={15} />
          段落
        </button>
        <AddStoryNode addNode={addNode} />
      </div>}
      <div className="script-scroll">
        {!nodes.length && (
          <Empty title="这个场景尚无剧情">
            <button className="primary" onClick={() => addNode("passage")}>
              <Plus size={16} />
              创建第一段
            </button>
          </Empty>
        )}
        {nodes.filter(node => !exits.passageIdByInlineJumpId.has(node.id)).map(node => {
          const inlineJump = exits.inlineJumpByPassageId.get(node.id);
          const source = inlineJump ?? node;
          const passage = node.kind === 'passage' && !isStandaloneNode(node) ? node : undefined;
          const exit: ScriptModuleExit | undefined = source.kind === 'jump'
            ? { sourceId: source.id, port: 'target', ...(inlineJump && { passageId: node.id }) }
            : passage && storyTransitionPorts(node, project).some(output => output.port === 'next') ? { sourceId: node.id, port: 'next' } : undefined;
          const targetId = source.kind === 'jump' ? source.target : source.kind === 'passage' ? source.next : undefined;
          const propertyNode = properties === node.id ? node : properties === inlineJump?.id ? inlineJump : undefined;
          return (
          <section
            key={node.id}
            id={`node-${node.id}`}
            className={`passage-section ${node.textHeading === false ? 'implicit-passage' : ''} ${node.id === selectedCardId ? "active" : ""}`}
            data-node-kind={isStandaloneNode(node) ? 'standalone' : node.kind}
            onContextMenu={event => {
              if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .script-module-inline-content, .script-module-connection')) return;
              event.preventDefault(); menuTrigger.current = null; setMenu({ x: event.clientX, y: event.clientY, nodeId: node.id });
            }}
          >
            {(node.textHeading !== false || isStandaloneNode(node) || node.kind !== 'passage' || collapsed.has(node.id) || renaming?.id === node.id) && <div className="passage-heading-row"><button type="button" className="module-fold-toggle" aria-label={collapsed.has(node.id) ? '展开模块' : '收起模块'} aria-expanded={!collapsed.has(node.id)} onClick={() => toggle(node.id)}><ChevronRight size={15} style={{ transform: collapsed.has(node.id) ? undefined : 'rotate(90deg)' }} /></button>{renaming?.id === node.id ? <input autoFocus className="module-name-input" aria-label="模块名称" value={renaming.name} maxLength={120} onChange={event => setRenaming({ ...renaming, name: event.target.value })} onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishRename(event.key === 'Enter'); }
            }} /> : <button
              className="passage-header"
              title="双击修改模块名称"
              onDoubleClick={() => setRenaming({ id: node.id, name: node.name })}
              onClick={() =>
                select(
                  node.id,
                  node.kind === "passage" ? node.lines[0]?.id : undefined,
                )
              }
            >
              <strong>{node.textHeading === false && !isStandaloneNode(node) ? nodeNames[node.kind] : node.name}</strong>
            </button>}
              {renaming?.id === node.id ? <>
                <button type="button" className="small-button" onClick={() => finishRename(true)} disabled={!renaming.name.trim()}>确定</button>
                <button type="button" className="small-button" onClick={() => finishRename(false)}>取消</button>
              </> : node.id === selectedCardId && <button type="button" className="icon-button" aria-label="重命名模块" title="重命名模块" onClick={() => setRenaming({ id: node.id, name: node.name })}><PencilLine size={14} /></button>}
              <button type="button" className="icon-button" ref={renaming?.id === node.id ? renameTrigger : undefined} data-module-menu-trigger aria-label="模块操作" title="模块操作" aria-haspopup="menu" aria-expanded={menu?.nodeId === node.id && !menu?.lineId} onClick={event => {
                const bounds = event.currentTarget.getBoundingClientRect();
                menuTrigger.current = event.currentTarget;
                setMenu(menu?.nodeId === node.id && !menu?.lineId ? undefined : { x: bounds.left, y: bounds.bottom, nodeId: node.id });
              }}><MoreHorizontal size={15} /></button>
            </div>}
            {!collapsed.has(node.id) && <div className="module-body">
            {isStandaloneNode(node) ? <div className="standalone-node-card">
              <LineEffects project={project} nodeId={node.id} line={node.lines[0]} number={1} commit={commit} playbackCommit={playbackCommit} assetUrl={assetUrl} select={() => select(node.id, node.lines[0].id)} openBlueprint={openBlueprint} openPerformance={openPerformance} autoExpand />
            </div> : node.kind === "passage" ? (
              <div className="story-lines">
                {node.lines.map((line, lineIndex) => <ScriptLine key={line.id}
                  context={rowContext.current} getProject={handlers.getProject}
                  nodeId={node.id} line={line} index={lineIndex} lineCount={node.lines.length}
                  selected={node.id === selectedNodeId && line.id === selectedLineId}
                  expanded={openLines.has(line.id)} textSelection={textSelection?.lineId === line.id ? textSelection : undefined}
                  palette={palette} commit={handlers.commit} playbackCommit={handlers.playbackCommit}
                  assetUrl={handlers.assetUrl} select={handlers.select} activate={handlers.activate} focus={handlers.focus}
                  toggle={handlers.toggle} selectText={handlers.selectText} contextMenu={handlers.contextMenu}
                  openBlueprint={openBlueprint ? handlers.openBlueprint : undefined}
                  openPerformance={openPerformance ? handlers.openPerformance : undefined}
                />)}
                <button
                  className="add-line"
                  onClick={() => {
                    const id = makeId("line");
                    commit("添加对白", (p) => {
                      const n = p.nodes.find((n) => n.id === node.id);
                      if (n?.kind === "passage")
                        n.lines.push({ id, text: "", actions: [] });
                    });
                    select(node.id, id);
                  }}
                >
                  <Plus size={15} />
                  添加对白
                </button>
              </div>
            ) : node.kind !== 'jump' ? (
              <button className="node-summary" aria-expanded={properties === node.id} onClick={() => { select(node.id); inspectModule(node.id); }}>
                {summary(project, node)}
              </button>
            ) : null}
            {exit && <ScriptModuleConnection key={`${source.id}:${exit.port}`} project={project} source={source} passage={passage} target={targetId ? nodesById.get(targetId) : undefined}
              exit={exit} active={activeTarget === source.id} options={activeTarget === source.id ? targetOptions : []} activate={() => setActiveTarget(source.id)}
              commit={commit} select={select} inspect={() => inspectModule(source.id)} />}
            {passage && !exit && <div className="script-module-finished">段内演出结束后返回标题界面；后续连接不执行。</div>}
            {propertyNode && <div className="script-module-inline-content" role="region" aria-label={`模块内容：${propertyNode.name}`} data-module-inline-inspector={propertyNode.id} onContextMenu={event => event.stopPropagation()}>
              <div className="script-module-inline-heading"><strong>{propertyNode.name}</strong><button type="button" className="small-button" onClick={() => setProperties(undefined)}>收起设置</button></div>
              <Inspector project={project} nodeId={propertyNode.id} view="script" projectSettings={false} hideDialogue commit={commit} assetUrl={assetUrl} selectNode={select} selectResource={() => {}} />
            </div>}
            </div>}
          </section>
        ); })}
        <button type="button" className="add-module" aria-haspopup="menu" data-module-menu-trigger onClick={event => { const bounds = event.currentTarget.getBoundingClientRect(); menuTrigger.current = event.currentTarget; setMenu(menu && !menu.nodeId ? undefined : { x: bounds.left, y: bounds.bottom }); }}><Plus size={16} />添加模块</button>
      </div>
      {menu && createPortal(<div ref={menuPanel} className="performance-context-menu module-context-menu" role="menu" aria-label={menuLine ? '台词菜单' : '模块菜单'} style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 255)), top: Math.max(8, Math.min(menu.y, window.innerHeight - 480)) }} onKeyDown={event => {
        if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        if (!buttons.length) return;
        const selected = buttons.findIndex(button => button === globalThis.document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (selected + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        event.preventDefault(); event.stopPropagation(); buttons[next].focus();
      }}>
        {menuLine ? <>
          <button role="menuitem" onClick={() => insertLine('above')}>在上方插入新台词</button><button role="menuitem" onClick={() => insertLine('below')}>在下方插入新台词</button><hr />
          <button role="menuitem" onClick={() => { setLineClipboard(cloneData(menuLine)); setMenu(undefined); }}>复制台词</button>
          <button role="menuitem" onClick={() => { setLineClipboard(cloneData(menuLine)); commit('剪切台词', draft => { const node = draft.nodes.find(node => node.id === menuNode!.id); if (node?.kind === 'passage') node.lines = node.lines.filter(line => line.id !== menuLine.id); }); setMenu(undefined); }}>剪切台词</button>
          <button role="menuitem" disabled={!lineClipboard} onClick={() => insertLine('above', true)}>粘贴到台词上方</button><button role="menuitem" disabled={!lineClipboard} onClick={() => insertLine('below', true)}>粘贴到台词下方</button>
          <button role="menuitem" onClick={() => { commit('删除台词', draft => { const node = draft.nodes.find(node => node.id === menuNode!.id); if (node?.kind === 'passage') node.lines = node.lines.filter(line => line.id !== menuLine.id); }); setMenu(undefined); }}>删除台词</button>
        </> : <>
          {menuNode && <>
            <button role="menuitem" onClick={() => { setRenaming({ id: menuNode.id, name: menuNode.name }); setMenu(undefined); }}>重命名</button>
            <button role="menuitem" onClick={() => { toggle(menuNode.id); setMenu(undefined); }}>{collapsed.has(menuNode.id) ? '展开模块' : '收起模块'}</button>
            <button role="menuitem" disabled={menuNode.kind === 'start'} onClick={() => { setClipboard(cloneData(menuNode)); setMenu(undefined); }}>复制模块</button>
            <button role="menuitem" disabled={menuNode.kind === 'start'} onClick={() => removeModule(menuNode, true)}>剪切模块</button>
            <button role="menuitem" disabled={menuNode.kind === 'start'} onClick={() => removeModule(menuNode, false)}>删除模块</button>
            {menu.problem && <p className="field-hint" role="alert">{menu.problem}</p>}<hr />
            {menuNode.kind !== 'passage' && menuNode.kind !== 'start' && <button role="menuitem" onClick={() => { inspectModule(menuNode.id, false); setMenu(undefined); }}>编辑内容</button>}
          </>}
          {(menuNode ? ['above', 'below'] as const : ['below'] as const).map(placement => <div key={placement}>
            <button role="menuitem" onClick={() => insert('dialogue', placement)}>{menuNode ? placement === 'above' ? '在上方添加' : '在下方添加' : '添加'}剧情模块</button>
            <button role="menuitem" onClick={() => insert('standalone', placement)}>{menuNode ? placement === 'above' ? '在上方添加' : '在下方添加' : '添加'}独立演出模块</button>
            <button role="menuitem" disabled={!clipboard} onClick={() => insert('paste', placement)}>{menuNode ? placement === 'above' ? '粘贴到模块上方' : '粘贴到模块下方' : '粘贴模块'}</button>
          </div>)}
        </>}
      </div>, document.body)}
    </div>
  );
}

function summary(project: Project, node: StoryNode) {
  if (node.kind === 'chapterTitle') return <><p>{node.title}</p>{node.subtitle && <p className="muted">{node.subtitle}</p>}<span className="muted">章节演出 · {node.duration} 秒{node.soundId ? ' · ' + (project.assets.find(asset => asset.id === node.soundId)?.name ?? '章节音效') : ''}</span></>;
  if (node.kind === "interaction") return <>
    <p>{node.prompt || "点击互动"}</p>
    {node.hotspots.map((hotspot, index) => <span className="choice-summary" key={hotspot.id}><b>{index + 1}</b>{hotspot.name || `区域 ${index + 1}`}<ChevronRight size={13} /><span className="muted">{project.nodes.find(target => target.id === hotspot.target)?.name ?? "未连接"}</span></span>)}
    <span className="muted">{node.timeoutSeconds > 0 ? `${node.timeoutSeconds} 秒后超时` : "不限时"} · {node.showHints ? "显示区域提示" : "隐藏区域提示"}</span>
  </>;
  if (node.kind === "minigame") {
    const preset = node.template === 'preset' ? project.gamePresets?.find(item => item.id === node.presetId) : undefined;
    const common = preset?.scene && node.success === node.failure && node.success === node.cancel && !Object.keys(node.transitions ?? {}).length;
    return <>
      <p>{node.template === 'preset' ? preset?.name ?? '未选择玩法预设' : node.title || (node.template === "password" ? "密码锁" : node.template === "custom" ? "自定义小游戏" : "限时点击")}</p>
      <p>{node.template === 'preset' ? preset?.scene ? '场景交互' : '调用玩法预设' : node.template === "password" ? `密码锁 · ${node.attempts} 次尝试` : node.template === "custom" ? "自定义 UI · 蓝图或脚本" : `${node.timeLimit} 秒内点击 ${node.targetClicks} 次`}</p>
      {(common ? [['success', '结束后']] as const : [['success', '成功'], ['failure', '失败'], ['cancel', '取消']] as const).map(([port, label]) => <span className="choice-summary" key={port}>{label}<ChevronRight size={13} /><span className="muted">{project.nodes.find(target => target.id === node[port])?.name ?? "未连接"}</span></span>)}
    </>;
  }
  if (node.kind === "choice")
    return (
      <>
        <p>{node.prompt || "玩家选择"}</p>
        {node.choices.map((c, i) => (
          <span key={c.id} className="choice-summary">
            <b>{i + 1}</b>
            {c.text}
            <ChevronRight size={13} />
            <span className="muted">
              {project.nodes.find((n) => n.id === c.target)?.name ?? "未连接"}
            </span>
          </span>
        ))}
      </>
    );
  if (node.kind === "condition")
    return formatCondition(project, node.condition);
  if (node.kind === "set")
    return `${project.variables.find((v) => v.id === node.variableId)?.name ?? "未选择状态"} ${node.operation === "add" ? "增加" : "设为"} ${String(node.value)}`;
  if (node.kind === "end") return "返回标题界面";
  if (node.kind === "return") return "返回调用处";
  const target =
    node.kind === "jump" || node.kind === "call"
      ? node.target
      : "next" in node
        ? node.next
        : undefined;
  return target
    ? `前往 ${project.nodes.find((n) => n.id === target)?.name ?? "缺失的节点"}`
    : "尚未连接";
}

import { useEffect, useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { useReactFlow } from '@xyflow/react';
import type { BlueprintGraph, Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { computeBlueprintAlignment, type BlueprintAlignOperation, type BlueprintNodeBounds } from '../core/blueprint-align';
import { duplicateBlueprintSelection, type BlueprintDuplicateResult } from '../core/blueprint-duplicate';
import type { BlueprintNodeType } from '../core/blueprint';
import type { Commit } from './editor';
import type { BlueprintFlowNode } from './BlueprintGraphNode';
import type { BlueprintDebugController } from './BlueprintDebugContext';
import { canHandleBlueprintCanvasShortcut, createBlueprintChordState, isBlueprintBlankCanvasTarget } from './blueprint-chord-shortcuts';
import { useStableCallbacks } from './useStableCallbacks';

interface BlueprintCanvasCommandOptions {
  project: Project;
  graph?: BlueprintGraph;
  canvas: RefObject<HTMLDivElement | null>;
  commitCanvas: (label: string, edit: Parameters<Commit>[1], options?: Parameters<Commit>[2]) => boolean;
  selectedLinkIds: ReadonlySet<string>;
  primaryNodeId?: string;
  disabled?: boolean;
  popupOpen: boolean;
  debug?: BlueprintDebugController;
  notify(message: string): void;
  selectNodes(nodeIds: readonly string[]): void;
  addChordNode(type: BlueprintNodeType, position: { x: number; y: number }): void;
}
const alignLabels: Record<BlueprintAlignOperation, string> = {
  alignLeft: '左对齐蓝图节点', alignCenterX: '水平居中蓝图节点', alignRight: '右对齐蓝图节点',
  alignTop: '顶对齐蓝图节点', alignMiddleY: '垂直居中蓝图节点', alignBottom: '底对齐蓝图节点',
  distributeHorizontal: '水平等距分布蓝图节点', distributeVertical: '垂直等距分布蓝图节点', straightenConnections: '拉直蓝图连线',
};

/** Authoring commands stay outside the graph component; each edit is one undo step. */
export function useBlueprintCanvasCommands(options: BlueprintCanvasCommandOptions) {
  const { project, graph, canvas, selectedLinkIds, popupOpen } = options;
  const flow = useReactFlow<BlueprintFlowNode>();
  const chord = useRef(createBlueprintChordState()), composing = useRef(false);
  const pointer = useRef<{ graphId?: string; x: number; y: number; blank: boolean } | undefined>(undefined);
  const selected = flow.getNodes().filter(node => node.selected).map(node => node.id), selectedSet = new Set(selected);
  const canStraighten = !!graph && (!!selectedLinkIds.size || graph.links.some(link => selectedSet.has(link.fromNodeId) && selectedSet.has(link.toNodeId)));
  const clearChord = () => { chord.current.clear(); pointer.current = undefined; };
  const editable = () => !!options.graph && !options.graph.native && !options.graph.script && !options.disabled && !!canvas.current?.getClientRects().length;
  const targetGraph = (draft: Project) => {
    const target = projectGraphs(draft).find(item => item.id === options.graph?.id);
    if (!target || target.native || target.script) throw new Error('当前蓝图已变化，请重新打开后操作。');
    return target;
  };
  const measure = () => {
    const bounds = new Map<string, BlueprintNodeBounds>(), pinOffsets = new Map<string, number>();
    const zoom = flow.getZoom();
    if (!Number.isFinite(zoom) || zoom <= 0 || !options.graph) return { bounds, pinOffsets };
    const elements = new Map(Array.from(canvas.current?.querySelectorAll<HTMLElement>('.react-flow__node[data-id]') ?? []).map(element => [element.dataset.id!, element]));
    const measured = new Map(flow.getNodes().map(node => [node.id, node.measured]));
    for (const node of options.graph.nodes) {
      const element = elements.get(node.id), box = element?.getBoundingClientRect(), size = measured.get(node.id);
      const width = box && box.width > 0 ? box.width / zoom : size?.width;
      const height = box && box.height > 0 ? box.height / zoom : size?.height;
      if (width !== undefined && height !== undefined && Number.isFinite(width) && Number.isFinite(height)) bounds.set(node.id, { x: node.x, y: node.y, width, height });
      if (!element || !box) continue;
      for (const pin of element.querySelectorAll<HTMLElement>('[data-pin-id]')) {
        const handle = pin.querySelector<HTMLElement>('.react-flow__handle');
        if (!handle) continue; // Collapsed/virtualized pins fall back to the node center in Core.
        const port = handle.getBoundingClientRect(), y = (port.top + port.height / 2 - box.top) / zoom;
        if (Number.isFinite(y)) pinOffsets.set(node.id + ':' + pin.dataset.pinId, y);
      }
    }
    return { bounds, pinOffsets };
  };
  const actions = useStableCallbacks({
    clearChord,
    align: (operation: BlueprintAlignOperation) => {
      if (!editable() || !options.graph) return;
      const nodeIds = flow.getNodes().filter(node => node.selected).map(node => node.id);
      const { bounds, pinOffsets } = measure();
      const result = computeBlueprintAlignment(options.graph, { nodeIds, linkIds: [...options.selectedLinkIds] }, operation, bounds, pinOffsets);
      if (!result.changed) { options.notify(result.reason ?? '节点已在目标位置，未产生新的撤销记录。'); return; }
      const accepted = options.commitCanvas(alignLabels[operation], draft => {
        const target = targetGraph(draft);
        for (const node of target.nodes) { const point = result.positions.get(node.id); if (point) { node.x = point.x; node.y = point.y; } }
      }, { separate: true });
      if (accepted) options.notify(operation === 'straightenConnections' ? '连线已拉直，可一次撤销。' : '节点排列已更新，可一次撤销。');
    },
    duplicate: (nodeIds?: readonly string[]) => {
      if (!editable() || !options.graph) return;
      const ids = nodeIds ?? flow.getNodes().filter(node => node.selected).map(node => node.id);
      if (!ids.length) { options.notify('请先选中要复制的节点。'); return; }
      let result: BlueprintDuplicateResult | undefined;
      const accepted = options.commitCanvas('复制所选蓝图节点', draft => { result = duplicateBlueprintSelection(targetGraph(draft), ids); }, { separate: true });
      if (!accepted || !result) return;
      options.selectNodes(result.nodeIds); canvas.current?.focus({ preventScroll: true });
      const omitted = [result.omittedEvent ? '事件入口' : '', result.omittedRouteCount ? `${result.omittedRouteCount} 个页面功能接线` : ''].filter(Boolean);
      options.notify(`已复制 ${result.nodeIds.length} 个节点与 ${result.linkIds.length} 条内部连线，可一次撤销。${omitted.length ? '未复制：' + omitted.join('、') + '。' : ''}`);
    },
    toggleBreakpoint: async (nodeId = options.primaryNodeId) => {
      if (!options.graph || !nodeId) { options.notify('请先选中要设置断点的执行节点。'); return; }
      if (!options.debug) { options.notify('此编辑器暂未连接试玩断点控制。'); return; }
      if (options.debug.waiting) { options.notify('等待游戏确认上一条调试命令，请稍后再试。'); return; }
      try { const result = await options.debug.toggleBreakpoint(options.graph.id, nodeId); options.notify(result.message ?? (result.ok ? '本机断点已更新。' : '断点未改变。')); }
      catch (error) { options.notify(error instanceof Error ? error.message : String(error)); }
    },
    onPointerDownCapture: (event: PointerEvent<HTMLDivElement>) => {
      pointer.current = { graphId: options.graph?.id, x: event.clientX, y: event.clientY, blank: event.button === 0 && isBlueprintBlankCanvasTarget(canvas.current, event.target) };
    },
    onPaneClick: (event: MouseEvent | globalThis.MouseEvent): boolean => {
      const origin = pointer.current; pointer.current = undefined;
      if (composing.current || options.popupOpen || !editable() || !origin?.blank || origin.graphId !== options.graph?.id || Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 5) return false;
      const type = chord.current.consumeChord(event, canvas.current);
      if (!type) return false;
      event.preventDefault();
      options.addChordNode(type, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
      return true;
    },
  });
  const keyboard = useStableCallbacks({
    onKeyDown: (event: KeyboardEvent) => {
      if (composing.current || options.popupOpen) { actions.clearChord(); return; }
      chord.current.onKeyDown(event, canvas.current);
      if (!canHandleBlueprintCanvasShortcut(event, canvas.current) || event.repeat) return;
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      if (event.code === 'F9' && plain) { event.preventDefault(); void actions.toggleBreakpoint(); }
      else if (event.code === 'KeyQ' && plain) { event.preventDefault(); actions.align('straightenConnections'); }
      else if (event.code === 'KeyD' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) { event.preventDefault(); actions.duplicate(); }
    },
  });
  useLayoutEffect(() => { actions.clearChord(); composing.current = false; }, [project.id, graph?.id, graph?.uiInstanceId, actions]);
  useLayoutEffect(() => { if (popupOpen) actions.clearChord(); }, [popupOpen, actions]);
  useEffect(() => {
    const keyup = (event: KeyboardEvent) => chord.current.onKeyUp(event);
    const compositionStart = () => { composing.current = true; actions.clearChord(); };
    const compositionEnd = () => { composing.current = false; actions.clearChord(); };
    const beforeToggle = (event: Event) => { if ((event as ToggleEvent).newState === 'open') actions.clearChord(); };
    const focus = (event: FocusEvent) => { if (!canHandleBlueprintCanvasShortcut(event, canvas.current)) actions.clearChord(); };
    window.addEventListener('keydown', keyboard.onKeyDown); window.addEventListener('keyup', keyup); window.addEventListener('blur', actions.clearChord);
    document.addEventListener('visibilitychange', actions.clearChord); document.addEventListener('beforetoggle', beforeToggle, true);
    document.addEventListener('compositionstart', compositionStart, true); document.addEventListener('compositionend', compositionEnd, true); document.addEventListener('focusin', focus, true);
    return () => {
      window.removeEventListener('keydown', keyboard.onKeyDown); window.removeEventListener('keyup', keyup); window.removeEventListener('blur', actions.clearChord);
      document.removeEventListener('visibilitychange', actions.clearChord); document.removeEventListener('beforetoggle', beforeToggle, true);
      document.removeEventListener('compositionstart', compositionStart, true); document.removeEventListener('compositionend', compositionEnd, true); document.removeEventListener('focusin', focus, true);
      actions.clearChord(); composing.current = false;
    };
  }, [actions, keyboard, canvas]);
  return { ...actions, canStraighten };
}

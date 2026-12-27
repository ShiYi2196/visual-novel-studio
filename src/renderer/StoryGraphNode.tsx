import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Handle, Position, useReactFlow, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { ArrowRight, ArrowDownRight, GitBranch, MessageSquare, Clapperboard, ChevronDown, ChevronRight, Compass, ExternalLink, MousePointer2, Gamepad2 } from 'lucide-react';
import { targets, type Project, type StoryNode } from '../core/model';
import { formatCondition, nodeNames, type Commit } from './editor';
import { StoryPassageText } from './StoryPassageText';
import { isStandaloneNode, standaloneChapter } from '../core/standalone-performance';
import { storyNodeReturnsTitle, storyPortLabel } from '../core/story-graph';
import { defaultStoryPassageCardSize, resizeStoryPassageCard, type StoryPassageCardSize } from '../core/story-passage-card';
import { sameStoryNodeProject } from './story-canvas-state';

const resizeArrows: Partial<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
export type StoryFlowNode = Node<{ story: StoryNode; project: Project; collapsed: boolean; issueCount?: number; toggleCollapse: (id: string) => void; openLinkedNode: (id: string, sourceId?: string) => void; commit?: Commit; selectedLineId?: string; selectLine?: (nodeId: string, lineId?: string) => void; openDetails?: (nodeId: string) => void; passageSize?: StoryPassageCardSize; resizePassageCard?: (id: string, size: StoryPassageCardSize) => void }, "story">;
export const StoryGraphNode = memo(function StoryGraphNode({ id, data, selected }: NodeProps<StoryFlowNode>) {
  const { story: node, project } = data;
  const updateNodeInternals = useUpdateNodeInternals();
  const { getZoom } = useReactFlow();
  const [resizing, setResizing] = useState<StoryPassageCardSize>();
  const drag = useRef<{ pointerId: number; x: number; y: number; zoom: number; origin: StoryPassageCardSize }>(undefined);
  const isPassageCard = node.kind === 'passage' && !!data.commit && !isStandaloneNode(node);
  const canResize = isPassageCard && !data.collapsed && !!data.resizePassageCard;
  const size = resizing ?? data.passageSize ?? defaultStoryPassageCardSize;
  const sizeAt = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    return start?.pointerId === event.pointerId ? resizeStoryPassageCard(start.origin, event.clientX - start.x, event.clientY - start.y, start.zoom) : undefined;
  };
  const ports = storyNodeReturnsTitle(node, project) ? [{ port: "returnTitle", target: undefined }] : node.kind === 'return' ? [{ port: 'returnCall', target: undefined }] : targets(node);
  const portIds = JSON.stringify(ports.map(port => port.port));
  const previousPorts = useRef(portIds);
  useEffect(() => {
    if (previousPorts.current === portIds) return;
    previousPorts.current = portIds; updateNodeInternals(id);
  }, [id, portIds, updateNodeInternals]);
  const detail = node.kind === 'exploration'
    ? (node.exits.length ? node.exits.length + ' 个探索出口' : '持续探索 · 可从暂停菜单退出')
    : isStandaloneNode(node) ? `独立演出 · ${standaloneChapter(node)?.title ?? node.name}` : node.kind === "passage"
      ? (node.lines.find((l) => l.text)?.text ?? "空白段落")
      : node.kind === "condition"
        ? formatCondition(project, node.condition)
        : node.kind === "choice"
          ? node.prompt || `${node.choices.length} 个选项`
          : node.kind === "end"
            ? '返回标题界面'
            : node.kind === "set"
              ? (project.variables.find((v) => v.id === node.variableId)
                  ?.name ?? "未选择状态")
              : node.kind === "interaction"
                ? node.prompt || `${node.hotspots.length} 个互动区域`
                : node.kind === "minigame"
                  ? node.template === 'preset' ? `${project.gamePresets?.find(item => item.id === node.presetId)?.scene ? '场景交互' : '玩法预设'} · ${project.gamePresets?.find(item => item.id === node.presetId)?.name ?? '未选择'}` : `${node.template === "password" ? "密码锁" : node.template === "custom" ? "自定义小游戏" : "限时点击"} · ${node.title}`
                  : nodeNames[node.kind];
  return (
    <div className={`graph-node ${node.kind} ${selected ? "selected" : ""} ${data.collapsed ? "collapsed" : ""} ${isPassageCard ? 'story-editable-passage' : ''}`}
      style={isPassageCard && !data.collapsed ? { width: size.width, height: size.height } : undefined}>
      <Handle type="target" position={Position.Left} id="in" isConnectable={node.kind !== 'start'} />
      <div className="graph-node-title">
        {isStandaloneNode(node) ? <Clapperboard size={15} /> : node.kind === "passage" ? (
          <MessageSquare size={15} />
        ) : node.kind === "interaction" ? (
          <MousePointer2 size={15} />
        ) : node.kind === "exploration" ? (
          <Compass size={15} />
        ) : node.kind === "minigame" ? (
          <Gamepad2 size={15} />
        ) : (
          <GitBranch size={15} />
        )}
        <strong>{node.name}</strong>
        <button className="node-collapse nodrag nopan" title={data.collapsed ? "展开节点" : "折叠节点"} aria-label={data.collapsed ? "展开节点" : "折叠节点"} onClick={event => { event.stopPropagation(); data.toggleCollapse(node.id); }}>{data.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>
      </div>
      <div className="story-node-meta"><span>{nodeNames[node.kind]}</span>{node.id === project.entryId && <span className="entry">故事入口</span>}{!!data.issueCount && <span className="warning">{data.issueCount} 个问题</span>}</div>
      {!data.collapsed && (node.kind === 'passage' && data.commit && !isStandaloneNode(node)
        ? <StoryPassageText project={project} node={node} commit={data.commit} selected={selected} selectedLineId={data.selectedLineId} onSelect={lineId => data.selectLine?.(node.id, lineId)} onOpenDetails={() => data.openDetails?.(node.id)} />
        : <div className="graph-node-detail">{detail}</div>)}
      {ports.map((port, i) => (
        <div className="graph-output" key={port.port}>
          <span>
            {storyPortLabel(node, port.port)}
          </span>
          {port.target && project.nodes.find(target => target.id === port.target)?.sceneId !== node.sceneId && <button className="graph-external nodrag nopan" title={`进入 ${project.nodes.find(target => target.id === port.target)?.name ?? "目标"}`} onClick={event => { event.stopPropagation(); data.openLinkedNode(port.target!, node.id); }}><ExternalLink size={12} /></button>}
          <ArrowRight size={12} />
          <Handle
            type="source"
            position={Position.Right}
            id={port.port}
            isConnectable={!['returnTitle', 'returnCall'].includes(port.port)}
            style={{ top: '50%' }}
          />
        </div>
      ))}
      {canResize && <button type="button" className="story-passage-resize nodrag nopan nokey" aria-label="调整段落卡大小" title="拖动调整大小 · 方向键微调 · 双击恢复默认大小"
        onClick={event => event.stopPropagation()} onDoubleClick={event => { event.stopPropagation(); data.resizePassageCard?.(id, defaultStoryPassageCardSize); }}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault(); event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, zoom: getZoom(), origin: size };
        }} onPointerMove={event => {
          const next = sizeAt(event);
          if (next) setResizing(next);
        }} onPointerUp={event => {
          const next = sizeAt(event);
          if (!next) return;
          drag.current = undefined;
          setResizing(undefined);
          data.resizePassageCard?.(id, next);
        }} onLostPointerCapture={event => {
          if (drag.current?.pointerId !== event.pointerId) return;
          drag.current = undefined;
          setResizing(undefined);
        }} onKeyDown={event => {
          const arrow = resizeArrows[event.key];
          if (!arrow) { if (event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation(); return; }
          event.preventDefault(); event.stopPropagation();
          const step = event.shiftKey ? 32 : 8;
          data.resizePassageCard?.(id, resizeStoryPassageCard(size, arrow[0] * step, arrow[1] * step));
        }}><ArrowDownRight size={14} /></button>}
    </div>
  );
}, (previous, next) => {
  if (previous.selected !== next.selected || previous.id !== next.id) return false;
  const before = previous.data, after = next.data;
  return before === after || before.story === after.story && before.collapsed === after.collapsed && before.issueCount === after.issueCount
    && before.toggleCollapse === after.toggleCollapse && before.openLinkedNode === after.openLinkedNode && before.commit === after.commit
    && before.selectedLineId === after.selectedLineId && before.selectLine === after.selectLine && before.openDetails === after.openDetails
    && before.passageSize === after.passageSize && before.resizePassageCard === after.resizePassageCard
    && sameStoryNodeProject(before.project, after.project, after.story);
});

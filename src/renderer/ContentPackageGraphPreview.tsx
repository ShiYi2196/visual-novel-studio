import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Background, Controls, Handle, Position, ReactFlow, type Node, type NodeProps } from '@xyflow/react';
import { GitBranch, X } from 'lucide-react';
import type { PackageGraphPreview } from '../core/content-package-page-graphs';
import type { BlueprintGraph } from '../core/model';
import { blueprintPinColors } from './BlueprintGraphNode';

type PreviewNode = Node<{ item: BlueprintGraph['nodes'][number] }, 'packageGraph'>;

function PackageGraphNode({ data: { item } }: NodeProps<PreviewNode>) {
  return <div className="content-package-graph-node">
    <strong><GitBranch size={13} />{item.name}</strong>
    {item.pins.map(pin => <div key={pin.direction + ':' + pin.id} className={`content-package-graph-pin ${pin.direction}`}>
      <Handle type={pin.direction === 'input' ? 'target' : 'source'} id={pin.id} position={pin.direction === 'input' ? Position.Left : Position.Right} style={{ background: blueprintPinColors[pin.dataType] }} />
      <span>{pin.name}</span>
    </div>)}
  </div>;
}
const nodeTypes = { packageGraph: PackageGraphNode };

export function ContentPackageGraphPreview({ preview: { graph, packageName, pageNames }, onClose, note }: { preview: PackageGraphPreview; onClose: () => void; note?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current!;
    element.showModal();
    setShown(true);
    return () => { element.close(); previous?.focus({ preventScroll: true }); };
  }, []);
  return createPortal(<dialog ref={dialog} className="asset-picker-dialog content-package-graph-dialog" aria-label={`只读蓝图 ${graph.name}`}
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header><div><strong>{graph.name}</strong><span>{packageName} / {pageNames.join('、')} · 只读</span></div><button type="button" className="icon-button" aria-label="关闭蓝图预览" onClick={onClose}><X size={18} /></button></header>
    {shown && <ContentPackageGraphView graph={graph} />}
    <footer><p>{note ?? '只查看包内逻辑，不更改工程。要编辑此页面的逻辑，请先从扩展详情采用该页面。'}</p><button type="button" onClick={onClose}>关闭</button></footer>
  </dialog>, document.body);
}

export function ContentPackageGraphView({ graph }: { graph: BlueprintGraph }) {
  const nodes = useMemo<PreviewNode[]>(() => graph.nodes.map(item => ({ id: item.id, type: 'packageGraph', position: { x: item.x, y: item.y }, data: { item } })), [graph.nodes]);
  const edges = useMemo(() => graph.links.map(link => ({
    id: link.id, source: link.fromNodeId, sourceHandle: link.fromPinId, target: link.toNodeId, targetHandle: link.toPinId,
  })), [graph.links]);
  return graph.script ? <pre className="content-package-script-source">{graph.script.source}</pre> : <div className="content-package-graph-canvas" aria-label="页面蓝图节点与连线">
    <ReactFlow key={graph.id} nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: .18, maxZoom: 1 }} minZoom={0.1} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}>
      <Background gap={24} size={1} /><Controls showInteractive={false} />
    </ReactFlow>
  </div>;
}

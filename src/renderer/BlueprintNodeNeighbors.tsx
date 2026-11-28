import { useState } from 'react';
import { ArrowDownRight, ArrowUpLeft, Cable, Spline } from 'lucide-react';
import type { BlueprintLink, BlueprintNode } from '../core/model';
import type { blueprintCanvasIndex } from './BlueprintCanvasIndex';

export function BlueprintNodeNeighbors({ index, node, locate, inspect }: { index: ReturnType<typeof blueprintCanvasIndex>; node: BlueprintNode; locate(id: string): void; inspect(id: string): void }) {
  const [open, setOpen] = useState(false);
  const incoming = index.incoming.get(node.id) ?? [], outgoing = index.outgoing.get(node.id) ?? [];
  const row = (link: BlueprintLink, before: boolean) => {
    const other = index.nodes.get(before ? link.fromNodeId : link.toNodeId), ownPin = node.pins.find(pin => pin.id === (before ? link.toPinId : link.fromPinId));
    const otherPin = other?.pins.find(pin => pin.id === (before ? link.fromPinId : link.toPinId));
    return <div key={(before ? 'in:' : 'out:') + link.id} className="blueprint-neighbor-row"><button type="button" disabled={!other} aria-label={`定位${before ? '上游' : '下游'}：${other?.name ?? '缺失节点'} · ${otherPin?.name ?? '缺失端口'}`} onClick={() => other && locate(other.id)}>
      {before ? <ArrowUpLeft size={14} /> : <ArrowDownRight size={14} />}<span><strong>{other?.name ?? '缺失节点'}</strong><small>{before ? `${otherPin?.name ?? '缺失端口'} → 本节点的${ownPin?.name ?? '输入'}` : `本节点的${ownPin?.name ?? '输出'} → ${otherPin?.name ?? '缺失端口'}`}</small></span></button>
      <button type="button" className="blueprint-neighbor-wire" aria-label={`选中${before ? '上游' : '下游'}连线：${other?.name ?? '缺失节点'} · ${ownPin?.name ?? '缺失端口'}`} title="选中这条连线" onClick={() => inspect(link.id)}><Spline size={14} /></button></div>;
  };
  return <details className="blueprint-neighbors" open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary><Cable size={14} />相邻节点<span>入 {incoming.length} · 出 {outgoing.length}</span></summary>
    {open && <div className="blueprint-neighbor-links">{incoming.map(link => row(link, true))}{outgoing.map(link => row(link, false))}{!incoming.length && !outgoing.length && <p>{node.pins.length ? '尚未接线。拖动节点两侧的端口可连接其他节点。' : '此节点没有端口，不参与连线。'}</p>}</div>}
  </details>;
}

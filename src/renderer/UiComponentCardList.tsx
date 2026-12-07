import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { GripVertical } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { useUiInspectorContext } from './UiInspectorContext';
import { moveOrderedItem, preferredItemOrder } from './preferred-item-order';

export interface UiInspectorCard {
  id: string;
  title: string;
  render: (handle?: ReactNode) => ReactNode;
}

const dragType = 'application/vns-inspector-card';
type Edge = 'before' | 'after';

export function UiComponentCardList({ project, pageId, host, cards, disabled }: {
  project: Project; pageId: string; host: UiComponent; cards: UiInspectorCard[]; disabled?: boolean;
}) {
  const scheme = host.page === 'custom' ? null : project.ui.activeInstanceId ?? null;
  const storageKey = 'vns.ui.card-order:' + JSON.stringify([project.id, scheme, pageId, host.id]);
  const searching = !!useUiInspectorContext()?.query.trim();
  return <OrderedCards key={storageKey} storageKey={storageKey} hostId={host.id} cards={cards} sortable={!disabled && !searching && cards.length > 1} />;
}

function OrderedCards({ storageKey, hostId, cards, sortable }: {
  storageKey: string; hostId: string; cards: UiInspectorCard[]; sortable: boolean;
}) {
  const [preferred, setPreferred] = useState<unknown>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) ?? 'null'); } catch { return null; }
  });
  const source = useRef<string>(undefined);
  const [drop, setDrop] = useState<{ id: string; edge: Edge }>();
  const [announcement, setAnnouncement] = useState('');
  const byId = new Map(cards.map(card => [card.id, card]));
  const available = [...byId.keys()];
  const order = preferredItemOrder(available, preferred);

  const move = (id: string, target: string, edge: Edge) => {
    const next = moveOrderedItem(order, id, target, edge);
    if (!sortable || next === order) return;
    const useDefault = next.every((item, index) => item === available[index]);
    setPreferred(useDefault ? null : next);
    setAnnouncement(`${byId.get(id)!.title}，第 ${next.indexOf(id) + 1} 项，共 ${next.length} 项`);
    try {
      if (useDefault) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch { return; }
  };
  const finish = () => { source.current = undefined; setDrop(undefined); };
  const insertion = (event: DragEvent<HTMLDivElement>, id: string): Edge | undefined => {
    if (!sortable || !source.current || !byId.has(source.current) || source.current === id || !event.dataTransfer.types.includes(dragType)) return;
    if (!(event.target instanceof Element) || event.target.closest('[data-ui-card-list]') !== event.currentTarget.parentElement) return;
    const header = event.currentTarget.querySelector('summary');
    if (!header) return;
    const bounds = header.getBoundingClientRect();
    return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
  };

  return <div data-ui-card-list={hostId}>
    {order.map((id, index) => {
      const card = byId.get(id)!;
      const handle = sortable && <button type="button" className="ui-component-card-grip" draggable
        aria-label={`排列${card.title}`} aria-keyshortcuts="ArrowUp ArrowDown" title="拖动整理面板，或按 ↑ ↓ 移动卡片"
        onClick={event => { event.preventDefault(); event.stopPropagation(); }}
        onDragStart={event => {
          event.stopPropagation(); source.current = id;
          event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(dragType, id);
          const header = event.currentTarget.closest('summary');
          if (header) event.dataTransfer.setDragImage(header, 12, header.clientHeight / 2);
        }} onDragEnd={event => { event.stopPropagation(); finish(); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault(); event.stopPropagation();
          const down = event.key === 'ArrowDown';
          const target = order[index + (down ? 1 : -1)];
          if (!target) return;
          const button = event.currentTarget;
          flushSync(() => move(id, target, down ? 'after' : 'before'));
          button.focus();
        }}><GripVertical size={15} aria-hidden="true" /></button>;
      return <div key={id} data-ui-card-row={id} data-insert-edge={drop?.id === id ? drop.edge : undefined}
        onDragOver={event => {
          const edge = insertion(event, id);
          if (!edge) return;
          event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move';
          if (drop?.id !== id || drop.edge !== edge) setDrop({ id, edge });
        }} onDragLeave={event => {
          if (drop?.id === id && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDrop(undefined);
        }} onDrop={event => {
          const edge = insertion(event, id);
          if (!edge || !source.current || event.dataTransfer.getData(dragType) !== source.current) return;
          event.preventDefault(); event.stopPropagation(); move(source.current, id, edge); finish();
        }}>{card.render(handle || undefined)}</div>;
    })}
    <span className="visually-hidden" role="status">{announcement}</span>
  </div>;
}

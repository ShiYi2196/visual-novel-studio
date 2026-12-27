import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Box, ChevronDown, ChevronRight, Diamond, Gamepad2, Plus, Shield, Zap } from 'lucide-react';
import { sceneWorldLimits, type ResolvedSceneEntity, type ScenePrefab } from '../core/scene-world';
import { IconButton } from './IconButton';
import { sceneControlNames } from './SceneMovementFields';
import { sceneObjectTransfer, scenePrefabTransfer, type SceneWorldRow } from './SceneWorldCanvas';

function labelsFor(items: readonly { name: string }[]) {
  const counts = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  return items.map(({ name }, index) => counts.get(name) === 1 ? name : name + '（第 ' + (index + 1) + ' 项）');
}

export function sceneHierarchy(objects: ResolvedSceneEntity[]) {
  const labels = labelsFor(objects);
  const children = new Map<string | undefined, number[]>();
  objects.forEach(({ parentId }, index) => {
    const group = children.get(parentId) ?? [];
    group.push(index);
    children.set(parentId, group);
  });
  const rows: SceneWorldRow[] = [];
  const append = (ancestors: string[]) => {
    for (const order of children.get(ancestors.at(-1)) ?? []) {
      const object = objects[order];
      rows.push({ object, order, label: labels[order], ancestors });
      if (children.has(object.id)) append([...ancestors, object.id]);
    }
  };
  append([]);
  return rows;
}

type Props = {
  rows: SceneWorldRow[];
  prefabs: ScenePrefab[];
  selected?: SceneWorldRow;
  source?: ScenePrefab;
  select: (id: string) => void;
  editSource: (id: string) => void;
  add: (prefabId?: string) => void;
  reparent: (id: string, parentId?: string) => void;
};

export function SceneWorldHierarchy({ rows, prefabs, selected, source, select, editSource, add, reparent }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [dropTarget, setDropTarget] = useState<string>();
  const active = useRef<HTMLButtonElement>(null);
  const parents = new Set(rows.map(row => row.object.parentId));
  const visible = rows.filter(row => !row.ancestors.some(id => collapsed.has(id)));
  const prefabLabels = labelsFor(prefabs);
  const full = rows.length >= sceneWorldLimits.objects;
  const moversFull = rows.filter(row => row.object.speed > 0).length >= sceneWorldLimits.movers;
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      if (selected?.ancestors.includes(id)) select(id);
    }
    setCollapsed(next);
  };
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const { object } = visible[index];
    const expandable = parents.has(object.id);
    const folded = collapsed.has(object.id);
    let next: SceneWorldRow | undefined;
    switch (event.key) {
      case 'ArrowUp': next = visible[index - 1]; break;
      case 'ArrowDown': next = visible[index + 1]; break;
      case 'Home': next = visible[0]; break;
      case 'End': next = visible.at(-1); break;
      case 'ArrowLeft':
        if (expandable && !folded) toggle(object.id);
        else next = visible.find(row => row.object.id === object.parentId);
        break;
      case 'ArrowRight':
        if (expandable && folded) toggle(object.id);
        else if (expandable) next = visible[index + 1];
        break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation();
    if (next) {
      select(next.object.id);
      const items = event.currentTarget.closest('[role=tree]')?.querySelectorAll<HTMLButtonElement>('[role=treeitem]');
      items?.[visible.indexOf(next)]?.focus({ preventScroll: true });
    }
  };
  useLayoutEffect(() => {
    if (selected?.ancestors.some(id => collapsed.has(id))) {
      setCollapsed(new Set([...collapsed].filter(id => !selected.ancestors.includes(id))));
    } else active.current?.scrollIntoView({ block: 'nearest' });
  }, [selected?.object.id, selected?.object.parentId, source?.id, collapsed]);

  return <aside className="scene-world-hierarchy" aria-label="场景目录">
    <nav className="scene-world-objects" aria-label="场景对象">
      <header><h3>对象 · {rows.length}</h3>
        <button type="button" data-dialog-initial className="small-button" disabled={full} onClick={() => add()}><Plus size={14} />添加对象</button>
      </header>
      {!rows.length && <p className="scene-world-empty">添加一个对象，设置它的外观和位置。</p>}
      <div className="scene-world-list" role="tree" aria-label="场景对象树">
        {visible.map(({ object, ancestors, label }, index) => {
          const isSelected = object.id === selected?.object.id;
          const folded = collapsed.has(object.id);
          const Icon = object.prefabId ? Diamond : Box;
          return <div key={object.id} role="none" className="scene-world-branch" data-depth={ancestors.length}
            style={{ paddingInlineStart: Math.min(ancestors.length * 12, 60) }}>
            <button type="button" role="treeitem" className="scene-world-item" data-scene-tree-object={object.id} ref={isSelected ? active : undefined}
              aria-selected={isSelected} aria-level={ancestors.length + 1} aria-expanded={parents.has(object.id) ? !folded : undefined}
              tabIndex={isSelected || !selected && index === 0 ? 0 : -1} onKeyDown={event => navigate(event, index)}
              aria-label={label} draggable data-drop-target={dropTarget === object.id || undefined}
              title={label + ' · 图层 ' + object.layer + '。拖到其他对象上设为子对象，拖到画布上放置。'}
              onClick={() => select(object.id)} onDragStart={event => {
                event.dataTransfer.setData(sceneObjectTransfer, object.id);
                event.dataTransfer.effectAllowed = 'move';
              }} onDragOver={event => {
                if (!event.dataTransfer.types.includes(sceneObjectTransfer)) return;
                event.preventDefault(); event.dataTransfer.dropEffect = 'move';
                setDropTarget(object.id);
              }} onDragLeave={() => setDropTarget(undefined)} onDragEnd={() => setDropTarget(undefined)} onDrop={event => {
                const id = event.dataTransfer.getData(sceneObjectTransfer);
                if (!id) return;
                event.preventDefault(); setDropTarget(undefined);
                if (id !== object.id) reparent(id, object.id);
              }}>
              {parents.has(object.id) ? <span className="scene-world-toggle" aria-hidden="true" title={(folded ? '展开' : '折叠') + label}
                onClick={event => { event.stopPropagation(); toggle(object.id); }}>
                {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </span> : <Icon size={14} aria-hidden="true" />}
              <span>{label}</span>
              {object.speed > 0 && <small className="scene-world-control">
                <Gamepad2 size={14} aria-label="玩家控制" />{sceneControlNames[object.control ?? 'scene']}
              </small>}
              {object.collision === 'solid' && <Shield size={13} aria-label="阻挡" />}
              {object.collision === 'trigger' && <Zap size={13} aria-label="触发器" />}
            </button>
          </div>;
        })}
      </div>
    </nav>
    <nav className="scene-world-prefabs" aria-label="场景预制体">
      <header><h3>预制体 · {prefabs.length}</h3></header>
      <div className="scene-world-list">
        {!prefabs.length && <p>选中对象后，可将它的属性存为预制体。</p>}
        {prefabs.map((prefab, index) => {
          const limit = full ? '场景对象数量已达上限' : moversFull && prefab.traits.speed > 0 ? '可移动对象数量已达上限' : undefined;
          const label = prefabLabels[index];
          return <div className="scene-world-branch" key={prefab.id}>
            <button type="button" className="scene-world-item" data-scene-prefab={prefab.id} aria-pressed={source?.id === prefab.id}
              ref={source?.id === prefab.id ? active : undefined} title={label + ' · 点击编辑源，' + (limit ?? '拖到画布上创建实例')}
              aria-label={'编辑预制体' + label} onClick={() => editSource(prefab.id)} draggable={!limit}
              onDragStart={event => {
                event.dataTransfer.setData(scenePrefabTransfer, prefab.id);
                event.dataTransfer.effectAllowed = 'copy';
              }}>
              <Diamond size={14} aria-hidden="true" /><span>{label}</span>
            </button>
            <IconButton title={'实例化' + label} aria-description={limit} disabled={!!limit} onClick={() => add(prefab.id)}><Plus size={15} /></IconButton>
          </div>;
        })}
      </div>
    </nav>
  </aside>;
}

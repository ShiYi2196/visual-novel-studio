import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Box, ChevronDown, ChevronRight, Diamond, Gamepad2, LocateFixed, Plus, Search, Shield, X, Zap } from 'lucide-react';
import { sceneComponentFields, type SceneComponentKind } from '../core/scene-components';
import { sceneWorldLimits, type ResolvedSceneEntity, type SceneEntity, type ScenePrefab } from '../core/scene-world';
import { IconButton } from './IconButton';
import { sceneControlNames } from './SceneMovementFields';
import { sceneObjectTransfer, scenePrefabTransfer, type SceneWorldRow } from './SceneWorldCanvas';

function labelsFor(items: readonly { name: string }[]) {
  const counts = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  return items.map(({ name }, index) => counts.get(name) === 1 ? name : name + '（第 ' + (index + 1) + ' 项）');
}

const componentFilters: Record<SceneComponentKind, string> = {
  appearance: '外观覆盖', transform: '尺寸与变换覆盖', movement: '移动覆盖', collision: '碰撞与触发覆盖',
};

type ComponentFilter = SceneComponentKind | 'all' | 'moving' | 'collidable' | 'trigger';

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
  objects: readonly SceneEntity[];
  prefabs: ScenePrefab[];
  selected?: SceneWorldRow;
  source?: ScenePrefab;
  select: (id: string) => void;
  editSource: (id: string) => void;
  add: (prefabId?: string) => void;
  reparent: (id: string, parentId?: string) => void;
};

export function SceneWorldHierarchy({ rows, objects, prefabs, selected, source, select, editSource, add, reparent }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [filteredCollapsed, setFilteredCollapsed] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const [component, setComponent] = useState<ComponentFilter>('all');
  const [prefabFilter, setPrefabFilter] = useState('*');
  const [dropTarget, setDropTarget] = useState<string>();
  const active = useRef<HTMLButtonElement>(null);
  const previousSelection = useRef(selected?.object.id);
  const filterActive = !!query.trim() || component !== 'all' || prefabFilter !== '*';
  const prefabNames = new Map(prefabs.map(prefab => [prefab.id, prefab.name]));
  const prefabCounts = new Map<string, number>();
  for (const { object } of rows) {
    if (object.prefabId) prefabCounts.set(object.prefabId, (prefabCounts.get(object.prefabId) ?? 0) + 1);
  }
  const authored = new Map(objects.map(object => [object.id, object]));
  const search = query.trim().toLocaleLowerCase();
  const matches = rows.filter(({ object }) => {
    if (prefabFilter === ':standalone' && object.prefabId) return false;
    if (prefabFilter !== '*' && prefabFilter !== ':standalone' && object.prefabId !== prefabFilter) return false;
    if (search && ![object.name, prefabNames.get(object.prefabId ?? '') ?? ''].some(name => name.toLocaleLowerCase().includes(search))) return false;
    if (component === 'moving') return object.speed > 0;
    if (component === 'collidable') return object.collision !== 'none';
    if (component === 'trigger') return object.collision === 'trigger';
    if (component !== 'all') {
      const keys = sceneComponentFields[component];
      const overrides = authored.get(object.id)?.overrides;
      return !!object.prefabId && keys.some(key => overrides?.[key] !== undefined);
    }
    return true;
  });
  const matchedIds = new Set(matches.map(row => row.object.id));
  const included = new Set(matches.flatMap(row => [row.object.id, ...row.ancestors]));
  const projected = filterActive ? rows.filter(row => included.has(row.object.id)) : rows;
  const parents = new Set(projected.map(row => row.object.parentId));
  const folds = filterActive ? filteredCollapsed : collapsed;
  const visible = projected.filter(row => !row.ancestors.some(id => folds.has(id)));
  const selectionVisible = visible.some(row => row.object.id === selected?.object.id);
  const prefabLabels = labelsFor(prefabs);
  const full = rows.length >= sceneWorldLimits.objects;
  const moversFull = rows.filter(row => row.object.speed > 0).length >= sceneWorldLimits.movers;
  const clearFilters = () => {
    setQuery(''); setComponent('all'); setPrefabFilter('*'); setFilteredCollapsed(new Set());
  };
  useLayoutEffect(() => {
    if (prefabFilter !== '*' && prefabFilter !== ':standalone' && !prefabNames.has(prefabFilter)) {
      setPrefabFilter('*');
      setFilteredCollapsed(new Set());
    }
  }, [prefabFilter, prefabs]);
  const locatePrefab = (id: string) => {
    setQuery(''); setComponent('all'); setPrefabFilter(id); setFilteredCollapsed(new Set());
    const first = rows.find(row => row.object.prefabId === id);
    if (first) select(first.object.id);
  };
  const toggle = (id: string) => {
    const next = new Set(folds);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      if (selected?.ancestors.includes(id)) select(id);
    }
    if (filterActive) setFilteredCollapsed(next);
    else setCollapsed(next);
  };
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const { object } = visible[index];
    const expandable = parents.has(object.id);
    const folded = folds.has(object.id);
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
    const changed = previousSelection.current !== selected?.object.id;
    previousSelection.current = selected?.object.id;
    if (changed && selected && filterActive && !included.has(selected.object.id)) {
      clearFilters();
      return;
    }
    if (!selected) return;
    const hiddenAncestors = selected.ancestors.filter(id => folds.has(id));
    if (hiddenAncestors.length && (changed || !filterActive)) {
      const next = new Set([...folds].filter(id => !selected.ancestors.includes(id)));
      if (filterActive) setFilteredCollapsed(next);
      else setCollapsed(next);
    } else if (changed || source?.id || !filterActive) active.current?.scrollIntoView({ block: 'nearest' });
  }, [selected?.object.id, selected?.object.parentId, source?.id, collapsed, filteredCollapsed, filterActive]);

  return <aside className="scene-world-hierarchy" aria-label="场景目录">
    <nav className="scene-world-objects" aria-label="场景对象">
      <header><h3>对象 · {rows.length}</h3>
        <button type="button" data-dialog-initial className="small-button" disabled={full} onClick={() => add()}><Plus size={14} />添加对象</button>
      </header>
      <div className="scene-world-filters">
        <label className="scene-world-search"><Search size={14} aria-hidden="true" />
          <input aria-label="搜索场景对象或预制体" placeholder="搜索对象或预制体" value={query}
            onChange={event => { setQuery(event.target.value); setFilteredCollapsed(new Set()); }}
            onKeyDown={event => { if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); setQuery(''); setFilteredCollapsed(new Set()); } }} />
        </label>
        <select aria-label="筛选组件" value={component} onChange={event => {
          setComponent(event.currentTarget.value as ComponentFilter); setFilteredCollapsed(new Set());
        }}>
          <option value="all">全部组件</option>
          <optgroup label="实例覆盖">
            {Object.entries(componentFilters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </optgroup>
          <optgroup label="有效属性">
            <option value="moving">可移动</option><option value="collidable">有碰撞</option><option value="trigger">触发器</option>
          </optgroup>
        </select>
        <select aria-label="筛选预制体" value={prefabFilter} onChange={event => {
          setPrefabFilter(event.currentTarget.value); setFilteredCollapsed(new Set());
        }}>
          <option value="*">全部预制体</option><option value=":standalone">独立对象</option>
          {prefabs.map((prefab, index) => <option key={prefab.id} value={prefab.id}>{prefabLabels[index]}</option>)}
        </select>
        {filterActive && <div className="scene-world-filter-status"><small role="status">{matches.length} 个匹配对象</small>
          <button type="button" className="small-button" onClick={clearFilters}><X size={13} />清除筛选</button></div>}
        {filterActive && selected && !selectionVisible && <button type="button" className="small-button"
          onClick={() => { clearFilters(); setCollapsed(next => new Set([...next].filter(id => !selected.ancestors.includes(id)))); }}>
          <LocateFixed size={13} />定位选中对象
        </button>}
      </div>
      {!rows.length && <p className="scene-world-empty">添加一个对象，设置它的外观和位置。</p>}
      <div className="scene-world-list" role="tree" aria-label="场景对象树">
        {filterActive && !matches.length && <p>没有匹配的对象。</p>}
        {visible.map(({ object, ancestors, label }, index) => {
          const isSelected = object.id === selected?.object.id;
          const folded = folds.has(object.id);
          const Icon = object.prefabId ? Diamond : Box;
          return <div key={object.id} role="none" className="scene-world-branch" data-depth={ancestors.length}
            style={{ paddingInlineStart: Math.min(ancestors.length * 12, 60) }}>
            <button type="button" role="treeitem" className="scene-world-item" data-scene-tree-object={object.id} ref={isSelected ? active : undefined}
              data-context={filterActive && !matchedIds.has(object.id) || undefined}
              aria-selected={isSelected} aria-level={ancestors.length + 1} aria-expanded={parents.has(object.id) ? !folded : undefined}
              tabIndex={isSelected || !selectionVisible && index === 0 ? 0 : -1} onKeyDown={event => navigate(event, index)}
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
              <Diamond size={14} aria-hidden="true" /><span>{label}</span><small>{prefabCounts.get(prefab.id) ?? 0} 个</small>
            </button>
            <IconButton title={'定位「' + label + '」的实例'} disabled={!prefabCounts.has(prefab.id)}
              onClick={() => locatePrefab(prefab.id)}><LocateFixed size={15} /></IconButton>
            <IconButton title={'实例化' + label} aria-description={limit} disabled={!!limit} onClick={() => add(prefab.id)}><Plus size={15} /></IconButton>
          </div>;
        })}
      </div>
    </nav>
  </aside>;
}

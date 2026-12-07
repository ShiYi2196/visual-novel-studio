import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, Folder, FolderOpen, FolderPlus, Plus, Search, Trash2, UserRound, X } from 'lucide-react';
import { effectiveCharacter, type Project } from '../core/model';
import { characterDeletionDependents, characterStoryReferenceCount, removeUnreferencedCharacter } from '../core/character-legacy';
import { createContentFolder, folderTrail, moveContent } from '../core/content-browser';
import { completionScore } from '../core/text-completion';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { ResourceInspector, type CharacterSection, type ResourceSelection } from './Inspector';
import { Empty, IconButton } from './components';
import './character-library.css';

const sections = [['appearance', '表情'], ['staging', '构图与站位'], ['transitions', '角色过渡'], ['motion', '角色动画'], ['text', '文字演出']] as const;

export function CharacterLibrary({ project, commit, assetUrl, resource, select, add, onOpenBlueprint }: { project: Project; commit: Commit; assetUrl: AssetUrl; resource?: ResourceSelection; select: (r?: ResourceSelection) => void; add: (folderId?: string) => void; onOpenBlueprint?: (id: string) => void }) {
  const [location, setLocation] = useState('*'), [query, setQuery] = useState('');
  const [section, setSection] = useState<CharacterSection>('appearance');
  const [creating, setCreating] = useState(false), [name, setName] = useState(''), [notice, setNotice] = useState('');
  const search = useRef<HTMLInputElement>(null), folderButton = useRef<HTMLButtonElement>(null);
  const folderIndex = useMemo(() => {
    const folders = project.contentBrowser?.folders ?? [], assignments = project.contentBrowser?.assignments ?? {};
    const trails = new Map(folders.map(folder => [folder.id, folderTrail(project, folder.id)]));
    const own = new Set<string>(), foreign = new Set<string>();
    for (const [key, id] of Object.entries(assignments)) {
      const used = key.startsWith('character:') ? own : foreign;
      for (const folder of trails.get(id) ?? []) used.add(folder.id);
    }
    const available = folders.filter(folder => !trails.get(folder.id)?.some(parent => parent.category) && (own.has(folder.id) || !foreign.has(folder.id)));
    const ids = new Set(available.map(folder => folder.id)), children = new Map<string | undefined, typeof folders>();
    for (const folder of available) {
      const siblings = children.get(folder.parentId);
      if (siblings) siblings.push(folder); else children.set(folder.parentId, [folder]);
    }
    const assigned = (id: string) => { const folder = assignments['character:' + id]; return ids.has(folder) ? folder : undefined; };
    return { available, ids, assigned, children, trails };
  }, [project.contentBrowser]);
  const folderId = folderIndex.ids.has(location) ? location : undefined;
  const cards = useMemo(() => project.characters.map(character => {
    const effective = character.baseCharacterId ? effectiveCharacter(project, character.id) ?? character : character;
    const expressions = effective.expressions;
    const portrait = expressions.find(expression => expression.id === effective.defaultExpressionId)?.assetId ?? expressions[0]?.assetId;
    const folder = folderIndex.assigned(character.id), trail = folder ? folderIndex.trails.get(folder) ?? [] : [];
    return { character, folder, trail, path: trail.map(parent => parent.name).join(' / ') || '角色目录', portrait, count: expressions.length };
  }), [project.characters, folderIndex]);
  const counts = useMemo(() => {
    const direct = new Map<string, number>(), subtree = new Map<string, number>();
    for (const card of cards) {
      if (card.folder) direct.set(card.folder, (direct.get(card.folder) ?? 0) + 1);
      for (const folder of card.trail) subtree.set(folder.id, (subtree.get(folder.id) ?? 0) + 1);
    }
    return { direct, subtree };
  }, [cards]);
  useEffect(() => { setLocation('*'); setQuery(''); setCreating(false); setNotice(''); }, [project.id]);
  useEffect(() => { if (location !== '*' && location !== '' && !folderId) setLocation('*'); }, [location, folderId]);
  const navigate = (id: string) => { setLocation(id); setQuery(''); setCreating(false); setNotice(''); };
  const filter = query.trim();
  const characters = useMemo(() => cards.filter(card => (location === '*' || (filter && folderId ? card.trail.some(folder => folder.id === folderId) : card.folder === folderId)) && (!filter || completionScore(card.character.name, filter) > 0)), [cards, location, filter, folderId]);
  const children = folderIndex.children.get(folderId) ?? [];
  const selected = resource?.kind === 'character' ? resource.id : undefined;
  const active = characters.find(card => card.character.id === selected) ?? characters[0], current = active?.character;
  const clearSearch = () => { setQuery(''); search.current?.focus(); };
  const choose = (id: string) => { if (selected !== id) select({ kind: 'character', id }); };
  const editCharacter: Commit = (label, edit, options) => {
    let renamedOut = false;
    const result = commit(label, draft => {
      edit(draft);
      if (filter && current) {
        const name = draft.characters.find(character => character.id === current.id)?.name;
        renamedOut = name !== undefined && name !== current.name && completionScore(name, filter) === 0;
      }
    }, options);
    if (result !== false && renamedOut && active) {
      setQuery('');
      if (location !== '*' && active.folder !== folderId) setLocation(active.folder ?? '');
      choose(active.character.id);
    }
    return result;
  };
  const move = (id: string, destination?: string, follow = false) => {
    if (!project.characters.some(character => character.id === id) || folderIndex.assigned(id) === destination) return;
    if (commit('移动角色到文件夹', draft => { moveContent(draft, ['character:' + id], destination); }, { separate: true }) === false) return;
    if (follow && location !== '*') { navigate(destination ?? ''); choose(id); }
    setNotice('角色已移动，可撤销。');
  };
  const deleteCharacter = (character: (typeof cards)[number]['character']) => {
    const dependents = characterDeletionDependents(project, character.id);
    if (dependents.length) { setNotice(`不能删除“${character.name}”：${dependents.map(item => item.name).join('、')}仍继承它。`); return; }
    const references = characterStoryReferenceCount(project, character.id);
    if (!window.confirm(`删除角色“${character.name}”？${references ? `当前有 ${references} 处对白或演出引用，` : ''}删除后引用会保留为失效引用，立绘素材不会删除。`)) return;
    let removed = false;
    if (commit('删除角色', draft => { removed = removeUnreferencedCharacter(draft, character.id); }) === false || !removed) return;
    if (selected === character.id) select(undefined);
    setNotice(`角色“${character.name}”已删除，可撤销。`);
  };
  const drop = (event: DragEvent, destination?: string) => { const id = event.dataTransfer.getData('application/vns-character'); if (id) { event.preventDefault(); event.stopPropagation(); move(id, destination); } };
  const allow = (event: DragEvent) => { if (event.dataTransfer.types.includes('application/vns-character')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } };
  const cancelFolder = () => { setCreating(false); setNotice(''); folderButton.current?.focus(); };
  const create = () => {
    const title = name.trim();
    if (!title || (project.contentBrowser?.folders.length ?? 0) >= 512 || project.contentBrowser?.folders.some(folder => folder.parentId === folderId && folder.name === title)) {
      setNotice('名称为空、同级重名或文件夹已达上限'); return;
    }
    let id: string | undefined;
    if (commit('新建角色文件夹', draft => { id = createContentFolder(draft, title, folderId); }, { separate: true }) === false || !id) return;
    navigate(id); folderButton.current?.focus();
  };
  const focusCharacter = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-character-key]')], index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowUp' ? Math.max(0, index - 1) : Math.min(buttons.length - 1, index + 1);
    event.preventDefault(); event.stopPropagation(); buttons[next].focus(); choose(buttons[next].dataset.characterKey!);
  };
  const focusTab = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const index = sections.findIndex(([id]) => id === section);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : event.key === 'ArrowLeft' ? (index + sections.length - 1) % sections.length : event.key === 'ArrowRight' ? (index + 1) % sections.length : -1;
    if (next < 0) return;
    event.preventDefault(); event.stopPropagation(); setSection(sections[next][0]); event.currentTarget.querySelectorAll('button')[next]?.focus();
  };
  const folderTree = (parentId?: string, depth = 0): ReactNode => depth >= 24 ? null : folderIndex.children.get(parentId)?.map(folder => <div key={folder.id}>
    <button title={folder.name} className={location === folder.id ? 'active' : ''} aria-current={location === folder.id ? 'page' : undefined} style={{ paddingLeft: 12 + Math.min(depth, 4) * 12 }} onClick={() => navigate(folder.id)} onDragOver={allow} onDrop={event => drop(event, folder.id)}>
      {location === folder.id ? <FolderOpen size={15} /> : <Folder size={15} />}<span>{folder.name}</span>
      <small>{counts.subtree.get(folder.id) ?? 0}</small>
    </button>{folderTree(folder.id, depth + 1)}
  </div>);
  return <div className="library-workspace character-library">
    <div className="workspace-toolbar"><strong>角色</strong><div className="search library-search"><Search size={14} aria-hidden="true" /><input ref={search} aria-label="搜索角色" placeholder="搜索角色…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); clearSearch(); } }} />{query && <IconButton title="清除搜索" onClick={clearSearch}><X size={13} /></IconButton>}</div><div className="spacer" />
      <button type="button" className="icon-button" aria-label="新建文件夹" title="新建文件夹" ref={folderButton} aria-expanded={creating} onClick={() => { if (creating) cancelFolder(); else { setCreating(true); setName(''); setNotice(''); } }}><FolderPlus size={16} /></button>
      <button type="button" className="primary small-button" onClick={() => { setQuery(''); setCreating(false); add(folderId); }}><Plus size={15} />添加角色</button>
    </div>
    <div className="character-library-body">
      <nav className="character-directory" aria-label="角色文件夹导航">
        <button className={location === '*' ? 'active' : ''} aria-current={location === '*' ? 'page' : undefined} onClick={() => navigate('*')}><UserRound size={15} /><span>全部角色</span><small>{project.characters.length}</small></button>
        <div className="character-directory-title">文件夹</div>
        <button className={location === '' ? 'active' : ''} aria-current={location === '' ? 'page' : undefined} onClick={() => navigate('')} onDragOver={allow} onDrop={event => drop(event)}><FolderOpen size={15} /><span>角色目录</span></button>
        {folderTree()}
      </nav>
      <div className="character-directory-content">
        <nav className="character-breadcrumb" aria-label="当前角色目录"><button onClick={() => navigate('')}>角色目录</button>{location === '*' ? <><ChevronRight size={13} /><span>全部角色</span></> : (folderId ? folderIndex.trails.get(folderId) : [])?.map(folder => <span key={folder.id}><ChevronRight size={13} /><button title={folder.name} aria-current={folder.id === folderId ? 'page' : undefined} onClick={() => navigate(folder.id)}>{folder.name}</button></span>)}<small role="status">{characters.length} 个角色</small></nav>
        {creating && <form className="character-folder-form" onSubmit={event => { event.preventDefault(); create(); }} onKeyDown={event => { if (event.nativeEvent.isComposing || event.keyCode === 229) return; if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelFolder(); } }}><FolderPlus size={16} aria-hidden="true" /><input aria-label="角色文件夹名称" placeholder="文件夹名称" autoFocus maxLength={80} value={name} onChange={event => { setName(event.target.value); setNotice(''); }} /><button className="primary small-button" type="submit" disabled={!name.trim()}>创建</button><IconButton title="取消创建文件夹" onClick={cancelFolder}><X size={14} /></IconButton></form>}
        {notice && <p className="character-folder-notice" role="status">{notice}</p>}
        <div className="library-scroll">
          {!filter && location !== '*' && !!children.length && <div className="character-folder-list" aria-label="当前目录的子文件夹">{children.map(folder => <button key={folder.id} title={folder.name} data-character-folder={folder.id} onClick={() => navigate(folder.id)} onDragOver={allow} onDrop={event => drop(event, folder.id)}><Folder size={20} /><span>{folder.name}</span><small>{counts.direct.get(folder.id) ?? 0}</small></button>)}</div>}
          {characters.length ? <div className="character-list" onKeyDown={focusCharacter}>{characters.map(({ character, portrait, count, path }) => <div key={character.id} data-character-id={character.id} draggable className={'character-item ' + (current?.id === character.id ? 'selected' : '')} onDragStart={event => { event.dataTransfer.setData('application/vns-character', character.id); event.dataTransfer.effectAllowed = 'move'; }} onClick={() => choose(character.id)}><button type="button" data-character-key={character.id} aria-pressed={current?.id === character.id}><div className="character-portrait">{portrait ? <img src={assetUrl(portrait)} loading="lazy" decoding="async" alt="" /> : <UserRound size={24} aria-hidden="true" />}</div><div><h3 title={character.name}>{character.name}</h3><span>{count} 个表情</span><small className="character-folder-path" title={path}>{path}</small></div></button><IconButton title={`删除角色“${character.name}”`} aria-label={`删除角色“${character.name}”`} onClick={event => { event.stopPropagation(); deleteCharacter(character); }}><Trash2 size={14} /></IconButton></div>)}</div> : <Empty title={filter ? '没有匹配的角色' : cards.length ? '当前目录没有角色' : '还没有角色'}>{filter ? <button type="button" className="small-button" onClick={clearSearch}>清除搜索</button> : <p>{children.length ? '可以打开子文件夹，或在此目录添加角色。' : '使用上方的「添加角色」开始。'}</p>}</Empty>}
        </div>
      </div>
      <section className="character-workspace" aria-label="角色编辑工作区">
        {current && active ? <>
          <header className="character-workspace-heading"><span className="character-heading-color" style={{ background: current.color }} /><div><h2>{current.name}</h2><span>{active.count} 个表情</span></div></header>
          <nav className="character-workspace-tabs" role="tablist" aria-label="角色编辑分类" onKeyDown={focusTab}>{sections.map(([id, label]) => <button key={id} id={'character-tab-' + id} role="tab" tabIndex={section === id ? 0 : -1} aria-selected={section === id} aria-controls="character-details" onClick={() => setSection(id)}>{label}</button>)}</nav>
          <div className="character-workspace-scroll" data-character-section={section} id="character-details" role="tabpanel" aria-labelledby={'character-tab-' + section} key={current.id + section}>
            <ResourceInspector project={project} selection={{ kind: 'character', id: current.id }} commit={editCharacter} assetUrl={assetUrl} selectResource={next => { if (next?.kind === 'character' && !characters.some(card => card.character.id === next.id)) navigate('*'); select(next); }} characterSection={section} onOpenBlueprint={onOpenBlueprint} />
          </div>
          <div className="character-selection-footer"><label>所在文件夹<select aria-label="角色所在文件夹" value={active.folder ?? ''} onChange={event => move(current.id, event.target.value || undefined, true)}><option value="">角色目录</option>{folderIndex.available.map(folder => <option key={folder.id} value={folder.id}>{folderIndex.trails.get(folder.id)?.map(parent => parent.name).join(' / ')}</option>)}</select></label></div>
        </> : <Empty title={filter ? '搜索结果为空' : '选择角色开始编辑'}><p>{filter ? '修改关键词或清除搜索后继续。' : '添加角色后，可以在这里设置表情、构图和站位。'}</p></Empty>}
      </section>
    </div>
  </div>;
}

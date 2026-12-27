import { createContext, useContext, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, ListTree } from 'lucide-react';
import type { PassageNode, Project } from '../core/model';
import { passageSpeakerName } from '../core/story-passage-text';
import { uiPages } from '../core/ui-pages';
import { uiStoryDialoguePageAvailable, uiStoryPlaybackProblems, type UiStoryPlaybackMode } from '../core/ui-story-playback-target';
import { WorkbenchDialog } from './WorkbenchDialog';
import { IconButton } from './IconButton';
import './story-playback-fields.css';
import type { StoryEntryTarget, StoryEntryTransition } from '../core/new-game-schema';
import { resolveStoryEntry } from '../core/story-entry';

export const StoryPlaybackLocateContext = createContext<((nodeId: string, lineId?: string) => void) | undefined>(undefined);

function firstLineSummary(project: Project, node?: PassageNode) {
  const line = node?.lines.find(line => !line.silent && !!line.text.trim());
  if (!line) return '无对白正文';
  const text = line.text.trim().split(/\r?\n/, 1)[0];
  return `${passageSpeakerName(project, line.speakerId)}：${text.length > 160 ? text.slice(0, 160) + '…' : text}`;
}

export function StoryPassagePicker({ project, value, onChange, allowLocate = true, selectionList = false }: {
  project: Project; value?: string; onChange: (nodeId: string) => void; allowLocate?: boolean; selectionList?: boolean;
}) {
  const locate = useContext(StoryPlaybackLocateContext);
  const [scope, setScope] = useState<{ chapterId?: string; sceneId?: string }>({});
  const [query, setQuery] = useState('');
  const story = useMemo(() => {
    const scenes = new Map(project.scenes.map(scene => [scene.id, scene]));
    const chapters = new Map(project.chapters.map(chapter => [chapter.id, chapter]));
    return project.nodes.flatMap(node => {
      if (node.kind !== 'passage') return [];
      const scene = scenes.get(node.sceneId), chapter = scene && chapters.get(scene.chapterId);
      return [{ node, scene, chapter, summary: firstLineSummary(project, node) }];
    });
  }, [project.nodes, project.scenes, project.chapters, project.characters]);
  const selected = story.find(item => item.node.id === value);
  const chapterId = scope.chapterId ?? selected?.chapter?.id ?? '', sceneId = scope.sceneId ?? selected?.scene?.id ?? '';
  const filters = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = story.filter(item => {
    if (chapterId && item.chapter?.id !== chapterId || sceneId && item.scene?.id !== sceneId) return false;
    const content = [item.chapter?.name, item.scene?.name, item.node.name, item.summary].join(' ').normalize('NFKC').toLocaleLowerCase();
    return filters.every(value => content.includes(value));
  });
  const scenes = project.scenes.filter(scene => !chapterId || scene.chapterId === chapterId);
  return <div className="story-playback-fields" data-story-passage-picker>
    <label>章节<select aria-label="播放剧情章节" value={chapterId} onChange={event => setScope({ chapterId: event.currentTarget.value, sceneId: '' })}>
      <option value="">全部章节</option>{project.chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
    </select></label>
    <label>小章节<select aria-label="播放剧情小章节" value={sceneId} onChange={event => setScope({ chapterId, sceneId: event.currentTarget.value })}>
      <option value="">全部小章节</option>{scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
    </select></label>
    <label>搜索段落<input type="search" aria-label="搜索剧情段落" data-dialog-initial={selectionList || undefined} placeholder="段落名称或首句" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
    <label>剧情段落<select aria-label="剧情段落" size={selectionList ? 7 : undefined} value={value ?? ''} onChange={event => { const id = event.currentTarget.value; if (id) onChange(id); }}>
      <option value="" disabled>{matches.length ? '选择段落' : '没有匹配的段落'}</option>
      {value && !selected && <option value={value} disabled>原段落已失效</option>}
      {selected && !matches.includes(selected) && <option value={selected.node.id}>{selected.node.name}（当前选择）</option>}
      {matches.map(item => <option key={item.node.id} value={item.node.id}>{[!chapterId && item.chapter?.name, !sceneId && item.scene?.name, item.node.name].filter(Boolean).join(' / ')}</option>)}
    </select></label>
    {selected && <div className="story-passage-preview">
      <small>{[selected.chapter?.name, selected.scene?.name, selected.node.name].filter(Boolean).join(' / ')}</small>
      <span>{selected.summary}</span>
      {allowLocate && locate && <button type="button" className="text-button" onClick={() => locate(selected.node.id, selected.node.lines.find(line => !line.silent && !!line.text.trim())?.id)}><ExternalLink size={13} aria-hidden="true" />定位原文</button>}
    </div>}
  </div>;
}

export function StoryPassageReference({ project, value, onChange, label = '剧情位置', disabled = false }: {
  project: Project; value?: string; onChange: (nodeId: string) => void; label?: string; disabled?: boolean;
}) {
  const locate = useContext(StoryPlaybackLocateContext);
  const [pending, setPending] = useState<{ nodeId?: string }>();
  const selected = project.nodes.find((node): node is PassageNode => node.kind === 'passage' && node.id === value);
  const scene = project.scenes.find(scene => scene.id === selected?.sceneId);
  const chapter = project.chapters.find(chapter => chapter.id === scene?.chapterId);
  const valid = pending && project.nodes.some(node => node.kind === 'passage' && node.id === pending.nodeId);
  const description = selected ? [...[chapter?.name, scene?.name, selected.name].filter(Boolean), firstLineSummary(project, selected)].join('\n') : value ? '原段落已不存在，请重新选择' : '选择剧情段落';
  return <div className="story-passage-reference" data-unavailable={!!value && !selected || undefined}>
    <button type="button" className="story-passage-reference-value" aria-label={label} title={description} aria-haspopup="dialog" aria-expanded={!!pending} disabled={disabled} onClick={() => setPending({ nodeId: value })}>
      <ListTree size={14} aria-hidden="true" /><span>{selected?.name ?? (value ? '原段落已失效' : '选择段落…')}</span>
    </button>
    {selected && locate && <IconButton title={`定位${label}原文`} disabled={disabled} onClick={() => locate(selected.id, selected.lines.find(line => !line.silent && !!line.text.trim())?.id)}><ExternalLink size={14} /></IconButton>}
    {pending && createPortal(<WorkbenchDialog label={`选择${label}`} onCancel={() => setPending(undefined)}><div className="dialog story-passage-dialog">
      <h2>选择剧情位置</h2><StoryPassagePicker project={project} value={pending.nodeId} onChange={nodeId => setPending({ nodeId })} allowLocate={false} selectionList />
      <footer><button type="button" onClick={() => setPending(undefined)}>取消</button><button type="button" className="primary" disabled={disabled || !valid} onClick={() => { if (valid && pending.nodeId) { onChange(pending.nodeId); setPending(undefined); } }}>使用此段落</button></footer>
    </div></WorkbenchDialog>, document.body)}
  </div>;
}

export function StoryEntryFields({ project, value, onChange, allowDefault = false, inlinePicker = false }: {
  project: Project; value?: StoryEntryTarget; onChange: (target?: StoryEntryTarget) => void; allowDefault?: boolean; inlinePicker?: boolean;
}) {
  const kind = value?.kind ?? (allowDefault ? '' : 'passage');
  const entries = kind === 'chapter' ? project.chapters : kind === 'scene' ? project.scenes : [];
  const issue = value && resolveStoryEntry(project, value).problem;
  return <div className="story-playback-fields" data-story-entry>
    <label>目标范围<select aria-label="剧情目标范围" value={kind} onChange={event => {
      const selected = event.currentTarget.value as StoryEntryTarget['kind'] | '';
      if (!selected) onChange(undefined);
      else onChange({ kind: selected, id: selected === 'chapter' ? project.chapters[0]?.id ?? '' : selected === 'scene' ? project.scenes[0]?.id ?? '' : project.nodes.find(node => node.kind === 'passage')?.id ?? '' });
    }}>{allowDefault && <option value="">作品默认入口</option>}<option value="chapter">章节</option><option value="scene">小章节</option><option value="passage">段落</option></select></label>
    {kind === 'passage' && (inlinePicker
      ? <StoryPassagePicker project={project} value={value?.id} allowLocate={false} onChange={id => onChange({ kind: 'passage', id })} />
      : <StoryPassageReference project={project} value={value?.id} onChange={id => onChange({ kind: 'passage', id })} />)}
    {(kind === 'chapter' || kind === 'scene') && <label>{kind === 'chapter' ? '章节' : '小章节'}<select aria-label="剧情目录目标" value={value?.id ?? ''} onChange={event => onChange({ kind, id: event.currentTarget.value })}>
      <option value="" disabled>请选择</option>{value?.id && !entries.some(item => item.id === value.id) && <option value={value.id} disabled>原目录已失效</option>}{entries.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>}
    {issue && <small role="status">{issue}</small>}
  </div>;
}

export interface StoryPlaybackSelection { nodeId?: string; entry?: StoryEntryTarget; transition?: StoryEntryTransition; dialoguePageId?: string; mode: UiStoryPlaybackMode }

export function StoryEntryTransitionFields({ value, onChange }: { value?: StoryEntryTransition; onChange: (value?: StoryEntryTransition) => void }) {
  return <><label>转场<select aria-label="进入剧情转场" value={value?.mode ?? ''} onChange={event => onChange(event.currentTarget.value ? { mode: event.currentTarget.value as StoryEntryTransition['mode'], duration: value?.duration ?? .5, color: value?.color ?? '#000000' } : undefined)}><option value="">沿用剧情</option><option value="none">无</option><option value="dissolve">渐变</option><option value="fade">淡出后淡入</option></select></label>
    {value && value.mode !== 'none' && <label>转场秒数<input aria-label="进入剧情转场秒数" type="number" min="0" max="3600" step="0.1" value={value.duration} onChange={event => { const duration = Number(event.currentTarget.value); if (Number.isFinite(duration) && duration >= 0 && duration <= 3600) onChange({ ...value, duration }); }} /></label>}</>;
}

export function StoryPlaybackFields({ project, value, onChange, hideTarget = false }: { project: Project; value: StoryPlaybackSelection; onChange: (fields: StoryPlaybackSelection) => void; hideTarget?: boolean }) {
  const pages = uiPages(project).filter(page => uiStoryDialoguePageAvailable(project, page.id));
  const issues = uiStoryPlaybackProblems(project, value).filter(issue => issue.field !== 'nodeId' || !!value.nodeId);
  return <div className="story-playback-fields" data-story-playback>
    {!hideTarget && <StoryEntryFields project={project} value={value.entry ?? (value.nodeId ? { kind: 'passage', id: value.nodeId } : undefined)} onChange={entry => onChange({ ...value, nodeId: undefined, entry })} />}
    <label>进入方式<select aria-label="剧情播放方式" value={value.mode} onChange={event => onChange({ ...value, mode: event.currentTarget.value === 'jump' ? 'jump' : 'call' })}>
      <option value="jump">跳转，不返回</option><option value="call">调用，结束后返回</option>
    </select></label>
    <details open={value.dialoguePageId || value.transition ? true : undefined}><summary>更多设置</summary><label>对白页面<select aria-label="播放剧情对白页面" value={value.dialoguePageId ?? ''} onChange={event => onChange({ ...value, dialoguePageId: event.currentTarget.value || undefined })}>
      <option value="">作品默认对白页面</option>
      {value.dialoguePageId && !pages.some(page => page.id === value.dialoguePageId) && <option value={value.dialoguePageId} disabled>原对白页面不可用</option>}
      {pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
    </select></label>
    <StoryEntryTransitionFields value={value.transition} onChange={transition => onChange({ ...value, transition })} />
    </details>
    {issues.map(issue => <small role="status" key={issue.field}>{issue.message}</small>)}
  </div>;
}

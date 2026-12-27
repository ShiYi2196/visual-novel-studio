import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Link2, Plus } from 'lucide-react';
import { actorLifetimes } from '../core/actor-instance-identity';
import { resolveActorTransitions } from '../core/actor-transitions';
import { characterDefaultExpression } from '../core/character-legacy';
import { builtinDisplayPresets, defaultDisplayPreset, displayPresetLabel } from '../core/character-presets';
import {
  addCreatorFirstExpression, creatorActor, removeCreatorPortrait, setCreatorEntrance, setCreatorExpression,
  setCreatorLifetime, setCreatorPosition, showCreatorSpeaker,
} from '../core/creator-stage';
import type { PreviewSelection } from '../core/line-preview';
import { effectiveCharacter, type Project, type StoryLine } from '../core/model';
import { UiAssetSelect } from './AssetPicker';
import { immutableAuthoringIndex } from './authoring-index';
import type { AssetUrl } from './StageEditor';
import { LibraryImage } from './TimelineLibraryMedia';
import './module-actor-actions.css';

type Props = {
  project: Project; selection: PreviewSelection; line: StoryLine; assetUrl: AssetUrl; busy: boolean;
  apply: (label: string, edit: (draft: Project) => void) => void; create: () => void;
};
type ShownActor = Extract<ReturnType<typeof creatorActor>, { kind: 'show' }>;
const positions = [{ id: defaultDisplayPreset, name: '默认' }, ...builtinDisplayPresets];
const entrances = [['none', '直接出现'], ['dissolve', '渐显'], ['move', '移入']] as const;
const exitHelp = '要让已在场的角色退场，请用「编辑舞台 → 隐藏角色」。';

function navigateExpressions(event: KeyboardEvent<HTMLDivElement>) {
  if (!(event.target instanceof HTMLButtonElement) || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const secondRow = buttons.findIndex(button => button.offsetTop !== buttons[0].offsetTop);
  const columns = secondRow < 0 ? buttons.length : secondRow;
  const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'End';
  const step = (backward ? -1 : 1) * (event.key === 'ArrowUp' || event.key === 'ArrowDown' ? columns : 1);
  let index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : buttons.indexOf(event.target) + step;
  while (buttons[index]?.disabled) index += step;
  buttons[index]?.focus();
}

function ExpressionGrid({ project, actor, assetUrl, busy, choose }: Pick<Props, 'project' | 'assetUrl' | 'busy'> & {
  actor: ShownActor; choose: (id: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<string>();
  const { character, portrait, expression } = actor;
  const selected = portrait.expressionId ? expression.id : '';
  const images = immutableAuthoringIndex.assets(project).byId;
  const fallback = characterDefaultExpression(project, character.id).expression;
  useLayoutEffect(() => {
    const list = grid.current, current = list?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (!list || !current) return;
    const reveal = () => {
      if (current.offsetTop < list.scrollTop) list.scrollTop = current.offsetTop;
      else if (current.offsetTop + current.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = current.offsetTop + current.offsetHeight - list.clientHeight;
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [selected, character.expressions]);
  const choices = [{ id: '', name: '跟随默认', assetId: fallback?.assetId }, ...character.expressions];
  return <div className="module-expression-grid" ref={grid} role="group" aria-label="角色表情"
    aria-description="方向键浏览，Home 和 End 跳到首尾，按回车或空格应用。" onKeyDown={navigateExpressions}>
    {choices.map((choice, index) => {
      const { assetId, id } = choice;
      const image = assetId ? images.get(assetId) : undefined;
      const available = image?.kind === 'image';
      const name = choice.name.trim() || `表情 ${index}`;
      const label = id ? `表情：${name}` : '跟随默认表情';
      const title = id ? `固定${label}` : `使用角色的默认表情「${fallback?.name || '首个表情'}」，默认表情更换时一起更新`;
      return <button type="button" key={id} className="module-expression" data-expression-id={id}
        aria-label={label} aria-pressed={id === selected} disabled={busy || !available} tabIndex={id === (focused ?? selected) ? 0 : -1}
        title={available ? `${title} · ${image.name}` : `${title}（图片不可用）`} onFocus={() => setFocused(id)} onBlur={() => setFocused(undefined)}
        onClick={() => choose(id)}>
        <span className="module-expression-image">{id ? <LibraryImage portrait src={available ? assetUrl(assetId) : undefined} /> : <Link2 size={22} aria-hidden="true" />}</span>
        <span className="module-expression-name">{name}</span>
        {id === selected && <Check size={14} aria-hidden="true" />}
      </button>;
    })}
  </div>;
}

function PortraitControls({ project, selection, assetUrl, actor, busy, apply }: Omit<Props, 'line' | 'create'> & { actor: ShownActor }) {
  const { character, portrait } = actor;
  const help = useId();
  const presetId = portrait.presetId ?? (portrait.framingId ? defaultDisplayPreset : undefined);
  const position = displayPresetLabel(project, character.id, presetId);
  const lifetime = portrait.lifetime ?? (portrait.characterId ? undefined : 'line');
  const entrance = resolveActorTransitions(project, character.id, portrait)?.enter.mode ?? portrait.transition;
  const animated = portrait.actorMotion !== false && !!character.defaultActorMotions?.enter;
  return <>
    <ExpressionGrid key={character.id} project={project} actor={actor} assetUrl={assetUrl} busy={busy}
      choose={id => apply('切换本句表情', draft => setCreatorExpression(draft, selection, id))} />
    <div className="module-actor-row">
      <div className="module-actor-buttons" role="group" aria-label="角色站位" title={`当前站位：${position}`}>
        <span>站位</span>
        {positions.map(({ id, name }) => <button type="button" className="small-button" key={id} aria-pressed={presetId === id} disabled={busy}
          title={`使用站位预设：${displayPresetLabel(project, character.id, id)}`}
          onClick={() => apply('调整角色站位', draft => setCreatorPosition(draft, selection, id))}>{name}</button>)}
      </div>
      <div className="module-actor-buttons" role="group" aria-label="显示范围">
        {(['line', 'persistent'] as const).map(value => <button type="button" className="small-button" key={value} disabled={busy} aria-pressed={lifetime === value}
          title={value === 'persistent' ? '换句、换背景后仍显示，直到明确隐藏' : '推进台词后自动离场；跟随说话人时不打断前文的持续显示'}
          onClick={() => apply('调整角色显示范围', draft => setCreatorLifetime(draft, selection, value))}>{actorLifetimes[value]}</button>)}
      </div>
    </div>
    <div className="module-actor-row">
      <div className="module-actor-buttons" role="group" aria-label="角色入场">
        <span>入场</span>
        {entrances.map(([value, label]) => <button type="button" className="small-button" key={value} disabled={busy || animated} aria-pressed={!animated && entrance === value}
          onClick={() => apply('调整角色入场', draft => setCreatorEntrance(draft, selection, value))}>{label}</button>)}
      </div>
      <button type="button" className="small-button" disabled={busy} aria-describedby={help}
        onClick={() => apply('取消本句上场', draft => removeCreatorPortrait(draft, selection))}>取消本句上场</button>
    </div>
    <p>{!positions.some(item => item.id === presetId) && `当前站位：${position}。`}
      {portrait.characterId && '立绘独立于说话人，换角前请先取消本句上场。'}
      {!lifetime && '未指定显示范围，沿用原范围或在场景内显示。'}
      {!portrait.characterId && lifetime === 'line' && '跟随说话人时，前文已持续显示的角色仍会留场。'}
      {animated && '入场使用角色动画，请在「显示角色」中调整。'}
      拖动画面里的角色摆放位置，方向键可微调。</p>
    <p id={help}>取消只移除本句的「显示角色」，保留说话人。{exitHelp}</p>
  </>;
}

export function ModuleActorActions({ project, selection, line, assetUrl, busy, apply, create }: Props) {
  const actor = creatorActor(project, line);
  const current = actor.kind === 'show' || actor.kind === 'first' ? actor : undefined;
  const cannotReplace = busy || !!current?.portrait?.characterId || actor.kind === 'blocked';
  const needsPortrait = actor.kind === 'empty' && line.speakerId && !effectiveCharacter(project, line.speakerId)?.expressions.length;
  return <div className="module-actor-actions" role="group" aria-label="本句角色">
    <div className="module-action-row">
      {!!project.characters.length && <select aria-label="选择角色并上场" disabled={cannotReplace} value={current?.character.id ?? ''} onChange={event => {
        const id = event.target.value;
        if (id) apply('让角色说话并上场', draft => showCreatorSpeaker(draft, selection, id));
      }}>
        <option disabled value="">选择角色并上场…</option>
        {project.characters.map(character => {
          const ready = !!effectiveCharacter(project, character.id)?.expressions.length;
          return <option key={character.id} value={character.id} disabled={!ready}>{character.name}{ready ? '' : '（无立绘）'}</option>;
        })}
      </select>}
      <button type="button" className="small-button" disabled={cannotReplace} onClick={create}><Plus size={14} />新建角色</button>
    </div>
    {actor.kind === 'first' && <div className="module-action-row module-actor-first">
      <span>为「{actor.character.name}」添加首张立绘，设为默认表情并在本句上场。</span>
      <UiAssetSelect key={`${project.id}/${selection.nodeId}/${selection.lineId}/${actor.character.id}`} project={project} assetUrl={assetUrl}
        kind="image" category="portrait" label="说话人首张立绘" buttonLabel="选择立绘并上场" buttonOnly allowEmpty={false} disabled={busy}
        onChange={id => { if (id) apply('添加首张立绘并上场', draft => addCreatorFirstExpression(draft, selection, actor.character.id, id)); }} />
    </div>}
    {actor.kind === 'show' && <PortraitControls project={project} selection={selection} assetUrl={assetUrl} actor={actor} busy={busy} apply={apply} />}
    {actor.kind === 'blocked' && <p role="status">{actor.problem}</p>}
    {actor.kind === 'empty' && <p>{needsPortrait
      ? '当前说话人没有可用立绘，请在角色的「表情」页检查继承关系和默认表情。'
      : '选择角色后会同时设置说话人和立绘。只改署名请用对白旁的下拉框。'}{exitHelp}</p>}
  </div>;
}

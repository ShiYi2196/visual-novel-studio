import { Crosshair } from 'lucide-react';
import { useMemo } from 'react';
import { blueprintInputValue } from '../core/blueprint';
import { interactionBlueprintProject } from '../core/blueprint-interaction';
import { uiPlaybackAnimation, uiPlaybackClips, uiPlaybackTargets, type PlaybackKind } from '../core/blueprint-ui-playback';
import { blueprintUiPropertyRows } from '../core/blueprint-ui-property-batch';
import type { Project, UiComponent } from '../core/model';
import { uiPages } from '../core/ui-pages';
import { uiPlaybackPlacementHint } from '../core/ui-player-capabilities';
import { uiSpineNamedChoices } from '../core/ui-spine';
import type { BlueprintFieldProps } from './BlueprintNodeFields';
import { IconButton } from './components';

type FieldProps = BlueprintFieldProps & { label: string; surface: 'card' | 'inspector' };
const targetNames = { video: '视频组件', spine: '骨骼组件', audio: '音频组件', preset: '可显示的对象或组件' };

export function PlaybackTargetField({ project, graph, node, edit, kind, label, surface, onLocateComponent }: FieldProps & {
  kind: PlaybackKind; onLocateComponent?: (id: string) => void;
}) {
  const uiInstanceId = typeof node.properties.uiInstanceId === 'string' && node.properties.uiInstanceId || graph.uiInstanceId;
  const targets = useMemo(() => uiPlaybackTargets(project, { uiPageId: graph.uiPageId, uiInstanceId }, kind), [project, graph.uiPageId, uiInstanceId, kind]);
  const current = String(blueprintInputValue(node, 'componentId') ?? '');
  const selected = targets.find(item => item.component.id === current);
  const missing = current && !selected;
  const available = targets.some(item => !item.problem);
  const name = targetNames[kind];
  const prompt = available ? '请选择' + name : (graph.uiPageId ? '本页' : '') + (kind === 'preset' ? '没有' : '没有独立') + name;
  const external = !!selected && !!graph.uiPageId && selected.pageId !== graph.uiPageId;
  const hint = useMemo(() => {
    if (missing) return '原目标不在当前页面或方案中，请重新选择。';
    if (!available && !targets.length) return '请先在设计中添加' + name + '。';
    if (!available || selected?.problem) return selected?.problem ?? targets[0]?.problem;
    if (external) return '常驻音源跨页生效，请在常驻画布中编辑。';
    if (selected) return uiPlaybackPlacementHint(interactionBlueprintProject(project, { uiInstanceId }), selected.component.page, selected.pageId);
  }, [project, missing, available, name, targets, selected, uiInstanceId, external]);
  const control = <div className="blueprint-value-input"><select aria-label={label} aria-description={hint} value={current}
    title={hint ?? selected?.label ?? prompt} onChange={event => {
      const next = event.currentTarget.value;
      const target = targets.find(item => item.component.id === next && !item.problem);
      if (next && !target) return;
      edit(draft => {
        draft.properties.componentId = next;
        if (target && draft.type === 'playSpine' && !graph.links.some(link => link.toNodeId === draft.id && link.toPinId === 'animation')) {
          draft.properties.animation = uiPlaybackAnimation(project, target.component, blueprintInputValue(draft, 'animation'));
        }
      });
    }}>
    <option value="">{prompt}</option>
    {missing && <option value={current} disabled>原目标已失效，请重新选择</option>}
    {targets.map(({ component, label: text, problem }) => <option key={component.id} value={component.id} disabled={!!problem}>{text}{problem && '（重复行）'}</option>)}
  </select></div>;
  return <>{onLocateComponent && !external ? <div className="blueprint-reference-value">{control}<IconButton title={label + ' · 在设计中定位'} disabled={!selected} onClick={() => onLocateComponent(current)}><Crosshair size={13} /></IconButton></div> : control}
    {hint && surface === 'inspector' && <small className="blueprint-playback-hint" role="status">{hint}</small>}
  </>;
}

export function PlaybackClipField({ project, graph, node, edit, label, surface }: FieldProps) {
  const choices = useMemo(() => {
    const clips = uiPlaybackClips(project, graph);
    const pages = graph.uiPageId ? undefined : new Map(uiPages(project).map(page => [page.id, page.name]));
    const counts = new Map<string, number>();
    return clips.map(clip => {
      const scope = pages && [pages.get(clip.pageId), clip.pageId.startsWith('ui:') && (clip.uiInstanceId && clip.uiInstanceId !== 'base'
        ? project.ui.instances?.find(instance => instance.id === clip.uiInstanceId)?.name : '默认方案')].filter(Boolean).join(' / ');
      const name = scope ? scope + ' / ' + clip.name : clip.name;
      const order = (counts.get(name) ?? 0) + 1;
      counts.set(name, order);
      return { clip, name, order };
    }).map(({ clip, name, order }) => ({ id: clip.id, text: name + (counts.get(name)! > 1 ? ' #' + order : '') + ' · ' + clip.duration + ' 秒' }));
  }, [project, graph.uiPageId, graph.uiInstanceId]);
  const current = String(node.properties.animationId ?? '');
  const selected = choices.find(choice => choice.id === current);
  const missing = current && !selected;
  const previous = missing && project.ui.animations?.find(clip => clip.id === current);
  const hint = missing ? previous ? '原动画不在当前页面或方案中，请重新选择。' : '原动画已不存在，请重新选择。'
    : !choices.length ? '请先在设计中创建界面动画。' : undefined;
  return <><select aria-label={label} value={current} title={hint ?? selected?.text} aria-description={hint} onChange={event => {
    const animationId = event.currentTarget.value;
    edit(target => { target.properties.animationId = animationId; });
  }}>
    <option value="">{choices.length ? '请选择界面动画' : '没有可用的界面动画'}</option>
    {missing && <option value={current} disabled>{previous ? '其他页面或方案 · ' + previous.name : '原动画已失效，请重新选择'}</option>}
    {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.text}</option>)}
  </select>{hint && surface === 'inspector' && <small className="blueprint-playback-hint" role="status">{hint}</small>}</>;
}

function animationChoices(project: Project, graph: BlueprintFieldProps['graph'], component?: UiComponent) {
  const asset = component?.kind === 'spine' && project.assets.find(item => item.kind === 'spine' && item.id === component.assetId);
  const canSwap = !asset || !graph.uiPageId || graph.nodes.some(item => item.type === 'setUiProperty'
    && blueprintUiPropertyRows(item).some(row => row.property === 'spineAsset')
    && (blueprintInputValue(item, 'componentId') === component?.id || graph.links.some(link => link.toNodeId === item.id && link.toPinId === 'componentId')));
  const choices: Record<string, string> = canSwap ? uiSpineNamedChoices(project.assets, 'animation') : {};
  const animations = asset && asset.spine?.animations;
  const current = animations ? new Map(animations.map(item => [item.name, item.duration])) : new Map<string, number>();
  return { current, source: asset && asset.name, others: Object.entries(choices).filter(([name]) => !current.has(name)) };
}

export function PlaybackAnimationField({ project, graph, node, edit, component, label, surface }: FieldProps & { component?: UiComponent }) {
  const { current, source, others } = useMemo(() => animationChoices(project, graph, component), [project, graph, component]);
  const selected = String(blueprintInputValue(node, 'animation') ?? '');
  const missing = selected && !current.has(selected) && !others.some(([name]) => name === selected);
  const hint = selected && source && !current.has(selected) ? '当前素材没有这个动作，Godot 试玩时请选用当前素材的动作。' : missing ? '原动作已不存在，请重新选择。' : undefined;
  const alternatives = others.map(([name, text]) => <option key={name} value={name}>{text}</option>);
  return <><div className="blueprint-value-input"><select aria-label={label} value={selected} title={hint ?? (source || undefined)} aria-description={hint} onChange={event => {
    const animation = event.currentTarget.value;
    edit(target => { target.properties.animation = animation; });
  }}>
    <option value="">请选择动画</option>
    {missing && <option value={selected} disabled>原值不可用 · {selected}</option>}
    {source && <optgroup label={'当前素材 · ' + source}>{[...current].map(([name, duration]) => <option key={name} value={name}>{name} · {duration.toFixed(2)} 秒</option>)}</optgroup>}
    {source ? !!others.length && <optgroup label="换素材后可用（编辑预演）">{alternatives}</optgroup> : alternatives}
  </select></div>{hint && surface === 'inspector' && <small className="blueprint-playback-hint" role="status">{hint}</small>}</>;
}

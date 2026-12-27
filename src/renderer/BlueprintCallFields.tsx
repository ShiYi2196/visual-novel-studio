import { BlueprintValueInput } from './BlueprintValueInput';
import { useBlueprintInputSources, type StoryInputTarget } from './BlueprintInputSources';
import { SharedColorInput } from './SharedColorPicker';
import { behaviorScriptTextWriteInputs } from '../core/behavior-script-authoring';
import { ActorInstanceField, ActorLifetimeSelect } from './ActorInstanceFields';
import type { ShowActor } from '../core/actor-instance';
import { effectiveCharacter, type BlueprintGraph, type BlueprintPin, type Project, type BlueprintValue } from '../core/model';
import { defaultBlueprintValue } from '../core/blueprint';
import { blueprintActorInstanceTargets, blueprintInputTarget, speakerExpression, rawSavedBlueprintAction } from '../core/blueprint-authoring';
import { visualInputFields } from '../core/visual-object';
import { UiAssetSelect } from './AssetPicker';
import type { AssetUrl } from './StageEditor';
import { browserBridge } from './browserBridge';
import { CharacterPresetSelect, CharacterFramingSelect } from './CharacterPresets';
import { blueprintAssetFilter } from '../core/blueprint-assets';
import { audioBusNames } from '../core/audio-clip';
import { projectStageObjects } from '../core/stage-object-projection';
import { VisualVariableNumberInput, visualVariableChoices, visualVariableNumberSettings } from './VisualVariableNumberInput';

export function BlueprintParameterValue({ project, graph, pin, value, onChange, assetUrl, speakerId, label = pin.name, compact = false, componentIds }: {
  project: Project; graph: BlueprintGraph; pin: BlueprintPin; value: BlueprintValue; onChange: (value: BlueprintValue) => void; assetUrl?: AssetUrl; speakerId?: string; label?: string; compact?: boolean; componentIds?: string[];
}) {
  const target = blueprintInputTarget(graph, pin.id, project);
  const actorTargets = pin.dataType === 'string' ? blueprintActorInstanceTargets(graph, pin.id, project) : [];
  const writesText = pin.dataType === 'component' && behaviorScriptTextWriteInputs(graph).has(pin.id);
  const common = (options: { min?: number; max?: number; step?: number } = {}) => <BlueprintValueInput compact={compact} project={project} type={pin.dataType} value={value} label={label} writesText={writesText} componentIds={writesText ? componentIds : undefined} {...options} onChange={next => {
    // Clearing a reference means an explicit empty input. Only the override
    // checkbox restores the graph default; unfinished numeric text stays local.
    if (next === undefined) { if (pin.dataType === 'uiTransform') onChange({}); else if (['character', 'scene', 'ui', 'component', 'string'].includes(pin.dataType)) onChange(''); }
    else onChange(next);
  }} />;
  if (pin.dataType === 'stageObject') {
    const objects = projectStageObjects(project);
    return <select aria-label={label} value={String(value)} onChange={event => onChange(event.target.value)}>
      <option value="">选择舞台对象</option>
      {value && !objects.some(object => object.id === value) ? <option value={String(value)}>原对象已不存在</option> : null}
      {objects.map(object => <option key={object.id} value={object.id}>{object.label} · {object.subtitle}</option>)}
    </select>;
  }
  if (actorTargets.length && typeof value === 'string') {
    const actor = actorTargets.length === 1 ? actorTargets[0] : undefined;
    const characterId = actor?.type === 'showCharacter' && !actor.properties.characterId ? speakerId : typeof actor?.properties.characterId === 'string' ? actor.properties.characterId : undefined;
    return <ActorInstanceField project={project} characterId={characterId} value={String(value ?? '')} label={label} onChange={value => onChange(value ?? '1')} />;
  }
  const expression = pin.dataType === 'string' && target.pinId === 'expressionId';
  const characterId = target.node?.type === 'showCharacter' && !target.node.properties.characterId ? speakerId : String(target.node?.properties.characterId ?? '');
  const character = effectiveCharacter(project, characterId ?? '');
  if (pin.dataType === 'character' && typeof value === 'string' && target.pinId === 'characterId' && target.node?.type === 'showCharacter') return <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}><option value="">当前台词角色（自动）</option>{value && !project.characters.some(c => c.id === value) && <option value={value}>原角色已不存在：{value}</option>}{project.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>;
  if (pin.dataType === 'string' && target.pinId === 'lifetime' && target.node?.type === 'showCharacter') {
    if (value !== '' && value !== 'line' && value !== 'persistent') return common();
    return <ActorLifetimeSelect value={(value || undefined) as ShowActor['lifetime']} label={label} onChange={value => onChange(value ?? '')} />;
  }
  if (pin.dataType === 'string' && typeof value === 'string' && target.pinId === 'presetId' && target.node?.type === 'showCharacter') return <CharacterPresetSelect project={project} characterId={characterId} value={value} label={label} onChange={onChange} />;
  if (pin.dataType === 'string' && target.pinId === 'framingId' && target.node?.type === 'showCharacter') return <CharacterFramingSelect project={project} characterId={characterId} value={String(value ?? '')} label={label} onChange={onChange} />;
  const url = assetUrl ?? (id => { const asset = project.assets.find(asset => asset.id === id); return asset ? (window.studio ?? browserBridge).assetUrl(asset.path) : undefined; });
  if (expression && character && typeof value === 'string') {
    const expressions = character.expressions;
    const selected = speakerExpression(project, characterId, value);
    return <div className="blueprint-expression-value"><select aria-label={label} value={value} onChange={event => onChange(event.target.value)}><option value="">角色默认表情</option>{value && !expressions.some(item => item.id === value) && <option value={value}>{selected ? `表情名称引用：${selected.name}` : `原表情已不存在：${value}`}</option>}{expressions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{selected && <img alt={`表情预览：${selected.name}`} src={url(selected.assetId)} />}</div>;
  }
  const object = target.node && rawSavedBlueprintAction(target.node);
  const field = object?.kind === 'visual' ? visualInputFields(object).find(field => 'object_' + field.key === target.pinId) : undefined;
  const property = field?.path.at(-1);
  // These text-effect limits are specific to blueprint inputs (opacity steps by .05) and
  // must be decided before the shared timeline number settings, which would claim the same fields.
  if (pin.dataType === 'number' && (property === 'outlineWidth' || property === 'shadowBlur' || property === 'outlineOpacity' || property === 'shadowOpacity')) {
    const opacity = property === 'outlineOpacity' || property === 'shadowOpacity';
    return common({ min: 0, max: opacity ? 1 : undefined, step: opacity ? .05 : 1 });
  }
  if (pin.dataType === 'number' && typeof value === 'number') {
    const settings = object?.kind === 'visual' && field ? visualVariableNumberSettings(object, field.path) : object?.kind === 'audioClip' && target.pinId === 'clip_volume' ? { min: 0, max: 1, step: 1, factor: 100, unit: '%' } : undefined;
    if (settings) return <VisualVariableNumberInput settings={settings} value={value} onValue={onChange} aria-label={label} />;
  }
  const choices = object?.kind === 'visual' && field ? visualVariableChoices(object, field.path) : object?.kind === 'audioClip' && target.pinId === 'clip_bus' ? audioBusNames : undefined;
  if (pin.dataType === 'string' && typeof value === 'string' && choices) return <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{!Object.hasOwn(choices, value) && <option value={value} disabled>{value || '未设置'}</option>}{Object.entries(choices).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>;
  if (pin.dataType === 'string' && (property === 'outlineColor' || property === 'shadowColor') && typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return <SharedColorInput label={label} hexLabel={label} value={value} allowAlpha={false} revision={`${project.id}/${pin.id}`} onChange={onChange} />;
  if (pin.dataType === 'asset') {
    const { kind, category } = blueprintAssetFilter(project, graph, pin);
    return <UiAssetSelect buttonOnly={compact} project={project} kind={kind} category={category} allowEmpty={!pin.required} value={String(value) || undefined} onChange={value => onChange(value ?? '')} label={label} assetUrl={url} empty={kind === 'font' ? '使用对象原字体' : '无'} />;
  }
  if (pin.dataType === 'string' && typeof value === 'string' && target.pinId === 'effect' && target.node?.type === 'showChapter') return <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{!['', 'ink', 'fade', 'none'].includes(value) && <option value={value}>原效果已不存在：{value}</option>}<option value="">作品默认</option><option value="ink">笔触消散</option><option value="fade">淡入淡出</option><option value="none">无动画</option></select>;
  if (pin.dataType === 'string' && typeof value === 'string' && target.pinId === 'direction' && target.node?.type === 'shake') return <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{!['vertical', 'horizontal'].includes(value) && <option value={value}>原方向不可用：{value}</option>}<option value="vertical">纵向</option><option value="horizontal">横向</option></select>;
  if (expression && typeof value === 'string') return <input aria-label={label} value={value} placeholder="留空使用角色默认表情" onChange={event => onChange(event.target.value)} />;
  return common();
}

interface BlueprintCallProps {
  project: Project; graph?: BlueprintGraph; inputs?: Record<string, BlueprintValue>; onChange: (inputs: Record<string, BlueprintValue> | undefined) => void; assetUrl?: AssetUrl; speakerId?: string; compact?: boolean;
  storyTarget?: StoryInputTarget;
}

export function BlueprintCallFields(props: BlueprintCallProps) {
  return props.storyTarget ? <StoryBlueprintCallFields {...props} /> : renderCallFields(props);
}

function StoryBlueprintCallFields(props: BlueprintCallProps) {
  const sources = useBlueprintInputSources(props.project, props.graph, props.storyTarget);
  return renderCallFields(props, sources);
}

function renderCallFields({ project, graph, inputs = {}, onChange, assetUrl, speakerId, compact = false }: BlueprintCallProps, sources?: ReturnType<typeof useBlueprintInputSources>) {
  if (graph?.native) return <><p className="blueprint-note" role="alert">「{graph.name}」来自已停用的 Ren’Py 扩展，请改用普通蓝图。原调用参数已保留。</p>{sources?.notices}</>;
  if (!graph?.exposedInputs.length) return sources?.notices ?? null;
  const change = (id: string, value?: BlueprintValue) => { const next = { ...inputs }; if (value === undefined) delete next[id]; else next[id] = value; onChange(Object.keys(next).length ? next : undefined); };
  return <div className="blueprint-call-inputs">{graph.chapterVariant && <p className="chapter-variant-note">{graph.chapterVariant === 'image' ? '图片版 · 文字标题可选用“章节进入演出文字版”' : '文字版 · 两行小字、标题与右侧字可分别编辑'}</p>}{graph.exposedInputs.map(pin => {
    const fallback = pin.defaultValue ?? defaultBlueprintValue(pin.dataType);
    const override = Object.hasOwn(inputs, pin.id);
    const source = sources?.forPin(pin);
    const editor = <fieldset disabled={!override}>
      <BlueprintParameterValue project={project} graph={graph} pin={pin} value={override ? inputs[pin.id] : fallback}
        onChange={value => change(pin.id, value)} assetUrl={assetUrl} speakerId={speakerId} compact={compact} />
    </fieldset>;
    return <div key={pin.id} className="blueprint-call-parameter">
      <label className="blueprint-parameter-label">
        <input type="checkbox" aria-label={'单独设置' + pin.name} checked={override || !!source?.bound} onChange={event => {
          if (source) source.setFixed(event.target.checked);
          else change(pin.id, event.target.checked ? fallback : undefined);
        }} />
        <span title={pin.description}>{pin.name}{compact && pin.required && '（必填）'}</span>
      </label>
      {source ? <div className="blueprint-input-controls">{source.select}{!source.bound && editor}</div> : editor}
    </div>;
  })}{sources?.notices}</div>;
}

import { blueprintInputValue, blueprintPin } from '../core/blueprint';
import { blueprintUiPropertyDefinition } from '../core/blueprint-ui-property-batch';
import type { UiPropertySlot } from '../core/blueprints/lowering';
import type { BlueprintGraph, BlueprintNode, Project, UiComponent, VariableValue } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiBlueprintObjectInput, uiBlueprintObjectTarget } from '../core/ui-blueprint-object-reference';
import { uiControllerPageInputs } from '../core/ui-controller-page-ports';
import { uiLayoutPropertyFields } from '../core/ui-layout';
import { uiComponentRegionFields } from '../core/ui-component-region';
import { uiEventInActiveInstance, uiGraphOnPage, uiPageControllerProjection } from '../core/ui-logic';
import { uiProperties, uiPropertyApplies, uiPropertyDefault, uiPropertyValueProblem, type UiProperty } from '../core/ui-properties';
import { uiPropertyControlFor, uiPropertyControlSourceProblem } from '../core/ui-property-control';
import { uiRepeatRow } from '../core/ui-repeat';
import type { UiVideoOperation } from '../core/ui-video';
import { uiSpineSpeedProblem } from '../core/ui-spine';
import { uiPlaybackLocations, uiPlaybackRowProblem } from '../core/ui-player-capabilities';
import { godotUiAnimation, isGodotAnimationNode } from './godot-ui-animations';
import { godotUiAudioCommand, isGodotAudioNode, type GodotUiAudioControl, type GodotUiAudioUsage } from './godot-ui-audio';
import type { GodotUiBindings } from './godot-ui-bindings';

type Definition = {
  componentId: string; property: UiProperty; name: string; initial: VariableValue;
  min?: number; max?: number; integer?: boolean; options?: string[]; color?: boolean; parameterId?: string;
};

const supported = new Set<UiProperty>([
  'x', 'y', 'width', 'height', ...Object.keys(uiLayoutPropertyFields) as UiProperty[], ...Object.keys(uiComponentRegionFields) as UiProperty[],
  'visible', 'active', 'enabled', 'selected', 'opacity', 'text', 'tooltip', 'value', 'fontSize', 'align',
  'background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground',
  'textColor', 'hoverTextColor', 'selectedTextColor', 'disabledTextColor', 'outlineColor', 'outlineWidth', 'outlineOpacity',
  'shadowX', 'shadowY', 'shadowColor', 'shadowOpacity', 'shadowBlur', 'shadowSpread', 'borderWidth', 'borderColor', 'radius',
]);

type VideoControl = { componentId: string; operation: UiVideoOperation };
type SpineControl = { componentId: string; operation: 'playSpine' | 'pauseSpine' | 'setSpineSpeed'; animations?: string[] };
type AnimationControl = ReturnType<typeof godotUiAnimation>['control'];

function spineCommand(node: BlueprintNode) {
  return node.type === 'playSpine' || node.type === 'pauseSpine' || node.type === 'setSpineSpeed' ? node.type : undefined;
}

function videoCommand(node: BlueprintNode) {
  switch (node.type) {
    case 'playUiVideo': return { operation: 'play', pinId: 'restart' } as const;
    case 'pauseUiVideo': return { operation: 'pause', pinId: 'paused' } as const;
    case 'stopUiVideo': return { operation: 'stop', pinId: 'stop' } as const;
  }
}

function propertyNode(node: BlueprintNode) {
  return node.type === 'getUiProperty' || node.type === 'getUiDefault' || node.type === 'resetUiProperty' || node.type === 'setUiProperty'
    || !!videoCommand(node) || !!spineCommand(node) || isGodotAudioNode(node) || isGodotAnimationNode(node);
}

function componentTarget(project: Project, graph: BlueprintGraph, node: BlueprintNode, components: UiComponent[]) {
  if (!node.pins.some(pin => pin.id === 'componentId')) return;
  const source = uiBlueprintObjectInput(graph, node, 'componentId');
  if (source) return uiBlueprintObjectTarget(project, graph, source, components);
  if (graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'componentId')) return;
  return components.find(component => component.id === blueprintInputValue(node, 'componentId'));
}

function propertyDefinition(componentId: string, property: UiProperty, initial: VariableValue, parameterId?: string): Definition {
  const { name, min, max, integer, options, color } = uiProperties[property];
  return { componentId, property, initial, name, min, max, integer, options: options && Object.keys(options), color, parameterId };
}

function propertySlot(project: Project, graph: BlueprintGraph, node: BlueprintNode, components: UiComponent[], supportsMedia: boolean) {
  const target = componentTarget(project, graph, node, components);
  if (target?.audioSource) throw new Error('音源暂不支持动态读写属性，请使用播放、暂停或停止音频节点');
  if (!target || target.repeat || uiRepeatRow(components, target) || target.stageDisplay || target.dialogueIndicator
      || !(supportsMedia && target.kind === 'video') && !['text', 'button', 'image', 'progress', 'panel'].includes(target.kind)) throw new Error('请选择本页中可独立显示的组件，不能跨页或修改列表行');
  const definition = node.type === 'setUiProperty' ? blueprintUiPropertyDefinition(node) : {
    rows: [{ property: String(node.properties.property ?? 'visible'), id: 'value', writeMode: 'override' }], problems: [],
  };
  if (!definition.rows || definition.problems.length) throw new Error(definition.problems[0] ?? '组件属性列表无效');
  const properties = new Map<string, Definition>();
  const rows = definition.rows.map(row => {
    const property = row.property as UiProperty;
    const info = Object.hasOwn(uiProperties, property) && uiProperties[property];
    if (!info || !supported.has(property) || !uiPropertyApplies(target, property, project)) throw new Error(`此组件暂不支持修改「${info ? info.name : property}」`);
    const editing = node.type === 'setUiProperty' || node.type === 'resetUiProperty';
    const controlled = uiPropertyControlFor(project, target, property)?.control;
    if (editing && !info.writable) throw new Error(`「${info.name}」只允许读取`);
    if (node.type !== 'getUiDefault') {
      if (controlled?.mode === 'follow' || Object.hasOwn(uiControllerPageInputs(target) ?? {}, property)
        || property === 'text' && (target.binding || target.parameterId)
        || property === 'visible' && target.visibleWhen || property === 'enabled' && target.enabledWhen || property === 'selected' && target.selectedWhen) {
        throw new Error(`「${info.name}」已有单向关联，请在事件中使用来源参数`);
      }
      if (target.binding === 'dialogue' && ['fontSize', 'textColor', 'align'].includes(property)) throw new Error('正文样式由当前台词控制');
      if (controlled) {
        const problem = uiPropertyControlSourceProblem(project, target, property, controlled);
        if (problem || !controlled.parameterId) throw new Error(problem ?? '双向同步需要可写的作品参数');
      } else if (row.writeMode === 'source') throw new Error(`「${info.name}」没有可写的同步参数`);
    }
    const initial = uiPropertyDefault(project, target, property, components);
    const key = `${property}:${target.id}`;
    const invalid = uiPropertyValueProblem(project, property, initial);
    if (invalid) throw new Error(invalid);
    if (node.type === 'setUiProperty' && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === row.id)) {
      const issue = uiPropertyValueProblem(project, property, blueprintInputValue(node, row.id));
      if (issue) throw new Error(issue);
    }
    if (node.type !== 'getUiDefault') properties.set(key, propertyDefinition(target.id, property, initial, controlled?.parameterId));
    return { pinId: row.id, key, type: info.type, initial };
  });
  return { properties, slot: { componentId: target.id, rows } };
}

export function godotUiProperties(project: Project, gamePage = false, mediaPages: ReadonlySet<string> = new Set()) {
  const pages = new Map<string, ReturnType<typeof prepare>>();
  function prepare(pageId: string, included?: ReadonlySet<string>) {
    const supportsMedia = gamePage || mediaPages.has(pageId);
    const excluded = new Set<BlueprintNode>();
    const declarations = new Map<string, Definition>();
    const videoControls = new Map<string, VideoControl>();
    const spineControls = new Map<string, SpineControl>();
    const audioControls = new Map<string, GodotUiAudioControl>();
    const audioCommands = new Map<BlueprintNode, ReturnType<typeof godotUiAudioCommand>>();
    const animationControls = new Map<string, AnimationControl>();
    const targets = new Map<string, Map<UiProperty, string>>();
    const slots = new Map<BlueprintNode, UiPropertySlot | Error>();
    function declare(key: string, declaration: Definition) {
      declarations.set(key, declaration);
      const target = targets.get(declaration.componentId) ?? new Map<UiProperty, string>();
      target.set(declaration.property, key);
      targets.set(declaration.componentId, target);
    }
    let components: UiComponent[] | undefined;
    for (const graph of projectGraphs(project)) {
      if (graph.kind !== 'ui' || graph.uiPageId !== pageId || !uiGraphOnPage(project, graph, pageId)) continue;
      if (!graph.nodes.some(propertyNode)) continue;
      if (included) {
        components ??= uiPageControllerProjection(project, pageId).components;
        const missing = new Set<string>();
        for (const node of graph.nodes) {
          if (!propertyNode(node)) continue;
          const target = componentTarget(project, graph, node, components);
          if (target && !included.has(target.id)) missing.add(node.id);
        }
        for (const id of missing) for (const link of graph.links) {
          if (link.toNodeId === id && link.toPinId === 'exec_in') missing.add(link.fromNodeId);
          if (link.fromNodeId === id && link.toPinId !== 'exec_in') missing.add(link.toNodeId);
        }
        for (const node of graph.nodes) {
          if (!node.type.startsWith('event')) continue;
          const owner = node.properties.componentId;
          if (missing.has(node.id) || typeof owner === 'string' && owner && !included.has(owner)) excluded.add(node);
        }
      }
      const reachable = new Set(graph.nodes.filter(node => !excluded.has(node)
        && !(pageId === project.gameRuntime?.pageId && (node.type === 'eventTimer' || node.type === 'eventKey')) && (node.type === 'event'
        || node.type.startsWith('event') && uiEventInActiveInstance(project, node))).map(node => node.id));
      for (const id of reachable) for (const link of graph.links) {
        if (link.fromNodeId === id && link.toPinId === 'exec_in') reachable.add(link.toNodeId);
        if (link.toNodeId === id && link.toPinId !== 'exec_in') reachable.add(link.fromNodeId);
      }
      for (const node of graph.nodes) {
        if (!propertyNode(node) || !reachable.has(node.id)) continue;
        components ??= uiPageControllerProjection(project, pageId).components;
        try {
          if (isGodotAudioNode(node)) {
            const target = componentTarget(project, graph, node, components);
            const audio = godotUiAudioCommand(project, graph, node, components, target, supportsMedia);
            audioControls.set(audio.key, audio.control);
            slots.set(node, audio.slot);
            audioCommands.set(node, audio);
            continue;
          }
          if (isGodotAnimationNode(node)) {
            const target = componentTarget(project, graph, node, components);
            const animation = godotUiAnimation(project, graph, node, components, target, included);
            for (const { component, property } of animation.properties) {
              const initial = uiPropertyDefault(project, component, property, components);
              declare(property + ':' + component.id, propertyDefinition(component.id, property, initial));
            }
            animationControls.set(animation.key, animation.control);
            slots.set(node, animation.slot);
            continue;
          }
          const operation = spineCommand(node);
          if (operation) {
            const target = componentTarget(project, graph, node, components);
            if (!supportsMedia || target?.kind !== 'spine' || uiPlaybackRowProblem(project, components, target)) {
              throw new Error('骨骼播放操作只能选择当前页的独立骨骼组件，支持' + uiPlaybackLocations);
            }
            const asset = project.assets.find(item => item.id === target.assetId && item.kind === 'spine');
            if (!asset?.spine) throw new Error('骨骼组件尚未设置有效的骨骼素材');
            const key = operation + ':' + target.id;
            const wired = (pin: string) => graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin);
            const control: SpineControl = { componentId: target.id, operation };
            const rows: UiPropertySlot['rows'][number][] = [];
            function flag(pinId: string, field: string) {
              if (!wired(pinId) && typeof blueprintInputValue(node, pinId) !== 'boolean') throw new Error('骨骼播放操作需要有效的开关值');
              rows.push({ pinId, key: field, type: 'boolean', initial: true });
            }
            if (operation === 'playSpine') {
              const names = asset.spine.animations.map(item => item.name);
              const animation = blueprintInputValue(node, 'animation');
              const selected = wired('animation') ? names : names.filter(name => name === animation);
              if (!selected.length) throw new Error('当前骨骼素材没有所选动画');
              const animations = new Set([...spineControls.get(key)?.animations ?? [], ...selected]);
              if (animations.size > 32) throw new Error('单个骨骼组件最多预备 32 个动作，请改用固定动画名');
              control.animations = [...animations];
              rows.push({ pinId: 'animation', key, type: 'string', initial: '' });
              flag('loop', 'loop');
              flag('restart', 'restart');
            } else if (operation === 'pauseSpine') flag('paused', key);
            else {
              const problem = !wired('speed') && uiSpineSpeedProblem(blueprintInputValue(node, 'speed'));
              if (problem) throw new Error(problem);
              rows.push({ pinId: 'speed', key, type: 'number', initial: 1 });
            }
            spineControls.set(key, control);
            slots.set(node, { componentId: target.id, rows });
            continue;
          }
          const command = videoCommand(node);
          if (command) {
            const target = componentTarget(project, graph, node, components);
            if (!supportsMedia || target?.kind !== 'video' || uiPlaybackRowProblem(project, components, target)) {
              throw new Error('视频播放操作只能选择当前页的独立视频组件，支持' + uiPlaybackLocations);
            }
            if (command.operation === 'play' && !target.assetId) throw new Error('视频控件尚未设置视频素材');
            const { pinId, operation } = command;
            if (operation !== 'stop' && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === pinId)
              && typeof blueprintInputValue(node, pinId) !== 'boolean') throw new Error('视频播放操作需要有效的开关值');
            const key = node.type + ':' + target.id;
            videoControls.set(key, { componentId: target.id, operation });
            slots.set(node, { componentId: target.id, rows: [{ pinId, key, type: 'boolean', initial: false }] });
            continue;
          }
          if (pageId === project.gameRuntime?.pageId) throw new Error('常驻画布请通过作品参数控制组件属性');
          const { properties, slot } = propertySlot(project, graph, node, components, supportsMedia);
          slots.set(node, slot);
          for (const [key, declaration] of properties) declare(key, declaration);
        } catch (error) { slots.set(node, error instanceof Error ? error : new Error(String(error))); }
      }
    }
    function bindings(component: UiComponent, values: GodotUiBindings) {
      for (const [property, key] of targets.get(component.id) ?? []) {
        const { initial, parameterId } = declarations.get(key)!;
        if (parameterId) continue;
        const base = values[property] ?? { base: { kind: 'literal' as const, value: initial }, initial };
        if ('base' in base) values[property] = { ...base, override: { pageId, key } };
      }
    }
    function program(graph: BlueprintGraph) {
      if (!graph.nodes.some(propertyNode)) return { graph };
      const uiPropertySlots = new Map<string, UiPropertySlot>();
      const audio = new Map<string, GodotUiAudioUsage>();
      const nodes = graph.nodes.map(node => {
        if (!propertyNode(node)) return node;
        const slot = slots.get(node);
        if (slot instanceof Error) throw slot;
        if (!slot) throw new Error('组件属性需要在所属页面的事件图中使用');
        uiPropertySlots.set(node.id, slot);
        const command = audioCommands.get(node);
        if (command) {
          audio.set(node.id, command.usage);
          return command.rewritten;
        }
        const properties = { ...node.properties, componentId: slot.componentId };
        if (!videoCommand(node) && !spineCommand(node) && !isGodotAnimationNode(node)) return { ...node, properties };
        let pins = node.pins;
        if (node.type === 'stopUiVideo') pins = [...pins, blueprintPin('stop', '停止', 'input', 'boolean', true)];
        if ((node.type === 'playUiAnimation' || node.type === 'stopUiAnimationPlayback') && !pins.some(pin => pin.id === 'componentId')) {
          pins = [...pins, blueprintPin('componentId', '界面组件', 'input', 'component', slot.componentId)];
        }
        return { ...node, type: 'setUiProperty' as const, properties, pins };
      });
      const links = graph.links.filter(link => !(uiPropertySlots.has(link.toNodeId) && link.toPinId === 'componentId')
        && !(audio.has(link.toNodeId) && link.toPinId === 'assetId' && !audio.get(link.toNodeId)!.includeAllAudio));
      const used = new Set(links.map(link => link.fromNodeId));
      const retained = nodes.filter(node => used.has(node.id) || node.type !== 'getUiObjectComponent' && !(audio.size && node.type === 'literal'));
      const ids = new Set(retained.map(node => node.id));
      const kept = links.filter(link => ids.has(link.toNodeId));
      const objects = new Set(kept.map(link => link.fromNodeId));
      return { uiPropertySlots, audio, graph: { ...graph, nodes: retained.filter(node => node.type !== 'getUiObject' || objects.has(node.id)), links: kept } };
    }
    function fields(): { pageProperties?: Record<string, Definition>; videoControls?: Record<string, VideoControl>;
      spineControls?: Record<string, SpineControl>; animationControls?: Record<string, AnimationControl>; audioControls?: Record<string, GodotUiAudioControl> } {
      return { ...(declarations.size > 0 && { pageProperties: Object.fromEntries(declarations) }),
        ...(audioControls.size > 0 && { audioControls: Object.fromEntries(audioControls) }),
        ...(animationControls.size > 0 && { animationControls: Object.fromEntries(animationControls) }),
        ...(spineControls.size > 0 && { spineControls: Object.fromEntries(spineControls) }),
        ...(videoControls.size > 0 && { videoControls: Object.fromEntries(videoControls) }) };
    }
    return { bindings, program, fields, excluded, included };
  }
  return (pageId: string, included?: ReadonlySet<string>) => {
    if (included) return prepare(pageId, included);
    if (!pages.has(pageId)) pages.set(pageId, prepare(pageId));
    return pages.get(pageId)!;
  };
}

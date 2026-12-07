import { actorKey } from './actor-instance';
import { interpolateAnimationValue, stepProgress } from './animation-easing';
import type { BlueprintGraph, BlueprintNode, MinigameDefinition, Project } from './model';
import type { UiScriptBehavior } from './behavior-script-schema';
import { componentDefinitionV2 } from './component-v2-contract';
import type { ComponentEvent } from './component-v2-schema';
import type { PreviewStage } from './line-preview';
import type { PreviewVisual } from './preview-visuals';
import { projectGraphs } from './project-resources';
import { stageObjectEasings, stageObjectId, stageObjectProperties, type StageObjectEasing, type StageObjectMount, type StageObjectNumericProperty, type StageObjectProperty } from './stage-object-schema';
import { hasStageViewport, stageViewportMapping } from './stage-viewport';
import type { UiHierarchyRow } from './ui-hierarchy';
import { uiClipPolygon, uiIdentity, uiMultiply, uiPolygonBounds, uiRectPolygon, uiTransformPoint, uiTranslate, type UiMatrix, type UiPoint } from './ui-layout';
import { isUiStageDisplayActive } from './ui-stage-display';
import type { uiStagePreviewOutlet } from './ui-stage-preview';
import { visualPose } from './visual-object';

export const stageObjectComponentEvents = ['show', 'hide', 'click', 'timer', 'message'] as const;
export const stageObjectEventSupported = (event: string) => (stageObjectComponentEvents as readonly string[]).includes(event);

export const stageObjectLimits: Record<StageObjectNumericProperty, readonly [number, number]> = {
  x: [-4, 4], y: [-4, 4], scale: [.001, 4], rotation: [-3600, 3600], opacity: [0, 1],
};

type StagePose = Record<StageObjectNumericProperty, number> & { visible: boolean };
type PropertyValue = number | boolean;
type Animation = { from: number; to: number; at: number; duration: number; easing: StageObjectEasing; alive?: () => boolean };
type ObjectState = { mount: StageObjectMount; live?: StagePose; overrides: Partial<StagePose>; animations: Map<StageObjectNumericProperty, Animation> };
const propertyKnown = (key: string): key is StageObjectProperty => Object.hasOwn(stageObjectProperties, key);
const easingKnown = (value: unknown): value is StageObjectEasing => typeof value === 'string' && (stageObjectEasings as readonly string[]).includes(value);
const finiteBetween = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

export interface StagePreviewHost {
  get: (objectId: unknown) => string | undefined;
  current: () => string | undefined;
  read: (objectId: unknown, property: string) => PropertyValue | undefined;
  write: (objectId: unknown, property: string, value: unknown) => void;
  animate: (objectId: unknown, property: string, value: unknown, duration: unknown, easing: unknown) => void;
  hide: (objectId: unknown, hidden: unknown) => void;
  finish?: (result: string) => void;
}

export interface StagePreviewHotspotOptions {
  outlet?: ReturnType<typeof uiStagePreviewOutlet>;
  layers?: readonly { pageId: string; instance: number; hidden: boolean; components: readonly Pick<UiHierarchyRow, 'component' | 'visible' | 'geometry'>[] }[];
  outletReady?: boolean;
  mapStage?: boolean;
  shake?: UiPoint;
}

export function stageObjectPreviewBindings(project: Project, game: MinigameDefinition) {
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  return (game.stageObjects ?? []).flatMap(mount => {
    const hostId = stageObjectId(mount.target);
    return mount.components.flatMap(behavior => {
      const graph = graphs.get(behavior.graphId), definition = componentDefinitionV2(graph);
      if (!graph || graph.actionModule || !definition || !behavior.definition || behavior.version !== 2 || behavior.builtin || behavior.enabled === false) return [];
      return (definition.events ?? []).filter(event => stageObjectEventSupported(event.event)).map(event => ({ hostId, behavior, graph, event }));
    });
  });
}
export type StagePreviewBinding = { hostId: string; behavior: UiScriptBehavior; graph: BlueprintGraph; event: ComponentEvent };

export function createStageObjectPreview(project: Project, game: MinigameDefinition, sample: () => PreviewStage, now: () => number) {
  const states = new Map<string, ObjectState>((game.stageObjects ?? []).map(mount => [stageObjectId(mount.target), { mount, overrides: {}, animations: new Map() }]));
  const bindings = stageObjectPreviewBindings(project, game);
  const viewport = hasStageViewport(project) ? stageViewportMapping(project) : undefined;
  const frame = { x: 0, y: 0, width: project.width, height: project.height };
  const sourceClip = uiRectPolygon(frame);
  const viewportClip = viewport && (() => {
    const left = Math.min(project.width, Math.max(0, Math.round(Math.max(viewport.viewport.x, viewport.content.x))));
    const top = Math.min(project.height, Math.max(0, Math.round(Math.max(viewport.viewport.y, viewport.content.y))));
    const right = Math.min(project.width, Math.round(Math.min(viewport.viewport.x + viewport.viewport.width, viewport.content.x + viewport.content.width)));
    const bottom = Math.min(project.height, Math.round(Math.min(viewport.viewport.y + viewport.viewport.height, viewport.content.y + viewport.content.height)));
    return uiRectPolygon({ x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) });
  })();
  let closed = false;
  const sync = (stage = sample()) => {
    const departed: string[] = [];
    for (const [id, state] of states) {
      const target = state.mount.target;
      const actor = target.kind === 'actor' ? stage.actors.get(actorKey(target)) : undefined;
      const visual = target.kind === 'visual' ? stage.visuals.get(target.instanceId) : undefined;
      const pose = actor ?? (visual && !visual.blend?.exiting ? visualPose(visual.object, visual.elapsed) : undefined);
      if (!pose && state.live) { departed.push(id); state.animations.clear(); }
      state.live = pose && { x: pose.x, y: pose.y, scale: pose.scale, rotation: pose.rotation, opacity: pose.opacity, visible: true };
    }
    return departed;
  };
  const tick = (stage?: PreviewStage) => {
    if (closed) return [];
    const departed = sync(stage);
    for (const state of states.values()) for (const [key, animation] of state.animations) {
      if (!state.live || animation.alive?.() === false) { state.animations.delete(key); continue; }
      const duration = animation.easing === 'step' ? animation.duration : Math.max(.001, animation.duration);
      const progress = Math.min(1, Math.max(0, (now() - animation.at) / duration));
      const eased = animation.easing === 'step' ? stepProgress(progress) : animation.easing === 'ease' ? progress * progress * (3 - 2 * progress) : animation.easing === 'easeIn' ? progress * progress : animation.easing === 'easeOut' ? 1 - (1 - progress) ** 2 : progress;
      state.overrides[key] = interpolateAnimationValue(animation.from, animation.to, eased);
      if (progress >= 1) state.animations.delete(key);
    }
    return departed;
  };
  const lookup = (objectId: unknown) => !closed && typeof objectId === 'string' ? states.get(objectId) : undefined;
  const read = (objectId: unknown, property: string) => {
    if (!propertyKnown(property)) return;
    tick();
    const state = lookup(objectId);
    return state?.live ? state.overrides[property] ?? state.live[property] : undefined;
  };
  const write = (objectId: unknown, property: string, value: unknown) => {
    if (!propertyKnown(property)) return;
    tick();
    const state = lookup(objectId);
    if (!state?.live) return;
    if (property === 'visible') {
      if (typeof value !== 'boolean') throw new Error('舞台对象可见属性必须为开关。');
      state.overrides.visible = value; return;
    }
    if (!finiteBetween(value, ...stageObjectLimits[property])) throw new Error(`舞台对象变换数值无效：${property}`);
    state.animations.delete(property); state.overrides[property] = value;
  };
  const host = (current: () => string | undefined, alive?: () => boolean, finish?: (result: string) => void): StagePreviewHost => ({
    get: objectId => lookup(objectId) ? String(objectId) : undefined,
    current: () => { const id = current(); return lookup(id) ? id : undefined; },
    read, write,
    animate(objectId, property, value, duration, easing) {
      if (!propertyKnown(property) || property === 'visible') return;
      const start = read(objectId, property), state = lookup(objectId);
      if (!state?.live || typeof start !== 'number' || alive?.() === false) return;
      if (!finiteBetween(value, ...stageObjectLimits[property])) throw new Error(`舞台对象动画目标无效：${property}`);
      if (!finiteBetween(duration, 0, 3600)) throw new Error('舞台对象动画时长必须为 0～3600 秒。');
      if (!easingKnown(easing)) throw new Error('舞台对象缓动模式无效。');
      if (!duration) write(objectId, property, value);
      else state.animations.set(property, { from: start, to: value, at: now(), duration, easing, alive });
    },
    hide(objectId, hidden) {
      if (typeof hidden !== 'boolean') throw new Error('舞台对象隐藏值必须为开关。');
      write(objectId, 'visible', !hidden);
    },
    finish,
  });
  const active = (id: string) => !closed && !!states.get(id)?.live;
  const hotspots = (stage = sample(), options: StagePreviewHotspotOptions = {}) => {
    tick(stage);
    if (closed) return [];
    let matrix: UiMatrix = uiIdentity, clip = sourceClip;
    if (options.outlet) {
      const outlet = options.outlet;
      const layer = options.layers?.find(candidate => candidate.instance === outlet.instance);
      const row = layer?.components.find(candidate => candidate.component.id === outlet.componentId), geometry = row?.geometry;
      if (options.outletReady === false || !layer || layer.hidden || layer.pageId !== game.uiPageId || !row?.visible || !geometry?.visible || geometry.clippedOut || (row.component.style?.opacity ?? 1) <= 0 || !isUiStageDisplayActive(row.component)) return [];
      if (geometry.width <= 0 || geometry.height <= 0) return [];
      const factor = (row.component.stageDisplay!.fit === 'cover' ? Math.max : Math.min)(geometry.width / project.width, geometry.height / project.height);
      matrix = uiMultiply(geometry.renderMatrix, [factor, 0, 0, factor, (geometry.width - project.width * factor) / 2, (geometry.height - project.height * factor) / 2]);
      clip = uiClipPolygon(geometry.visiblePolygon, sourceClip);
    } else if (viewport && options.mapStage !== false) {
      matrix = [viewport.scale, 0, 0, viewport.scale, viewport.offsetX, viewport.offsetY];
      clip = viewportClip!;
    }
    const camera = stage.camera, angle = camera.rotation * Math.PI / 180;
    const cosine = Math.cos(angle) * camera.zoom, sine = Math.sin(angle) * camera.zoom;
    const centerX = project.width / 2, centerY = project.height / 2;
    const cameraMatrix: UiMatrix = [cosine, sine, -sine, cosine, centerX + camera.x * project.width - cosine * centerX + sine * centerY, centerY + camera.y * project.height - sine * centerX - cosine * centerY];
    const world = uiMultiply(cameraMatrix, uiTranslate(options.shake?.x ?? 0, options.shake?.y ?? 0));
    if (camera.zoom <= 0 || ![...matrix, ...world].every(Number.isFinite)) return [];
    return [...states].flatMap(([id, state]) => {
      const hotspot = state.mount.hotspot;
      if (!hotspot || !state.live || !bindings.some(binding => binding.hostId === id && binding.event.event === 'click')) return [];
      const { x, y, scale, rotation, opacity, visible } = { ...state.live, ...state.overrides };
      if (!visible || opacity <= 0) return [];
      const originX = x * project.width, originY = y * project.height, angle = rotation * Math.PI / 180;
      const width = project.width * scale, height = project.height * scale;
      const worldPolygon = uiRectPolygon({ x: hotspot.x * width, y: hotspot.y * height, width: hotspot.width * width, height: hotspot.height * height }).map((point): UiPoint => {
        const stageX = originX + point.x * Math.cos(angle) - point.y * Math.sin(angle), stageY = originY + point.x * Math.sin(angle) + point.y * Math.cos(angle);
        return uiTransformPoint(world, { x: stageX, y: stageY });
      });
      const polygon = uiClipPolygon(uiClipPolygon(worldPolygon, sourceClip).map(point => uiTransformPoint(matrix, point)), clip);
      const bounds = uiPolygonBounds(polygon);
      return polygon.length >= 3 && bounds.width > 0 && bounds.height > 0 ? [{ id, polygon, ...bounds }] : [];
    });
  };
  const projectStage = (stage: PreviewStage): PreviewStage => {
    if (closed) return stage;
    tick(stage);
    const actors = new Map(stage.actors), visuals = new Map(stage.visuals), actorBlends = new Map(stage.actorBlends);
    for (const state of states.values()) {
      if (!state.live || !Object.keys(state.overrides).length) continue;
      const { visible, ...pose } = state.overrides, target = state.mount.target;
      if (target.kind === 'actor') {
        const key = actorKey(target), actor = actors.get(key);
        if (!actor) continue;
        const projection = { ...actor, ...pose, ...(visible === false ? { opacity: 0 } : {}) };
        const blend = actorBlends.get(key);
        if (blend?.current) actorBlends.set(key, { ...blend, current: projection });
        actors.set(key, projection);
      } else {
        const visual = visuals.get(target.instanceId);
        if (!visual) continue;
        const overrides = visible === false ? { ...pose, opacity: 0 } : pose;
        const curves = { ...visual.object.curves };
        for (const key of Object.keys(overrides) as StageObjectNumericProperty[]) delete curves[key];
        const object = { ...visual.object, keyframes: visual.object.keyframes.map(key => ({ ...key, ...overrides })), curves };
        visuals.set(target.instanceId, { ...visual, object } satisfies PreviewVisual);
      }
    }
    return { ...stage, actors, visuals, actorBlends };
  };
  return { bindings, host, tick, active, hotspots, projectStage, animating: () => !closed && [...states.values()].some(state => state.animations.size > 0), close: () => { closed = true; states.clear(); } };
}

export function previewStageObjectData(host: StagePreviewHost | undefined, node: BlueprintNode, input: (id: string) => unknown): string | PropertyValue | undefined {
  if (!host) return;
  switch (node.type) {
    case 'getStageObject': return host.get(node.properties.stageObjectId);
    case 'getCurrentStageObject': return host.current();
    case 'getStageObjectProperty': return host.read(input('object'), String(node.properties.property ?? 'x'));
  }
}

export function previewStageObjectOperation(host: StagePreviewHost | undefined, node: BlueprintNode, input: (id: string) => unknown): void {
  if (!host) return;
  switch (node.type) {
    case 'setStageObjectProperty': return host.write(input('object'), String(node.properties.property ?? 'x'), input('value'));
    case 'animateStageObject': return host.animate(input('object'), String(node.properties.property ?? 'x'), input('value'), input('duration') ?? .3, input('easing') ?? 'linear');
    case 'hideStageObject': return host.hide(input('object'), input('hidden') ?? true);
    case 'finishMinigame': return host.finish?.(String(node.properties.result ?? 'success'));
  }
}

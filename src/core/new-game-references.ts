import { by, none, object, ownedIdentity, pageAddress, record, storyTargetAddress, use, visitShape, withReferenceContext, type ReferenceShape } from './reference-shapes';

const literal = none('剧情启动配置中的固定文字或值');
export const storyDirectoryAddress = (kind: 'chapter' | 'scene'): ReferenceShape => ({ t: 'custom', shape: use(kind), manual: true, visit(value, path, walk, replace) {
  visitShape(use(kind), value, path, { ...walk, visit: found => walk.visit({ ...found, storyTarget: true }) }, replace);
} });
export const storyEntryShape = by('kind', { chapter: object({ id: storyDirectoryAddress('chapter') }), scene: object({ id: storyDirectoryAddress('scene') }), passage: object({ id: storyTargetAddress }) }, object({ kind: literal }));
export const storyEntryTransitionShape = object({ mode: literal, duration: literal, color: literal });
const values: Record<string, ReferenceShape> = { asset: use('asset'), scene: use('scene'), character: use('character'), story: storyTargetAddress, component: use('component'), uiObject: use('component'), ui: pageAddress };
const inputValue: ReferenceShape = { t: 'custom', shape: literal, manual: true, visit(value, path, walk, replace) {
  const graphId = walk.context.interactionScope?.graphId;
  const type = graphId && walk.context.graphInputType?.(graphId, String(path.at(-1)));
  visitShape(type && Object.hasOwn(values, type) ? values[type] : literal, value, path, walk, replace);
} };
export const newGameShape = withReferenceContext(object({ resetParameters: literal, graphId: use('graph'), target: storyEntryShape, transition: storyEntryTransitionShape, inputs: record(ownedIdentity('graphInput', context => context.interactionScope?.graphId ? [{ kind: 'graph', id: context.interactionScope.graphId }] : []), inputValue) }), (value, _path, context) => ({ ...context, interactionScope: { ...context.interactionScope, graphId: value && typeof value === 'object' && 'graphId' in value && typeof value.graphId === 'string' ? value.graphId : undefined } }));

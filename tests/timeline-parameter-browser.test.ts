import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { compositionBindingResolver, compositionObject, setCompositionField } from '../src/core/composition-timeline';
import { createProject } from '../src/core/model';
import { addProjectGraphs } from '../src/core/project-resources';
import { timelineInputDestinations, timelineInputNameProblem, timelineParameterGroups, visualParameterGroup, type TimelineParameterItem } from '../src/core/timeline-parameter-browser';
import { useTimelineDefault } from '../src/core/timeline-component';
import { createVisualObject, visualClipInputFields } from '../src/core/visual-object';
import { addVisualParameter } from '../src/core/visual-parameters';
import { visualVariableChoices, visualVariableNumberSettings } from '../src/renderer/VisualVariableNumberInput';

test('字段、中文分类和真实来源可交叉筛选，不改变列表顺序或数据', () => {
  const items: TimelineParameterItem[] = [
    { id: 'text', name: '对象文字', group: '文字与排版', source: 'public', keywords: '时间轴变量 · 标题A' },
    { id: 'font', name: '字号', group: '文字与排版', source: 'local' },
    { id: 'width', name: '宽度', group: '尺寸与时长', source: 'computed', keywords: '只读 · 画幅' },
  ];
  const original = structuredClone(items);
  assert.deepEqual([...timelineParameterGroups(items, '文字　标题Ａ', 'public').values()].flat().map(item => item.id), ['text']);
  assert.deepEqual([...timelineParameterGroups(items, '绑定变量', 'all').values()].flat().map(item => item.id), ['text']);
  assert.deepEqual([...timelineParameterGroups(items, '片段值', 'all').values()].flat().map(item => item.id), ['font']);
  assert.deepEqual([...timelineParameterGroups(items, '画幅', 'local')], []);
  assert.deepEqual([...timelineParameterGroups(items, '蓝图', 'computed').keys()], ['尺寸与时长']);
  assert.deepEqual([...timelineParameterGroups(items, '', 'all').values()].flat().map(item => item.id), ['text', 'font', 'width']);
  assert.deepEqual(items, original);
});

test('视觉属性按路径分类；改名时只与同一作用域的其他变量比较', () => {
  const object = createVisualObject('text');
  object.textClip = { x: 0, y: 0, width: 1, height: 1 };
  const fields = [...visualClipInputFields(object), ...visualClipInputFields(createVisualObject('particles'))];
  for (const [key, group] of [['width', '尺寸与时长'], ['fontAssetId', '文字与排版'], ['textEffects_shadowColor', '描边与阴影'], ['pose_x', '画面与变换'], ['textClip_width', '文字裁切'], ['particleCount', '粒子']]) {
    assert.equal(visualParameterGroup({ ...fields.find(field => field.key === key)!, name: '同一名称' }), group);
  }
  const entries = [{ id: 'one', name: '标题' }, { id: 'two', name: '副标题' }];
  assert.equal(timelineInputNameProblem(' 标题 ', 'one', entries), undefined);
  assert.equal(timelineInputNameProblem(' 副标题 ', 'one', entries), '已有同名变量。');
  assert.equal(timelineInputNameProblem('副标题', 'new', []), undefined);
  assert.ok(timelineInputNameProblem('第一：第二', 'one', entries));
});

test('变量栏只在所有目标的单位或枚举一致时继承显示方式，保留数值约束', () => {
  const root = createVisualObject('group'), group = createVisualObject('group'), image = createVisualObject('image'), text = createVisualObject('text');
  root.children = [group]; group.children = [image, text];
  const pose = addVisualParameter(group, image.instanceId, ['keyframes', 0, 'x'], 'number', .5, '位置');
  const publicPose = addVisualParameter(root, group.instanceId, ['parameterValues', pose], 'number', .5, '共享位置');
  const path = ['parameterValues', publicPose];
  assert.deepEqual(visualVariableNumberSettings(root, path), { factor: 100, unit: '%', step: 1 });
  addVisualParameter(group, text.instanceId, ['keyframes', 0, 'opacity'], 'number', 1, '透明度', pose);
  assert.equal(visualVariableNumberSettings(root, path)?.factor, 100); assert.equal(visualVariableNumberSettings(root, path)?.max, 1);
  addVisualParameter(group, text.instanceId, ['keyframes', 0, 'rotation'], 'number', 0, '旋转', pose);
  assert.equal(visualVariableNumberSettings(root, path)?.unit, undefined); assert.equal(visualVariableNumberSettings(root, path)?.max, 1);
  assert.equal(visualVariableNumberSettings(root, ['children', 0, 'children', 1, 'textClip', 'width'])?.min, 0);
  assert.equal(visualVariableNumberSettings(image, ['glyphParticles', 'count'])?.integer, true);
  const align = addVisualParameter(group, image.instanceId, ['imageAlign'], 'string', 'center', '垂直对齐');
  addVisualParameter(group, text.instanceId, ['textVerticalAlign'], 'string', 'center', '文字垂直对齐', align);
  assert.deepEqual(visualVariableChoices(group, ['parameterValues', align]), { top: '顶部', center: '居中', bottom: '底部' });
  addVisualParameter(group, text.instanceId, ['textAlign'], 'string', 'center', '水平对齐', align);
  assert.equal(visualVariableChoices(group, ['parameterValues', align]), undefined);
});

test('时间轴输入列出每个实际的目标；解除一处仅保留该处当前默认值', () => {
  const project = createProject('参数来源'), first = createVisualObject('text'), second = createVisualObject('text');
  first.name = '开场题字'; second.name = '幕间字幕';
  const graph = blueprintFromPerformance(project, [first, second]);
  const inputs = performanceInputs(graph).filter(item => item.pinId === 'object_text');
  exposePerformanceInputs(graph, [{ ...inputs[0], name: '共享标题' }]);
  const input = graph.exposedInputs[0], reader = graph.nodes.find(item => item.type === 'getInput')!;
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', inputs[1].nodeId, 'object_text'), undefined);
  input.defaultValue = '新标题';
  assert.deepEqual(timelineInputDestinations(graph).get(input.id)?.map(item => item.nodeId), inputs.map(item => item.nodeId));
  assert.deepEqual(timelineInputDestinations(graph).get(input.id)?.map(item => item.name), ['开场题字 · 对象文字', '幕间字幕 · 对象文字']);
  useTimelineDefault(graph, inputs[0].nodeId, 'object_text');
  assert.deepEqual(timelineInputDestinations(graph).get(input.id)?.map(item => item.nodeId), [inputs[1].nodeId]);
  assert.equal(graph.nodes.find(item => item.id === inputs[0].nodeId)?.properties.object_text, '新标题');
  assert.equal(graph.exposedInputs[0].id, input.id);
});

test('恢复单个视觉字段的覆盖保留其他值与连线；计算来源拒绝恢复', () => {
  const project = createProject('片段恢复'), object = { ...createVisualObject('text'), text: '片段原文' };
  const graph = blueprintFromPerformance(project, [object]); addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const view = () => compositionObject(project, graph, node.id, object.instanceId);
  setCompositionField(project, graph, node.id, object.instanceId, ['text'], '本次改写');
  setCompositionField(project, graph, node.id, object.instanceId, ['fontSize'], 68);
  const reader = blueprintNodeDefaults('literal'); reader.properties.value = .5; reader.pins[0].dataType = 'number'; graph.nodes.push(reader);
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', node.id, 'object_width'), undefined);
  const resolve = compositionBindingResolver(graph, view());
  assert.equal(resolve(['width']).reader?.id, reader.id); assert.ok(resolve(['width']).computed);
  assert.equal(resolve(['text']).computed, false);
  assert.equal(resolve(['width']).storedValue, undefined);
  assert.equal(resolve(['text']).storedValue, '本次改写');
  const links = structuredClone(graph.links);
  setCompositionField(project, graph, node.id, object.instanceId, ['text'], undefined);
  assert.equal(view().action.text, '片段原文'); assert.equal(view().action.fontSize, 68);
  assert.equal(Object.hasOwn(node.properties, 'object_text'), false);
  assert.throws(() => setCompositionField(project, graph, node.id, object.instanceId, ['width'], undefined), /蓝图计算/);
  assert.deepEqual(graph.links, links);
});

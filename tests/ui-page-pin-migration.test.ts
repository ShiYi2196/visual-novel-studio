import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintInputValue, blueprintNodeDefaults, blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createProject, type BlueprintLink } from '../src/core/model';
import { parseProject } from '../src/desktop/project-store';

function legacyPageFixture() {
  const project = createProject(), pageId = 'legacy_custom_page';
  project.ui.customPages.push({ id: pageId, name: '旧版自定义页面', components: [], modal: false });
  project.variables.push({ id: 'legacy_result', name: '历史结果', type: 'string', initial: '', persistent: false });

  const graph = createBlueprintGraph('function', '旧版页面流程');
  const opener = blueprintNodeDefaults('showUiPage'), closer = blueprintNodeDefaults('closeUiPage');
  opener.properties = { pageId, wait: false };
  opener.pins = [blueprintPin('exec_in', '执行', 'input'), blueprintPin('pageId', '自定义界面', 'input', 'ui'),
    blueprintPin('wait', '等待关闭', 'input', 'boolean', true), blueprintPin('result', '关闭结果', 'output', 'string'), blueprintPin('exec_out', '完成', 'output')];
  closer.properties = { pageId, result: '历史结果' };
  closer.pins = [blueprintPin('exec_in', '执行', 'input'), blueprintPin('pageId', '自定义界面', 'input', 'ui'),
    blueprintPin('result', '关闭结果', 'input', 'string', '完成'), blueprintPin('exec_out', '完成', 'output')];
  const writer = blueprintNodeDefaults('setVariable');
  writer.properties = { variableId: 'legacy_result' };
  graph.nodes.push(opener, writer, closer);
  graph.links = [
    { id: 'legacy_start', fromNodeId: graph.nodes[0].id, fromPinId: 'exec', toNodeId: opener.id, toPinId: 'exec_in' },
    { id: 'legacy_continue', fromNodeId: opener.id, fromPinId: 'exec_out', toNodeId: writer.id, toPinId: 'exec_in' },
    { id: 'legacy_result_wire', fromNodeId: opener.id, fromPinId: 'result', toNodeId: writer.id, toPinId: 'value' },
    { id: 'legacy_close', fromNodeId: writer.id, fromPinId: 'exec_out', toNodeId: closer.id, toPinId: 'exec_in' },
  ];
  project.blueprints.push(graph);
  return { project, graph, opener, closer, writer, pageId };
}

test('released page nodes receive only the missing pins and retain defaults, values and wiring', () => {
  const { project, graph, opener, closer } = legacyPageFixture(), original = structuredClone(project);
  assert.ok(validateBlueprints(project).some(issue => issue.message.includes('页面连接点与接口定义不同步')));
  const parsed = parseProject(project), [upgraded] = parsed.project.blueprints;
  const upgradedOpen = upgraded.nodes.find(node => node.id === opener.id)!;
  const upgradedClose = upgraded.nodes.find(node => node.id === closer.id)!;
  assert.equal(parsed.migrated, true);
  assert.deepEqual(project, original);
  assert.equal(parsed.project.schemaVersion, 1);
  assert.deepEqual(upgraded.links, graph.links);
  assert.deepEqual(upgradedOpen.properties, opener.properties);
  assert.deepEqual(upgradedClose.properties, closer.properties);
  assert.deepEqual(upgradedOpen.pins.slice(0, opener.pins.length), opener.pins);
  assert.deepEqual(upgradedClose.pins.slice(0, closer.pins.length), closer.pins);
  assert.deepEqual(upgradedOpen.pins.slice(opener.pins.length), [
    blueprintPin('modalMode', '底层输入', 'input', 'string', 'page'), blueprintPin('reason', '关闭原因', 'output', 'string', ''),
  ]);
  assert.deepEqual(upgradedClose.pins.slice(closer.pins.length), [blueprintPin('reason', '关闭原因', 'input', 'string', 'completed')]);
  assert.equal(blueprintInputValue(upgradedOpen, 'wait'), false);
  assert.equal(blueprintInputValue(upgradedClose, 'result'), '历史结果');
  assert.deepEqual(validateBlueprints(parsed.project), []);
  const reopened = parseProject(JSON.parse(JSON.stringify(parsed.project)));
  assert.equal(reopened.migrated, false);
  assert.deepEqual(reopened.project.blueprints, parsed.project.blueprints);
});

const incompatibleCases: [string, (fixture: ReturnType<typeof legacyPageFixture>) => void][] = [
  ['newer project format', ({ project }) => { project.schemaVersion = 2; }],
  ['current page overrides', ({ opener }) => { opener.pageOpening = { wait: false }; }],
  ['current node properties', ({ opener }) => { opener.properties.modalMode = 'modal'; }],
  ['declared page interface', ({ project, pageId }) => { project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [], outputs: [] } }; }],
  ['partially upgraded pins', ({ opener }) => { opener.pins.push(blueprintPin('modalMode', '输入', 'input', 'string', 'modal')); }],
  ['different legacy pin type', ({ opener }) => { opener.pins.find(pin => pin.id === 'wait')!.dataType = 'string'; }],
  ['duplicate pins', ({ opener }) => { opener.pins.push(opener.pins[0]); }],
  ['missing custom page', ({ project }) => { project.ui.customPages = []; }],
  ['dynamic page reference', ({ graph, opener, writer }) => {
    graph.links.push({ id: 'dynamic_page', fromNodeId: writer.id, fromPinId: 'exec_out', toNodeId: opener.id, toPinId: 'pageId' });
  }],
  ['dangling wire targeting a new pin', ({ graph, opener, writer }) => {
    const link: BlueprintLink = { id: 'dangling_reason', fromNodeId: opener.id, fromPinId: 'reason', toNodeId: writer.id, toPinId: 'value' };
    graph.links.push(link);
  }],
];

for (const [name, alter] of incompatibleCases) test(`page pin migration does not guess at ${name}`, () => {
  const fixture = legacyPageFixture();
  alter(fixture);
  const parsed = parseProject(fixture.project), [graph] = parsed.project.blueprints;
  assert.deepEqual(graph.nodes.find(node => node.id === fixture.opener.id)?.pins, fixture.opener.pins);
  assert.deepEqual(graph.links, fixture.graph.links);
  assert.ok(validateBlueprints(parsed.project).some(issue => issue.message.includes('页面连接点与接口定义不同步') || issue.message.includes('有效的页面')));
});

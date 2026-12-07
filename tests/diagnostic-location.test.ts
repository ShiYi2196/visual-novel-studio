import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type Diagnostic, type Project, type UiComponent } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { textDocument, visibleTextLine } from '../src/core/text-document';
import { diagnosticLocation, diagnosticSourceLine, diagnosticTextLine, uniqueDiagnostics } from '../src/core/diagnostic-location';
import { textChapters } from '../src/core/text-chapters';
import { validateProject } from '../src/core/validate';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { componentBlueprintPins } from '../src/core/component-v2-blueprint';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';

function fixture() {
  const source = "@入口：开场【main】\n# 章节：第一章【chapter】\n# 小章节：主线【main_scene】\n# 段落：开场【main】\n@对白标记：main_line\n旁白：从这里开始。\n@跳转：结束【ending】\n# 小章节：备用【unused_scene】\n# 段落：回忆【unused】\n@对白标记：unused_line\n@等待：0.2\n旁白：这一句不会从开场进入。\n@对白标记：second_line\n旁白：这是第二句。\n# 段落：结束【ending】\n@返回标题界面";
  const parsed = applyTextScript(createProject(), source);
  assert.deepEqual(parsed.issues, []);
  return { source, parsed, project: parsed.project, document: textDocument(source, parsed.sourceMap) };
}

test('diagnostic line numbers match chapter gutters across preambles, hidden IDs and later chapters', () => {
  for (const separator of ['\n', '\r\n']) {
    const source = ['@入口：开场【first】', '', '# 章节：第一章【one】', '# 小章节：开场【scene_one】', '# 段落：开场【first】', '@对白标记：first_line', '旁白：第一句。', '@错误指令：甲', '# 章节：第二章【two】', '# 小章节：后续【scene_two】', '# 段落：后续【second】', '@对白标记：second_line', '旁白：第二句。', '@错误指令：乙'].join(separator);
    const parsed = applyTextScript(createProject(), source), chapters = textChapters(source, parsed.project.chapters);
    const full = textDocument(source, parsed.sourceMap);
    assert.equal(diagnosticTextLine(full, 1, chapters), 1);
    assert.equal(diagnosticTextLine(full, 8, chapters), 5);
    assert.equal(diagnosticTextLine(full, 14, chapters), 5);
    const second = textDocument(source, parsed.sourceMap, { range: chapters[2] });
    assert.equal(diagnosticTextLine(second, 14, chapters), 5);
    assert.equal(diagnosticTextLine(second, 8, chapters), undefined);
    assert.equal(diagnosticSourceLine({ severity: 'error', message: '乙', sourceLine: 14 }, parsed), 14);
  }
});

test('unreachable warnings identify the paragraph, explain the current entry, and locate its visible heading', () => {
  const { source, parsed, project, document } = fixture();
  const warnings = validateProject(project).filter(issue => issue.code === 'unreachable-node');
  assert.equal(warnings.length, 1);
  const issue = warnings[0];
  assert.equal(issue.nodeId, 'unused');
  assert.match(issue.message, /回忆/);
  assert.match(issue.help!, /当前故事入口是“开场”/);
  assert.match(issue.help!, /@跳转.*选项.*蓝图.*不阻止试玩/);
  const line = diagnosticSourceLine(issue, parsed)!;
  assert.equal(source.split('\n')[line - 1], '# 段落：回忆【unused】');
  assert.equal(document.text.split('\n')[visibleTextLine(document, line) - 1], '# 段落：回忆');
  assert.deepEqual(diagnosticLocation(project, issue, parsed), { label: '第一章 / 备用 / 回忆', destination: { kind: 'story', nodeId: 'unused', lineId: undefined, sourceLine: line } });
});

test('same-message errors on different dialogue lines remain distinct and locate dialogue rather than hidden IDs or effects', () => {
  const { source, parsed, project, document } = fixture();
  const node = project.nodes.find(node => node.id === 'unused');
  assert.ok(node?.kind === 'passage');
  node.lines.forEach(line => { line.speakerId = 'missing'; });
  const issues = validateProject(project).filter(issue => issue.message === '对白角色不存在。');
  assert.equal(issues.length, 2);
  assert.equal(uniqueDiagnostics([...issues, ...issues]).length, 2);
  issues.forEach((issue, index) => {
    const line = diagnosticSourceLine(issue, parsed)!;
    assert.match(source.split('\n')[line - 1], /^旁白：/);
    assert.equal(document.text.split('\n')[visibleTextLine(document, line) - 1], source.split('\n')[line - 1]);
    assert.match(diagnosticLocation(project, issue, parsed).label, new RegExp('第 ' + (index + 1) + ' 句对白'));
  });
});

test('结构化分支的提前跳出不把空收尾和已覆盖的隐藏入口报告成遗漏剧情', () => {
  const project = createProject();
  project.variables.push({ id: 'ready', name: '已准备', type: 'boolean', initial: true, persistent: false });
  const source = '# 段落：开场\nif (已准备) { @剧本跳转：结束 } else { @剧本跳转：结束 }\n# 段落：结束\n旁白：终点\n@返回标题界面';
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const first = parsed.project.nodes.find(node => node.name === '开场');
  assert.ok(first);
  parsed.project.entryId = first.id;
  const original = structuredClone(parsed.project);
  assert.deepEqual(validateProject(parsed.project).filter(issue => issue.code === 'unreachable-node'), []);
  assert.deepEqual(parsed.project, original);
  const unused = applyTextScript(parsed.project, source + '\n# 段落：备用\n旁白：尚未接入');
  assert.deepEqual(unused.issues, []);
  const warnings = validateProject(unused.project).filter(issue => issue.code === 'unreachable-node');
  assert.equal(warnings.length, 1);
  assert.equal(unused.project.nodes.find(node => node.id === warnings[0].nodeId)?.name, '备用');
});

test('分支内部真正被跳过的正文、转场及独立节点仍报告不可达', () => {
  const project = createProject();
  project.variables.push({ id: 'ready', name: '已准备', type: 'boolean', initial: true, persistent: false });
  const parsed = applyTextScript(project, '# 段落：开场\nif (已准备) {\n@剧本跳转：结束\n旁白：被跳过的正文\n} else { @剧本跳转：结束 }\n# 段落：结束\n旁白：终点\n@返回标题界面');
  assert.deepEqual(parsed.issues, []);
  const block = parsed.project.nodes.find(node => node.kind === 'condition' && node.textBlock);
  assert.ok(block?.kind === 'condition' && block.textBlock);
  const text = parsed.project.nodes.find(node => node.kind === 'passage' && node.lines.some(line => line.text === '被跳过的正文'));
  const tail = parsed.project.nodes.find(node => node.id === block.textBlock!.branches[0].tailId);
  assert.ok(text && tail?.kind === 'jump');
  tail.sceneTransition = { mode: 'fade', duration: 1, color: '#000000' };
  parsed.project.nodes.push({ id: 'unused_route', kind: 'jump', name: '备用跳转', sceneId: block.sceneId, x: 0, y: 0, textHeading: false, target: tail.target });
  const warnings = validateProject(parsed.project).filter(issue => issue.code === 'unreachable-node').map(issue => issue.nodeId);
  assert.deepEqual(new Set(warnings), new Set([text.id, tail.id, 'unused_route']));
});

test('explicit parser locations win, while node-only and generated-node diagnostics have useful fallbacks', () => {
  const { parsed, project } = fixture();
  const issue: Diagnostic = { severity: 'error', message: '参数错误', nodeId: 'unused', sourceLine: 11 };
  assert.equal(diagnosticSourceLine(issue, parsed), 11);
  const generated = applyTextScript(createProject(), '旁白：没有手写起点。');
  const start: Diagnostic = { severity: 'warning', message: '起点', nodeId: generated.project.entryId };
  assert.equal(diagnosticSourceLine(start, generated), undefined);
  assert.equal(diagnosticLocation(generated.project, start, generated).destination?.kind, 'story');
  assert.equal(diagnosticLocation(project, { severity: 'error', message: '第 3 行错误', sourceLine: 3 }, parsed).destination?.kind, 'text');
});

test('missing entry opens entry settings without flooding every paragraph with unreachable warnings', () => {
  const { project } = fixture();
  project.entryId = 'deleted_entry';
  const issues = validateProject(project);
  assert.equal(issues.filter(issue => issue.code === 'unreachable-node').length, 0);
  const entry = issues.find(issue => issue.code === 'missing-entry')!;
  assert.ok(entry);
  assert.deepEqual(diagnosticLocation(project, entry).destination, { kind: 'settings', section: 'entry' });
});

test('resource problems locate an existing asset; missing locations are never fabricated', () => {
  const { project } = fixture();
  project.assets.push({ id: 'music', name: '夜雨', kind: 'audio', category: 'bgm', path: 'night.ogg' });
  assert.deepEqual(diagnosticLocation(project, { severity: 'error', message: '文件找不到', assetId: 'music' }), { label: '素材 / 夜雨', destination: { kind: 'asset', assetId: 'music' } });
  assert.equal(diagnosticLocation(project, { severity: 'error', message: '作品级问题' }).destination, undefined);
  assert.equal(diagnosticLocation(project, { severity: 'error', message: '旧节点', nodeId: 'deleted' }).destination, undefined);
});

test('UI warnings identify exact pages, components and inherited overrides without merging them', () => {
  const project = createProject();
  const base = { id: 'button_one', name: '打开背包', kind: 'button' as const, page: 'say' as const, text: '背包', x: 0, y: 0, width: 100, height: 40 };
  project.ui.components = [base];
  project.ui.instances = [{ id: 'ui_override', name: '夜间界面', components: [{ ...base }] }];
  project.ui.customPages = [{ id: 'inventory', name: '背包', modal: true, components: [{ ...base, id: 'button_two', name: '关闭背包', page: 'custom' }] }];
  const original = structuredClone(project);
  const issues = validateProject(project).filter(issue => issue.code === 'ui.button.unbound');
  assert.equal(issues.length, 3);
  assert.equal(uniqueDiagnostics([...issues, ...issues]).length, 3);
  assert.deepEqual(issues.map(issue => issue.ui), [
    { page: 'say', componentId: 'button_one' },
    { page: 'say', componentId: 'button_one', instanceId: 'ui_override' },
    { page: 'custom', componentId: 'button_two', customPageId: 'inventory' },
  ]);
  assert.deepEqual(issues.map(issue => diagnosticLocation(project, issue).label), ['界面 / 主题默认 / 对话 / 打开背包', '界面 / 夜间界面 / 对话 / 打开背包', '界面 / 背包 / 自定义页面 / 关闭背包']);
  for (const issue of issues) { assert.equal(diagnosticLocation(project, issue).destination?.kind, 'ui'); assert.match(issue.help!, /点击动作.*点击事件蓝图/); }
  assert.deepEqual(project, original);
});

test('click-event graph bindings count as valid actions; bad resource errors also retain UI context', () => {
  const project = createProject();
  project.ui.components = [{ id: 'button_one', kind: 'button', page: 'main', text: '开始', x: 0, y: 0, width: 100, height: 40, skin: { idle: 'missing_asset' } }];
  const graph = createBlueprintGraph('function', '按钮响应');
  const click = blueprintNodeDefaults('eventClick'); click.properties.componentId = 'button_one'; graph.nodes.push(click); project.blueprints.push(graph);
  const issues = validateProject(project);
  assert.equal(issues.some(issue => issue.code === 'ui.button.unbound'), false);
  const resource = issues.find(issue => issue.message.includes('missing_asset'))!;
  assert.deepEqual(resource.ui, { page: 'main', componentId: 'button_one' });
  assert.equal(diagnosticLocation(project, resource).destination?.kind, 'ui');
});

const member = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'preferences', text: '', x: 0, y: 0, width: .2, height: .1, ...patch });
const unbound = (project: Project) => validateProject(project).filter(issue => issue.code === 'ui.button.unbound');

function subscriptionFixture() {
  const project = createProject('接收点击');
  const graph = createBlueprintGraph('function', '显示资料');
  graph.exposedInputs = [{ id: 'target', name: '资料文字', direction: 'input', dataType: 'component', required: true }];
  graph.componentDefinition = { version: 2, targets: { target: 'text' }, events: [{ id: 'click', event: 'click', entryNodeId: graph.nodes[0].id }] };
  graph.nodes[0].pins = componentBlueprintPins(project, graph, graph.nodes[0])!;
  project.blueprints = [graph];
  const source = member('portrait', 'panel', { name: '人物头像', objectRoot: true });
  const receiver = member('portrait_press', 'button', { name: '打开资料', objectId: source.id });
  const caption = member('caption', 'text', { objectId: source.id });
  const host = member('profile', 'panel', { objectRoot: true, scriptBehaviors: [{ version: 2 as const, id: 'open_profile', graphId: graph.id, definition: true, event: 'click', sourceId: source.id, inputs: { target: { source: 'component', componentId: caption.id } } }] });
  project.ui.components = [source, receiver, caption, host];
  return { project, graph, source, receiver, caption, host, instance: host.scriptBehaviors![0] };
}

test('a remote mounted blueprint or script handles the real input member, not another object with the same name', () => {
  const { project, graph, source, receiver, host, caption, instance } = subscriptionFixture();
  const alternate = member('alternate', 'panel', { name: source.name, objectRoot: true });
  const other = member('alternate_press', 'button', { name: receiver.name, objectId: alternate.id });
  project.ui.components.push(alternate, other);
  host.controller = { version: 1, routes: [{ kind: 'text', targetId: caption.id, binding: 'tooltip' }] };
  const check = () => {
    const original = structuredClone(project), issues = unbound(project);
    assert.deepEqual(issues.map(issue => issue.ui), [{ page: 'preferences', componentId: other.id }]);
    assert.match(issues[0].message, /对象“人物头像”的组件“打开资料”/);
    assert.match(issues[0].help!, /同页.*组件实例.*事件来源/);
    assert.doesNotMatch(issues[0].help!, /删除|移除|改用图片或文字控件/);
    assert.deepEqual(project, original);
  };
  check();
  const script = createBlueprintGraph('function', graph.name);
  script.nodes = []; script.script = { language: 'vns-ts', version: 2, source: 'function profile(target: component): void { setText(target, "资料"); }' };
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(script.script.source, { version: 2 })));
  script.componentDefinition = { version: 2, targets: { target: 'text' } };
  project.blueprints.push(script); instance.graphId = script.id; instance.sourceId = receiver.id;
  check();
  delete host.scriptBehaviors;
  receiver.scriptBehaviors = [{ id: 'direct_link', graphId: script.id, definition: true, version: 2, event: 'click', inputs: instance.inputs }];
  check();
});

test('missing, empty, route-only, wrong-event and cross-page attachments do not silence an unbound click', () => {
  const { project, graph, source, receiver, caption, instance } = subscriptionFixture();
  const expectUnbound = () => assert.deepEqual(unbound(project).map(issue => issue.ui), [{ page: 'preferences', componentId: receiver.id }]);
  instance.graphId = 'deleted_definition'; expectUnbound();
  instance.graphId = graph.id; const nodes = graph.nodes; graph.nodes = []; expectUnbound();
  graph.componentDefinition!.routes = { target: { kind: 'text', binding: 'tooltip' } }; expectUnbound();
  delete graph.componentDefinition!.routes; graph.nodes = nodes;
  instance.event = 'show'; expectUnbound(); instance.event = 'click';
  instance.inputs.target = { source: 'component', componentId: receiver.id }; expectUnbound();
  instance.inputs.target = { source: 'component', componentId: caption.id };
  caption.page = 'main'; expectUnbound();
  caption.page = 'preferences';
  source.page = 'main'; expectUnbound(); source.page = 'preferences';
  project.ui.components.push(member('ambiguous_input', 'button', { objectId: source.id, action: 'return' })); expectUnbound();
  instance.sourceId = receiver.id; assert.deepEqual(unbound(project), []);
});

test('losing an inherited subscription warns once in the affected scheme; hidden receivers and unaffected siblings do not warn', () => {
  const { project, host, receiver } = subscriptionFixture();
  project.ui.instances = [
    { id: 'muted', name: '无监听', components: [], hiddenComponentIds: [host.id] },
    { id: 'still_muted', name: '继承无监听', baseUiId: 'muted', components: [] },
    { id: 'working', name: '保留监听', components: [{ ...receiver }] },
    { id: 'empty', name: '不使用交互', components: [], hiddenComponentIds: [host.id, receiver.id] },
  ];
  project.ui.activeInstanceId = 'muted';
  const [issue, ...others] = unbound(project); assert.deepEqual(others, []);
  assert.deepEqual(issue.ui, { page: 'preferences', componentId: receiver.id, instanceId: 'muted' });
  assert.equal(diagnosticLocation(project, issue).destination?.kind, 'ui');
});

test('custom pages do not borrow a listener by duplicate id, and page-owned legacy click nodes respect their scheme', () => {
  const { project, receiver, host } = subscriptionFixture();
  const custom = project.ui.components.map(component => ({ ...component, page: 'custom' as const }));
  project.ui.customPages = [{ id: 'wired', name: '已接线', modal: true, components: custom },
    { id: 'other_page', name: '其他页', modal: true, components: custom.filter(component => component.id !== host.id).map(component => ({ ...component })) }];
  project.ui.components = [member(receiver.id, 'button')];
  project.ui.instances = [{ id: 'only_here', name: '有页面事件', components: [{ ...project.ui.components[0] }] }];
  const graph = createBlueprintGraph('function', '页面点击'); graph.uiPageId = 'ui:preferences'; graph.uiInstanceId = 'only_here';
  const click = blueprintNodeDefaults('eventClick'); click.properties.componentId = receiver.id; graph.nodes.push(click); project.blueprints.push(graph);
  assert.deepEqual(unbound(project).map(issue => issue.ui), [{ page: 'preferences', componentId: receiver.id }, { page: 'custom', componentId: receiver.id, customPageId: 'other_page' }]);
});

test('UI-only diagnostics resolve inherited controls but refuse deleted pages, schemes and moved controls', () => {
  const p = createProject();
  p.ui.components = [{ id: 'inherited', name: '继承控件', kind: 'text', page: 'preferences', text: '设置', x: 0, y: 0, width: 100, height: 40 }];
  p.ui.instances = [{ id: 'owner', name: '原方案', components: [...p.ui.components] }, { id: 'derived', name: '派生', baseUiId: 'owner', components: [] }];
  const target = { page: 'preferences' as const, instanceId: 'derived', componentId: 'inherited' };
  const issue: Diagnostic = { severity: 'error', message: '定位', ui: target };
  assert.deepEqual(diagnosticLocation(p, issue), { label: '界面 / 派生 / 设置 / 继承控件', destination: { kind: 'ui', target } });
  for (const ui of [{ ...target, instanceId: 'removed' }, { ...target, page: 'main' as const }, { page: 'custom' as const, customPageId: 'removed', componentId: 'inherited' }, { ...target, componentId: 'removed' }]) {
    const location = diagnosticLocation(p, { ...issue, ui });
    assert.equal(location.destination, undefined); assert.match(location.label, /不存在|移到其他页面/);
  }
  p.ui.disabledPages = ['preferences'];
  assert.deepEqual(diagnosticLocation(p, issue).destination, { kind: 'ui', target }); assert.match(diagnosticLocation(p, issue).label, /已停用/);
  assert.deepEqual(p.ui.disabledPages, ['preferences']);
});

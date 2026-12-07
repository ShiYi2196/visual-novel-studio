import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { uiDesignPageSnapshot } from '../src/core/ui-design-page-preview';
import { resolveDialogueUi } from '../src/core/dialogue-ui-preview';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { uiPropertyControlSourceName } from '../src/core/ui-property-control';
import { evaluateUiValueStack, uiValueStackProblem } from '../src/core/ui-value-source';
import { uiValueStackSchema, type UiValueStack } from '../src/core/ui-value-stack-schema';
import { localComponentSourcesProjectFormat, pageAndBindingFormat, projectContentVersionProblem, withAuthorWorkflowFormat } from '../src/core/project-format';
import { collectReferences, rewriteReferences, uiValueStackShape, undescribedIdentities } from '../src/core/project-references';
import { createUiValueStackRuntime, uiValueStackDependencies } from '../src/runtime/ui-value-stack-runtime';
import { createUiControllerPagePortRuntime } from '../src/runtime/ui-controller-page-port-runtime';
import { createUiRuntime } from '../src/runtime/ui-runtime';
import { uiInteractionConfirmationSchema } from '../src/core/ui-interaction-stack-schema';

const content = (binding: 'title' | 'tooltip' | 'confirmation') => ({ version: 1 as const, type: 'string' as const, base: { kind: 'content' as const, binding } });
const text = (id: string, stack: UiValueStack, patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind: 'text', page: 'custom', text: '设计文字', x: .1, y: .1, width: .7, height: .15, propertyControls: { text: { mode: 'follow', stack } }, ...patch });

function fixture() {
  const project = createProject('当前作品');
  project.ui.components = []; project.ui.instances = []; project.ui.activeInstanceId = undefined;
  project.ui.customPages = [{ id: 'popup', name: '确认弹窗', modal: true, opening: { presentation: 'overlay', input: 'block', wait: true }, components: [] },
    { id: 'normal', name: '普通页面', modal: false, opening: { presentation: 'page', input: 'block', wait: false }, components: [] }];
  project.ui.pageInterfaces = { popup: { version: 1, inputs: [{ id: 'message', name: '提示', direction: 'input', dataType: 'string', required: false, defaultValue: '默认提示' }], outputs: [] } };
  return project;
}

test('动态文字摘要显示实际来源，不误报参数删除，并保留真实失效参数提示', () => {
  const project = fixture();
  for (const [binding, expected] of [['title', '作品名称'], ['tooltip', '当前悬停提示'], ['confirmation', '本次弹窗提示']] as const) {
    assert.equal(uiPropertyControlSourceName(project, { mode: 'follow', stack: content(binding) }), expected);
  }
  assert.equal(uiPropertyControlSourceName(project, { mode: 'follow', parameterId: 'missing' }), '参数已删除');
  assert.equal(uiPropertyControlSourceName(project, { mode: 'follow', stack: { ...content('title'), base: { kind: 'variable', variableId: 'missing' } } }), '作品参数已删除');
});

test('动态文字来源严格限定三项，作品名实时读取，悬停消失立即清空且不执行输入getter', () => {
  const project = fixture(), title = content('title'), tooltip = content('tooltip');
  assert.equal(evaluateUiValueStack(project, title), '当前作品');
  project.name = '改名后的作品';
  assert.equal(evaluateUiValueStack(project, title), '改名后的作品');
  assert.equal(evaluateUiValueStack(project, tooltip, { content: { tooltip: '保存进度' } }), '保存进度');
  assert.equal(evaluateUiValueStack(project, tooltip, { content: { tooltip: '' } }), '');
  assert.equal(evaluateUiValueStack(project, tooltip), '');
  let invoked = false;
  const supplied = Object.defineProperty({}, 'tooltip', { get() { invoked = true; return '非法读取'; } });
  assert.equal(evaluateUiValueStack(project, tooltip, { content: supplied }), '');
  assert.equal(invoked, false);
  assert.throws(() => evaluateUiValueStack(project, tooltip, { content: { tooltip: null } }), /类型/);
  assert.equal(uiValueStackSchema.safeParse({ ...title, base: { kind: 'content', binding: 'dialogue' } }).success, false);
  assert.equal(uiValueStackSchema.safeParse({ ...title, base: { kind: 'content', binding: 'title', code: 'execute' } }).success, false);
  assert.match(uiValueStackProblem(project, { ...title, type: 'number' })!, /文字/);
  const formatted: UiValueStack = { ...title, base: { kind: 'template', parts: ['《', title.base, '》 ', tooltip.base] }, modifiers: [{ id: 'suffix', kind: 'affix', suffix: '。' }] };
  assert.equal(evaluateUiValueStack(project, formatted, { content: { tooltip: '开始游戏' } }), '《改名后的作品》 开始游戏。');
});

test('本次弹窗提示按当前实例取值，普通页面和缺失实例拒绝，设计样本不污染作者值', () => {
  const project = fixture(), stack = content('confirmation'), component = text('message', stack);
  project.ui.customPages[0].components.push(component);
  assert.equal(uiValueStackProblem(project, stack, { pageId: 'popup' }), undefined);
  assert.equal(uiValueStackProblem(project, stack, { pageId: 'normal' }), undefined);
  assert.match(uiValueStackProblem(project, stack)!, /当前页面实例/);
  const page = { id: 'popup', dialog: true, instance: 1, inputs: { message: '第一实例' }, variables: {} };
  assert.equal(evaluateUiValueStack(project, stack, { page }), '第一实例');
  assert.equal(evaluateUiValueStack(project, stack, { page: { ...page, instance: 2, inputs: { message: '' } }, content: { confirmation: '不得回退' } }), '');
  assert.equal(evaluateUiValueStack(project, stack, { page: { ...page, inputs: {} }, content: { confirmation: '兼容提示' } }), '兼容提示');
  assert.equal(evaluateUiValueStack(project, stack), '');
  assert.equal(evaluateUiValueStack(project, stack, { page: { ...page, id: 'normal', dialog: false } }), '');
  assert.throws(() => evaluateUiValueStack(project, stack, { page: { ...page, inputs: { message: false } } }), /类型/);
  assert.equal(uiDesignPageSnapshot(project, component, { message: '设计中选中的长提示' }).component.text, '设计中选中的长提示');
  assert.equal(component.text, '设计文字');
  assert.equal(uiValueStackDependencies(project, stack).ownerScoped, true);
  assert.equal(uiValueStackDependencies(project, content('title')).ownerScoped, false);
  assert.equal(uiInteractionConfirmationSchema.safeParse({ routes: { quit: { inputs: { message: stack } } } }).success, false);
  assert.equal(uiInteractionConfirmationSchema.safeParse({ routes: { quit: { inputs: { message: content('title') } } } }).success, true);
});

test('TS页面预演在真实悬停事件后读取动态提示，离开或禁用时清空', () => {
  const project = fixture(), page = project.ui.customPages[1];
  project.variables.push({ id: 'help', name: '按钮提示', type: 'string', initial: '打开背包', persistent: false });
  page.components = [text('title', content('title')), text('hint', content('tooltip'), { y: .7 }),
    { id: 'button', kind: 'button', page: 'custom', text: '背包', x: .2, y: .4, width: .2, height: .1, tooltip: '原始提示', propertyControls: { tooltip: { mode: 'follow', parameterId: 'help' } } }];
  const original = structuredClone(project);
  const sample = (events: UiPreviewEvent[] = [], help = '即时提示') => previewUiLogic(project, page.components, page.id, { help }, events);
  const read = (result: ReturnType<typeof sample>, id: string) => result.components.find(row => row.component.id === id)!.component.text;
  assert.equal(read(sample(), 'hint'), '');
  const hovered = sample([{ kind: 'button', componentId: 'button', trigger: 'hover' }]);
  assert.equal(hovered.incomplete, false); assert.equal(read(hovered, 'hint'), '即时提示');
  assert.equal(read(hovered, 'title'), project.name);
  assert.equal(read(sample([{ kind: 'button', componentId: 'button', trigger: 'hover' }, { kind: 'button', componentId: 'button', trigger: 'unhover' }]), 'hint'), '');
  assert.deepEqual(project, original);
  page.components[2].disabled = true;
  assert.equal(read(sample([{ kind: 'button', componentId: 'button', trigger: 'hover' }]), 'hint'), '');
});

test('对白预览把当前有效悬停提示传入文字堆栈并保留样本不可变', () => {
  const project = fixture(), button: UiComponent = { id: 'button', kind: 'button', page: 'say', text: '存档', tooltip: '记录当前进度', x: .2, y: .4, width: .2, height: .1 };
  const parent: UiComponent = { id: 'parent', kind: 'panel', page: 'say', text: '', x: .2, y: .2, width: .5, height: .5, style: { opacity: .5 } };
  const components = [parent, button, text('hint', content('tooltip'), { page: 'say', parentId: 'parent', style: { opacity: .7 },
    propertyControls: { text: { mode: 'follow', stack: content('tooltip') }, x: { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'literal', value: .15 } } } } })];
  project.ui.components = components;
  const snapshots = components.map(component => uiPropertyControlSnapshot(project, component, {}));
  const before = structuredClone(snapshots);
  const hovered = resolveDialogueUi(project, snapshots, {}, 'button');
  assert.equal(hovered.rows.find(row => row.component.id === 'hint')!.component.text, '记录当前进度');
  const idle = resolveDialogueUi(project, snapshots, {}).rows.find(row => row.component.id === 'hint')!;
  assert.equal(idle.component.text, '');
  const hint = hovered.rows.find(row => row.component.id === 'hint')!;
  assert.deepEqual(hint.geometry, idle.geometry);
  assert.deepEqual({ ...hint.component, text: '' }, idle.component);
  assert.deepEqual(snapshots, before);
});

test('仅实际新来源提升格式42，固定绑定字面量不会被分享重映射', () => {
  const project = fixture(), oldVersion = pageAndBindingFormat(project);
  assert.ok(oldVersion < localComponentSourcesProjectFormat);
  project.schemaVersion = oldVersion;
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, oldVersion);
  project.ui.customPages[1].components.push(text('title', content('title')));
  assert.equal(pageAndBindingFormat(project), localComponentSourcesProjectFormat);
  assert.match(projectContentVersionProblem(project)!, /42/);
  assert.equal(projectSchema.safeParse(project).success, false);
  assert.equal(projectSchema.safeParse(withAuthorWorkflowFormat(project)).success, true);
  project.ui.clickPlans = [];
  project.ui.customPages[1].components = [{ id: 'stage_owner', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1 },
    { id: 'stage', page: 'custom', kind: 'panel', objectId: 'stage_owner', text: '', x: 0, y: 0, width: 1, height: 1, stageDisplay: { version: 1, fit: 'contain' } }];
  assert.ok(pageAndBindingFormat(project) < localComponentSourcesProjectFormat);
  project.ui.customPages[1].components[1].stageDisplay!.source = 'story';
  assert.equal(pageAndBindingFormat(project), localComponentSourcesProjectFormat);
  assert.match(projectContentVersionProblem(project)!, /42/);
  assert.equal(projectSchema.safeParse(project).success, false);
  assert.equal(projectSchema.safeParse(withAuthorWorkflowFormat(project)).success, true);
  project.ui.customPages[1].components = [];
  project.ui.clickPlans = [{ id: 'plan', name: '附带标题', version: 1, steps: [], outputs: [{ id: 'word', name: '文字', type: 'string', value: content('title') }] }];
  assert.equal(pageAndBindingFormat(project), localComponentSourcesProjectFormat);
  const stack: UiValueStack = { version: 1, type: 'string', base: { kind: 'template', parts: [content('title').base, content('tooltip').base, content('confirmation').base] } };
  assert.deepEqual(collectReferences(stack, uiValueStackShape), []);
  assert.deepEqual(undescribedIdentities(stack, uiValueStackShape, new Set(['title', 'tooltip', 'confirmation'])), []);
  assert.deepEqual(rewriteReferences(stack, uiValueStackShape, reference => reference.id + '_changed'), stack);
});

test('生成Python与TS的动态标题、悬停和双确认实例一致，失效实例不能读取其他弹窗', () => {
  const project = fixture();
  project.ui.customPages[0].components.push(text('message', content('confirmation')));
  const stacks = { title: content('title'), tooltip: content('tooltip'), confirmation: content('confirmation') };
  const expected = ['即时提示', '', '第一实例', '', '兼容提示'].map((value, index) => index < 2
    ? evaluateUiValueStack(project, stacks.tooltip, { content: { tooltip: value } })
    : evaluateUiValueStack(project, stacks.confirmation, { page: { id: 'popup', dialog: true, instance: index, inputs: index === 4 ? {} : { message: value }, variables: {} }, content: { confirmation: value } }));
  const source = `import json
if True:
${createUiControllerPagePortRuntime([])}${createUiValueStackRuntime(project)}
stacks = json.loads(${JSON.stringify(JSON.stringify(stacks))})
hover = '即时提示'
GetTooltip = lambda: hover
vn_ui_interface_recovery = {}
vn_ui_interface_key = lambda task: ('page', task['page'], task['pageToken'])
vn_bp_task_alive = lambda task: task['pageToken'] != 99
vn_ui_interface_records = {}
results = [vn_ui_value_stack(stacks['tooltip'])]
hover = None
results.append(vn_ui_value_stack(stacks['tooltip']))
for token, message in [(2, '第一实例'), (3, ''), (4, '兼容提示')]:
    owner = ('page', 'popup', token)
    task = dict(page='popup', pageToken=token, native=dict(message=message, confirmation=True))
    vn_ui_interface_records[owner] = dict(version=1, task=task, confirmation=True, inputs={} if token == 4 else dict(message=message))
    results.append(vn_ui_value_stack(stacks['confirmation'], dict(owner=owner)))
assert vn_ui_value_stack(stacks['title']) == ${JSON.stringify(project.name)}
for invalid in [False, 1, [], {}]:
    hover = invalid
    try:
        vn_ui_value_stack(stacks['tooltip'])
        raise AssertionError('invalid tooltip accepted')
    except VnUiValueStackError: pass
owner = ('page', 'popup', 99)
vn_ui_interface_records[owner] = dict(version=1, task=dict(page='popup', pageToken=99), inputs=dict(message='不能读取'))
assert vn_ui_value_stack(stacks['confirmation'], dict(owner=owner)) == ''
print(json.dumps(results))
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.deepEqual(JSON.parse(result.stdout), expected);
});

test('自定义页面的悬停提示按实际页面宿主去重，不依赖use子屏幕被误当顶层窗口', () => {
  const project = fixture();
  assert.doesNotMatch(createUiRuntime(project), /def vn_ui_authored_tooltip_visible/);
  project.ui.customPages[1].components.push(text('hint', content('tooltip')));
  const runtime = createUiRuntime(project);
  assert.match(runtime, /vn_ui_tooltip_custom_pages = \["normal"\]/);
  assert.match(runtime, /visible_pages = vn_ui_visible_page_order\(\)/);
  assert.match(runtime, /vn_ui_confirmation_current\(page_id\)/);
  assert.match(runtime, /and not vn_ui_authored_tooltip_visible\(\)/);
  assert.doesNotMatch(runtime, /vn_ui_tooltip_screens = \["vn_custom_page_normal"\]/);
});

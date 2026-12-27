import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { BlueprintGraph, Project } from '../../src/core/model';
import { componentV2ProjectFormat, requireProjectFormat } from '../../src/core/project-format';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { uiScriptBehaviorProblems } from '../../src/core/ui-script-behaviors';
import { openDisclosureAncestors } from './ui-disclosures';

export function addEngineComponentDefinitionFixture(project: Project) {
  const graphId = 'qa_component_definition', mountId = 'qa_component_definition_mount';
  const hostId = 'qa_component_definition_host', sourceId = 'qa_component_definition_input', variableId = 'qa_component_definition_balance';
  const obsoleteField = 'obsolete_caption', obsoleteEvent = 'obsolete_click';
  const graph = createBlueprintGraph('function', '组件契约验收'), helper = createBlueprintGraph('function', '组件契约的计算函数');
  graph.id = graphId; helper.id = 'qa_component_definition_helper';
  const event = blueprintNodeDefaults('event', 1);
  graph.nodes.push(event);
  graph.componentDefinition = {
    version: 2,
    fields: { [obsoleteField]: { type: 'string', defaultValue: '原内容' } },
    events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }, { id: obsoleteEvent, event: 'click', entryNodeId: event.id }],
  };
  graph.exposedInputs = [blueprintPin(obsoleteField, '待删除字段', 'input', 'string')];
  project.blueprints.push(graph, helper);
  project.variables.push({ id: variableId, name: '作者测试余额', type: 'number', initial: 11, persistent: false });
  const addButton = (id: string, name: string, text: string, x: number) => {
    const owner = insertUiObject(project, 'ui:say', undefined, { name, x, y: .345, width: .16, height: .07 });
    owner.id = `${id}_object`;
    addUiObjectComponent(project, 'ui:say', owner.id, 'text', { name: '文字', text });
    const button = addUiObjectComponent(project, 'ui:say', owner.id, 'button', { name: '点击交互' });
    button.id = id;
    return { owner, button };
  };
  const host = addButton(hostId, '组件契约验收对象', '组件验收', .1);
  const source = addButton(sourceId, '组件契约独立来源', '测试来源', .74);
  host.button.scriptBehaviors = [{
    id: mountId, graphId, event: 'show', version: 2, definition: true,
    inputs: { [obsoleteField]: { source: 'constant', value: '实例原内容' } }, eventSources: { [obsoleteEvent]: source.button.id },
  }];
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  return { graphId, mountId, hostObjectId: host.owner.id, hostId, sourceId, variableId, obsoleteField, obsoleteEvent, obsoleteEntry: event.id, helperId: helper.id, helperName: helper.name };
}

type DefinitionFixture = ReturnType<typeof addEngineComponentDefinitionFixture>;
type DefinitionControls = {
  openBlueprint: (graphId: string) => Promise<void>;
  design: (pageId?: string) => Promise<void>;
  select: (objectId: string) => Promise<void>;
  save: () => Promise<Project>;
  capture: (name: string) => Promise<void>;
  narrowTo199: () => Promise<unknown>;
};

async function fillAndBlur(input: Locator, value: string) { await input.fill(value); await input.blur(); }
function readDefinition(project: Project, graphId: string) {
  const graph = project.blueprints.find(item => item.id === graphId);
  assert.ok(graph?.componentDefinition?.version === 2);
  return { graph, definition: graph.componentDefinition };
}

export async function componentClickSource(page: Page, fixture: DefinitionFixture) {
  const member = page.locator(`.ui-inspector:visible [data-ui-object-component="${fixture.hostId}"]`);
  const settings = member.locator(`[data-ui-behavior-instance="${fixture.mountId}"] [data-ui-inspector-group="script-behavior-settings-${fixture.mountId}"]`);
  await openDisclosureAncestors(settings);
  if (await settings.getAttribute('open') === null) await settings.locator(':scope > summary').click();
  return settings.getByRole('combobox', { name: '点击时 · author_click事件来源', exact: true });
}

export async function checkEngineComponentDefinition(page: Page, fixture: DefinitionFixture & DefinitionControls) {
  await fixture.openBlueprint(fixture.graphId);
  const properties = page.getByRole('complementary', { name: '蓝图属性', exact: true });
  await properties.getByRole('button', { name: '输入与输出', exact: true }).click();
  const contract = properties.getByRole('region', { name: '第二版组件定义', exact: true });
  const fields = contract.getByRole('region', { name: '组件实例字段', exact: true });
  const events = contract.getByRole('region', { name: '组件多事件', exact: true });
  const field = (id: string) => fields.locator(`[data-component-definition-field="${id}"]`);
  const event = (id: string) => events.getByRole('group', { name: id, exact: true });

  await event(fixture.obsoleteEvent).getByRole('button', { name: '删除事件', exact: true }).click();
  await expect(event(fixture.obsoleteEvent)).toHaveCount(0);
  const obsolete = field(fixture.obsoleteField);
  await obsolete.getByRole('button', { name: '删除组件字段 待删除字段', exact: true }).click();
  await expect(obsolete.locator('[data-component-field-removal]')).toContainText('1 个组件实例的已填字段值会清除。');
  await obsolete.getByRole('button', { name: '确认删除字段', exact: true }).click();
  await expect(obsolete).toHaveCount(0);

  const addField = async (name: string, type: string) => {
    const cards = fields.locator('[data-component-definition-field]'), count = await cards.count();
    await fields.getByRole('button', { name: '添加字段', exact: true }).click();
    await expect(cards).toHaveCount(count + 1);
    const card = cards.last(), id = await card.getAttribute('data-component-definition-field');
    assert.ok(id);
    await fillAndBlur(card.getByLabel('字段显示名称', { exact: true }), name);
    await card.getByLabel(`${name}字段类型`, { exact: true }).selectOption(type);
    return { card, id };
  };
  const enabled = await addField('显示高级字段', 'boolean');
  await enabled.card.getByLabel('显示高级字段默认值', { exact: true }).selectOption('false');
  const mode = await addField('显示模式', 'enum');
  await mode.card.getByRole('button', { name: '添加选项', exact: true }).click();
  await mode.card.getByLabel('显示模式默认值', { exact: true }).selectOption('option_2');
  await mode.card.getByLabel('说明', { exact: true }).fill('切换实例的显示方式。');
  await mode.card.getByLabel('分组', { exact: true }).fill('外观');
  await mode.card.getByLabel('同行宽度', { exact: true }).selectOption('half');

  const tone = await addField('颜色设置', 'color');
  const toneColor = tone.card.getByRole('textbox', { name: '颜色设置默认值', exact: true });
  await toneColor.fill('#333555'); await toneColor.press('Tab');
  await tone.card.locator('summary').filter({ hasText: /^条件显示$/ }).click();
  await tone.card.getByLabel('依赖字段', { exact: true }).selectOption(enabled.id);
  await tone.card.getByLabel('显示高级字段条件值', { exact: true }).selectOption('true');

  const image = await addField('商品素材', 'asset');
  await image.card.getByLabel('素材类型', { exact: true }).selectOption('image');
  const balance = await addField('余额引用', 'variable');
  await balance.card.getByLabel('变量类型', { exact: true }).selectOption('number');
  await balance.card.getByLabel('默认访问权限', { exact: true }).selectOption('readWrite');
  const target = await addField('按钮目标', 'component');
  await target.card.getByLabel('目标类型', { exact: true }).selectOption('button');
  const textTarget = await addField('文字目标', 'component');
  await textTarget.card.getByLabel('目标类型', { exact: true }).selectOption('text');
  const messageName = await addField('事件消息名称', 'string');
  await addField('定时数据', 'number');
  const positions = await addField('停靠位置', 'list');
  await positions.card.getByLabel('每项类型', { exact: true }).selectOption('number');
  await positions.card.getByLabel('最大项目数', { exact: true }).fill('5');
  await positions.card.locator('.component-v2-list > button').filter({ hasText: '添加一项' }).click();
  await positions.card.getByLabel('停靠位置列表默认值 第 1 项', { exact: true }).fill('3');
  const layout = await addField('窗口初始变换', 'uiTransform');
  await layout.card.getByLabel('窗口初始变换默认值', { exact: true }).click();
  await layout.card.locator('[data-ui-transform-field="x"]').getByRole('checkbox').check();
  await layout.card.locator('[data-ui-transform-field="x"]').getByRole('spinbutton').fill('0.33');

  const addEvent = async (eventId: string, kind: string) => {
    await events.getByRole('button', { name: '添加事件', exact: true }).click();
    const created = events.locator('fieldset.component-v2-event').last();
    await fillAndBlur(created.getByRole('textbox', { name: /事件标识$/ }), eventId);
    await event(eventId).getByLabel('触发时机', { exact: true }).selectOption(kind);
    return event(eventId);
  };
  const tick = await addEvent('author_tick', 'timer');
  await tick.getByLabel('间隔秒数', { exact: true }).fill('2');
  await addEvent('author_click', 'click');
  const states = contract.getByRole('region', { name: '组件私有状态', exact: true });
  await states.getByRole('button', { name: '添加状态', exact: true }).click();
  const state = states.locator('fieldset.component-v2-state').last();
  await expect(state.getByLabel(/稳定标识/)).toHaveAttribute('readonly', '');
  await state.getByLabel('值类型', { exact: true }).selectOption('list');
  await state.getByLabel('每项类型', { exact: true }).selectOption('number');
  await state.locator('.component-v2-list > button').filter({ hasText: '添加一项' }).click();
  await state.getByRole('spinbutton').fill('8');

  const messages = contract.getByRole('region', { name: '组件消息和能力', exact: true });
  await messages.getByRole('button', { name: '添加消息', exact: true }).click();
  await fillAndBlur(messages.getByRole('textbox', { name: /消息名称$/ }), 'author.finished');
  const message = messages.getByRole('group', { name: 'author.finished', exact: true });
  await message.getByLabel('载荷类型', { exact: true }).selectOption('number');
  await message.getByLabel('允许发送', { exact: true }).check();
  await message.getByLabel('允许订阅', { exact: true }).check();
  const subscription = await addEvent('author_message', 'message');
  await expect(subscription.getByLabel('订阅消息', { exact: true })).toHaveValue('author.finished');
  await messages.locator('summary').filter({ hasText: /^能力声明$/ }).click();
  await messages.getByLabel('变量 · 余额引用', { exact: true }).selectOption('readWrite');
  await messages.getByLabel('对象 · 按钮目标', { exact: true }).selectOption('write');
  await messages.getByLabel(`允许调用：${fixture.helperName}`, { exact: true }).check();
  await expect(message.getByLabel('载荷类型', { exact: true }).locator('option:checked')).toHaveText('数值');
  const actions = message.locator('.component-v2-message-actions');
  await actions.scrollIntoViewIfNeeded();
  const messageActions = await actions.evaluate(element => {
    const parent = element.getBoundingClientRect();
    return [...element.children].map(child => {
      const bounds = child.getBoundingClientRect();
      return { left: bounds.left - parent.left, right: bounds.right - parent.left, top: bounds.top - parent.top, bottom: bounds.bottom - parent.top, width: parent.width };
    });
  });
  assert.equal(messageActions.length, 3);
  for (const [index, bounds] of messageActions.entries()) {
    assert.ok(bounds.left >= 0 && bounds.right <= bounds.width, JSON.stringify(messageActions));
    const previous = messageActions[index - 1];
    if (previous) assert.ok(bounds.left - previous.right >= 4 || bounds.top - previous.bottom >= 4, JSON.stringify(messageActions));
  }
  await fixture.capture('component-definition-message-and-capabilities');

  const edited = await fixture.save(), { graph, definition } = readDefinition(edited, fixture.graphId);
  const reference = (value: Pick<BlueprintGraph, 'exposedInputs'>, id: string) => value.exposedInputs.find(pin => pin.id === id);
  const mount = (project: Project) => {
    const host = project.ui.components.find(item => item.id === fixture.hostId);
    assert.ok(host?.objectId === fixture.hostObjectId && host.kind === 'button');
    const instance = host.scriptBehaviors?.find(item => item.id === fixture.mountId);
    assert.ok(instance?.definition && instance.version === 2 && instance.graphId === fixture.graphId);
    return { host, instance };
  };
  const { instance: cleaned } = mount(edited);
  assert.ok(!graph.nodes.some(node => node.id === fixture.obsoleteEntry) && !cleaned.eventSources?.[fixture.obsoleteEvent]);
  assert.ok(!reference(graph, fixture.obsoleteField) && !cleaned.inputs[fixture.obsoleteField]);
  assert.equal(definition.fields?.[mode.id].defaultValue, 'option_2');
  assert.deepEqual(definition.fields?.[tone.id].visibleWhen, { fieldId: enabled.id, equals: true });
  assert.equal(definition.fields?.[image.id].assetKind, 'image');
  assert.deepEqual(definition.fields?.[positions.id].defaultValue, [3]);
  assert.equal(reference(graph, positions.id)?.defaultValue, undefined);
  assert.deepEqual(definition.fields?.[layout.id].defaultValue, { x: .33 });
  assert.deepEqual(definition.state?.[0].initial, [8]);
  assert.equal(definition.events?.find(item => item.id === 'author_tick')?.intervalSeconds, 2);
  assert.deepEqual(definition.capabilities, {
    emits: ['author.finished'], receives: ['author.finished'], variables: [{ fieldId: balance.id, access: 'readWrite' }], objects: [{ fieldId: target.id, access: 'write' }], functions: [fixture.helperId],
  });

  await fixture.design(); await fixture.select(fixture.hostObjectId);
  const member = page.locator(`.ui-inspector:visible [data-ui-object-component="${fixture.hostId}"]`);
  const instance = member.locator(`[data-ui-behavior-instance="${fixture.mountId}"]`);
  await openDisclosureAncestors(instance);
  await expect(instance).toBeVisible();
  await expect(instance.locator(`[data-ui-behavior-pin="${tone.id}"]`)).toHaveCount(0);
  await instance.getByLabel('显示高级字段 值', { exact: true }).selectOption('true');
  await expect(instance.locator(`[data-ui-behavior-pin="${tone.id}"]`)).toBeVisible();
  await instance.getByLabel('余额引用 来源', { exact: true }).selectOption('variable');
  await instance.getByLabel('余额引用 作品变量', { exact: true }).selectOption(fixture.variableId);
  const clickSource = await componentClickSource(page, fixture);
  await clickSource.selectOption(fixture.sourceId);
  await expect(clickSource).toHaveValue(fixture.sourceId);
  const targetSource = instance.getByLabel('按钮目标 来源', { exact: true });
  await expect(targetSource.locator('option[value="source"]')).toHaveCount(1);
  await targetSource.selectOption('source');
  const textTargetSource = instance.getByLabel('文字目标 来源', { exact: true });
  await expect(textTargetSource.locator('option[value="source"]')).toHaveCount(0);
  const messageNameSource = instance.getByLabel('事件消息名称 来源', { exact: true });
  await expect(messageNameSource.locator('option[value="messageName"]')).toHaveCount(1);
  await messageNameSource.selectOption('messageName');
  await expect(instance.getByLabel('定时数据 来源', { exact: true }).locator('option[value="messageName"]')).toHaveCount(0);
  await fixture.narrowTo199();
  const right = page.locator('.ui-inspector-shell .inspector-scroll:visible');
  await expect.poll(() => right.evaluate(element => [element.clientWidth, element.scrollWidth])).toEqual([199, 199]);
  await clickSource.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(clickSource).toBeInViewport({ ratio: 1 });
  await expect(clickSource.locator('option:checked')).toContainText('组件契约独立来源');
  await fixture.capture('component-v2-instance-fields-and-event-source-199');
  const saved = await fixture.save(), { host, instance: final } = mount(saved);
  assert.deepEqual(final.inputs[balance.id], { source: 'variable', variableId: fixture.variableId, access: 'readWrite' });
  assert.deepEqual(final.inputs[target.id], { source: 'source' });
  assert.deepEqual(final.inputs[messageName.id], { source: 'messageName' });
  assert.deepEqual(final.eventSources, { author_click: fixture.sourceId });
  assert.deepEqual(uiScriptBehaviorProblems(saved, host), []);
}

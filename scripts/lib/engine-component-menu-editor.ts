import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { buildExtension } from '../../src/core/extension-authoring';
import { planExtension } from '../../src/core/extensions';
import { createProject, type BlueprintGraph, type Project } from '../../src/core/model';
import { componentV2ProjectFormat, requireProjectFormat } from '../../src/core/project-format';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { assertPopoverItemsReachable } from './popover-acceptance';
import { expectWorkbenchSaved } from './ui-design-controls';

interface ComponentMenuCheck {
  objectId: string;
  textObjectId: string;
  textId: string;
  localDefinition: BlueprintGraph;
  extensionDefinition: BlueprintGraph;
  extensionName: string;
  descriptionQuery: string;
  fieldId: string;
  select: (id: string) => Promise<void>;
  save: () => Promise<Project>;
  narrowTo199: () => Promise<unknown>;
  capture: (name: string) => Promise<void>;
}

export type EngineComponentMenuFixture = Omit<ComponentMenuCheck, 'select' | 'save' | 'narrowTo199' | 'capture'>;

export function addEngineComponentMenuFixture(project: Project): EngineComponentMenuFixture {
  const objectId = 'qa_component_menu_object', textObjectId = 'qa_component_menu_text_object', textId = 'qa_component_menu_text';
  const localId = 'qa_component_menu_local';
  const metadata = { id: 'qa.component-menu', version: '1.0.0', name: '海岸短签组件包', author: '菜单验收夹具', license: '原创隔离验收使用' };
  assert.ok(!project.extensions?.installed.some(record => record.id === metadata.id) && !project.blueprints.some(graph => graph.id === localId)
    && !project.ui.components.some(item => [objectId, textObjectId, textId].includes(item.id)), '菜单夹具已存在，请使用未添加过菜单夹具的桌面测试工程。');

  const localDefinition = createBlueprintGraph('function', '本地短签');
  localDefinition.id = localId; localDefinition.description = '作品自己的短签，可在多个对象间复用。';
  localDefinition.componentDefinition = { version: 2, events: [{ id: 'show', event: 'show', entryNodeId: localDefinition.nodes[0].id }] };
  const author = createProject('菜单扩展来源'), descriptionQuery = '潮表页脚';
  const offered = createBlueprintGraph('function', '海岸短签'), source = 'function caption_value(caption: string): void { return; }';
  offered.id = 'qa_component_menu_offered'; offered.description = `为${descriptionQuery}提供一条简短题词。`;
  offered.nodes = []; offered.script = { language: 'vns-ts', version: 2, source };
  const { exposedInputs, exposedOutputs } = behaviorScriptPins(compileBehaviorScript(source, { version: 2 }));
  offered.exposedInputs = exposedInputs; offered.exposedOutputs = exposedOutputs;
  const field = exposedInputs[0]; field.name = '题词'; field.defaultValue = '晚潮';
  offered.componentDefinition = {
    version: 2, fields: { [field.id]: { type: 'string', defaultValue: field.defaultValue } },
    events: [{ id: 'show', event: 'show', scriptFunction: 'caption_value' }],
  };
  author.blueprints.push(offered); requireProjectFormat(author, componentV2ProjectFormat);

  const built = buildExtension(author, { pages: [], blueprints: [], components: [offered.id] }, metadata, {});
  assert.ok(built.manifest && built.project, built.problems.join('；'));
  const manifest = { ...built.manifest, project: createHash('sha256').update(JSON.stringify(built.project)).digest('hex') };
  const plan = planExtension(project, { kind: 'install', packageId: metadata.id }, { manifest, project: built.project });
  const candidate = plan.candidate;
  assert.ok(plan.canApply && candidate?.extensions, plan.problems.join('；'));
  const record = candidate.extensions.installed.find(item => item.id === metadata.id);
  const resource = record?.resources.find(item => item.kind === 'blueprint' && item.id === offered.id);
  assert.ok(record && resource?.kind === 'blueprint', '安装计划没有生成该组件的来源记录。');
  const extensionDefinition = candidate.blueprints.find(graph => graph.id === resource.projectId);
  assert.ok(extensionDefinition?.componentDefinition, '安装计划没有生成对应的组件定义。');

  project.blueprints.push(localDefinition, extensionDefinition); project.extensions = candidate.extensions;
  requireProjectFormat(project, candidate.schemaVersion);
  project.ui.pages = { ...project.ui.pages, say: { ...project.ui.pages?.say, layout: 'custom' } };
  insertUiObject(project, 'ui:say', undefined, { name: '菜单验收空对象', x: .74, y: .04, width: .18, height: .065 }).id = objectId;
  insertUiObject(project, 'ui:say', undefined, { name: '菜单验收文字对象', x: .81, y: .105, width: .16, height: .045 }).id = textObjectId;
  addUiObjectComponent(project, 'ui:say', textObjectId, 'text', { name: '短签文字', text: '海岸手记' }).id = textId;
  return { objectId, textObjectId, textId, localDefinition, extensionDefinition, extensionName: record.name, descriptionQuery, fieldId: field.id };
}

export async function openEngineComponentMenu(page: Page, objectId: string) {
  const inspector = page.locator('.ui-inspector:visible');
  const cards = inspector.locator(`[data-ui-object-components="${objectId}"]`);
  await expect(inspector.locator('.ui-component-add-menu')).toHaveCount(1);
  const trigger = cards.getByRole('button', { name: '为当前对象添加组件', exact: true });
  await trigger.click();
  const menu = cards.getByRole('group', { name: '可添加的对象组件', exact: true });
  const search = menu.getByRole('searchbox', { name: '搜索对象组件', exact: true });
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(search).toBeFocused();
  return { cards, trigger, menu, search };
}

export async function checkEngineComponentMenu(page: Page, config: ComponentMenuCheck) {
  const inspector = page.locator('.ui-inspector:visible'), panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
  const synced = () => panel.evaluate(element => [element.clientWidth, element.scrollWidth]);
  for (const target of [config.textObjectId, config.objectId]) {
    await config.select(target);
    const { cards, trigger, menu, search } = await openEngineComponentMenu(page, target);
    await expect(menu.locator('[data-ui-add-group] > [data-choice-group-heading] > span')).toHaveText(['内置组件', '我的组件', '扩展里的组件']);
    const local = menu.locator('[data-ui-add-group="local"]').getByRole('button', { name: `添加自定义组件：${config.localDefinition.name}`, exact: true });
    const installed = menu.locator('[data-ui-add-group="extension"]').getByRole('button', { name: `添加自定义组件：${config.extensionDefinition.name}`, exact: true });
    await expect(local).toContainText(config.localDefinition.description!);
    await expect(installed).toContainText(config.extensionName);
    const options = menu.locator('[data-ui-add-option]:not(:disabled)');
    await assertPopoverItemsReachable(menu, [options.first(), options.last()]);
    await search.fill(config.descriptionQuery);
    await expect(menu.locator('[data-ui-add-option]')).toHaveCount(1);
    await expect(installed).toContainText(config.extensionDefinition.description!);
    await search.press('ArrowDown'); await expect(installed).toBeFocused();
    if (target === config.textObjectId) {
      await installed.press('Escape'); await expect(menu).toBeHidden(); await expect(trigger).toBeFocused();
      await expect(cards.locator(`[data-ui-object-component="${config.textId}"]`)).toBeVisible();
      await expect(cards.locator('[data-ui-behavior-instance]')).toHaveCount(0);
      await expectWorkbenchSaved(page);
    } else {
      await config.capture('component-menu-description');
      await installed.press('Enter'); await expect(menu).toBeHidden();
    }
  }
  const saved = await config.save();
  const mounts = saved.ui.components.find(item => item.id === config.objectId)?.scriptBehaviors;
  assert.ok(mounts?.length === 1 && mounts[0].definition && mounts[0].version === 2);
  assert.equal(mounts[0].graphId, config.extensionDefinition.id);
  const instance = inspector.locator(`[data-ui-object-components="${config.objectId}"] [data-ui-behavior-instance="${mounts[0].id}"]`);
  const details = instance.locator(`details[data-ui-inspector-group="script-behavior-settings-${mounts[0].id}"]`);
  const field = instance.locator(`[data-ui-behavior-pin="${config.fieldId}"]`);
  await expect(field).toBeVisible(); await expect(details).toHaveJSProperty('open', false);
  await expect(field.getByLabel('题词 值', { exact: true })).toHaveValue('晚潮');
  assert.ok(await field.evaluate(element => !!(element.compareDocumentPosition(element.closest('[data-ui-behavior-instance]')!.querySelector('details[data-ui-inspector-group^="script-behavior-settings-"]')!) & Node.DOCUMENT_POSITION_FOLLOWING)));
  await config.narrowTo199();
  await expect.poll(synced).toEqual([199, 199]);
  await field.scrollIntoViewIfNeeded();
  await config.capture('component-fields-first-199');
  await details.locator(':scope > summary').click();
  const definition = details.getByLabel('组件定义', { exact: true });
  await expect(definition).toBeVisible(); await expect(definition).toHaveValue(config.extensionDefinition.id);
  await definition.scrollIntoViewIfNeeded();
  await expect.poll(synced).toEqual([199, 199]);
  await config.capture('component-metadata-199');
}

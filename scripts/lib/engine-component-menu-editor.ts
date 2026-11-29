import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { buildExtension } from '../../src/core/extension-authoring';
import { planExtension } from '../../src/core/extensions';
import { createProject, type BlueprintGraph, type Project } from '../../src/core/model';
import { requireProjectFormat, uiBehaviorProjectFormat } from '../../src/core/project-format';

interface ComponentMenuCheck {
  objectId: string;
  legacyControlId: string;
  localDefinition: BlueprintGraph;
  extensionDefinition: BlueprintGraph;
  extensionName: string;
  descriptionQuery: string;
  fieldId: string;
  select: (id: string) => Promise<void>;
  narrowTo199: () => Promise<unknown>;
  capture: (name: string) => Promise<void>;
}

export type EngineComponentMenuFixture = Omit<ComponentMenuCheck, 'select' | 'narrowTo199' | 'capture'>;

export function addEngineComponentMenuFixture(project: Project): EngineComponentMenuFixture {
  const objectId = 'qa_component_menu_object', legacyControlId = 'qa_component_menu_flat_text', localId = 'qa_component_menu_local';
  const metadata = { id: 'qa.component-menu', version: '1.0.0', name: '海岸短签组件包', author: '菜单验收夹具', license: '原创隔离验收使用' };
  assert.ok(!project.extensions?.installed.some(record => record.id === metadata.id) && !project.blueprints.some(graph => graph.id === localId)
    && !project.ui.components.some(item => item.id === objectId || item.id === legacyControlId), '菜单夹具已存在，请使用未添加过菜单夹具的桌面测试工程。');

  const localDefinition = createBlueprintGraph('function', '本地短签');
  localDefinition.id = localId; localDefinition.description = '作品自己的短签，可在多个对象间复用。'; localDefinition.componentDefinition = { version: 1 };
  const author = createProject('菜单扩展来源'), descriptionQuery = '潮表页脚';
  const offered = createBlueprintGraph('function', '海岸短签'), source = 'function caption_value(caption: string): void { return; }';
  offered.id = 'qa_component_menu_offered'; offered.description = `为${descriptionQuery}提供一条简短题词。`;
  offered.nodes = []; offered.script = { language: 'vns-ts', version: 1, source }; offered.componentDefinition = { version: 1 };
  const { exposedInputs, exposedOutputs } = behaviorScriptPins(compileBehaviorScript(source));
  offered.exposedInputs = exposedInputs; offered.exposedOutputs = exposedOutputs;
  const field = exposedInputs[0]; field.name = '题词'; field.defaultValue = '晚潮';
  author.blueprints.push(offered); requireProjectFormat(author, uiBehaviorProjectFormat);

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
  project.ui.components.push(
    { id: objectId, name: '菜单验收空对象', objectRoot: true, kind: 'panel', page: 'say', text: '', x: .74, y: .04, width: .18, height: .065 },
    { id: legacyControlId, name: '菜单验收旧版文字', kind: 'text', page: 'say', text: '海岸手记', x: .74, y: .12, width: .18, height: .045 },
  );
  return { objectId, legacyControlId, localDefinition, extensionDefinition, extensionName: record.name, descriptionQuery, fieldId: field.id };
}

export async function checkEngineComponentMenu(page: Page, config: ComponentMenuCheck) {
  const inspector = page.locator('.ui-inspector:visible'), panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
  const menu = inspector.locator('.ui-component-add-menu:popover-open');
  const synced = () => panel.evaluate(element => [element.clientWidth, element.scrollWidth]);
  for (const [target, triggerName] of [[config.legacyControlId, '为当前控件添加组件'], [config.objectId, '为当前对象添加组件']] as const) {
    await config.select(target);
    await expect(inspector.locator('.ui-component-add-menu')).toHaveCount(1);
    const trigger = inspector.getByRole('button', { name: triggerName, exact: true });
    await trigger.click();
    await expect(menu.locator('.ui-add-category-title')).toHaveText(['内置组件', '我的组件', '扩展里的组件']);
    const local = menu.locator('[data-ui-add-group="local"]').getByRole('button', { name: `添加自定义组件：${config.localDefinition.name}`, exact: true });
    const installed = menu.locator('[data-ui-add-group="extension"]').getByRole('button', { name: `添加自定义组件：${config.extensionDefinition.name}`, exact: true });
    await expect(local).toContainText(config.localDefinition.description!);
    await expect(installed).toContainText(config.extensionName);
    const search = menu.getByRole('searchbox'); await expect(search).toBeFocused(); await search.fill(config.descriptionQuery);
    await expect(menu.locator('[data-ui-add-option]')).toHaveCount(1);
    await expect(installed).toContainText(config.extensionDefinition.description!);
    await search.press('ArrowDown'); await expect(installed).toBeFocused();
    if (target === config.legacyControlId) { await installed.press('Escape'); await expect(menu).toHaveCount(0); await expect(trigger).toBeFocused(); }
    else {
      await config.capture('component-menu-description');
      await installed.press('Enter'); await expect(menu).toHaveCount(0);
    }
  }
  const instance = inspector.locator('[data-ui-behavior-instance]').filter({ has: page.locator(`[aria-label="组件定义"] > option[value="${config.extensionDefinition.id}"]:checked`) }).last();
  const details = instance.locator('details[data-ui-inspector-group^="script-behavior-settings-"]');
  const field = instance.locator(`[data-ui-behavior-pin="${config.fieldId}"]`);
  await expect(field).toBeVisible(); await expect(details).toHaveJSProperty('open', false);
  assert.ok(await field.evaluate(element => !!(element.compareDocumentPosition(element.closest('[data-ui-behavior-instance]')!.querySelector('details[data-ui-inspector-group^="script-behavior-settings-"]')!) & Node.DOCUMENT_POSITION_FOLLOWING)));
  await config.narrowTo199();
  await expect.poll(synced).toEqual([199, 199]);
  await config.capture('component-fields-first-199');
  await details.locator(':scope > summary').click(); await expect(instance.getByLabel('组件定义', { exact: true })).toBeVisible();
  await expect.poll(synced).toEqual([199, 199]);
  await config.capture('component-metadata-199');
}

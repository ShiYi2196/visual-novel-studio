import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject, type Project } from '../src/core/model';
import { createBlueprintGraph } from '../src/core/blueprint';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { insertUiObject, addUiObjectComponent } from '../src/core/ui-objects';
import { pageAndBindingFormat, requireProjectFormat, withStoredTextFormat } from '../src/core/project-format';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { autosaveProject } from '../src/desktop/project-store';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

function fixture(name: string) {
  const project = createProject(name), root = insertUiObject(project, 'ui:main', undefined, { name: '当前组件对象' });
  root.id = 'current_component_owner';
  const caption = addUiObjectComponent(project, 'ui:main', root.id, 'text', { text: '设计文字' });
  caption.id = 'current_component_text';
  const graph = createBlueprintGraph('function', '文字显示组件'), source = 'function show(target: component, content: string): void { setText(target, content); }';
  graph.id = 'current_component_definition'; graph.nodes = []; graph.links = [];
  graph.script = { language: 'vns-ts', version: 2, source };
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
  graph.exposedInputs.find(pin => pin.id === 'content')!.name = '内容';
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' }, content: { type: 'string', defaultValue: '当前组件内容' } }, events: [{ id: 'show', event: 'show', scriptFunction: 'show' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }] } };
  project.blueprints.push(graph);
  root.scriptBehaviors = [{ id: 'current_component_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'component', componentId: caption.id }, content: { source: 'constant', value: '当前组件内容' } } }];
  requireProjectFormat(project, pageAndBindingFormat(project));
  return withStoredTextFormat(project);
}

function content(project: Project) {
  return project.ui.components.find(item => item.id === 'current_component_owner')!.scriptBehaviors![0].inputs.content;
}

await runDesktopAcceptance({ artifactFolder: 'current-model-cleanup-2026-12-07', label: '当前模型清理', modules: {
  components: {
    fixture: ({ name }) => fixture(name),
    async run(context) {
      const { page } = context;
      await context.design('ui:main'); await context.selectObject('current_component_owner');
      const field = page.getByLabel('内容 值', { exact: true });
      await context.check('当前类型化组件可以直接编辑，不出现迁移入口', async () => {
        await expect(field).toHaveValue('当前组件内容');
        await expect(page.getByText('旧脚本挂载', { exact: true })).toHaveCount(0);
        await expect(page.getByText('升级界面结构', { exact: true })).toHaveCount(0);
        await field.fill('修改后的当前内容'); await field.press('Tab');
        assert.deepEqual(content(await context.save()), { source: 'constant', value: '修改后的当前内容' });
        await context.capture('01-current-component');
      });
      await context.check('组件修改共用统一撤销重做，预演执行当前组件定义', async () => {
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        await expect(field).toHaveValue('当前组件内容');
        await page.getByRole('button', { name: '重做', exact: true }).click();
        await expect(field).toHaveValue('修改后的当前内容');
        const saved = await context.save(), preview = previewUiLogic(saved, saved.ui.components.filter(item => item.page === 'main'), 'ui:main');
        assert.equal(preview.layers[0].components.find(item => item.component.id === 'current_component_text')?.component.text, '修改后的当前内容');
        await context.capture('02-shared-history');
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 属性栏与保存重开`, async () => {
        await context.setTheme(theme);
        await context.page.getByLabel('内容 值', { exact: true }).scrollIntoViewIfNeeded();
        await context.capture('03-' + theme);
        const saved = await context.save(); await context.reopen();
        await context.design('ui:main'); await context.selectObject('current_component_owner');
        await expect(context.page.getByLabel('内容 值', { exact: true })).toHaveValue('修改后的当前内容');
        assert.deepEqual(content(await context.read()), content(saved));
      });
    },
  },
  recovery: {
    fixture: ({ name }) => fixture(name),
    async prepare({ projectFile }, project) {
      const recovered = structuredClone(project);
      recovered.ui.components.find(item => item.id === 'current_component_owner')!.scriptBehaviors![0].inputs.content = { source: 'constant', value: '统一恢复的组件内容' };
      await autosaveProject(projectFile, recovered, true, { projectDirty: true });
    },
    async run(context) {
      await context.check('实际窗口恢复统一工程，保存后再次打开不重复恢复', async () => {
        assert.deepEqual(content(await context.read()), { source: 'constant', value: '当前组件内容' });
        await context.design('ui:main'); await context.selectObject('current_component_owner');
        await expect(context.page.getByLabel('内容 值', { exact: true })).toHaveValue('统一恢复的组件内容');
        const saved = await context.save();
        assert.deepEqual(content(saved), { source: 'constant', value: '统一恢复的组件内容' });
        await context.page.getByLabel('内容 值', { exact: true }).scrollIntoViewIfNeeded();
        await context.capture('04-unified-recovery');
        await context.reopen(); assert.deepEqual(content(await context.read()), content(saved));
      });
    },
  },
} });

import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { evaluateUiStackInputs } from '../src/core/ui-value-source';
import type { UiStackInputs } from '../src/core/ui-value-stack-schema';

test('原子求整份弹窗实参，相同前序结果不共享对象，失败不返回之前的字段', () => {
  const project = createProject('弹窗传参对照');
  project.ui.clickPlans = [{ version: 1, id: 'probe', name: '传参测试', steps: [] }];
  project.assets = [{ id: 'picture', name: '插画', kind: 'image', path: 'picture.png' }];
  const fields: UiStackInputs = {
    action: { version: 1, type: 'string', base: { kind: 'stepOutput', stepId: 'ask', outputId: 'actionId' } },
    assets: { version: 1, type: 'list', itemType: 'asset', base: { kind: 'planInput', inputId: 'media' } },
    placement: { version: 1, type: 'uiTransform', base: { kind: 'stepOutput', stepId: 'ask', outputId: 'pose' } },
    title: { version: 1, type: 'string', base: { kind: 'template', parts: [{ kind: 'planInput', inputId: 'heading' }, '!'] } },
  };
  const contexts = [
    { media: ['picture', ''], heading: '已选择' }, { media: ['removed'], heading: '有效' },
    { media: [], heading: '😀'.repeat(16383) + '字' }, { media: [], heading: '😀'.repeat(16384) },
  ];
  const expected = contexts.map(planInputs => {
    const pose = { x: 0, opacity: 0 }, steps = { ask: { actionId: 'choose', pose } };
    try {
      const values = evaluateUiStackInputs(project, fields, { planInputs, stepOutputs: steps });
      assert.notEqual(values.placement, pose);
      return [values.action, (values.assets as string[]).length, (values.title as string).length, values.placement];
    } catch (error) { return error instanceof Error && /实参 (assets|title)/.exec(error.message)?.[1]; }
  });
  assert.deepEqual(expected, [['choose', 2, 4, { x: 0, opacity: 0 }], 'assets', ['choose', 0, 32768, { x: 0, opacity: 0 }], 'title']);
});

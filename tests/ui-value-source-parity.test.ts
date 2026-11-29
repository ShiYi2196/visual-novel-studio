import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { evaluateUiStackInputs } from '../src/core/ui-value-source';
import type { UiStackInputs } from '../src/core/ui-value-stack-schema';
import { createUiControllerPagePortRuntime } from '../src/runtime/ui-controller-page-port-runtime';
import { createUiValueStackRuntime } from '../src/runtime/ui-value-stack-runtime';

test('TS 和生成的 Python 原子求整份弹窗实参，相同前序结果不共享对象，失败不返回之前的字段', () => {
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
  const runtime = createUiValueStackRuntime(project);
  assert.ok(runtime);
  const source = `import json\nif True:\n${createUiControllerPagePortRuntime([])}${runtime}
stacks = json.loads(${JSON.stringify(JSON.stringify(fields))})
results = []
for inputs in [{'media':['picture',''], 'heading':'已选择'}, {'media':['removed'], 'heading':'有效'}, {'media':[], 'heading':'😀'*16383+'字'}, {'media':[], 'heading':'😀'*16384}]:
    pose = dict(x=0, opacity=0)
    steps = dict(ask=dict(actionId='choose', pose=pose))
    try:
        values = vn_ui_value_stack_inputs(stacks, dict(plan_inputs=inputs, step_outputs=steps))
        assert values['placement'] is not pose
        results.append([values['action'], len(values['assets']), len(values['title'].encode('utf-16-le'))//2, values['placement']])
    except VnUiValueStackError as problem:
        results.append(str(problem).split('：')[0].split(' ')[-1])
print(json.dumps(results))
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.deepEqual(JSON.parse(result.stdout), expected);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { packageContents } from '../src/core/extension-package';
import { createProject, type BlueprintGraph } from '../src/core/model';
import { componentV2ProjectFormat } from '../src/core/project-format';
import { ComponentResourceDetails } from '../src/renderer/ExtensionComponentDetails';
import { expectCandidate, graphOf, install, packageSource } from './helpers/extension-packages';

test('组件详情按包内名称展示随附辅助蓝图，安装后按重映射的基准图解析', () => {
  const author = createProject('组件包');
  author.schemaVersion = componentV2ProjectFormat;
  const helper = graphOf(author, 'pack_helper', '计时辅助流程', [{ id: 'helper_start', type: 'event' }, { id: 'helper_end', type: 'return' }],
    [['helper_start', 'exec', 'helper_end', 'exec_in']]);
  const component = graphOf(author, 'pack_timer', '计时组件', [{ id: 'timer_start', type: 'event' }, { id: 'timer_call', type: 'callFunction', properties: { graphId: helper.id } }],
    [['timer_start', 'exec', 'timer_call', 'exec_in']]);
  component.componentDefinition = { version: 2, fields: {}, events: [{ id: 'shown', event: 'show', entryNodeId: 'timer_start' }], capabilities: { functions: [helper.id] } };
  synchronizeBlueprintSignatures(author);
  const source = packageSource('sample.timer', '1.0.0', author, [{ kind: 'component', id: component.id, name: component.name }]);
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  const assertDetails = (graphs: BlueprintGraph[]) => {
    const graph = graphs.find(item => item.componentDefinition), called = graphs.find(item => item.name === helper.name);
    assert.ok(graph?.componentDefinition?.version === 2 && called);
    assert.deepEqual(graph.componentDefinition.capabilities?.functions, [called.id]);
    const markup = renderToStaticMarkup(createElement(ComponentResourceDetails, { graph, graphs }));
    assert.ok(markup.includes(`声明能力：调用蓝图“${helper.name}”`));
    assert.ok(!markup.includes(helper.id) && !markup.includes(called.id));
    return called.id;
  };
  assert.equal(assertDetails(contents.resources.flatMap(resource => resource.kind === 'blueprint' ? [resource.graph] : [])), helper.id);
  const installed = expectCandidate(install(createProject(), source)).extensions!.installed[0];
  assert.notEqual(assertDetails(installed.resources.flatMap(resource => resource.kind === 'blueprint' ? [resource.baseline] : [])), helper.id);
});

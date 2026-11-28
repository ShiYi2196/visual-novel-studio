// Builds the packages that ship with the editor. Each starts as a small project
// and goes through the same steps as a package an author makes from their work,
// so the bundled ones are also a check that those steps hold.
//
//   corepack pnpm exec tsx scripts/create-bundled-extensions.ts
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { extensionCoverPath } from '../src/core/extension-cover';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blueprintNodeDefaults, blueprintPin, synchronizeBlueprintNodeValuePins, type BlueprintNodeType } from '../src/core/blueprint';
import { buildExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { extensionManifestSchema } from '../src/core/extension-state';
import { blueprintGraphSchema, createProject, type BlueprintGraph, type BlueprintNode, type Project, type VariableValue } from '../src/core/model';
import { addProjectGraphs } from '../src/core/project-resources';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { atomicWrite, PROJECT_FILENAME } from '../src/desktop/project-store';
import { investigationPackage, investigationPresetId, tideInvestigationAuthor } from './lib/tide-archive-investigation';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'extensions');
const author = '叙事工坊';

/** Compares a value with a difficulty and reports the margin and whether it passed. It changes nothing in the work. */
function attributeCheck(): Project {
  const project = createProject('属性检定');
  const graph: BlueprintGraph = { id: 'check', kind: 'function', name: '属性检定', nodes: [], links: [],
    localVariables: [{ id: 'check_state_difference', name: 'difference', type: 'number', initial: 0 }, { id: 'check_state_meets', name: 'meets', type: 'boolean', initial: false }],
    exposedInputs: [blueprintPin('score', '属性值', 'input', 'number', 0), blueprintPin('difficulty', '难度', 'input', 'number', 5)],
    exposedOutputs: [blueprintPin('margin', '差值', 'output', 'number', 0), blueprintPin('passed', '通过', 'output', 'boolean', false)] };
  const node = (id: string, type: BlueprintNodeType, column: number, row: number, properties: Record<string, VariableValue> = {}) => {
    const item = blueprintNodeDefaults(type);
    Object.assign(item, { id: `check_node_${id}`, x: 80 + column * 385, y: 80 + row * 300 });
    Object.assign(item.properties, properties);
    graph.nodes.push(item);
    return item;
  };
  const link = (from: BlueprintNode, output: string, to: BlueprintNode, input: string) => {
    graph.links.push({ id: `check_wire_${graph.links.length + 1}`, fromNodeId: from.id, fromPinId: output, toNodeId: to.id, toPinId: input });
  };
  const start = node('start', 'event', 0, 0), score = node('input_score', 'getInput', 0, 1, { inputId: 'score' }), difficulty = node('input_difficulty', 'getInput', 0, 2, { inputId: 'difficulty' });
  let previous = start;
  const then = (next: BlueprintNode) => { link(previous, previous === start ? 'exec' : 'exec_out', next, 'exec_in'); previous = next; };
  // Each result is stored once and read from there, so the outputs agree however many places use them.
  const step = (name: string, row: number, type: BlueprintNodeType, properties: Record<string, VariableValue>) => {
    const expression = node(`step_${name}`, type, 3, row, properties);
    link(score, 'value', expression, 'a'); link(difficulty, 'value', expression, 'b');
    const variableId = `check_state_${name}`;
    const store = node(`step_${name}_store`, 'setVariable', 4, row, { scope: 'call', variableId }), result = node(`step_${name}_result`, 'getVariable', 5, row, { scope: 'call', variableId });
    link(expression, 'result', store, 'value');
    then(store);
    return result;
  };
  const results = [step('difference', 1, 'math', { operation: 'subtract' }), step('meets', 2, 'compare', { operator: 'gte' })];
  for (const [index, outputId] of ['margin', 'passed'].entries()) {
    const output = node(`output_${outputId}`, 'setOutput', 6, index + 1, { outputId });
    link(results[index], 'value', output, 'value');
    then(output);
  }
  for (const item of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, item);
  addProjectGraphs(project, blueprintGraphSchema.parse(graph));
  return project;
}

interface Bundled {
  folder: string; source: () => Project; selection: ExtensionSelection; metadata: ExtensionMetadata;
  cover?: true | string;
}
const bundled: Bundled[] = [
  { folder: `${investigationPackage.id}-${investigationPackage.version}`, source: tideInvestigationAuthor, selection: { pages: [], blueprints: [], gamePresets: [investigationPresetId] }, metadata: investigationPackage, cover: investigationPackage.id },
  { folder: 'studio.attribute-check', source: attributeCheck, selection: { pages: [], blueprints: ['check'] },
    metadata: { id: 'studio.attribute-check', name: '属性检定', version: '2.0.0', author,
      description: '比较属性值和难度，返回是否通过及相差多少。可用于胆识、好感、物资等数值，不改作品变量。',
      license: '本示例蓝图可在作品中使用、修改和分享；不含第三方素材。' } },
];

const argumentsList = process.argv.slice(2);
const only = argumentsList.length === 2 && argumentsList[0] === '--only' ? argumentsList[1]
  : argumentsList.length === 1 && argumentsList[0].startsWith('--only=') ? argumentsList[0].slice('--only='.length) : undefined;
if (only === 'studio.neutral') throw new Error('中性界面扩展和中性入门模板已撤下，不再生成。新建作品请选择空白项目或玩法模板。');
if (argumentsList.length && (!only || !bundled.some(item => item.folder === only))) {
  throw new Error(`请使用 --only <内容编号>，可选：${bundled.map(item => item.folder).join('、')}。`);
}

for (const item of bundled.filter(item => !only || item.folder === only)) {
  const built = buildExtension(item.source(), item.selection, item.metadata, {});
  if (!built.manifest || !built.project) throw new Error(`${item.folder}：${built.problems.join('；')}`);
  if (built.files?.length) throw new Error(`${item.folder}：随编辑器提供的扩展目前不带素材文件。`);
  const projectText = JSON.stringify(built.project, null, 2) + '\n';
  const directory = path.join(root, item.folder);
  if (typeof item.cover === 'string') {
    await mkdir(path.dirname(path.join(directory, extensionCoverPath)), { recursive: true });
    await copyFile(path.join(root, item.cover, extensionCoverPath), path.join(directory, extensionCoverPath));
  }
  const files = item.cover ? [...built.manifest.files, { path: extensionCoverPath, sha256: createHash('sha256').update(await readFile(path.join(directory, extensionCoverPath))).digest('hex') }] : built.manifest.files;
  const manifest = extensionManifestSchema.parse({ ...built.manifest, files, project: createHash('sha256').update(projectText).digest('hex') });
  await atomicWrite(path.join(directory, PROJECT_FILENAME), projectText);
  await atomicWrite(path.join(directory, extensionManifestFile), JSON.stringify(manifest, null, 2) + '\n');
  // Read it back the way the editor will.
  const problems = packageContents(await readExtensionFolder(directory)).problems;
  if (problems.length) throw new Error(`${item.folder}：${problems.join('；')}`);
  console.log(`${item.folder}  v${manifest.version}  ${manifest.provides.map(offered => offered.name).join('、')}`);
}

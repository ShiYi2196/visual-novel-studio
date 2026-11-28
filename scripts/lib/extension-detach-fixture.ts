import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { buildExtension } from '../../src/core/extension-authoring';
import { parseExtensionManifest, planExtension, type ExtensionPlan } from '../../src/core/extensions';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { validateProject } from '../../src/core/validate';
import { storageDigest } from './extension-storage-fixture';
import type { GeneralizationRun } from './package-generalization-fixture';
import { createHash } from 'node:crypto';

export const detachMetadata = { id: 'verification.local-detach', name: '解除关联验收包', version: '1.0.0', author: '本机验收', license: '仅测试生成内容' };
export const detachIds = { owner: 'qa_detach_owner', inherited: 'qa_detach_parent', score: 'qa_detach_score', sourceScore: 'qa_detach_source_score', button: 'qa_detach_button', label: 'qa_detach_label', body: 'qa_detach_body' };
export const detachLine = '独立页面不会额外运行原方案的按钮事件。';
export const detachCandidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('；')); return plan.candidate; };

function controls(text: string): UiComponent[] {
  return [
    { id: detachIds.label, name: '独立保留的文字', kind: 'text', page: 'say', text, x: .12, y: .15, width: .76, height: .15, style: { fontSize: 30 } },
    { id: detachIds.button, name: '独立保留的按钮', kind: 'button', page: 'say', text: '记录一次点击', x: .32, y: .4, width: .36, height: .13 },
    { id: detachIds.body, name: '当前对白', kind: 'text', page: 'say', text: '', binding: 'dialogue', x: .12, y: .73, width: .76, height: .19 },
  ];
}

function event(project: Project, buttonId: string, score: string, value: number, name: string) {
  const graph = createUiEventGraph(project, 'ui:say', name), click = ensureUiClickEvent(project, graph, buttonId, 'ui:say');
  const read = blueprintNodeDefaults('getVariable'), add = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
  read.properties = { scope: 'project', variableId: score }; add.properties = { operation: 'add', b: value }; write.properties = { scope: 'project', variableId: score };
  graph.nodes.push(read, add, write); synchronizeBlueprintSignatures(project);
  for (const [from, output, to, input] of [[click, 'exec', write, 'exec_in'], [read, 'value', add, 'a'], [add, 'result', write, 'value']] as const) assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  synchronizeBlueprintSignatures(project); return graph;
}

export function createDetachFixture() {
  const author = createProject('解除关联来源');
  author.variables = [{ id: detachIds.sourceScore, name: '点击累计', type: 'number', initial: 0, persistent: false }];
  author.ui.components = controls('扩展提供的页面'); author.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  event(author, detachIds.button, detachIds.sourceScore, 100, '扩展提供');
  const built = buildExtension(author, { pages: ['say'], blueprints: [] }, detachMetadata, {});
  assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
  const source = { project: built.project, manifest: parseExtensionManifest({ ...built.manifest, project: createHash('sha256').update(JSON.stringify(built.project)).digest('hex') }) };
  const work = createProject('本地解除关联专项验收');
  work.width = 1280; work.height = 720; work.playerDefaults = { fullscreen: false, windowSize: '1280x720' };
  work.variables = [{ id: detachIds.score, name: '接收作品点击次数', type: 'number', initial: 0, persistent: false }];
  const passage = work.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines = [{ id: 'qa_detach_line', text: detachLine, actions: [] }];
  work.ui.instances = [
    { id: detachIds.inherited, name: '原来的上级', components: [], pages: { say: { showQuickMenu: false } } },
    { id: detachIds.owner, name: '采用页面的方案', baseUiId: detachIds.inherited, components: controls('采用前的作者页面'), pages: { say: { layout: 'custom', showQuickMenu: false } } },
  ];
  work.ui.activeInstanceId = detachIds.owner;
  const ownGraph = event(work, detachIds.button, detachIds.score, 1, '作者原来');
  const installed = detachCandidate(planExtension(work, { kind: 'install', packageId: source.manifest.id, bindings: { [detachIds.sourceScore]: detachIds.score } }, source));
  const adopted = detachCandidate(planExtension(installed, { kind: 'adopt', packageId: source.manifest.id, resourceId: 'page_say' }));
  assert.deepEqual(validateProject(adopted).filter(issue => issue.severity === 'error'), []);
  return { source, work, adopted, ownGraph };
}

export async function createDetachRun(root: string, group: 'editor' | 'runtime'): Promise<GeneralizationRun> {
  const parent = path.join(path.resolve(root), 'artifacts/local-generalization-2026-11-26/detach-' + group);
  await fs.mkdir(parent, { recursive: true });
  assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
  const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch'); await fs.mkdir(scratch);
  await fs.mkdir(path.join(scratch, 'temp'));
  const { dev, ino } = await fs.lstat(scratch);
  return { root: path.resolve(root), parent, output, scratch, scratchIdentity: { dev, ino } };
}

export async function cleanDetachScratch(run: GeneralizationRun) {
  const expectedParent = path.join(run.root, 'artifacts/local-generalization-2026-11-26');
  assert.ok(['detach-editor', 'detach-runtime'].includes(path.basename(run.parent)));
  assert.equal(path.dirname(run.parent).toLowerCase(), expectedParent.toLowerCase());
  assert.equal(path.dirname(run.output).toLowerCase(), run.parent.toLowerCase());
  assert.match(path.basename(run.output), /^run-[^\\/]+$/);
  assert.equal(run.scratch.toLowerCase(), path.join(run.output, 'scratch').toLowerCase());
  assert.equal((await fs.realpath(run.scratch)).toLowerCase(), run.scratch.toLowerCase());
  const { dev, ino } = await fs.lstat(run.scratch); assert.deepEqual({ dev, ino }, run.scratchIdentity);
  const inspect = async (directory: string): Promise<void> => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink(), '本轮临时目录出现链接，保留现场。');
      if (entry.isDirectory()) await inspect(path.join(directory, entry.name)); else assert.ok(entry.isFile());
    }
  };
  await inspect(run.scratch); await fs.rm(run.scratch, { recursive: true, force: false, maxRetries: 0 });
  await assert.rejects(fs.lstat(run.scratch), { code: 'ENOENT' });
  await fs.writeFile(path.join(run.output, 'cleanup.json'), JSON.stringify({ removed: [run.scratch], errors: [] }, null, 2));
}

export async function detachFingerprints(root: string) {
  const names = ['src/core/extension-pages.ts', 'src/core/extensions.ts', 'src/renderer/ParameterChangeDialog.tsx', 'dist/index.html', 'dist-desktop/main.cjs'];
  return Object.fromEntries(await Promise.all(names.map(async name => [name, await storageDigest(path.join(root, name))])));
}

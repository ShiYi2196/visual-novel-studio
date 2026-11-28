import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { ExtensionSource } from '../src/core/extension-package';
import { planExtension } from '../src/core/extensions';
import { assetFiles, effectiveUiComponents, type Project, type StoryNode } from '../src/core/model';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { assetSourcePath, parseProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral } from '../src/runtime/literals';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { retiredExtensionFixtureDirectory } from './lib/retired-extension-fixtures';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const artifacts = path.join(root, 'artifacts/package-foundation-2026-11-23/runtime');
const sourceProject = path.resolve(process.env.VNS_HUNGRY_LAMB_PROJECT ?? path.join(root, '..', '示例作品', '饿殍·城外歇脚', 'project.vns.json'));
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const runtimeId = new Date().toISOString().replaceAll(':', '-') + '-' + Math.random().toString(16).slice(2, 8);
const output = path.join(artifacts, runtimeId);
const scratch = path.join(output, 'scratch');
const layoutPackage = 'studio.wayfarer';
const checkPackage = 'studio.attribute-check';
const layoutFolder = retiredExtensionFixtureDirectory(root, layoutPackage);
const checkFolder = path.join(root, 'resources', 'extensions', checkPackage);
const checks: string[] = [];
const report: Record<string, unknown> = { status: 'running', sourceProject, sdk, output, layouts: [] };

function record(message: string) {
  checks.push(message);
  console.log(`PASS ${checks.length}: ${message}`);
}

/** Only adding a package reads its folder; adopting and restoring work from what the project already holds. */
function applyPlan(project: Project, command: Parameters<typeof planExtension>[1], source?: ExtensionSource): Project {
  const plan = planExtension(project, command, source);
  assert.equal(plan.canApply, true, plan.problems.join('；'));
  assert.ok(plan.candidate, 'extension plan must include a candidate project');
  return plan.candidate;
}

function applyChangedPlan(project: Project, command: Parameters<typeof planExtension>[1], source?: ExtensionSource): Project {
  const plan = planExtension(project, command, source);
  assert.equal(plan.canApply, true, plan.problems.join('；'));
  assert.equal(plan.changed, true, 'operation should change the candidate project');
  assert.ok(plan.candidate, 'extension plan must include a candidate project');
  return plan.candidate;
}

function storyResult(project: Project) {
  return {
    nodes: project.nodes,
    chapters: project.chapters,
    scenes: project.scenes,
    characters: project.characters,
    variables: project.variables,
    entryId: project.entryId,
  };
}

function addCheckCallers(project: Project, checkGraphId: string) {
  const passMargin = 'qa_margin_pass';
  const passResult = 'qa_passed_pass';
  const failMargin = 'qa_margin_fail';
  const failResult = 'qa_passed_fail';
  project.variables.push(
    { id: passMargin, name: 'QA 通过差值', type: 'number', initial: 0, persistent: false },
    { id: passResult, name: 'QA 通过结果', type: 'boolean', initial: false, persistent: false },
    { id: failMargin, name: 'QA 未通过差值', type: 'number', initial: 0, persistent: false },
    { id: failResult, name: 'QA 未通过结果', type: 'boolean', initial: true, persistent: false },
  );

  for (const [suffix, score, difficulty, marginId, passedId] of [
    ['pass', 9, 7, passMargin, passResult],
    ['fail', 4, 7, failMargin, failResult],
  ] as const) {
    const graph = createBlueprintGraph('function', `属性检定验收 ${suffix}`);
    const call = blueprintNodeDefaults('callFunction');
    Object.assign(call.properties, { graphId: checkGraphId, arg_score: score, arg_difficulty: difficulty });
    const writeMargin = blueprintNodeDefaults('setVariable');
    Object.assign(writeMargin.properties, { variableId: marginId, value: 0 });
    const writePassed = blueprintNodeDefaults('setVariable');
    Object.assign(writePassed.properties, { variableId: passedId, value: false });
    graph.nodes.push(call, writeMargin, writePassed);
    project.blueprints.push(graph);
    synchronizeBlueprintSignatures(project);
    assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(graph, call.id, 'out_margin', writeMargin.id, 'value'), undefined);
    assert.equal(connectBlueprintPins(graph, call.id, 'out_passed', writePassed.id, 'value'), undefined);
    assert.equal(connectBlueprintPins(graph, call.id, 'exec_out', writeMargin.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(graph, writeMargin.id, 'exec_out', writePassed.id, 'exec_in'), undefined);
    const storyStart = project.nodes.find((node): node is Extract<StoryNode, { kind: 'passage' }> => node.kind === 'passage' && node.lines.length > 0);
    assert.ok(storyStart);
    storyStart.lines[0].actions.push({ kind: 'blueprint', blueprintId: graph.id });
  }
  synchronizeBlueprintSignatures(project);
  return { passMargin, passResult, failMargin, failResult };
}

function checkAssertions(ids: ReturnType<typeof addCheckCallers>) {
  return [
    `    assert eval (vn_var_${ids.passMargin} == 2 and vn_var_${ids.passResult} is True)`,
    `    assert eval (vn_var_${ids.failMargin} == -3 and vn_var_${ids.failResult} is False)`,
  ];
}

function createTests(project: Project, expected: ReturnType<typeof addCheckCallers>, layout: 'native' | 'custom', widgets: { backdrop?: string; speaker?: string; body?: string; choices?: string }) {
  const choice = project.nodes.find((node): node is Extract<StoryNode, { kind: 'choice' }> => node.kind === 'choice');
  assert.ok(choice && choice.choices.length >= 2, 'sample project needs a choice with at least two branches');
  const [first, second] = choice.choices;
  const firstTarget = project.nodes.find(node => node.id === first.target);
  const secondTarget = project.nodes.find(node => node.id === second.target);
  assert.ok(firstTarget?.kind === 'passage' && secondTarget?.kind === 'passage');
  const targetLine = (node: Extract<StoryNode, { kind: 'passage' }>) => node.lines.find(line => line.text.trim())?.text;
  const firstText = targetLine(firstTarget), secondText = targetLine(secondTarget);
  assert.ok(firstText && secondText);
  const common = project.nodes.find(node => node.id === firstTarget.next && node.id === secondTarget.next);
  assert.ok(common?.kind === 'passage' && common.lines[0].text);
  const speakerLine = project.nodes.flatMap(node => node.kind === 'passage' ? node.lines : []).find(line => line.speakerId);
  const speaker = speakerLine?.speakerId && project.characters.find(character => character.id === speakerLine.speakerId);
  const camp = project.assets.find(asset => asset.name === '山崖篝火夜');
  assert.ok(speaker && speakerLine && camp, 'sample must retain a named character, camp background and speaker line');
  const q = pythonLiteral;
  const start = ['    pause until screen "main_menu"', '    click id "vn_main_start" pos (0.5, 0.5)'];
  const branch = (item: typeof first, index: number, target: Extract<StoryNode, { kind: 'passage' }>, text: string, image: string) => [
    `testcase branch_${item.id}:`, ...start,
    '    advance until screen "say"',
    '    assert screen "say"',
    layout === 'custom'
      ? `    assert eval renpy.get_widget("say", ${q('vn_component_' + widgets.body)}) is not None`
      : '    assert eval renpy.get_widget("say", "what") is not None',
    ...(layout === 'custom' && widgets.speaker ? [`    assert eval renpy.get_widget("say", ${q('vn_component_' + widgets.speaker)}) is not None`] : []),
    ...(layout === 'custom' && widgets.backdrop ? [`    assert eval renpy.get_widget("say", ${q('vn_component_' + widgets.backdrop)}) is not None`] : []),
    `    advance until ${q(speakerLine.text)}`,
    `    assert eval vn_current_speaker == ${q(speaker.id)}`,
    layout === 'custom'
      ? `    assert eval renpy.get_widget("say", ${q('vn_component_' + widgets.speaker)}) is not None`
      : '    assert eval renpy.get_widget("say", "who") is not None',
    `    assert eval renpy.showing(${q('vn_actor_' + speaker.id)}) and renpy.showing(${q('vn_background_' + camp.id)})`,
    '    pause 1.2',
    `    screenshot "${image}-dialogue.png"`,
    '    advance until screen "choice"',
    '    assert screen "choice"',
    '    assert eval qa_choice_button_count() >= 2',
    ...checkAssertions(expected),
    ...(layout === 'custom' && widgets.choices
      ? [`    assert eval renpy.get_widget("choice", ${q('vn_component_' + widgets.choices + '_choice_' + index)}) is not None`]
      : [`    assert eval renpy.get_widget("choice", ${q('vn_native_choice_' + index)}) is not None`]),
    `    assert ${q(item.text)}`,
    `    screenshot "${image}-choices.png"`,
    `    run Function(qa_click_choice, ${q(layout === 'native' ? 'vn_native_choice_' + index : 'vn_component_' + widgets.choices + '_choice_' + index)}, _update_screens=False)`,
    `    pause until ${q(text)}`,
    `    assert eval (vn_current_node == ${q(target.id)})`,
    `    assert ${q(text)}`,
    '    pause 1.2',
    `    screenshot "${image}-branch.png"`,
    `    advance until ${q(common.lines[0].text)}`,
    `    assert eval vn_current_node == ${q(common.id)}`,
    '    advance until screen "main_menu"',
    '',
  ];
  return [
    'testsuite global:',
    '    before testcase:',
    '        $ _test.timeout = 24.0',
    '        $ _test.screenshot_directory = "tests/screenshots"',
    '        $ preferences.text_cps = 0',
    '    teardown:',
    '        exit',
    '',
    'init python:',
    '    def qa_click_choice(widget_id):',
    '        button = renpy.get_widget("choice", widget_id)',
    '        assert button is not None and renpy.test.testfocus.focus_from_displayable(button) is not None',
    '        x, y = renpy.test.testfocus.find_position(button, (0.5, 0.5))',
    '        renpy.test.testmouse.click_mouse(1, x, y)',
    '',
    '    def qa_choice_button_count():',
    '        screen = renpy.get_screen("choice")',
    '        if screen is None:',
    '            return 0',
    '        buttons = []',
    '        screen.visit_all(lambda displayable: buttons.append(displayable) if isinstance(displayable, renpy.display.behavior.Button) else None)',
    '        return len(buttons)',
    '',
    ...branch(first, 0, firstTarget, firstText, 'branch-one'),
    ...branch(second, 1, secondTarget, secondText, 'branch-two'),
  ].join('\n');
}

async function runLayout(layout: 'native' | 'custom', candidate: Project, expected: ReturnType<typeof addCheckCallers>, widgets: { backdrop?: string; speaker?: string; body?: string; choices?: string }, label: string = layout) {
  const targetLayout = layout;
  assert.equal(candidate.ui.pages?.say?.layout ?? 'native', targetLayout);
  assert.equal(candidate.ui.pages?.choice?.layout ?? 'native', targetLayout);
  const baselineStory = storyResult(candidate);
  const layoutEvidence = {
    layout: label,
    branches: [firstId(candidate), secondId(candidate)],
    storyPreserved: true,
    displayedWidgets: Object.fromEntries(Object.entries(widgets).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
  };
  const projectDir = path.join(scratch, label, 'project');
  const game = path.join(scratch, label, 'game');
  const savedir = path.join(scratch, label, 'saves');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'project.vns.json'), JSON.stringify(candidate, null, 2));
  assert.equal(candidate.assets.length, 4, 'the local sample must include exactly its two backgrounds and two character images');
  for (const asset of candidate.assets) {
    assert.equal(asset.externalPath, undefined, `external asset paths are forbidden in the isolated fixture: ${asset.name}`);
    assert.equal(Object.keys(asset.externalFiles ?? {}).length, 0, `external grouped files are forbidden in the isolated fixture: ${asset.name}`);
    for (const relative of assetFiles(asset)) {
      const source = assetSourcePath(path.dirname(sourceProject), asset, relative);
      const destination = assetSourcePath(projectDir, asset, relative);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(source, destination);
    }
  }
  await fs.writeFile(path.join(output, `${label}-project.json`), JSON.stringify(candidate, null, 2));
  const built = await buildProject({ project: candidate, projectDir, sdkRoot: sdk, outputDir: game, development: true });
  assert.equal(built.ok, true, `Ren'Py build (${label}) failed: ${built.log} ${JSON.stringify(built.diagnostics)}`);
  const credits = await fs.readFile(path.join(game, 'SAMPLE-CREDITS.md'), 'utf8');
  assert.match(credits, /原作权利人/); assert.match(credits, /属性检定/); assert.doesNotMatch(credits, /[A-Za-z]:[\\/]|哀鸿/);
  if (layout === 'custom') assert.match(credits, /行旅/); else assert.doesNotMatch(credits, /行旅/);
  const tests = createTests(candidate, expected, layout, widgets);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 180_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, `${label}-runtime.log`), result.log);
  await preserveRenpyScreenshots(game, path.join(output, label, 'screenshots'));
  assert.equal(result.code, 0, result.log.slice(-8000));
  const cases = Number(result.log.match(/Test cases\s*:\s*(\d+)\s*\|\s*(\d+) passed/)?.[1]);
  const passed = Number(result.log.match(/Test cases\s*:\s*\d+\s*\|\s*(\d+) passed/)?.[1]);
  assert.equal(cases, 2, `${label}: both story branches must execute`);
  assert.equal(passed, 2, `${label}: both story branches must pass`);
  const screenshots = (await fs.readdir(path.join(output, label, 'screenshots'))).filter(name => name.endsWith('.png')).sort();
  assert.deepEqual(screenshots, ['one', 'two'].flatMap(branch => ['branch', 'choices', 'dialogue'].map(scene => `branch-${branch}-${scene}.png`)));
  assert.deepEqual(storyResult(candidate), baselineStory);
  record(`${label}：点击真实选项分别进入拨火和递水分支，均自然汇合并返回主菜单，属性检定输出正确。`);
  return { ...layoutEvidence, cases, passed, screenshots };
}

function firstId(project: Project) {
  const node = project.nodes.find((entry): entry is Extract<StoryNode, { kind: 'choice' }> => entry.kind === 'choice');
  assert.ok(node?.choices[0]);
  return node.choices[0].id;
}

function secondId(project: Project) {
  const node = project.nodes.find((entry): entry is Extract<StoryNode, { kind: 'choice' }> => entry.kind === 'choice');
  assert.ok(node?.choices[1]);
  return node.choices[1].id;
}

try {
  await fs.mkdir(output, { recursive: true });
  await fs.mkdir(scratch, { recursive: true });
  await isolateRenpySaves(path.join(scratch, 'renpy-saves'));
  const raw = JSON.parse(await fs.readFile(sourceProject, 'utf8')) as unknown;
  const base = parseProject(raw).project;
  const checkSource = await readExtensionFolder(checkFolder);
  const installedLayout = base.extensions?.installed.find(entry => entry.id === layoutPackage);
  assert.ok(installedLayout, 'generated sample must already have the Wayfarer package installed');
  report.layoutPackageVersion = installedLayout.version;
  assert.ok(base.extensions?.adoptions.some(entry => entry.packageId === layoutPackage && entry.resourceId === 'dialogue'));
  assert.ok(base.extensions?.adoptions.some(entry => entry.packageId === layoutPackage && entry.resourceId === 'choices'));
  let restored = applyChangedPlan(base, { kind: 'restore', packageId: layoutPackage, resourceId: 'choices' });
  restored = applyChangedPlan(restored, { kind: 'restore', packageId: layoutPackage, resourceId: 'dialogue' });
  assert.equal(restored.extensions?.adoptions.some(entry => entry.packageId === layoutPackage), false);
  assert.equal(restored.ui.pages?.say?.layout ?? 'native', 'native');
  assert.equal(restored.ui.pages?.choice?.layout ?? 'native', 'native');

  const graphCheck = checkSource.manifest.provides.find(offered => offered.kind === 'blueprint');
  assert.ok(graphCheck, 'the attribute-check package must provide its blueprint');
  const alreadyInstalled = restored.extensions?.installed.find(entry => entry.id === checkPackage);
  const withCheck = alreadyInstalled
    ? restored
    : applyPlan(restored, { kind: 'install', packageId: checkPackage }, checkSource);
  const mappedGraph = withCheck.extensions?.installed.find(entry => entry.id === checkPackage)?.idMap[graphCheck.id];
  assert.ok(mappedGraph);
  const nativeProject = structuredClone(withCheck);
  const outputs = addCheckCallers(nativeProject, mappedGraph);
  const layoutIdMap = nativeProject.extensions?.installed.find(entry => entry.id === layoutPackage)?.idMap;
  assert.ok(layoutIdMap);
  const widgetIds = {
    backdrop: layoutIdMap['dialogue/control/backdrop'],
    speaker: layoutIdMap['dialogue/control/speaker'],
    body: layoutIdMap['dialogue/control/body'],
    choices: layoutIdMap['choices/control/list'],
  };

  const native = await runLayout('native', nativeProject, outputs, {});
  const customProject = structuredClone(nativeProject);
  let adopted = applyChangedPlan(customProject, { kind: 'adopt', packageId: layoutPackage, resourceId: 'dialogue' });
  adopted = applyChangedPlan(adopted, { kind: 'adopt', packageId: layoutPackage, resourceId: 'choices' });
  assert.equal(adopted.ui.pages?.say?.layout, 'custom');
  assert.equal(adopted.ui.pages?.choice?.layout, 'custom');
  assert.deepEqual(storyResult(adopted), storyResult(nativeProject));
  const custom = await runLayout('custom', adopted, outputs, widgetIds);

  // A work that added the package in an earlier format takes the package as it ships now, and plays as it did.
  const layoutSource = await readExtensionFolder(layoutFolder);
  const layouts = [native, custom];
  if (installedLayout.version !== layoutSource.manifest.version) {
    const current = applyChangedPlan(adopted, { kind: 'install', packageId: layoutPackage }, layoutSource);
    const currentLayout = current.extensions?.installed.find(entry => entry.id === layoutPackage);
    assert.equal(currentLayout?.version, layoutSource.manifest.version);
    assert.deepEqual(currentLayout?.idMap, layoutIdMap, 'updating keeps every identity the work already uses');
    const shown = (project: Project) => effectiveUiComponents(project.ui).filter(component => component.page === 'say' || component.page === 'choice');
    assert.deepEqual(shown(current), shown(adopted));
    assert.deepEqual(current.ui.pages, adopted.ui.pages);
    assert.deepEqual(storyResult(current), storyResult(nativeProject));
    layouts.push(await runLayout('custom', current, outputs, widgetIds, 'updated'));
    report.layoutPackageUpdate = { from: installedLayout.version, to: layoutSource.manifest.version };
    record(`作品里早先添加的行旅 v${installedLayout.version} 更新为现行的 v${layoutSource.manifest.version}：控件标识、页面和剧情不变，游戏表现一致。`);
  }

  let withdrawn = applyChangedPlan(adopted, { kind: 'restore', packageId: layoutPackage, resourceId: 'choices' });
  withdrawn = applyChangedPlan(withdrawn, { kind: 'restore', packageId: layoutPackage, resourceId: 'dialogue' });
  assert.deepEqual(storyResult(withdrawn), storyResult(nativeProject));
  assert.equal(withdrawn.ui.pages?.say?.layout ?? 'native', 'native');
  assert.equal(withdrawn.ui.pages?.choice?.layout ?? 'native', 'native');
  record('行旅页面 custom 采用后撤回恢复 native 默认布局，叙事数据保持一致。');

  report.status = 'passed';
  report.sourceProject = sourceProject;
  report.checks = checks;
  report.layouts = layouts;
  report.attributeCheck = { inputs: { pass: { score: 9, difficulty: 7 }, fail: { score: 4, difficulty: 7 } }, outputs: { pass: { margin: 2, passed: true }, fail: { margin: -3, passed: false } } };
  report.artifacts = { reports: output, screenshots: layouts.map(layout => path.join(output, layout.layout, 'screenshots')) };
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
  else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  report.cleanup = cleanup;
  if (cleanup.errors.length) {
    report.status = 'failed';
    process.exitCode = 1;
  }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}

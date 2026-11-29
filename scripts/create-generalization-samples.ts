import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExtension } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { extensionManifestSchema } from '../src/core/extension-state';
import { projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { atomicWrite, PROJECT_FILENAME } from '../src/desktop/project-store';
import { extensionManifestFile, retiredBundledExtensionIds } from '../src/desktop/extension-library';
import { retiredBundledTemplateIds } from '../src/desktop/template-library';
import { martialGrowthMetadata, martialGrowthProject, martialGrowthSelection } from './lib/martial-growth-sample';
import { wayfarerKitMetadata, wayfarerKitProject, wayfarerKitSelection, wayfarerStarterProject } from './lib/wayfarer-kit';

export function generalizationSampleDocuments() {
  const samples = [
    { metadata: wayfarerKitMetadata, selection: wayfarerKitSelection, author: wayfarerKitProject(), template: wayfarerStarterProject(), folder: 'studio-wayfarer',
      instructions: '先在“界面”中选择要调整的页面。模板带两条原创送信分支，便于练习选项、存档、记录和页面组件；对应的纯界面扩展已撤下。' },
    { metadata: martialGrowthMetadata, selection: martialGrowthSelection, author: martialGrowthProject(), template: martialGrowthProject(), folder: 'studio-martial-growth',
      instructions: '先试玩一次修习和山门检定，再在变量栏查看日程、胆识、身法、骰点、总值和结算次数。结果在第一次调用时保存；再次打开界面不会重掷。界面可切换“夜行墨蓝（同一玩法）”。安装玩法包时，必须显式将全部输入变量绑定到接收作品的同类型变量；状态版本初始设为1，已结算设为否，结算次数与骰点设为0。' },
  ];
  return samples.map(sample => {
    for (const project of [sample.author, sample.template]) {
      projectSchema.parse(project);
      assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message), [], project.name);
    }
    const built = buildExtension(sample.author, sample.selection, sample.metadata, {});
    assert.deepEqual(built.problems, [], sample.metadata.name);
    assert.ok(built.project && built.manifest);
    assert.equal(built.files?.length ?? 0, 0, '原创套件只包含编辑器数据，不附带第三方素材。');
    const projectText = JSON.stringify(built.project, null, 2) + '\n';
    const manifest = extensionManifestSchema.parse({ ...built.manifest, project: createHash('sha256').update(projectText).digest('hex') });
    assert.deepEqual(packageContents({ project: built.project, manifest }).problems, [], sample.metadata.id);
    return { ...sample, source: { project: built.project, manifest }, projectText, templateText: JSON.stringify(sample.template, null, 2) + '\n',
      readme: `${sample.metadata.name}\n\n${sample.instructions}\n\n${sample.metadata.license}\n\n这是原创的教学布局和故事，不是《哀鸿》《饿殍》或《活侠传》的还原，也不附带这些游戏的素材。\n` };
  });
}

async function writeSample(root: string, segments: string[], text: string) {
  const target = path.resolve(root, ...segments), relative = path.relative(root, target);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    await fs.mkdir(current).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const info = await fs.lstat(current);
    assert.ok(info.isDirectory() && !info.isSymbolicLink());
    assert.equal((await fs.realpath(current)).toLowerCase(), current.toLowerCase());
  }
  await fs.lstat(target).then(info => assert.ok(info.isFile() && !info.isSymbolicLink())).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
  await atomicWrite(target, text);
}

export async function createGeneralizationSamples(output: string) {
  const documents = generalizationSampleDocuments().map(item => ({ ...item,
    packageId: retiredBundledExtensionIds.has(item.metadata.id) ? undefined : item.metadata.id,
    templateSlug: retiredBundledTemplateIds.has(item.folder) ? undefined : item.folder,
  })).filter(item => item.packageId || item.templateSlug), root = path.resolve(output);
  await fs.mkdir(root, { recursive: true });
  assert.ok((await fs.lstat(root)).isDirectory() && !(await fs.lstat(root)).isSymbolicLink());
  assert.equal((await fs.realpath(root)).toLowerCase(), root.toLowerCase());
  for (const item of documents) {
    if (item.packageId) {
      await writeSample(root, ['extensions', item.packageId, PROJECT_FILENAME], item.projectText);
      await writeSample(root, ['extensions', item.packageId, extensionManifestFile], JSON.stringify(item.source.manifest, null, 2) + '\n');
      await writeSample(root, ['extensions', item.packageId, 'README.txt'], item.readme);
    }
    if (item.templateSlug) {
      await writeSample(root, ['templates', item.templateSlug, PROJECT_FILENAME], item.templateText);
      await writeSample(root, ['templates', item.templateSlug, 'README.txt'], item.readme.replace(item.metadata.name, item.template.name));
    }
  }
  return documents.map(item => ({ packageId: item.packageId, template: item.templateSlug, pages: item.selection.pages.length,
    blueprints: item.source.project.blueprints.length, resources: item.source.manifest.provides.length }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentsList = process.argv.slice(2);
  assert.ok(argumentsList.length === 0 || argumentsList.length === 2 && argumentsList[0] === '--output', '用法：create-generalization-samples.ts [--output <资源目录>]');
  const root = argumentsList[1] ?? fileURLToPath(new URL('../resources', import.meta.url));
  console.log(JSON.stringify({ output: path.resolve(root), samples: await createGeneralizationSamples(root) }, null, 2));
}

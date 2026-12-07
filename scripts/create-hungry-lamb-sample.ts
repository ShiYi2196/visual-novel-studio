import { promises as fs } from 'node:fs';
import { samplePageAudio } from './lib/sample-audio-source';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planExtension } from '../src/core/extensions';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { createProject, type Project, type StageAction, type StoryLine, type StoryNode } from '../src/core/model';
import { requireProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { prepareHungryLambCover } from './lib/hungry-lamb-cover';
import { applyHungryLambInterface } from './lib/hungry-lamb-interface';
import { hungryLambAssetLoader } from './lib/hungry-lamb-source';
import { migrateBundledUiObjects } from './lib/bundled-ui-objects';

type Options = { source: string; destination: string; layout: 'original' | 'wayfarer' };

const sourceFiles = {
  forest: 'Assets/Resources/starveling/texture/bg/山林崎岖夜.png',
  camp: 'Assets/Resources/starveling/texture/bg/山崖篝火夜.png',
  manSuiNormal: 'Assets/Resources/starveling/texture/character/满穗/通常.png',
  manSuiSmile: 'Assets/Resources/starveling/texture/character/满穗/微笑.png',
} as const;

function parseOptions(args: string[]): Options {
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') {
      console.log('用法：pnpm exec tsx scripts/create-hungry-lamb-sample.ts --source <ExportedProject目录> --destination <新的本机工程目录> [--layout original|wayfarer]。默认生成原版界面对照，wayfarer 仅用于重现历史兼容样品，不属于随附扩展。');
      process.exit(0);
    }
    if (argument !== '--source' && argument !== '--destination' && argument !== '--layout') throw new Error(`不支持的参数：${argument}`);
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`参数 ${argument} 缺少路径。`);
    if (options.has(argument)) throw new Error(`参数 ${argument} 只能出现一次。`);
    options.set(argument, value);
    index += 1;
  }
  const source = options.get('--source');
  const destination = options.get('--destination');
  if (!source || !destination) throw new Error('必须同时提供 --source 与 --destination。');
  const layout = options.get('--layout') ?? 'original';
  if (layout !== 'original' && layout !== 'wayfarer') throw new Error('--layout 只能是 original（原版对照）或 wayfarer（行旅扩展示例）。');
  return { source: path.resolve(source), destination: path.resolve(destination), layout };
}

function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function requirePlan(project: Project, command: Parameters<typeof planExtension>[1], source: Parameters<typeof planExtension>[2], label: string): Project {
  const result = planExtension(project, command, source);
  if (!result.canApply || !result.candidate) {
    throw new Error(`${label}失败：${result.problems.join('；') || '扩展计划未返回可应用工程。'}`);
  }
  return result.candidate;
}

async function ensureDestinationIsNew(destination: string): Promise<void> {
  const existing = await fs.lstat(destination).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  });
  if (existing) throw new Error(`目标目录已存在，为保护旧工程已停止：${destination}`);
}

async function resolvedParent(directory: string): Promise<string> {
  try { return await fs.realpath(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(directory) === directory) throw error;
    return path.join(await resolvedParent(path.dirname(directory)), path.basename(directory));
  }
}

async function main(): Promise<void> {
  const { source, destination, layout } = parseOptions(process.argv.slice(2));
  const sourceRoot = await fs.realpath(source);
  const sourceAssetRoot = path.join(sourceRoot, 'Assets');
  const sourceStat = await fs.stat(sourceAssetRoot).catch(() => undefined);
  if (!sourceStat?.isDirectory()) throw new Error('来源目录中未找到 Assets；请传入 AssetRipper 导出的 Unity 工程根目录。');

  const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
  const studioRoot = await fs.realpath(path.resolve(scriptDirectory, '..'));
  const destinationParent = await resolvedParent(path.dirname(destination));
  const resolvedDestination = path.join(destinationParent, path.basename(destination));
  const inputRoots = [sourceRoot];
  if (layout === 'original') {
    const sprites = path.join(path.dirname(sourceRoot), '界面复刻素材');
    inputRoots.push(await fs.realpath(sprites).catch(() => { throw new Error('生成原版对照需要与 ExportedProject 同级的「界面复刻素材」目录。'); }));
  }
  if (inputRoots.some(directory => isWithin(directory, resolvedDestination) || isWithin(resolvedDestination, directory))) {
    throw new Error('目标目录不能位于来源工程或素材目录内部，也不能覆盖或包含来源。');
  }
  if (isWithin(studioRoot, resolvedDestination) || isWithin(resolvedDestination, studioRoot)) {
    throw new Error('目标目录必须位于编辑器仓库之外，以免将本机原作素材放入源码或分发内容。');
  }
  await ensureDestinationIsNew(resolvedDestination);

  const parent = path.dirname(resolvedDestination);
  await fs.mkdir(parent, { recursive: true });
  const stagingDirectory = await fs.mkdtemp(path.join(parent, '.hungry-lamb-sample-'));

  try {
    const reference = layout === 'original';
    const name = reference ? '饿殍·城外歇脚（界面扩展对照）' : '饿殍·城外歇脚';
    let project = createProject(name);
    if (reference) {
      project.width = 1920;
      project.height = 1080;
    } else {
      const wayfarer = await readExtensionFolder(path.resolve(scriptDirectory, '../tests/fixtures/retired-extensions/studio.wayfarer'));
      project = requirePlan(project, { kind: 'install', packageId: 'studio.wayfarer' }, wayfarer, '安装行旅扩展');
      project = requirePlan(project, { kind: 'adopt', packageId: 'studio.wayfarer', resourceId: 'dialogue' }, undefined, '采用行旅对白页');
      project = requirePlan(project, { kind: 'adopt', packageId: 'studio.wayfarer', resourceId: 'choices' }, undefined, '采用行旅选项页');
    }
    const workingDirectory = path.join(stagingDirectory, '.reference-images');
    if (reference) await fs.mkdir(workingDirectory);
    const { load, sources } = hungryLambAssetLoader(project, sourceRoot, stagingDirectory, workingDirectory);
    const imported = {
      forest: await load('project', sourceFiles.forest, 'scene'),
      camp: await load('project', sourceFiles.camp, 'scene'),
      manSuiNormal: await load('project', sourceFiles.manSuiNormal, 'portrait'),
      manSuiSmile: await load('project', sourceFiles.manSuiSmile, 'portrait'),
    };

    const chapterId = 'chapter_outskirts';
    const roadId = 'scene_night_road';
    const campId = 'scene_cliff_camp';
    const line = (id: string, text: string, speakerId?: string, actions: StageAction[] = []): StoryLine => ({ id, text, speakerId, actions });
    const background = (assetId: string): StageAction => ({ kind: 'background', assetId, transition: 'dissolve' });
    const singlePortrait = reference ? { x: .5037, y: 1.3480, scale: 1.2306 } : { x: .72, y: 1, scale: .625 };
    const showManSui = (expressionId: string): StageAction => ({
      kind: 'show', characterId: 'character_man_sui', expressionId, ...singlePortrait, layer: 1, transition: 'dissolve',
    });
    const node = (id: string, name: string, sceneId: string, x: number, y: number) => ({ id, name, sceneId, x, y });
    const nodes: StoryNode[] = [
      { ...node('start', '开始', roadId, 40, 160), kind: 'start', next: 'opening' },
      { ...node('opening', '夜路渐窄', roadId, 300, 160), kind: 'passage', next: 'arrival', lines: [
        line('line_road', '月色从树隙间落下，崎岖山路在前方渐渐隐入夜色。', undefined, [background(imported.forest.id)]),
        line('line_arrival', '前面有块避风的地方，今晚就在那儿歇脚。', undefined, [background(imported.camp.id), showManSui('expression_man_sui_normal')]),
        line('line_man_sui', '今夜就在这里歇脚吧。天亮以后，再想下一段路。', 'character_man_sui'),
      ] },
      { ...node('arrival', '崖边停歇', campId, 580, 160), kind: 'passage', next: 'choice_rest', lines: [
        line('line_rest', '风从崖下掠过。满穗拢了拢衣袖，望向快要熄灭的火。', undefined, [showManSui('expression_man_sui_normal')]),
      ] },
      { ...node('choice_rest', '怎样准备过夜', campId, 860, 160), kind: 'choice', prompt: '你打算……', choices: [
        { id: 'choice_fire', text: '把火拨旺一些', target: 'branch_fire' },
        { id: 'choice_water', text: '先把水递过去', target: 'branch_water' },
      ] },
      { ...node('branch_fire', '火星重新亮起', campId, 1140, 70), kind: 'passage', next: 'shared_morning', lines: [
        line('line_fire', '你把干枝推近火心。火星跳起，照亮了她眼底的倦意。', undefined, [showManSui('expression_man_sui_smile')]),
        line('line_fire_reply', '这样暖和多了。', 'character_man_sui'),
      ] },
      { ...node('branch_water', '递出水囊', campId, 1140, 250), kind: 'passage', next: 'shared_morning', lines: [
        line('line_water', '你把水囊递过去。她接过后，轻轻点了点头。', undefined, [showManSui('expression_man_sui_smile')]),
        line('line_water_reply', '谢谢。你也喝一点吧。', 'character_man_sui'),
      ] },
      { ...node('shared_morning', '天色将明', campId, 1440, 160), kind: 'passage', next: 'end', lines: [
        line('line_shared_morning', '火光渐稳，夜色却还没有散去。你们约好天亮再启程。', undefined, [showManSui('expression_man_sui_normal')]),
        line('line_shared_end', '先睡一会儿吧。', 'character_man_sui'),
      ] },
      { ...node('end', '本段结束', campId, 1740, 160), kind: 'end' },
    ];
    Object.assign(project, {
      id: reference ? 'project_hungry_lamb_interface_sample' : 'project_hungry_lamb_outskirts',
      chapters: [{ id: chapterId, name: '城外歇脚' }],
      scenes: [
        { id: roadId, name: '山林夜路', chapterId },
        { id: campId, name: '崖边篝火', chapterId },
      ],
      nodes,
      entryId: 'start',
      characters: [{
        id: 'character_man_sui', name: '满穗', color: '#bd7f66', defaultExpressionId: 'expression_man_sui_normal',
        expressions: [
          { id: 'expression_man_sui_normal', name: '通常', assetId: imported.manSuiNormal.id },
          { id: 'expression_man_sui_smile', name: '微笑', assetId: imported.manSuiSmile.id },
        ],
      }],
    } satisfies Partial<Project>);
    if (reference) {
      await prepareHungryLambCover(sourceRoot, workingDirectory);
      await applyHungryLambInterface(project, load);
      const gallery = project.ui.components.find(part => part.id === 'hl_gallery_items');
      const opening = project.nodes.find(part => part.id === 'opening');
      const titleMusic = samplePageAudio(project)?.assetId;
      if (!gallery?.list || opening?.kind !== 'passage' || !titleMusic) throw new Error('本机样品缺少画像鉴赏、开场段落或标题音乐。');
      gallery.list.assetIds = [imported.forest.id, imported.camp.id];
      opening.lines[0].actions.push({ kind: 'music', assetId: titleMusic, loop: true, fade: .5 });
      if (await fs.realpath(workingDirectory) !== workingDirectory) throw new Error('本轮裁图工作目录已改变，停止生成。');
      await fs.rm(workingDirectory, { recursive: true });
    } else {
      project.ui.accent = '#bd7f66';
      project.ui.menuBackgroundId = imported.camp.id;
    }
    requireProjectFormat(project, 4);
    project.extensions = {
      ...(project.extensions ?? { formatVersion: 2, installed: [], adoptions: [] }),
      credits: [{
        id: 'local.hungry-lamb-art',
        name: '饿殍·城外歇脚本机示例素材',
        version: '1.0.0',
        author: '原作权利人',
        license: '仅限本机学习示例与本地验收使用；不表示获得再分发授权，未经权利人许可不得再分发原作素材。',
        resourceIds: project.assets.map(asset => asset.id),
      }],
    };
    if (reference) project = migrateBundledUiObjects(project);
    const errors = validateProject(project).filter(issue => issue.severity === 'error');
    if (errors.length) throw new Error(`生成的工程未通过检查：${errors.map(issue => issue.message).join('；')}`);
    await saveProject(path.join(stagingDirectory, PROJECT_FILENAME), project);
    await fs.writeFile(path.join(stagingDirectory, '素材说明.md'), [
      '# 素材说明',
      '',
      reference ? '本机简中界面扩展对照，以 1920 × 1080 画布排版。界面对象可以编辑，存档、记录、选项、路线和鉴赏读取当前作品。原游戏剧情、已读进度、语言包、存档和解锁数据不随样品迁移。' : '本项目演示行旅扩展，不是《饿殍》的原版界面。',
      '',
      '素材来自本机已有的原作导出，按实际引用复制，源文件和旧示例不改。以下是相对于本机导出资料的路径：',
      ...Array.from(sources, relative => `- ${relative}`),
      '',
      '对白与选择文本为本地示例原创，不复用原作台词。请仅在已获授权的范围内保留或使用原作素材。',
      '',
    ].join('\n'), 'utf8');

    await ensureDestinationIsNew(resolvedDestination);
    await fs.rename(stagingDirectory, resolvedDestination);
    console.log(`示例工程已创建：${resolvedDestination}`);
  } catch (error) {
    if (path.dirname(await fs.realpath(stagingDirectory)) === parent && path.basename(stagingDirectory).startsWith('.hungry-lamb-sample-')) {
      await fs.rm(stagingDirectory, { recursive: true, force: true });
    }
    throw error;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

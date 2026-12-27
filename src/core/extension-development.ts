import { assetFiles, projectSchema, type Asset } from './model';
import { packageContents, type ExtensionSource } from './extension-package';
import { packageFilePath } from './extension-authoring';
import { retainResourceOrigins } from './extension-provenance';
import { requireProjectFormat } from './project-format';
import { draftExtension, normalizeExtensionSelection, type ExtensionSelection } from './extension-authoring';
import { extensionDevelopmentSettingsSchema } from './extension-mount';

export interface ExtensionDevelopmentResult {
  directory: string;
  projectFile: string;
  projectId: string;
  name: string;
}

export function developmentSettingsFromSource(source: ExtensionSource) {
  const pages = source.manifest.provides.filter(item => item.kind === 'page');
  if (pages.some(item => item.scheme && item.scheme !== (source.project.ui.activeInstanceId ?? 'base')) || new Set(pages.map(item => item.slot)).size !== pages.length) return undefined;
  const components = source.manifest.provides.flatMap(item => item.kind === 'component' ? [item.id] : []);
  const animationPresets = source.manifest.provides.flatMap(item => item.kind === 'animationPreset' ? [item.id] : []);
  const clickPlans = source.manifest.provides.flatMap(item => item.kind === 'clickPlan' ? [item.id] : []);
  const dataTables = source.manifest.provides.flatMap(item => item.kind === 'dataTable' ? [item.id] : []);
  const editorPages = source.manifest.provides.flatMap(item => item.kind === 'editorPage' ? [item.id] : []);
  const selection: ExtensionSelection = {
    pages: pages.map(item => item.slot),
    blueprints: source.manifest.provides.flatMap(item => item.kind === 'blueprint' ? [item.id] : []),
    ...(components.length ? { components } : {}),
    themes: source.manifest.provides.flatMap(item => item.kind === 'theme' ? [item.slot] : []),
    flowStyles: source.manifest.provides.flatMap(item => item.kind === 'flowStyle' ? [item.id] : []),
    ...(animationPresets.length ? { animationPresets } : {}),
    ...(clickPlans.length ? { clickPlans } : {}),
    ...(dataTables.length ? { dataTables } : {}),
    prefabs: source.manifest.provides.flatMap(item => item.kind === 'prefab' ? [item.id] : []),
    gamePresets: source.manifest.provides.flatMap(item => item.kind === 'gamePreset' ? [item.id] : []),
    ...(editorPages.length ? { editorPages } : {}),
  };
  const { id, name, version, author, license, description } = source.manifest;
  const parsed = extensionDevelopmentSettingsSchema.safeParse({ format: 'vns-extension-development', formatVersion: 1, metadata: { id, name, version, author, license, description }, selection: normalizeExtensionSelection(source.project, selection) });
  if (!parsed.success) return undefined;
  const draft = draftExtension(source.project, selection, parsed.data.metadata);
  if (draft.problems.length || draft.manifest?.provides.some(item => !source.manifest.provides.some(offered => offered.id === item.id && (offered.kind === item.kind || item.kind === 'component' && offered.kind === 'blueprint')))) return undefined;
  return parsed.data;
}

export function createExtensionDevelopmentProject(source: ExtensionSource, projectId: string) {
  if (source.manifest.dependencies.length) throw new Error('这个扩展声明了其他包依赖，当前制作窗口尚不能编辑并保留依赖声明。请在作者原工程中维护依赖与版本；暂不能创建可重新制作的独立开发副本。');
  if (source.project.extensions?.installed.length || source.project.extensions?.adoptions.length) throw new Error('这个包工程仍有扩展安装或采用记录。请先在作者工程中使用「制作扩展」重新生成独立发行包，再创建开发副本。');
  const contents = packageContents(source);
  if (contents.problems.length) throw new Error(`这个扩展还不能创建开发副本：\n${contents.problems.join('\n')}`);
  const project = structuredClone(source.project), files = new Map<string, string>(), paths = new Map<string, { target: string; digest: string }>();
  for (const file of source.manifest.files) {
    const target = file.path.startsWith('assets/') && file.path.split('/').length > 2 ? file.path : packageFilePath(file.sha256, file.path);
    const key = target.toLowerCase(), prior = paths.get(key);
    if (prior && (prior.target !== target || prior.digest !== file.sha256)) throw new Error(`开发副本素材路径重复：${target}。`);
    if (files.has(file.path) && files.get(file.path) !== target) throw new Error(`扩展清单对同一文件给出了不同校验值：${file.path}`);
    paths.set(key, { target, digest: file.sha256 });
    files.set(file.path, target);
  }
  const localize = (asset: Asset) => {
    if (asset.kind === 'script' || asset.externalPath || Object.keys(asset.externalFiles ?? {}).length) throw new Error(`开发副本不能带入外部文件或脚本：${asset.name}。请先使用完整的普通工程重新制作扩展。`);
    for (const file of assetFiles(asset)) if (!files.has(file.replaceAll('\\', '/'))) throw new Error(`开发副本需要完整的工程素材，扩展清单未包含“${asset.name}”的文件：${file}。请联系作者重新制作扩展。`);
    const placed = (file: string) => files.get(file.replaceAll('\\', '/'))!;
    asset.path = placed(asset.path);
    if (asset.spine) {
      asset.spine.atlasPath = placed(asset.spine.atlasPath);
      for (const page of asset.spine.pages) page.path = placed(page.path);
    }
    delete asset.sourcePath;
    delete asset.externalPath;
    delete asset.externalFiles;
  };
  for (const asset of project.assets) localize(asset);
  const { id, name, version, author, license } = source.manifest;
  for (const resource of contents.resources) {
    const offered = source.manifest.provides.find(item => item.id === resource.id);
    retainResourceOrigins(project, { ...resource, sources: [...(resource.sources ?? []), { id, name, version, author, license }] }, offered?.kind === 'page' ? offered.scheme ?? 'base' : 'base');
  }
  if (project.extensions?.credits?.length) requireProjectFormat(project, 9);
  project.id = projectId;
  project.name = `${name}（开发副本）`;
  delete project.exportSettings;
  return { project: projectSchema.parse(project), files };
}

export function extensionDevelopmentNotes(source: ExtensionSource) {
  const manifest = source.manifest;
  return [
    `# ${manifest.name} · 开发副本`, '',
    `来源扩展编号：${manifest.id}`, `来源版本：${manifest.version}`, `原作者：${manifest.author}`, `原许可：${manifest.license}`, '',
    '这是来源扩展中保存的完整普通工程，包含该包工程原有的页面、蓝图及其他内容。素材已经完整复制到本目录，可独立编辑；当前作品中的本地修改不包含在这里。',
    '使用编辑器的「打开工程」选择 project.vns.json。共享包原件与其他作品不会随本副本的修改而改变。', '',
    '## 制作修改后的扩展', '',
    '1. 编辑页面、蓝图、外观或素材，然后保存工程。',
    '2. 打开「扩展 → 制作扩展…」，选择需要分享的内容，填写本次作者、许可和名称。',
    '3. 标准开发副本会读取原编号的制作配置；如果你维护原包，在「高级设置」中核对上面的原扩展编号，并将版本提高到尚未发布的新版本。',
    '4. 如果这是独立改版，请主动改为自己的新编号并保存制作配置，避免与原包的更新混在一起。',
    '5. 选择独立的输出位置保存。接收作品导入后仍需检查影响并确认更新。', '',
    '编辑器会保留内容原有的作者与许可；这些记录不代表许可已自动兼容。',
    '本目录不含发行清单。不要手改旧清单或直接复制到共享缓存；请使用「制作扩展」生成新的校验值。',
    '## 在另一个作品里试装', '',
    '1. 在本工程「扩展 → 制作扩展…」点击「保存制作配置」；标准制作包的副本会附带原配置，可修改后再次保存。',
    '2. 在接收作品先添加对应发行版本，再进入它的详情「开发包 → 选择开发工程…」。',
    '3. 检查内容、作品参数绑定及本地修改，再确认采用开发快照。后续修改不会自动同步；使用「检查修改」「预览开发更新」确认。',
    '4. 「切回发行版本…」可以预览并返回首次挂载前的固定版本，同样默认保留本地修改。', '',
    '使用「另存为」会携带工程、素材和来源记录；此开发说明和制作配置文件需自行复制或重新保存。', '',
  ].join('\n');
}

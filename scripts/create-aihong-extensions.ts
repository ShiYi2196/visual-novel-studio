import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionMetadataSchema } from '../src/core/extension-authoring';
import { createAihongExtensions, type AihongExtensionExportOptions } from './lib/aihong-extension-export';

export const aihongExtensionHelp = `从明确指定的普通源工程制作两个本机可选扩展：哀鸿·界面、哀鸿·章节演出。

用法：
  corepack pnpm extensions:aihong --source "源工程目录或 project.vns.json" --output "尚不存在的输出目录" [--interface-only] [--version <版本号>] [--author "本机制作"] [--compatibility]

默认界面包版本 1.0.1，章节演出包版本 1.0.0；--version 可显式指定两个包的版本。源工程不会被改写。

--source、--output 必须明确填写；输出目录的上级文件夹须已存在。
源工程只读，示例剧情留在源工程；输出不覆盖已有目录。
--interface-only 只制作完整界面包，不需要源工程包含章节演出，也不输出章节演出包。
--compatibility 另生成 compatibility/aihong/project.vns.json 与旧工程缺失时所需的历史字体和图片，不产生扩展安装记录。
制作成功后，在扩展库导入各包文件夹中的 extension.vns.json，再按需添加、采用页面和基础主题。
这些本机资料尚未确认原作素材再分发授权，不随编辑器发行，不用于公开分发。`;

export function parseAihongExtensionArguments(args: readonly string[]): AihongExtensionExportOptions | undefined {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return undefined;
  const options: Partial<AihongExtensionExportOptions> = {}, seen = new Set<string>();
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (!['--source', '--output', '--version', '--author', '--compatibility', '--interface-only'].includes(argument)) throw new Error(`不认识的参数：${argument}。使用 --help 查看用法。`);
    if (seen.has(argument)) throw new Error(`参数不能重复：${argument}`);
    seen.add(argument);
    if (argument === '--compatibility') { options.compatibility = true; continue; }
    if (argument === '--interface-only') { options.interfaceOnly = true; continue; }
    const value = args[++index];
    if (!value?.trim() || value.startsWith('--')) throw new Error(`请填写 ${argument} 的值。`);
    if (argument === '--source') options.source = value;
    else if (argument === '--output') options.output = value;
    else if (argument === '--version') options.version = value;
    else options.author = value;
  }
  if (!options.source || !options.output) throw new Error('必须用 --source 和 --output 明确指定普通源工程及一个尚不存在的本机输出目录。');
  if (options.version !== undefined && !extensionMetadataSchema.shape.version.safeParse(options.version).success) throw new Error('版本号需要三段数字，例如 1.0.0。');
  if (options.author !== undefined && !extensionMetadataSchema.shape.author.safeParse(options.author).success) throw new Error('作者名称需要 1 到 120 个字符。');
  return options as AihongExtensionExportOptions;
}

export async function runAihongExtensionCommand(args: readonly string[]) {
  const options = parseAihongExtensionArguments(args);
  if (!options) { console.log(aihongExtensionHelp); return; }
  const result = await createAihongExtensions(options);
  for (const item of result.packages) console.log(`${item.manifest.name} v${item.manifest.version}：${item.directory}`);
  if (result.compatibilityDirectory) console.log(`旧工程兼容资源（普通工程）：${result.compatibilityDirectory}`);
  console.log('在扩展库导入各扩展文件夹的 extension.vns.json，再选择要添加和采用的内容。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runAihongExtensionCommand(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

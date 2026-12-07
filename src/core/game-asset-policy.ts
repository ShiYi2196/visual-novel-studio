const mediaSuffixes = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'svg', 'ogg', 'opus', 'wav', 'mp3', 'flac', 'm4a', 'webm', 'mp4', 'ogv', 'ttf', 'otf', 'ttc', 'json', 'atlas', 'bytes', 'skel']);
const codeSuffixes = new Set(['rpy', 'py', 'pyd', 'dll']);
const reservedDirectories = new Set(['cache', 'saves', 'python-packages', 'vns-runtime-code', 'vns-runtime-extensions', 'vns-timed-images', 'libs']);

function suffix(file: string) {
  const final = file.split(/[\\/]/).at(-1) ?? '';
  return /\.([a-z0-9]+)$/i.exec(final)?.[1].toLowerCase() ?? '';
}

export function gameAssetPolicy(destination: string, sourceNames: readonly string[], resourceDirectory = 'assets'): { code: boolean; problem?: string } {
  const parts = destination.replaceAll('\\', '/').split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[<>:"|?*\u0000-\u001f\u007f]/.test(part) || /[. ]$/.test(part) || /^(?:con|nul|aux|prn|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) return { code: false, problem: '素材构建路径不安全。请使用普通文件名。' };
  if (reservedDirectories.has(parts[0].toLowerCase())) return { code: false, problem: '素材不能覆盖游戏运行时保留目录。原生模块请通过高级代码扩展安装。' };
  const names = [destination, ...sourceNames], executable = names.some(file => codeSuffixes.has(suffix(file)));
  const unknown = names.find(file => !codeSuffixes.has(suffix(file)) && !mediaSuffixes.has(suffix(file)));
  if (unknown) return { code: false, problem: `普通素材不支持此文件格式：${unknown}。原生脚本或程序必须使用受支持的高级代码文件及指纹信任通道。` };
  const target = parts.join('/').toLowerCase(), resourceRoot = resourceDirectory.replaceAll('\\', '/').toLowerCase();
  if (executable && !['assets', 'scripts', resourceRoot].some(root => target.startsWith(`${root}/`))) return { code: false, problem: '原生代码素材只允许位于作品资源目录、assets 或 scripts 子目录；其他原生模块请通过高级代码扩展安装。' };
  return { code: executable };
}

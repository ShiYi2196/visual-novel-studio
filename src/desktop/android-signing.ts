import { X509Certificate } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AndroidSigningRequest } from '../core/bridge';
import { androidEnvironment, runAndroidTool, type AndroidTools } from './godot-release-android-tools';

export type AndroidSigningKey = {
  fingerprint: string;
  bytes: Buffer;
  passphrase: string;
  javaHome: string;
  buildTools: string;
};

type SigningOptions = AndroidSigningRequest & {
  file: string;
  projectDir: string;
  tools: AndroidTools;
  expectedFingerprint?: string;
};

export function androidPasswordProblem(request: AndroidSigningRequest) {
  if (typeof request.passphrase !== 'string' || !request.passphrase || request.passphrase.length > 256 || /[\x00-\x1f\x7f]/.test(request.passphrase)) {
    return '请输入签名文件密码，最多 256 个字符，不能含控制字符。';
  }
  if (request.action === 'create' && (!/^[\x20-\x7e]{12,256}$/.test(request.passphrase) || !request.passphrase.trim())) {
    return '新密码请使用 12 至 256 个英文字母、数字、空格或半角符号。';
  }
}

async function signingFile(file: string, projectDir: string, creating: boolean) {
  if (!path.isAbsolute(file) || /^[\\/]{2}|[\u0000-\u001f]/.test(file) || !/\.p12$/i.test(file)
    || (process.platform === 'win32' && !/^[a-z]:[\\/][^:]+$/i.test(file))) {
    throw new Error('请选择本机的 .p12 签名文件。');
  }
  const parent = path.dirname(file);
  const directory = await fs.realpath(parent).catch(() => undefined);
  if (!directory || /^[\\/]{2}/.test(directory)) throw new Error('签名文件请放在已有的本机目录中，不要使用链接。');
  if (path.relative(parent, directory)) {
    let ancestor = parent;
    while (path.dirname(ancestor) !== ancestor) {
      const folder = await fs.lstat(ancestor);
      if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error('签名目录不支持链接。');
      ancestor = path.dirname(ancestor);
    }
  }
  const relative = path.relative(await fs.realpath(projectDir), directory);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
    throw new Error('请把签名文件单独保存在作品目录之外，避免随作品分享。');
  }
  const info = await fs.lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw new Error('无法访问签名文件，请检查文件权限。');
  });
  if (creating) {
    if (info) throw new Error('签名文件已存在，不会覆盖。请选新文件名或使用已有文件。');
    return;
  }
  if (!info?.isFile() || info.nlink !== 1 || info.size < 1 || info.size > 1024 * 1024
    || path.relative(path.join(directory, path.basename(file)), await fs.realpath(file))) {
    throw new Error('请选择不超过 1 MB 的本机 .p12 签名文件，不支持链接。');
  }
  return fs.readFile(file).catch(() => { throw new Error('无法读取签名文件，请检查文件权限。'); });
}

function readFingerprint(listing: string) {
  const certificate = listing.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0];
  const entries = listing.match(/^Entry type: .+$/gm);
  if (!certificate || entries?.length !== 1 || entries[0].trim() !== 'Entry type: PrivateKeyEntry') {
    throw new Error('请选择只包含一把私钥的 PKCS#12 签名文件。');
  }
  const leaf = new X509Certificate(certificate);
  const now = Date.now();
  if (Date.parse(leaf.validFrom) > now || Date.parse(leaf.validTo) <= now) throw new Error('签名证书还未生效或已经过期，请核对证书和系统时间。');
  return leaf.fingerprint256.replaceAll(':', '').toLowerCase();
}

export async function prepareAndroidSigning(options: SigningOptions): Promise<AndroidSigningKey> {
  const { action, file, projectDir, tools, passphrase, expectedFingerprint } = options;
  const problem = androidPasswordProblem(options);
  if (problem) throw new Error(problem);
  if (action !== 'open' && action !== 'create') throw new Error('签名操作无效。');
  if (action === 'create' && expectedFingerprint) throw new Error('作品已绑定签名，请使用原文件。');
  const existing = await signingFile(file, projectDir, action === 'create');
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'vns-android-signing-'));
  try {
    const local = path.join(root, 'release.p12');
    const env = { ...androidEnvironment(root, tools), VNS_APK_STORE_PASS: passphrase };
    const command = async (args: string[], message: string) => {
      const params = ['-J-Duser.home=' + root, '-J-Djava.io.tmpdir=' + root, '-J-XX:-UsePerfData',
        '-J-Duser.language=en', '-J-Duser.country=US', ...args, '-keystore', 'release.p12',
        '-storetype', 'PKCS12', '-storepass:env', 'VNS_APK_STORE_PASS'];
      return runAndroidTool(path.join(tools.javaHome, 'bin/keytool.exe'), params, root, env, message)
        .catch(() => { throw new Error(message); });
    };
    if (existing) await fs.writeFile(local, existing, { flag: 'wx', mode: 0o600 });
    else await command(['-genkeypair', '-noprompt', '-alias', 'vns-release', '-keyalg', 'RSA', '-keysize', '3072',
      '-validity', '10950', '-dname', 'CN=VNS Android Release,O=Visual Novel Studio', '-keypass:env', 'VNS_APK_STORE_PASS'],
    '无法创建签名文件，请检查 JDK 和可用空间。');
    const listing = await command(['-list', '-rfc'], '签名文件或密码不正确，请使用单个密钥的 .p12 文件。');
    const fingerprint = readFingerprint(listing.stdout);
    if (expectedFingerprint && fingerprint !== expectedFingerprint) throw new Error('证书指纹与作品保存的签名不一致。请选用原签名文件。');
    const bytes = existing ?? await fs.readFile(local);
    if (!existing) {
      await fs.copyFile(local, file, constants.COPYFILE_EXCL).catch(() => {
        throw new Error('不能保存签名文件。请确认目标可写，并使用尚不存在的文件名。');
      });
    }
    return { bytes, fingerprint, passphrase, javaHome: tools.javaHome, buildTools: tools.buildTools };
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

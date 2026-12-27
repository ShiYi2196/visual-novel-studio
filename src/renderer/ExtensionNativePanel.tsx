import type { Project } from '../core/model';
import './extension-native.css';

export function ExtensionNativePanel({ project }: { project: Project }) {
  const packages = project.runtimeExtensions;
  if (!packages?.length) return null;
  return <details className="extension-native-files">
    <summary>已停用的 Ren’Py 扩展（{packages.length}）</summary>
    <p>原扩展清单仅供查阅。Godot 无法运行这些入口，请将调用改为普通蓝图。</p>
    <ul>{packages.map(manifest => <li key={manifest.id}>
      <strong>{manifest.name} · v{manifest.version}</strong>
      <code>{manifest.id}</code>
      <span>入口　{manifest.entries.map(entry => entry.name).join('、')}</span>
    </li>)}</ul>
  </details>;
}

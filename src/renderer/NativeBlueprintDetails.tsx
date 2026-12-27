import { Code2 } from 'lucide-react';
import type { BlueprintGraph, Project } from '../core/model';
import './extension-native.css';

export function NativeBlueprintDetails({ project, graph }: { project: Project; graph: BlueprintGraph }) {
  const manifest = project.runtimeExtensions?.find(item => item.id === graph.native?.packageId);
  const entry = manifest?.entries.find(item => item.id === graph.native?.entryId);
  const types = { number: '数值', string: '文字', boolean: '开关' } as const;
  return <section className="native-blueprint-details" aria-label="高级代码入口">
    <header><Code2 size={25} aria-hidden="true" /><div><h2>{graph.name}</h2><p>Ren’Py 扩展已停用 · 只读</p></div></header>
    <p role="status">Godot 无法执行此入口。请根据原接口迁移逻辑，并在试玩或发布前替换调用。</p>
    <p>原入口　<code>{graph.native?.packageId} / {graph.native?.entryId}</code></p>
    {manifest && <dl><div><dt>来源</dt><dd>{manifest.name} · v{manifest.version}</dd></div><div><dt>作者</dt><dd>{manifest.author}</dd></div><div><dt>许可</dt><dd>{manifest.license}</dd></div></dl>}
    {entry && <>{(['inputs', 'outputs'] as const).map(direction => <section key={direction}><h3>{direction === 'inputs' ? '接收数据' : '返回结果'}</h3>{entry[direction].length ? <dl>{entry[direction].map(pin => <div key={pin.id}><dt>{pin.name}</dt><dd>{types[pin.type]} · 默认值：{typeof pin.defaultValue === 'boolean' ? pin.defaultValue ? '开启' : '关闭' : String(pin.defaultValue) || '空文字'}</dd></div>)}</dl> : <p>无</p>}</section>)}</>}
    {!entry && <p className="extension-error" role="alert">原扩展清单或入口缺失，已保留蓝图中的引用。</p>}
  </section>;
}

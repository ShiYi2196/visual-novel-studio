import { Code2 } from 'lucide-react';
import type { BlueprintGraph, Project } from '../core/model';
import { nativeBlueprintEntry, nativeBlueprintProblem } from '../core/runtime-extensions';
import './extension-native.css';

export function NativeBlueprintDetails({ project, graph }: { project: Project; graph: BlueprintGraph }) {
  const manifest = project.runtimeExtensions?.find(item => item.id === graph.native?.packageId);
  const entry = nativeBlueprintEntry(project, graph), problem = nativeBlueprintProblem(project, graph);
  const types = { number: '数值', string: '文字', boolean: '开关' } as const;
  return <section className="native-blueprint-details" aria-label="高级代码入口">
    <header><Code2 size={25} aria-hidden="true" /><div><h2>{graph.name}</h2><p>Windows 游戏运行时 · 需要真实试玩</p></div></header>
    <p>这是代码扩展提供的固定函数入口。在其他蓝图里添加“调用函数”，选择此入口并连接输入、输出即可使用。</p>
    <p>入口参数由代码包声明。修改源码和接口后，需要制作新版本，再到“扩展 → 高级代码”更新并重新确认信任。</p>
    {manifest && <dl><div><dt>来源</dt><dd>{manifest.name} · v{manifest.version}</dd></div><div><dt>作者</dt><dd>{manifest.author}</dd></div><div><dt>许可</dt><dd>{manifest.license}</dd></div></dl>}
    {entry && <>{(['inputs', 'outputs'] as const).map(direction => <section key={direction}><h3>{direction === 'inputs' ? '接收数据' : '返回结果'}</h3>{entry[direction].length ? <dl>{entry[direction].map(pin => <div key={pin.id}><dt>{pin.name}</dt><dd>{types[pin.type]} · 默认值：{typeof pin.defaultValue === 'boolean' ? pin.defaultValue ? '开启' : '关闭' : String(pin.defaultValue) || '空文字'}</dd></div>)}</dl> : <p>无</p>}</section>)}</>}
    <p>界面逻辑预演不会执行本机代码。请在确认信任后使用编辑器的“试玩”，并在目标 Windows 环境检查外部库。</p>
    {problem && <p className="extension-error" role="alert">{problem}</p>}
  </section>;
}

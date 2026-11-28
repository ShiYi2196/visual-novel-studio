import { useEffect, useRef, useState } from 'react';
import { Code2, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';
import { errorMessage } from '../core/error-message';
import './extension-native.css';

export interface ExtensionNativeView {
  packageId: string;
  name: string;
  version: string;
  fingerprint: string;
  entries: { id: string; name: string; description?: string }[];
  files: { path: string; sha256: string }[];
  state: 'untrusted' | 'trusted' | 'changed' | 'unavailable';
  trusted: boolean;
  message?: string;
}

export function ExtensionNativePanel({ value, installed, busy, checking = false, blockedReason = '', hidden = false, onRefresh, onCommit, onBusyChange }: {
  value: ExtensionNativeView;
  installed: boolean;
  busy: boolean;
  checking?: boolean;
  blockedReason?: string;
  hidden?: boolean;
  onRefresh?: () => void;
  onCommit?: (action: 'trust' | 'revoke', fingerprint: string) => Promise<string | void>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [review, setReview] = useState<{ action: 'trust' | 'revoke'; identity: string }>();
  const [acknowledged, setAcknowledged] = useState(false), [working, setWorking] = useState(false);
  const [error, setError] = useState(''), [note, setNote] = useState('');
  const pending = useRef(false), heading = useRef<HTMLHeadingElement>(null), trigger = useRef<HTMLButtonElement | null>(null);
  const identity = `${value.packageId}/${value.version}/${value.fingerprint}`;
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const locked = busy || checking || working;
  const trustBlocked = value.state === 'unavailable' || value.state === 'changed' || !value.fingerprint;
  const stale = !!review && review.identity !== identity;
  useEffect(() => { setError(''); setNote(''); setAcknowledged(false); }, [identity]);
  useEffect(() => { if (review) heading.current?.focus(); }, [review]);
  useEffect(() => { if (hidden && !pending.current) { setReview(undefined); setAcknowledged(false); } }, [hidden]);
  const begin = (action: 'trust' | 'revoke', button: HTMLButtonElement) => {
    if (locked) return;
    trigger.current = button; setReview({ action, identity }); setAcknowledged(false); setError(''); setNote('');
  };
  const cancel = () => {
    if (pending.current) return;
    setReview(undefined); setAcknowledged(false); setError('');
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  const commit = async () => {
    if (!review || !onCommit || pending.current || locked || stale || blockedReason || review.action === 'trust' && (!acknowledged || trustBlocked)) return;
    const reviewed = review;
    pending.current = true; setWorking(true); setError(''); onBusyChange?.(true);
    try {
      const result = await onCommit(reviewed.action, value.fingerprint);
      if (currentIdentity.current !== reviewed.identity) return;
      setReview(undefined); setAcknowledged(false);
      setNote(result || (reviewed.action === 'trust' ? '此版本已确认信任。请用真实试玩检查效果。' : '已撤销信任，下次试玩或导出前需要重新确认。'));
    } catch (reason) { setError(errorMessage(reason)); }
    finally { pending.current = false; setWorking(false); onBusyChange?.(false); }
  };
  const states = { untrusted: '尚未信任', trusted: '当前内容已信任', changed: '内容已变化，需重新确认', unavailable: '暂不可用' } as const;
  return <section className="extension-section extension-native" aria-label="高级代码扩展" data-extension-native-state={value.state} hidden={hidden}>
    <h4><Code2 size={16} aria-hidden="true" />高级代码<small>Windows 游戏运行时</small></h4>
    <p>用于接入 Ren’Py 脚本、复杂交互和随包提供的库。需要通过真实试玩查看效果；编辑器内的界面预演不执行这些代码，安卓导出不支持。</p>
    <p className="extension-native-status" role="status">{value.state === 'trusted' ? <ShieldCheck size={15} aria-hidden="true" /> : <ShieldOff size={15} aria-hidden="true" />}{checking ? '正在核对代码内容…' : states[value.state]}</p>
    {value.message && <p className={value.state === 'unavailable' ? 'extension-error' : 'extension-carried'}>{value.message}</p>}
    {value.trusted && trustBlocked && <p className="extension-carried">此内容的原授权记录仍在本机，可以撤销；修复文件并重新检查前不能运行。</p>}
    {!!value.entries.length && <div className="extension-native-entries"><strong>可调用的入口</strong><ul>{value.entries.map(entry => <li key={entry.id}><span>{entry.name}</span>{entry.description && <small>{entry.description}</small>}<code>{entry.id}</code></li>)}</ul></div>}
    <details className="extension-native-files"><summary>查看代码文件与内容校验值 · {value.files.length} 个文件</summary>
      <p>确认只适用于此版本和以下内容。更换文件后需要重新核对。</p>
      <dl><div><dt>版本</dt><dd>{value.name} · v{value.version}</dd></div><div><dt>内容校验值</dt><dd><code>{value.fingerprint}</code></dd></div></dl>
      <ul>{value.files.map(file => <li key={file.path}><span>{file.path}</span><code>{file.sha256}</code></li>)}</ul>
    </details>
    {!installed && <p className="extension-carried">加入项目不会执行代码。加入后，在此处确认信任才能用于试玩和导出。</p>}
    {installed && !review && <div className="extension-actions">
      {value.trusted ? <button type="button" className="small-button" disabled={locked || !onCommit || !!blockedReason} onClick={event => begin('revoke', event.currentTarget)}><ShieldOff size={14} />撤销信任…</button>
        : <button type="button" className="small-button" disabled={locked || !onCommit || !!blockedReason || trustBlocked} onClick={event => begin('trust', event.currentTarget)}><ShieldCheck size={14} />检查并信任…</button>}
      {onRefresh && <button type="button" className="small-button" disabled={locked} onClick={onRefresh}><RefreshCw size={14} />检查代码内容</button>}
    </div>}
    {installed && review && <section className="extension-native-review" aria-label={review.action === 'trust' ? '确认信任代码' : '撤销代码信任'}>
      <h5 ref={heading} tabIndex={-1}>{review.action === 'trust' ? '确认信任此版本的代码' : '撤销此版本的信任'}</h5>
      <p>{value.name} · v{value.version}</p>
      {review.action === 'trust' ? <><p>代码会在游戏进程中执行，可以访问本机文件、网络及系统功能。只确认你了解来源并愿意运行的代码；文件校验不能证明代码安全。</p>
        <p>信任保存在此电脑，适用于使用相同内容的作品，不会随分享自动传给别人。</p>
        <label className="extension-native-acknowledge"><input type="checkbox" checked={acknowledged} disabled={locked || stale} onChange={event => setAcknowledged(event.target.checked)} />我信任此版本及其随附代码，允许在此电脑上用于 Windows 试玩和导出。</label></>
        : <p>当前编辑器的试玩会停止，此电脑上使用相同内容的作品需要重新确认信任。之前导出的游戏文件不会因此改变。</p>}
      {stale && <p className="extension-error" role="alert">扩展内容已变化，请取消并重新检查。</p>}
      {review.action === 'trust' && trustBlocked && <p className="extension-error" role="alert">代码内容当前不可用，请修复后重新检查。</p>}
      <div className="extension-actions"><button type="button" className="small-button" disabled={working} onClick={cancel}>取消</button><button type="button" className="primary" disabled={locked || stale || !!blockedReason || review.action === 'trust' && (!acknowledged || trustBlocked)} onClick={() => void commit()}>{working ? '正在保存…' : review.action === 'trust' ? '确认信任此内容' : '确认撤销信任'}</button></div>
    </section>}
    {installed && blockedReason && <p className="extension-carried">{blockedReason}</p>}
    {error && <p className="extension-error" role="alert">{error}</p>}
    {note && <p className="extension-carried" role="status">{note}</p>}
  </section>;
}

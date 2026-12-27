import { useLayoutEffect, useRef, useState } from 'react';
import type { AndroidSigningGrant, StudioBridge } from '../core/bridge';
import type { Project } from '../core/model';
import { Field } from './components';

export function AndroidSigningFields({ project, bridge, grant, disabled, authorize, unbind }: {
  project: Project;
  bridge: StudioBridge;
  grant?: AndroidSigningGrant;
  disabled: boolean;
  authorize: (grant: AndroidSigningGrant) => void;
  unbind: () => void;
}) {
  const fingerprint = project.exportSettings?.android.certificateSha256;
  const [create, setCreate] = useState(!fingerprint);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const passphrase = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const creating = !fingerprint && create;
  useLayoutEffect(() => {
    setBusy(false);
    setError('');
    setConfirming(false);
    return () => {
      request.current++;
      if (passphrase.current) passphrase.current.value = '';
      if (confirmation.current) confirmation.current.value = '';
    };
  }, [project]);

  async function sign() {
    if (busy || !bridge.androidSigning || !passphrase.current) return;
    const value = passphrase.current.value;
    if (!value) { setError('请输入签名文件密码。'); passphrase.current.focus(); return; }
    if (creating && value !== confirmation.current?.value) {
      setError('两次输入的密码不一致。');
      confirmation.current?.focus();
      return;
    }
    const attempt = ++request.current;
    setBusy(true);
    setError('');
    try {
      const result = await bridge.androidSigning(project, { action: creating ? 'create' : 'open', passphrase: value });
      if (!result) return;
      if (attempt !== request.current) {
        await bridge.releaseAndroidSigning?.(result.id);
        return;
      }
      authorize(result);
    } catch (reason) {
      if (attempt === request.current) setError((reason instanceof Error ? reason.message : String(reason))
        .replace(/^Error invoking remote method 'studio:android-signing': (?:Error: )?/, ''));
    } finally {
      if (attempt === request.current) {
        if (passphrase.current) passphrase.current.value = '';
        if (confirmation.current) confirmation.current.value = '';
        setBusy(false);
      }
    }
  }

  return <section className="android-signing" aria-label="固定签名">
    <strong>{grant ? '本次签名已验证' : fingerprint ? '使用原签名文件' : '固定签名'}</strong>
    {grant ? <>
      <p>{grant.fileName} · {grant.packageName}</p>
      <small>仅本次导出有效，10 分钟后失效。请另行备份签名文件和密码，丢失后无法覆盖更新。</small>
    </> : !bridge.androidSigning ? <p>请在桌面编辑器中验证签名。</p> : <>
      {!fingerprint && <Field label="签名文件">
        <select disabled={busy} value={creating ? 'create' : 'open'} onChange={event => {
          setCreate(event.target.value === 'create');
          setError('');
          if (passphrase.current) passphrase.current.value = '';
        }}>
          <option value="create">新建，首次发布</option><option value="open">使用已有文件</option>
        </select>
      </Field>}
      <small>{creating ? '为新文件设置至少 12 位的英文、数字或半角符号密码。请在作品外保存 .p12 文件，单独备份并保管密码。'
        : '选择只含一把私钥的 .p12 文件。作品只记录证书指纹，不保存密码和文件路径。'}</small>
      <div className="field-row">
        <Field label="签名文件密码" layout="stacked"><input ref={passphrase} type="password" autoComplete="new-password" maxLength={256} disabled={busy} /></Field>
        {creating && <Field label="再次输入密码" layout="stacked"><input ref={confirmation} type="password" autoComplete="new-password" maxLength={256} disabled={busy} /></Field>}
      </div>
      <button type="button" className="small-button" disabled={disabled || busy} onClick={sign}>
        {busy ? '正在验证…' : creating ? '新建签名文件…' : '选择签名文件…'}
      </button>
      {error && <p className="export-errors" role="alert">{error}</p>}
    </>}
    {fingerprint && <details>
      <summary>证书指纹 · {fingerprint.slice(0, 12)}…</summary>
      <code>SHA-256 · {fingerprint}</code>
      {confirming ? <>
        <p>改用其他证书将无法覆盖已安装的版本。只有准备发布不同应用时才解除绑定。原文件不会被删除。</p>
        <button type="button" className="small-button" onClick={() => { setConfirming(false); setCreate(true); unbind(); }}>确认解除绑定</button>
        <button type="button" className="small-button" onClick={() => setConfirming(false)}>取消</button>
      </> : <button type="button" className="small-button" disabled={busy} onClick={() => setConfirming(true)}>解除证书绑定…</button>}
    </details>}
  </section>;
}

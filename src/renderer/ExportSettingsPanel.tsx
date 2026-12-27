import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Folder, FolderOpen, Info, LoaderCircle, RefreshCw } from 'lucide-react';
import { effectiveUiTheme, type Project } from '../core/model';
import type { AndroidSigningGrant, ExportCheck, StudioBridge } from '../core/bridge';
import { diagnosticLocation } from '../core/diagnostic-location';
import { ContentNavigation } from './ContentNavigation';
import { androidFixedSigningNotice, androidSigningNotice, exportDiagnostics, exportSettings, exportSettingsSchema, joinExportLocation, splitExportLocation, windowsReleaseFormat, type ExportSettings } from '../core/export-settings';
import { sameProjectValue } from '../core/project-history';
import { prepareStoryForPlayback } from '../core/text-script';
import type { Commit } from './editor';
import { Field, IconButton } from './components';
import { ExportGameIcon } from './ExportGameIcon';
import { AndroidToolFields } from './AndroidToolFields';
import { AndroidSigningFields } from './AndroidSigningFields';
import { UiAssetSelect } from './AssetPicker';
import { historyShortcut, type HistoryCommand } from './history-shortcut';
import './compact-parameters.css';

export interface ExportSettingsEdits { commit: Commit; onHistory: (command: HistoryCommand) => void }

type ExportPatch = Partial<Pick<ExportSettings, 'platform' | 'directory' | 'fileName' | 'iconAssetId'>> & {
  windows?: Partial<ExportSettings['windows']>;
  android?: Partial<ExportSettings['android']>;
};
const checkLabel = 'Godot 发布检查';
const platformTitles = { windows: 'Windows 64 位 · Godot', web: 'Web 单线程 · Godot', android: 'Android APK · Godot' };

function AndroidSettings({ settings, update }: {
  settings: ExportSettings['android']; update: (label: string, patch: ExportPatch, separate?: boolean) => void;
}) {
  return <>
    <Field label="应用包名" layout="stacked" hint="例如 org.example.story。留空时会按作品 ID 自动生成固定包名。">
      <input value={settings.packageName} placeholder="留空时按作品 ID 自动生成" maxLength={180}
        onChange={event => update('应用包名', { android: { packageName: event.target.value } }, false)} />
    </Field>
    <div className="field-row">
      <Field label="Android 版本号" hint="每次覆盖更新请提高此整数，范围为 1 至 2100000000。">
        <input type="number" min={1} max={2100000000} step={1} value={settings.versionCode || ''}
          onChange={event => update('Android 版本号', { android: { versionCode: Number(event.target.value) } }, false)} />
      </Field>
      <Field label="屏幕方向">
        <select value={settings.orientation} onChange={event => update('屏幕方向', { android: { orientation: event.target.value as typeof settings.orientation } })}>
          <option value="landscape">横屏</option><option value="portrait">竖屏</option><option value="auto">自动旋转</option>
        </select>
      </Field>
      <Field label="允许联网" hint="仅在游戏确实需要网络访问时申请 Android 联网权限。">
        <input type="checkbox" checked={settings.internet} onChange={event => update('允许联网', { android: { internet: event.target.checked } })} />
      </Field>
    </div>
  </>;
}

function ReleaseIssues({ project, environment }: { project: Project; environment: ExportCheck }) {
  const locate = useContext(ContentNavigation);
  const issues = environment.diagnostics.filter(item => !environment.checks.some(check => check.detail === item.message && !item.assetId))
    .sort((left, right) => Number(right.severity === 'error') - Number(left.severity === 'error'));
  if (!issues.length) return null;
  const assets = new Map(project.assets.map(asset => [asset.id, asset.name]));
  const row = (issue: ExportCheck['diagnostics'][number], index: number) => {
    const asset = issue.assetId && assets.get(issue.assetId);
    const error = issue.severity === 'error';
    const location = issue.nodeId || issue.gameFlow || issue.ui ? diagnosticLocation(project, issue).label : undefined;
    return <div className="export-issue" key={index}>
      <div><p className={error ? 'export-errors' : 'muted'} role={error ? 'alert' : 'status'}>{issue.message}</p>
        {location && <small>{location}</small>}</div>
      {asset && locate && <button type="button" className="small-button" aria-label={'定位素材 ' + asset}
        onClick={() => locate(project.id, 'asset:' + issue.assetId)}>定位素材</button>}
    </div>;
  };
  return <>{issues.slice(0, 5).map(row)}
    {issues.length > 5 && <details className="export-more-issues"><summary>查看其余 {issues.length - 5} 项</summary>{issues.slice(5).map(row)}</details>}
  </>;
}

export function ExportSettingsPanel({ project, commit, bridge, assetUrl, onReady, onStatus, onHistory, onSigning }: ExportSettingsEdits & {
  project: Project; bridge: StudioBridge; assetUrl?: (id?: string) => string | undefined; onReady: (ready: boolean) => void; onStatus: (status: string) => void;
  onSigning?: (id: string | undefined) => void;
}) {
  const settings = exportSettings(project);
  const { platform } = settings;
  const format = windowsReleaseFormat(settings);
  const fixed = platform === 'android' && settings.android.format === 'apk' && settings.android.signing === 'fixed';
  const signingContext = JSON.stringify([project.id, settings.android.packageName.trim()]);
  const [authorization, setAuthorization] = useState<{ source: string; grant: AndroidSigningGrant }>();
  const grant = fixed && authorization?.source === signingContext && authorization.grant.fingerprint === settings.android.certificateSha256
    ? authorization.grant : undefined;
  useLayoutEffect(() => {
    if (authorization && !grant) setAuthorization(undefined);
    onSigning?.(grant?.id);
  }, [authorization, grant, onSigning]);
  useEffect(() => {
    if (!authorization) return;
    const timer = window.setTimeout(() => setAuthorization(undefined), Math.max(0, authorization.grant.expiresAt - Date.now()));
    return () => {
      window.clearTimeout(timer);
      void bridge.releaseAndroidSigning?.(authorization.grant.id).catch(() => undefined);
    };
  }, [authorization, bridge]);
  const fields = useRef<HTMLFieldSetElement>(null);
  const checkHeading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = fields.current?.closest('dialog');
    if (!dialog) return;
    const key = (event: KeyboardEvent) => {
      const command = historyShortcut(event);
      if (!command || !dialog.open) return;
      event.stopPropagation();
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest('dialog') !== dialog && !(target === document.body && document.querySelectorAll('dialog:modal').length === 1)) return;
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement && target.type !== 'number' || target.isContentEditable) return;
      event.preventDefault();
      onHistory(command);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onHistory]);

  const locationSource = (directory: string, fileName: string) => JSON.stringify([project.id, project.name, platform, directory, fileName]);
  const [locationDraft, setLocationDraft] = useState<{ source: string; text: string }>();
  const locationInput = useRef<HTMLInputElement>(null);
  const [selectLocation, setSelectLocation] = useState<string>();
  const fileName = project.exportSettings?.fileName ?? '';
  const source = locationSource(settings.directory, fileName);
  const location = locationDraft?.source === source ? locationDraft.text : settings.directory ? joinExportLocation(settings.directory, settings.fileName) : fileName;
  useEffect(() => {
    const input = locationInput.current;
    if (!input || !selectLocation || location !== selectLocation) return;
    input.focus(); input.setSelectionRange(Math.max(location.lastIndexOf('/'), location.lastIndexOf('\\')) + 1, location.length); input.scrollLeft = input.scrollWidth;
    setSelectLocation(undefined);
  }, [location, selectLocation]);

  const [checked, setChecked] = useState<{ source: Project; revision: number; signingId?: string; prepared?: Project; environment?: ExportCheck; error?: string }>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const directoryRequest = useRef(0);
  useLayoutEffect(() => {
    setError('');
    setFieldError('');
    return () => { directoryRequest.current++; };
  }, [project]);
  const diagnostics = exportDiagnostics(project, settings);
  const configurationValid = !diagnostics.length && !fieldError;
  const current = checked?.source === project && checked.revision === revision && checked.signingId === grant?.id ? checked : undefined;
  const checking = configurationValid && !current;
  const environment = current?.environment;
  const checkError = current?.error;
  useEffect(() => {
    setChecked(undefined);
    if (!configurationValid) return;
    let active = true;
    const inspect = async () => {
      try {
        const prepared = prepareStoryForPlayback(project);
        const problem = prepared.issues.find(issue => issue.severity === 'error');
        if (problem) throw new Error(`剧本第 ${problem.sourceLine} 行，${problem.message}`);
        const result = await bridge.checkExport(prepared.project, grant?.id);
        if (!active) return;
        if (result.platform !== platform || (result.engine !== undefined && result.engine !== 'godot')) {
          throw new Error('导出检查返回的平台或引擎与当前选择不一致。');
        }
        setChecked({ source: project, revision, signingId: grant?.id, prepared: prepared.project, environment: result });
      } catch (reason) {
        if (active) setChecked({ source: project, revision, signingId: grant?.id, error: reason instanceof Error ? reason.message : String(reason) });
      }
    };
    const timer = window.setTimeout(inspect, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [bridge, project, platform, revision, configurationValid, grant]);
  const ready = configurationValid && !!environment?.ready && (!fixed || !!grant);
  const needsSigning = fixed && !grant && environment && !environment.checks.some(item => item.id !== 'androidSigning' && item.status === 'missing');
  function exportStatus() {
    if (platform === null) return ['请选择导出平台', diagnostics[0].message];
    if (!configurationValid) return ['请先修正导出设置', fieldError || diagnostics[0].message];
    if (checking) return ['正在检查 Godot 发布条件', '正在检查作品和发布所需资源。'];
    if (checkError) return ['检查未完成', '请查看错误后重新检查。'];
    if (needsSigning) return ['请验证固定签名', '在下方新建或选择签名文件，验证成功后即可导出。'];
    if (ready) return [
      'Godot 发布检查通过，可以导出',
      settings.directory.trim() ? '确认下方文件位置，再点击「导出」。' : '点击「导出」后将先询问保存位置。',
    ];
    return ['Godot 发布检查未通过', '请查看检查结果，修正问题后重新检查。'];
  }
  const [status, nextStep] = exportStatus();
  useLayoutEffect(() => {
    onReady(ready);
    onStatus(`${status}。`);
  }, [onReady, onStatus, ready, status]);
  const locateCheck = () => {
    checkHeading.current?.focus({ preventScroll: true });
    checkHeading.current?.scrollIntoView({ block: 'start' });
  };
  const update = (label: string, patch: ExportPatch, separate = true) => {
    let problem = '';
    commit(label, draft => {
      const base = draft.exportSettings ?? exportSettingsSchema.parse({});
      const result = exportSettingsSchema.safeParse({ ...base, ...patch,
        windows: { ...base.windows, ...patch.windows }, android: { ...base.android, ...patch.android } });
      if (!result.success) {
        problem = `「${label}」的值超出允许范围，已保留原设置。`;
        return;
      }
      if (!sameProjectValue(base, result.data)) draft.exportSettings = result.data;
    }, { separate });
    setFieldError(problem);
  };
  const chooseLocation = async () => {
    const request = ++directoryRequest.current;
    setError('');
    try {
      const directory = await bridge.chooseExportDirectory?.(settings.directory);
      if (!directory || request !== directoryRequest.current) return;
      setLocationDraft(undefined);
      update('导出文件位置', { directory });
      setSelectLocation(joinExportLocation(directory, settings.fileName));
    } catch (reason) {
      if (request === directoryRequest.current) setError(String(reason));
    }
  };
  const openLocation = async () => {
    const request = ++directoryRequest.current;
    setError('');
    try { await bridge.openExportDirectory?.(settings.directory.trim()); }
    catch (reason) { if (request === directoryRequest.current) setError(String(reason)); }
  };

  return <>
    <h3>游戏导出</h3>
    <div className="export-overview">
      <div role="status"><strong>{status}</strong><p>{nextStep}</p></div>
      {configurationValid && !ready && <button type="button" className="small-button" onClick={needsSigning
        ? () => fields.current?.querySelector<HTMLInputElement>('.android-signing input')?.focus() : locateCheck}>{needsSigning ? '定位签名设置' : '查看发布检查'}</button>}
    </div>
    <fieldset ref={fields} className="export-fields compact-parameters">
      <Field label="导出平台">
        <select aria-label="导出平台" value={platform ?? ''} onChange={event => update('导出平台', { platform: event.target.value as ExportSettings['platform'] })}>
          {platform === null && <option value="" disabled>请选择平台</option>}
          <option value="windows">Windows 64 位</option>
          <option value="web">Web 网页（单线程）</option>
          <option value="android">Android（APK）</option>
        </select>
      </Field>
      {platform !== null && <>
        <h4 className="export-group-title" tabIndex={-1}>{platformTitles[platform]}</h4>
        <div className="field-row">
          <Field label="游戏版本" hint="与作品信息中的版本同步，例如 1.0.0。">
            <input value={project.version} maxLength={32} onChange={event => commit('作品版本', draft => { draft.version = event.target.value; })} />
          </Field>
          {platform === 'windows' && <Field label="打包格式">
            <select value={format} onChange={event => update('打包格式', { windows: { format: event.target.value === 'exe' ? 'exe' : 'pck' } })}>
              <option value="pck">EXE + PCK（默认）</option>
              <option value="exe">单文件 EXE</option>
            </select>
          </Field>}
          {platform === 'android' && <Field label="安装包格式">
            <select value={fixed ? 'fixed' : settings.android.format} onChange={event => update('安装包格式', { android: {
              format: 'apk', signing: event.target.value === 'fixed' ? 'fixed' : undefined,
            } })}>
              <option value="apk">APK（临时测试签名）</option><option value="fixed">APK（固定签名，可更新）</option><option value="aab" disabled>AAB（暂不支持）</option>
            </select>
          </Field>}
        </div>
        {platform === 'android' && <AndroidSettings settings={settings.android} update={update} />}
        {platform === 'android' && bridge.androidTools && <AndroidToolFields tools={bridge.androidTools}
          missing={environment?.checks.find(item => item.id === 'godot' && item.status === 'missing')?.detail}
          refresh={() => { setAuthorization(undefined); refresh(value => value + 1); }} />}
        {fixed && <AndroidSigningFields project={project} bridge={bridge} grant={grant}
          disabled={!configurationValid || !!environment?.checks.some(item => item.id === 'godot' && item.status === 'missing')}
          authorize={next => {
            if (next.fingerprint !== settings.android.certificateSha256) update('绑定 Android 签名证书', { android: { certificateSha256: next.fingerprint } });
            setAuthorization({ source: signingContext, grant: next });
          }}
          unbind={() => update('解除 Android 证书绑定', { android: { certificateSha256: undefined } })} />}
        {platform === 'web' && <Field label="作品主题字体" layout="stacked" hint="此处修改当前界面方案的主题字体，会同时影响试玩和其他平台。请选用有网页分发授权且覆盖游戏文字的 TTF 或 OTF 字体。">
          <UiAssetSelect project={project} kind="font" category="all" label="作品主题字体" empty="请选择有分发授权的字体" assetUrl={assetUrl ?? (() => undefined)}
            value={effectiveUiTheme(project.ui).fontAssetId} onChange={fontAssetId => commit('作品主题字体', draft => {
              const instance = draft.ui.instances?.find(item => item.id === draft.ui.activeInstanceId);
              if (instance) instance.parameters = { ...instance.parameters, fontAssetId: fontAssetId ?? '' };
              else draft.ui.fontAssetId = fontAssetId;
            })} />
        </Field>}
        <div className="export-location-row">
          <Field label="导出文件位置" layout="stacked" hint="填写“文件夹路径\导出名称”，名称留空使用作品名。">
            <input ref={locationInput} value={location} title={location} placeholder={`选择文件夹\\${settings.fileName}`} onBlur={() => setLocationDraft(undefined)} onChange={event => {
              const text = event.target.value;
              const parts = splitExportLocation(text);
              setLocationDraft({ source: locationSource(parts.directory, parts.fileName), text });
              update('导出文件位置', parts, false);
            }} />
          </Field>
          <IconButton title="选择位置" disabled={!bridge.chooseExportDirectory} onClick={chooseLocation}><Folder size={18} /></IconButton>
          <IconButton title="打开位置" disabled={!settings.directory.trim() || !bridge.openExportDirectory} onClick={openLocation}><FolderOpen size={18} /></IconButton>
        </div>
        <p className="export-output-preview">
          输出文件夹 <code>{settings.fileName}</code>
          {platform === 'web' ? <small>请将整个文件夹部署到 HTTPS 网站，以 <code>index.html</code> 为入口。主题字体与作品同步，网页图标沿用 Windows 图标外观。</small>
            : platform === 'android' ? <small>安装文件 <code>{settings.fileName}.apk</code>。{fixed ? androidFixedSigningNotice : androidSigningNotice}</small>
            : format === 'exe'
            ? <small>资源包内嵌，只需分发 <code>{settings.fileName}.exe</code>。单文件总大小须小于 4 GiB。</small>
            : <small>请一同分发 <code>{settings.fileName}.exe</code> 和 <code>{settings.fileName}.pck</code>。</small>}
        </p>
        <ExportGameIcon project={project} settings={settings} commit={commit} bridge={bridge} assetUrl={assetUrl}
          check={environment?.checks.find(item => item.id === 'godotIcon')} revision={revision}
          onSelect={iconAssetId => update('游戏图标', { iconAssetId })}
          onAppearance={(label, appearance) => update(label, platform === 'android' ? { android: appearance } : { windows: appearance })} />
      </>}
    </fieldset>
    {error && <p className="export-errors" role="alert">{error} 请检查原因后重试上一步。</p>}
    {platform !== null && <>
      {diagnostics.length > 0 && <ul className="export-errors" role="alert">{diagnostics.map(item => <li key={item.message}>{item.message}</li>)}</ul>}
      <div className="export-check-heading" ref={checkHeading} tabIndex={-1} aria-label={checkLabel}>
        <h4>{checkLabel}</h4>
        <button type="button" className="small-button" disabled={checking || !configurationValid} onClick={() => refresh(value => value + 1)}>
          {checking ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}{checking ? '检查中' : '重新检查'}
        </button>
      </div>
      {checkError && <p className="export-errors export-environment-error" role="alert">{checkError}</p>}
      {environment && environment.checks.length > 0 && <ul className="export-checks" aria-label={checkLabel}>
        {environment.checks.map(check => <li key={check.id} data-status={check.status}>
          {check.status === 'ready' ? <Check size={16} /> : check.status === 'missing' ? <CircleAlert size={16} /> : <Info size={16} />}
          <span><strong>{check.label}</strong><small>{check.detail}</small></span>
        </li>)}
      </ul>}
      {environment && <ReleaseIssues project={current?.prepared ?? project} environment={environment} />}
    </>}
  </>;
}

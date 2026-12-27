import { useEffect, useState } from 'react';
import { errorMessage } from '../core/error-message';
import type { GodotCompatibilityResult } from './godot-compatibility';
import type { ProjectEditHistory } from './project-edit-history';

type Check = { session: number; revision: number; result?: GodotCompatibilityResult };
type Status = GodotCompatibilityResult | { kind: 'checking' } | { kind: 'stale' };

export const godotCheckScope = '静态检查启动流程、可达剧情和相关界面，包含未应用的文本。素材文件与发布环境请在「游戏导出」检查。';

export function useGodotCompatibility(history: ProjectEditHistory, session: number) {
  const { project, revision } = history;
  const [check, setCheck] = useState<Check>();
  const current = check?.session === session ? check : undefined;
  const pending = current?.revision === revision && !current.result ? current : undefined;
  useEffect(() => {
    if (!pending) return;
    let worker: Worker | undefined;
    const finish = (result: GodotCompatibilityResult) => {
      setCheck(active => active === pending ? { ...pending, result } : active);
    };
    const fail = (error: string) => finish({ kind: 'failed', error });
    const timer = setTimeout(() => fail('检查超时，请重试。'), 60_000);
    try {
      worker = new Worker(new URL('./godot-compatibility.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<GodotCompatibilityResult>) => finish(event.data);
      worker.onmessageerror = () => fail('无法读取检查结果，请重试。');
      worker.onerror = event => {
        event.preventDefault();
        fail(event.message || '无法运行后台检查，请重试。');
      };
      worker.postMessage(project);
    } catch (error) {
      fail(errorMessage(error) || '无法启动后台检查，请重试。');
    }
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [pending, project]);

  let status: Status | undefined;
  if (current) {
    status = current.revision === revision ? current.result ?? { kind: 'checking' } : { kind: 'stale' };
  }
  return { status, start: () => setCheck({ session, revision: history.revision }) };
}

export function GodotCompatibilityStatus({ status }: { status: Status }) {
  let message: string;
  let tone = '';
  switch (status.kind) {
    case 'checking': message = '正在检查 Godot 兼容性…'; break;
    case 'stale': message = '作品已修改，请重新检查 Godot 兼容性。'; break;
    case 'failed':
      message = 'Godot 检查失败，' + status.error;
      tone = 'error';
      break;
    case 'invalidText':
      message = '文本有错误，请修正后重新检查。Godot 编译尚未执行。';
      tone = 'error';
      break;
    case 'completed': {
      const errors = status.issues.filter(issue => issue.severity === 'error').length;
      const warnings = status.issues.length - errors;
      message = `Godot 检查完成 · ${errors} 个错误 · ${warnings} 个警告`;
      tone = errors ? 'error' : warnings ? 'warning' : '';
    }
  }
  return <div className="godot-check-result" role="status" data-status={status.kind}>
    <strong className={tone}>{message}</strong><span>{godotCheckScope}</span>
  </div>;
}

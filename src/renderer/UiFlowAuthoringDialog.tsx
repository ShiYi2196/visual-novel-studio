import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { IconButton } from './components';
import { WorkbenchDialog } from './WorkbenchDialog';
import './ui-flow-authoring-dialog.css';

export function UiFlowAuthoringDialog({ label, scope, close, children, actions }: {
  label: string; scope: string; close: () => void; children: ReactNode; actions?: ReactNode;
}) {
  return createPortal(<WorkbenchDialog label={label} onCancel={close}>
    <section className="dialog ui-flow-authoring-dialog">
      <header className="ui-flow-dialog-header">
        <div><h2>{label}</h2><p>{scope}</p></div>
        <IconButton title={`关闭${label}`} onClick={close}><X size={18} /></IconButton>
      </header>
      {children}
      <footer className="ui-flow-dialog-actions">{actions ?? <button type="button" className="primary" onClick={close}>完成</button>}</footer>
    </section>
  </WorkbenchDialog>, document.body);
}

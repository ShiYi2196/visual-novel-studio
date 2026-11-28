import { useState, type ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';

export function ParticleModule({ id, title, summary, icon: Icon, defaultOpen = false, children }: {
  id: string; title: string; summary: string; icon: LucideIcon; defaultOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return <details className="particle-module" data-particle-module={id} open={open} onToggle={event => {
    if (event.currentTarget === event.target) setOpen(event.currentTarget.open);
  }}><summary><ChevronRight size={13} className="particle-chevron" aria-hidden="true" /><Icon size={14} aria-hidden="true" /><strong>{title}</strong><small title={summary}>{summary}</small></summary>
    {open && <div className="particle-module-body">{children}</div>}
  </details>;
}

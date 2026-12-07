import { useEffect, useState } from 'react';

export function EditorPageTextInput({ value, onChange, label, maxLength = 120 }: {
  value: string; onChange: (value: string) => void; label: string; maxLength?: number;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const submit = () => { const next = draft.trim(); if (next && next !== value) onChange(next); else setDraft(value); };
  return <input aria-label={label} value={draft} maxLength={maxLength} onChange={event => setDraft(event.target.value)} onBlur={submit} onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(value); }
  }} />;
}

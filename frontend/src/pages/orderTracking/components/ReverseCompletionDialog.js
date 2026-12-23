import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw } from 'lucide-react';

export default function ReverseCompletionDialog({ milestone, busy, error, onCancel, onConfirm }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return createPortal(
    <dialog ref={dialog} className="ot-reverse-dialog" aria-labelledby="ot-reverse-title" onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
      <RotateCcw size={26} />
      <h2 id="ot-reverse-title">Reverse {milestone.label} {milestone.quantityReversal ? "quantity update" : "completion"}?</h2>
      <p>{milestone.quantityReversal ? "This reverses the latest quantity update in this stage. Downstream quantities must be reversed first if they depend on it. The change is recorded in history; plan dates stay unchanged." : "This will reopen this stage, remove its completion date and update progress. Dates shifted by this completion will be restored. This change is recorded in the order history."}</p>
      {error && <p role="alert" className="ot-inline-error">{error}</p>}
      <div className="ot-reverse-dialog__actions">
        <button type="button" autoFocus disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" disabled={busy} onClick={onConfirm}>{busy ? 'Reversing…' : 'Reverse completion'}</button>
      </div>
    </dialog>, document.body
  );
}

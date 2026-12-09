import { useCallback, useRef, useState, type ReactNode } from 'react';

interface Question { title: string; text: string; action: string }

/** `ask(...)` opens the confirmation dialog and answers true or false. Render `dialog` once on the page. */
export function useConfirm(): { ask: (title: string, text: string, action: string) => Promise<boolean>; dialog: ReactNode } {
  const box = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState<Question>({ title: '', text: '', action: '' });
  const ask = useCallback((title: string, text: string, action: string) => {
    setQ({ title, text, action });
    const node = box.current!;
    node.returnValue = 'no';
    // The text is shown on the next render, so open the dialog after it.
    setTimeout(() => node.showModal(), 0);
    return new Promise<boolean>(resolve => node.addEventListener('close', () => resolve(node.returnValue === 'yes'), { once: true }));
  }, []);
  const dialog = (
    <dialog id="confirm" ref={box} aria-labelledby="confirmTitle">
      <form method="dialog">
        <h2 id="confirmTitle">{q.title}</h2>
        <p id="confirmText">{q.text}</p>
        <div className="buttons end">
          <button value="no" autoFocus>Cancel</button>
          <button id="confirmYes" value="yes" className="danger solid">{q.action}</button>
        </div>
      </form>
    </dialog>
  );
  return { ask, dialog };
}

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck } from './Icons.jsx';

// The menu bar in the title bar, right after the Home button.
//
// `menus` is [{ id, label, icon, items }]; every title and every command
// carries an icon (a checked command shows a tick on the right). An item is
//   { label, icon?, keys?, onClick, disabled?, checked? }   a command
//   { sep: true }                                            a divider
//   { head: 'text' }                                         a small heading
//
// Click a title to open its menu; while one is open, hovering another title
// switches to it (as in a desktop menu bar). Escape, a click outside, or
// running a command closes it. ←/→ move between menus while one is open.
// The drop-down is portalled into <body> so the title bar does not clip it.
export default function MenuBar({ menus = [] }) {
  const [openId, setOpenId] = useState(null);
  const [pos, setPos] = useState(null);
  const barRef = useRef(null);
  const popRef = useRef(null);

  const place = useCallback(() => {
    if (!openId) return;
    const btn = barRef.current?.querySelector(`[data-menu="${openId}"]`);
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const w = popRef.current?.offsetWidth || 260;
    const left = Math.max(4, Math.min(r.left, window.innerWidth - w - 4));
    setPos({ left, top: r.bottom + 2, maxHeight: Math.max(120, window.innerHeight - r.bottom - 10) });
  }, [openId]);

  useLayoutEffect(() => { place(); }, [place]);

  useEffect(() => {
    if (!openId) return undefined;
    const close = (e) => {
      if (barRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpenId(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpenId(null); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const i = menus.findIndex((m) => m.id === openId);
        const n = menus.length;
        if (i < 0 || !n) return;
        e.preventDefault();
        setOpenId(menus[(i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n].id);
      }
    };
    const reflow = () => place();
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', reflow);
    window.addEventListener('blur', () => setOpenId(null), { once: true });
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', reflow);
    };
  }, [openId, menus, place]);

  const open = menus.find((m) => m.id === openId);

  return (
    <div className="menubar" role="menubar" ref={barRef}>
      {menus.map((m) => (
        <button
          key={m.id}
          type="button"
          className={`menubar-item${openId === m.id ? ' active' : ''}`}
          data-menu={m.id}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={openId === m.id}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpenId((cur) => (cur === m.id ? null : m.id))}
          onMouseEnter={() => { if (openId && openId !== m.id) setOpenId(m.id); }}
        >
          {m.icon ? <m.icon size={14} /> : null}
          <span>{m.label}</span>
        </button>
      ))}
      {open && pos ? createPortal(
        <div
          ref={popRef}
          className="dropdown menubar-pop"
          role="menu"
          aria-label={open.label}
          data-menu-pop={open.id}
          style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight }}
        >
          <ul className="dd-list">
            {open.items.filter(Boolean).map((it, i) => {
              if (it.sep) return <li key={`s${i}`} className="dd-sep" role="separator" />;
              if (it.head) return <li key={`h${i}`} className="dd-head">{it.head}</li>;
              const Icon = it.icon;
              return (
                <li key={`i${i}`}>
                  <button
                    type="button"
                    className={`dd-item${it.checked ? ' active' : ''}`}
                    role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                    aria-checked={it.checked === undefined ? undefined : !!it.checked}
                    disabled={!!it.disabled}
                    title={it.title || it.label}
                    onClick={() => { setOpenId(null); it.onClick?.(); }}
                  >
                    <span className="dd-icon">{Icon ? <Icon size={15} /> : null}</span>
                    <span className="dd-name wide">{it.label}</span>
                    {it.keys ? <span className="dd-key">{it.keys}</span> : null}
                    {it.checked !== undefined ? (
                      <span className="dd-check">{it.checked ? <IconCheck size={14} /> : null}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>,
        document.body
      ) : null}
    </div>
  );
}

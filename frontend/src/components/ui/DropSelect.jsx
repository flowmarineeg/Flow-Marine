'use client';

import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Custom drop-down menu, a drop-in replacement for the native <select> (2026-12-07).
 * Same props and children as <select> (<option>, <optgroup>, value / defaultValue, onChange(event), disabled, name,
 * ref, className, style), so react-hook-form `register()` and controlled `value` keep working untouched.
 * How: the real <select> stays in the page, visually hidden, and is the source of truth (its value and its options).
 * The visible part reads it, and a pick sets its value and fires a real `change` event on it.
 * The menu is rendered in a portal (never clipped by a card, table or modal), flips up when there is no room below,
 * has keyboard support (arrows, Home / End, Enter, Escape, type-ahead) and a filter box when the list is long.
 */

const FILTER_FROM = 10; // show the filter box when there are more options than this
const LAYOUT_CLASS = /^(w-|min-w-|max-w-|flex|grow|shrink|basis-|col-span-|row-span-|self-|justify-self|m[trblxy]?-|-m|order-|hidden|sm:|md:|lg:|xl:)/;
const LAYOUT_STYLE = ['width', 'minWidth', 'maxWidth', 'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'margin', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'alignSelf', 'gridColumn'];

const readOptions = (el) => {
  const out = [];
  Array.from(el.children).forEach((c) => {
    if (c.tagName === 'OPTGROUP') {
      out.push({ group: c.label });
      Array.from(c.children).forEach((o) => out.push({ value: o.value, label: o.textContent, disabled: o.disabled || c.disabled }));
    } else if (c.tagName === 'OPTION') {
      out.push({ value: c.value, label: c.textContent, disabled: c.disabled });
    }
  });
  return out;
};

const DropSelect = forwardRef(function DropSelect({ className = '', style, children, disabled, onFocus, onBlur, id, ...rest }, forwardedRef) {
  const selectRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const typed = useRef({ text: '', t: 0 });
  const [, bump] = useState(0);
  const [opts, setOpts] = useState([]);
  const [current, setCurrent] = useState('');
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState(null);

  // The hidden <select> is the source of truth: refresh what we show after every render.
  useLayoutEffect(() => {
    const el = selectRef.current;
    if (!el) return;
    const next = readOptions(el);
    setOpts((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    setCurrent((prev) => (prev === el.value ? prev : el.value));
  });

  // react-hook-form and others set `el.value = x` without an event: catch it.
  const setRefs = useCallback((el) => {
    selectRef.current = el;
    if (typeof forwardedRef === 'function') forwardedRef(el);
    else if (forwardedRef) forwardedRef.current = el;
    if (el && !el.__dropSelect) {
      el.__dropSelect = true;
      const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
      Object.defineProperty(el, 'value', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { desc.set.call(this, v); setCurrent(desc.get.call(this)); bump((n) => n + 1); },
      });
      el.focus = () => btnRef.current?.focus(); // form libraries focus the field on a validation error
    }
  }, [forwardedRef]);

  const flat = opts.filter((o) => !('group' in o));
  const needle = q.trim().toLowerCase();
  const visible = needle ? opts.filter((o) => !('group' in o) && o.label.toLowerCase().includes(needle)) : opts;
  const selected = flat.find((o) => o.value === current);
  const placeholderLike = !selected || selected.value === '';

  const place = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const up = below < 260 && r.top > below;
    setPos({ left: r.left, width: r.width, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }), max: Math.max(160, Math.min(320, (up ? r.top : below) - 12)) });
  }, []);

  const openMenu = () => {
    if (disabled) return;
    place();
    setQ('');
    const i = visible.findIndex((o) => !('group' in o) && o.value === current);
    setActive(i);
    setOpen(true);
  };
  const closeMenu = useCallback(() => { setOpen(false); setQ(''); }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (!menuRef.current?.contains(e.target) && !btnRef.current?.contains(e.target)) closeMenu(); };
    const onMove = (e) => { if (menuRef.current?.contains(e.target)) return; closeMenu(); }; // page scroll / resize closes it
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', onMove, true);
    return () => { document.removeEventListener('mousedown', onDoc); window.removeEventListener('resize', closeMenu); window.removeEventListener('scroll', onMove, true); };
  }, [open, closeMenu]);

  useEffect(() => { // keep the active row in view
    if (!open) return;
    menuRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const pick = (o) => {
    const el = selectRef.current;
    if (!el || o.disabled) return;
    closeMenu();
    if (el.value !== o.value) {
      el.value = o.value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    btnRef.current?.focus();
  };

  const move = (dir) => {
    const idx = visible.map((o, i) => ('group' in o || o.disabled ? -1 : i)).filter((i) => i >= 0);
    if (!idx.length) return;
    const at = idx.indexOf(active);
    const nextAt = at < 0 ? (dir > 0 ? 0 : idx.length - 1) : Math.min(idx.length - 1, Math.max(0, at + dir));
    setActive(idx[nextAt]);
  };

  const onKeyDown = (e) => {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openMenu(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); btnRef.current?.focus(); }
    else if (e.key === 'Tab') closeMenu();
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(visible.findIndex((o) => !('group' in o) && !o.disabled)); }
    else if (e.key === 'End') { e.preventDefault(); let i = visible.length - 1; while (i >= 0 && ('group' in visible[i] || visible[i].disabled)) i -= 1; setActive(i); }
    else if (e.key === 'Enter') { e.preventDefault(); const o = visible[active]; if (o && !('group' in o)) pick(o); }
    else if (flat.length <= FILTER_FROM && e.key.length === 1 && !e.ctrlKey && !e.metaKey) { // type-ahead on short lists
      const now = Date.now();
      typed.current.text = now - typed.current.t > 700 ? e.key.toLowerCase() : typed.current.text + e.key.toLowerCase();
      typed.current.t = now;
      const i = visible.findIndex((o) => !('group' in o) && !o.disabled && o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  };

  // Layout classes / style go to the wrapper, the look (input-base, padding, text size) to the button.
  const classes = String(className).split(/\s+/).filter(Boolean);
  const wrapClass = classes.filter((c) => LAYOUT_CLASS.test(c)).join(' ');
  const btnClass = classes.filter((c) => !LAYOUT_CLASS.test(c)).join(' ');
  const wrapStyle = {}; const btnStyle = {};
  Object.entries(style || {}).forEach(([k, v]) => { (LAYOUT_STYLE.includes(k) ? wrapStyle : btnStyle)[k] = v; });
  const hasWidth = /(^|\s)(w-|flex-1|grow|basis-)/.test(wrapClass) || 'width' in wrapStyle || 'flex' in wrapStyle;

  return (
    <div className={wrapClass} style={{ position: 'relative', minWidth: 0, ...(!hasWidth && classes.includes('input-base') ? { width: '100%' } : {}), ...wrapStyle }}>
      <select ref={setRefs} id={id} disabled={disabled} tabIndex={-1} aria-hidden="true"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, pointerEvents: 'none' }}
        {...rest}>
        {children}
      </select>
      <button
        ref={btnRef} type="button" disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onKeyDown}
        onFocus={onFocus} onBlur={onBlur}
        className={btnClass}
        style={{ cursor: disabled ? 'not-allowed' : 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', opacity: disabled ? 0.6 : 1, ...btnStyle }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: placeholderLike ? 'var(--text-muted)' : 'inherit' }}>
          {selected ? (selected.label || ' ') : ' '}
        </span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0, transition: 'transform .15s', transform: open ? 'rotate(180deg)' : 'none' }}><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
      </button>

      {open && pos && createPortal(
        <div
          ref={menuRef} role="listbox"
          style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.width, maxWidth: 'min(420px, calc(100vw - 16px))', zIndex: 10000, background: '#fff', border: '1px solid #D5DCE5', borderRadius: 10, boxShadow: '0 12px 32px rgba(11,42,74,.18)', overflow: 'hidden' }}
        >
          {flat.length > FILTER_FROM && (
            <div style={{ padding: 8, borderBottom: '1px solid #EEF1F5' }}>
              <input
                autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(-1); }} placeholder="Filter…"
                onKeyDown={onKeyDown} className="input-base" style={{ width: '100%', minHeight: 32, padding: '5px 10px', fontSize: 12.5 }}
              />
            </div>
          )}
          <ul style={{ maxHeight: pos.max, overflowY: 'auto', margin: 0, padding: 4, listStyle: 'none' }}>
            {visible.filter((o) => !('group' in o)).length === 0 && <li style={{ padding: '8px 10px', fontSize: 13, color: 'var(--text-muted)' }}>No matches</li>}
            {visible.map((o, i) => {
              if ('group' in o) {
                return needle ? null : <li key={`g${i}`} style={{ padding: '8px 10px 3px', fontSize: 10.5, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>{o.group}</li>;
              }
              const isSel = o.value === current;
              const isAct = i === active;
              return (
                <li key={`${o.value}-${i}`} role="option" aria-selected={isSel} data-active={isAct ? 'true' : 'false'}>
                  <button
                    type="button" disabled={o.disabled} onClick={() => pick(o)} onMouseEnter={() => setActive(i)}
                    style={{
                      width: '100%', textAlign: 'left', padding: '7px 10px', fontSize: 13, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                      background: isAct ? '#EEF2F7' : isSel ? '#FFF4ED' : 'transparent',
                      color: o.disabled ? '#A7B2C0' : o.value === '' ? 'var(--text-muted)' : 'var(--text-primary)',
                      fontWeight: isSel ? 600 : 400, cursor: o.disabled ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.label || ' '}</span>
                    {isSel && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--teal)" strokeWidth="3" style={{ flexShrink: 0 }}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>,
        document.body,
      )}
    </div>
  );
});

export default DropSelect;

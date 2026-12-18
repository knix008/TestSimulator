import React from 'react';
import { IconCheck } from './Icons';

// The menu bar in the title row: icon and name for each menu. While one menu is open, moving the
// pointer over another opens that one instead, as in any desktop program.
export function MenuBar({ menus, open, onOpen }) {
  return (
    <nav className="menubar" data-testid="menubar" role="menubar">
      {menus.map((m) => {
        const Icon = m.icon;
        const on = open === m.id;
        return (
          <button
            key={m.id}
            type="button"
            role="menuitem"
            className={`menubar-item${on ? ' open' : ''}`}
            data-testid={m.testid}
            data-menu={m.id}
            title={m.tip}
            aria-label={m.label}
            aria-haspopup="menu"
            aria-expanded={on}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => onOpen(m.id, e.currentTarget, true)}
            onMouseEnter={(e) => {
              if (open && open !== m.id && menus.some((x) => x.id === open)) onOpen(m.id, e.currentTarget, false);
            }}
          >
            {Icon && <Icon size={16} />}
            <span className="menubar-label">{m.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

// The items of one drop-down menu: icon, name, shortcut; a tick for the settings that are on.
export function MenuItems({ items, testid, minWidth = 240, onDone }) {
  return (
    <div className="dropdown-menu" role="menu" data-testid={testid} style={{ minWidth }}>
      {items.filter(Boolean).map((it, i) => {
        if (it.separator) return <div key={`s${i}`} className="dropdown-sep" role="separator" />;
        if (it.head) return <div key={`h${i}`} className="dropdown-head">{it.head}</div>;
        if (it.empty) return <div key={`e${i}`} className="dropdown-empty">{it.empty}</div>;
        if (it.render) return <React.Fragment key={it.id ?? i}>{it.render()}</React.Fragment>;
        const Icon = it.icon;
        return (
          <button
            key={it.id ?? i}
            type="button"
            role={it.checked == null ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={it.checked == null ? undefined : !!it.checked}
            className={`dropdown-item${it.danger ? ' danger' : ''}${it.className ? ` ${it.className}` : ''}`}
            data-testid={it.testid}
            data-command={it.id}
            disabled={!!it.disabled}
            title={it.tip}
            onClick={() => {
              onDone?.();
              it.onClick?.();
            }}
          >
            <span className="dropdown-icon">{Icon ? <Icon size={16} /> : null}</span>
            <span className="dropdown-label">{it.label}</span>
            {it.checked != null && <span className={`dropdown-check${it.checked ? ' on' : ''}`} aria-hidden="true">{it.checked ? <IconCheck size={14} /> : null}</span>}
            {it.keys && <span className="dropdown-keys">{it.keys}</span>}
          </button>
        );
      })}
    </div>
  );
}

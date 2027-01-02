// The debugger's panels under the code: variables, watches, registers, memory and machine code on
// one side; the call stack, breakpoints, threads and the immediate window on the other.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons.jsx";
import { MEMORY_BYTES } from "./debug/session.js";
import { REGISTER_GROUPS } from "./debug/registers.js";

const Empty = ({ children }) => <div className="debug-empty"><Icon name="info" size={13} /> {children}</div>;

/** A small button of a row or a panel's bar. */
function Mini({ icon, label, ...rest }) {
  return <button type="button" className="mini" title={label} aria-label={label} onPointerDown={(event) => event.preventDefault()} {...rest}><Icon name={icon} size={13} /></button>;
}

/** Text that becomes a field on a double-click or F2. `onSave` resolves to null, or to why not. */
function Editable({ value, changed, editable, label, onSave, children }) {
  const [draft, setDraft] = useState(null);
  const [problem, setProblem] = useState(null);
  const leave = () => {
    setDraft(null);
    setProblem(null);
  };
  const save = async () => {
    if (draft === value) return leave();
    const error = await onSave(draft);
    return error ? setProblem(error) : leave();
  };
  if (draft !== null) {
    return (
      <input
        className={problem ? "text-input debug-input invalid" : "text-input debug-input"}
        data-debug-edit={label}
        autoFocus
        value={draft}
        title={problem ?? undefined}
        aria-label={label}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void save();
          if (event.key === "Escape") leave();
          if (!/^F\d/.test(event.key)) event.stopPropagation();
        }}
        onBlur={leave}
      />
    );
  }
  return (
    <span
      className={changed ? "debug-value changed" : "debug-value"}
      title={value}
      tabIndex={editable ? 0 : undefined}
      onDoubleClick={() => editable && setDraft(value)}
      onKeyDown={(event) => {
        if (editable && event.key === "F2") setDraft(value);
      }}
    >
      {children ?? value}
    </span>
  );
}

/** Variables as a tree of name, value and type. */
function Values({ t, nodes, onToggle, onAssign, onMenu, depth = 0, editName }) {
  return nodes.map((node) => (
    <div key={node.path} role="treeitem" aria-expanded={node.count ? !!node.children : undefined}>
      <div className="debug-row debug-values" data-debug-value={node.name} onContextMenu={(event) => onMenu(event, node)}>
        <span className="debug-name" style={{ paddingLeft: 4 + depth * 14 }}>
          {node.count > 0
            ? <button type="button" className="debug-twist" aria-label={node.name} onClick={() => onToggle(node)}><Icon name={node.children ? "caretDown" : "caretRight"} size={12} /></button>
            : <i className="debug-twist" />}
          {editName && depth === 0 ? editName(node) : <span title={node.name}>{node.name}</span>}
        </span>
        {node.error
          ? <span className="debug-value failed" title={node.error}>{node.error}</span>
          : <Editable value={node.value} changed={node.changed} editable={!!node.variable && !/^(\{|\[\d+\]$)/.test(node.value)} label={node.name} onSave={(text) => onAssign(node, text)} />}
        <span className="debug-type" title={node.type}>{node.type}</span>
      </div>
      {node.children && <Values t={t} nodes={node.children} onToggle={onToggle} onAssign={onAssign} onMenu={onMenu} depth={depth + 1} />}
      {node.more && <button type="button" className="debug-more" style={{ marginLeft: 22 + depth * 14 }} onClick={() => onToggle(node, true)}>{t("debug.more")}</button>}
    </div>
  ));
}

const ValuesHead = ({ t }) => <div className="debug-row debug-values debug-head"><span>{t("debug.name")}</span><span>{t("debug.value")}</span><span>{t("debug.type")}</span></div>;

export function LocalsPanel({ t, state, session, onMenu }) {
  return (
    <div className="debug-list" data-debug-panel="locals" role="tree">
      <ValuesHead t={t} />
      <Values t={t} nodes={state.locals} onToggle={(node, more) => void session()?.toggle(node, more)} onAssign={(node, text) => session()?.assign(node, text)} onMenu={onMenu} />
      {!state.locals.length && <Empty>{t(state.status === "stopped" ? "debug.noLocals" : "debug.whenStopped")}</Empty>}
    </div>
  );
}

export function WatchPanel({ t, state, session, watches, onAdd, onChange, onMenu }) {
  const [text, setText] = useState("");
  // Watches not read yet (the program runs) are shown by their name alone.
  const nodes = watches.map((name) => state?.watches.find((node) => node.name === name) ?? { path: `watch:${name}`, name, value: "", type: "", count: 0 });
  return (
    <div className="debug-list" data-debug-panel="watch" role="tree">
      <ValuesHead t={t} />
      <Values
        t={t}
        nodes={nodes}
        onToggle={(node, more) => void session()?.toggle(node, more)}
        onAssign={(node, value) => session()?.assign(node, value)}
        onMenu={onMenu}
        editName={(node) => (
          <>
            <Editable value={node.name} editable label={node.name} onSave={async (value) => { onChange(node.name, value.trim()); return null; }} />
            <Mini icon="close" label={t("debug.removeWatch")} data-debug-unwatch={node.name} onClick={() => onChange(node.name, "")} />
          </>
        )}
      />
      <form
        className="debug-add"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) onAdd(text.trim());
          setText("");
        }}
      >
        <input className="text-input debug-input" data-debug-watch="" value={text} placeholder={t("debug.addWatch")} aria-label={t("debug.addWatch")} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => !/^F\d/.test(event.key) && event.stopPropagation()} />
      </form>
    </div>
  );
}

export function RegistersPanel({ t, state, session }) {
  const [closed, setClosed] = useState(() => new Set(["segment", "float"]));
  const flip = (group) => setClosed((old) => {
    const next = new Set(old);
    if (!next.delete(group)) next.add(group);
    return next;
  });
  if (!state.registers.length) return <div className="debug-list" data-debug-panel="registers"><Empty>{t("debug.whenStopped")}</Empty></div>;
  return (
    <div className="debug-list" data-debug-panel="registers">
      {REGISTER_GROUPS.map((group) => {
        const list = state.registers.filter((item) => item.group === group);
        if (!list.length) return null;
        return (
          <section key={group}>
            <button type="button" className="debug-group" data-debug-registers={group} aria-expanded={!closed.has(group)} onClick={() => flip(group)}><Icon name={closed.has(group) ? "caretRight" : "caretDown"} size={12} /> {t(`debug.registers.${group}`)}</button>
            {!closed.has(group) && (
              <div className={group === "vector" ? "debug-registers wide" : "debug-registers"}>
                {list.map((item) => (
                  <div className="debug-register" key={item.name} data-debug-register={item.name}>
                    <b>{item.name}</b>
                    <Editable value={item.value} changed={item.changed} editable={group === "general"} label={item.name} onSave={(text) => session()?.assignRegister(item.name, text)} />
                    <span className="debug-type" title={item.text}>{item.text}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

const printable = (byte) => {
  const code = Number.parseInt(byte, 16);
  return code >= 32 && code < 127 ? String.fromCharCode(code) : ".";
};

export function MemoryPanel({ t, state, session }) {
  const { memory } = state;
  const [text, setText] = useState(memory?.expression ?? "$sp");
  const asked = memory?.expression;
  useEffect(() => {
    if (asked) setText(asked);
  }, [asked]);
  const turn = (step) => void session()?.showMemory(memory.expression, memory.offset + step * MEMORY_BYTES);
  return (
    <div className="debug-column" data-debug-panel="memory">
      <form
        className="debug-bar"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) void session()?.showMemory(text.trim());
        }}
      >
        <span>{t("debug.address")}</span>
        <input className={memory?.error ? "text-input debug-input invalid" : "text-input debug-input"} data-debug-address="" value={text} title={memory?.error ?? t("debug.addressTip")} aria-label={t("debug.address")} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => !/^F\d/.test(event.key) && event.stopPropagation()} />
        <Mini icon="caretUp" label={t("debug.memoryBack")} disabled={!memory?.start} onClick={() => turn(-1)} />
        <Mini icon="caretDown" label={t("debug.memoryOn")} disabled={!memory?.start} onClick={() => turn(1)} />
      </form>
      <div className="debug-list debug-code">
        {memory?.start ? Array.from({ length: Math.ceil(memory.bytes.length / 16) }, (_, row) => {
          const bytes = memory.bytes.slice(row * 16, row * 16 + 16);
          return (
            <div className="debug-memory" key={row}>
              <span className="debug-address">{`0x${(BigInt(memory.start) + BigInt(row * 16)).toString(16).padStart(12, "0")}`}</span>
              <span>{bytes.map((byte, index) => <i key={index} className={memory.changed[row * 16 + index] ? "changed" : undefined}>{byte}</i>)}</span>
              <span className="debug-type">{bytes.map(printable).join("")}</span>
            </div>
          );
        }) : <Empty>{memory?.error ?? t("debug.whenStopped")}</Empty>}
      </div>
    </div>
  );
}

export function DisassemblyPanel({ t, state, lineText, onOpen }) {
  const list = useRef(null);
  const code = state.disassembly;
  useLayoutEffect(() => {
    list.current?.querySelector(".current")?.scrollIntoView({ block: "center" });
  }, [code?.pc, code?.func]);
  return (
    <div className="debug-list debug-code" data-debug-panel="disassembly" ref={list}>
      {!code && <Empty>{t("debug.whenStopped")}</Empty>}
      {code?.rows.map((row, index) => (row.source ? (
        <button type="button" className="debug-source" key={index} disabled={!row.source.file} onClick={() => onOpen(row.source.file, row.source.line)}>{row.source.line}: {lineText(row.source.file, row.source.line)}</button>
      ) : (
        <div key={index} className={BigInt(row.address) === BigInt(code.pc) ? "debug-instruction current" : "debug-instruction"}>
          <span className="debug-address">{row.address}</span>
          <span className="debug-type">{row.offset === null ? "" : `+${row.offset}`}</span>
          <span className="debug-type">{row.opcodes}</span>
          <span>{row.text}</span>
        </div>
      )))}
    </div>
  );
}

const where = (file, line) => `${file.split("/").pop()}:${line}`;

export function StackPanel({ t, state, onFrame }) {
  return (
    <div className="debug-list" data-debug-panel="stack">
      {!state.frames.length && <Empty>{t("debug.whenStopped")}</Empty>}
      {state.status === "stopped" && state.frames.map((frame) => (
        <button type="button" key={frame.level} className={frame.level === state.frame ? "debug-frame current" : "debug-frame"} data-debug-frame={frame.level} disabled={!frame.file && frame.level !== state.frame} title={frame.file ?? frame.from ?? ""} onClick={() => onFrame(frame.level)}>
          <Icon name={frame.level === state.frame ? "debugNext" : "blank"} size={12} />
          <span>{frame.func}({frame.args})</span>
          <span className="debug-type">{frame.file ? where(frame.file, frame.line) : frame.from ?? t("debug.external")}</span>
        </button>
      ))}
    </div>
  );
}

export function ThreadsPanel({ t, state, onThread }) {
  return (
    <div className="debug-list" data-debug-panel="threads">
      {!(state.status === "stopped" && state.threads.length) && <Empty>{t("debug.whenStopped")}</Empty>}
      {state.status === "stopped" && state.threads.map((thread) => (
        <button type="button" key={thread.id} className={thread.id === state.thread ? "debug-frame current" : "debug-frame"} data-debug-thread={thread.id} onClick={() => onThread(thread.id)}>
          <Icon name={thread.id === state.thread ? "debugNext" : "blank"} size={12} />
          <span>{thread.id}: {thread.func}</span>
          <span className="debug-type">{thread.name}</span>
        </button>
      ))}
    </div>
  );
}

/** The settings of one breakpoint: when it stops, and what it writes instead of stopping. */
function PointForm({ t, point, onSave, onClose }) {
  const [draft, setDraft] = useState({ condition: point.condition, hits: String(point.hits || ""), log: point.log });
  const field = (name, extra = {}) => (
    <label>
      <span>{t(`debug.point.${name}`)}</span>
      <input className="text-input debug-input" data-debug-point-field={name} value={draft[name]} placeholder={t(`debug.point.${name}Tip`)} onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} {...extra} />
    </label>
  );
  return (
    <form
      className="debug-point-form"
      data-debug-point-form=""
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
        if (!/^F\d/.test(event.key)) event.stopPropagation();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ condition: draft.condition.trim(), hits: Math.max(0, Math.min(1e9, Number.parseInt(draft.hits, 10) || 0)), log: draft.log });
      }}
    >
      {field("condition", { autoFocus: true })}
      {field("hits", { inputMode: "numeric" })}
      {field("log")}
      <div>
        <button type="submit" className="editor-tool" data-debug-point-save=""><Icon name="check" size={14} /><span>{t("dialog.ok")}</span></button>
        <button type="button" className="editor-tool" onClick={onClose}><Icon name="close" size={14} /><span>{t("dialog.cancel")}</span></button>
      </div>
    </form>
  );
}

export function PointsPanel({ t, points, state, lineOf, editing, onEditing, onUpdate, onRemove, onClear, onEnableAll, onAddFunction, onOpen }) {
  const [func, setFunc] = useState("");
  const all = points.length > 0 && points.every((point) => point.enabled);
  return (
    <div className="debug-column" data-debug-panel="points">
      <form
        className="debug-bar"
        onSubmit={(event) => {
          event.preventDefault();
          if (/^[A-Za-z_]\w*$/.test(func.trim())) onAddFunction(func.trim());
          setFunc("");
        }}
      >
        <input className="text-input debug-input" data-debug-function="" value={func} placeholder={t("debug.addFunction")} aria-label={t("debug.addFunction")} onChange={(event) => setFunc(event.target.value)} onKeyDown={(event) => !/^F\d/.test(event.key) && event.stopPropagation()} />
        <Mini icon="pointsOff" label={t(all ? "debug.disableAll" : "debug.enableAll")} data-debug-all="" disabled={!points.length} onClick={() => onEnableAll(!all)} />
        <Mini icon="pointsClear" label={t("debug.clearPoints")} data-debug-clear="" disabled={!points.length} onClick={onClear} />
      </form>
      <div className="debug-list">
        {!points.length && <Empty>{t("debug.noPoints")}</Empty>}
        {points.map((point) => {
          const live = state?.points[point.id];
          const line = lineOf(point);
          const notes = [point.condition && `${t("debug.point.condition")}: ${point.condition}`, point.hits > 1 && `${t("debug.point.hits")}: ${point.hits}`, point.log && `${t("debug.point.log")}: ${point.log}`].filter(Boolean).join(" · ");
          return (
            <div key={point.id} data-debug-point={point.kind === "line" ? `${point.file}:${line}` : point.func ?? point.expr}>
              <div className="debug-point">
                <input type="checkbox" checked={point.enabled} aria-label={t("debug.enabled")} title={t("debug.enabled")} onChange={() => onUpdate(point.id, { enabled: !point.enabled })} />
                <button type="button" className="debug-point-name" disabled={point.kind !== "line"} title={point.file} onClick={() => onOpen(point.file, line)}>{point.kind === "line" ? where(point.file, line) : point.kind === "function" ? `${point.func}()` : t("debug.changes", { expr: point.expr })}</button>
                <span className={live?.error ? "debug-type failed" : "debug-type"} title={live?.error ? t("debug.unbound", { error: live.error }) : notes}>{live?.error ? t("debug.unbound", { error: live.error }) : notes}</span>
                <span className="debug-type">{live && !live.error ? t("debug.times", { count: live.times }) : ""}</span>
                {point.kind === "data" ? <i className="debug-gap" /> : <Mini icon="settings" label={t("debug.pointSettings")} data-debug-point-edit="" onClick={() => onEditing(editing === point.id ? null : point.id)} />}
                <Mini icon="close" label={t("debug.removePoint")} data-debug-point-remove="" onClick={() => onRemove(point.id)} />
              </div>
              {editing === point.id && (
                <PointForm
                  t={t}
                  point={point}
                  onClose={() => onEditing(null)}
                  onSave={(patch) => {
                    onUpdate(point.id, patch);
                    onEditing(null);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ImmediatePanel({ t, state, session }) {
  const [text, setText] = useState("");
  const [past, setPast] = useState({ list: [], at: 0 });
  const list = useRef(null);
  useLayoutEffect(() => {
    list.current.scrollTop = list.current.scrollHeight;
  }, [state.console.length]);
  const recall = (step) => {
    const at = Math.max(0, Math.min(past.list.length, past.at + step));
    setPast({ ...past, at });
    setText(past.list[at] ?? "");
  };
  return (
    <div className="debug-column" data-debug-panel="immediate">
      <div className="debug-list debug-code" ref={list}>
        {!state.console.length && <Empty>{t("debug.immediateTip")}</Empty>}
        {state.console.map((item, index) => <div key={index} className={`debug-say ${item.kind}`}>{item.kind === "error" && item.text === "running" ? t("debug.whenStopped") : item.text}</div>)}
      </div>
      <form
        className="debug-bar"
        onSubmit={(event) => {
          event.preventDefault();
          const value = text.trim();
          if (!value) return;
          setPast(({ list: old }) => ({ list: [...old, value], at: old.length + 1 }));
          setText("");
          void session()?.immediate(value);
        }}
      >
        <input
          className="text-input debug-input"
          data-debug-immediate=""
          value={text}
          placeholder={t("debug.immediateInput")}
          aria-label={t("debug.tab.immediate")}
          spellCheck={false}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp") recall(-1);
            if (event.key === "ArrowDown") recall(1);
            if (!/^F\d/.test(event.key)) event.stopPropagation();
          }}
        />
        <Mini icon="eraser" label={t("debug.clearConsole")} onClick={() => session()?.clearConsole()} />
      </form>
    </div>
  );
}

// The debugger for the window: the breakpoints and watches of the open project, and the session
// while there is one. The program is built and GDB started by App.jsx (host.nativeRun); from
// "debug-ready" on, the session drives it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { host } from "../host.js";
import { fileOfPath, newPoint, readDebug, shiftPoints, sourceOfFile, writeDebug } from "./points.js";
import { DebugSession, initialDebugState } from "./session.js";

/** `projectKey` is the project's file, or null for one not saved yet. `onLog` gets what the session reports. */
export function useDebugger({ projectKey, onLog }) {
  const [state, setState] = useState(null); // the session's state, null without one
  const [own, setOwn] = useState(() => readDebug(projectKey));
  const session = useRef(null);
  const begin = useRef({});
  const latest = useRef({});
  latest.current = { own, projectKey, onLog };

  useEffect(() => {
    setOwn(readDebug(projectKey));
  }, [projectKey]);

  useEffect(() => {
    const offReady = host.on("debug-ready", ({ version }) => {
      const places = { toFile: (path) => fileOfPath(path, version), toSource: (file) => sourceOfFile(file, version) };
      const made = new DebugSession({ send: host.debugSend, places, onChange: (next) => session.current === made && setState(next), onLog: (item) => latest.current.onLog(item) });
      made.version = version;
      session.current = made;
      setState(initialDebugState);
      made.start({ ...begin.current, breakpoints: latest.current.own.points, watches: latest.current.own.watches }).catch((error) => {
        latest.current.onLog({ kind: "error", text: error.message });
        void host.nativeStop();
      });
    });
    const offLine = host.on("debug-line", (line) => session.current?.receive(line));
    const offExit = host.on("native-exit", () => {
      const ended = session.current;
      session.current = null;
      ended?.closed();
      begin.current = {};
      setState(null);
      setOwn((value) => (value.points.some((point) => point.kind === "data") ? { ...value, points: value.points.filter((point) => point.kind !== "data") } : value));
    });
    return () => {
      offReady();
      offLine();
      offExit();
    };
  }, []);

  /** Changes the breakpoints or watches: stored, and told to the session. */
  const change = useCallback((next) => {
    const { own: old, projectKey: key } = latest.current;
    const value = { ...old, ...next(old) };
    if (value.points === old.points && value.watches === old.watches) return;
    latest.current.own = value;
    setOwn(value);
    writeDebug(key, value);
    if (value.points !== old.points) void session.current?.setBreakpoints(value.points);
    if (value.watches !== old.watches) void session.current?.setWatches(value.watches);
  }, []);

  const actions = useMemo(() => {
    const points = (next) => change((old) => ({ points: next(old.points) }));
    /** Where a breakpoint is shown: where GDB put it, once it has. */
    const lineOf = (point) => session.current?.state.points[point.id]?.line ?? point.line;
    return {
      session: () => session.current,
      /** What the next start of the debugger does: { entry } or { to: { file, line } }. */
      prepare: (options) => {
        begin.current = options;
      },
      lineOf,
      toggle: (file, line) => points((list) => {
        const rest = list.filter((point) => !(point.kind === "line" && point.file === file && lineOf(point) === line));
        return rest.length < list.length ? rest : [...list, newPoint({ file, line })];
      }),
      /** The breakpoint on a line, made when there is none; its id. */
      ensure: (file, line) => {
        const found = latest.current.own.points.find((point) => point.kind === "line" && point.file === file && lineOf(point) === line);
        if (found) return found.id;
        const made = newPoint({ file, line });
        points((list) => [...list, made]);
        return made.id;
      },
      addFunction: (func) => points((list) => (list.some((point) => point.func === func) ? list : [...list, newPoint({ kind: "function", func })])),
      addData: (expr) => points((list) => (list.some((point) => point.expr === expr) ? list : [...list, newPoint({ kind: "data", expr })])),
      update: (id, patch) => points((list) => list.map((point) => (point.id === id ? { ...point, ...patch } : point))),
      remove: (id) => points((list) => list.filter((point) => point.id !== id)),
      clear: () => points((list) => (list.length ? [] : list)),
      enableAll: (enabled) => points((list) => (list.every((point) => point.enabled === enabled) ? list : list.map((point) => ({ ...point, enabled })))),
      shift: (file, move) => points((list) => shiftPoints(list, file, move)),
      renameFile: (from, to) => points((list) => list.map((point) => (point.file === from ? { ...point, file: to } : point))),
      removeFile: (file) => points((list) => (list.some((point) => point.file === file) ? list.filter((point) => point.file !== file) : list)),
      watch: (expression) => change((old) => ({ watches: old.watches.includes(expression) ? old.watches : [...old.watches, expression] })),
      rewatch: (from, to) => change((old) => ({ watches: [...new Set(old.watches.map((item) => (item === from ? to : item)).filter(Boolean))] })),
      /** A project saved for the first time, or under a new name, keeps its breakpoints there. */
      keepFor: (key) => writeDebug(key, latest.current.own),
    };
  }, [change]);

  return { state, active: state !== null, points: own.points, watches: own.watches, version: session.current?.version ?? null, ...actions };
}

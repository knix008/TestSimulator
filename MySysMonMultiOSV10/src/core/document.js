import { DEFAULT_BOARD, cloneBoard, sanitizeBoard } from "./settings.js";
import { findMetric } from "../monitor/metrics.js";
import { createHistory } from "../monitor/service.js";

let seq = 1;

export function uid(prefix = "id") {
  seq += 1;
  return `${prefix}-${seq.toString(36)}`;
}

export function createBoard(partial = {}) {
  return sanitizeBoard({ ...cloneBoard(DEFAULT_BOARD), ...partial });
}

/**
 * A tab watches one board. `data` is the newest snapshot, `history` the
 * points gathered since the tab opened, `processes` the last process list.
 */
export function createTab(board) {
  return {
    id: uid("tab"),
    board: createBoard(board),
    properties: { label: "", favorite: false },
    selectedMetric: "",
    data: null,
    history: createHistory(),
    processes: null,
    error: "",
  };
}

export function createDocument(board) {
  return {
    format: "mysysmon",
    formatVersion: 1,
    filePath: "",
    dirty: false,
    activeIndex: 0,
    tabs: [createTab(board)],
  };
}

/** The board with `id` added at the end; unchanged when it is unknown or already there. */
export function withMetric(board, id) {
  if (!findMetric(id) || (board.metrics || []).includes(id)) return board;
  return { ...board, metrics: [...(board.metrics || []), id], activeMetric: board.activeMetric || id };
}

export function withoutMetric(board, id) {
  const metrics = (board.metrics || []).filter((entry) => entry !== id);
  const activeMetric = metrics.includes(board.activeMetric) ? board.activeMetric : metrics[0] || "";
  return { ...board, metrics, activeMetric };
}

/** What "Save current values" writes: the snapshot and the history of one tab. */
export function serializeSnapshot(tab) {
  return JSON.stringify(
    {
      format: "mysysmon-snapshot",
      formatVersion: 1,
      savedAt: new Date().toISOString(),
      board: tab?.board || null,
      snapshot: tab?.data ? { ...tab.data, history: undefined } : null,
      history: tab?.history || null,
      processes: tab?.processes || null,
    },
    null,
    2,
  );
}

export function suggestedSnapshotName(tab, now = new Date()) {
  const host = String(tab?.data?.info?.hostName || "mysysmon").replace(/[\\/:*?"<>|\s]+/g, "-");
  const pad = (n) => String(n).padStart(2, "0");
  return `${host}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

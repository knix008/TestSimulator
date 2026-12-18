import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from './i18n';
import { Brand, ResizeGrip, startDragByHand, WindowControls } from './components/TitleBar';
import InfoPanel from './components/InfoPanel';
import Tooltip from './components/Tooltip';
import Toasts from './components/Toasts';
import ContextMenu from './components/ContextMenu';
import FileTable from './components/FileTable';
import StartScreen from './components/StartScreen';
import { ArchiveTree, DiskTree, DriveBar } from './components/FolderTree';
import { ThemeMenuList } from './components/ThemeMenu';
import CreateDialog from './components/dialogs/CreateDialog';
import { CompareDialog, CompareResult, EntryHashDialog, FindDialog, KeysDialog, ReportDialog, UpdateDialog } from './components/dialogs/MoreDialogs';
import { MenuBar, MenuItems } from './components/MenuBar';
import BottomPanel, { BottomRail } from './components/BottomPanel';
import { listingReport } from './lib/report';
import buildInfo from './build-info.json';
import {
  BenchmarkDialog, ConfirmDialog, ConflictDialog, CustomThemeDialog, CreateResult, ErrorDialog, ExtractDialog, ExtractResult, HashDialog, InfoDialog,
  JoinDialog, PasswordDialog, PreviewContent, PreviewDialog, ProgressDialog, PromptDialog, RepairResult, SplitDialog, SplitResult, TestResult,
} from './components/dialogs/Dialogs';
import {
  IconArchive, IconBack, IconChevron, IconClose2, IconComment, IconConvert, IconCopy, IconDownload, IconEye, IconExternal, IconFile, IconFilePlus, IconFolderOpen,
  IconFolderPlus, IconFlagKR, IconFlagUK, IconGauge, IconHash, IconInfo, IconJoin, IconPack, IconRefresh, IconRepair, IconSelectAll, IconSettings, IconSplit,
  IconTest, IconWrench, IconTrash, IconX, IconUnpack, IconEdit, IconHelp, IconPalette, IconHome, IconPanelLeft, IconPanelRight, IconArrowLeft, IconArrowRight, IconCollapseLeftPanel, IconCollapseRightPanel, IconExpandLeftPanel, IconExpandRightPanel,
  IconSearch, IconCompare, IconSync, IconReport, IconPanelBottom, IconExit, IconInvert, IconSelectNone, IconFingerprint, IconKeyboard, IconStar, IconClockBack,
  IconPlaces, IconLock, IconGlobe, IconLog, IconFilter, IconFolder,
} from './components/Icons';
import { baseName, closeThisWindow, dirName, downloadBytes, EngineError, invoke, isDesktop, joinPath, pickFiles, pickFolder, pickSave, run, webAddFile, webFetch, webRemove } from './lib/host';
import { otherBackground } from './lib/background';
import { DEFAULT_SETTINGS, loadSettings, mirrorToDisk, pushRecent, saveSettings, toggleFavorite } from './lib/settings';
import { archiveStem, errorKey, fileIconFor, FORMATS, formatSize, looksLikeArchive, suggestName, deleteSourcesProblem } from './lib/format';
import { buildTree, filterItems, findNode, nextSelection, parentPath, searchAll, sortItems } from './lib/tree';
import { ALL_THEME_IDS, applyCustomTheme, loadCustomTheme, nextThemeId, preferredThemeForMode, rememberThemePref, saveCustomTheme, systemThemeMode } from './lib/themes';

const THEME_IDS = ALL_THEME_IDS;
// The left and right panels start equally wide; each keeps the width it is dragged to.
const PANEL_DEFAULT = 240;
const SIDE_DEFAULT = PANEL_DEFAULT;
const INFO_DEFAULT = PANEL_DEFAULT;
const BOTTOM_DEFAULT = 190;
const LOG_LIMIT = 500;
const MenuFlagUK = () => <IconFlagUK width={18} />;
const MenuFlagKR = () => <IconFlagKR width={18} />;

// One decimal for quick operations, none for long ones.
const seconds10 = (began) => (performance.now() - began < 10000 ? 1 : 0);
const flag = (key, fallback) => {
  const v = localStorage.getItem(key);
  return v == null ? fallback : v === '1';
};

function initialTheme() {
  const s = localStorage.getItem('zm-theme');
  if (localStorage.getItem('zm-theme-auto') === '1' || !s) return preferredThemeForMode(systemThemeMode());
  return THEME_IDS.includes(s) ? s : 'dark';
}

let webSeq = 0;

export default function App() {
  const { t } = useTranslation();

  // ── Preferences ─────────────────────────────────────────────────────────────────────────────
  // A different start screen background at every start, when asked for.
  const [settings, setSettingsState] = useState(() => {
    const s = loadSettings();
    if (!s.startBgRandom) return s;
    const next = { ...s, startBg: otherBackground(s.startBg) };
    saveSettings(next);
    return next;
  });
  const setSettings = useCallback((update) => {
    setSettingsState((s) => {
      const next = typeof update === 'function' ? update(s) : { ...s, ...update };
      saveSettings(next);
      return next;
    });
  }, []);
  const [theme, setTheme] = useState(initialTheme);
  const [themeAuto, setThemeAuto] = useState(() => localStorage.getItem('zm-theme-auto') === '1' || !localStorage.getItem('zm-theme'));
  const [lang, setLang] = useState(i18n.language);
  const [sideWidth, setSideWidth] = useState(() => Number(localStorage.getItem('zm-side-width')) || SIDE_DEFAULT);
  const [infoWidth, setInfoWidth] = useState(() => Number(localStorage.getItem('zm-info-width')) || INFO_DEFAULT);
  const [leftOpen, setLeftOpen] = useState(() => flag('zm-left-open', true));
  const [rightOpen, setRightOpen] = useState(() => flag('zm-right-open', true));
  const [bottomOpen, setBottomOpen] = useState(() => flag('zm-bottom-open', false));
  const [bottomHeight, setBottomHeight] = useState(() => Number(localStorage.getItem('zm-bottom-height')) || BOTTOM_DEFAULT);
  const [bottomTab, setBottomTab] = useState('log');
  const [leftTab, setLeftTab] = useState(() => localStorage.getItem('zm-left-tab') || 'folders');
  const [log, setLog] = useState([]); // what has been done this session: { id, time, type, text, detail }
  const [findResult, setFindResult] = useState(null);
  const [rightTab, setRightTab] = useState('details');
  const [paneError, setPaneError] = useState(null);
  const [picked, setPicked] = useState({ path: null, info: null, locked: false });
  const [tabs, setTabs] = useState([]); // one per open archive: { path, archive, cwd }
  const [tabOverflow, setTabOverflow] = useState({ left: false, right: false });
  const tabsRef = useRef(null);
  const [appInfo, setAppInfo] = useState(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
  }, [theme, lang]);

  useEffect(() => {
    // While a number is being typed it passes through values like 1 and 15: never shrink to those.
    const scale = Number(settings.uiScale);
    document.documentElement.style.zoom = String((scale >= 80 && scale <= 150 ? scale : 100) / 100);
  }, [settings.uiScale]);

  useEffect(() => {
    if (isDesktop) invoke('app_info').then(setAppInfo).catch(() => {});
    if (!themeAuto) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const on = () => setTheme(preferredThemeForMode(systemThemeMode()));
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [themeAuto]);

  const customizeRef = useRef(() => {});

  // The settings window talks to this one through storage events.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === 'zm-settings' && e.newValue) setSettingsState(loadSettings());
      else if (e.key === 'zm-custom-theme') applyCustomTheme(loadCustomTheme());
      else if (e.key === 'zm-theme-action' && e.newValue) customizeRef.current();
      else if (e.key === 'zm-theme-auto' && e.newValue === '1') {
        setThemeAuto(true);
        setTheme(preferredThemeForMode(systemThemeMode()));
      }
      else if (e.key === 'zm-theme' && THEME_IDS.includes(e.newValue)) {
        setTheme(e.newValue);
        setThemeAuto(localStorage.getItem('zm-theme-auto') === '1');
      } else if (e.key === 'zm-lang' && e.newValue) {
        i18n.changeLanguage(e.newValue);
        setLang(e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const pickTheme = (id) => {
    setTheme(id);
    setThemeAuto(false);
    localStorage.setItem('zm-theme', id);
    localStorage.setItem('zm-theme-auto', '0');
    rememberThemePref(id);
    setOpenMenu(null);
    mirrorToDisk();
  };
  const pickAutoTheme = () => {
    setThemeAuto(true);
    localStorage.setItem('zm-theme-auto', '1');
    setTheme(preferredThemeForMode(systemThemeMode()));
    setOpenMenu(null);
    mirrorToDisk();
  };
  const toggleLang = () => {
    const next = lang === 'ko' ? 'en' : 'ko';
    i18n.changeLanguage(next);
    localStorage.setItem('zm-lang', next);
    setLang(next);
    mirrorToDisk();
  };

  // ── What is on screen ───────────────────────────────────────────────────────────────────────
  const [archive, setArchive] = useState(null); // { info, password, encoding }
  // The desktop's start screen: undecided until we know whether we were started on a file.
  const [start, setStart] = useState(null);
  const [cwd, setCwd] = useState(''); // inside the archive
  const [folder, setFolder] = useState(null); // on disk (desktop)
  const [folderItems, setFolderItems] = useState([]);
  const [webItems, setWebItems] = useState([]); // the web build's list of files to compress
  const [selected, setSelected] = useState(() => new Set());
  const anchor = useRef(null);
  const [sort, setSort] = useState({ key: 'name', descending: false });
  const [filter, setFilter] = useState('');
  const [openMenu, setOpenMenu] = useState(null);
  const [menu, setMenu] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [job, setJob] = useState(null);
  const [dragging, setDragging] = useState(false);
  const filterRef = useRef(null);
  const toolbarRef = useRef(null);
  const titleRef = useRef(null);
  const fileInput = useRef(null);
  const folderInput = useRef(null);
  const webPick = useRef(null);
  const tableRef = useRef(null);

  const addLog = useCallback((type, text, detail) => {
    setLog((l) => [...l.slice(-(LOG_LIMIT - 1)), { id: Date.now() + Math.random(), time: Date.now(), type, text, detail }]);
  }, []);

  const toast = useCallback((type, title, message) => {
    const id = Date.now() + Math.random();
    addLog(type, title, message);
    setToasts((list) => [...list, { id, type, title, message }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), 3600);
  }, [addLog]);

  const showError = useCallback((e) => {
    if (e?.code === 'cancelled') {
      toast('info', t('toast.cancelled'));
      return;
    }
    addLog('error', t(errorKey(e?.code ?? 'io', e?.detail)), e?.detail ?? String(e?.message ?? e));
    setDialog({ type: 'error', code: e?.code ?? 'io', detail: e?.detail ?? String(e?.message ?? e), stack: e?.code ? undefined : e?.stack });
  }, [t, toast, addLog]);

  // Runs an engine operation behind the progress window.
  // Every finished operation goes into the log in the bottom panel, with what it worked on and how long it took.
  const runJob = useCallback((op, options) => {
    const began = performance.now();
    const handle = run(op, options, (done, total, name) => setJob((j) => (j && j.op === op ? { ...j, done, total, name } : j)));
    const shown = { op, done: 0, total: 0, name: '', cancel: handle.cancel, cancelling: false };
    setJob(shown);
    const target = options?.path ?? options?.output ?? options?.left ?? options?.paths?.[0] ?? '';
    return handle.promise.then((value) => {
      const seconds = ((performance.now() - began) / 1000).toFixed(seconds10(began));
      addLog('success', `${t(`logop.${op}`, { defaultValue: op })}${target ? `: ${baseName(String(target))}` : ''}`, `${seconds} s`);
      return value;
    }).finally(() => setJob(null));
  }, [t, addLog]);

  const askPassword = useCallback((wrong) => new Promise((resolve) => {
    setDialog({
      type: 'password',
      wrong,
      onSubmit: (value) => {
        setDialog(null);
        resolve(value);
      },
      onCancel: () => {
        setDialog(null);
        resolve(null);
      },
    });
  }), []);

  // Runs something that may need the archive's password, asking until it works or the user stops.
  const withPassword = useCallback(async (password, attempt) => {
    let current = password ?? null;
    let wrong = false;
    for (;;) {
      try {
        return { value: await attempt(current ?? undefined), password: current };
      } catch (e) {
        if (e.code !== 'password_required' && e.code !== 'wrong_password') throw e;
        wrong = e.code === 'wrong_password';
        const answer = await askPassword(wrong);
        if (answer == null) throw new EngineError('cancelled');
        current = answer;
      }
    }
  }, [askPassword]);

  const encodingOf = useCallback((enc) => (enc && enc !== 'auto' ? enc : undefined), []);

  // ── Folder browsing (desktop) ───────────────────────────────────────────────────────────────
  // Bumped when files on disk may have changed, so the tree reads its open folders again.
  const [treeVersion, setTreeVersion] = useState(0);
  const openFolder = useCallback(async (path, { quiet } = {}) => {
    // A drive letter as the system writes it, so the folder is found in the tree ("c:\\x" → "C:\\x").
    path = path.replace(/^([a-z]):/, (m, d) => `${d.toUpperCase()}:`);
    try {
      const items = await invoke('list_dir', { path });
      if (!quiet) setStart(false);
      setFolder(path);
      // Going to a folder reads the tree's open folders again: what was made since then shows.
      setTreeVersion((v) => v + 1);
      setFolderItems(items);
      setSelected(new Set());
      setFilter('');
    } catch (e) {
      showError(e);
    }
  }, [t, toast]);

  const refreshFolder = useCallback(async () => {
    if (!isDesktop || !folder) return;
    setTreeVersion((v) => v + 1);
    try {
      setFolderItems(await invoke('list_dir', { path: folder }));
    } catch { /* it may have gone away */ }
  }, [folder]);

  useEffect(() => {
    if (!isDesktop) return;
    invoke('fs_roots').then((roots) => {
      const home = roots.find((r) => r.kind === 'home') ?? roots[0];
      if (home) openFolder(home.path, { quiet: true });
    }).catch(() => {});
  }, [openFolder]);

  // The desktop test drives navigation without depending on what this machine's folders hold.
  useEffect(() => {
    if (appInfo?.test) window.__zmOpenFolder = openFolder;
  }, [appInfo, openFolder]);

  // ── Opening an archive ──────────────────────────────────────────────────────────────────────
  const openArchive = useCallback(async (path, opts = {}) => {
    const encoding = opts.encoding ?? settings.encoding;
    try {
      const { value: info, password } = await withPassword(opts.password, (pw) => runJob('list', { path, password: pw, encoding: encodingOf(encoding) }));
      setArchive({ info, password, encoding });
      setStart(false);
      setCwd(opts.keepCwd ? opts.keepCwd : '');
      setSelected(new Set());
      setFilter('');
      setDialog(null);
      if (isDesktop) setSettings((s) => ({ ...s, recent: pushRecent(s.recent, path) }));
      return info;
    } catch (e) {
      showError(e);
      return null;
    }
  }, [encodingOf, runJob, setSettings, settings.encoding, showError, withPassword]);

  const reopen = useCallback((password, keepCwd) => openArchive(archive.info.path, { password, keepCwd, encoding: archive.encoding }), [archive, openArchive]);

  // Tabs: the one on screen lives in `archive` and `cwd`, and each change is copied to its tab.
  useEffect(() => {
    if (!archive) return;
    const path = archive.info.path;
    setTabs((list) => {
      const entry = { path, archive, cwd };
      const at = list.findIndex((x) => x.path === path);
      if (at < 0) return [...list, entry];
      const next = [...list];
      next[at] = entry;
      return next;
    });
  }, [archive, cwd]);

  const selectTab = useCallback((path) => {
    const tab = path ? tabs.find((x) => x.path === path) : null;
    setArchive(tab ? tab.archive : null);
    setCwd(tab ? tab.cwd : '');
    setSelected(new Set());
    setFilter('');
    setStart((v) => (v === null ? v : false));
  }, [tabs]);

  const closeTab = useCallback((path) => {
    const at = tabs.findIndex((x) => x.path === path);
    const rest = tabs.filter((x) => x.path !== path);
    setTabs(rest);
    if (!isDesktop) {
      const dir = dirName(path);
      if (!rest.some((x) => dirName(x.path) === dir)) webRemove(dir);
    }
    if (archive?.info.path === path) {
      // Its neighbour takes over, as tabs do; with none left, the file list.
      const next = rest[Math.min(at, rest.length - 1)] ?? null;
      setArchive(next ? next.archive : null);
      setCwd(next ? next.cwd : '');
      setSelected(new Set());
      setFilter('');
    }
  }, [archive, tabs]);

  const closeArchive = useCallback(() => {
    if (archive) closeTab(archive.info.path);
  }, [archive, closeTab]);

  const measureTabs = useCallback(() => {
    const el = tabsRef.current;
    if (!el) return;
    const left = el.scrollLeft > 0;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setTabOverflow((o) => (o.left === left && o.right === right ? o : { left, right }));
  }, []);

  const scrollTabs = (direction) => {
    const el = tabsRef.current;
    if (el) el.scrollBy({ left: direction * Math.max(160, el.clientWidth * 0.6) });
  };

  // The strip's room changes with the tabs, the panels and the window.
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return undefined;
    measureTabs();
    const watcher = new ResizeObserver(measureTabs);
    watcher.observe(el);
    return () => watcher.disconnect();
  });

  // The tab on screen is never scrolled out of sight.
  useEffect(() => {
    const el = tabsRef.current?.querySelector('.ztab.on');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    measureTabs();
  }, [archive?.info.path, tabs.length, measureTabs]);

  // ── Files arriving in the web build ─────────────────────────────────────────────────────────
  const stageWebFiles = useCallback((files) => {
    webSeq += 1;
    const base = `/in/${webSeq}`;
    const tops = new Map();
    for (const file of files) {
      const rel = file.webkitRelativePath || file.name;
      const path = `${base}/${rel}`;
      webAddFile(path, file);
      const top = rel.split('/')[0];
      const isDir = rel.includes('/');
      const current = tops.get(top) ?? { key: `${base}/${top}`, path: `${base}/${top}`, name: top, label: top, isDir, size: 0, mtime: Math.floor(file.lastModified / 1000) };
      current.size += file.size;
      tops.set(top, current);
    }
    return [...tops.values()];
  }, []);

  const pickWeb = useCallback((kind, then) => {
    webPick.current = then;
    (kind === 'folder' ? folderInput : fileInput).current.click();
  }, []);

  const onWebFiles = useCallback((e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const then = webPick.current;
    webPick.current = null;
    const items = stageWebFiles(files);
    if (then) then(items);
    else setWebItems((list) => [...list, ...items]);
  }, [stageWebFiles]);

  // Files dropped or chosen in the web build: an archive opens (with every part of its set),
  // anything else joins the list.
  const receiveWebFiles = useCallback((files) => {
    const archives = files.filter((f) => looksLikeArchive(f.name));
    if (archives.length && archives.length === files.length) {
      const items = stageWebFiles(files);
      const stems = new Set(files.map((f) => archiveStem(f.name)));
      if (stems.size === 1) {
        const first = [...items].sort((a, b) => a.name.localeCompare(b.name))[0];
        openArchive(first.path);
        return;
      }
      setWebItems((list) => [...list, ...items]);
      return;
    }
    setWebItems((list) => [...list, ...stageWebFiles(files)]);
  }, [openArchive, stageWebFiles]);

  // ── Drag and drop ───────────────────────────────────────────────────────────────────────────
  const receivePaths = useCallback(async (paths) => {
    if (!paths.length) return;
    if (paths.length === 1 && looksLikeArchive(baseName(paths[0]))) {
      openArchive(paths[0]);
      return;
    }
    const info = await invoke('path_info', { paths });
    const items = info.filter(Boolean).map((i) => ({ path: i.path, label: i.name, isDir: i.isDir }));
    if (items.length) openCreateRef.current(items);
  }, [openArchive]);

  const openCreateRef = useRef(() => {});
  const shellRef = useRef(() => {});

  useEffect(() => {
    if (!isDesktop) return undefined;
    let off = () => {};
    let dead = false;
    (async () => {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      const un = await getCurrentWebview().onDragDropEvent((e) => {
        const kind = e.payload.type;
        if (kind === 'enter' || kind === 'over') setDragging(true);
        else if (kind === 'leave') setDragging(false);
        else if (kind === 'drop') {
          setDragging(false);
          receivePaths(e.payload.paths ?? []);
        }
      });
      if (dead) un();
      else off = un;
    })().catch(() => {});
    return () => {
      dead = true;
      off();
    };
  }, [receivePaths]);

  const webDropHandlers = isDesktop ? {} : {
    onDragOver: (e) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e) => {
      if (e.target === e.currentTarget) setDragging(false);
    },
    onDrop: async (e) => {
      e.preventDefault();
      setDragging(false);
      const files = await droppedFiles(e.dataTransfer);
      if (files.length) receiveWebFiles(files);
    },
  };

  // Launch arguments, and files macOS hands over later.
  useEffect(() => {
    if (!isDesktop) return undefined;
    // Started on a file: straight to it. Otherwise the start screen.
    Promise.all([invoke('take_launch_files'), invoke('take_shell_request')]).then(([paths, shell]) => {
      setStart(paths.length === 0 && !shell && loadSettings().showStart !== false);
      if (paths.length) receivePaths(paths);
      if (shell) shellRef.current(shell);
    }).catch(() => setStart(loadSettings().showStart !== false));
    let off = () => {};
    let dead = false;
    import('@tauri-apps/api/event').then(({ listen }) => listen('open-files', (e) => receivePaths(e.payload))).then((un) => {
      if (dead) un();
      else off = un;
    }).catch(() => {});
    return () => {
      dead = true;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── What the table shows ────────────────────────────────────────────────────────────────────
  const tree = useMemo(() => (archive ? buildTree(archive.info.entries) : null), [archive]);
  const searching = !!archive && !!filter.trim();
  const rows = useMemo(() => {
    let items;
    if (archive) {
      if (searching) {
        items = searchAll(tree, filter);
      } else {
        const node = findNode(tree, cwd) ?? tree;
        items = [...node.children.values()];
      }
      items = items.map((n) => ({ ...n, key: n.path }));
    } else if (isDesktop) {
      items = folderItems
        .filter((i) => settings.showHidden || !i.name.startsWith('.'))
        .map((i) => ({ ...i, key: i.path }));
      items = filterItems(items, filter);
    } else {
      items = filterItems(webItems, filter);
    }
    return sortItems(items, sort.key, sort.descending);
  }, [archive, cwd, filter, folderItems, searching, settings.showHidden, sort, tree, webItems]);
  const orderedKeys = useMemo(() => rows.map((r) => r.key), [rows]);
  const selectedRows = useMemo(() => rows.filter((r) => selected.has(r.key)), [rows, selected]);
  const empty = !archive && !isDesktop && !webItems.length;
  const showStart = start === true || (!isDesktop && empty && !tabs.length && !archive);
  const undecided = isDesktop && start === null && !archive;
  // Nothing behind the start screen to go back to: the web build before anything has been added.
  const startLocked = !isDesktop && empty && !tabs.length && !archive;
  useEffect(() => {
    if (isDesktop && !undecided) invoke('window_ready').catch(() => {});
  }, [undecided]);
  const hasLeft = !showStart && !undecided && (!!archive || isDesktop);
  const hasRight = !showStart && !undecided;


  const readOnly = !!archive?.info.readOnly;

  // A single archive selected in the list: the right panel shows what is in it. Quietly, with no
  // progress window, and whatever was running for the last selection is dropped.
  const pickedPath = !archive && rightOpen && selectedRows.length === 1 && !selectedRows[0].isDir && looksLikeArchive(selectedRows[0].name) ? selectedRows[0].path : null;
  useEffect(() => {
    if (!pickedPath) {
      setPicked({ path: null, info: null, locked: false });
      return undefined;
    }
    let live = true;
    const timer = setTimeout(() => {
      const job = run('list', { path: pickedPath, encoding: settings.encoding !== 'auto' ? settings.encoding : undefined });
      job.promise.then((info) => {
        if (live) setPicked({ path: pickedPath, info, locked: false });
      }).catch((e) => {
        if (live) setPicked({ path: pickedPath, info: null, locked: e.code === 'password_required' || e.code === 'wrong_password' });
      });
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pickedPath, settings.encoding]);

  const onRowClick = (e, item) => {
    const r = nextSelection(selected, orderedKeys, item.key, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, anchor: anchor.current });
    anchor.current = r.anchor;
    setSelected(r.selected);
  };

  const showPreview = useCallback((item) => {
    setDialog({ type: 'preview', entry: { path: item.path, name: item.name, size: item.size } });
  }, []);

  const onRowOpen = (item) => {
    if (archive) {
      if (item.isDir) {
        setFilter('');
        setCwd(item.path);
        setSelected(new Set());
      } else showPreview(item);
    } else if (isDesktop) {
      if (item.isDir) openFolder(item.path);
      else openArchive(item.path);
    }
  };

  const goUp = useCallback(() => {
    if (archive) {
      if (cwd) {
        setCwd(parentPath(cwd));
        setSelected(new Set());
      }
    } else if (isDesktop && folder) {
      const parent = dirName(folder);
      if (parent && parent !== folder) openFolder(parent);
    }
  }, [archive, cwd, folder, openFolder]);

  // ── Compress ────────────────────────────────────────────────────────────────────────────────
  const blankForm = useCallback((sources, output) => ({
    sources,
    output,
    format: settings.format,
    method: FORMATS[settings.format]?.methods[0] ?? '',
    level: Number(settings.level),
    split: settings.split,
    splitText: settings.splitText,
    splitUnit: settings.splitUnit,
    zipStyle: settings.zipStyle,
    password: '',
    confirm: '',
    cipher: settings.cipher,
    encryptNames: false,
    solid: !!settings.solid,
    recovery: 0,
    rarVersion: 'rar5',
    comment: '',
    rootFolder: '',
    exclude: '',
    include: '',
    newerThan: '',
    olderThan: '',
    pathMode: 'relative',
    testAfter: !!settings.testAfter,
    smartStore: settings.smartStore,
    sfx: false,
    appProgram: '',
    appName: '',
    appIcon: '',
    appArch: '',
  }), [settings]);

  const openCreate = useCallback((sources = [], mode = 'create') => {
    const dir = isDesktop ? (sources[0] ? dirName(sources[0].path) : folder ?? '') : '/out';
    const stem = suggestName(sources.map((s) => s.label ?? baseName(s.path)));
    const ext = FORMATS[settings.format]?.ext ?? 'zip';
    setDialog({ type: 'create', mode, initial: blankForm(sources, joinPath(dir, `${stem}.${ext}`)) });
  }, [blankForm, folder, settings.format]);
  openCreateRef.current = openCreate;

  const sourcesFromSelection = useCallback(() => {
    if (archive) return [];
    // The web build's list exists to be compressed: with nothing selected, it means all of it.
    const list = selectedRows.length ? selectedRows : isDesktop ? [] : webItems;
    return list.map((r) => ({ path: r.path, label: r.name, isDir: r.isDir }));
  }, [archive, selectedRows, webItems]);

  // Sources go to the trash only once the new archive has been read back whole.
  const removeSources = async (form, report, opts) => {
    if (!isDesktop || !form.deleteSources || form.convert || deleteSourcesProblem(form)) return null;
    try {
      const check = await runJob('test', { path: report.volumes[report.volumes.length - 1].path, password: opts.password, encoding: encodingOf(settings.encoding) });
      if (!check.ok) return { state: 'kept' };
      await invoke('trash_paths', { paths: form.sources.map((s) => s.path) });
      return { state: 'done', count: form.sources.length };
    } catch (e) {
      return { state: 'kept', detail: e?.code ?? String(e) };
    }
  };

  const submitCreate = async (form, options, overwrite = false) => {
    const opts = { ...options, overwrite };
    setDialog(null);
    try {
      const report = await runJob('create', opts);
      // Read back whole when asked: the last part holds the directory, so testing it tests the set.
      let tested = null;
      if (form.testAfter) {
        try {
          const check = await runJob('test', { path: report.volumes[report.volumes.length - 1].path, password: opts.password, encoding: encodingOf(settings.encoding) });
          tested = { ok: check.ok, failed: check.failed.length };
        } catch (e) {
          tested = { ok: false, failed: 1, detail: e?.code ?? String(e) };
        }
      }
      const sourcesRemoved = await removeSources(form, report, opts);
      if (isDesktop) refreshFolder();
      setDialog({ type: 'createResult', report: { ...report, sourcesRemoved, tested } });
    } catch (e) {
      if (e.code === 'exists') {
        setDialog({
          type: 'confirm',
          title: t('confirm.overwriteTitle'),
          body: t('confirm.overwriteBody', { name: baseName(e.detail || options.output) }),
          onYes: () => submitCreate(form, options, true),
          onNo: () => setDialog({ type: 'create', mode: form.convert ? 'convert' : 'create', initial: form }),
        });
        return;
      }
      showError(e);
    }
  };

  // ── Extract ─────────────────────────────────────────────────────────────────────────────────
  const destFor = useCallback((archivePath) => {
    const stem = archiveStem(baseName(archivePath));
    if (!isDesktop) return `/out/x${(webSeq += 1)}`;
    return settings.extractSubfolder ? joinPath(dirName(archivePath), stem) : dirName(archivePath);
  }, [settings.extractSubfolder]);

  const openExtract = useCallback((paths, entries) => {
    const first = paths[0];
    setDialog({
      type: 'extract',
      paths,
      selectionCount: entries?.length ?? 0,
      initial: {
        dest: destFor(first),
        scope: entries?.length ? 'selected' : 'all',
        overwrite: settings.overwrite,
        flatten: false,
        keepBroken: !!settings.keepBroken,
        openAfter: settings.openAfterExtract,
        dropRoot: settings.dropRoot !== false,
        entries: entries ?? [],
      },
    });
  }, [destFor, settings.dropRoot, settings.keepBroken, settings.openAfterExtract, settings.overwrite]);

  const runExtract = useCallback(async (paths, form, knownPassword) => {
    setDialog(null);
    const encoding = archive?.encoding ?? settings.encoding;
    const selection = form.scope === 'selected' ? form.entries : [];
    const strip = form.scope === 'selected' && archive && cwd ? cwd : undefined;
    let total = null;
    let password = knownPassword;
    try {
      for (const path of paths) {
        const dest = paths.length > 1 ? joinPath(form.dest, archiveStem(baseName(path))) : form.dest;
        const base = {
          path,
          dest,
          selection,
          stripPrefix: strip,
          flatten: form.flatten,
          keepBroken: form.keepBroken,
          dropRoot: !!form.dropRoot,
          encoding: encodingOf(encoding),
        };
        let overwrite = form.overwrite;
        const attempt = async (pw) => {
          if (overwrite === 'ask') {
            const names = await runJob('conflicts', { ...base, password: pw });
            if (names.length) {
              const answer = await new Promise((resolve) => setDialog({
                type: 'conflict',
                names,
                onChoose: (mode) => {
                  setDialog(null);
                  resolve(mode);
                },
                onCancel: () => {
                  setDialog(null);
                  resolve(null);
                },
              }));
              if (!answer) throw new EngineError('cancelled');
              overwrite = answer;
            } else overwrite = 'overwrite';
          }
          return runJob('extract', { ...base, password: pw, overwrite });
        };
        const { value: report, password: used } = await withPassword(password, attempt);
        password = used;
        total = total
          ? {
            ...total,
            files: total.files + report.files,
            bytes: total.bytes + report.bytes,
            skipped: [...total.skipped, ...report.skipped],
            renamed: [...total.renamed, ...report.renamed],
            unsafePaths: [...total.unsafePaths, ...report.unsafePaths],
            links: [...total.links, ...report.links],
            failed: [...total.failed, ...report.failed],
            written: [...total.written, ...report.written],
          }
          : report;
      }
      if (isDesktop) {
        refreshFolder();
        if (form.openAfter) invoke('reveal_path', { path: form.dest }).catch(() => {});
      }
      if (archive && password && !archive.password) setArchive((a) => ({ ...a, password }));
      setDialog({ type: 'extractResult', report: { ...total, dest: form.dest } });
    } catch (e) {
      showError(e);
    }
  }, [archive, cwd, encodingOf, refreshFolder, runJob, settings.encoding, showError, withPassword]);

  // "Here" and "to a named folder" skip the dialog.
  const quickExtract = useCallback((paths, named) => {
    const dest = named ? destFor(paths[0]) : (isDesktop ? dirName(paths[0]) : destFor(paths[0]));
    runExtract(paths, { dest: paths.length > 1 ? dirName(paths[0]) : dest, scope: 'all', overwrite: settings.overwrite, flatten: false, keepBroken: false, openAfter: false, dropRoot: named && settings.dropRoot !== false, entries: [] }, archive?.password);
  }, [archive, destFor, runExtract, settings.dropRoot, settings.overwrite]);

  // ── Test, repair, convert ───────────────────────────────────────────────────────────────────
  const selectedArchivePaths = useCallback(() => {
    if (archive) return [archive.info.path];
    return selectedRows.filter((r) => !r.isDir && looksLikeArchive(r.name)).map((r) => r.path);
  }, [archive, selectedRows]);

  const testArchive = useCallback(async (path) => {
    try {
      const { value: report, password } = await withPassword(archive?.password, (pw) => runJob('test', { path, password: pw, encoding: encodingOf(archive?.encoding) }));
      if (archive && password && !archive.password) setArchive((a) => ({ ...a, password }));
      setDialog({ type: 'testResult', report });
    } catch (e) {
      showError(e);
    }
  }, [archive, encodingOf, runJob, showError, withPassword]);
  const runTest = useCallback(() => {
    const path = selectedArchivePaths()[0];
    return path ? testArchive(path) : undefined;
  }, [selectedArchivePaths, testArchive]);
  // What the file manager's menu asked for when it started this window.
  shellRef.current = ({ action, paths }) => {
    if (!paths.length) return;
    if (action === 'add') openCreateRef.current(paths.map((path) => ({ path, label: baseName(path), isDir: false })));
    else if (action === 'extract-here') quickExtract(paths, false);
    else if (action === 'extract-folder') quickExtract(paths, true);
    else if (action === 'test') testArchive(paths[0]);
  };

  const runRepair = useCallback(async (given) => {
    const path = given ?? selectedArchivePaths()[0];
    if (!path) return;
    const options = { path };
    if (!isDesktop) options.output = `/out/repaired${(webSeq += 1)}/${archiveStem(baseName(path))}.repaired.${baseName(path).split('.').pop()}`;
    try {
      const report = await runJob('repair', options);
      if (isDesktop) refreshFolder();
      setDialog({ type: 'repairResult', report });
    } catch (e) {
      showError(e);
    }
  }, [refreshFolder, runJob, selectedArchivePaths, showError]);

  const openConvert = useCallback(() => {
    const path = selectedArchivePaths()[0];
    if (!path) return;
    const stem = archiveStem(baseName(path));
    const dir = isDesktop ? dirName(path) : '/out';
    setDialog({ type: 'create', mode: 'convert', source: path, initial: { ...blankForm([], joinPath(dir, `${stem}.${FORMATS[settings.format].ext}`)), convert: true } });
  }, [blankForm, selectedArchivePaths, settings.format]);

  const submitConvert = async (source, form, options, overwrite = false) => {
    setDialog(null);
    const { sources, ...create } = { ...options, overwrite };
    try {
      const { value: report } = await withPassword(archive?.password, (pw) => runJob('convert', { path: source, password: pw, encoding: encodingOf(archive?.encoding), create }));
      if (isDesktop) refreshFolder();
      setDialog({ type: 'createResult', report, title: t('result.convertTitle') });
    } catch (e) {
      if (e.code === 'exists') {
        setDialog({
          type: 'confirm',
          title: t('confirm.overwriteTitle'),
          body: t('confirm.overwriteBody', { name: baseName(e.detail || options.output) }),
          onYes: () => submitConvert(source, form, options, true),
          onNo: () => setDialog(null),
        });
        return;
      }
      showError(e);
    }
  };

  // ── Changing an archive ─────────────────────────────────────────────────────────────────────
  const modify = useCallback(async (changes, doneMessage) => {
    try {
      const { value: info, password } = await withPassword(archive.password, (pw) => runJob('modify', { path: archive.info.path, password: pw, encoding: encodingOf(archive.encoding), ...changes }));
      setArchive((a) => ({ ...a, info, password: password ?? a.password }));
      setSelected(new Set());
      setDialog(null);
      if (doneMessage) toast('success', doneMessage);
      return true;
    } catch (e) {
      showError(e);
      return false;
    }
  }, [archive, encodingOf, runJob, showError, toast, withPassword]);

  const addToArchive = useCallback(async (kind) => {
    const prefix = cwd ? `${cwd}/` : '';
    const send = (items) => modify({ add: items.map((i) => ({ path: i.path, name: `${prefix}${i.label ?? baseName(i.path)}` })) }, t('toast.added'));
    if (!isDesktop) {
      pickWeb(kind === 'folder' ? 'folder' : 'files', send);
      return;
    }
    if (kind === 'folder') {
      const path = await pickFolder({ title: t('toolbar.addFolder') });
      if (path) send([{ path, label: baseName(path) }]);
      return;
    }
    const paths = await pickFiles({ title: t('toolbar.addFiles') });
    if (paths) send(paths.map((path) => ({ path, label: baseName(path) })));
  }, [cwd, modify, pickWeb, t]);

  const deleteSelected = useCallback(() => {
    const names = selectedRows.map((r) => r.path);
    if (!names.length || readOnly) return;
    const go = () => modify({ delete: names }, t('toast.deleted'));
    if (!settings.confirmDelete) {
      go();
      return;
    }
    setDialog({ type: 'confirm', danger: true, title: t('confirm.deleteTitle'), body: t('confirm.deleteBody', { count: names.length }), onYes: go, onNo: () => setDialog(null) });
  }, [modify, readOnly, selectedRows, settings.confirmDelete, t]);

  // On disk a delete goes to the recycle bin, and asks first. In the web list it only takes the
  // item off the list.
  const deleteFiles = useCallback((items) => {
    if (!items.length) return;
    if (!isDesktop) {
      for (const r of items) webRemove(r.path);
      setWebItems((l) => l.filter((x) => !items.some((r) => r.key === x.key)));
      setSelected(new Set());
      return;
    }
    setDialog({
      type: 'confirm',
      danger: true,
      title: t('confirm.deleteTitle'),
      body: t('confirm.trashBody', { count: items.length }),
      onNo: () => setDialog(null),
      onYes: async () => {
        setDialog(null);
        try {
          await invoke('trash_paths', { paths: items.map((r) => r.path) });
          setSelected(new Set());
          toast('success', t('toast.deleted'));
        } catch (e) {
          showError(new EngineError('io', String(e)));
        }
        refreshFolder();
      },
    });
  }, [refreshFolder, showError, t, toast]);

  const renameSelected = useCallback(() => {
    const item = selectedRows[0];
    if (!item || readOnly) return;
    setDialog({
      type: 'prompt',
      title: t('prompt.renameTitle'),
      label: t('prompt.newName'),
      initial: item.name,
      onSubmit: (name) => {
        const parent = parentPath(item.path);
        modify({ rename: [{ from: item.path, to: parent ? `${parent}/${name}` : name }] }, t('toast.renamed'));
      },
    });
  }, [modify, readOnly, selectedRows, t]);

  const newFolder = useCallback(() => {
    if (readOnly) return;
    setDialog({
      type: 'prompt',
      title: t('prompt.folderTitle'),
      label: t('prompt.folderName'),
      initial: '',
      onSubmit: (name) => modify({ mkdir: [cwd ? `${cwd}/${name}` : name] }, t('toast.folderMade')),
    });
  }, [cwd, modify, readOnly, t]);

  const openExternal = useCallback(async (item) => {
    try {
      await invoke('open_entry', { options: { path: archive.info.path, entry: item.path, password: archive.password ?? undefined, encoding: encodingOf(archive.encoding) } });
    } catch (e) {
      let parsed = null;
      try { parsed = JSON.parse(String(e)); } catch { /* not ours */ }
      if (parsed?.code === 'password_required' || parsed?.code === 'wrong_password') {
        const answer = await askPassword(parsed.code === 'wrong_password');
        if (answer) {
          setArchive((a) => ({ ...a, password: answer }));
        }
        return;
      }
      showError(new EngineError(parsed?.code ?? 'io', parsed?.detail ?? String(e)));
    }
  }, [archive, askPassword, encodingOf, showError]);

  // ── Web output ──────────────────────────────────────────────────────────────────────────────
  const downloadExtractedAsZip = useCallback(async (report) => {
    const name = `extracted-${Date.now()}.zip`;
    const output = `/out/z/${name}`;
    try {
      const made = await runJob('create', { output, format: 'zip', level: 5, sources: [{ path: report.dest, name: 'extracted' }] });
      downloadBytes(await webFetch(made.volumes[0].path), name);
    } catch (e) {
      showError(e);
    }
  }, [runJob, showError]);

  const saveExtractedToFolder = useCallback(async (report) => {
    try {
      const root = await window.showDirectoryPicker({ mode: 'readwrite' });
      for (const path of report.written) {
        const rel = path.slice(report.dest.length).replace(/^\/+/, '');
        const parts = rel.split('/');
        let dir = root;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const handle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
        const w = await handle.createWritable();
        await w.write(await webFetch(path));
        await w.close();
      }
      toast('success', t('toast.extracted'));
    } catch (e) {
      if (e.name !== 'AbortError') showError(e);
    }
  }, [showError, t, toast]);

  // ── Tools ───────────────────────────────────────────────────────────────────────────────────
  const hashFiles = useCallback(async (paths, algorithms) => {
    try {
      return await runJob('hash', { paths, algorithms });
    } catch (e) {
      showError(e);
      return null;
    }
  }, [runJob, showError]);

  const splitFile = useCallback(async (options) => {
    setDialog(null);
    try {
      const files = await runJob('split', isDesktop ? options : { ...options, outDir: `/out/s${(webSeq += 1)}` });
      if (isDesktop) refreshFolder();
      setDialog({ type: 'splitResult', files });
    } catch (e) {
      showError(e);
    }
  }, [refreshFolder, runJob, showError]);

  const joinFiles = useCallback(async (options, overwrite = false) => {
    setDialog(null);
    try {
      const file = await runJob('join', { ...options, overwrite, output: isDesktop ? options.output : `/out/j${(webSeq += 1)}/${baseName(options.path).replace(/\.\d+$/, '')}` });
      if (isDesktop) refreshFolder();
      setDialog({ type: 'splitResult', files: [file], join: true });
    } catch (e) {
      if (e.code === 'exists') {
        setDialog({
          type: 'confirm',
          title: t('confirm.overwriteTitle'),
          body: t('confirm.overwriteBody', { name: baseName(e.detail) }),
          onYes: () => joinFiles(options, true),
          onNo: () => setDialog(null),
        });
        return;
      }
      showError(e);
    }
  }, [refreshFolder, runJob, showError, t]);

  const benchmark = useCallback(async (megabytes) => {
    try {
      return await runJob('benchmark', { megabytes });
    } catch (e) {
      showError(e);
      return null;
    }
  }, [runJob, showError]);

  const reveal = useCallback((path) => invoke('reveal_path', { path }).catch(() => {}), []);

  const openSettings = () => {
    if (isDesktop) invoke('open_settings_window').catch(() => {});
    else window.open('#settings', 'zm-settings', 'width=580,height=640');
  };
  const togglePanel = (side) => {
    const [set, key] = { left: [setLeftOpen, 'zm-left-open'], right: [setRightOpen, 'zm-right-open'], bottom: [setBottomOpen, 'zm-bottom-open'] }[side];
    set((open) => {
      localStorage.setItem(key, open ? '0' : '1');
      mirrorToDisk();
      return !open;
    });
  };
  const showBottom = (tab) => {
    setBottomTab(tab);
    if (!bottomOpen) togglePanel('bottom');
  };
  const pickLeftTab = (tab) => {
    setLeftTab(tab);
    localStorage.setItem('zm-left-tab', tab);
    mirrorToDisk();
  };
  const openGuide = () => {
    // A guide already open comes back to this window's language.
    localStorage.setItem('zm-lang', lang);
    localStorage.setItem('zm-guide-open', String(Date.now()));
    if (isDesktop) invoke('open_guide_window').catch(() => {});
    else window.open('#guide', 'zm-guide', 'width=900,height=720');
  };
  // The dialog tries colours on the real window; cancelling restores what was there.
  const openCustomTheme = () => {
    setOpenMenu(null);
    const before = { theme, auto: themeAuto, colors: loadCustomTheme() };
    document.documentElement.dataset.theme = 'custom';
    setDialog({
      type: 'customTheme',
      initial: before.colors,
      onCancel: () => {
        applyCustomTheme(before.colors);
        document.documentElement.dataset.theme = before.theme;
        setDialog(null);
      },
      onSave: (colors) => {
        saveCustomTheme(colors);
        setDialog(null);
        pickTheme('custom');
      },
    });
  };
  customizeRef.current = openCustomTheme;
  const openAbout = () => {
    if (isDesktop) invoke('open_about_window').catch(() => {});
    else window.open('#about', 'zm-about', 'width=860,height=520');
  };

  // ── Selection ───────────────────────────────────────────────────────────────────────────────
  const selectAll = () => setSelected(new Set(orderedKeys));
  const selectNone = () => setSelected(new Set());
  const invertSelection = () => setSelected((s) => new Set(orderedKeys.filter((k) => !s.has(k))));

  // ── Find in archives: the hits go to the bottom panel ───────────────────────────────────────
  // `paths`: where to look, when a context menu says (a folder of the tree, the folder on screen).
  const openFind = (paths) => {
    let where = [];
    if (Array.isArray(paths)) where = paths.map((p) => ({ path: p, isDir: true, label: baseName(p) || p }));
    else if (archive) where = [{ path: archive.info.path, isDir: false }];
    else {
      const picked = selectedRows.filter((r) => r.isDir || looksLikeArchive(r.name));
      if (picked.length) where = picked.map((r) => ({ path: r.path, isDir: !!r.isDir, label: r.name }));
      else if (isDesktop && folder) where = [{ path: folder, isDir: true }];
      else if (!isDesktop) where = rows.filter((r) => looksLikeArchive(r.name)).map((r) => ({ path: r.path, isDir: false, label: r.name }));
    }
    setDialog({ type: 'find', initial: { where } });
  };
  // Where a search from the bottom panel's box looks: where the last one did, else the open archive or the folder.
  const [lastFindPaths, setLastFindPaths] = useState(null);
  const findWhere = lastFindPaths?.length ? lastFindPaths : archive ? [archive.info.path] : isDesktop && folder ? [folder] : [];
  const quickFind = (name) => runFind({ paths: findWhere, name });
  const runFind = async (options) => {
    setDialog(null);
    setLastFindPaths(options.paths);
    try {
      const report = await runJob('find', { ...options, encoding: encodingOf(settings.encoding) });
      setFindResult(report);
      showBottom('find');
    } catch (e) {
      showError(e);
    }
  };
  // A hit, double-clicked: its archive opens at the folder that holds it, with it selected.
  const openFindHit = async (hit) => {
    const parent = parentPath(hit.entry);
    if (archive?.info.path !== hit.archive) {
      if (tabs.some((x) => x.path === hit.archive)) selectTab(hit.archive);
      else if (!(await openArchive(hit.archive, { keepCwd: parent }))) return;
    }
    setFilter('');
    setCwd(parent);
    setSelected(new Set([hit.entry]));
    anchor.current = hit.entry;
  };

  // ── Compare two archives, or an archive and a folder ────────────────────────────────────────
  const openCompare = () => {
    const second = !archive && selectedRows.length === 2 ? selectedRows : null;
    setDialog({
      type: 'compare',
      initial: second
        ? { left: { path: second[0].path, isDir: !!second[0].isDir, label: second[0].name }, right: { path: second[1].path, isDir: !!second[1].isDir, label: second[1].name } }
        : { left: archive ? { path: archive.info.path, isDir: false } : null },
    });
  };
  const runCompare = async (options) => {
    setDialog(null);
    try {
      const own = archive?.info.path;
      const report = await runJob('compare', {
        ...options,
        leftPassword: options.left === own ? archive.password ?? undefined : undefined,
        rightPassword: options.right === own ? archive.password ?? undefined : undefined,
        encoding: encodingOf(settings.encoding),
      });
      setDialog({ type: 'compareResult', report, left: options.left, right: options.right });
    } catch (e) {
      showError(e);
    }
  };

  // ── Update the open archive from files on disk (add / update / freshen / synchronise) ───────
  const openUpdate = () => {
    if (!archive || readOnly) return;
    setDialog({ type: 'update' });
  };
  const runUpdate = async (options) => {
    setDialog(null);
    try {
      const { value: report, password } = await withPassword(archive.password, (pw) => runJob('update', { path: archive.info.path, password: pw, encoding: encodingOf(archive.encoding), ...options }));
      const counts = { added: report.added.length, replaced: report.replaced.length, deleted: report.deleted.length, unchanged: report.unchanged };
      if (counts.added + counts.replaced + counts.deleted === 0) toast('info', t('update.nothing'), t('update.counts', counts));
      else toast('success', t('update.done'), t('update.counts', counts));
      await reopen(password, cwd);
    } catch (e) {
      showError(e);
    }
  };

  // ── Checksums of the files inside the open archive ──────────────────────────────────────────
  const openEntryHashes = () => {
    if (!archive) return;
    setDialog({ type: 'entryHash', selection: selectedRows.map((r) => r.path) });
  };
  const runEntryHashes = async (selection, algorithms) => {
    try {
      const { value, password } = await withPassword(archive.password, (pw) => runJob('hashEntries', { path: archive.info.path, password: pw, encoding: encodingOf(archive.encoding), selection, algorithms }));
      if (password && password !== archive.password) setArchive((a) => ({ ...a, password }));
      return value;
    } catch (e) {
      showError(e);
      return null;
    }
  };

  // ── The listing as a file: HTML, text or CSV ────────────────────────────────────────────────
  const saveReport = async (kind) => {
    if (!archive) return;
    const labels = {
      title: t('report.heading', { name: baseName(archive.info.path) }), path: t('info.path'), format: t('info.format'), files: t('info.files'), folders: t('info.folders'),
      size: t('column.size'), packed: t('column.packed'), name: t('column.name'), modified: t('column.modified'), method: t('column.method'), crc: t('column.crc'),
      ratio: t('column.ratio'), encrypted: t('info.encryption'), yes: t('info.yes'), no: t('info.no'),
    };
    const text = listingReport(archive.info, kind, labels);
    const name = `${archiveStem(baseName(archive.info.path))}.${kind}`;
    if (isDesktop) {
      const path = await pickSave({ title: t('report.title'), defaultPath: joinPath(dirName(archive.info.path), name) });
      if (!path) return;
      try {
        await invoke('write_text_file', { path, text });
        setDialog(null);
        toast('success', t('report.saved'), path);
      } catch (e) {
        showError(new EngineError('io', String(e)));
      }
    } else {
      downloadBytes(new TextEncoder().encode(text), name);
      setDialog(null);
      toast('success', t('report.saved'), name);
    }
  };

  // ── Favourites: the open archive, or the folder on screen ───────────────────────────────────
  const favoriteTarget = archive ? archive.info.path : (isDesktop ? folder : null);
  const isFavorite = !!favoriteTarget && (settings.favorites ?? []).includes(favoriteTarget);
  const toggleFavoriteHere = () => {
    if (!favoriteTarget) return;
    setSettings((v) => ({ ...v, favorites: toggleFavorite(v.favorites, favoriteTarget) }));
    toast('success', isFavorite ? t('favorites.removed') : t('favorites.added'), baseName(favoriteTarget));
  };
  const openPlace = (path) => {
    if (looksLikeArchive(baseName(path))) openArchive(path);
    else {
      selectTab(null);
      openFolder(path);
    }
  };

  // ── Toolbar actions ─────────────────────────────────────────────────────────────────────────
  const doPack = () => openCreate(archive ? [] : sourcesFromSelection());
  const doUnpack = () => {
    if (archive) {
      openExtract([archive.info.path], selectedRows.map((r) => r.path));
      return;
    }
    const paths = selectedArchivePaths();
    if (paths.length) openExtract(paths);
  };
  const deleteAny = () => {
    if (archive) deleteSelected();
    else deleteFiles(selectedRows);
  };
  const doView = () => {
    if (selectedRows[0]) onRowOpen(selectedRows[0]);
  };
  const canAct = !showStart && (!!archive || selectedArchivePaths().length > 0);
  const oneSelected = selectedRows.length === 1 ? selectedRows[0] : null;
  useEffect(() => setPaneError(null), [oneSelected?.path]);
  const canView = !showStart && !!oneSelected && (archive ? true : isDesktop && (oneSelected.isDir || looksLikeArchive(oneSelected.name)));
  const canAdd = !showStart && !!archive && !readOnly;
  const canDelete = !showStart && selectedRows.length > 0 && (archive ? !readOnly : true);

  const onSort = (key) => setSort((s) => (s.key === key ? { key, descending: !s.descending } : { key, descending: false }));

  // Another copy of the program: on the desktop a process of its own, on the web another tab.
  const openNewWindow = () => {
    if (isDesktop) invoke('new_instance').then(() => toast('info', t('win.started'))).catch((e) => showError(e));
    else window.open(location.href.split('#')[0], '_blank', 'noopener');
  };

  // ── Menus ───────────────────────────────────────────────────────────────────────────────────
  // Above everything, since the toolbar clips what overflows it. Those near the right edge hang
  // from their button's right side.
  // On the desktop the theme menu is a window of its own, free to pass the main window's edge. It
  // hides when it loses focus, so a click on this button right after that means "close".
  const themeMenuClosedAt = useRef(0);
  const themeMenuOpen = useRef(false);
  const openThemeMenu = (e) => {
    if (!isDesktop) {
      toggleMenu('theme', e);
      return;
    }
    if (Date.now() - themeMenuClosedAt.current < 300) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (themeMenuOpen.current) {
      invoke('hide_theme_menu').catch(() => {});
      return;
    }
    themeMenuOpen.current = true;
    invoke('show_theme_menu', { x: r.right, y: r.bottom + 4 }).catch(() => {});
  };
  useEffect(() => {
    if (!isDesktop) return undefined;
    let off = () => {};
    let dead = false;
    import('@tauri-apps/api/event').then(({ listen }) => listen('theme-menu-closed', () => {
      themeMenuOpen.current = false;
      themeMenuClosedAt.current = Date.now();
    })).then((un) => {
      if (dead) un();
      else off = un;
    }).catch(() => {});
    // If it never got the focus, it never loses it: a click here still closes it.
    const onDown = (e) => {
      if (themeMenuOpen.current && !e.target.closest?.('[data-testid="btn-theme"]')) invoke('hide_theme_menu').catch(() => {});
    };
    window.addEventListener('mousedown', onDown, true);
    return () => {
      dead = true;
      off();
      window.removeEventListener('mousedown', onDown, true);
    };
  }, []);

  // A menu of the menu bar: under its name, kept inside the window.
  const openBarMenu = (name, el, toggle) => {
    if (toggle && openMenu?.name === name) {
      setOpenMenu(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const width = MENU_WIDTH[name] ?? 250;
    setOpenMenu({ name, top: r.bottom + 2, left: Math.max(4, Math.min(r.left, window.innerWidth - width - 8)) });
  };
  const toggleMenu = (name, e) => {
    if (openMenu?.name === name) {
      setOpenMenu(null);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    const top = r.bottom + 4;
    if (name === 'theme') setOpenMenu({ name, top, right: Math.max(8, window.innerWidth - r.right) });
    else setOpenMenu({ name, top, left: r.left });
  };

  useEffect(() => {
    if (!openMenu) return undefined;
    const close = (e) => {
      if (!e.target.closest?.('.portal-menu') && !e.target.closest?.('[data-testid^="btn-"]') && !e.target.closest?.('.menubar-item')) setOpenMenu(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', () => setOpenMenu(null), { once: true });
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const rowMenuItems = (item) => {
    const many = selectedRows.length > 1;
    if (archive) {
      return [
        { id: 'open', icon: item.isDir ? IconFolderOpen : IconEye, label: item.isDir ? t('menu.open') : t('menu.preview'), disabled: many, onClick: () => onRowOpen(item) },
        { id: 'external', icon: IconExternal, label: t('menu.openExternal'), disabled: many || item.isDir || !isDesktop, onClick: () => openExternal(item) },
        { id: 'extract', icon: IconUnpack, label: t('menu.extract'), onClick: () => openExtract([archive.info.path], selectedRows.length ? selectedRows.map((r) => r.path) : [item.path]) },
        { separator: true },
        { id: 'rename', icon: IconEdit, label: t('menu.rename'), disabled: readOnly || many, onClick: renameSelected },
        { id: 'delete', icon: IconTrash, label: t('menu.del'), danger: true, disabled: readOnly, onClick: deleteSelected },
        { separator: true },
        { id: 'newFolder', icon: IconFolderPlus, label: t('menu.newFolder'), disabled: readOnly, onClick: newFolder },
        { id: 'add', icon: IconFilePlus, label: t('menu.add'), disabled: readOnly, onClick: () => addToArchive('files') },
        { id: 'selectAll', icon: IconSelectAll, label: t('menu.selectAll'), onClick: () => setSelected(new Set(orderedKeys)) },
      ];
    }
    const items = selectedRows.length && selected.has(item.key) ? selectedRows : [item];
    const sources = items.map((r) => ({ path: r.path, label: r.name, isDir: r.isDir }));
    const archives = items.filter((r) => !r.isDir && looksLikeArchive(r.name)).map((r) => r.path);
    return [
      { id: 'open', icon: item.isDir ? IconFolderOpen : IconArchive, label: t('menu.open'), disabled: !isDesktop || items.length > 1 || !(item.isDir || looksLikeArchive(item.name)), onClick: () => onRowOpen(item) },
      { id: 'pack', icon: IconPack, label: t('menu.pack'), onClick: () => openCreate(sources) },
      { id: 'extract', icon: IconUnpack, label: t('menu.extract'), disabled: !archives.length, onClick: () => openExtract(archives) },
      { id: 'hash', icon: IconHash, label: t('menu.hash'), onClick: () => setDialog({ type: 'hash', initial: sources }) },
      { separator: true },
      { id: 'reveal', icon: IconFile, label: t('menu.reveal'), disabled: !isDesktop || items.length > 1, onClick: () => reveal(item.path) },
      { id: 'copyPath', icon: IconCopy, label: t('menu.copyPath'), disabled: !isDesktop || items.length > 1, onClick: () => navigator.clipboard.writeText(item.path).then(() => toast('success', t('toast.copied'))) },
      { separator: true },
      { id: 'delete', icon: IconTrash, label: isDesktop ? t('menu.del') : t('menu.removeFromList'), danger: true, onClick: () => deleteFiles(items) },
    ];
  };

  // ── Context menus of the panels and the empty part of the list ─────────────────────────────
  const copyToClipboard = (text) => navigator.clipboard?.writeText(text).then(() => toast('success', t('toast.copied'))).catch(() => {});
  const isFav = (p) => (settings.favorites ?? []).includes(p);
  const favoriteItem = (p) => ({ id: 'favorite', icon: IconStar, label: isFav(p) ? t('favorites.remove') : t('favorites.toggle'), checked: isFav(p), onClick: () => setSettings((v) => ({ ...v, favorites: toggleFavorite(v.favorites, p) })) });
  const openMenuAt = (e, items) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items: items.filter(Boolean) });
  };
  // The left panel: a folder on disk, a folder in the archive, a favorite or recent place, or the panel.
  const leftPanelMenu = (e) => {
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    const fold = { id: 'fold', icon: IconCollapseLeftPanel, label: t('ctx.foldPanel'), onClick: () => togglePanel('left') };
    const disk = e.target.closest('[data-disk]');
    const diskFile = e.target.closest('[data-disk-file]');
    if (diskFile) {
      const p = diskFile.dataset.diskFile;
      openMenuAt(e, [
        { id: 'open', icon: IconArchive, label: t('menu.open'), onClick: () => openArchive(p) },
        { id: 'extract', icon: IconUnpack, label: t('center.extract'), onClick: () => openExtract([p]) },
        { id: 'extractHere', icon: IconUnpack, label: t('toolbar.unpackHere'), onClick: () => quickExtract([p], false) },
        { id: 'extractNamed', icon: IconFolderOpen, label: t('toolbar.unpackFolder'), onClick: () => quickExtract([p], true) },
        { id: 'test', icon: IconTest, label: t('cmd.test'), onClick: () => testArchive(p) },
        { id: 'repair', icon: IconRepair, label: t('cmd.repair'), onClick: () => runRepair(p) },
        { separator: true },
        favoriteItem(p),
        { id: 'reveal', icon: IconFile, label: t('menu.reveal'), onClick: () => reveal(p) },
        { id: 'copyPath', icon: IconCopy, label: t('menu.copyPath'), onClick: () => copyToClipboard(p) },
        { separator: true },
        fold,
      ]);
      return;
    }
    const inArchive = e.target.closest('[data-tree]');
    const place = e.target.closest('[data-place]');
    if (disk) {
      const p = disk.dataset.disk;
      openMenuAt(e, [
        { id: 'open', icon: IconFolderOpen, label: t('menu.open'), onClick: () => pickTreeFolder(p) },
        { id: 'pack', icon: IconPack, label: t('menu.pack'), onClick: () => openCreate([{ path: p, label: baseName(p) || p, isDir: true }]) },
        { id: 'find', icon: IconSearch, label: t('ctx.findHere'), onClick: () => openFind([p]) },
        { separator: true },
        favoriteItem(p),
        { id: 'reveal', icon: IconFile, label: t('menu.reveal'), onClick: () => reveal(p) },
        { id: 'copyPath', icon: IconCopy, label: t('menu.copyPath'), onClick: () => copyToClipboard(p) },
        { separator: true },
        { id: 'refresh', icon: IconRefresh, label: t('view.refresh'), onClick: refreshFolder },
        fold,
      ]);
    } else if (inArchive && archive) {
      const p = inArchive.dataset.tree;
      openMenuAt(e, [
        { id: 'open', icon: IconFolderOpen, label: t('menu.open'), onClick: () => { setFilter(''); setCwd(p); setSelected(new Set()); } },
        { id: 'extract', icon: IconUnpack, label: p ? t('ctx.extractFolder') : t('ctx.extractAll'), onClick: () => openExtract([archive.info.path], p ? [p] : undefined) },
        { id: 'test', icon: IconTest, label: t('cmd.test'), onClick: runTest },
        { separator: true },
        { id: 'copyPath', icon: IconCopy, label: t('menu.copyPath'), onClick: () => copyToClipboard(p ? `${archive.info.path}/${p}` : archive.info.path) },
        { id: 'info', icon: IconComment, label: t('cmd.info'), onClick: () => setDialog({ type: 'info' }) },
        { separator: true },
        fold,
      ]);
    } else if (place) {
      const p = place.dataset.place;
      openMenuAt(e, [
        { id: 'open', icon: IconFolderOpen, label: t('menu.open'), onClick: () => openPlace(p) },
        isDesktop && { id: 'newWindow', icon: IconExternal, label: t('win.newWindow'), onClick: openNewWindow },
        { separator: true },
        leftTab === 'favorites'
          ? { id: 'unfavorite', icon: IconStar, label: t('favorites.remove'), onClick: () => setSettings((v) => ({ ...v, favorites: toggleFavorite(v.favorites, p) })) }
          : favoriteItem(p),
        leftTab === 'recent' && { id: 'forget', icon: IconX, label: t('menu.removeFromList'), onClick: () => setSettings((v) => ({ ...v, recent: v.recent.filter((r) => r !== p) })) },
        { id: 'reveal', icon: IconFile, label: t('menu.reveal'), onClick: () => reveal(p) },
        { id: 'copyPath', icon: IconCopy, label: t('menu.copyPath'), onClick: () => copyToClipboard(p) },
        { separator: true },
        fold,
      ]);
    } else {
      openMenuAt(e, [
        isDesktop && leftTab === 'favorites' && { id: 'favoriteHere', icon: IconStar, label: t('favorites.toggle'), disabled: !favoriteTarget || showStart, onClick: toggleFavoriteHere },
        isDesktop && leftTab === 'recent' && { id: 'clearRecent', icon: IconTrash, label: t('toolbar.clearRecent'), danger: true, disabled: !settings.recent.length, onClick: () => setSettings((v) => ({ ...v, recent: [] })) },
        (leftTab === 'folders' || !isDesktop) && { id: 'refresh', icon: IconRefresh, label: t('view.refresh'), disabled: !inList || (!archive && !isDesktop), onClick: () => (archive ? reopen(archive.password, cwd) : refreshFolder()) },
        isDesktop && { id: 'hidden', icon: IconEye, label: t('view.hidden'), checked: !!settings.showHidden, onClick: () => setSettings((v) => ({ ...v, showHidden: !v.showHidden })) },
        { separator: true },
        fold,
      ]);
    }
  };
  // The right panel: properties or preview.
  const rightPanelMenu = (e) => {
    const chosen = String(window.getSelection?.() ?? '');
    const body = e.currentTarget.querySelector('.sidebar-body');
    const all = (body?.innerText ?? '').trim();
    openMenuAt(e, [
      chosen && { id: 'copySel', icon: IconCopy, label: t('ctx.copySelection'), onClick: () => copyToClipboard(chosen) },
      { id: 'copyAll', icon: IconSelectAll, label: rightTab === 'preview' ? t('ctx.copyPreview') : t('ctx.copyProperties'), disabled: !all, onClick: () => copyToClipboard(all) },
      rightTab === 'preview' && isDesktop && { id: 'external', icon: IconExternal, label: t('menu.openExternal'), disabled: !(archive && oneSelected && !oneSelected.isDir), onClick: () => openExternal(oneSelected) },
      { separator: true },
      rightTab === 'preview'
        ? { id: 'toDetails', icon: IconComment, label: t('panel.details'), onClick: () => setRightTab('details') }
        : { id: 'toPreview', icon: IconEye, label: t('panel.preview'), onClick: () => setRightTab('preview') },
      archive && { id: 'info', icon: IconInfo, label: t('cmd.info'), onClick: () => setDialog({ type: 'info' }) },
      { separator: true },
      { id: 'fold', icon: IconCollapseRightPanel, label: t('ctx.foldPanel'), onClick: () => togglePanel('right') },
    ]);
  };
  // The empty part of the list (a row has its own menu).
  const listMenu = (e) => {
    if (e.target.closest('tr')) return;
    if (archive) {
      openMenuAt(e, [
        { id: 'newFolder', icon: IconFolderPlus, label: t('menu.newFolder'), disabled: readOnly, onClick: newFolder },
        { id: 'add', icon: IconFilePlus, label: t('menu.add'), disabled: readOnly, onClick: () => addToArchive('files') },
        { id: 'addFolder', icon: IconFolder, label: t('edit.addFolder'), disabled: readOnly, onClick: () => addToArchive('folder') },
        { separator: true },
        { id: 'extract', icon: IconUnpack, label: t('ctx.extractAll'), onClick: () => openExtract([archive.info.path]) },
        { id: 'test', icon: IconTest, label: t('cmd.test'), onClick: runTest },
        { id: 'info', icon: IconComment, label: t('cmd.info'), onClick: () => setDialog({ type: 'info' }) },
        { separator: true },
        { id: 'selectAll', icon: IconSelectAll, label: t('menu.selectAll'), disabled: !orderedKeys.length, onClick: selectAll },
        { id: 'invert', icon: IconInvert, label: t('edit.invert'), disabled: !orderedKeys.length, onClick: invertSelection },
        { id: 'up', icon: IconBack, label: t('view.up'), disabled: !cwd, onClick: goUp },
        { id: 'refresh', icon: IconRefresh, label: t('view.refresh'), onClick: () => reopen(archive.password, cwd) },
        { separator: true },
        { id: 'copyPath', icon: IconCopy, label: t('menu.copyPath'), onClick: () => copyToClipboard(archive.info.path) },
      ]);
      return;
    }
    openMenuAt(e, [
      { id: 'pack', icon: IconPack, label: t('cmd.pack'), disabled: !selectedRows.length, onClick: doPack },
      { id: 'find', icon: IconSearch, label: t('ctx.findHere'), disabled: !isDesktop || !folder, onClick: () => openFind([folder]) },
      { separator: true },
      { id: 'selectAll', icon: IconSelectAll, label: t('menu.selectAll'), disabled: !orderedKeys.length, onClick: selectAll },
      { id: 'invert', icon: IconInvert, label: t('edit.invert'), disabled: !orderedKeys.length, onClick: invertSelection },
      { id: 'selectNone', icon: IconSelectNone, label: t('edit.selectNone'), disabled: !selected.size, onClick: selectNone },
      { separator: true },
      isDesktop && { id: 'up', icon: IconBack, label: t('view.up'), onClick: goUp },
      { id: 'refresh', icon: IconRefresh, label: t('view.refresh'), disabled: !isDesktop, onClick: refreshFolder },
      isDesktop && { id: 'hidden', icon: IconEye, label: t('view.hidden'), checked: !!settings.showHidden, onClick: () => setSettings((v) => ({ ...v, showHidden: !v.showHidden })) },
      { separator: true },
      isDesktop && folder && favoriteItem(folder),
      isDesktop && folder && { id: 'reveal', icon: IconFile, label: t('ctx.openInExplorer'), onClick: () => reveal(folder) },
      isDesktop && folder && { id: 'copyPath', icon: IconCopy, label: t('menu.copyPath'), onClick: () => copyToClipboard(folder) },
    ]);
  };

  // ── Keyboard ────────────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e) => {
      if (dialog || job || (showStart && e.key !== 'F1' && !e.ctrlKey && !e.metaKey)) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openNewWindow();
        return;
      }
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openFind();
      } else if (ctrl && e.key === ',') {
        e.preventDefault();
        openSettings();
      } else if (ctrl && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        if (archive) closeArchive();
      } else if (ctrl && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        if (archive && !readOnly) openUpdate();
      } else if (ctrl && e.key.toLowerCase() === 'i' && !typing) {
        e.preventDefault();
        invertSelection();
      } else if (ctrl && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        if (isDesktop) openArchiveDialog();
        else fileInput.current.click();
      } else if (ctrl && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        doPack();
      } else if (ctrl && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        doUnpack();
      } else if (ctrl && e.key.toLowerCase() === 't') {
        e.preventDefault();
        if (canAct) runTest();
      } else if (ctrl && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        filterRef.current?.focus();
      } else if (typing) {
        if (e.key === 'Escape') {
          setFilter('');
          e.target.blur();
        }
      } else if (ctrl && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelected(new Set(orderedKeys));
      } else if (e.key === 'F1') {
        e.preventDefault();
        openGuide();
      } else if (e.key === 'F5') {
        e.preventDefault();
        if (archive) reopen(archive.password, cwd);
        else refreshFolder();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        goUp();
      } else if (e.key === 'Enter' && e.altKey) {
        e.preventDefault();
        if (archive) setDialog({ type: 'info' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        doView();
      } else if (e.key === 'Delete') {
        if (canDelete) deleteAny();
      } else if (e.key === 'F2') {
        e.preventDefault();
        if (archive) renameSelected();
      } else if (e.key === 'Escape' && archive) {
        if (selected.size) setSelected(new Set());
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const at = orderedKeys.findIndex((k) => selected.has(k));
        const next = e.key === 'ArrowDown' ? Math.min(orderedKeys.length - 1, at + 1) : Math.max(0, at - 1);
        if (orderedKeys[next] != null) {
          const r = nextSelection(selected, orderedKeys, orderedKeys[next], { shift: e.shiftKey, ctrl: false, anchor: anchor.current });
          anchor.current = r.anchor;
          setSelected(r.selected);
          tableRef.current?.querySelector(`tr[data-key="${CSS.escape(orderedKeys[next])}"]`)?.scrollIntoView({ block: 'nearest' });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const openArchiveDialog = async () => {
    const paths = await pickFiles({ multiple: false, title: t('toolbar.open') });
    if (paths?.[0]) openArchive(paths[0]);
  };

  // ── The window may never be narrower than its toolbar ───────────────────────────────────────
  // Both rows count: the title row (brand, menu bar, panel toggles, window buttons) and the toolbar.
  useLayoutEffect(() => {
    if (!isDesktop || !toolbarRef.current || !titleRef.current) return;
    const natural = (bar) => {
      const style = getComputedStyle(bar);
      let need = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const kids = [...bar.children];
      const gap = parseFloat(style.columnGap) || 0;
      for (const k of kids) {
        const ks = getComputedStyle(k);
        need += (parseFloat(ks.marginLeft) || 0) + (parseFloat(ks.marginRight) || 0);
        // What stretches to fill (the spacer, the drag area, the archive's name) needs only its smallest size.
        if (k.classList.contains('toolbar-spacer') || k.classList.contains('title-drag') || k.classList.contains('title-doc')) {
          need += (parseFloat(ks.minWidth) || 0) + (parseFloat(ks.paddingLeft) || 0) + (parseFloat(ks.paddingRight) || 0) + (parseFloat(ks.borderLeftWidth) || 0) + (parseFloat(ks.borderRightWidth) || 0);
        } else need += k.getBoundingClientRect().width;
      }
      return need + gap * Math.max(0, kids.length - 1);
    };
    const need = Math.max(natural(toolbarRef.current), natural(titleRef.current));
    invoke('set_min_window_size', { width: Math.ceil(need) + 2, height: 480 }).catch(() => {});
  }, [lang, archive?.info.format, readOnly, !!archive, theme, themeAuto]);

  // ── Splitter ────────────────────────────────────────────────────────────────────────────────
  const startResize = (e, side) => {
    e.preventDefault();
    const x0 = e.clientX;
    const left = side === 'left';
    const w0 = left ? sideWidth : infoWidth;
    const set = left ? setSideWidth : setInfoWidth;
    const move = (ev) => {
      const delta = ev.clientX - x0;
      set(Math.max(left ? 150 : 180, Math.min(520, left ? w0 + delta : w0 - delta)));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      set((w) => {
        localStorage.setItem(left ? 'zm-side-width' : 'zm-info-width', String(w));
        mirrorToDisk();
        return w;
      });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const startBottomResize = (e) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = bottomHeight;
    const move = (ev) => setBottomHeight(Math.max(90, Math.min(Math.round(window.innerHeight * 0.6), h0 - (ev.clientY - y0))));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setBottomHeight((h) => {
        localStorage.setItem('zm-bottom-height', String(h));
        mirrorToDisk();
        return h;
      });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ── Rendering ───────────────────────────────────────────────────────────────────────────────
  const title = archive ? `${baseName(archive.info.path)} - MyZipMaster` : 'MyZipMaster';
  useEffect(() => {
    document.title = title;
  }, [title]);

  const crumbs = [];
  if (archive) {
    crumbs.push({ label: baseName(archive.info.path), go: () => setCwd('') });
    let at = '';
    for (const part of cwd.split('/').filter(Boolean)) {
      at = at ? `${at}/${part}` : part;
      const target = at;
      crumbs.push({ label: part, go: () => setCwd(target) });
    }
  } else if (isDesktop && folder) {
    const sep = folder.includes('\\') ? '\\' : '/';
    const parts = folder.split(/[\\/]/).filter(Boolean);
    let at = folder.startsWith('/') ? '/' : '';
    parts.forEach((part, i) => {
      at = i === 0 ? (at === '/' ? `/${part}` : `${part}${sep}`) : (at.endsWith(sep) ? `${at}${part}` : `${at}${sep}${part}`);
      const target = at;
      crumbs.push({ label: part, go: () => openFolder(target) });
    });
  }

  const totalSize = rows.reduce((n, r) => n + (r.size ?? 0), 0);
  const selectedSize = selectedRows.reduce((n, r) => n + (r.size ?? 0), 0);
  // ── Menus: the menu bar's, the toolbar's drop-downs and the shortcuts all run the same commands ──
  const openNow = () => {
    if (isDesktop) openArchiveDialog();
    else fileInput.current.click();
  };
  const goStart = () => {
    selectTab(null);
    setStart(true);
  };
  const makeSfx = () => setDialog({ type: 'create', mode: 'sfx', initial: { ...blankForm(sourcesFromSelection(), joinPath(folder ?? '', `archive.${FORMATS.zip.ext}`)), format: 'zip', method: 'deflate' } });
  const inList = !showStart && !undecided;
  // A folder picked in the left tree: it becomes the place new archives and searches start from.
  const pickTreeFolder = (p) => {
    if (archive) setFolder(p);
    else openFolder(p);
  };
  const extractPicked = async () => {
    const paths = await pickFiles({ multiple: true, title: t('center.extractPick') });
    if (paths?.length) openExtract(paths);
  };
  // The middle of the window with no archive open: what the program is and where to start.
  const centerWelcome = (
    <div className="center-welcome" data-testid="center-welcome" onContextMenu={(e) => e.preventDefault()}>
      <div className="center-welcome-box">
        <img className="center-welcome-logo" src="./icon.svg" alt="" />
        <h2 className="center-welcome-name">MyZipMaster <span className="center-welcome-version">v{buildInfo.version}</span></h2>
        <p className="center-welcome-desc">{t('app.desc')}</p>
        <div className="center-welcome-actions">
          {[
            ['welcome-new', IconPack, t('center.newArchive'), doPack],
            ['welcome-open', IconFolderOpen, t('center.open'), openNow],
            ['welcome-extract', IconUnpack, t('center.extract'), extractPicked],
            ['welcome-find', IconSearch, t('center.find'), () => openFind(folder ? [folder] : undefined)],
            ['welcome-hash', IconHash, t('center.hash'), () => setDialog({ type: 'hash', initial: [] })],
            ['welcome-guide', IconHelp, t('center.guide'), openGuide],
          ].map(([id, Icon, label, go]) => (
            <button key={id} type="button" className="center-welcome-btn" data-testid={id} onClick={go}><Icon size={22} /><span>{label}</span></button>
          ))}
        </div>
        <p className="center-welcome-hint">{t('center.hint')}</p>
      </div>
    </div>
  );
  const forgetRecent = (p) => setSettings((s) => ({ ...s, recent: s.recent.filter((r) => r !== p) }));
  const clearRecent = () => setSettings((s) => ({ ...s, recent: [] }));
  const recentItems = isDesktop ? [
    { separator: true },
    { head: t('toolbar.recent') },
    ...(settings.recent.length ? settings.recent.map((p) => ({
      id: `recent:${p}`,
      render: () => {
        const icon = fileIconFor(baseName(p));
        return (
          <div className="recent-row">
            <button type="button" className="dropdown-item recent-item" data-recent={p} title={p} onClick={() => { setOpenMenu(null); openArchive(p); }}>
              <span className="dropdown-icon">{icon ? <img className="menu-file-icon" src={`./file-icons/${icon}.svg`} alt="" /> : <IconFile size={16} />}</span>
              <span className="recent-text"><span className="recent-name">{baseName(p)}</span><span className="recent-dir">{dirName(p)}</span></span>
            </button>
            {/* The menu stays open, so several can go one after another. */}
            <button type="button" className="recent-forget" data-recent-forget={p} title={t('toolbar.forgetRecent')} aria-label={t('toolbar.forgetRecent')} onClick={() => forgetRecent(p)}><IconX size={13} /></button>
          </div>
        );
      },
    })) : [{ empty: t('toolbar.noRecent') }]),
    settings.recent.length > 0 && { id: 'clearRecent', testid: 'recent-clear', icon: IconTrash, label: t('toolbar.clearRecent'), onClick: clearRecent },
  ] : [];
  const MENUS = {
    file: [
      isDesktop && { id: 'start', testid: 'menu-start', icon: IconHome, label: t('toolbar.startScreen'), onClick: goStart },
      { id: 'new', testid: 'menu-new', icon: IconFilePlus, label: t('toolbar.newArchive'), keys: 'Ctrl+N', onClick: doPack },
      { id: 'open', testid: 'menu-open', icon: IconFolderOpen, label: t('toolbar.open'), keys: 'Ctrl+O', onClick: openNow },
      { id: 'newWindow', testid: 'menu-new-window', icon: IconExternal, label: t('win.newWindow'), keys: 'Ctrl+Shift+N', tip: t('win.newWindowHint'), onClick: openNewWindow },
      { id: 'close', testid: 'menu-close', icon: IconClose2, label: t('toolbar.closeArchive'), keys: 'Ctrl+W', disabled: !archive, onClick: closeArchive },
      { separator: true },
      { id: 'favorite', testid: 'menu-favorite', icon: IconStar, label: t('favorites.toggle'), checked: isFavorite, disabled: !favoriteTarget || showStart, onClick: toggleFavoriteHere },
      { id: 'report', testid: 'menu-report', icon: IconReport, label: t('report.menu'), disabled: !archive || showStart, onClick: () => setDialog({ type: 'report' }) },
      ...recentItems,
      isDesktop && { separator: true },
      isDesktop && { id: 'exit', testid: 'menu-exit', icon: IconExit, label: t('toolbar.exit'), keys: 'Alt+F4', danger: true, onClick: () => closeThisWindow() },
    ],
    edit: [
      { id: 'selectAll', testid: 'menu-select-all', icon: IconSelectAll, label: t('edit.selectAll'), keys: 'Ctrl+A', disabled: !inList || !orderedKeys.length, onClick: selectAll },
      { id: 'selectNone', testid: 'menu-select-none', icon: IconSelectNone, label: t('edit.selectNone'), keys: 'Esc', disabled: !inList || !selected.size, onClick: selectNone },
      { id: 'invert', testid: 'menu-invert', icon: IconInvert, label: t('edit.invert'), keys: 'Ctrl+I', disabled: !inList || !orderedKeys.length, onClick: invertSelection },
      { separator: true },
      { id: 'rename', testid: 'menu-rename', icon: IconEdit, label: t('edit.rename'), keys: 'F2', disabled: !inList || !archive || readOnly || selectedRows.length !== 1, onClick: renameSelected },
      { id: 'delete', testid: 'menu-delete', icon: IconTrash, label: t('edit.delete'), keys: 'Del', danger: true, disabled: !canDelete, onClick: deleteAny },
      { id: 'newFolder', testid: 'menu-new-folder', icon: IconFolderPlus, label: t('edit.newFolder'), disabled: !inList || !archive || readOnly, onClick: newFolder },
      { id: 'addFiles', testid: 'menu-add-files', icon: IconFilePlus, label: t('edit.addFiles'), disabled: !canAdd, onClick: () => addToArchive('files') },
      { id: 'addFolder', testid: 'menu-add-folder', icon: IconFolder, label: t('edit.addFolder'), disabled: !canAdd, onClick: () => addToArchive('folder') },
      { separator: true },
      { id: 'find', testid: 'menu-filter', icon: IconFilter, label: t('edit.filter'), keys: 'Ctrl+F', disabled: !inList, onClick: () => filterRef.current?.focus() },
    ],
    view: [
      { id: 'left', testid: 'menu-left-panel', icon: IconPanelLeft, label: t('view.leftPanel'), checked: leftOpen, disabled: !hasLeft, onClick: () => togglePanel('left') },
      { id: 'bottom', testid: 'menu-bottom-panel', icon: IconPanelBottom, label: t('view.bottomPanel'), checked: bottomOpen, disabled: !inList, onClick: () => togglePanel('bottom') },
      { id: 'right', testid: 'menu-right-panel', icon: IconPanelRight, label: t('view.rightPanel'), checked: rightOpen, disabled: !hasRight, onClick: () => togglePanel('right') },
      { separator: true },
      { id: 'log', testid: 'menu-log', icon: IconLog, label: t('view.log'), disabled: !inList, onClick: () => showBottom('log') },
      { id: 'findResults', testid: 'menu-find-results', icon: IconSearch, label: t('view.findResults'), disabled: !inList, onClick: () => showBottom('find') },
      { separator: true },
      { id: 'up', testid: 'menu-up', icon: IconBack, label: t('view.up'), keys: 'Backspace', disabled: !inList || (archive ? !cwd : !isDesktop), onClick: goUp },
      { id: 'refresh', testid: 'menu-refresh', icon: IconRefresh, label: t('view.refresh'), keys: 'F5', disabled: !inList || (!archive && !isDesktop), onClick: () => (archive ? reopen(archive.password, cwd) : refreshFolder()) },
      isDesktop && { id: 'hidden', testid: 'menu-hidden', icon: IconEye, label: t('view.hidden'), checked: !!settings.showHidden, onClick: () => setSettings((v) => ({ ...v, showHidden: !v.showHidden })) },
      { separator: true },
      { id: 'theme', testid: 'menu-theme-next', icon: IconPalette, label: t('view.nextTheme'), onClick: () => pickTheme(nextThemeId(theme)) },
      { id: 'lang', testid: 'menu-lang', icon: lang === 'ko' ? MenuFlagUK : MenuFlagKR, label: lang === 'ko' ? 'English' : '한국어', onClick: toggleLang },
    ],
    commands: [
      { id: 'pack', testid: 'menu-pack', icon: IconPack, label: t('cmd.pack'), keys: 'Ctrl+N', disabled: showStart, onClick: doPack },
      { id: 'unpackTo', testid: 'menu-unpack', icon: IconUnpack, label: t('toolbar.unpackTo'), keys: 'Ctrl+E', disabled: !canAct, onClick: doUnpack },
      isDesktop && { id: 'unpackHere', testid: 'menu-unpack-here', icon: IconDownload, label: t('toolbar.unpackHere'), disabled: !canAct, onClick: () => quickExtract(selectedArchivePaths(), false) },
      isDesktop && { id: 'unpackNamed', testid: 'menu-unpack-named', icon: IconFolderOpen, label: t('toolbar.unpackFolder'), disabled: !canAct, onClick: () => quickExtract(selectedArchivePaths(), true) },
      { id: 'test', testid: 'menu-test', icon: IconTest, label: t('cmd.test'), keys: 'Ctrl+T', disabled: !canAct, onClick: runTest },
      { separator: true },
      { id: 'view', testid: 'menu-view', icon: IconEye, label: t('cmd.view'), keys: 'Enter', disabled: !canView, onClick: doView },
      { id: 'update', testid: 'menu-update', icon: IconSync, label: t('cmd.update'), keys: 'Ctrl+U', disabled: showStart || !archive || readOnly, onClick: openUpdate },
      { id: 'convert', testid: 'menu-convert', icon: IconConvert, label: t('cmd.convert'), disabled: !canAct, onClick: openConvert },
      { id: 'repair', testid: 'menu-repair', icon: IconRepair, label: t('cmd.repair'), disabled: !canAct, onClick: () => runRepair() },
      { id: 'info', testid: 'menu-info', icon: IconComment, label: t('cmd.info'), keys: 'Alt+Enter', disabled: showStart || !archive, onClick: () => setDialog({ type: 'info' }) },
    ],
    tools: [
      { id: 'find', testid: 'tool-find', icon: IconSearch, label: t('tools.find'), keys: 'Ctrl+Shift+F', disabled: showStart, onClick: openFind },
      { id: 'compare', testid: 'tool-compare', icon: IconCompare, label: t('tools.compare'), disabled: showStart, onClick: openCompare },
      { separator: true },
      { id: 'hash', testid: 'tool-hash', icon: IconHash, label: t('toolbar.hash'), onClick: () => setDialog({ type: 'hash', initial: sourcesFromSelection() }) },
      { id: 'entryHash', testid: 'tool-entry-hash', icon: IconFingerprint, label: t('tools.entryHash'), disabled: showStart || !archive, onClick: openEntryHashes },
      { separator: true },
      { id: 'split', testid: 'tool-split', icon: IconSplit, label: t('toolbar.split'), onClick: () => setDialog({ type: 'split' }) },
      { id: 'join', testid: 'tool-join', icon: IconJoin, label: t('toolbar.join'), onClick: () => setDialog({ type: 'join' }) },
      isDesktop && !!appInfo?.sfx && { id: 'sfx', testid: 'tool-sfx', icon: IconArchive, label: t('toolbar.sfx'), onClick: makeSfx },
      { separator: true },
      { id: 'benchmark', testid: 'tool-benchmark', icon: IconGauge, label: t('toolbar.benchmark'), onClick: () => setDialog({ type: 'benchmark' }) },
      { id: 'settings', testid: 'tool-settings', icon: IconSettings, label: t('tools.settings'), keys: 'Ctrl+,', onClick: openSettings },
    ],
    help: [
      { id: 'guide', testid: 'menu-guide', icon: IconHelp, label: t('helpMenu.guide'), keys: 'F1', onClick: openGuide },
      { id: 'keys', testid: 'menu-keys', icon: IconKeyboard, label: t('helpMenu.keys'), onClick: () => setDialog({ type: 'keys' }) },
      { separator: true },
      { id: 'about', testid: 'menu-about', icon: IconInfo, label: t('helpMenu.about'), onClick: openAbout },
    ],
    unpack: [
      { id: 'unpackTo', testid: 'unpack-to', icon: IconUnpack, label: t('toolbar.unpackTo'), onClick: doUnpack },
      isDesktop && { id: 'unpackHere', testid: 'unpack-here', icon: IconDownload, label: t('toolbar.unpackHere'), onClick: () => quickExtract(selectedArchivePaths(), false) },
      isDesktop && { id: 'unpackNamed', testid: 'unpack-named', icon: IconFolderOpen, label: t('toolbar.unpackFolder'), onClick: () => quickExtract(selectedArchivePaths(), true) },
    ],
  };
  const MENU_BAR = [
    { id: 'file', testid: 'btn-file', icon: IconFile, label: t('menubar.file'), tip: t('tip.file') },
    { id: 'edit', testid: 'menubar-edit', icon: IconEdit, label: t('menubar.edit') },
    { id: 'view', testid: 'menubar-view', icon: IconEye, label: t('menubar.view') },
    { id: 'commands', testid: 'menubar-commands', icon: IconPack, label: t('menubar.commands') },
    { id: 'tools', testid: 'btn-tools', icon: IconWrench, label: t('menubar.tools'), tip: t('tip.tools') },
    { id: 'help', testid: 'menubar-help', icon: IconHelp, label: t('menubar.help') },
  ];
  const MENU_WIDTH = { file: 290, unpack: 230 };
  const menuTestid = (name) => ({ commands: 'commands-menu', edit: 'edit-menu', view: 'view-menu', help: 'help-menu' }[name] ?? `${name}-menu`);

  return (
    <div className="app" {...webDropHandlers}>
      <input ref={fileInput} data-testid="web-file-input" type="file" multiple style={{ display: 'none' }} onChange={onWebPicked} />
      <input ref={folderInput} data-testid="web-folder-input" type="file" webkitdirectory="" style={{ display: 'none' }} onChange={onWebFiles} />

      <header className="titlerow" ref={titleRef} data-testid="titlebar" onMouseDown={startDragByHand}>
        <Brand />
        <button type="button" className={`menubar-item menubar-home${showStart ? ' current' : ''}`} data-testid="btn-start" title={t('tip.start')} aria-label={t('tip.start')} aria-pressed={!!showStart} disabled={startLocked || undecided} onClick={() => setStart(!showStart)}>
          <IconHome size={16} /><span className="menubar-label">{t('menubar.start')}</span>
        </button>
        <span className="menubar-sep" />
        <MenuBar menus={MENU_BAR} open={openMenu?.name} onOpen={openBarMenu} />
        <span className={`title-doc${archive && !showStart ? '' : ' empty'}`} data-testid="title-doc" title={archive?.info.path ?? ''}>
          {archive && !showStart ? baseName(archive.info.path) : ''}
        </span>
        <span className="title-drag" />
        <div className="title-panel-toggles" data-testid="panel-toggles">
          <button className={`tbtn sm${leftOpen && hasLeft ? ' on' : ''}`} data-testid="btn-left" title={t('tip.leftPanel')} aria-label={t('tip.leftPanel')} aria-pressed={leftOpen} disabled={!hasLeft} onClick={() => togglePanel('left')}><IconPanelLeft size={18} /></button>
          <button className={`tbtn sm${bottomOpen && inList ? ' on' : ''}`} data-testid="btn-bottom" title={t('tip.bottomPanel')} aria-label={t('tip.bottomPanel')} aria-pressed={bottomOpen} disabled={!inList} onClick={() => togglePanel('bottom')}><IconPanelBottom size={18} /></button>
          <button className={`tbtn sm${rightOpen && hasRight ? ' on' : ''}`} data-testid="btn-right" title={t('tip.rightPanel')} aria-label={t('tip.rightPanel')} aria-pressed={rightOpen} disabled={!hasRight} onClick={() => togglePanel('right')}><IconPanelRight size={18} /></button>
        </div>
        <WindowControls />
      </header>
      <div className="toolbar" ref={toolbarRef} data-testid="toolbar" onMouseDown={startDragByHand}>
        <div className="toolbar-group">
          <button className="tbtn" data-testid="btn-open" title={t('tip.open')} aria-label={t('tip.open')} onClick={openNow}><IconFolderOpen size={20} /></button>
        </div>
        <div className="tool-sep" />
        <div className="toolbar-group">
          <button className="tbtn" data-testid="btn-pack" title={t('tip.pack')} aria-label={t('tip.pack')} onClick={doPack}><IconPack size={20} /></button>
          <button className="tbtn" data-testid="btn-unpack" title={t('tip.unpack')} aria-label={t('tip.unpack')} disabled={!canAct} onClick={doUnpack}><IconUnpack size={20} /></button>
          <button className="tbtn narrow" data-testid="btn-unpack-more" title={t('tip.unpackMore')} aria-label={t('tip.unpackMore')} disabled={!canAct} onClick={(e) => toggleMenu('unpack', e)}><IconChevron size={14} /></button>
          <button className="tbtn" data-testid="btn-test" title={t('tip.test')} aria-label={t('tip.test')} disabled={!canAct} onClick={runTest}><IconTest size={20} /></button>
        </div>
        <div className="tool-sep" />
        <div className="toolbar-group">
          <button className="tbtn" data-testid="btn-view" title={t('tip.view')} aria-label={t('tip.view')} disabled={!canView} onClick={doView}><IconEye size={20} /></button>
          <button className="tbtn" data-testid="btn-add" title={t('tip.add')} aria-label={t('tip.add')} disabled={!canAdd} onClick={() => addToArchive('files')}><IconFilePlus size={20} /></button>
          <button className="tbtn" data-testid="btn-delete" title={t('tip.del')} aria-label={t('tip.del')} disabled={!canDelete} onClick={deleteAny}><IconTrash size={20} /></button>
          <button className="tbtn" data-testid="btn-update" title={t('tip.update')} aria-label={t('tip.update')} disabled={showStart || !archive || readOnly} onClick={openUpdate}><IconSync size={20} /></button>
        </div>
        <div className="tool-sep" />
        <div className="toolbar-group">
          <button className="tbtn" data-testid="btn-convert" title={t('tip.convert')} aria-label={t('tip.convert')} disabled={!canAct} onClick={openConvert}><IconConvert size={20} /></button>
          <button className="tbtn" data-testid="btn-repair" title={t('tip.repair')} aria-label={t('tip.repair')} disabled={!canAct} onClick={() => runRepair()}><IconRepair size={20} /></button>
          <button className="tbtn" data-testid="btn-info" title={t('tip.info')} aria-label={t('tip.info')} disabled={showStart || !archive} onClick={() => setDialog({ type: 'info' })}><IconComment size={20} /></button>
        </div>
        <div className="tool-sep" />
        <div className="toolbar-group">
          <button className="tbtn" data-testid="btn-find" title={t('tip.find')} aria-label={t('tip.find')} disabled={showStart} onClick={openFind}><IconSearch size={20} /></button>
          <button className="tbtn" data-testid="btn-compare" title={t('tip.compare')} aria-label={t('tip.compare')} disabled={showStart} onClick={openCompare}><IconCompare size={20} /></button>
          <button className="tbtn" data-testid="btn-hash" title={t('tip.hash')} aria-label={t('tip.hash')} onClick={() => (archive && !showStart ? openEntryHashes() : setDialog({ type: 'hash', initial: sourcesFromSelection() }))}><IconHash size={20} /></button>
          {!isDesktop && archive && <button className="tbtn" data-testid="btn-download" title={t('toolbar.download')} aria-label={t('toolbar.download')} onClick={async () => downloadBytes(await webFetch(archive.info.path), baseName(archive.info.path))}><IconDownload size={20} /></button>}
        </div>
        <div className="toolbar-spacer" />
        <div className="toolbar-group">
          <button className="tbtn" data-testid="btn-theme-cycle" title={t('tip.themeCycle')} aria-label={t('tip.themeCycle')} onClick={() => pickTheme(nextThemeId(theme))}><IconPalette size={22} /></button>
          <button className={`theme-drop${themeAuto ? ' on' : ''}`} data-testid="btn-theme" title={`${t('tip.theme')} — ${themeAuto ? t('theme.auto') : t(`theme.${theme}`)}`} aria-label={t('tip.theme')} onClick={openThemeMenu}>
            <i className="theme-drop-dot" aria-hidden="true" />
            <span className="theme-drop-name" data-testid="theme-current">{themeAuto ? t('theme.auto') : t(`theme.${theme}`)}</span>
            <span className="theme-drop-caret" aria-hidden="true"><IconChevron size={12} /></span>
          </button>
          <button className="tbtn" data-testid="btn-help" title={t('tip.help')} aria-label={t('tip.help')} onClick={openGuide}><IconHelp size={20} /></button>
          <button className="tbtn lang-btn" data-testid="btn-lang" title={`${t('tip.lang')} — ${lang === 'ko' ? 'English' : '한국어'}`} aria-label={lang === 'ko' ? 'English' : '한국어'} onClick={toggleLang}>
            {lang === 'ko' ? <IconFlagUK /> : <IconFlagKR />}
          </button>
          <button className="tbtn" data-testid="btn-settings" title={t('tip.settings')} aria-label={t('tip.settings')} onClick={openSettings}><IconSettings size={20} /></button>
          <button className="tbtn" data-testid="btn-about" title={t('tip.about')} aria-label={t('tip.about')} onClick={openAbout}><IconInfo size={20} /></button>
        </div>
      </div>
      {openMenu && createPortal(
        <div className={`portal-menu${openMenu.name === 'theme' ? ' theme-menu' : ''}`} style={openMenu.right != null ? { top: openMenu.top, right: openMenu.right } : { top: openMenu.top, left: openMenu.left }}>
          {MENUS[openMenu.name] && <MenuItems items={MENUS[openMenu.name]} testid={menuTestid(openMenu.name)} minWidth={MENU_WIDTH[openMenu.name] ?? 250} onDone={() => setOpenMenu(null)} />}
          {openMenu.name === 'theme' && (
            <div className="dropdown-menu theme-menu" role="menu" data-testid="theme-menu">
              <ThemeMenuList theme={theme} themeAuto={themeAuto} onAuto={pickAutoTheme} onPick={pickTheme} onCustomize={openCustomTheme} />
            </div>
          )}
        </div>,
        document.body,
      )}

      {showStart && (
        <StartScreen
          recent={settings.recent}
          onNew={() => openCreate([])}
          onOpen={openArchiveDialog}
          onBrowse={() => (folder ? openFolder(folder) : setStart(false))}
          onRecent={(p) => openArchive(p)}
          onForgetRecent={forgetRecent}
          onClearRecent={clearRecent}
          onPickFiles={() => fileInput.current.click()}
          onPickFolder={() => folderInput.current.click()}
          onGuide={openGuide}
          showAtStart={settings.showStart !== false}
          onShowAtStart={(on) => setSettings((v) => ({ ...v, showStart: on }))}
          background={{ kind: settings.startBg, transparency: settings.startBgTransparency, speed: settings.startBgSpeed, random: !!settings.startBgRandom, auto: !!settings.startBgAuto, interval: settings.startBgInterval }}
          onBackground={(patch) => setSettings((v) => ({ ...v, ...patch }))}
          layout={settings.startLayout}
          onLayout={(startLayout) => setSettings((v) => ({ ...v, startLayout }))}
        />
      )}
      {undecided && <div className="start" />}
      {!showStart && !undecided && (
      <>
      <main className="body">
        {hasLeft && (leftOpen ? (
          <>
            <aside className="sidebar narrow-side" data-testid="left-panel" style={{ width: sideWidth, flex: '0 0 auto' }} onContextMenu={leftPanelMenu}>
              <div className="panel-head" data-testid="left-head">
                <span className="panel-title"><IconPlaces size={16} />{t('panel.explorer')}</span>
                <button className="iconbtn fold-btn" data-testid="left-collapse" title={t('panel.collapse')} aria-label={t('panel.collapse')} onClick={() => togglePanel('left')}><IconCollapseLeftPanel size={16} /></button>
              </div>
              {isDesktop && (
                <div className="panel-tabs" role="tablist" data-testid="left-tabs">
                  {[['folders', IconFolder, t('panel.folders')], ['favorites', IconStar, t('favorites.title')], ['recent', IconClockBack, t('toolbar.recent')]].map(([id, Icon, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={leftTab === id} className={`panel-tab${leftTab === id ? ' on' : ''}`} data-testid={`left-tab-${id}`} onClick={() => pickLeftTab(id)}><Icon size={14} />{label}</button>
                  ))}
                </div>
              )}
              {(!isDesktop || leftTab === 'folders') && (
                <>
                  {isDesktop && <DriveBar current={archive ? archive.info.path : folder} onPick={pickTreeFolder} />}
                  <div className="sidebar-body">
                    {isDesktop
                      ? <DiskTree cwd={archive ? archive.info.path : folder} onPick={pickTreeFolder} onOpen={(p) => openArchive(p)} showHidden={settings.showHidden} version={treeVersion} />
                      : archive
                        ? <ArchiveTree root={tree} name={baseName(archive.info.path)} cwd={cwd} onPick={(p) => { setFilter(''); setCwd(p); setSelected(new Set()); }} />
                        : <DiskTree cwd={folder} onPick={openFolder} showHidden={settings.showHidden} />}
                  </div>
                </>
              )}
              {isDesktop && leftTab !== 'folders' && (
                <div className="sidebar-body place-list" data-testid={`left-list-${leftTab}`}>
                  {(leftTab === 'favorites' ? settings.favorites ?? [] : settings.recent).map((p) => {
                    const icon = fileIconFor(baseName(p));
                    const isArchive = looksLikeArchive(baseName(p));
                    return (
                      <div key={p} className={`place-row${archive?.info.path === p || (!archive && folder === p) ? ' on' : ''}`} data-place={p} title={p} onClick={() => openPlace(p)}>
                        <span className="place-icon">{isArchive && icon ? <img src={`./file-icons/${icon}.svg`} alt="" /> : isArchive ? <IconArchive size={16} /> : <IconFolder size={16} />}</span>
                        <span className="place-text"><span className="place-name">{baseName(p) || p}</span><span className="place-dir">{dirName(p)}</span></span>
                        {leftTab === 'favorites' && <button className="iconbtn sm place-remove" data-testid="favorite-remove" title={t('favorites.remove')} aria-label={t('favorites.remove')} onClick={(e) => { e.stopPropagation(); setSettings((v) => ({ ...v, favorites: toggleFavorite(v.favorites, p) })); }}><IconX size={13} /></button>}
                      </div>
                    );
                  })}
                  {leftTab === 'favorites' && !(settings.favorites ?? []).length && <div className="empty muted" data-testid="favorites-empty">{t('favorites.empty')}</div>}
                  {leftTab === 'recent' && !settings.recent.length && <div className="empty muted">{t('toolbar.noRecent')}</div>}
                </div>
              )}
            </aside>
            <div className="splitter" title={t('tip.resizePanel')} onMouseDown={(e) => startResize(e, 'left')} onDoubleClick={() => setSideWidth(SIDE_DEFAULT)} />
          </>
        ) : (
          <div className="panel-rail" data-testid="left-rail">
            <button className="iconbtn fold-btn" data-testid="left-expand" title={t('panel.expand')} aria-label={t('panel.expand')} onClick={() => togglePanel('left')}><IconExpandLeftPanel size={16} /></button>
            <span className="panel-rail-title" data-testid="left-rail-title"><IconPlaces size={16} /><span>{t('panel.explorer')}</span></span>
          </div>
        ))}
        <section className="main">
          <div className="tabstrip" data-testid="tabstrip">
            <div className="tabs-scroll" ref={tabsRef} data-testid="tabs-scroll" onScroll={measureTabs}>
              {/* On the desktop the folders are in the left panel: the middle holds archives only. */}
              {!isDesktop && (
                <button className={`ztab${archive ? '' : ' on'}`} data-testid="tab-files" data-tab="files" title={t('tab.list')} onClick={() => selectTab(null)}>
                  <IconFolderOpen size={15} />
                  <span className="ztab-name">{t('tab.list')}</span>
                </button>
              )}
              {tabs.map((tab) => {
                const name = baseName(tab.path);
                const icon = fileIconFor(name);
                const on = archive?.info.path === tab.path;
                return (
                  <div key={tab.path} className={`ztab${on ? ' on' : ''}`} data-tab={name} title={tab.path} onClick={() => selectTab(tab.path)}>
                    {icon ? <img src={`./file-icons/${icon}.svg`} alt="" /> : <IconArchive size={15} />}
                    <span className="ztab-name">{name}</span>
                    <button className="ztab-close" data-tab-close={name} title={t('tab.close')} aria-label={t('tab.close')} onClick={(e) => { e.stopPropagation(); closeTab(tab.path); }}><IconX size={12} /></button>
                  </div>
                );
              })}
            </div>
            <div className="tabs-nav">
              <button className="iconbtn sm" data-testid="tabs-prev" title={t('tab.prev')} aria-label={t('tab.prev')} disabled={!tabOverflow.left} onClick={() => scrollTabs(-1)}><IconArrowLeft size={14} /></button>
              <button className="iconbtn sm" data-testid="tabs-next" title={t('tab.next')} aria-label={t('tab.next')} disabled={!tabOverflow.right} onClick={() => scrollTabs(1)}><IconArrowRight size={14} /></button>
            </div>
          </div>
          {isDesktop && !archive ? centerWelcome : (<>
          <div className="pathbar">
            <button className="iconbtn sm" data-testid="btn-up" title={t('tip.up')} disabled={archive ? !cwd : !isDesktop} onClick={goUp}><IconBack size={15} /></button>
            <button className="iconbtn sm" data-testid="btn-refresh" title={t('tip.refresh')} disabled={!archive && !isDesktop} onClick={() => (archive ? reopen(archive.password, cwd) : refreshFolder())}><IconRefresh size={15} /></button>
            <div className="crumbs" data-testid="crumbs">
              {crumbs.map((c, i) => (
                <React.Fragment key={`${c.label}-${i}`}>
                  {i > 0 && <span className="crumb-sep">›</span>}
                  <button className={`crumb${i === crumbs.length - 1 ? ' current' : ''}`} title={c.label} onClick={c.go}>{c.label}</button>
                </React.Fragment>
              ))}
            </div>
            {!isDesktop && !archive && (
              <>
                <button className="iconbtn" data-testid="web-add-files" title={t('toolbar.addFiles')} aria-label={t('toolbar.addFiles')} onClick={() => fileInput.current.click()}><IconFilePlus size={17} /></button>
                <button className="iconbtn" data-testid="web-add-folder" title={t('toolbar.addFolder')} aria-label={t('toolbar.addFolder')} onClick={() => folderInput.current.click()}><IconFolderPlus size={17} /></button>
                <button className="iconbtn" data-testid="web-clear" title={t('toolbar.clearList')} aria-label={t('toolbar.clearList')} onClick={() => { for (const w of webItems) webRemove(w.path); setWebItems([]); setSelected(new Set()); }}><IconTrash size={17} /></button>
              </>
            )}
            <input ref={filterRef} className="filter-box" data-testid="filter" placeholder="🔍" title={t('tip.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          {(
            <div className="table-wrap" ref={tableRef} tabIndex={0} onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(new Set()); }} onContextMenu={listMenu}>
              <FileTable
                mode={archive ? 'archive' : 'files'}
                items={rows}
                selected={selected}
                sortKey={sort.key}
                descending={sort.descending}
                onSort={onSort}
                onRowClick={onRowClick}
                onRowOpen={onRowOpen}
                onRowMenu={(e, item) => {
                  if (!selected.has(item.key)) {
                    setSelected(new Set([item.key]));
                    anchor.current = item.key;
                  }
                  setMenu({ x: e.clientX, y: e.clientY, items: rowMenuItems(item) });
                }}
                showPath={searching}
              />
              {!rows.length && <div className="empty muted" data-testid="empty-note">{filter ? t('welcome.noMatch') : t('welcome.emptyFolder')}</div>}
            </div>
          )}
          </>)}
          {bottomOpen && (
            <>
              <div className="hsplitter" data-testid="bottom-splitter" title={t('tip.resizePanel')} onMouseDown={startBottomResize} onDoubleClick={() => setBottomHeight(BOTTOM_DEFAULT)} />
              <div className="bottom-wrap" style={{ height: bottomHeight }}>
                <BottomPanel
                  onCopied={() => toast('success', t('toast.copied'))}
                  tab={bottomTab}
                  onTab={setBottomTab}
                  log={log}
                  onClearLog={() => setLog([])}
                  find={findResult}
                  onClearFind={() => setFindResult(null)}
                  onOpenHit={openFindHit}
                  onFold={() => togglePanel('bottom')}
                  onFind={quickFind}
                  findWhere={findWhere}
                />
              </div>
            </>
          )}
          {!bottomOpen && inList && <BottomRail tab={bottomTab} log={log} find={findResult} onOpen={showBottom} />}
        </section>
        {hasRight && (rightOpen ? (
          <>
            <div className="splitter right" title={t('tip.resizePanel')} onMouseDown={(e) => startResize(e, 'right')} onDoubleClick={() => setInfoWidth(INFO_DEFAULT)} />
            <aside className="sidebar right-side" data-testid="right-panel" style={{ width: infoWidth, flex: '0 0 auto' }} onContextMenu={rightPanelMenu}>
              <div className="panel-head" data-testid="right-head">
                <span className="panel-title"><IconInfo size={16} />{t('panel.info')}</span>
                <button className="iconbtn fold-btn" data-testid="right-collapse" title={t('panel.collapse')} aria-label={t('panel.collapse')} onClick={() => togglePanel('right')}><IconCollapseRightPanel size={16} /></button>
              </div>
              <div className="panel-tabs" role="tablist" data-testid="right-tabs">
                {[['details', IconComment, t('panel.details')], ['preview', IconEye, t('panel.preview')]].map(([id, Icon, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={rightTab === id} className={`panel-tab${rightTab === id ? ' on' : ''}`} data-testid={`right-tab-${id}`} onClick={() => setRightTab(id)}><Icon size={14} />{label}</button>
                ))}
              </div>
              <div className="sidebar-body">
                {rightTab === 'details' && <InfoPanel archive={archive} selection={selectedRows} picked={picked.path === pickedPath ? picked.info : null} pickedLocked={picked.path === pickedPath && picked.locked} />}
                {rightTab === 'preview' && (archive && oneSelected && !oneSelected.isDir ? (
                  <div className="pane-preview" data-testid="pane-preview">
                    <div className="pane-preview-name" title={oneSelected.path}>{oneSelected.name}</div>
                    <PreviewContent
                      compact
                      archive={archive.info.path}
                      password={archive.password}
                      encoding={archive.encoding}
                      entry={{ path: oneSelected.path, name: oneSelected.name, size: oneSelected.size }}
                      onError={(e) => setPaneError(e.code ?? 'io')}
                    />
                    {paneError && <p className="hint warn" data-testid="pane-preview-error">{t(errorKey(paneError))}</p>}
                  </div>
                ) : <p className="hint panel-pad" data-testid="pane-preview-empty">{t('panel.previewEmpty')}</p>)}
              </div>
            </aside>
          </>
        ) : (
          <div className="panel-rail right" data-testid="right-rail">
            <button className="iconbtn fold-btn" data-testid="right-expand" title={t('panel.expand')} aria-label={t('panel.expand')} onClick={() => togglePanel('right')}><IconExpandRightPanel size={16} /></button>
            <span className="panel-rail-title" data-testid="right-rail-title"><IconInfo size={16} /><span>{t('panel.info')}</span></span>
          </div>
        ))}
      </main>

      </>
      )}

      <footer className="statusbar" data-testid="statusbar">
        <span className="status-text" data-testid="status-text">
          {showStart || undecided
            ? t('status.ready')
            : selected.size > 0
            ? `${t('status.selected', { count: selected.size })} · ${formatSize(selectedSize)}`
            : `${t('status.items', { count: rows.length })} · ${t('status.total', { size: formatSize(totalSize) })}`}
        </span>
        {archive && !showStart && (
          <span className="status-stats" data-testid="status-archive">
            <span className="stat" data-testid="status-format"><IconArchive size={13} />{archive.info.format.toUpperCase()}</span>
            {archive.info.volumes.length > 1 && <span className="stat" data-testid="status-volumes"><IconSplit size={13} />{t('status.volumes', { count: archive.info.volumes.length })}</span>}
            {archive.info.encrypted && <span className="stat badge"><IconLock size={13} />{t('status.encrypted')}</span>}
            {archive.info.solid && <span className="stat"><IconJoin size={13} />{t('status.solid')}</span>}
            {archive.info.hasRecovery && <span className="stat"><IconRepair size={13} />{t('status.recovery')}</span>}
            {readOnly && <span className="badge-ro" data-testid="status-readonly">{t('status.readOnly')}</span>}
            <select className="status-enc" data-testid="encoding" title={t('tip.encoding')} value={archive.encoding} onChange={(e) => openArchive(archive.info.path, { password: archive.password, encoding: e.target.value })}>
              {['auto', 'euc-kr', 'shift_jis', 'gbk', 'big5', 'utf-8', 'windows-1252'].map((enc) => <option key={enc} value={enc}>{t(`encoding.${enc}`)}</option>)}
            </select>
          </span>
        )}
        {log.length > 0 && (
          <button type="button" className="status-item" data-testid="status-log" title={t('view.log')} onClick={() => showBottom('log')}>
            <IconLog size={13} />{t('status.logCount', { count: log.length })}
          </button>
        )}
        <button type="button" className="status-item" data-testid="status-theme" title={t('tip.themeCycle')} onClick={() => pickTheme(nextThemeId(theme))}>
          <IconPalette size={13} />{themeAuto ? t('theme.auto') : t(`theme.${theme}`)}
        </button>
        <button type="button" className="status-item" data-testid="status-lang" title={t('tip.lang')} onClick={toggleLang}>
          <IconGlobe size={13} />{lang === 'ko' ? '한국어' : 'English'}
        </button>
        <ResizeGrip />
      </footer>

      {dragging && <div className="drop-veil" data-testid="drop-veil">{t('welcome.dropHere')}</div>}
      <ContextMenu open={!!menu} x={menu?.x ?? 0} y={menu?.y ?? 0} items={menu?.items ?? []} onClose={() => setMenu(null)} />
      <Tooltip />
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((l) => l.filter((x) => x.id !== id))} />

      {renderDialog()}
      {job && (
        <ProgressDialog
          title={t(`progress.${job.op}`)}
          done={job.done}
          total={job.total}
          name={job.name}
          cancelling={job.cancelling}
          onCancel={() => {
            setJob((j) => (j ? { ...j, cancelling: true } : j));
            job.cancel();
          }}
        />
      )}
    </div>
  );

  function onWebPicked(e) {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const then = webPick.current;
    if (then) {
      webPick.current = null;
      then(stageWebFiles(files));
      return;
    }
    receiveWebFiles(files);
  }

  function renderDialog() {
    if (!dialog) return null;
    const close = () => setDialog(null);
    switch (dialog.type) {
      case 'customTheme':
        return <CustomThemeDialog initial={dialog.initial} onChange={applyCustomTheme} onSave={dialog.onSave} onCancel={dialog.onCancel} />;
      case 'error':
        return <ErrorDialog code={dialog.code} detail={dialog.detail} stack={dialog.stack} onClose={close} />;
      case 'password':
        return <PasswordDialog wrong={dialog.wrong} onSubmit={dialog.onSubmit} onCancel={dialog.onCancel} />;
      case 'confirm':
        return <ConfirmDialog title={dialog.title} body={dialog.body} danger={dialog.danger} onYes={dialog.onYes} onNo={dialog.onNo} />;
      case 'prompt':
        return <PromptDialog title={dialog.title} label={dialog.label} initial={dialog.initial} onSubmit={dialog.onSubmit} onCancel={close} />;
      case 'create':
        return (
          <CreateDialog
            initial={dialog.initial}
            mode={dialog.mode}
            canSfx={isDesktop && !!appInfo?.sfx}
            windows={appInfo?.platform === 'windows'}
            onCancel={close}
            onAddWebFiles={pickWeb}
            onEstimate={(o) => run('estimate', o).promise}
            onCheckApp={(o) => run('appImageCheck', o).promise}
            onSubmit={(form, options) => (dialog.mode === 'convert' ? submitConvert(dialog.source, form, options) : submitCreate(form, options))}
          />
        );
      case 'createResult':
        return <CreateResult report={dialog.report} title={dialog.title} onClose={close} onOpen={(p) => { close(); openArchive(p); }} onReveal={reveal} />;
      case 'extract':
        return <ExtractDialog initial={dialog.initial} selectionCount={dialog.selectionCount} archiveCount={dialog.paths.length} onCancel={close} onSubmit={(form) => runExtract(dialog.paths, form, archive?.password)} />;
      case 'conflict':
        return <ConflictDialog names={dialog.names} onChoose={dialog.onChoose} onCancel={dialog.onCancel} />;
      case 'extractResult':
        return <ExtractResult report={dialog.report} onClose={close} onReveal={reveal} onDownloadZip={() => downloadExtractedAsZip(dialog.report)} onSaveFolder={() => saveExtractedToFolder(dialog.report)} />;
      case 'testResult':
        return <TestResult report={dialog.report} onClose={close} />;
      case 'repairResult':
        return <RepairResult report={dialog.report} onClose={close} onOpen={(p) => { close(); openArchive(p); }} />;
      case 'info':
        return <InfoDialog info={archive.info} onClose={close} onSaveComment={(comment) => modify({ comment }, t('toast.commentSaved'))} />;
      case 'preview':
        return (
          <PreviewDialog
            archive={archive.info.path}
            password={archive.password}
            encoding={archive.encoding}
            entry={dialog.entry}
            onClose={close}
            onOpenExternal={() => openExternal(dialog.entry)}
            onError={async (e) => {
              if (e.code === 'password_required' || e.code === 'wrong_password') {
                const entry = dialog.entry;
                const answer = await askPassword(e.code === 'wrong_password');
                if (answer) {
                  setArchive((a) => ({ ...a, password: answer }));
                  setDialog({ type: 'preview', entry });
                }
                return;
              }
              close();
              showError(e);
            }}
          />
        );
      case 'hash':
        return <HashDialog initial={dialog.initial} onRun={hashFiles} onAddWeb={pickWeb} onClose={close} onCopied={() => toast('success', t('toast.copied'))} />;
      case 'split':
        return <SplitDialog onRun={splitFile} onPickWeb={(then) => pickWeb('files', then)} onClose={close} />;
      case 'splitResult':
        return <SplitResult files={dialog.files} onClose={close} onReveal={reveal} />;
      case 'join':
        return <JoinDialog onRun={joinFiles} onPickWeb={(then) => pickWeb('files', then)} onClose={close} />;
      case 'benchmark':
        return <BenchmarkDialog onRun={benchmark} onClose={close} />;
      case 'find':
        return <FindDialog initial={dialog.initial} onRun={runFind} onPickWeb={pickWeb} onClose={close} />;
      case 'compare':
        return <CompareDialog initial={dialog.initial} onRun={runCompare} onPickWeb={pickWeb} onClose={close} />;
      case 'compareResult':
        return <CompareResult report={dialog.report} left={dialog.left} right={dialog.right} onClose={close} />;
      case 'update':
        return <UpdateDialog archiveName={baseName(archive.info.path)} onRun={runUpdate} onPickWeb={pickWeb} onClose={close} />;
      case 'entryHash':
        return <EntryHashDialog count={dialog.selection.length} onRun={(algorithms) => runEntryHashes(dialog.selection, algorithms)} onClose={close} onCopied={() => toast('success', t('toast.copied'))} />;
      case 'report':
        return <ReportDialog archiveName={baseName(archive.info.path)} onSave={saveReport} onClose={close} />;
      case 'keys':
        return <KeysDialog onClose={close} />;
      default:
        return null;
    }
  }
}

// Reads a drop, walking into folders where the browser lets us.
async function droppedFiles(dataTransfer) {
  const entries = [...(dataTransfer.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...(dataTransfer.files ?? [])];
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      if (prefix) Object.defineProperty(file, 'webkitRelativePath', { value: `${prefix}/${file.name}` });
      out.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      for (;;) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await walk(child, path);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

export { DEFAULT_SETTINGS };

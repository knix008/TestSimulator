import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { DEFAULT_MAKE, TOOLS, TOOL_GROUPS, RELIEF_SIZES, isVideoFile, runTask, toolById, toolValues, videoType } from '../src/lib/tasks.js';
import { loadLibrary, overLimit, putItem, removeItems, searchItems } from '../src/lib/library.js';
import { RESOURCES } from '../src/i18n.js';
import { DEFAULT_SETTINGS, normalize } from '../src/lib/settings.js';

const py = (f) => fs.readFileSync(`engine/mymeshmaker/tasks/${f}`, 'utf8');

describe('model tools', () => {
  it('names only tasks the engine has', () => {
    const table = py('__init__.py').match(/TASKS = \{([\s\S]*?)\n\}/)[1];
    for (const { id } of TOOLS) expect(table).toContain(`"${id}":`);
  });

  it('has every tool, option, choice and motion in both languages', () => {
    const clips = [...py('rigging.py').matchAll(/^ {4}"([a-z-]+)": \("[^"]+", "[^"]+", [\d.]+, (?:True|False)/gm)].map((m) => m[1]);
    expect(clips.length).toBe(33);
    for (const r of Object.values(RESOURCES)) {
      for (const g of TOOL_GROUPS) expect(r.tools.group[g]).toBeTruthy();
      for (const c of clips) expect(r.clip[c], c).toBeTruthy();
      for (const tool of TOOLS) {
        expect(r.tools.name[tool.id] && r.tools.tip[tool.id], tool.id).toBeTruthy();
        for (const o of tool.options) {
          expect(r.tools.opt[o.label || o.key], o.key).toBeTruthy();
          if (o.type === 'select' && !o.plain) for (const c of o.choices) expect(r.tools.choice[c], c).toBeTruthy();
        }
      }
    }
  });

  it('has the engine’s styles, poses and stages in both languages', () => {
    const src = py('__init__.py');
    const keys = (name) => [...src.match(new RegExp(`${name} = \\{([\\s\\S]*?)\\n\\}`))[1].matchAll(/"([a-z0-9-]+)": "/g)].map((m) => m[1]);
    const stages = new Set([...src.match(/STAGES = \{([\s\S]*?)\n\}/)[1].matchAll(/\("([a-z]+)", \d/g)].map((m) => m[1]));
    for (const r of Object.values(RESOURCES)) {
      for (const s of keys('STYLES')) expect(r.make.styles[s], s).toBeTruthy();
      for (const s of keys('POSES')) expect(r.make.poses[s], s).toBeTruthy();
      for (const s of stages) expect(r.stage[s], s).toBeTruthy();
    }
  });

  it('starts from the defaults and keeps what was chosen', () => {
    expect(toolValues(toolById('remesh'), { faces: 5000, junk: 1 })).toEqual({ faces: 5000, topology: 'triangle', textureSize: 2048 });
    expect(toolById('gone').id).toBe(TOOLS[0].id);
    expect(Object.keys(RELIEF_SIZES)).toEqual(toolById('relief').options[0].choices);
  });

  it('uploads the files first, then runs the task on them', async () => {
    vi.useFakeTimers();
    const client = {
      upload: vi.fn(async (name) => `id-${name}`), task: vi.fn(async () => 'j'), cancel: vi.fn(),
      job: vi.fn(async () => ({ state: 'done', files: ['result.glb'] })), file: vi.fn(async () => new Uint8Array([7])),
    };
    const p = runTask(client, { kind: 'rig', files: [{ name: 'a.glb', data: new Uint8Array(1) }], options: { clips: 'walk' } });
    await vi.advanceTimersByTimeAsync(500);
    const r = await p;
    vi.useRealTimers();
    expect(client.task.mock.calls[0][0]).toMatchObject({ kind: 'rig', inputs: ['id-a.glb'], options: { clips: 'walk' } });
    expect([...r.files['result.glb']]).toEqual([7]);
  });
});

describe('creating', () => {
  it('knows videos by their extension', () => {
    expect(isVideoFile('Walk.MOV')).toBe(true);
    expect(isVideoFile('photo.png')).toBe(false);
    expect(videoType('a.webm')).toBe('video/webm');
  });

  it('keeps the create settings and drops values of the wrong type', () => {
    const s = normalize({ make: { mode: 'video', frames: '40', prompt: 'a cat' } });
    expect(s.make).toEqual({ ...DEFAULT_MAKE, mode: 'video', prompt: 'a cat' });
    expect(normalize({ rightTab: 'tools' }).rightTab).toBe('tools');
    expect(DEFAULT_SETTINGS.model).toBe('triposr');
  });
});

describe('library', () => {
  const items = [
    { id: 'a', name: 'fox.glb', kind: 'conversion', prompt: 'a red fox', at: 1 },
    { id: 'b', name: 'mug.obj', kind: 'model', star: true, at: 0 },
    { id: 'c', name: 'robot.glb', kind: 'conversion', modelName: 'TripoSR', at: 3 },
  ];

  it('finds by name, prompt and model, and filters', () => {
    const ids = (q) => searchItems(items, q).map((x) => x.id);
    expect(ids({ text: 'red FOX' })).toEqual(['a']);
    expect(ids({ text: 'triposr' })).toEqual(['c']);
    expect(ids({ filter: 'star' })).toEqual(['b']);
    expect(ids({ filter: 'made' })).toEqual(['a', 'c']);
    expect(ids({ filter: 'opened' })).toEqual(['b']);
  });

  it('gives up the oldest items over the limit, never starred ones', () => {
    expect(overLimit(items, 2)).toEqual(['a']);
    expect(overLimit(items, 3)).toEqual([]);
  });

  it('keeps, lists newest first and removes', async () => {
    for (const x of items) await putItem(x);
    expect((await loadLibrary()).map((x) => x.id)).toEqual(['c', 'a', 'b']);
    await removeItems(['c']);
    expect((await loadLibrary()).map((x) => x.id)).toEqual(['a', 'b']);
  });
});

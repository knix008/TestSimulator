// CAM stock from an existing solid: the job's stock becomes a chosen body (a casting, a forging, the part as an
// earlier setup left it), optionally grown all round. The operations' clearance and safe heights stand on its top
// and the machining simulation starts from its material only (cam-stock.js). Loaded after cam.js.
import { defineCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { currentJob } from './cam.js';

const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);

/** Bodies that can be a job's stock: selected objects with a solid shape that are not CAM objects. */
const stockCandidates = (app) => {
  if (!app.hasDoc()) return [];
  const doc = app.doc();
  return (app.selectedObjects?.() ?? []).filter((n) => { const o = doc.get(n); return o && !o.type.startsWith('cam.') && app.hasShape(n); });
};

/** Makes `solid` the stock of `job` (grown by `offset`); one undo step. */
export function setStockSolid(doc, job, solid, offset = 0) {
  doc.transact('cam.stockFromSolid', () => {
    doc.setProp(job, 'StockType', 'solid');
    doc.setProp(job, 'StockSolid', solid);
    doc.setProp(job, 'StockOffset', Math.max(0, Number(offset) || 0));
  });
}

defineCommand('cam.stockFromSolid', {
  icon: 'camStockSolid', ko: '입체를 소재로', en: 'Stock from a solid',
  tipKo: '고른 입체(주조품·앞 공정의 모양)를 작업의 소재로 씁니다. 덧살만큼 사방으로 키울 수 있고, 이동·안전 높이와 가공 시뮬레이션이 이 소재를 따릅니다.',
  tipEn: 'Uses the selected body (a casting, the shape after an earlier setup) as the job’s stock, optionally grown all round. Clearance and safe heights and the machining simulation follow it.',
  enabled: (app) => Boolean(currentJob(app)) && stockCandidates(app).some((n) => n !== app.doc().get(currentJob(app))?.props.Model),
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app);
    const solid = stockCandidates(app).find((n) => n !== doc.get(job).props.Model);
    const v = await app.form({ ko: '입체를 소재로', en: 'Stock from a solid', icon: 'camStockSolid', fields: [
      { kind: 'note', ko: `소재 입체: ${doc.get(solid).label}`, en: `Stock solid: ${doc.get(solid).label}` },
      { key: 'offset', kind: 'length', ko: '덧살 (사방)', en: 'Offset (all round)', value: Number(doc.get(job).props.StockOffset) || 0, min: 0 },
    ] });
    if (!v) return null;
    setStockSolid(doc, job, solid, v.offset);
    app.setVisibility?.([solid], false);
    await app.recompute?.();
    const r = doc.results.get(job);
    if (r?.error) app.notify?.('error', T(app, `소재를 만들 수 없습니다: ${r.error}`, `The stock can not be made: ${r.error}`));
    else if (r?.job) {
      const s = r.job.stock;
      app.report?.(T(app, `소재: ${doc.get(solid).label}, 크기 ${(s.x1 - s.x0).toFixed(2)} × ${(s.y1 - s.y0).toFixed(2)} × ${(s.z1 - s.z0).toFixed(2)} mm`, `Stock: ${doc.get(solid).label}, size ${(s.x1 - s.x0).toFixed(2)} × ${(s.y1 - s.y0).toFixed(2)} × ${(s.z1 - s.z0).toFixed(2)} mm`), 'log');
    }
    return job;
  },
});

// Beside the job on the first toolbar would widen it: the stock command goes into the "CAM tools" flyout and the menu.
{
  const wb = extendWorkbench('cam', {});
  const fly = wb?.toolbars.flatMap((t) => t.items).find((it) => it?.flyout?.includes('cam.setupSheet'));
  if (fly && !fly.flyout.includes('cam.stockFromSolid')) fly.flyout.unshift('cam.stockFromSolid');
  const menu = wb?.menus.find((m) => m.id === 'cam');
  if (menu && !menu.items.includes('cam.stockFromSolid')) menu.items.splice(menu.items.indexOf('cam.tool') + 1, 0, 'cam.stockFromSolid');
}

export const CAM_STOCK_SOLID_LOADED = true;

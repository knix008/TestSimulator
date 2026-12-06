/**
 * A page opened straight from the files, or from a server that is not
 * mysysmon-web, cannot read the machine: a browser does not hand out CPU or
 * disk figures. This probe reports the little it may - the core count, the
 * rounded memory size, the battery - and marks the snapshot `browserOnly`
 * so the window can say how to see the rest.
 */

export function createBrowserProbe(scope = globalThis) {
  let seq = 0;
  let battery = null;
  let batteryAsked = false;
  const started = Date.now();
  const history = [];

  const readBattery = async () => {
    if (batteryAsked) return battery;
    batteryAsked = true;
    try {
      const manager = await scope.navigator?.getBattery?.();
      if (manager) battery = manager;
    } catch {
      battery = null;
    }
    return battery;
  };

  return {
    async snapshot(since = 0) {
      seq += 1;
      const nav = scope.navigator || {};
      const manager = await readBattery();
      const time = Date.now();
      const batteryJson =
        manager && Number.isFinite(manager.level)
          ? {
              percent: Math.round(manager.level * 100),
              charging: Boolean(manager.charging),
              plugged: Boolean(manager.charging) || manager.level >= 1,
              secondsLeft: Number.isFinite(manager.dischargingTime) ? manager.dischargingTime : null,
            }
          : null;
      const cores = Number(nav.hardwareConcurrency) || 0;
      const deviceGb = Number(nav.deviceMemory) || 0;
      history.push({ seq, time, battery: batteryJson?.percent ?? null });
      if (history.length > 600) history.shift();
      const newer = history.filter((point) => point.seq > since);
      const column = (name) => newer.map((point) => point[name] ?? null);
      return {
        seq,
        time,
        browserOnly: true,
        uptime: null,
        intervalMs: null,
        info: {
          hostName: scope.location?.hostname || "",
          os: nav.userAgentData?.platform || nav.platform || "",
          osVersion: "",
          longOsVersion: nav.userAgentData?.platform || nav.platform || "",
          kernel: "",
          arch: "",
          cpuBrand: "",
          logicalCores: cores,
          physicalCores: null,
          deviceMemoryGb: deviceGb || null,
          bootTime: null,
          platform: "browser",
          pageOpenedAt: started,
        },
        cpu: { usage: null, freq: null, cores: [], load: null },
        memory: { total: deviceGb ? deviceGb * 1024 ** 3 : null, used: null, available: null, percent: null, swapTotal: 0, swapUsed: 0, swapPercent: null },
        disk: { total: 0, available: 0, used: 0, percent: null, read: null, write: null, list: [] },
        network: { rx: null, tx: null, interfaces: [] },
        processes: { count: null },
        sensors: [],
        temperature: null,
        battery: batteryJson,
        peaks: {},
        history: {
          seq: newer.map((point) => point.seq),
          time: newer.map((point) => point.time),
          battery: column("battery"),
        },
      };
    },
    async processes() {
      return { seq, total: 0, sort: "cpu", list: [], browserOnly: true };
    },
  };
}

//! One pass over the machine. The sampler owns the sysinfo tables so that
//! counters (CPU time, disk and network bytes) can be turned into rates
//! between two passes.

use crate::battery::{self, Battery};
use crate::history::{number, History, Point, SERIES_COUNT};
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Components, CpuRefreshKind, DiskKind, Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, System};

/// Sensors and the battery change slowly and can be costly to ask (WMI,
/// `pmset`), so they are read every few passes rather than every one.
const SLOW_EVERY: u64 = 5;

pub struct Sampler {
  sys: System,
  disks: Disks,
  networks: Networks,
  components: Components,
  history: History,
  last: Option<Instant>,
  seq: u64,
  latest: Value,
  info: Value,
  battery: Option<Battery>,
  sensors: Vec<Sensor>,
}

#[derive(Clone, Debug)]
struct Sensor {
  label: String,
  temp: f64,
  max: f64,
  critical: f64,
}

/// Interfaces that only talk to this machine are left out of the totals.
pub fn is_loopback(name: &str) -> bool {
  let lower = name.to_ascii_lowercase();
  lower == "lo" || lower.starts_with("lo0") || lower.contains("loopback")
}

/// Percent of `part` in `whole`, or NaN when there is no whole.
pub fn percent(part: f64, whole: f64) -> f64 {
  if whole > 0.0 {
    (part / whole * 100.0).clamp(0.0, 100.0)
  } else {
    f64::NAN
  }
}

/// Bytes per second from a byte count over a span; a span of zero is treated as one second.
pub fn rate(bytes: u64, elapsed: Duration) -> f64 {
  let secs = elapsed.as_secs_f64();
  if secs > 0.05 {
    bytes as f64 / secs
  } else {
    bytes as f64
  }
}

fn now_ms() -> u64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn disk_kind(kind: DiskKind) -> &'static str {
  match kind {
    DiskKind::SSD => "ssd",
    DiskKind::HDD => "hdd",
    _ => "unknown",
  }
}

fn text(value: &std::ffi::OsStr) -> String {
  value.to_string_lossy().into_owned()
}

impl Default for Sampler {
  fn default() -> Self {
    Self::new()
  }
}

impl Sampler {
  pub fn new() -> Self {
    let mut sys = System::new();
    sys.refresh_cpu_list(CpuRefreshKind::nothing().with_cpu_usage().with_frequency());
    let info = static_info(&sys);
    Self {
      sys,
      disks: Disks::new_with_refreshed_list(),
      networks: Networks::new_with_refreshed_list(),
      components: Components::new(),
      history: History::default(),
      last: None,
      seq: 0,
      latest: Value::Null,
      info,
      battery: None,
      sensors: Vec::new(),
    }
  }

  pub fn seq(&self) -> u64 {
    self.seq
  }

  /// What does not change while the program runs: names, versions, core counts.
  pub fn info(&self) -> &Value {
    &self.info
  }

  /// The newest snapshot, or null before the first pass.
  pub fn latest(&self) -> &Value {
    &self.latest
  }

  pub fn history(&self) -> &History {
    &self.history
  }

  /// The newest snapshot plus the history points newer than `since`.
  pub fn snapshot(&self, since: u64) -> Value {
    let mut out = if self.latest.is_null() { json!({ "seq": 0 }) } else { self.latest.clone() };
    out["info"] = self.info.clone();
    out["history"] = self.history.since(since);
    out
  }

  /// Read everything once, turn counters into rates, and remember the result.
  pub fn sample(&mut self) -> &Value {
    let started = Instant::now();
    let elapsed = self.last.map(|last| started.duration_since(last)).unwrap_or(Duration::from_secs(1));
    self.last = Some(started);
    self.seq += 1;
    let slow = self.seq == 1 || self.seq % SLOW_EVERY == 0;

    self.sys.refresh_cpu_specifics(CpuRefreshKind::nothing().with_cpu_usage().with_frequency());
    self.sys.refresh_memory();
    self.sys.refresh_processes_specifics(
      ProcessesToUpdate::All,
      true,
      ProcessRefreshKind::nothing().with_cpu().with_memory(),
    );
    self.disks.refresh(true);
    self.networks.refresh(true);
    if slow {
      self.battery = battery::read();
      if self.components.list().is_empty() && self.seq == 1 {
        self.components.refresh(true);
      } else {
        self.components.refresh(false);
      }
      self.sensors = self
        .components
        .list()
        .iter()
        .filter_map(|component| {
          let temp = f64::from(component.temperature()?);
          if !temp.is_finite() || temp <= 0.0 {
            return None;
          }
          Some(Sensor {
            label: component.label().to_string(),
            temp,
            max: component.max().map(f64::from).unwrap_or(f64::NAN),
            critical: component.critical().map(f64::from).unwrap_or(f64::NAN),
          })
        })
        .collect();
    }

    // CPU
    let cpus = self.sys.cpus();
    let usage = f64::from(self.sys.global_cpu_usage());
    let freq = if cpus.is_empty() { 0.0 } else { cpus.iter().map(|cpu| cpu.frequency() as f64).sum::<f64>() / cpus.len() as f64 };
    let cores: Vec<Value> = cpus.iter().map(|cpu| json!({ "usage": number(f64::from(cpu.cpu_usage())), "freq": cpu.frequency() })).collect();
    let load = System::load_average();

    // Memory
    let total = self.sys.total_memory() as f64;
    let available = self.sys.available_memory() as f64;
    let used = if available > 0.0 { (total - available).max(0.0) } else { self.sys.used_memory() as f64 };
    let swap_total = self.sys.total_swap() as f64;
    let swap_used = self.sys.used_swap() as f64;

    // Disks: space on every fixed volume, and the bytes moved since the last pass.
    let mut disk_total = 0.0;
    let mut disk_free = 0.0;
    let mut read_bytes = 0u64;
    let mut write_bytes = 0u64;
    let mut disks = Vec::new();
    for disk in self.disks.list() {
      let usage = disk.usage();
      read_bytes += usage.read_bytes;
      write_bytes += usage.written_bytes;
      let size = disk.total_space() as f64;
      let free = disk.available_space() as f64;
      if !disk.is_removable() {
        disk_total += size;
        disk_free += free;
      }
      disks.push(json!({
        "name": text(disk.name()),
        "mount": disk.mount_point().to_string_lossy(),
        "fs": text(disk.file_system()),
        "kind": disk_kind(disk.kind()),
        "removable": disk.is_removable(),
        "readOnly": disk.is_read_only(),
        "total": size,
        "available": free,
        "used": (size - free).max(0.0),
        "percent": number(percent(size - free, size)),
        "read": number(rate(usage.read_bytes, elapsed)),
        "write": number(rate(usage.written_bytes, elapsed)),
      }));
    }
    let disk_read = rate(read_bytes, elapsed);
    let disk_write = rate(write_bytes, elapsed);

    // Network
    let mut rx = 0u64;
    let mut tx = 0u64;
    let mut interfaces = Vec::new();
    let mut names: Vec<&String> = self.networks.list().keys().collect();
    names.sort();
    for name in names {
      let data = &self.networks.list()[name];
      if is_loopback(name) {
        continue;
      }
      rx += data.received();
      tx += data.transmitted();
      if data.total_received() == 0 && data.total_transmitted() == 0 {
        continue;
      }
      let ips: Vec<String> = data.ip_networks().iter().map(|ip| format!("{}/{}", ip.addr, ip.prefix)).collect();
      interfaces.push(json!({
        "name": name,
        "rx": number(rate(data.received(), elapsed)),
        "tx": number(rate(data.transmitted(), elapsed)),
        "rxTotal": data.total_received(),
        "txTotal": data.total_transmitted(),
        "mac": data.mac_address().to_string(),
        "ips": ips,
        "mtu": data.mtu(),
      }));
    }
    let net_rx = rate(rx, elapsed);
    let net_tx = rate(tx, elapsed);

    // Processes
    let process_count = self.sys.processes().len();

    // Sensors and battery
    let hottest = self.sensors.iter().map(|sensor| sensor.temp).fold(f64::NAN, f64::max);
    let sensors: Vec<Value> = self
      .sensors
      .iter()
      .map(|sensor| json!({ "label": sensor.label, "temp": number(sensor.temp), "max": number(sensor.max), "critical": number(sensor.critical) }))
      .collect();
    let battery_json = self.battery.as_ref().map(|battery| {
      json!({ "percent": battery.percent, "charging": battery.charging, "plugged": battery.plugged, "secondsLeft": battery.seconds_left })
    });

    let memory_percent = percent(used, total);
    let swap_percent = percent(swap_used, swap_total);
    let disk_percent = percent(disk_total - disk_free, disk_total);
    let time = now_ms();
    let mut values = [f64::NAN; SERIES_COUNT];
    values.copy_from_slice(&[
      usage,
      memory_percent,
      swap_percent,
      disk_percent,
      disk_read,
      disk_write,
      disk_read + disk_write,
      net_rx,
      net_tx,
      net_rx + net_tx,
      process_count as f64,
      hottest,
      self.battery.as_ref().map(|battery| battery.percent).unwrap_or(f64::NAN),
      if load.one > 0.0 || load.five > 0.0 { load.one } else { f64::NAN },
    ]);
    self.history.push(Point { seq: self.seq, time, values });

    self.latest = json!({
      "seq": self.seq,
      "time": time,
      "elapsedMs": elapsed.as_millis() as u64,
      "uptime": System::uptime(),
      "cpu": {
        "usage": number(usage),
        "freq": number(freq),
        "cores": cores,
        "load": if load.one > 0.0 || load.five > 0.0 { json!([number(load.one), number(load.five), number(load.fifteen)]) } else { Value::Null },
      },
      "memory": {
        "total": total,
        "used": used,
        "available": available,
        "percent": number(memory_percent),
        "swapTotal": swap_total,
        "swapUsed": swap_used,
        "swapPercent": number(swap_percent),
      },
      "disk": {
        "total": disk_total,
        "available": disk_free,
        "used": (disk_total - disk_free).max(0.0),
        "percent": number(disk_percent),
        "read": number(disk_read),
        "write": number(disk_write),
        "list": disks,
      },
      "network": {
        "rx": number(net_rx),
        "tx": number(net_tx),
        "interfaces": interfaces,
      },
      "processes": { "count": process_count },
      "sensors": sensors,
      "temperature": number(hottest),
      "battery": battery_json,
      "peaks": {
        "diskIo": number(self.history.peak("diskIo")),
        "network": number(self.history.peak("network")),
        "processes": number(self.history.peak("processes")),
      },
      "sampleMs": started.elapsed().as_millis() as u64,
    });
    &self.latest
  }

  /// Running processes, sorted and cut to `limit`. CPU is a share of the whole
  /// machine, so every process together adds up to the CPU figure.
  pub fn processes(&self, sort: &str, limit: usize, filter: &str) -> Value {
    let cores = self.sys.cpus().len().max(1) as f64;
    let needle = filter.trim().to_lowercase();
    let mut rows: Vec<(u32, String, f64, u64, u64, String)> = self
      .sys
      .processes()
      .values()
      .filter_map(|process| {
        let name = text(process.name());
        if !needle.is_empty() && !name.to_lowercase().contains(&needle) && !process.pid().to_string().contains(&needle) {
          return None;
        }
        Some((
          process.pid().as_u32(),
          name,
          f64::from(process.cpu_usage()) / cores,
          process.memory(),
          process.run_time(),
          format!("{:?}", process.status()),
        ))
      })
      .collect();
    let total = rows.len();
    sort_rows(&mut rows, sort);
    rows.truncate(limit.max(1));
    let list: Vec<Value> = rows
      .into_iter()
      .map(|(pid, name, cpu, memory, run_time, status)| {
        json!({ "pid": pid, "name": name, "cpu": number(cpu), "memory": memory, "runTime": run_time, "status": status })
      })
      .collect();
    json!({ "seq": self.seq, "total": total, "sort": sort, "list": list })
  }
}

type Row = (u32, String, f64, u64, u64, String);

/// cpu and memory sort largest first; name and pid sort ascending.
pub fn sort_rows(rows: &mut [Row], sort: &str) {
  match sort {
    "memory" => rows.sort_by(|a, b| b.3.cmp(&a.3).then(a.0.cmp(&b.0))),
    "name" => rows.sort_by(|a, b| a.1.to_lowercase().cmp(&b.1.to_lowercase()).then(a.0.cmp(&b.0))),
    "pid" => rows.sort_by(|a, b| a.0.cmp(&b.0)),
    _ => rows.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal).then(b.3.cmp(&a.3))),
  }
}

fn static_info(sys: &System) -> Value {
  let cpus = sys.cpus();
  let brand = cpus.first().map(|cpu| cpu.brand().trim().to_string()).unwrap_or_default();
  json!({
    "hostName": System::host_name().unwrap_or_default(),
    "os": System::name().unwrap_or_default(),
    "osVersion": System::os_version().unwrap_or_default(),
    "longOsVersion": System::long_os_version().unwrap_or_default(),
    "kernel": System::kernel_version().unwrap_or_default(),
    "arch": System::cpu_arch(),
    "cpuBrand": brand,
    "cpuVendor": cpus.first().map(|cpu| cpu.vendor_id().to_string()).unwrap_or_default(),
    "physicalCores": System::physical_core_count(),
    "logicalCores": cpus.len(),
    "bootTime": System::boot_time(),
    "platform": std::env::consts::OS,
  })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn loopback_names() {
    assert!(is_loopback("lo"));
    assert!(is_loopback("lo0"));
    assert!(is_loopback("Loopback Pseudo-Interface 1"));
    assert!(!is_loopback("eth0"));
    assert!(!is_loopback("Wi-Fi"));
  }

  #[test]
  fn percent_and_rate() {
    assert_eq!(percent(25.0, 100.0), 25.0);
    assert!(percent(1.0, 0.0).is_nan());
    assert_eq!(percent(150.0, 100.0), 100.0);
    assert_eq!(rate(2000, Duration::from_secs(2)), 1000.0);
    assert_eq!(rate(500, Duration::from_millis(10)), 500.0);
  }

  #[test]
  fn sort_orders() {
    let mut rows: Vec<Row> = vec![
      (3, "beta".into(), 5.0, 100, 0, String::new()),
      (1, "Alpha".into(), 20.0, 50, 0, String::new()),
      (2, "gamma".into(), 1.0, 900, 0, String::new()),
    ];
    sort_rows(&mut rows, "cpu");
    assert_eq!(rows.iter().map(|row| row.0).collect::<Vec<_>>(), vec![1, 3, 2]);
    sort_rows(&mut rows, "memory");
    assert_eq!(rows.iter().map(|row| row.0).collect::<Vec<_>>(), vec![2, 3, 1]);
    sort_rows(&mut rows, "name");
    assert_eq!(rows.iter().map(|row| row.0).collect::<Vec<_>>(), vec![1, 3, 2]);
    sort_rows(&mut rows, "pid");
    assert_eq!(rows.iter().map(|row| row.0).collect::<Vec<_>>(), vec![1, 2, 3]);
  }

  #[test]
  fn a_real_pass_fills_every_section() {
    let mut sampler = Sampler::new();
    sampler.sample();
    std::thread::sleep(Duration::from_millis(250));
    let snap = sampler.sample().clone();
    assert_eq!(snap["seq"], json!(2));
    assert!(snap["memory"]["total"].as_f64().unwrap() > 0.0);
    assert!(snap["cpu"]["cores"].as_array().unwrap().len() >= 1);
    assert!(snap["processes"]["count"].as_u64().unwrap() > 0);
    let usage = snap["cpu"]["usage"].as_f64().unwrap();
    assert!((0.0..=100.0).contains(&usage));
    let full = sampler.snapshot(0);
    assert_eq!(full["history"]["seq"], json!([1, 2]));
    assert!(full["info"]["logicalCores"].as_u64().unwrap() >= 1);
    let since = sampler.snapshot(2);
    assert_eq!(since["history"]["seq"], json!([]));
    let procs = sampler.processes("memory", 5, "");
    let list = procs["list"].as_array().unwrap();
    assert!(!list.is_empty() && list.len() <= 5);
    let first = list[0]["memory"].as_u64().unwrap();
    assert!(list.iter().all(|row| row["memory"].as_u64().unwrap() <= first));
  }
}

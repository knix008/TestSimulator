//! Battery charge, read the cheapest way each system offers. sysinfo has no
//! battery, and a crate for one would weigh more than these few calls.

#[derive(Clone, Debug, PartialEq)]
pub struct Battery {
  /// 0-100.
  pub percent: f64,
  pub charging: bool,
  /// Running on mains power, whether or not the battery is still filling.
  pub plugged: bool,
  /// Seconds left on battery, when the system estimates it.
  pub seconds_left: Option<u64>,
}

#[cfg(windows)]
pub fn read() -> Option<Battery> {
  #[repr(C)]
  #[derive(Default)]
  struct SystemPowerStatus {
    ac_line_status: u8,
    battery_flag: u8,
    battery_life_percent: u8,
    system_status_flag: u8,
    battery_life_time: u32,
    battery_full_life_time: u32,
  }
  #[link(name = "kernel32")]
  extern "system" {
    fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
  }
  let mut status = SystemPowerStatus::default();
  // SAFETY: the struct matches SYSTEM_POWER_STATUS and lives for the call.
  let ok = unsafe { GetSystemPowerStatus(&mut status) };
  if ok == 0 {
    return None;
  }
  parse_windows(status.ac_line_status, status.battery_flag, status.battery_life_percent, status.battery_life_time)
}

/// 128 in the flags means "no system battery"; 255 means the system cannot tell.
pub fn parse_windows(ac: u8, flags: u8, percent: u8, seconds: u32) -> Option<Battery> {
  if flags == 255 || flags & 128 != 0 || percent > 100 {
    return None;
  }
  Some(Battery {
    percent: f64::from(percent),
    charging: flags & 8 != 0,
    plugged: ac == 1,
    seconds_left: if seconds == u32::MAX { None } else { Some(u64::from(seconds)) },
  })
}

#[cfg(target_os = "linux")]
pub fn read() -> Option<Battery> {
  use std::fs;
  let root = std::path::Path::new("/sys/class/power_supply");
  let mut plugged = false;
  let mut found: Option<Battery> = None;
  for entry in fs::read_dir(root).ok()?.flatten() {
    let path = entry.path();
    let kind = fs::read_to_string(path.join("type")).unwrap_or_default();
    match kind.trim() {
      "Mains" | "USB" => {
        if fs::read_to_string(path.join("online")).map(|text| text.trim() == "1").unwrap_or(false) {
          plugged = true;
        }
      }
      "Battery" => {
        if found.is_some() {
          continue;
        }
        let capacity = fs::read_to_string(path.join("capacity")).ok();
        let status = fs::read_to_string(path.join("status")).unwrap_or_default();
        found = parse_linux(capacity.as_deref(), &status);
      }
      _ => {}
    }
  }
  found.map(|battery| Battery { plugged: plugged || battery.plugged, ..battery })
}

/// `capacity` is a bare percentage; `status` is Charging, Discharging, Full or Not charging.
pub fn parse_linux(capacity: Option<&str>, status: &str) -> Option<Battery> {
  let percent: f64 = capacity?.trim().parse().ok()?;
  let status = status.trim();
  Some(Battery {
    percent: percent.clamp(0.0, 100.0),
    charging: status == "Charging",
    plugged: matches!(status, "Charging" | "Full" | "Not charging"),
    seconds_left: None,
  })
}

#[cfg(target_os = "macos")]
pub fn read() -> Option<Battery> {
  let output = std::process::Command::new("pmset").args(["-g", "batt"]).output().ok()?;
  parse_pmset(&String::from_utf8_lossy(&output.stdout))
}

/// `pmset -g batt`: "Now drawing from 'AC Power'" then " -InternalBattery-0 (id=…)\t95%; charging; 0:41 remaining present: true".
pub fn parse_pmset(text: &str) -> Option<Battery> {
  let plugged = text.contains("'AC Power'");
  let line = text.lines().find(|line| line.contains("InternalBattery") || line.contains('%'))?;
  let percent_at = line.find('%')?;
  let digits: String = line[..percent_at].chars().rev().take_while(|ch| ch.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
  let percent: f64 = digits.parse().ok()?;
  let rest = &line[percent_at..];
  let charging = rest.contains("; charging");
  let seconds_left = rest.split_whitespace().find_map(|word| {
    let (h, m) = word.split_once(':')?;
    Some(h.parse::<u64>().ok()? * 3600 + m.parse::<u64>().ok()? * 60)
  });
  Some(Battery { percent, charging, plugged, seconds_left: if plugged { None } else { seconds_left } })
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
pub fn read() -> Option<Battery> {
  None
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn windows_desktop_without_battery() {
    assert_eq!(parse_windows(1, 128, 255, u32::MAX), None);
    assert_eq!(parse_windows(255, 255, 255, u32::MAX), None);
  }

  #[test]
  fn windows_laptop_charging() {
    let battery = parse_windows(1, 8, 64, u32::MAX).unwrap();
    assert_eq!(battery.percent, 64.0);
    assert!(battery.charging);
    assert!(battery.plugged);
    assert_eq!(battery.seconds_left, None);
  }

  #[test]
  fn windows_laptop_on_battery() {
    let battery = parse_windows(0, 1, 80, 5400).unwrap();
    assert!(!battery.charging);
    assert!(!battery.plugged);
    assert_eq!(battery.seconds_left, Some(5400));
  }

  #[test]
  fn linux_status_words() {
    let full = parse_linux(Some("100\n"), "Full\n").unwrap();
    assert!(full.plugged && !full.charging);
    let draining = parse_linux(Some("42"), "Discharging").unwrap();
    assert!(!draining.plugged && !draining.charging);
    assert_eq!(draining.percent, 42.0);
    assert_eq!(parse_linux(None, "Full"), None);
    assert_eq!(parse_linux(Some("x"), "Full"), None);
  }

  #[test]
  fn pmset_output() {
    let text = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t87%; discharging; 4:12 remaining present: true\n";
    let battery = parse_pmset(text).unwrap();
    assert_eq!(battery.percent, 87.0);
    assert!(!battery.charging);
    assert!(!battery.plugged);
    assert_eq!(battery.seconds_left, Some(4 * 3600 + 12 * 60));
    let charging = parse_pmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t95%; charging; 0:41 remaining present: true").unwrap();
    assert!(charging.charging && charging.plugged);
    assert_eq!(charging.seconds_left, None);
    assert_eq!(parse_pmset("Now drawing from 'AC Power'\n"), None);
  }
}

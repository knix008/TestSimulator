//! Test output: English, in colour, in columns. The same widths are used for every group and
//! for the summary, long names wrap inside their column, and nothing is cut off.

use std::time::Duration;

const NAME: usize = 66;
const TIME: usize = 9;
const LINE: usize = 2 + 6 + 2 + NAME + 2 + TIME;
const BAR: usize = 16;

#[derive(Clone, Copy, PartialEq)]
pub enum State {
  Pass,
  Fail,
  Skip,
}

pub struct Test {
  pub name: String,
  pub state: State,
  pub took: Option<Duration>,
  /// What went wrong, or why it was skipped.
  pub words: String,
}

pub struct Group {
  pub name: &'static str,
  pub about: &'static str,
  pub tests: Vec<Test>,
  pub took: Duration,
}

fn paint(code: &str, text: &str) -> String {
  if std::env::var_os("NO_COLOR").is_some() { text.to_string() } else { format!("\x1b[{code}m{text}\x1b[0m") }
}

const BOLD: &str = "1";
const GREY: &str = "90";
const GREEN: &str = "32";
const RED: &str = "31";
const YELLOW: &str = "33";
const CYAN: &str = "1;36";
const TITLE: &str = "1;97;44";
const OK: &str = "1;30;42";
const BAD: &str = "1;97;41";
const SKIPPED: &str = "1;30;43";

fn time(took: Option<Duration>) -> String {
  match took.map(|took| took.as_millis()) {
    None => "-".into(),
    Some(ms) if ms >= 1000 => format!("{:.1} s", ms as f64 / 1000.0),
    Some(ms) => format!("{ms} ms"),
  }
}

fn wrap(text: &str) -> Vec<String> {
  let mut lines = vec![String::new()];
  for word in text.split_whitespace() {
    let last = lines.last_mut().expect("never empty");
    if !last.is_empty() && last.chars().count() + 1 + word.chars().count() > NAME {
      lines.push(word.to_string());
    } else {
      if !last.is_empty() {
        last.push(' ');
      }
      last.push_str(word);
    }
  }
  lines
}

fn badge(state: State) -> String {
  match state {
    State::Pass => paint(OK, " PASS "),
    State::Fail => paint(BAD, " FAIL "),
    State::Skip => paint(SKIPPED, " SKIP "),
  }
}

fn count(tests: &[&Test], state: State) -> usize {
  tests.iter().filter(|test| test.state == state).count()
}

pub fn print_group(group: &Group) {
  let tests: Vec<&Test> = group.tests.iter().collect();
  let sum = format!("{} / {}", count(&tests, State::Pass), tests.len());
  println!("\n{}{}{sum:>14}", paint(CYAN, &format!("{:<10}", group.name.to_uppercase())), paint(GREY, &format!("{:<width$}", group.about, width = LINE - 24)));
  println!("{}", paint(GREY, &"─".repeat(LINE)));
  for test in tests {
    let lines = wrap(&test.name);
    let shown = |text: &str| if test.state == State::Fail { paint(RED, text) } else { text.to_string() };
    println!("  {}  {}  {}", badge(test.state), shown(&format!("{:<NAME$}", lines[0])), paint(GREY, &format!("{:>TIME$}", time(test.took))));
    lines[1..].iter().for_each(|line| println!("{:10}{}", "", shown(line)));
    match test.state {
      State::Fail => test.words.lines().for_each(|line| println!("{:10}{} {line}", "", paint(RED, "│"))),
      _ if !test.words.is_empty() => wrap(&test.words).iter().for_each(|line| println!("{:10}{}", "", paint(YELLOW, line))),
      _ => {}
    }
  }
}

fn row(name: &str, tests: &[&Test], took: Duration) {
  let (passed, failed, skipped) = (count(tests, State::Pass), count(tests, State::Fail), count(tests, State::Skip));
  let share = passed as f64 / tests.len().max(1) as f64;
  let full = if failed > 0 { ((share * BAR as f64) as usize).min(BAR - 1) } else { (share * BAR as f64).round() as usize };
  let number = |n: usize, width: usize, color: &str| paint(if n > 0 { color } else { GREY }, &format!("{n:>width$}"));
  println!(
    "{}{:>7}{}{}{}{}  {}{}{:>5} {}",
    paint(BOLD, &format!("{name:<12}")),
    tests.len(),
    number(passed, 8, GREEN),
    number(failed, 8, RED),
    number(skipped, 9, YELLOW),
    paint(GREY, &format!("{:>11}", time(Some(took)))),
    paint(GREEN, &"█".repeat(full)),
    paint(if failed > 0 { RED } else { GREY }, &"░".repeat(BAR - full)),
    format!("{}%", (share * 100.0) as u32),
    if failed > 0 { paint(BAD, "  FAIL  ") } else { paint(OK, "  PASS  ") },
  );
}

/// The table at the end. Returns how many failed.
pub fn print_summary(groups: &[Group], took: Duration) -> usize {
  let width = 12 + 7 + 8 + 8 + 9 + 11 + 2 + BAR + 6 + 8;
  println!("\n{}", paint(TITLE, &format!("{:<width$}", "  TEST SUMMARY")));
  println!("{}", paint(BOLD, &format!("{:<12}{:>7}{:>8}{:>8}{:>9}{:>11}  {:<bar$}{:^8}", "Suite", "Tests", "Passed", "Failed", "Skipped", "Time", "Passed share", "Result", bar = BAR + 6)));
  println!("{}", paint(GREY, &"─".repeat(width)));
  for group in groups {
    row(group.name, &group.tests.iter().collect::<Vec<_>>(), group.took);
  }
  println!("{}", paint(GREY, &"─".repeat(width)));
  let all: Vec<&Test> = groups.iter().flat_map(|group| &group.tests).collect();
  row("Total", &all, took);
  println!("{}", paint(GREY, &"═".repeat(width)));
  let failed = count(&all, State::Fail);
  if failed == 0 {
    println!("{}", paint(GREEN, &format!("All {} tests passed.", count(&all, State::Pass))));
    return 0;
  }
  println!("{}", paint(RED, &format!("{failed} of {} tests failed.", all.len())));
  for group in groups {
    for test in group.tests.iter().filter(|test| test.state == State::Fail) {
      println!("  {}  {:<9} {}", badge(State::Fail), group.name, test.name);
    }
  }
  failed
}

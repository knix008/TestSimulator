//! Runs the groups side by side; the desktop group is itself several programs at once.

use crate::report::{print_group, print_summary, Group, State, Test};
use crate::{desktop, program, project, root, Done};
use std::cell::RefCell;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::process::Command;
use std::time::Instant;

thread_local! {
  static TROUBLE: RefCell<String> = const { RefCell::new(String::new()) };
}

/// Collects what each test of a group comes to.
#[derive(Default)]
pub struct Tests(pub Vec<Test>);

impl Tests {
  /// A test fails by panicking, so plain `assert!` does.
  pub fn run(&mut self, name: &str, test: impl FnOnce()) {
    let began = Instant::now();
    let fine = catch_unwind(AssertUnwindSafe(test)).is_ok();
    let words = if fine { String::new() } else { TROUBLE.with_borrow_mut(std::mem::take) };
    self.0.push(Test { name: name.into(), state: if fine { State::Pass } else { State::Fail }, took: Some(began.elapsed()), words });
  }

  /// A test for some systems only.
  pub fn run_if(&mut self, here: bool, why: &str, name: &str, test: impl FnOnce()) {
    if here {
      self.run(name, test);
    } else {
      self.0.push(Test { name: name.into(), state: State::Skip, took: None, words: why.into() });
    }
  }
}

fn cargo(args: &[&str]) -> Done<(bool, String, String)> {
  let out = Command::new(env!("CARGO")).args(args).args(["--color", "never"]).current_dir(root()).output().map_err(crate::text_of)?;
  Ok((out.status.success(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned()))
}

/// "files::ops::tests::a_name_is_kept" reads "files ops: a name is kept".
fn words_of(name: &str) -> String {
  let parts: Vec<&str> = name.split("::").filter(|part| *part != "tests").collect();
  let (last, module) = parts.split_last().expect("a test has a name");
  format!("{}: {}", module.join(" "), last.replace('_', " "))
}

fn unit() -> Vec<Test> {
  let Ok((fine, out, log)) = cargo(&["test", "--package", "myfileexplorer"]) else { return Vec::new() };
  let mut tests = Tests::default();
  tests.run("the program builds without warnings", || {
    let trouble: Vec<&str> = log.lines().filter(|line| line.starts_with("warning") || line.starts_with("error") || line.trim_start().starts_with("-->")).collect();
    assert!(trouble.is_empty(), "{}", trouble.join("\n"));
  });
  for line in out.lines() {
    let Some((name, state)) = line.strip_prefix("test ").and_then(|line| line.split_once(" ... ")) else { continue };
    let state = match state.split([',', ' ']).next() {
      Some("ok") => State::Pass,
      Some("ignored") => State::Skip,
      _ => State::Fail,
    };
    let words = match state {
      State::Pass => String::new(),
      State::Skip => "Reads whole disks for minutes; run it by hand (see ARCHITECTURE.md).".into(),
      State::Fail => out.split_once(&format!("---- {name} stdout ----\n")).map(|(_, rest)| rest.split("\n\n").next().unwrap_or(rest).to_string()).unwrap_or_default(),
    };
    tests.0.push(Test { name: words_of(name), state, took: None, words });
  }
  if !fine && !tests.0.iter().any(|test| test.state == State::Fail) {
    tests.run("the unit tests run to their end", || panic!("{log}"));
  }
  tests.0
}

fn timed(name: &'static str, about: &'static str, run: impl FnOnce() -> Vec<Test>) -> Group {
  let began = Instant::now();
  let tests = run();
  Group { name, about, tests, took: began.elapsed() }
}

pub fn run(only: &[&str]) -> Done {
  let wanted = |name: &str| only.is_empty() || only.contains(&name);
  // "desktop" is all of its suites; each can be named alone, too.
  let suites: Vec<_> = desktop::SUITES.into_iter().filter(|(name, _, _)| wanted("desktop") || only.contains(name)).collect();
  if let Some(odd) = only.iter().find(|name| !["unit", "project", "desktop"].contains(name) && !desktop::SUITES.iter().any(|(own, _, _)| own == *name)) {
    return Err(format!("There is no group called {odd}."));
  }
  std::panic::set_hook(Box::new(|info| {
    let words = info.payload().downcast_ref::<String>().cloned().or_else(|| info.payload().downcast_ref::<&str>().map(|text| text.to_string())).unwrap_or_default();
    let place = info.location().map(|at| format!("\nat {}:{}", at.file(), at.line())).unwrap_or_default();
    TROUBLE.set(words + &place);
  }));
  let began = Instant::now();
  let exe = if !suites.is_empty() { Some(program(false)?) } else { None };
  let groups: Vec<Group> = std::thread::scope(|scope| {
    let mut running = Vec::new();
    if wanted("unit") {
      running.push(scope.spawn(|| timed("unit", "the parts of the program, one by one", unit)));
    }
    if wanted("project") {
      running.push(scope.spawn(|| timed("project", "words, names and scripts agree with each other", project::tests)));
    }
    if let Some(exe) = &exe {
      for (name, about, suite) in suites {
        running.push(scope.spawn(move || {
          timed(name, about, || {
            let mut tests = Tests::default();
            // Whatever stops a suite as a whole is a failure of its own.
            let fine = catch_unwind(AssertUnwindSafe(|| suite(&mut tests, exe))).is_ok();
            if !fine {
              tests.run("the suite runs to its end", || panic!("{}", TROUBLE.with_borrow_mut(std::mem::take)));
            }
            tests.0
          })
        }));
      }
    }
    running.into_iter().map(|one| one.join().expect("a group never panics")).collect()
  });
  groups.iter().for_each(print_group);
  match print_summary(&groups, began.elapsed()) {
    0 => Ok(()),
    failed => Err(format!("{failed} failed")),
  }
}

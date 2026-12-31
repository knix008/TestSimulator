//! How tests drive the program: one JSON request per line on a port of this computer, one
//! JSON answer per line back. Only there when the program runs in a test's own folder.

use crate::app::{bounds, App};
use crate::format::name_of;
use crate::kit::Node;
use crate::pane::Pane;
use egui::{Event, Key, Modifiers, MouseWheelUnit, PointerButton, Pos2, TouchPhase, Vec2};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::mpsc::{channel, Sender};
use winit::dpi::{PhysicalPosition, PhysicalSize};

pub struct Request {
  ask: Value,
  reply: Sender<String>,
}

pub fn listen(app: &App) {
  let port = std::env::var("MYFILEEXPLORER_DEBUG_PORT").ok().and_then(|port| port.parse::<u16>().ok());
  let Some(port) = port.filter(|_| app.isolated) else { return };
  let post = app.post.clone();
  std::thread::spawn(move || {
    let Ok(door) = TcpListener::bind(("127.0.0.1", port)) else { return };
    for line in door.incoming().flatten() {
      let post = post.clone();
      std::thread::spawn(move || {
        let Ok(mut out) = line.try_clone() else { return };
        for text in BufReader::new(line).lines().map_while(Result::ok) {
          let ask: Value = serde_json::from_str(&text).unwrap_or_default();
          let (reply, answer) = channel();
          post.send(move |app| {
            act(app, &ask);
            app.requests.push(Request { ask, reply });
          });
          let Ok(answer) = answer.recv() else { return };
          if writeln!(out, "{answer}").is_err() {
            return;
          }
        }
      });
    }
  });
}

/// Once everything a request set off has been drawn.
pub fn answer_all(app: &mut App) {
  for request in std::mem::take(&mut app.requests) {
    let answer = answer(app, &request.ask);
    let _ = request.reply.send(answer.to_string());
  }
}

fn pane<'a>(app: &'a mut App, ask: &Value) -> Option<&'a mut Pane> {
  let name = ask["window"].as_str()?;
  if name == "menu" {
    return app.menu.as_mut().map(|own| &mut own.pane);
  }
  if let Some(own) = app.explorers.iter().position(|own| own.page.slot.id == name) {
    return Some(&mut app.explorers[own].pane);
  }
  app.dialogs.iter_mut().find(|own| own.state.kind.name() == name).map(|own| &mut own.pane)
}

fn strings(value: &Value) -> Vec<String> {
  value.as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect()
}

fn event(one: &Value) -> Option<Event> {
  let number = |key: &str| one[key].as_f64().unwrap_or(0.0) as f32;
  let pos = Pos2::new(number("x"), number("y"));
  let modifiers = strings(&one["mods"]).iter().fold(Modifiers::NONE, |sum, name| {
    sum
      | match name.as_str() {
        "ctrl" => Modifiers::CTRL | Modifiers::COMMAND,
        "shift" => Modifiers::SHIFT,
        _ => Modifiers::ALT,
      }
  });
  Some(match one["type"].as_str()? {
    "move" => Event::PointerMoved(pos),
    "mods" => Event::ModifiersChanged(modifiers),
    kind @ ("down" | "up") => {
      let button = match one["button"].as_str().unwrap_or("left") {
        "right" => PointerButton::Secondary,
        "middle" => PointerButton::Middle,
        "back" => PointerButton::Extra1,
        "forward" => PointerButton::Extra2,
        _ => PointerButton::Primary,
      };
      Event::PointerButton { pos, button, pressed: kind == "down", modifiers }
    }
    "wheel" => Event::MouseWheel { unit: MouseWheelUnit::Point, delta: Vec2::new(number("x"), number("y")), phase: TouchPhase::Move, modifiers, source: egui::MouseWheelSource::Wheel },
    "text" => Event::Text(one["text"].as_str()?.to_string()),
    "key" => {
      let key = Key::from_name(one["key"].as_str()?)?;
      Event::Key { key, physical_key: None, pressed: one["up"].as_bool() != Some(true), repeat: false, modifiers }
    }
    _ => return None,
  })
}

fn act(app: &mut App, ask: &Value) {
  let path = ask["path"].as_str().map(String::from);
  match ask["do"].as_str().unwrap_or_default() {
    "input" => {
      if let Some(pane) = pane(app, ask) {
        for one in ask["events"].as_array().into_iter().flatten() {
          let Some(event) = event(one) else { continue };
          pane.inject(event);
        }
      }
    }
    "size" => {
      if let Some(pane) = pane(app, ask) {
        let scale = pane.win.scale_factor();
        let side = |key: &str| (ask[key].as_f64().unwrap_or(400.0) * scale).round() as u32;
        let _ = pane.win.request_inner_size(PhysicalSize::new(side("width"), side("height")));
        pane.dirty = true;
      }
    }
    "place" => {
      if let Some(pane) = pane(app, ask) {
        pane.win.set_outer_position(PhysicalPosition::new(ask["x"].as_i64().unwrap_or(0) as i32, ask["y"].as_i64().unwrap_or(0) as i32));
      }
    }
    "settings" => {
      if ask["patch"].is_object() {
        app.set_settings(app.shared.settings.clone().with(&ask["patch"]), true);
      }
    }
    "run" => {
      if let (Some(id), Some(command)) = (app.explorers.iter().find(|own| Some(own.page.slot.id.as_str()) == ask["window"].as_str()).map(|own| own.id), ask["command"].as_str()) {
        app.run(id, command, path);
      }
    }
    "tray" => app.tray_menu(crate::placement::Rect::new(1200.0, 900.0, 24.0, 24.0)),
    "again" => app.started_again(path),
    "drop" => {
      let window = ask["window"].as_str().unwrap_or_default().to_string();
      let at = Pos2::new(ask["x"].as_f64().unwrap_or(0.0) as f32, ask["y"].as_f64().unwrap_or(0.0) as f32);
      if let Some(own) = app.explorers.iter_mut().find(|own| own.page.slot.id == window) {
        own.page.hover = Some(at);
        own.incoming = strings(&ask["paths"]).into_iter().map(Into::into).collect();
        own.pane.dirty = true;
      }
    }
    "close" => {
      if let Some(id) = app.explorers.iter().find(|own| Some(own.page.slot.id.as_str()) == ask["window"].as_str()).map(|own| own.id) {
        app.close_window(id);
      }
    }
    "quit" => app.quit(),
    _ => {}
  }
}

fn node(node: &Node) -> Value {
  let [x, y, w, h] = node.at;
  json!({ "name": node.name, "text": node.text, "x": x, "y": y, "w": w, "h": h, "on": node.on, "off": node.off, "cut": node.cut })
}

fn about(pane: &Pane, name: &str, kind: &str) -> Value {
  let at = bounds(&pane.win).unwrap_or(crate::placement::Rect::new(0.0, 0.0, 0.0, 0.0));
  json!({ "name": name, "kind": kind, "shown": pane.shown, "x": at.x, "y": at.y, "width": at.width, "height": at.height, "scale": pane.win.scale_factor(), "typing": pane.typing })
}

fn answer(app: &mut App, ask: &Value) -> Value {
  match ask["do"].as_str().unwrap_or_default() {
    "windows" => {
      let explorers = app.explorers.iter().map(|own| {
        let mut all = about(&own.pane, &own.page.slot.id, "explorer");
        let page = &own.page;
        all["here"] = page.here().into();
        all["tabs"] = page.tabs.iter().map(|tab| name_of(&tab.path)).collect();
        all["active"] = page.active.into();
        all["view"] = page.view.mode.key().into();
        all["iconSize"] = page.view.percent.into();
        all["watched"] = (page.watched && page.watching.is_some()).into();
        all["wallpaper"] = page.wallpaper.is_some().into();
        all["selected"] = page.view.chosen().map(|entry| entry.name.clone()).collect();
        all["entries"] = page.view.entries.iter().take(500).map(|entry| entry.name.clone()).collect();
        all["status"] = page.status().into();
        all["busy"] = (page.search.is_active() && page.search.is_busy()).into();
        all["query"] = page.search.query.clone().into();
        all["note"] = page.note.clone().into();
        all["thumbs"] = page.thumbs_running.into();
        all
      });
      let dialogs = app.dialogs.iter().map(|own| about(&own.pane, own.state.kind.name(), "dialog"));
      let menu = app.menu.iter().map(|own| about(&own.pane, "menu", "menu"));
      explorers.chain(dialogs).chain(menu).collect()
    }
    "map" => pane(app, ask).map_or(Value::Null, |pane| pane.nodes.iter().map(node).collect()),
    "shot" => match (pane(app, ask).map(|pane| pane.picture()), ask["file"].as_str()) {
      (Some(picture), Some(file)) => picture.save(file).is_ok().into(),
      _ => false.into(),
    },
    "settings" => serde_json::to_value(&app.shared.settings).unwrap_or_default(),
    "state" => json!({
      "index": app.shared.index,
      "jobs": app.shared.jobs.len(),
      "canPaste": app.shared.can_paste,
      "canUndo": app.shared.can_undo,
      "canRedo": app.shared.can_redo,
      "cut": app.shared.cut,
      "areas": app.areas().iter().map(|at| [at.x, at.y, at.width, at.height]).collect::<Vec<_>>(),
      "clipboard": app.clipboard.take(),
    }),
    _ => true.into(),
  }
}

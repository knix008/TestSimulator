//! Documents beside the macros' own: text that goes from one to another.

use super::*;
use crate::desk::DocHost;

impl DocHost for WordHost {
    const ALL: &'static str = "documents";
    const ONE: &'static str = "document";
    const ACTIVE: &'static str = "activedocument";
    const THIS: &'static str = "thisdocument";
    fn root() -> HostRef {
        href(Node::Doc)
    }
    fn window() -> HostRef {
        href(Node::Window)
    }
    fn watch_undo(&mut self) {
        self.watch_undo = true;
    }
    fn blank() -> Self {
        WordHost::new()
    }
    fn title(&self) -> (String, String) {
        (self.doc_name.clone(), self.doc_path.clone())
    }
    fn rename(&mut self, name: &str, path: &str) {
        (self.doc_name, self.doc_path) = (name.into(), path.into());
    }
    fn take_state(&mut self, state: &Json) -> Result<(), String> {
        let t = |k: &str| state[k].as_str().unwrap_or("").to_string();
        if state["model"].is_object() {
            self.load(serde_json::from_value(state["model"].clone()).map_err(|e| format!("vba: {e}"))?);
            self.changed = false;
        }
        self.pages = serde_json::from_value(state["pages"].clone()).unwrap_or_default();
        self.page_count = state["pageCount"].as_u64().unwrap_or(1) as u32;
        (self.doc_name, self.doc_path, self.user) = (t("name"), t("path"), t("user"));
        self.live = state["live"] == true;
        if state["selection"].is_object() {
            self.set_selection(&state["selection"]);
        }
        Ok(())
    }
    fn clip_from(&mut self, other: &mut Self) {
        self.copied = other.copied.clone();
    }
    fn receive(&mut self, obj: &HostRef, name: &str, from: &mut Self, value: &HostRef) -> Option<Run<()>> {
        if name != "formattedtext" {
            return None;
        }
        let work = |me: &mut WordHost, from: &mut WordHost| -> Run<()> {
            let s = from.span_arg(Value::obj(Obj::Host(value.clone())))?;
            let (a, b) = s.at();
            let (list, whole) = story::extract(from.blocks(&s.story), 0, a, b);
            let to = me.span_arg(Value::obj(Obj::Host(obj.clone())))?;
            let (x, y) = to.at();
            me.erase(&to.story, x, y)?;
            let (x, y) = me.put_blocks(&to.story, x, list, whole)?;
            to.set(x, y);
            Ok(())
        };
        Some(work(self, from))
    }
}

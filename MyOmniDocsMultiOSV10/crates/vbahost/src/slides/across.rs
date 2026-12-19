//! Presentations beside the macros' own: slides and shapes that go from one to another.

use super::*;
use crate::desk::DocHost;

impl DocHost for SlideHost {
    const ALL: &'static str = "presentations";
    const ONE: &'static str = "presentation";
    const ACTIVE: &'static str = "activepresentation";
    const THIS: &'static str = "";
    fn root() -> HostRef {
        href(Node::File)
    }
    fn window() -> HostRef {
        href(Node::Window)
    }
    fn blank() -> Self {
        SlideHost::new()
    }
    fn title(&self) -> (String, String) {
        (self.doc_name.clone(), self.doc_path.clone())
    }
    fn rename(&mut self, name: &str, path: &str) {
        (self.doc_name, self.doc_path) = (name.into(), path.into());
    }
    fn take_state(&mut self, state: &Json) -> Result<(), String> {
        let t = |k: &str| state[k].as_str().unwrap_or("").to_string();
        if state["pres"].is_object() {
            self.load(serde_json::from_value(state["pres"].clone()).map_err(|e| format!("vba: {e}"))?);
        }
        (self.doc_name, self.doc_path, self.user, self.lang) = (t("name"), t("path"), t("user"), vba::run::lang());
        if state["selection"].is_object() {
            self.set_selection(&state["selection"]);
        }
        Ok(())
    }
    fn clip_from(&mut self, other: &mut Self) {
        self.clip = other.clip.clone();
    }
}

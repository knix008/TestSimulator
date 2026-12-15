//! Whiteboards kept on the server: someone saves a meeting's whiteboard under a name and opens it in
//! another meeting. boards.json lists them; what is drawn is in boards/<id>.json.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const PER_PERSON: usize = 200;
pub const MAX_PAGES: usize = 100;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Board {
    pub id: String,
    pub name: String,
    /// Who saved it (a person of team chat, teamchat.rs).
    pub owner: String,
    pub owner_name: String,
    pub pages: usize,
    pub items: usize,
    pub created_at: u64,
    pub at: u64,
    /// Everyone on the server may open it (only its owner changes it).
    pub shared: bool,
}

impl Board {
    pub fn opens(&self, who: &str) -> bool {
        self.owner == who || self.shared
    }

    pub fn view(&self, who: &str) -> Value {
        json!({ "id": self.id, "name": self.name, "mine": self.owner == who, "by": self.owner_name, "pages": self.pages, "items": self.items, "createdAt": self.created_at, "at": self.at, "shared": self.shared })
    }
}

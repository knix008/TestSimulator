//! Spelling for every editor: `spell.load` takes the dictionary files (the page fetches them when they
//! are first needed), `spell.check` returns what looks wrong in texts, `spell.suggest` corrections for a word.

pub mod api;
pub mod grammar;
pub mod jamo;
pub mod ko;
pub mod rules;
pub mod text;

//! `collab.*` requests (through omnicore, natively on the desktop and as WebAssembly in the browser):
//! the word processor's shared text (wdoc.rs), kept here between calls under an id.
//!
//!   collab.wordNew   { site, blocks }  → { id, state, ids, blocks }
//!   collab.wordOpen  { site, state }   → { id, order, blocks }
//!   collab.wordLocal { id, blocks }    → { ops, ids, blocks (the changed ones) }
//!   collab.wordApply { id, ops }       → { order, blocks (the changed ones) }
//!   collab.wordBlocks { id }           → { order, blocks }
//!   collab.wordState { id }            → state
//!   collab.wordClose { id }

use crate::wdoc::{LocalBlock, WOp, WordDoc};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::Mutex;

static DOCS: Mutex<Option<(u64, HashMap<u64, WordDoc>)>> = Mutex::new(None);

fn with_docs<T>(f: impl FnOnce(&mut u64, &mut HashMap<u64, WordDoc>) -> T) -> T {
    let mut guard = DOCS.lock().unwrap_or_else(|p| p.into_inner());
    let (next, docs) = guard.get_or_insert_with(|| (1, HashMap::new()));
    f(next, docs)
}

fn id_of(args: &Value) -> Result<u64, String> {
    args.get("id").and_then(Value::as_u64).ok_or_else(|| "collab: no document id".to_string())
}

fn site_of(args: &Value) -> u32 {
    args.get("site").and_then(Value::as_u64).unwrap_or(1).min(u64::from(u32::MAX)) as u32
}

fn blocks_of(args: &Value) -> Result<Vec<LocalBlock>, String> {
    serde_json::from_value(args.get("blocks").cloned().unwrap_or(Value::Array(Vec::new()))).map_err(|e| format!("collab: bad blocks: {e}"))
}

fn store(doc: WordDoc) -> u64 {
    with_docs(|next, docs| {
        let id = *next;
        *next += 1;
        docs.insert(id, doc);
        id
    })
}

fn with_doc<T>(args: &Value, f: impl FnOnce(&mut WordDoc) -> Result<T, String>) -> Result<T, String> {
    let id = id_of(args)?;
    with_docs(|_, docs| docs.get_mut(&id).ok_or_else(|| format!("collab: no document {id}")).and_then(f))
}

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "collab.wordNew" => {
            let blocks = blocks_of(args)?;
            let mut doc = WordDoc::from_blocks(site_of(args), &[]);
            let (_, ids) = doc.local(&blocks);
            let state = doc.state();
            let all = doc.blocks_json(None);
            let id = store(doc);
            Ok(json!({ "id": id, "state": state, "ids": ids.iter().map(ToString::to_string).collect::<Vec<_>>(), "blocks": all }))
        }
        "collab.wordOpen" => {
            let doc = WordDoc::from_state(args.get("state").unwrap_or(&Value::Null), site_of(args))?;
            let (order, blocks) = (doc.order_json(), doc.blocks_json(None));
            Ok(json!({ "id": store(doc), "order": order, "blocks": blocks }))
        }
        "collab.wordLocal" => {
            let blocks = blocks_of(args)?;
            with_doc(args, |doc| {
                let (ops, ids) = doc.local(&blocks);
                let touched: BTreeSet<_> = ops.iter().map(touched_block).collect();
                Ok(json!({ "ops": ops, "ids": ids.iter().map(ToString::to_string).collect::<Vec<_>>(), "blocks": doc.blocks_json(Some(&touched)) }))
            })
        }
        "collab.wordApply" => {
            let ops: Vec<WOp> = serde_json::from_value(args.get("ops").cloned().unwrap_or(Value::Array(Vec::new()))).map_err(|e| format!("collab: bad ops: {e}"))?;
            with_doc(args, |doc| {
                let touched: BTreeSet<_> = ops.into_iter().filter_map(|op| doc.apply(op)).collect();
                Ok(json!({ "order": doc.order_json(), "blocks": doc.blocks_json(Some(&touched)), "changed": !touched.is_empty() }))
            })
        }
        "collab.wordBlocks" => with_doc(args, |doc| Ok(json!({ "order": doc.order_json(), "blocks": doc.blocks_json(None) }))),
        "collab.wordState" => with_doc(args, |doc| Ok(doc.state())),
        "collab.wordClose" => {
            let id = id_of(args)?;
            with_docs(|_, docs| docs.remove(&id));
            Ok(Value::Null)
        }
        _ => Err(format!("unknown method: {method}")),
    }
}

fn touched_block(op: &WOp) -> crate::rga::Id {
    match op {
        WOp::BlockInsert { id, .. } | WOp::BlockDelete { id } | WOp::BlockAttrs { id, .. } => *id,
        WOp::CharInsert { b, .. } | WOp::CharDelete { b, .. } => *b,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_sites_through_the_api() {
        let para = |bid: Option<&str>, text: &str| json!({ "bid": bid, "attrs": { "kind": "text", "open": "<p>", "close": "</p>" }, "atoms": text.chars().map(|c| c.to_string()).collect::<Vec<_>>() });
        let a = call("collab.wordNew", &json!({ "site": 1, "blocks": [para(None, "abc")] })).unwrap();
        let bid = a["ids"][0].as_str().unwrap().to_string();
        let b = call("collab.wordOpen", &json!({ "site": 2, "state": a["state"] })).unwrap();
        let local = call("collab.wordLocal", &json!({ "id": a["id"], "blocks": [para(Some(&bid), "abXc")] })).unwrap();
        let applied = call("collab.wordApply", &json!({ "id": b["id"], "ops": local["ops"] })).unwrap();
        assert_eq!(applied["blocks"][0]["atoms"].as_array().unwrap().len(), 4);
        call("collab.wordClose", &json!({ "id": a["id"] })).unwrap();
        call("collab.wordClose", &json!({ "id": b["id"] })).unwrap();
        assert!(call("collab.wordState", &json!({ "id": a["id"] })).is_err());
    }
}

//! `cargo xtask licenses`: every library built into the programs, with its license → assets/licenses.json
//! (About › License text and libraries). Read from `cargo metadata`, for all three systems.
use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};

/// (name, version, license) of what the workspace's programs link; tools of the build and tests are left out.
fn list(metadata: &Value) -> Vec<(String, String, String)> {
    let empty = Vec::new();
    let array = |v: &Value| v.as_array().unwrap_or(&empty).clone();
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let packages: HashMap<String, Value> = array(&metadata["packages"]).into_iter().map(|p| (text(&p["id"]), p)).collect();
    let nodes: HashMap<String, Value> = array(&metadata["resolve"]["nodes"]).into_iter().map(|n| (text(&n["id"]), n)).collect();
    let own: BTreeSet<String> = array(&metadata["workspace_members"]).iter().map(&text).collect();
    let mut seen = own.clone();
    let mut waiting: Vec<String> = own.iter().cloned().collect();
    while let Some(id) = waiting.pop() {
        for dep in nodes.get(&id).map(|n| array(&n["deps"])).unwrap_or_default() {
            // "kind": null is an ordinary dependency; "build" and "dev" are not in the program.
            let linked = array(&dep["dep_kinds"]).iter().any(|k| k["kind"].is_null());
            let id = text(&dep["pkg"]);
            if linked && seen.insert(id.clone()) {
                waiting.push(id);
            }
        }
    }
    let mut out: Vec<_> = seen.difference(&own).filter_map(|id| packages.get(id)).map(|p| (text(&p["name"]), text(&p["version"]), p["license"].as_str().unwrap_or("see its license file").replace('/', " OR "))).collect();
    out.sort();
    out
}

fn current() -> Result<String> {
    let out = util::command("cargo").args(["metadata", "--format-version", "1", "--locked"]).current_dir(root()).output().context("cargo metadata")?;
    if !out.status.success() {
        bail!("cargo metadata failed: {}", String::from_utf8_lossy(&out.stderr));
    }
    let rows: Vec<String> = list(&serde_json::from_slice(&out.stdout)?).iter().map(serde_json::to_string).collect::<Result<_, _>>()?;
    Ok(format!("[{}]\n", rows.join(",\n")))
}

pub fn write() -> Result<()> {
    let text = current()?;
    std::fs::write(root().join("assets").join("licenses.json"), &text)?;
    println!("assets/licenses.json: {} libraries", text.lines().count());
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_list_of_libraries_is_up_to_date() {
        let kept = std::fs::read_to_string(crate::util::root().join("assets").join("licenses.json")).unwrap().replace('\r', "");
        assert!(kept == super::current().unwrap(), "run `cargo xtask licenses`");
    }

    #[test]
    fn only_what_is_linked_is_listed() {
        let dep = |id: &str, kind: serde_json::Value| serde_json::json!({ "pkg": id, "dep_kinds": [{ "kind": kind }] });
        let package = |id: &str| serde_json::json!({ "id": id, "name": id, "version": "1.0.0", "license": "MIT/Apache-2.0" });
        let metadata = serde_json::json!({
            "packages": (["app", "a", "b", "tool"].map(package)), "workspace_members": ["app"],
            "resolve": { "nodes": [{ "id": "app", "deps": [dep("a", serde_json::Value::Null), dep("tool", "build".into())] }, { "id": "a", "deps": [dep("b", serde_json::Value::Null)] }] }
        });
        let one = |name: &str| (name.to_string(), "1.0.0".to_string(), "MIT OR Apache-2.0".to_string());
        assert_eq!(super::list(&metadata), [one("a"), one("b")]);
    }
}

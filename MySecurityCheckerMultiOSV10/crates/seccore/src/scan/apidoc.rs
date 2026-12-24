//! The description of an API (OpenAPI 3 or Swagger 2, JSON): which addresses it has. Only those that
//! read (GET) are asked for; what would change something is counted, never sent.
use super::web::Url;
use crate::vulndb::encode;
use serde_json::Value;

/// One GET address with example values, and whether the description says it needs a sign-in.
#[derive(Debug, Clone, PartialEq)]
pub struct Operation { pub at: Url, pub locked: bool }

/// "#/components/…": a part described elsewhere in the same document.
fn whole<'a>(doc: &'a Value, v: &'a Value) -> &'a Value {
    v["$ref"].as_str().and_then(|r| r.strip_prefix('#')).and_then(|p| doc.pointer(p)).unwrap_or(v)
}
fn example(doc: &Value, p: &Value) -> String {
    let schema = whole(doc, if p["schema"].is_object() { &p["schema"] } else { p });
    let first = p["examples"].as_object().and_then(|o| o.values().next()).map(|x| &x["value"]);
    let given = [&p["example"], &schema["example"], &schema["default"], &schema["enum"][0]].into_iter().chain(first).find(|v| v.is_string() || v.is_number() || v.is_boolean());
    match given {
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
        None => match (schema["type"].as_str().unwrap_or(""), schema["format"].as_str().unwrap_or("")) {
            ("integer" | "number", _) => schema["minimum"].as_i64().unwrap_or(1).to_string(),
            ("boolean", _) => "true".into(),
            (_, "uuid") => "00000000-0000-4000-8000-000000000001".into(),
            (_, "date") => "2026-01-01".into(),
            (_, "date-time") => "2026-01-01T00:00:00Z".into(),
            _ => "a".into(),
        },
    }
}
/// The operations of this site, and how many others there are that change something.
pub fn read(text: &str, start: &Url) -> Option<(Vec<Operation>, usize)> {
    let doc: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    if !doc["openapi"].is_string() && !doc["swagger"].is_string() { return None }
    let base = doc["servers"][0]["url"].as_str().or(doc["basePath"].as_str()).unwrap_or("");
    // An address with variables in it, or of another site: the paths are tried on this one.
    let base = start.join(base).filter(|u| u.same_site(start) && !base.contains('{')).map(|u| u.path).unwrap_or_default();
    let base = if base == "/" { "" } else { base.trim_end_matches('/') };
    // [{}] or []: open.
    let locks = |v: &Value| v.as_array().is_some_and(|l| !l.is_empty() && l.iter().all(|x| x.as_object().is_some_and(|o| !o.is_empty())));
    let (mut out, mut others) = (vec![], 0);
    for (path, item) in doc["paths"].as_object()? {
        let item = whole(&doc, item);
        others += ["post", "put", "patch", "delete"].iter().filter(|m| item[**m].is_object()).count();
        let op = &item["get"];
        if !op.is_object() { continue }
        let (mut at, mut query) = (path.clone(), vec![]);
        for p in [item, op].iter().flat_map(|x| x["parameters"].as_array().into_iter().flatten()).map(|p| whole(&doc, p)) {
            let Some(name) = p["name"].as_str() else { continue };
            let v = encode(&example(&doc, p));
            match p["in"].as_str() { Some("path") => at = at.replace(&format!("{{{name}}}"), &v), Some("query") => query.push(format!("{}={v}", encode(name))), _ => {} }
        }
        if at.contains('{') { continue }
        let mut u = start.clone();
        u.path = format!("{base}{at}");
        u.query = query.join("&");
        out.push(Operation { at: u, locked: locks(if op["security"].is_array() { &op["security"] } else { &doc["security"] }) });
    }
    Some((out, others))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn addresses_are_made_from_the_description() {
        let start = Url::parse("https://a.example/x").unwrap();
        let (l, n) = read(r##"{"openapi":"3.0.0","servers":[{"url":"/v1"}],"security":[{"key":[]}],"components":{"parameters":{"P":{"name":"page","in":"query","schema":{"type":"integer"}}}},
            "paths":{"/items/{id}":{"parameters":[{"name":"id","in":"path","schema":{"type":"string","format":"uuid"}}],"get":{"parameters":[{"$ref":"#/components/parameters/P"},{"name":"q","in":"query","example":"red bike"}]},"delete":{}},
            "/open":{"get":{"security":[]},"post":{}}}}"##, &start).unwrap();
        assert_eq!(l.iter().map(|o| (o.at.text(), o.locked)).collect::<Vec<_>>(), [("https://a.example/v1/items/00000000-0000-4000-8000-000000000001?page=1&q=red%20bike".into(), true), ("https://a.example/v1/open".into(), false)]);
        assert_eq!(n, 2);
        // Another site's description never leads there.
        let (l, _) = read(r#"{"swagger":"2.0","basePath":"/api","paths":{"/a":{"get":{}}}}"#, &start).unwrap();
        assert_eq!(l[0].at.text(), "https://a.example/api/a");
        let (l, _) = read(r#"{"openapi":"3.1.0","servers":[{"url":"https://other.example/api"}],"paths":{"/a":{"get":{}}}}"#, &start).unwrap();
        assert_eq!(l[0].at.text(), "https://a.example/a");
        assert!(read("{}", &start).is_none() && read("<html>", &start).is_none());
    }
}

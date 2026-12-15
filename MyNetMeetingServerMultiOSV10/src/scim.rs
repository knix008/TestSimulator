//! SCIM 2.0 (RFC 7643, 7644) at /scim/v2: the organization's identity service makes, changes, turns
//! off and removes the accounts of this server, and keeps its groups (groups.rs). Its requests carry
//! a token the console makes (`Authorization: Bearer …`); only the token's hash is kept.

use crate::accounts::Account;
use crate::groups::Group;
use crate::hub::{clean, s, Hub, State};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

const USER: &str = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP: &str = "urn:ietf:params:scim:schemas:core:2.0:Group";
const LIST: &str = "urn:ietf:params:scim:api:messages:2.0:ListResponse";

pub struct Answer {
    pub status: u16,
    pub body: Value,
}

fn ok(body: Value) -> Answer {
    Answer { status: 200, body }
}

fn err(status: u16, kind: &str, detail: &str) -> Answer {
    let mut body = json!({ "schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"], "status": status.to_string(), "detail": detail });
    if !kind.is_empty() {
        body["scimType"] = json!(kind);
    }
    Answer { status, body }
}

fn user_view(st: &State, a: &Account, base: &str) -> Value {
    let name = if a.login.is_empty() { &a.email } else { &a.login };
    json!({
        "schemas": [USER], "id": a.id, "externalId": a.external, "userName": name, "displayName": a.name, "name": { "formatted": a.name },
        "emails": if a.email.is_empty() { json!([]) } else { json!([{ "value": a.email, "type": "work", "primary": true }]) },
        "active": !a.disabled,
        "groups": st.accounts.groups.iter().filter(|g| g.members.contains(&a.id)).map(|g| json!({ "value": g.id, "display": g.name })).collect::<Vec<_>>(),
        "meta": { "resourceType": "User", "created": crate::model::iso(a.created_at), "location": format!("{base}/scim/v2/Users/{}", a.id) },
    })
}

fn group_view(st: &State, g: &Group, base: &str) -> Value {
    json!({
        "schemas": [GROUP], "id": g.id, "externalId": g.external, "displayName": g.name,
        "members": g.members.iter().filter_map(|m| st.accounts.get(m)).map(|a| json!({ "value": a.id, "display": a.name })).collect::<Vec<_>>(),
        "meta": { "resourceType": "Group", "location": format!("{base}/scim/v2/Groups/{}", g.id) },
    })
}

/// The fields of a user resource this server keeps (None: not in it).
#[derive(Debug, Default, PartialEq)]
struct Fields {
    user_name: Option<String>,
    name: Option<String>,
    email: Option<String>,
    active: Option<bool>,
    external: Option<String>,
    password: Option<String>,
}

/// true, "True" (some services send it as text).
fn truth(v: &Value) -> Option<bool> {
    v.as_bool().or_else(|| v.as_str().and_then(|x| x.to_ascii_lowercase().parse().ok()))
}

fn fields(v: &Value) -> Fields {
    let text = |k: &str| v.get(k).and_then(|x| x.as_str()).map(|x| x.trim().to_string());
    let part = |k: &str| v.pointer(&format!("/name/{k}")).and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let joined = { let f = part("formatted"); if f.is_empty() { format!("{} {}", part("givenName"), part("familyName")).trim().to_string() } else { f } };
    let emails = v.get("emails").and_then(|x| x.as_array());
    let email = emails.and_then(|a| a.iter().find(|e| truth(&e["primary"]) == Some(true)).or_else(|| a.first())).and_then(|e| e.get("value").or(Some(e))).and_then(|e| e.as_str()).map(|e| e.trim().to_lowercase());
    Fields { user_name: text("userName"), name: text("displayName").filter(|n| !n.is_empty()).or(Some(joined).filter(|n| !n.is_empty())), email, active: v.get("active").and_then(truth), external: text("externalId"), password: text("password").filter(|p| !p.is_empty()) }
}

/// A PATCH on a user as the fields it changes.
fn patch_fields(args: &Value) -> Fields {
    let mut v = json!({});
    for o in args.get("Operations").and_then(|x| x.as_array()).into_iter().flatten() {
        let op = s(o, "op").to_ascii_lowercase();
        let value = o.get("value").cloned().unwrap_or(Value::Null);
        let path = s(o, "path");
        if op == "remove" {
            continue;
        }
        if path.is_empty() {
            for (k, x) in value.as_object().into_iter().flatten() {
                // "name.givenName": "…" instead of an object, as some services write it.
                match k.split_once('.') {
                    Some((a, b)) => v[a][b] = x.clone(),
                    None => v[k.as_str()] = x.clone(),
                }
            }
        } else if path.starts_with("emails") {
            v["emails"] = if value.is_array() { value } else { json!([{ "value": value, "primary": true }]) };
        } else if let Some((a, b)) = path.split_once('.') {
            v[a][b] = value;
        } else {
            v[path.as_str()] = value;
        }
    }
    fields(&v)
}

/// `attribute eq "value"` (the one filter identity services need); None: no filter.
fn filter_of(query: &HashMap<String, String>) -> Result<Option<(String, String)>, ()> {
    let Some(f) = query.get("filter").map(|f| f.trim()).filter(|f| !f.is_empty()) else { return Ok(None) };
    let mut parts = f.splitn(3, ' ');
    let (a, op, v) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or("").trim());
    let v = v.strip_prefix('"').and_then(|v| v.strip_suffix('"'));
    match v {
        Some(v) if op.eq_ignore_ascii_case("eq") => Ok(Some((a.to_ascii_lowercase(), v.replace("\\\"", "\"")))),
        _ => Err(()),
    }
}

fn list(all: Vec<Value>, query: &HashMap<String, String>) -> Answer {
    let num = |k: &str, d: usize| query.get(k).and_then(|x| x.parse::<usize>().ok()).unwrap_or(d);
    let total = all.len();
    let start = num("startIndex", 1).max(1);
    let page: Vec<Value> = all.into_iter().skip(start - 1).take(num("count", 200).min(500)).collect();
    ok(json!({ "schemas": [LIST], "totalResults": total, "startIndex": start, "itemsPerPage": page.len(), "Resources": page }))
}

/// One request: the token is checked, then the route.
pub fn handle(hub: &Arc<Hub>, method: &str, path: &str, query: &HashMap<String, String>, auth: &str, body: &[u8]) -> Answer {
    let cfg = hub.cfg();
    let token = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")).unwrap_or("").trim();
    if cfg.scim_hash.is_empty() || token.is_empty() || !crate::config::same(&cfg.scim_hash, &crate::api::key_hash(token)) {
        return err(401, "", "The token is wrong");
    }
    let args: Value = if body.is_empty() {
        json!({})
    } else {
        match serde_json::from_slice(body) {
            Ok(v) => v,
            Err(_) => return err(400, "invalidSyntax", "The body is not JSON"),
        }
    };
    let parts: Vec<&str> = path.trim_start_matches("/scim/v2").split('/').filter(|p| !p.is_empty()).collect();
    let a = route(hub, method, &parts, query, &args);
    if method != "GET" {
        let line = format!("SCIM: {method} /{} → {}", parts.join("/"), a.status);
        if a.status < 300 { hub.log.info(line) } else { hub.log.warn(line) }
    }
    a
}

fn route(hub: &Arc<Hub>, method: &str, p: &[&str], query: &HashMap<String, String>, args: &Value) -> Answer {
    let base = hub.base_url();
    match (method, p) {
        ("GET", ["ServiceProviderConfig"]) => ok(json!({
            "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
            "patch": { "supported": true }, "bulk": { "supported": false, "maxOperations": 0, "maxPayloadSize": 0 }, "filter": { "supported": true, "maxResults": 500 },
            "changePassword": { "supported": true }, "sort": { "supported": false }, "etag": { "supported": false },
            "authenticationSchemes": [{ "type": "oauthbearertoken", "name": "Bearer token", "description": "A token made in the admin console", "primary": true }],
        })),
        ("GET", ["ResourceTypes"]) => list(
            vec![
                json!({ "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], "id": "User", "name": "User", "endpoint": "/Users", "schema": USER }),
                json!({ "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], "id": "Group", "name": "Group", "endpoint": "/Groups", "schema": GROUP }),
            ],
            query,
        ),
        ("GET", ["Schemas"]) => {
            let attr = |n: &str, t: &str, multi: bool| json!({ "name": n, "type": t, "multiValued": multi, "required": n == "userName" || n == "displayName", "mutability": "readWrite", "returned": "default" });
            list(
                vec![
                    json!({ "id": USER, "name": "User", "attributes": [attr("userName", "string", false), attr("displayName", "string", false), attr("name", "complex", false), attr("emails", "complex", true), attr("active", "boolean", false), attr("externalId", "string", false)] }),
                    json!({ "id": GROUP, "name": "Group", "attributes": [attr("displayName", "string", false), attr("members", "complex", true), attr("externalId", "string", false)] }),
                ],
                query,
            )
        }
        ("GET", ["Users"]) => {
            let Ok(f) = filter_of(query) else { return err(400, "invalidFilter", "Only 'attribute eq \"value\"' is supported") };
            let st = hub.state.lock().unwrap();
            let all = st.accounts.list.iter().filter(|a| match &f {
                None => true,
                Some((k, v)) => match k.as_str() {
                    "username" => a.login == v.to_lowercase() || (a.login.is_empty() && a.email == v.to_lowercase()),
                    "externalid" => a.external == *v,
                    "id" => a.id == *v,
                    k if k.starts_with("emails") => a.email == v.to_lowercase(),
                    "displayname" => a.name == *v,
                    _ => false,
                },
            });
            list(all.map(|a| user_view(&st, a, &base)).collect(), query)
        }
        ("POST", ["Users"]) => {
            let f = fields(args);
            let user = f.user_name.clone().unwrap_or_default().to_lowercase();
            if user.is_empty() {
                return err(400, "invalidValue", "userName is needed");
            }
            let mut st = hub.state.lock().unwrap();
            let email = f.email.clone().unwrap_or_else(|| if user.contains('@') { user.clone() } else { String::new() });
            let login = if user == email { String::new() } else { user };
            match st.accounts.provision(&login, &email, f.name.as_deref().unwrap_or(""), f.external.as_deref().unwrap_or(""), f.password.as_deref()) {
                Ok(a) => {
                    if f.active == Some(false) {
                        st.accounts.get_mut(&a.id).unwrap().disabled = true;
                    }
                    hub.make_pmi(&mut st, &a.id);
                    hub.save_accounts(&st);
                    hub.event("account.created", json!({ "id": a.id, "login": a.login, "email": a.email, "name": a.name, "sso": true }));
                    let view = user_view(&st, st.accounts.get(&a.id).unwrap(), &base);
                    Answer { status: 201, body: view }
                }
                Err("account.exists") => err(409, "uniqueness", "There is such a user already"),
                Err(e) => err(400, "invalidValue", e),
            }
        }
        ("GET", ["Users", id]) => {
            let st = hub.state.lock().unwrap();
            match st.accounts.get(id) {
                Some(a) => ok(user_view(&st, a, &base)),
                None => err(404, "", "No such user"),
            }
        }
        ("PUT" | "PATCH", ["Users", id]) => {
            let f = if method == "PUT" { fields(args) } else { patch_fields(args) };
            let mut st = hub.state.lock().unwrap();
            if st.accounts.get(id).is_none() {
                return err(404, "", "No such user");
            }
            if let Err((status, kind, why)) = change(hub, &mut st, id, &f) {
                return err(status, kind, why);
            }
            ok(user_view(&st, st.accounts.get(id).unwrap(), &base))
        }
        ("DELETE", ["Users", id]) => {
            let mut st = hub.state.lock().unwrap();
            if st.accounts.get(id).is_none() {
                return err(404, "", "No such user");
            }
            hub.delete_account(&mut st, id);
            Answer { status: 204, body: Value::Null }
        }
        ("GET", ["Groups"]) => {
            let Ok(f) = filter_of(query) else { return err(400, "invalidFilter", "Only 'attribute eq \"value\"' is supported") };
            let st = hub.state.lock().unwrap();
            let all = st.accounts.groups.iter().filter(|g| match &f {
                None => true,
                Some((k, v)) => match k.as_str() {
                    "displayname" => g.name.eq_ignore_ascii_case(v),
                    "externalid" => g.external == *v,
                    "id" => g.id == *v,
                    _ => false,
                },
            });
            list(all.map(|g| group_view(&st, g, &base)).collect(), query)
        }
        ("POST", ["Groups"]) => {
            let name = clean(&s(args, "displayName"), 80);
            if name.is_empty() {
                return err(400, "invalidValue", "displayName is needed");
            }
            let mut st = hub.state.lock().unwrap();
            if st.accounts.groups.iter().any(|g| g.name.eq_ignore_ascii_case(&name)) {
                return err(409, "uniqueness", "There is such a group already");
            }
            let id = crate::config::new_salt()[..16].to_string();
            let members = member_ids(&st, args.get("members"));
            st.accounts.groups.push(Group { id: id.clone(), name, members, external: s(args, "externalId"), ..Group::default() });
            hub.save_accounts(&st);
            Answer { status: 201, body: group_view(&st, st.accounts.groups.last().unwrap(), &base) }
        }
        (m, ["Groups", id]) => {
            let mut st = hub.state.lock().unwrap();
            let Some(i) = st.accounts.groups.iter().position(|g| g.id == *id) else { return err(404, "", "No such group") };
            match m {
                "GET" => {}
                "DELETE" => {
                    st.accounts.groups.remove(i);
                    hub.save_accounts(&st);
                    return Answer { status: 204, body: Value::Null };
                }
                "PUT" => {
                    let members = member_ids(&st, args.get("members"));
                    let g = &mut st.accounts.groups[i];
                    let name = clean(&s(args, "displayName"), 80);
                    if !name.is_empty() {
                        g.name = name;
                    }
                    g.members = members;
                    hub.save_accounts(&st);
                }
                "PATCH" => {
                    patch_group(&mut st, i, args);
                    hub.save_accounts(&st);
                }
                _ => return err(405, "", "Not allowed"),
            }
            ok(group_view(&st, &st.accounts.groups[i], &base))
        }
        _ => err(404, "", "No such address"),
    }
}

/// The accounts a members list names (others are left out).
fn member_ids(st: &State, v: Option<&Value>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let one;
    let items: &[Value] = match v {
        Some(Value::Array(a)) => a,
        Some(x) if x.is_object() || x.is_string() => {
            one = [x.clone()];
            &one
        }
        _ => &[],
    };
    for m in items {
        let id = m.get("value").and_then(|x| x.as_str()).or(m.as_str()).unwrap_or("");
        if st.accounts.get(id).is_some() && !out.iter().any(|x| x == id) {
            out.push(id.to_string());
        }
    }
    out
}

fn patch_group(st: &mut State, i: usize, args: &Value) {
    for o in args.get("Operations").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
        let (op, path) = (s(&o, "op").to_ascii_lowercase(), s(&o, "path"));
        let value = o.get("value").cloned();
        // Without a path the value is an object of attributes.
        let (name, members) = if path.is_empty() {
            (value.as_ref().map(|v| s(v, "displayName")).unwrap_or_default(), value.as_ref().and_then(|v| v.get("members")).cloned())
        } else if path.eq_ignore_ascii_case("displayName") {
            (value.as_ref().and_then(|v| v.as_str()).unwrap_or("").to_string(), None)
        } else if let Some(id) = path.strip_prefix("members[value eq \"").and_then(|p| p.strip_suffix("\"]")) {
            (String::new(), Some(json!([{ "value": id }])))
        } else if path.eq_ignore_ascii_case("members") {
            // Removing "members" without saying whom removes everyone.
            (String::new(), Some(value.clone().unwrap_or_else(|| json!(st.accounts.groups[i].members))))
        } else {
            (String::new(), None)
        };
        let name = clean(&name, 80);
        if !name.is_empty() && op != "remove" {
            st.accounts.groups[i].name = name;
        }
        let Some(members) = members else { continue };
        let ids = member_ids(st, Some(&members));
        let g = &mut st.accounts.groups[i];
        match op.as_str() {
            "remove" => g.members.retain(|m| !ids.contains(m)),
            "replace" => g.members = ids,
            _ => {
                for id in ids {
                    if !g.members.contains(&id) {
                        g.members.push(id);
                    }
                }
            }
        }
    }
}

fn change(hub: &Hub, st: &mut State, id: &str, f: &Fields) -> Result<(), (u16, &'static str, &'static str)> {
    let taken = (409, "uniqueness", "Another user has it already");
    let user = f.user_name.as_deref().map(str::to_lowercase).filter(|u| !u.is_empty());
    let by_email = user.as_deref().is_some_and(|u| u.contains('@'));
    let email = f.email.clone().filter(|e| !e.is_empty()).or_else(|| user.clone().filter(|_| by_email));
    if let Some(u) = user.as_deref().filter(|_| !by_email) {
        if !crate::accounts::valid_login(u) {
            return Err((400, "invalidValue", "userName: 3 to 32 of a-z, 0-9, '.', '_', '-', or an email address"));
        }
        if st.accounts.login_taken(u, id) {
            return Err(taken);
        }
    }
    if let Some(e) = &email {
        if !crate::accounts::valid_email(e) {
            return Err((400, "invalidValue", "The email address is not one"));
        }
        if st.accounts.login_taken(e, id) {
            return Err(taken);
        }
    }
    if f.password.as_ref().is_some_and(|p| p.chars().count() < crate::accounts::MIN_PASSWORD) {
        return Err((400, "invalidValue", "The password is too short"));
    }
    let a = st.accounts.get_mut(id).unwrap();
    if let Some(u) = user {
        a.login = if by_email { String::new() } else { u };
    }
    if let Some(e) = email {
        a.email = e;
    }
    if let Some(n) = &f.name {
        a.name = clean(n, 60);
    }
    if let Some(x) = &f.external {
        a.external.clone_from(x);
    }
    if let Some(p) = &f.password {
        a.password = crate::accounts::hash_password(p);
    }
    if let Some(on) = f.active {
        a.disabled = !on;
    }
    if f.active == Some(false) || f.password.is_some() {
        // Turned off in the directory: signed out everywhere, now.
        st.accounts.end_sessions_of(id, "");
        for c in st.clients.values_mut().filter(|c| c.account.as_deref() == Some(id)) {
            c.account = None;
        }
    }
    hub.save_accounts(st);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn users_as_different_services_write_them() {
        let f = fields(&json!({ "userName": "Kim", "name": { "givenName": "Min", "familyName": "Kim" }, "emails": [{ "value": "a@b.co" }, { "value": "K@B.co", "primary": true }], "active": "True" }));
        assert_eq!((f.user_name.as_deref(), f.name.as_deref(), f.email.as_deref(), f.active), (Some("Kim"), Some("Min Kim"), Some("k@b.co"), Some(true)));
        let f = patch_fields(&json!({ "Operations": [{ "op": "Replace", "path": "active", "value": "False" }, { "op": "replace", "value": { "displayName": "Kim M" } }, { "op": "add", "path": "emails[type eq \"work\"].value", "value": "m@b.co" }] }));
        assert_eq!((f.active, f.name.as_deref(), f.email.as_deref()), (Some(false), Some("Kim M"), Some("m@b.co")));
        let q = |f: &str| HashMap::from([("filter".to_string(), f.to_string())]);
        assert_eq!(filter_of(&q("userName eq \"kim\"")), Ok(Some(("username".into(), "kim".into()))));
        assert!(filter_of(&q("userName sw \"k\"")).is_err());
    }
}

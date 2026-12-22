//! Workbooks and presentations with a password: the package inside is opened, and written again, by the
//! word processor's encryption (docscore::crypt); OpenDocument files by docscore::crypt_odf, old workbooks by lock_xls.rs, old
//! presentations by lock_ppt.rs.
//!
//!   pkg.unlock { data, password } → data (errors: PASSWORD_REQUIRED, PASSWORD_WRONG; a file without one as it is)
//!   pkg.lock   { data, password } → data

use base64::engine::{general_purpose::STANDARD, Engine as _};
use docscore::crypt;
use serde_json::{json, Value};

fn parts(args: &Value) -> Result<(Vec<u8>, &str), String> {
    let data = args.get("data").and_then(Value::as_str).ok_or("missing data")?;
    let password = args.get("password").and_then(Value::as_str).unwrap_or("");
    Ok((STANDARD.decode(data).map_err(|e| e.to_string())?, password))
}

pub fn unlock(args: &Value) -> Result<Value, String> {
    let (bytes, password) = parts(args)?;
    if !crypt::is_encrypted(&bytes) {
        let open = if bytes.starts_with(b"PK") { crate::lock_parts::open_odf(&bytes, password)? } else { match crate::lock_xls::open_xls(&bytes, password)? {
            Some(b) => Some(b),
            None => match crate::lock_doc::open_doc(&bytes, password)? {
                Some(b) => Some(b),
                None => crate::lock_ppt::open_ppt(&bytes, password)?,
            },
        } };
        return Ok(open.map_or_else(|| args["data"].clone(), |b| json!(STANDARD.encode(b))));
    }
    if password.is_empty() {
        return Err(crypt::NEED_PASSWORD.into());
    }
    Ok(json!(STANDARD.encode(crypt::decrypt(&bytes, password)?)))
}

pub fn lock(args: &Value) -> Result<Value, String> {
    let (bytes, password) = parts(args)?;
    if password.is_empty() {
        return Ok(args["data"].clone());
    }
    // An OpenDocument package names its kind first; its parts are locked one by one.
    let odf = bytes.get(30..).is_some_and(|b| b.starts_with(b"mimetypeapplication/vnd.oasis.opendocument"));
    // A compound file that is not a locked package: an old workbook or presentation (RC4 is all these formats have).
    let old = bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) && !crypt::is_encrypted(&bytes);
    Ok(json!(STANDARD.encode(if odf { crate::lock_parts::lock_odf(&bytes, password)? } else if old && crate::lock_doc::is_doc(&bytes) { crate::lock_doc::lock_doc(&bytes, password)? } else if old && crate::lock_xls::is_xls(&bytes) { crate::lock_xls::lock_xls(&bytes, password)? } else if old { crate::lock_ppt::lock_ppt(&bytes, password)? } else { crypt::encrypt(&bytes, password)? })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_locked_workbook_opens_with_its_password_only() {
        let book = crate::call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let id = book["id"].clone();
        crate::call("sheet.apply", &json!({ "id": id, "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "secret" }] })).unwrap();
        let data = crate::call("sheet.save", &json!({ "id": id, "format": "xlsx" })).unwrap();
        assert_eq!(unlock(&json!({ "data": data })).unwrap(), data);
        let locked = crate::call("pkg.lock", &json!({ "data": data, "password": "가나다 1" })).unwrap();
        assert_eq!(unlock(&json!({ "data": locked })).unwrap_err(), crypt::NEED_PASSWORD);
        assert_eq!(unlock(&json!({ "data": locked, "password": "no" })).unwrap_err(), crypt::WRONG_PASSWORD);
        assert_eq!(crate::call("pkg.unlock", &json!({ "data": locked, "password": "가나다 1" })).unwrap(), data);
    }
}

//! Storage with the S3 interface: an address, a bucket, a region and a key pair. Requests are signed with
//! signature version 4; "folders" are the parts of the keys before a slash.
use crate::cloud::{self, status_error, Answer, Drive, CONFLICT};
use crate::oauth::encode;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn hash(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}
fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("a key of any length");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// Seconds since 1970 → "20261220T101500Z".
pub(crate) fn stamp(seconds: u64) -> String {
    let (days, rest) = ((seconds / 86_400) as i64, seconds % 86_400);
    // The civil date of a day count.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}{m:02}{d:02}T{:02}{:02}{:02}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

/// What a request is signed with.
struct Signing<'a> {
    key: &'a str,
    secret: &'a str,
    region: &'a str,
    /// "20261220T101500Z"
    time: &'a str,
}

/// The Authorization header. `headers`: those that are signed, names in small letters and in order.
fn authorization(s: &Signing, method: &str, path: &str, query: &str, headers: &[(String, String)], body: &str) -> String {
    let names = headers.iter().map(|h| h.0.as_str()).collect::<Vec<_>>().join(";");
    let list: String = headers.iter().map(|(k, v)| format!("{k}:{}\n", v.trim())).collect();
    let request = format!("{method}\n{path}\n{query}\n{list}\n{names}\n{body}");
    let day = &s.time[..8];
    let scope = format!("{day}/{}/s3/aws4_request", s.region);
    let text = format!("AWS4-HMAC-SHA256\n{}\n{scope}\n{}", s.time, hash(request.as_bytes()));
    let mut k = hmac(format!("AWS4{}", s.secret).as_bytes(), day);
    for part in [s.region, "s3", "aws4_request"] {
        k = hmac(&k, part);
    }
    format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={names}, Signature={}", s.key, hex(&hmac(&k, &text)))
}

/// A signed request for `key` in the bucket ("" for the bucket itself).
fn call(drive: &Drive, method: &str, key: &str, query: &[(&str, &str)], more: &[(&str, &str)], body: &[u8]) -> Result<Answer, String> {
    let secret = drive.password.clone().or_else(|| crate::secrets::get(&format!("cloud/{}", drive.id))).unwrap_or_default();
    let url = drive.url.trim().trim_end_matches('/');
    let (scheme, rest) = url.split_once("://").ok_or_else(|| status_error(404))?;
    let (host, prefix) = rest.split_once('/').map_or((rest, String::new()), |(h, p)| (h, format!("/{p}")));
    let key: Vec<String> = key.split('/').map(encode).collect();
    let (host, path) = if drive.in_host {
        (format!("{}.{host}", drive.bucket), format!("{prefix}/{}", key.join("/")))
    } else {
        (host.to_string(), format!("{prefix}/{}/{}", encode(&drive.bucket), key.join("/")))
    };
    let mut query: Vec<String> = query.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect();
    query.sort();
    let query = query.join("&");
    let time = stamp(SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()));
    let body_hash = hash(body);
    let mut headers: Vec<(String, String)> = vec![("host".into(), host.clone()), ("x-amz-content-sha256".into(), body_hash.clone()), ("x-amz-date".into(), time.clone())];
    headers.extend(more.iter().map(|(k, v)| (k.to_lowercase(), v.to_string())));
    headers.sort();
    let region = if drive.region.trim().is_empty() { "us-east-1" } else { drive.region.trim() };
    let signed = authorization(&Signing { key: &drive.user, secret: &secret, region, time: &time }, method, &path, &query, &headers, &body_hash);
    let mut request = ureq::http::Request::builder().method(method).uri(format!("{scheme}://{host}{path}{}{query}", if query.is_empty() { "" } else { "?" }));
    for (k, v) in headers.iter().filter(|h| h.0 != "host") {
        request = request.header(k, v);
    }
    cloud::send(request.header("Authorization", signed), body.to_vec())
}

fn good(r: Answer) -> Result<Answer, String> {
    if r.status < 300 {
        return Ok(r);
    }
    let why = inner(&String::from_utf8_lossy(&r.body), "Message").map(cloud::unescape).unwrap_or_default();
    Err(match r.status {
        404 | 412 => status_error(r.status),
        s if why.is_empty() => status_error(s),
        s => format!("{} {why}", status_error(s)),
    })
}

/// What is between <name> and </name>, the first one.
fn inner<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    let from = xml.find(&format!("<{name}>"))? + name.len() + 2;
    Some(&xml[from..from + xml[from..].find(&format!("</{name}>"))?])
}
fn each<'a>(xml: &'a str, name: &str) -> Vec<&'a str> {
    let (open, close) = (format!("<{name}>"), format!("</{name}>"));
    xml.split(&open).skip(1).filter_map(|x| x.split(&close).next()).collect()
}

fn key_of(path: &str) -> String {
    path.split('/').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("/")
}

pub fn list(drive: &Drive, path: &str) -> Result<Vec<Value>, String> {
    let mut prefix = key_of(path);
    if !prefix.is_empty() {
        prefix.push('/');
    }
    let mut out = Vec::new();
    let mut token = String::new();
    for _ in 0..500 {
        let mut query = vec![("list-type", "2"), ("delimiter", "/"), ("prefix", prefix.as_str())];
        if !token.is_empty() {
            query.push(("continuation-token", &token));
        }
        let r = good(call(drive, "GET", "", &query, &[], &[])?)?;
        let xml = String::from_utf8_lossy(&r.body).into_owned();
        let name = |key: &str| cloud::unescape(key).strip_prefix(&prefix).unwrap_or("").trim_end_matches('/').to_string();
        for p in each(&xml, "CommonPrefixes") {
            let n = name(inner(p, "Prefix").unwrap_or(""));
            if !n.is_empty() {
                out.push(json!({ "name": n, "path": format!("/{prefix}{n}"), "dir": true, "size": 0, "modified": "", "etag": "" }));
            }
        }
        for c in each(&xml, "Contents") {
            let n = name(inner(c, "Key").unwrap_or(""));
            // (The empty object that stands for the folder itself has no name here.)
            if !n.is_empty() {
                out.push(json!({ "name": n, "path": format!("/{prefix}{n}"), "dir": false, "size": inner(c, "Size").and_then(|s| s.parse::<u64>().ok()).unwrap_or(0), "modified": inner(c, "LastModified").unwrap_or(""), "etag": cloud::unescape(inner(c, "ETag").unwrap_or("")) }));
            }
        }
        token = inner(&xml, "NextContinuationToken").map(cloud::unescape).unwrap_or_default();
        if token.is_empty() {
            break;
        }
    }
    Ok(out)
}

pub fn read(drive: &Drive, path: &str) -> Result<(Vec<u8>, String), String> {
    let r = good(call(drive, "GET", &key_of(path), &[], &[], &[])?)?;
    let tag = r.header("etag").unwrap_or_default();
    Ok((r.body, tag))
}

fn tag_now(drive: &Drive, key: &str) -> Result<Option<String>, String> {
    let r = call(drive, "HEAD", key, &[], &[], &[])?;
    if r.status == 404 {
        return Ok(None);
    }
    Ok(good(r)?.header("etag"))
}

/// With `etag`: the version is looked at first, and servers that can compare it do so too.
pub fn write(drive: &Drive, path: &str, data: &[u8], etag: &str) -> Result<String, String> {
    let key = key_of(path);
    let mut answer = None;
    if !etag.is_empty() {
        if tag_now(drive, &key)?.as_deref() != Some(etag) {
            return Err(CONFLICT.into());
        }
        // 400 and 501: a server without conditional writes.
        answer = Some(call(drive, "PUT", &key, &[], &[("if-match", etag)], data)?).filter(|r| !matches!(r.status, 400 | 501));
    }
    let r = match answer {
        Some(r) => r,
        None => call(drive, "PUT", &key, &[], &[], data)?,
    };
    // 409: someone else writes it at this moment.
    if matches!(r.status, 409 | 412) {
        return Err(CONFLICT.into());
    }
    match good(r)?.header("etag") {
        Some(tag) => Ok(tag),
        None => Ok(tag_now(drive, &key)?.unwrap_or_default()),
    }
}

pub fn mkdir(drive: &Drive, path: &str) -> Result<(), String> {
    good(call(drive, "PUT", &format!("{}/", key_of(path)), &[], &[], &[])?).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_signature_is_the_one_of_the_published_example() {
        // The example in the description of the signature: GET of a part of test.txt.
        let empty = hash(b"");
        let headers: Vec<(String, String)> = [("host", "examplebucket.s3.amazonaws.com"), ("range", "bytes=0-9"), ("x-amz-content-sha256", empty.as_str()), ("x-amz-date", "20130524T000000Z")].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let s = Signing { key: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", time: "20130524T000000Z" };
        let a = authorization(&s, "GET", "/test.txt", "", &headers, &empty);
        assert!(a.ends_with("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"), "{a}");
        assert_eq!(stamp(1_369_353_600), "20130524T000000Z");
        assert_eq!(stamp(1_709_210_096), "20240229T123456Z");
    }
}

//! Digital signatures: certificates (self-signed, PKCS#12), signing as an incremental update with a
//! detached CMS signature (SHA-256 with RSA) and a visible appearance, and checking signatures.

use crate::content::n;
use crate::crypto::{self, der, Rng};
use crate::forms;
use crate::geom::View;
use crate::meta::pdf_date_to_iso;
use crate::obj::{decode_text, name, nums, text, Dict, Model, Obj};
use crate::text::r2;
use base64::Engine as _;
use serde_json::{json, Value};

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn b64_arg(v: &Value, key: &str) -> Result<Vec<u8>, String> {
    let s = v.get(key).and_then(|x| x.as_str()).ok_or_else(|| format!("{key} missing"))?;
    let s = s.find(";base64,").map(|i| &s[i + 8..]).unwrap_or(s);
    b64().decode(s.trim()).map_err(|e| format!("{key}: bad base64: {e}"))
}

/// Seed for the random generator: the caller's bytes (the web page sends its secure random bytes).
fn rng_of(v: &Value) -> Rng {
    let seed = b64_arg(v, "seed").unwrap_or_default();
    let mut extra = seed.clone();
    extra.extend_from_slice(&now(v).to_le_bytes());
    Rng::new(&extra)
}

/// Seconds since 1970: the `time` argument, else the system clock (not on the web build).
pub fn now(v: &Value) -> i64 {
    if let Some(t) = v.get("time").and_then(|x| x.as_f64()) {
        return t as i64;
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
    }
    #[cfg(target_arch = "wasm32")]
    {
        0
    }
}

/// `pdf.certCreate { name, organization?, email?, days?, password, seed?, time? }` → `{ p12, info }`.
pub fn cert_create(v: &Value) -> Result<Value, String> {
    let cn = v.get("name").and_then(|x| x.as_str()).map(str::trim).filter(|s| !s.is_empty()).ok_or("name missing")?;
    let org = v.get("organization").and_then(|x| x.as_str()).unwrap_or("").trim();
    let email = v.get("email").and_then(|x| x.as_str()).unwrap_or("").trim();
    let days = v.get("days").and_then(|x| x.as_u64()).unwrap_or(1825).clamp(1, 36500) as u32;
    let password = v.get("password").and_then(|x| x.as_str()).unwrap_or("");
    let bits = v.get("bits").and_then(|x| x.as_u64()).unwrap_or(2048) as usize;
    let mut rng = rng_of(v);
    // Issued by another certificate (an organisation's own authority) when one is given.
    let issuer = match v.get("issuerP12").and_then(|x| x.as_str()) {
        Some(_) => Some(crypto::p12_read(&b64_arg(v, "issuerP12")?, v.get("issuerPassword").and_then(|x| x.as_str()).unwrap_or(""))?),
        None => None,
    };
    let ca = v.get("authority").and_then(|x| x.as_bool()).unwrap_or(false);
    let id = crypto::create_cert(cn, org, email, days, now(v), bits, &mut rng, issuer.as_ref(), ca)?;
    let p12 = crypto::p12_write(&id, password, cn, &mut rng);
    Ok(json!({ "p12": b64().encode(p12), "cert": b64().encode(&id.cert), "info": crypto::cert_info(&id.cert)? }))
}

/// `pdf.timestampReply { request, p12, password, time?, serial? }`: answer a time-stamp request with a
/// certificate of one's own (a time-stamp authority run by the user or used in tests) → response (base64).
pub fn timestamp_reply(v: &Value) -> Result<Value, String> {
    let req = b64_arg(v, "request")?;
    let id = crypto::p12_read(&b64_arg(v, "p12")?, v.get("password").and_then(|x| x.as_str()).unwrap_or(""))?;
    let serial = v.get("serial").and_then(|x| x.as_u64()).unwrap_or(1);
    Ok(json!(b64().encode(crypto::ts_respond(&req, &id, now(v), serial)?)))
}

/// `pdf.certFile { data }`: certificates of a .cer / .crt / .pem file → `[{ der, info }]`.
pub fn cert_file(v: &Value) -> Result<Value, String> {
    let data = b64_arg(v, "data")?;
    let list = crypto::certs_from_file(&data)?;
    Ok(json!(list.iter().map(|c| json!({ "der": b64().encode(c), "info": crypto::cert_info(c).ok() })).collect::<Vec<_>>()))
}

/// `pdf.certInfo { p12, password }` → `CertInfo` (`Err("password")` when the password is wrong).
pub fn cert_info(v: &Value) -> Result<Value, String> {
    let data = b64_arg(v, "p12")?;
    let id = crypto::p12_read(&data, v.get("password").and_then(|x| x.as_str()).unwrap_or(""))?;
    let mut info = json!(crypto::cert_info(&id.cert)?);
    info["chain"] = json!(id.chain.iter().filter_map(|c| crypto::cert_info(c).ok()).collect::<Vec<_>>());
    Ok(info)
}

/// `D:YYYYMMDDHHmmSS+hh'mm'` for a Unix time and a UTC offset in minutes.
fn pdf_date(t: i64, tz_min: i64) -> String {
    let (y, mo, d, h, mi, s) = der::unix_to_parts(t + tz_min * 60);
    let sign = if tz_min < 0 { '-' } else { '+' };
    let a = tz_min.abs();
    format!("D:{y:04}{mo:02}{d:02}{h:02}{mi:02}{s:02}{sign}{:02}'{:02}'", a / 60, a % 60)
}

fn shown_date(t: i64, tz_min: i64) -> String {
    let (y, mo, d, h, mi, s) = der::unix_to_parts(t + tz_min * 60);
    let sign = if tz_min < 0 { '-' } else { '+' };
    let a = tz_min.abs();
    format!("{y:04}.{mo:02}.{d:02} {h:02}:{mi:02}:{s:02} {sign}{:02}:{:02}", a / 60, a % 60)
}

const PLACEHOLDER: &[u8] = b"[0 9999999999 9999999999 9999999999]";

/// The visible signature: picture on the left (when given), the signer, date and reason on the right.
fn appearance(m: &mut Model, bw: f64, bh: f64, lines: &[String], image: Option<(u32, u32, u32)>) -> Dict {
    let mut res = Dict::new();
    let mut c = String::from("q\n");
    let mut tx = 3.0;
    if let Some((img, iw, ih)) = image {
        let area_w = if lines.is_empty() { bw - 4.0 } else { bw * 0.42 };
        let s = ((area_w) / iw as f64).min((bh - 4.0) / ih as f64);
        let (w, h) = (iw as f64 * s, ih as f64 * s);
        c += &format!("q {} 0 0 {} {} {} cm /Img Do Q\n", n(w), n(h), n(2.0 + (area_w - w) / 2.0), n((bh - h) / 2.0));
        res.set("XObject", Dict::new().with("Img", Obj::Ref(img)));
        tx = area_w + 6.0;
    }
    if !lines.is_empty() {
        let mut fw = crate::fonts::Writer::new(false);
        let mut names = crate::fonts::FormFonts::default();
        let encs: Vec<crate::fonts::Shaped> = lines.iter().map(|l| fw.shape(m, l)).collect();
        let widest = encs.iter().map(|e| e.w).fold(1.0, f64::max);
        let avail = (bw - tx - 3.0).max(10.0);
        let size = ((bh - 4.0) / (lines.len() as f64 * 1.2)).min(avail * 1000.0 / widest).clamp(3.0, 13.0);
        let top = (bh + lines.len() as f64 * size * 1.2) / 2.0 - size * 0.95;
        c += &format!("BT 0.1 0.1 0.1 rg {} TL {} {} Td\n", n(size * 1.2), n(tx), n(top));
        for (i, e) in encs.iter().enumerate() {
            if i > 0 {
                c += "T*\n";
            }
            c += &format!("/{} {} Tf {} Tj\n", names.name(e.font), n(size), e.show());
        }
        c += "ET\n";
        res.set("Font", names.dict());
    }
    c += "Q\n";
    let id = m.add(forms::appearance_stream(&c, bw, bh, res));
    Dict::new().with("N", Obj::Ref(id))
}

/// `pdf.sign`: returns the signed file (the document's bytes plus an incremental update).
pub fn sign(prev_model: &Model, prev: &[u8], v: &Value) -> Result<Vec<u8>, String> {
    let p12 = b64_arg(v, "p12")?;
    let ident = crypto::p12_read(&p12, v.get("password").and_then(|x| x.as_str()).unwrap_or(""))?;
    let info = crypto::cert_info(&ident.cert)?;
    let t = now(v);
    let tz = v.get("tzOffset").and_then(|x| x.as_i64()).unwrap_or(0);
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let (reason, location, contact) = (s("reason"), s("location"), s("contact"));
    let mut m = prev_model.clone();
    let af = forms::ensure_acroform(&mut m);
    if let Some(d) = m.dict_mut(af) {
        d.set("SigFlags", 3);
    }

    // The field: an empty signature field named by `field`, or a new one at `page` / `rect`.
    let existing = v.get("field").and_then(|x| x.as_str()).and_then(|nm| forms::fields(&m).into_iter().find(|f| f.name == nm && f.kind == "signature"));
    let pages = forms::widget_pages(&m);
    let (widget, pi) = match existing {
        Some(f) => {
            if m.dict(f.obj).and_then(|d| d.get("V")).is_some() {
                return Err(format!("{} is signed already", f.name));
            }
            let w = *f.widgets.first().ok_or("the field has no widget")?;
            (w, *pages.get(&w).ok_or("the field is on no page")?)
        }
        None => {
            let pi = v.get("page").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
            if pi >= m.pages.len() {
                return Err("page out of range".into());
            }
            let r: Vec<f64> = v.get("rect").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
            let visible = r.len() == 4 && r[2].abs() >= 2.0 && r[3].abs() >= 2.0;
            let page = m.pages[pi];
            let view = View::of(&m, page);
            let user = if visible {
                view.rect_to_user([r[0].min(r[0] + r[2]), r[1].min(r[1] + r[3]), r[2].abs(), r[3].abs()])
            } else {
                [0.0; 4]
            };
            let names: Vec<String> = forms::fields(&m).into_iter().map(|f| f.name).collect();
            let nm = (1..).map(|i| format!("Signature{i}")).find(|c| !names.contains(c)).expect("name");
            let w = m.add(
                Dict::new()
                    .with("Type", name("Annot"))
                    .with("Subtype", name("Widget"))
                    .with("FT", name("Sig"))
                    .with("T", text(&nm))
                    .with("Rect", nums(&user))
                    .with("P", Obj::Ref(page))
                    .with("F", 132),
            );
            forms::add_root_field(&mut m, w);
            forms::attach_widget(&mut m, pi, w);
            (w, pi)
        }
    };

    // The visible part.
    let page = m.pages[pi];
    let view = View::of(&m, page);
    let rect = m.dict(widget).and_then(|d| m.rect(d.get("Rect"))).unwrap_or([0.0; 4]);
    let vr = view.rect_to_view(rect);
    if vr[2] >= 2.0 && vr[3] >= 2.0 {
        let mut lines = Vec::new();
        if v.get("showText").and_then(|x| x.as_bool()).unwrap_or(true) {
            lines.push(format!("Digitally signed by {}", info.subject));
            lines.push(format!("Date: {}", shown_date(t, tz)));
            if !reason.is_empty() {
                lines.push(format!("Reason: {reason}"));
            }
            if !location.is_empty() {
                lines.push(format!("Location: {location}"));
            }
        }
        let image = match b64_arg(v, "image") {
            Ok(png) if !png.is_empty() => Some(crate::images::image_object(&mut m, &png, "png")?),
            _ => None,
        };
        let ap = appearance(&mut m, vr[2], vr[3], &lines, image);
        if let Some(ap_id) = ap.get("N").and_then(|o| o.as_ref_id()) {
            if let Some(crate::obj::Obj::Stream(st)) = m.objs.get_mut(&ap_id) {
                st.dict.set("Matrix", nums(&view.rot_matrix()));
            }
        }
        if let Some(d) = m.dict_mut(widget) {
            d.set("AP", ap);
            d.set("F", 4);
        }
    }

    // Long-term validation: the certificates needed to check the signature later go into the document
    // security store.
    if v.get("embedChain").and_then(|x| x.as_bool()).unwrap_or(true) {
        add_dss(&mut m, std::iter::once(&ident.cert).chain(ident.chain.iter()));
    }
    let tsa_url = v.get("timestampUrl").and_then(|x| x.as_str()).map(str::trim).unwrap_or("").to_string();
    let client = if tsa_url.is_empty() {
        None
    } else {
        Some(crate::host::timestamp_client().ok_or("time stamps need the desktop app")?)
    };

    // The signature value, with room for the CMS (and a time stamp).
    let room = 8192 + ident.cert.len() * 2 + ident.chain.iter().map(|c| c.len() * 2).sum::<usize>() + if client.is_some() { 16384 } else { 0 };
    let mut sig = Dict::new()
        .with("Type", name("Sig"))
        .with("Filter", name("MyOmniDocs.Sign"))
        .with("SubFilter", name("ETSI.CAdES.detached"))
        .with("Name", text(&info.subject))
        .with("M", Obj::Str(pdf_date(t, tz).into_bytes()));
    if !reason.is_empty() {
        sig.set("Reason", text(&reason));
    }
    if !location.is_empty() {
        sig.set("Location", text(&location));
    }
    if !contact.is_empty() {
        sig.set("ContactInfo", text(&contact));
    }
    sig.set("ByteRange", Obj::Array(vec![Obj::Int(0), Obj::Int(9_999_999_999), Obj::Int(9_999_999_999), Obj::Int(9_999_999_999)]));
    sig.set("Contents", Obj::Str(vec![0u8; room]));
    let sig_id = m.add(sig);
    if let Some(d) = m.dict_mut(widget) {
        d.set("V", Obj::Ref(sig_id));
    }

    let mut out = m.write_update(prev, prev_model);
    let tail_from = prev.len();
    let at = out[tail_from..].windows(PLACEHOLDER.len()).position(|w| w == PLACEHOLDER).ok_or("byte range placeholder lost")? + tail_from;
    let c0 = out[at..].windows(11).position(|w| w == b"/Contents <").ok_or("contents placeholder lost")? + at + 10;
    let c1 = c0 + 2 + room * 2;
    if out.get(c1 - 1) != Some(&b'>') {
        return Err("contents placeholder malformed".into());
    }
    let br = format!("[0 {} {} {}]", c0, c1, out.len() - c1);
    let mut br = br.into_bytes();
    br.resize(PLACEHOLDER.len(), b' ');
    out[at..at + PLACEHOLDER.len()].copy_from_slice(&br);
    let digest = {
        use sha2::Digest;
        let mut h = sha2::Sha256::new();
        h.update(&out[..c0]);
        h.update(&out[c1..]);
        let r: [u8; 32] = h.finalize().into();
        r
    };
    let seed = b64_arg(v, "seed").unwrap_or_default();
    let stamp = |sig: &[u8]| -> Result<Vec<u8>, String> {
        let post = client.ok_or("no time-stamp client")?;
        let mut nonce = [0u8; 8];
        nonce.copy_from_slice(&crypto::sha256(&[seed.as_slice(), sig, &t.to_le_bytes()].concat())[..8]);
        nonce[0] &= 0x7f;
        let req = crypto::ts_request(&crypto::sha256(sig), &nonce);
        let token = crypto::ts_token(&post(&tsa_url, &req)?)?;
        let check = crypto::ts_check(&token, sig);
        if !check.valid {
            return Err(format!("the time stamp does not hold: {}", check.error.unwrap_or_default()));
        }
        Ok(token)
    };
    let cms = crypto::cms_build(&digest, &ident, None, None, if client.is_some() { Some(&stamp) } else { None })?;
    if cms.len() > room {
        return Err("the signature does not fit".into());
    }
    let hex: String = cms.iter().map(|b| format!("{b:02X}")).collect();
    out[c0 + 1..c0 + 1 + hex.len()].copy_from_slice(hex.as_bytes());
    Ok(out)
}

/// Add certificates to the document security store (catalog `/DSS /Certs`), once each.
fn add_dss<'a>(m: &mut Model, certs: impl Iterator<Item = &'a Vec<u8>>) {
    let mut have = dss_certs(m);
    let dss = m.catalog().and_then(|c| c.get("DSS")).map(|o| m.resolve(o).clone()).and_then(|o| o.as_dict().cloned()).unwrap_or_default();
    let mut list = m.rarray(dss.get("Certs")).cloned().unwrap_or_default();
    for c in certs {
        if have.contains(c) {
            continue;
        }
        let id = m.add(crate::obj::flate_stream(Dict::new(), c));
        list.push(Obj::Ref(id));
        have.push(c.clone());
    }
    let mut dss = dss;
    dss.set("Certs", Obj::Array(list));
    let root = m.root;
    if let Some(cat) = m.dict_mut(root) {
        cat.set("DSS", dss);
    }
}

/// Certificates in the document security store.
fn dss_certs(m: &Model) -> Vec<Vec<u8>> {
    let Some(dss) = m.catalog().and_then(|c| c.get("DSS")).and_then(|o| m.rdict(o)) else { return Vec::new() };
    m.rarray(dss.get("Certs")).map(|a| a.iter().filter_map(|o| crate::cstream::decoded(m.resolve(o))).collect()).unwrap_or_default()
}

/// Signatures of the document, checked against `data` (the file as it is now). `trusted` are the
/// user's trusted certificates (DER); the system's roots count too.
pub fn verify(m: &Model, data: &[u8], trusted: &[Vec<u8>]) -> Vec<Value> {
    let dss = dss_certs(m);
    let mut anchors: Vec<(Vec<u8>, &'static str)> = trusted.iter().map(|c| (c.clone(), "list")).collect();
    anchors.extend(crate::host::system_roots().iter().map(|c| (c.clone(), "system")));
    let pages = forms::widget_pages(m);
    let mut out = Vec::new();
    for f in forms::fields(m) {
        if f.kind != "signature" {
            continue;
        }
        let Some(sig) = m.dict(f.obj).and_then(|d| d.get("V")).and_then(|o| m.rdict(o)) else { continue };
        let st = |k: &str| sig.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default();
        let contents = sig.get("Contents").and_then(|o| m.resolve(o).as_str_bytes()).unwrap_or(&[]).to_vec();
        let br: Vec<usize> = m.rarray(sig.get("ByteRange")).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).map(|x| x.max(0.0) as usize).collect()).unwrap_or_default();
        let w = f.widgets.first().copied().unwrap_or(f.obj);
        let (page, rect) = match pages.get(&w) {
            Some(&pi) => {
                let r = m.dict(w).and_then(|d| m.rect(d.get("Rect"))).unwrap_or([0.0; 4]);
                (json!(pi), json!(View::of(m, m.pages[pi]).rect_to_view(r).map(r2)))
            }
            None => (Value::Null, Value::Null),
        };
        let mut j = json!({
            "field": f.name, "page": page, "rect": rect,
            "name": st("Name"), "reason": st("Reason"), "location": st("Location"), "contact": st("ContactInfo"),
            "signingTime": pdf_date_to_iso(&st("M")),
            "subFilter": sig.name("SubFilter").map(|s| String::from_utf8_lossy(s).into_owned()).unwrap_or_default(),
            "trusted": false,
        });
        let sane = br.len() == 4 && br[0] == 0 && br[1] <= br[2] && br[2].checked_add(br[3]).is_some_and(|e| e <= data.len());
        if !sane {
            j["valid"] = json!(false);
            j["digestOk"] = json!(false);
            j["signatureOk"] = json!(false);
            j["error"] = json!("bad byte range");
            out.push(j);
            continue;
        }
        let gap = &data[br[1]..br[2]];
        let gap_ok = gap.first() == Some(&b'<') && gap.last() == Some(&b'>');
        let parts = [&data[..br[1]], &data[br[2]..br[2] + br[3]]];
        let check = crypto::cms_verify(&contents, &parts);
        let covers = br[2] + br[3] == data.len() || data[br[2] + br[3]..].iter().all(|c| c.is_ascii_whitespace() || *c == 0);
        let valid = check.digest_ok && check.signature_ok && gap_ok;
        let at_time = check.signing_time.clone().unwrap_or_else(|| j["signingTime"].as_str().unwrap_or("").to_string());
        let cert_ok = check.signer.as_ref().map(|s| {
            let t = at_time.get(..19).unwrap_or("");
            t.is_empty() || (s.not_before.get(..19).unwrap_or("") <= t && t <= s.not_after.get(..19).unwrap_or("9999"))
        });
        if let Some(t) = &check.signing_time {
            j["signingTime"] = json!(t);
        }
        j["digestOk"] = json!(check.digest_ok && gap_ok);
        j["signatureOk"] = json!(check.signature_ok);
        j["valid"] = json!(valid);
        j["coversWholeDocument"] = json!(covers);
        j["modifiedAfter"] = json!(!covers);
        j["digestAlgorithm"] = json!(check.digest_algorithm);
        j["selfSigned"] = json!(check.signer.as_ref().map(|s| s.self_signed).unwrap_or(false));
        j["certValidAtSigning"] = json!(cert_ok.unwrap_or(false));
        j["signer"] = json!(check.signer);
        j["chain"] = json!(check.chain);
        // A time stamp, then the path to a trusted certificate (at the stamped time when there is one).
        let ts = check.timestamp_token.as_ref().map(|t| crypto::ts_check(t, &check.signature_value));
        let at = ts.as_ref().filter(|t| t.valid).and_then(|t| t.unix).or_else(|| parse_iso(j["signingTime"].as_str().unwrap_or("")));
        if let Some(signer) = &check.signer_der {
            let mut pool = check.certs.clone();
            pool.extend(dss.iter().cloned());
            if let Some(t) = &ts {
                pool.extend(t.certs.iter().cloned());
            }
            let chain = crypto::check_chain(signer, &pool, &anchors, at);
            j["trusted"] = json!(chain.trusted && valid);
            j["trustSource"] = json!(chain.source);
            j["trustProblem"] = json!(chain.problem);
            j["path"] = json!(chain.path);
            j["signerCert"] = json!(b64().encode(signer));
            j["ltv"] = json!(dss.iter().any(|c| c == signer));
        }
        j["timestamp"] = json!(ts);
        if let Some(e) = check.error {
            j["error"] = json!(e);
        } else if !gap_ok {
            j["error"] = json!("the signed ranges do not surround the signature");
        }
        out.push(j);
    }
    out
}

/// Unix time of an ISO 8601 date-time (`YYYY-MM-DDTHH:MM:SS`, optional zone).
fn parse_iso(s: &str) -> Option<i64> {
    let num = |a: usize, b: usize| s.get(a..b)?.parse::<u32>().ok();
    let (y, mo, d, h, mi, se) = (num(0, 4)?, num(5, 7)?, num(8, 10)?, num(11, 13)?, num(14, 16)?, num(17, 19)?);
    let mut t = der::parts_to_unix(y as i64, mo, d, h, mi, se);
    let zone = s.get(19..).unwrap_or("");
    if zone.len() >= 6 && (zone.starts_with('+') || zone.starts_with('-')) {
        let off = (zone[1..3].parse::<i64>().ok()? * 3600) + zone[4..6].parse::<i64>().ok()? * 60;
        t -= if zone.starts_with('-') { -off } else { off };
    }
    Some(t)
}

/// Whether the document carries signature values (its later saves must append, not rewrite).
pub fn has_signatures(m: &Model) -> bool {
    forms::fields(m).iter().any(|f| f.kind == "signature" && m.dict(f.obj).is_some_and(|d| d.contains("V")))
}

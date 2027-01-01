//! Digital signatures: certificates (self-signed, PKCS#12, or keys the system or a token keeps), signing as
//! an incremental update with a detached CMS signature and a visible appearance — approvals, certifications
//! (what may change afterwards) and signatures that lock fields — document time stamps, and checking them.

use crate::content::n;
use crate::crypto::revocation::Kind;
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

pub fn b64_arg(v: &Value, key: &str) -> Result<Vec<u8>, String> {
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

/// `pdf.certCreate { name, organization?, email?, days?, password, keyType?, seed?, time? }` → `{ p12, info }`.
pub fn cert_create(v: &Value) -> Result<Value, String> {
    let cn = v.get("name").and_then(|x| x.as_str()).map(str::trim).filter(|s| !s.is_empty()).ok_or("name missing")?;
    let org = v.get("organization").and_then(|x| x.as_str()).unwrap_or("").trim();
    let email = v.get("email").and_then(|x| x.as_str()).unwrap_or("").trim();
    let days = v.get("days").and_then(|x| x.as_u64()).unwrap_or(1825).clamp(1, 36500) as u32;
    let password = v.get("password").and_then(|x| x.as_str()).unwrap_or("");
    // The kind of key: `keyType` (rsa2048, rsa3072, rsa4096, p256, p384), or RSA of `bits`.
    let key_type = match v.get("keyType").and_then(|x| x.as_str()) {
        Some(t) => t.to_string(),
        None => format!("rsa{}", v.get("bits").and_then(|x| x.as_u64()).unwrap_or(2048)),
    };
    let mut rng = rng_of(v);
    // Issued by another certificate (an organisation's own authority) when one is given.
    let issuer = match v.get("issuerP12").and_then(|x| x.as_str()) {
        Some(_) => Some(crypto::p12_read(&b64_arg(v, "issuerP12")?, v.get("issuerPassword").and_then(|x| x.as_str()).unwrap_or(""))?),
        None => None,
    };
    let ca = v.get("authority").and_then(|x| x.as_bool()).unwrap_or(false);
    let list = |k: &str| v.get(k).and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|u| u.as_str()).map(String::from).collect()).unwrap_or_default();
    let sources = crypto::revocation::Sources { ocsp: list("ocspUrls"), crl: list("crlUrls"), issuers: list("issuerUrls") };
    let responder = v.get("ocspSigning").and_then(|x| x.as_bool()).unwrap_or(false);
    let mut id = crypto::create_cert_typed(cn, org, email, days, now(v), &key_type, &mut rng, issuer.as_ref(), ca, &sources, responder)?;
    if v.get("leaveOutChain").and_then(|x| x.as_bool()).unwrap_or(false) {
        id.chain.clear();
    }
    let p12 = crypto::p12_write(&id, password, cn, &mut rng);
    Ok(json!({ "p12": b64().encode(p12), "cert": b64().encode(&id.cert), "info": crypto::cert_info(&id.cert)? }))
}

/// `pdf.keyStores { library?, pin? }`: the signing identities the system's certificate store (and the
/// keychain) keep, and those of a token when `library` names its module → `[{ store, handle, cert, chain, info }]`.
pub fn key_stores(v: &Value) -> Result<Value, String> {
    let ks = crate::host::key_store().ok_or("unavailable")?;
    let mut out = Vec::new();
    for mut item in (ks.list)(v)? {
        let cert = b64_arg(&item, "cert")?;
        item["info"] = json!(crypto::cert_info(&cert).ok());
        out.push(item);
    }
    Ok(json!(out))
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
            c += &format!("/{} {} Tf {}\n", names.name(e.font), n(size), e.paint(size));
        }
        c += "ET\n";
        res.set("Font", names.dict());
    }
    c += "Q\n";
    let id = m.add(forms::appearance_stream(&c, bw, bh, res));
    Dict::new().with("N", Obj::Ref(id))
}

/// What `sign` came to: the signed file, or (with `timestampAsk`) the time-stamp request the page has
/// to send itself before signing again with the answer.
pub enum Signed {
    File(Vec<u8>),
    Ask(Vec<u8>),
}

/// The signer: a PKCS #12 file and its password, or `key: { store, handle, cert, chain? }` — a key the
/// system's certificate store, the keychain or a token keeps (signing goes through the host).
pub fn identity(v: &Value) -> Result<crypto::Identity, String> {
    if let Some(k) = v.get("key").filter(|k| k.is_object()) {
        let cert = b64_arg(k, "cert")?;
        let chain: Vec<Vec<u8>> = k.get("chain").and_then(|c| c.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).filter_map(|x| b64().decode(x).ok()).collect()).unwrap_or_default();
        let store = k.get("store").and_then(|x| x.as_str()).ok_or("key.store missing")?.to_string();
        let handle = k.get("handle").and_then(|x| x.as_str()).ok_or("key.handle missing")?.to_string();
        let pin = k.get("pin").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let key = crypto::PrivKey::external(&cert, store, handle, pin)?;
        return Ok(crypto::Identity { cert, chain, key });
    }
    let p12 = b64_arg(v, "p12")?;
    crypto::p12_read(&p12, v.get("password").and_then(|x| x.as_str()).unwrap_or(""))
}

/// What a field lock covers: `{ action: all | include | exclude, fields: [names] }` → the `/Action` and
/// `/Fields` of a lock dictionary.
fn lock_dict(v: &Value) -> Result<Option<Dict>, String> {
    let action = match v.get("action").and_then(|a| a.as_str()).unwrap_or("none") {
        "none" => return Ok(None),
        "all" => "All",
        "include" => "Include",
        "exclude" => "Exclude",
        a => return Err(format!("unknown lock: {a}")),
    };
    let mut d = Dict::new().with("Action", name(action));
    if action != "All" {
        let names: Vec<Obj> = v.get("fields").and_then(|f| f.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).map(text).collect()).unwrap_or_default();
        if names.is_empty() {
            return Err("the lock names no fields".into());
        }
        d.set("Fields", Obj::Array(names));
    }
    Ok(Some(d))
}

/// A lock dictionary as JSON.
fn lock_json(m: &Model, d: &Dict) -> Value {
    let action = d.name("Action").map(|a| String::from_utf8_lossy(a).to_lowercase()).unwrap_or_default();
    let fields: Vec<String> = m.rarray(d.get("Fields")).map(|a| a.iter().filter_map(|o| m.resolve(o).as_str_bytes()).map(decode_text).collect()).unwrap_or_default();
    json!({ "action": action, "fields": fields })
}

/// The fields a lock covers, among those of the document.
fn locked_fields(m: &Model, lock: &Value) -> Vec<String> {
    let listed: Vec<String> = lock["fields"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let hit = |n: &str| listed.iter().any(|l| n == l || n.strip_prefix(l.as_str()).is_some_and(|r| r.starts_with('.')));
    forms::fields(m)
        .into_iter()
        .filter(|f| f.kind != "push")
        .map(|f| f.name)
        .filter(|n| match lock["action"].as_str().unwrap_or("") {
            "all" => true,
            "include" => hit(n),
            "exclude" => !hit(n),
            _ => false,
        })
        .collect()
}

/// `pdf.sign`: the document's bytes plus an incremental update. With `certify: 1 | 2 | 3` the signature
/// certifies the document (no changes, filling and signing, or those and comments); with `lock` (or a
/// field that carries a lock) the fields it names are locked; `documentTimestamp: true` signs with a
/// time stamp alone.
pub fn sign(prev_model: &Model, prev: &[u8], v: &Value) -> Result<Signed, String> {
    let stamp_only = v.get("documentTimestamp").and_then(|x| x.as_bool()).unwrap_or(false);
    let ident = if stamp_only { None } else { Some(identity(v)?) };
    let info = match &ident {
        Some(i) => crypto::cert_info(&i.cert)?,
        None => crypto::CertInfo::default(),
    };
    let certify = v.get("certify").and_then(|x| x.as_u64()).filter(|p| *p > 0);
    if let Some(p) = certify {
        if !(1..=3).contains(&p) {
            return Err("certify: 1, 2 or 3".into());
        }
        if has_signatures(prev_model) {
            return Err("only the first signature can certify the document".into());
        }
    }
    if let Some(p) = certification_level(prev_model).filter(|p| *p == 1) {
        let _ = p;
        return Err("the certified document allows no changes".into());
    }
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

    // A lock the field carries, or one asked for (kept in the field for those who read it).
    let field_obj = forms::fields(&m).into_iter().find(|f| f.widgets.contains(&widget)).map(|f| f.obj).unwrap_or(widget);
    let lock = match v.get("lock") {
        Some(l) if !stamp_only => lock_dict(l)?,
        _ => m.dict(field_obj).and_then(|d| d.get("Lock")).and_then(|o| m.rdict(o)).cloned(),
    };
    if let Some(l) = &lock {
        let lj = lock_json(&m, l);
        if let Some(d) = m.dict_mut(field_obj) {
            d.set("Lock", l.clone().with("Type", name("SigFieldLock")));
        }
        // The locked fields can no longer be changed here.
        for nm in locked_fields(&m, &lj) {
            if let Some(f) = forms::find(&m, &nm).filter(|f| f.kind != "signature") {
                let ff = forms::ff(&m, f.obj) | forms::FF_READONLY;
                if let Some(d) = m.dict_mut(f.obj) {
                    d.set("Ff", ff);
                }
            }
        }
    }

    // The visible part.
    let page = m.pages[pi];
    let view = View::of(&m, page);
    let rect = m.dict(widget).and_then(|d| m.rect(d.get("Rect"))).unwrap_or([0.0; 4]);
    let vr = view.rect_to_view(rect);
    if vr[2] >= 2.0 && vr[3] >= 2.0 && !stamp_only {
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
    if let (Some(ident), true) = (&ident, v.get("embedChain").and_then(|x| x.as_bool()).unwrap_or(true)) {
        add_dss(&mut m, std::iter::once(&ident.cert).chain(ident.chain.iter()));
    }
    let tsa_url = v.get("timestampUrl").and_then(|x| x.as_str()).map(str::trim).unwrap_or("").to_string();
    // The page can fetch the stamp itself: signing is repeatable (same time, same seed), so it signs
    // once to get the request and once more with the server's reply.
    let ask = v.get("timestampAsk").and_then(|x| x.as_bool()).unwrap_or(false);
    let reply = v.get("timestampReply").and_then(|x| x.as_str()).map(|_| b64_arg(v, "timestampReply")).transpose()?;
    let stamping = ask || reply.is_some() || !tsa_url.is_empty();
    if stamp_only && !stamping {
        return Err("a document time stamp needs a time-stamp server".into());
    }
    let client = if tsa_url.is_empty() || ask || reply.is_some() {
        None
    } else {
        Some(crate::host::timestamp_client().ok_or("time stamps need the desktop app")?)
    };

    // The signature value, with room for the CMS (and a time stamp).
    let room = 8192 + ident.as_ref().map_or(0, |i| i.cert.len() * 2 + i.chain.iter().map(|c| c.len() * 2).sum::<usize>()) + if stamping { 16384 } else { 0 };
    let mut sig = if stamp_only {
        Dict::new().with("Type", name("DocTimeStamp")).with("Filter", name("MyOmniDocs.Sign")).with("SubFilter", name("ETSI.RFC3161"))
    } else {
        Dict::new()
            .with("Type", name("Sig"))
            .with("Filter", name("MyOmniDocs.Sign"))
            .with("SubFilter", name("ETSI.CAdES.detached"))
            .with("Name", text(&info.subject))
            .with("M", Obj::Str(pdf_date(t, tz).into_bytes()))
    };
    // What the signature says about later changes: a certification (DocMDP), a field lock (FieldMDP).
    let mut refs = Vec::new();
    if let Some(p) = certify {
        let params = Dict::new().with("Type", name("TransformParams")).with("P", p as i64).with("V", name("1.2"));
        refs.push(Obj::Dict(Dict::new().with("Type", name("SigRef")).with("TransformMethod", name("DocMDP")).with("TransformParams", params)));
    }
    if let Some(l) = lock.as_ref().filter(|_| !stamp_only) {
        let mut params = l.clone();
        params.set("Type", name("TransformParams"));
        params.set("V", name("1.2"));
        refs.push(Obj::Dict(Dict::new().with("Type", name("SigRef")).with("TransformMethod", name("FieldMDP")).with("TransformParams", params)));
    }
    if !refs.is_empty() {
        sig.set("Reference", Obj::Array(refs));
    }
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
    if certify.is_some() {
        let root = m.root;
        let mut perms = m.catalog().and_then(|c| c.get("Perms")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
        perms.set("DocMDP", Obj::Ref(sig_id));
        if let Some(c) = m.dict_mut(root) {
            c.set("Perms", perms);
        }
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
    if stamp_only {
        // The token itself is the signature: its imprint is the hash of the signed bytes.
        let mut nonce = [0u8; 8];
        nonce.copy_from_slice(&crypto::sha256(&[seed.as_slice(), &digest, &t.to_le_bytes()].concat())[..8]);
        nonce[0] &= 0x7f;
        let req = crypto::ts_request(&digest, &nonce);
        let answer = match (&reply, client) {
            (Some(r), _) => r.clone(),
            (None, Some(post)) => post(&tsa_url, &req)?,
            (None, None) => return Ok(Signed::Ask(req)),
        };
        let token = crypto::ts_token(&answer)?;
        let signed = [&out[..c0], &out[c1..]].concat();
        let check = crypto::ts_check(&token, &signed);
        if !check.valid {
            return Err(format!("the time stamp does not hold: {}", check.error.unwrap_or_default()));
        }
        if token.len() > room {
            return Err("the time stamp does not fit".into());
        }
        let hex: String = token.iter().map(|b| format!("{b:02X}")).collect();
        out[c0 + 1..c0 + 1 + hex.len()].copy_from_slice(hex.as_bytes());
        return Ok(Signed::File(out));
    }
    let ident = ident.ok_or("no signer")?;
    let asked = std::cell::RefCell::new(None);
    let stamp = |sig: &[u8]| -> Result<Vec<u8>, String> {
        let mut nonce = [0u8; 8];
        nonce.copy_from_slice(&crypto::sha256(&[seed.as_slice(), sig, &t.to_le_bytes()].concat())[..8]);
        nonce[0] &= 0x7f;
        let req = crypto::ts_request(&crypto::sha256(sig), &nonce);
        let answer = match (&reply, client) {
            (Some(r), _) => r.clone(),
            (None, Some(post)) => post(&tsa_url, &req)?,
            (None, None) => {
                *asked.borrow_mut() = Some(req);
                return Err("the time stamp is to be fetched".into());
            }
        };
        let token = crypto::ts_token(&answer)?;
        let check = crypto::ts_check(&token, sig);
        if !check.valid {
            return Err(format!("the time stamp does not hold: {}", check.error.unwrap_or_default()));
        }
        Ok(token)
    };
    let cms = crypto::cms_build(&digest, &ident, None, None, if stamping { Some(&stamp) } else { None });
    if let Some(req) = asked.take() {
        return Ok(Signed::Ask(req));
    }
    let cms = cms?;
    if cms.len() > room {
        return Err("the signature does not fit".into());
    }
    let hex: String = cms.iter().map(|b| format!("{b:02X}")).collect();
    out[c0 + 1..c0 + 1 + hex.len()].copy_from_slice(hex.as_bytes());
    Ok(Signed::File(out))
}

/// Add certificates to the document security store (catalog `/DSS /Certs`), once each.
fn add_dss<'a>(m: &mut Model, certs: impl Iterator<Item = &'a Vec<u8>>) {
    let mut dss = security_store(m);
    put_streams(m, &mut dss, "Certs", certs);
    set_security_store(m, dss);
}

fn security_store(m: &Model) -> Dict {
    m.catalog().and_then(|c| c.get("DSS")).map(|o| m.resolve(o).clone()).and_then(|o| o.as_dict().cloned()).unwrap_or_default()
}

fn set_security_store(m: &mut Model, dss: Dict) {
    let root = m.root;
    if let Some(cat) = m.dict_mut(root) {
        cat.set("DSS", dss);
    }
}

/// Adds streams to a list of the store, leaving out those it has; the references of all of `data`
/// and how many were new.
fn put_streams<'a>(m: &mut Model, dss: &mut Dict, key: &str, data: impl Iterator<Item = &'a Vec<u8>>) -> (Vec<Obj>, usize) {
    let mut list = m.rarray(dss.get(key)).cloned().unwrap_or_default();
    let mut have: Vec<(Vec<u8>, Obj)> = list.iter().filter_map(|o| Some((crate::cstream::decoded(m.resolve(o))?, o.clone()))).collect();
    let (mut refs, mut new) = (Vec::new(), 0);
    for d in data {
        let at = match have.iter().find(|h| h.0 == *d) {
            Some(h) => h.1.clone(),
            None => {
                let o = Obj::Ref(m.add(crate::obj::flate_stream(Dict::new(), d)));
                list.push(o.clone());
                have.push((d.clone(), o.clone()));
                new += 1;
                o
            }
        };
        if !refs.contains(&at) {
            refs.push(at);
        }
    }
    if !list.is_empty() {
        dss.set(key, Obj::Array(list));
    }
    (refs, new)
}

/// OCSP responses and revocation lists in the document security store.
fn store_evidence(m: &Model) -> crypto::revocation::Embedded {
    let dss = security_store(m);
    let read = |d: &Dict, key: &str| -> Vec<Vec<u8>> { m.rarray(d.get(key)).map(|a| a.iter().filter_map(|o| crate::cstream::decoded(m.resolve(o))).collect()).unwrap_or_default() };
    let mut out = crypto::revocation::Embedded { ocsp: read(&dss, "OCSPs"), crl: read(&dss, "CRLs") };
    // The per-signature part of the store may hold answers the common lists leave out.
    if let Some(vri) = dss.get("VRI").and_then(|o| m.rdict(o)) {
        for (_, o) in &vri.0 {
            let Some(d) = m.rdict(o) else { continue };
            for (key, list) in [("OCSP", &mut out.ocsp), ("CRL", &mut out.crl)] {
                for x in read(d, key) {
                    if !list.contains(&x) {
                        list.push(x);
                    }
                }
            }
        }
    }
    out
}

/// `pdf.ltvAdd`: puts the certificates and the answers about them that the signatures' checks rest on
/// into the document security store, so that the signatures can be checked later without a network.
/// The new file, and how many things were added (`None` when there was nothing new).
pub fn add_validation_data(m: &Model, data: &[u8], trusted: &[Vec<u8>], v: &Value) -> Option<(Vec<u8>, usize)> {
    let mut next = m.clone();
    let mut dss = security_store(m);
    let mut vri = dss.get("VRI").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let mut added = 0;
    for (_, proof) in check_all(m, data, trusted, v) {
        let Some(p) = proof.filter(|p| !p.evidence.is_empty()) else { continue };
        let pick = |k: Kind| p.evidence.iter().filter(move |e| e.0 == k).map(|e| if k == Kind::Ocsp { crypto::revocation::full_response(&e.1) } else { e.1.clone() }).collect::<Vec<_>>();
        let (ocsp, crl) = (pick(Kind::Ocsp), pick(Kind::Crl));
        let mut entry = Dict::new();
        for (list, own, what) in [("Certs", "Cert", &p.certs), ("OCSPs", "OCSP", &ocsp), ("CRLs", "CRL", &crl)] {
            let (refs, new) = put_streams(&mut next, &mut dss, list, what.iter());
            added += new;
            if !refs.is_empty() {
                entry.set(own, Obj::Array(refs));
            }
        }
        vri.set(&p.key, entry);
    }
    if added == 0 {
        return None;
    }
    dss.set("VRI", vri);
    set_security_store(&mut next, dss);
    Some((next.write_update(data, m), added))
}

/// Whether everything after byte `end` only adds to the document security store (certificates and
/// answers about them, added so the signature can be checked later): that is no change of the document.
fn only_validation_data(data: &[u8], end: usize) -> bool {
    let read = |d: &[u8]| hayro::hayro_syntax::Pdf::new(d.to_vec()).ok().and_then(|p| crate::load::load(&p).ok());
    let (Some(mut old), Some(mut new)) = (read(&data[..end]), read(data)) else { return false };
    if old.root != new.root || old.pages != new.pages {
        return false;
    }
    let mut store = Vec::new();
    if let Some(d) = new.catalog().and_then(|c| c.get("DSS")) {
        crate::obj::collect_refs(d, &mut store);
    }
    let mut k = 0;
    while k < store.len() {
        if let Some(o) = new.objs.get(&store[k]) {
            let mut more = Vec::new();
            crate::obj::collect_refs(o, &mut more);
            more.retain(|r| !store.contains(r));
            store.extend(more);
        }
        k += 1;
    }
    for m in [&mut old, &mut new] {
        let root = m.root;
        for p in m.pages.clone() {
            if let Some(d) = m.dict_mut(p) {
                d.remove("Parent");
            }
        }
        if let Some(c) = m.dict_mut(root) {
            c.remove("DSS");
            c.remove("Pages");
        }
    }
    // Page tree nodes are written anew with every update; the pages themselves were compared above.
    let node = |o: &Obj| matches!(o, Obj::Dict(d) if d.is_type("Type", "Pages"));
    new.objs.iter().all(|(id, o)| store.contains(id) || old.objs.get(id) == Some(o) || node(o))
}

/// Certificates in the document security store.
fn dss_certs(m: &Model) -> Vec<Vec<u8>> {
    let Some(dss) = m.catalog().and_then(|c| c.get("DSS")).and_then(|o| m.rdict(o)) else { return Vec::new() };
    m.rarray(dss.get("Certs")).map(|a| a.iter().filter_map(|o| crate::cstream::decoded(m.resolve(o))).collect()).unwrap_or_default()
}

/// Signatures of the document, checked against `data` (the file as it is now). `trusted` are the
/// user's trusted certificates (DER); the system's roots count too. `v` has `time` (now) and `network`
/// (the caller fetches what `revocation.needs` names).
pub fn verify(m: &Model, data: &[u8], trusted: &[Vec<u8>], v: &Value) -> Vec<Value> {
    check_all(m, data, trusted, v).into_iter().map(|c| c.0).collect()
}

/// What proves a signature good: kept in the document for later.
struct Proof {
    /// Name of the signature's entry in the store (SHA-1 of its value, upper-case hex).
    key: String,
    certs: Vec<Vec<u8>>,
    evidence: Vec<(Kind, Vec<u8>)>,
}

fn check_all(m: &Model, data: &[u8], trusted: &[Vec<u8>], v: &Value) -> Vec<(Value, Option<Proof>)> {
    let dss = dss_certs(m);
    let stored = store_evidence(m);
    let fetched = crate::revoke::fetched_issuers();
    let seed = b64_arg(v, "seed").unwrap_or_default();
    let cx = crate::revoke::Context { now: now(v), network: v.get("network").and_then(|x| x.as_bool()).unwrap_or(false), seed: &seed };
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
            out.push((j, None));
            continue;
        }
        let gap = &data[br[1]..br[2]];
        let gap_ok = gap.first() == Some(&b'<') && gap.last() == Some(&b'>');
        let parts = [&data[..br[1]], &data[br[2]..br[2] + br[3]]];
        let end = br[2] + br[3];
        let whole = end == data.len() || data[end..].iter().all(|c| c.is_ascii_whitespace() || *c == 0);
        let changes = if whole { Changes::default() } else { later_changes(data, end) };
        j["changes"] = changes.json();
        let is_stamp = sig.is_type("Type", "DocTimeStamp") || sig.name("SubFilter") == Some(b"ETSI.RFC3161".as_slice());
        // What the signature says about later changes.
        let mut level = None;
        let mut lock = None;
        for r in m.rarray(sig.get("Reference")).cloned().unwrap_or_default() {
            let Some(r) = m.rdict(&r) else { continue };
            let params = r.get("TransformParams").and_then(|o| m.rdict(o));
            match r.name("TransformMethod") {
                Some(b"DocMDP") => level = Some(params.and_then(|p| m.rnum(p.get("P"))).unwrap_or(2.0) as i64),
                Some(b"FieldMDP") => lock = params.map(|p| lock_json(m, p)),
                _ => {}
            }
        }
        if lock.is_none() {
            lock = m.dict(f.obj).and_then(|d| d.get("Lock")).and_then(|o| m.rdict(o)).map(|l| lock_json(m, l));
        }
        j["kind"] = json!(if is_stamp {
            "timestamp"
        } else if level.is_some() {
            "certification"
        } else {
            "approval"
        });
        let mut allowed = changes.allowed(level.unwrap_or(3));
        if let Some(l) = &lock {
            // The fields it locks keep the values they were signed with.
            let names = locked_fields(m, l);
            let touched = if whole { Vec::new() } else { changed_values(data, end, &names) };
            allowed &= touched.is_empty();
            j["lock"] = l.clone();
            j["lock"]["locked"] = json!(names);
            j["lock"]["changed"] = json!(touched);
        }
        if let Some(p) = level {
            j["certification"] = json!({ "level": p });
        }
        j["changesAllowed"] = json!(allowed);
        if is_stamp {
            let signed = [parts[0], parts[1]].concat();
            let ts = crypto::ts_check(&contents, &signed);
            j["valid"] = json!(ts.valid && gap_ok);
            j["digestOk"] = json!(ts.valid && gap_ok);
            j["signatureOk"] = json!(ts.valid);
            j["coversWholeDocument"] = json!(whole || only_validation_data(data, end));
            j["modifiedAfter"] = json!(!whole);
            j["signingTime"] = json!(ts.time);
            j["name"] = json!(ts.authority);
            j["selfSigned"] = json!(false);
            j["certValidAtSigning"] = json!(ts.valid);
            if let Some(tsa) = &ts.signer {
                let mut pool = ts.certs.clone();
                pool.extend(dss.iter().cloned());
                pool.extend(fetched.iter().cloned());
                let chain = crypto::check_chain(tsa, &pool, &anchors, ts.unix);
                let quiet = crate::revoke::Context { network: cx.network && ts.valid, ..cx };
                let mut local = crate::revoke::pieces("signature", &ts.revocation);
                local.extend(crate::revoke::pieces("document", &stored));
                let st = crate::revoke::path(&chain, &local, ts.unix, &quiet, ["timestamp", "timestampIssuer"]);
                j["trusted"] = json!(chain.trusted && ts.valid && st.status != "revoked");
                j["trustSource"] = json!(chain.source);
                j["trustProblem"] = json!(chain.problem);
                j["revocation"] = st.json();
                j["signer"] = json!(crypto::cert_info(tsa).ok());
                j["path"] = json!(chain.path);
                j["signerCert"] = json!(b64().encode(tsa));
                j["ltv"] = json!(dss.iter().any(|c| c == tsa));
            }
            if let Some(e) = ts.error {
                j["error"] = json!(e);
            }
            j["timestamp"] = json!({ "time": ts.time, "authority": j["name"], "valid": ts.valid });
            out.push((j, None));
            continue;
        }
        let check = crypto::cms_verify(&contents, &parts);
        let covers = whole || only_validation_data(data, end);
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
        let mut proof = None;
        j["timestamp"] = json!(ts);
        if let Some(signer) = &check.signer_der {
            let mut pool = check.certs.clone();
            pool.extend(dss.iter().cloned());
            if let Some(t) = &ts {
                pool.extend(t.certs.iter().cloned());
            }
            pool.extend(fetched.iter().cloned());
            let chain = crypto::check_chain(signer, &pool, &anchors, at);
            let quiet = crate::revoke::Context { network: cx.network && valid, ..cx };
            let stored = || crate::revoke::pieces("document", &stored);
            let mut evidence = Vec::new();
            let mut certs = chain.ders.clone();
            // The time-stamp authority first: a stamp by a revoked or unknown one proves no time.
            let mut proven = None;
            if let Some((t, tsa)) = ts.as_ref().filter(|t| t.valid).and_then(|t| Some((t, t.signer.as_ref()?))) {
                let tc = crypto::check_chain(tsa, &pool, &anchors, t.unix);
                let mut local = crate::revoke::pieces("signature", &t.revocation);
                local.extend(stored());
                let st = crate::revoke::path(&tc, &local, None, &quiet, ["timestamp", "timestampIssuer"]);
                if tc.trusted && st.status != "revoked" {
                    proven = t.unix;
                }
                j["timestamp"]["trusted"] = json!(tc.trusted && st.status != "revoked");
                j["timestamp"]["trustProblem"] = json!(tc.problem);
                j["timestamp"]["revocation"] = st.json();
                evidence.extend(st.evidence);
                certs.extend(tc.ders);
            }
            let mut local = crate::revoke::pieces("signature", &check.revocation);
            local.extend(stored());
            let st = crate::revoke::path(&chain, &local, proven, &quiet, ["signer", "issuer"]);
            let revoked = st.status == "revoked";
            j["revocation"] = st.json();
            j["trusted"] = json!(chain.trusted && valid && !revoked);
            j["trustSource"] = json!(chain.source);
            j["trustProblem"] = json!(if revoked { Some("a certificate has been revoked".to_string()) } else { chain.problem.clone() });
            evidence.extend(st.evidence);
            if valid && chain.trusted {
                proof = Some(Proof { key: crypto::sha1(&contents).iter().map(|b| format!("{b:02X}")).collect(), certs, evidence });
            }
            j["path"] = json!(chain.path);
            j["signerCert"] = json!(b64().encode(signer));
            j["ltv"] = json!(dss.iter().any(|c| c == signer));
        }
        if let Some(e) = check.error {
            j["error"] = json!(e);
        } else if !gap_ok {
            j["error"] = json!("the signed ranges do not surround the signature");
        }
        out.push((j, proof));
    }
    out
}

/// What changed in the revisions after a signature.
#[derive(Default)]
struct Changes {
    /// Field values and their looks.
    fill: bool,
    /// Signatures and document time stamps added.
    signatures: bool,
    /// Comments added, changed or taken away.
    annots: bool,
    /// Anything else: pages, their drawing, the document's structure.
    other: bool,
}

impl Changes {
    fn json(&self) -> Value {
        json!({ "fill": self.fill, "signatures": self.signatures, "annots": self.annots, "other": self.other })
    }
    /// Whether a certification of level `p` allows them.
    fn allowed(&self, p: i64) -> bool {
        !self.other && (p >= 3 || !self.annots) && (p >= 2 || !(self.fill || self.signatures))
    }
}

fn read_model(d: &[u8]) -> Option<Model> {
    hayro::hayro_syntax::Pdf::new(d.to_vec()).ok().and_then(|p| crate::load::load(&p).ok())
}

/// Sorts what the revisions after byte `end` changed; additions to the security store change nothing.
fn later_changes(data: &[u8], end: usize) -> Changes {
    let mut c = Changes::default();
    let (Some(old), Some(new)) = (read_model(&data[..end]), read_model(data)) else {
        c.other = true;
        return c;
    };
    if old.pages.len() != new.pages.len() {
        c.other = true;
    }
    let mut store = Vec::new();
    if let Some(d) = new.catalog().and_then(|c| c.get("DSS")) {
        crate::obj::collect_refs(d, &mut store);
    }
    let mut k = 0;
    while k < store.len() {
        if let Some(o) = new.objs.get(&store[k]) {
            let mut more = Vec::new();
            crate::obj::collect_refs(o, &mut more);
            more.retain(|r| !store.contains(r));
            store.extend(more);
        }
        k += 1;
    }
    let fields: std::collections::HashSet<u32> = forms::fields(&new).iter().flat_map(|f| std::iter::once(f.obj).chain(f.widgets.iter().copied())).collect();
    let contents: std::collections::HashSet<u32> = old
        .pages
        .iter()
        .filter_map(|&p| old.dict(p))
        .flat_map(|d| {
            let mut r = Vec::new();
            if let Some(o) = d.get("Contents") {
                crate::obj::collect_refs(o, &mut r);
            }
            r
        })
        .collect();
    let without = |d: &Dict, keys: &[&str]| Dict(d.0.iter().filter(|(k, _)| !keys.iter().any(|x| k.as_slice() == x.as_bytes())).cloned().collect());
    let removed_annots = old.objs.iter().any(|(id, o)| matches!(o, Obj::Dict(d) if d.is_type("Type", "Annot") && !d.is_type("Subtype", "Widget")) && !new.objs.contains_key(id));
    c.annots |= removed_annots;
    for (id, o) in &new.objs {
        if store.contains(id) || old.objs.get(id) == Some(o) {
            continue;
        }
        let was = old.objs.get(id);
        match o {
            Obj::Dict(d) if *id == new.root => {
                let keys = ["DSS", "Pages", "AcroForm", "Perms"];
                if was.and_then(|w| w.as_dict()).map(|w| without(w, &keys)) != Some(without(d, &keys)) {
                    c.other = true;
                }
            }
            Obj::Dict(d) if d.is_type("Type", "Pages") => {}
            Obj::Dict(d) if d.is_type("Type", "Page") => {
                let keys = ["Annots", "Parent"];
                if was.and_then(|w| w.as_dict()).map(|w| without(w, &keys)) != Some(without(d, &keys)) {
                    c.other = true;
                }
            }
            Obj::Dict(d) if d.is_type("Type", "Sig") || d.is_type("Type", "DocTimeStamp") => c.signatures = true,
            Obj::Dict(d) if d.is_type("Subtype", "Widget") || fields.contains(id) => {
                if matches!(d.get("FT").or_else(|| forms::inherited(&new, *id, "FT")), Some(Obj::Name(n)) if n.as_slice() == b"Sig") {
                    c.signatures = true;
                } else {
                    c.fill = true;
                }
            }
            Obj::Dict(d) if d.is_type("Type", "Annot") || d.contains("Subtype") && d.contains("Rect") => c.annots = true,
            Obj::Dict(d) if d.contains("Fields") || d.contains("DR") => c.fill = true,
            Obj::Dict(d) if d.is_type("Type", "Font") || d.is_type("Type", "Encoding") || d.is_type("Type", "FontDescriptor") || d.contains("Producer") || d.contains("ModDate") => {}
            Obj::Stream(_) if contents.contains(id) => c.other = true,
            // Looks of fields and notes, pictures of signatures: new streams that only something new uses.
            Obj::Stream(_) if was.is_none() => {}
            Obj::Stream(st) if st.dict.is_type("Subtype", "Form") => c.fill = true,
            _ => c.other = true,
        }
    }
    c
}

/// Fields among `names` whose values differ between the revision ending at `end` and now.
fn changed_values(data: &[u8], end: usize, names: &[String]) -> Vec<String> {
    let (Some(old), Some(new)) = (read_model(&data[..end]), read_model(data)) else { return names.to_vec() };
    names
        .iter()
        .filter(|n| {
            let get = |m: &Model| forms::find(m, n).map(|f| forms::value_json(m, &f, "V"));
            get(&old) != get(&new)
        })
        .cloned()
        .collect()
}

/// The level of the document's certification (`/Perms /DocMDP`): 1 no changes, 2 filling and signing,
/// 3 those and comments.
pub fn certification_level(m: &Model) -> Option<i64> {
    let sig = m.catalog()?.get("Perms").and_then(|o| m.rdict(o))?.get("DocMDP").and_then(|o| m.rdict(o))?;
    for r in m.rarray(sig.get("Reference"))? {
        let r = m.rdict(r)?;
        if r.name("TransformMethod") == Some(b"DocMDP".as_slice()) {
            return Some(r.get("TransformParams").and_then(|o| m.rdict(o)).and_then(|p| m.rnum(p.get("P"))).unwrap_or(2.0) as i64);
        }
    }
    None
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

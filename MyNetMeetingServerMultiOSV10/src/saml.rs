//! Single sign-on with SAML 2.0 (the Web Browser SSO profile): the server is the service provider.
//!
//! 1. `/sso/start` sends the browser to the identity provider with an AuthnRequest (HTTP-Redirect
//!    binding: deflated, base64, in the query; RelayState is the sign-in's state);
//! 2. the provider posts the browser back to `/sso/saml/acs` with a SAMLResponse (HTTP-POST
//!    binding); the server checks the XML signature with the provider's certificate the
//!    administrator gave (on the Response or on the Assertion), the status, the destination, the
//!    request it answers, the audience, the time limits and the bearer confirmation, then takes the
//!    person's NameID, email and name;
//! 3. `/sso/saml/metadata` is this service provider's metadata, for the provider's administrator.

use crate::config::{now_ms, Config};
use crate::xmlsig::{self, Element};
use base64::Engine;

pub const PROTOCOL: &str = "urn:oasis:names:tc:SAML:2.0:protocol";
pub const ASSERTION: &str = "urn:oasis:names:tc:SAML:2.0:assertion";
/// How far clocks may differ (ms).
const SKEW: u64 = 120_000;

/// What the sign-in learned: who it is.
#[derive(Debug, PartialEq, Eq)]
pub struct Person {
    pub name_id: String,
    pub email: String,
    pub name: String,
}

/// The service provider's entity ID: the one set, or this server's metadata address.
pub fn entity_id(cfg: &Config, base: &str) -> String {
    if cfg.saml_sp_entity.trim().is_empty() { format!("{base}/sso/saml/metadata") } else { cfg.saml_sp_entity.trim().to_string() }
}

fn xml_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;")
}

/// The time as SAML writes it (UTC, seconds).
pub fn instant(ms: u64) -> String {
    let secs = ms / 1000;
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil date from days since 1970-01-01 (H. Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// An xs:dateTime in ms since 1970 (Z or an offset; fractions of a second allowed).
pub fn parse_instant(s: &str) -> Option<u64> {
    let s = s.trim();
    if s.len() < 19 {
        return None;
    }
    let n = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, se) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    let mut rest = &s[19..];
    let mut frac_ms = 0i64;
    if let Some(r) = rest.strip_prefix('.') {
        let digits: String = r.chars().take_while(|c| c.is_ascii_digit()).collect();
        frac_ms = format!("{:0<3}", &digits[..digits.len().min(3)]).parse().ok()?;
        rest = &r[digits.len()..];
    }
    let offset = match rest {
        "" | "Z" => 0,
        o if o.len() == 6 && (o.starts_with('+') || o.starts_with('-')) => {
            let v = o[1..3].parse::<i64>().ok()? * 3600 + o[4..6].parse::<i64>().ok()? * 60;
            if o.starts_with('+') { v } else { -v }
        }
        _ => return None,
    };
    let (y2, m2) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + h * 3600 + mi * 60 + se - offset;
    u64::try_from(secs * 1000 + frac_ms).ok()
}

/// Raw DEFLATE in stored blocks (no compression): what the redirect binding asks for, simply.
pub fn deflate_stored(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 5 * (data.len() / 65_535 + 1));
    let chunks: Vec<&[u8]> = if data.is_empty() { vec![&[][..]] } else { data.chunks(65_535).collect() };
    for (i, c) in chunks.iter().enumerate() {
        out.push(if i + 1 == chunks.len() { 1 } else { 0 });
        let len = c.len() as u16;
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(&(!len).to_le_bytes());
        out.extend_from_slice(c);
    }
    out
}

fn enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// The AuthnRequest's ID and the address of the provider's sign-in with it.
pub fn authn_request(cfg: &Config, base: &str, relay_state: &str) -> (String, String) {
    let id = format!("_{}", crate::config::new_salt());
    let acs = format!("{base}/sso/saml/acs");
    let xml = format!(
        "<samlp:AuthnRequest xmlns:samlp=\"{PROTOCOL}\" xmlns:saml=\"{ASSERTION}\" ID=\"{id}\" Version=\"2.0\" IssueInstant=\"{}\" Destination=\"{}\" AssertionConsumerServiceURL=\"{}\" ProtocolBinding=\"urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST\"><saml:Issuer>{}</saml:Issuer><samlp:NameIDPolicy Format=\"urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress\" AllowCreate=\"true\"/></samlp:AuthnRequest>",
        instant(now_ms()),
        xml_attr(&cfg.saml_idp_url),
        xml_attr(&acs),
        xml_attr(&entity_id(cfg, base)),
    );
    let packed = base64::engine::general_purpose::STANDARD.encode(deflate_stored(xml.as_bytes()));
    let sep = if cfg.saml_idp_url.contains('?') { '&' } else { '?' };
    (id, format!("{}{sep}SAMLRequest={}&RelayState={}", cfg.saml_idp_url, enc(&packed), enc(relay_state)))
}

/// This service provider's metadata.
pub fn metadata(cfg: &Config, base: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<md:EntityDescriptor xmlns:md=\"urn:oasis:names:tc:SAML:2.0:metadata\" entityID=\"{}\"><md:SPSSODescriptor AuthnRequestsSigned=\"false\" WantAssertionsSigned=\"true\" protocolSupportEnumeration=\"{PROTOCOL}\"><md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat><md:AssertionConsumerService Binding=\"urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST\" Location=\"{}\" index=\"0\" isDefault=\"true\"/></md:SPSSODescriptor></md:EntityDescriptor>\n",
        xml_attr(&entity_id(cfg, base)),
        xml_attr(&format!("{base}/sso/saml/acs")),
    )
}

const EMAIL_ATTRS: [&str; 5] = ["email", "mail", "emailaddress", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress", "urn:oid:0.9.2342.19200300.100.1.3"];
const NAME_ATTRS: [&str; 5] = ["displayname", "name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name", "urn:oid:2.16.840.1.113730.3.1.241", "cn"];

/// Checks a SAMLResponse (base64, as posted) for the request `request_id` and says who signed in.
pub fn check_response(cfg: &Config, posted: &str, base: &str, request_id: &str, now: u64) -> Result<Person, String> {
    let raw = base64::engine::general_purpose::STANDARD.decode(posted.split_whitespace().collect::<String>()).map_err(|_| "saml.badEncoding")?;
    let text = String::from_utf8(raw).map_err(|_| "saml.badEncoding")?;
    let doc = xmlsig::parse(&text).map_err(|e| format!("saml.badXml ({e})"))?;
    if !doc.is(PROTOCOL, "Response") {
        return Err("saml.notResponse".into());
    }
    // One ID, one element: a second element with a signed ID is how a signature gets wrapped.
    let mut ids = std::collections::HashSet::new();
    for e in doc.all() {
        if let Some(id) = e.attr("ID") {
            if !ids.insert(id.to_string()) {
                return Err("saml.duplicateId".into());
            }
        }
    }
    let status = doc.child(PROTOCOL, "Status").and_then(|s| s.child(PROTOCOL, "StatusCode")).and_then(|c| c.attr("Value")).unwrap_or("");
    if status != "urn:oasis:names:tc:SAML:2.0:status:Success" {
        return Err("saml.refused".into());
    }
    if doc.child(ASSERTION, "EncryptedAssertion").is_some() {
        return Err("saml.encrypted".into());
    }
    let assertions: Vec<&Element> = doc.elements().filter(|e| e.is(ASSERTION, "Assertion")).collect();
    if assertions.len() != 1 || doc.all().iter().filter(|e| e.is(ASSERTION, "Assertion")).count() != 1 {
        return Err("saml.assertions".into());
    }
    let a = assertions[0];
    // The provider's signature, on the Response or on the Assertion; each one there must hold.
    let on_response = doc.child(xmlsig::DS, "Signature").is_some();
    let on_assertion = a.child(xmlsig::DS, "Signature").is_some();
    if !on_response && !on_assertion {
        return Err("saml.unsigned".into());
    }
    if on_response {
        xmlsig::verify_enveloped(&doc, &cfg.saml_idp_cert).map_err(|e| format!("saml.badSignature ({e})"))?;
    }
    if on_assertion {
        xmlsig::verify_enveloped(a, &cfg.saml_idp_cert).map_err(|e| format!("saml.badSignature ({e})"))?;
    }
    let acs = format!("{base}/sso/saml/acs");
    if doc.attr("Destination").is_some_and(|d| d != acs) {
        return Err("saml.wrongDestination".into());
    }
    if doc.attr("InResponseTo").is_some_and(|r| r != request_id) {
        return Err("saml.wrongRequest".into());
    }
    if !cfg.saml_idp_entity.trim().is_empty() {
        let issuer = a.child(ASSERTION, "Issuer").map(|i| i.text()).unwrap_or_default();
        if issuer.trim() != cfg.saml_idp_entity.trim() {
            return Err("saml.wrongIssuer".into());
        }
    }
    let conditions = a.child(ASSERTION, "Conditions").ok_or("saml.noConditions")?;
    if conditions.attr("NotBefore").and_then(parse_instant).is_some_and(|t| now + SKEW < t) {
        return Err("saml.notYet".into());
    }
    if conditions.attr("NotOnOrAfter").and_then(parse_instant).is_some_and(|t| now >= t + SKEW) {
        return Err("saml.expired".into());
    }
    let me = entity_id(cfg, base);
    let audiences: Vec<String> = conditions.elements().filter(|e| e.is(ASSERTION, "AudienceRestriction")).flat_map(|r| r.elements().filter(|e| e.is(ASSERTION, "Audience")).map(|x| x.text().trim().to_string())).collect();
    if !audiences.contains(&me) {
        return Err("saml.wrongAudience".into());
    }
    let subject = a.child(ASSERTION, "Subject").ok_or("saml.noSubject")?;
    let bearer = subject
        .elements()
        .filter(|e| e.is(ASSERTION, "SubjectConfirmation") && e.attr("Method") == Some("urn:oasis:names:tc:SAML:2.0:cm:bearer"))
        .filter_map(|e| e.child(ASSERTION, "SubjectConfirmationData"))
        .find(|d| {
            d.attr("Recipient") == Some(acs.as_str())
                && d.attr("NotOnOrAfter").and_then(parse_instant).is_some_and(|t| now < t + SKEW)
                && d.attr("InResponseTo").is_none_or(|r| r == request_id)
                && d.attr("NotBefore").and_then(parse_instant).is_none_or(|t| now + SKEW >= t)
        });
    if bearer.is_none() {
        return Err("saml.noBearer".into());
    }
    let name_id = subject.child(ASSERTION, "NameID").map(|n| n.text().trim().to_string()).unwrap_or_default();
    let mut email = String::new();
    let mut name = String::new();
    if let Some(stmt) = a.child(ASSERTION, "AttributeStatement") {
        for at in stmt.elements().filter(|e| e.is(ASSERTION, "Attribute")) {
            let key = at.attr("Name").unwrap_or("").to_ascii_lowercase();
            let value = at.elements().find(|v| v.is(ASSERTION, "AttributeValue")).map(|v| v.text().trim().to_string()).unwrap_or_default();
            if email.is_empty() && EMAIL_ATTRS.contains(&key.as_str()) {
                email = value;
            } else if name.is_empty() && NAME_ATTRS.contains(&key.as_str()) {
                name = value;
            }
        }
    }
    if email.is_empty() && name_id.contains('@') {
        email.clone_from(&name_id);
    }
    if name_id.is_empty() && email.is_empty() {
        return Err("saml.noSubject".into());
    }
    Ok(Person { name_id, email: email.to_ascii_lowercase(), name })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING};

    #[test]
    fn times() {
        assert_eq!(instant(0), "1970-01-01T00:00:00Z");
        assert_eq!(instant(1_781_234_567_000), "2026-06-12T03:22:47Z");
        assert_eq!(parse_instant("2026-06-12T03:22:47Z"), Some(1_781_234_567_000));
        assert_eq!(parse_instant("2026-06-12T12:22:47.5+09:00"), Some(1_781_234_567_500));
        assert_eq!(parse_instant("2024-02-29T00:00:00Z").map(instant), Some("2024-02-29T00:00:00Z".into()));
        assert!(parse_instant("yesterday").is_none());
    }

    #[test]
    fn deflate_stored_blocks_hold_the_data() {
        let d = deflate_stored(b"hello");
        assert_eq!(d, vec![1, 5, 0, 0xfa, 0xff, b'h', b'e', b'l', b'l', b'o']);
        assert_eq!(deflate_stored(&vec![7u8; 70_000]).len(), 70_000 + 10);
    }

    /// A provider's key and certificate, and a response it signs (on the assertion or the response).
    fn idp() -> (String, impl Fn(&str, bool) -> String) {
        let kp = rcgen::KeyPair::generate().unwrap();
        let cert = rcgen::CertificateParams::new(vec!["idp.example".into()]).unwrap().self_signed(&kp).unwrap();
        let pem = cert.pem();
        let der = kp.serialize_der();
        let sign = move |xml: &str, on_response: bool| {
            let rng = ring::rand::SystemRandom::new();
            let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &rng).unwrap();
            let doc = xmlsig::parse(xml).unwrap();
            let target = if on_response { &doc } else { doc.elements().find(|e| e.is(ASSERTION, "Assertion")).unwrap() };
            let id = target.attr("ID").unwrap().to_string();
            let digest = base64::engine::general_purpose::STANDARD.encode(ring::digest::digest(&ring::digest::SHA256, xmlsig::exc_c14n(target, None, &[]).as_bytes()));
            let info = format!("<ds:SignedInfo xmlns:ds=\"{}\"><ds:CanonicalizationMethod Algorithm=\"http://www.w3.org/2001/10/xml-exc-c14n#\"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm=\"http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256\"></ds:SignatureMethod><ds:Reference URI=\"#{id}\"><ds:Transforms><ds:Transform Algorithm=\"http://www.w3.org/2000/09/xmldsig#enveloped-signature\"></ds:Transform><ds:Transform Algorithm=\"http://www.w3.org/2001/10/xml-exc-c14n#\"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm=\"http://www.w3.org/2001/04/xmlenc#sha256\"></ds:DigestMethod><ds:DigestValue>{digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>", xmlsig::DS);
            let value = base64::engine::general_purpose::STANDARD.encode(key.sign(&rng, info.as_bytes()).unwrap().as_ref());
            let sig = format!("<ds:Signature xmlns:ds=\"{}\">{info}<ds:SignatureValue>{value}</ds:SignatureValue></ds:Signature>", xmlsig::DS);
            // The signature goes after the Issuer of the element signed.
            let issuer_end = if on_response { xml.find("</saml:Issuer>").unwrap() } else { xml.rfind("</saml:Issuer>").unwrap() } + "</saml:Issuer>".len();
            let out = format!("{}{sig}{}", &xml[..issuer_end], &xml[issuer_end..]);
            base64::engine::general_purpose::STANDARD.encode(out)
        };
        (pem, sign)
    }

    fn response(now: u64, audience: &str, recipient: &str, in_response: &str) -> String {
        let later = instant(now + 300_000);
        let earlier = instant(now - 60_000);
        format!(
            "<samlp:Response xmlns:samlp=\"{PROTOCOL}\" xmlns:saml=\"{ASSERTION}\" ID=\"_r1\" Version=\"2.0\" IssueInstant=\"{earlier}\" Destination=\"{recipient}\" InResponseTo=\"{in_response}\"><saml:Issuer>https://idp.example</saml:Issuer><samlp:Status><samlp:StatusCode Value=\"urn:oasis:names:tc:SAML:2.0:status:Success\"/></samlp:Status>\
<saml:Assertion ID=\"_a1\" Version=\"2.0\" IssueInstant=\"{earlier}\"><saml:Issuer>https://idp.example</saml:Issuer><saml:Subject><saml:NameID Format=\"urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress\">Lee@Corp.example</saml:NameID><saml:SubjectConfirmation Method=\"urn:oasis:names:tc:SAML:2.0:cm:bearer\"><saml:SubjectConfirmationData NotOnOrAfter=\"{later}\" Recipient=\"{recipient}\" InResponseTo=\"{in_response}\"/></saml:SubjectConfirmation></saml:Subject>\
<saml:Conditions NotBefore=\"{earlier}\" NotOnOrAfter=\"{later}\"><saml:AudienceRestriction><saml:Audience>{audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AttributeStatement><saml:Attribute Name=\"displayName\"><saml:AttributeValue>Lee Min</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>"
        )
    }

    #[test]
    fn a_signed_response_lets_the_person_in_and_a_changed_one_does_not() {
        let (pem, sign) = idp();
        let base = "https://meet.example:47800";
        let cfg = Config { saml_idp_url: "https://idp.example/sso".into(), saml_idp_cert: pem, saml_idp_entity: "https://idp.example".into(), ..Config::default() };
        let now = now_ms();
        let acs = format!("{base}/sso/saml/acs");
        let me = entity_id(&cfg, base);
        for on_response in [false, true] {
            let posted = sign(&response(now, &me, &acs, "_req1"), on_response);
            let who = check_response(&cfg, &posted, base, "_req1", now).unwrap();
            assert_eq!(who, Person { name_id: "Lee@Corp.example".into(), email: "lee@corp.example".into(), name: "Lee Min".into() });
            assert_eq!(check_response(&cfg, &posted, base, "_other", now).unwrap_err(), "saml.wrongRequest");
            assert_eq!(check_response(&cfg, &posted, base, "_req1", now + 3_600_000).unwrap_err(), "saml.expired");
            // The name changed after signing: the digest no longer holds.
            let text = String::from_utf8(base64::engine::general_purpose::STANDARD.decode(&posted).unwrap()).unwrap().replace("Lee Min", "Mallory");
            let forged = base64::engine::general_purpose::STANDARD.encode(text);
            assert!(check_response(&cfg, &forged, base, "_req1", now).unwrap_err().starts_with("saml.badSignature"));
        }
        // Signed for another service, or with another key, or not at all.
        let other = sign(&response(now, "https://other.example", &acs, "_req1"), false);
        assert_eq!(check_response(&cfg, &other, base, "_req1", now).unwrap_err(), "saml.wrongAudience");
        let (other_pem, _) = idp();
        let wrong_key = Config { saml_idp_cert: other_pem, ..cfg.clone() };
        assert!(check_response(&wrong_key, &sign(&response(now, &me, &acs, "_req1"), false), base, "_req1", now).unwrap_err().starts_with("saml.badSignature"));
        let bare = base64::engine::general_purpose::STANDARD.encode(response(now, &me, &acs, "_req1"));
        assert_eq!(check_response(&cfg, &bare, base, "_req1", now).unwrap_err(), "saml.unsigned");
        // A second assertion slipped in beside the signed one.
        let posted = sign(&response(now, &me, &acs, "_req1"), false);
        let text = String::from_utf8(base64::engine::general_purpose::STANDARD.decode(&posted).unwrap()).unwrap();
        let wrapped = text.replace("</samlp:Response>", "<saml:Assertion ID=\"_evil\"></saml:Assertion></samlp:Response>");
        assert_eq!(check_response(&cfg, &base64::engine::general_purpose::STANDARD.encode(wrapped), base, "_req1", now).unwrap_err(), "saml.assertions");
    }

    #[test]
    fn a_saml_sign_in_from_start_to_session() {
        let (pem, sign) = idp();
        let base = "https://meet.example:47800";
        let cfg = Config { sso_policy: "optional".into(), sso_protocol: "saml".into(), saml_idp_url: "https://idp.example/sso".into(), saml_idp_cert: pem, sso_domains: "corp.example".into(), ..Config::default() };
        assert!(crate::sso::configured(&cfg));
        let dir = std::env::temp_dir().join(format!("mymeet-saml-{}", rand::random::<u32>()));
        let sso = crate::sso::Sso::load(&dir);
        let state = "state-saml-0123456789";
        let url = sso.start(&cfg, state, &format!("{base}/sso/callback")).unwrap();
        // The request ID inside the deflated (stored) request.
        let packed = crate::http::url_decode(url.split("SAMLRequest=").nth(1).unwrap().split('&').next().unwrap());
        let raw = base64::engine::general_purpose::STANDARD.decode(packed).unwrap();
        let xml = String::from_utf8(raw[5..].to_vec()).unwrap();
        let id = xml.split("ID=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
        assert!(xml.contains(&format!("AssertionConsumerServiceURL=\"{base}/sso/saml/acs\"")));
        let posted = sign(&response(now_ms(), &entity_id(&cfg, base), &format!("{base}/sso/saml/acs"), &id), false);
        let who = sso.saml_callback(&cfg, state, &posted).unwrap();
        assert_eq!((who.name.as_str(), who.email.as_str()), ("Lee Min", "lee@corp.example"));
        let (token, _) = sso.poll(state).unwrap().unwrap();
        assert_eq!(sso.session(&token).unwrap().email, "lee@corp.example");
        // The same response again: the sign-in is over.
        assert_eq!(sso.saml_callback(&cfg, state, &posted).unwrap_err(), "sso.unknownState");
        // Another domain is not let in.
        let other = Config { sso_domains: "else.example".into(), ..cfg.clone() };
        let state2 = "state-saml-domain-012345";
        let url = sso.start(&other, state2, &format!("{base}/sso/callback")).unwrap();
        let packed = crate::http::url_decode(url.split("SAMLRequest=").nth(1).unwrap().split('&').next().unwrap());
        let raw = base64::engine::general_purpose::STANDARD.decode(packed).unwrap();
        let xml = String::from_utf8(raw[5..].to_vec()).unwrap();
        let id = xml.split("ID=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
        let posted = sign(&response(now_ms(), &entity_id(&cfg, base), &format!("{base}/sso/saml/acs"), &id), true);
        assert_eq!(sso.saml_callback(&other, state2, &posted).unwrap_err(), "sso.domain");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_request_and_the_metadata() {
        let cfg = Config { saml_idp_url: "https://idp.example/sso?tenant=1".into(), ..Config::default() };
        let (id, url) = authn_request(&cfg, "https://meet.example", "st-1");
        assert!(id.starts_with('_'));
        assert!(url.starts_with("https://idp.example/sso?tenant=1&SAMLRequest=") && url.ends_with("&RelayState=st-1"), "{url}");
        let md = metadata(&cfg, "https://meet.example");
        assert!(md.contains("entityID=\"https://meet.example/sso/saml/metadata\"") && md.contains("Location=\"https://meet.example/sso/saml/acs\""));
        assert!(xmlsig::parse(&md).is_ok());
    }
}

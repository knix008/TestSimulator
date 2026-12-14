//! What SAML sign-in needs of XML: a small parser (elements, attributes, text; namespaces resolved),
//! Exclusive XML Canonicalization 1.0 (with the InclusiveNamespaces prefix list), and checking an
//! enveloped XML signature (RSA-SHA1/256/384/512 or ECDSA-SHA256/384, digests SHA-1/256/384/512)
//! with the public key of a certificate the administrator gave (never one inside the document).

use base64::Engine;
use ring::signature::{self, UnparsedPublicKey};
use std::collections::{BTreeMap, HashSet};

pub const DS: &str = "http://www.w3.org/2000/09/xmldsig#";
const EXC_C14N: &str = "http://www.w3.org/2001/10/xml-exc-c14n#";
const ENVELOPED: &str = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";

#[derive(Clone, Debug)]
pub enum Node {
    Element(Element),
    Text(String),
}

#[derive(Clone, Debug, Default)]
pub struct Element {
    /// The name as written (prefix:local).
    pub name: String,
    /// The attributes as written, namespace declarations apart.
    pub attrs: Vec<(String, String)>,
    /// The namespace declarations on this element: prefix ("" for the default) → URI.
    pub decls: Vec<(String, String)>,
    pub children: Vec<Node>,
    /// Every namespace in scope here (declarations of the ancestors included).
    pub scope: BTreeMap<String, String>,
}

impl Element {
    pub fn prefix(&self) -> &str {
        self.name.split_once(':').map(|(p, _)| p).unwrap_or("")
    }
    pub fn local(&self) -> &str {
        self.name.split_once(':').map(|(_, l)| l).unwrap_or(&self.name)
    }
    pub fn ns(&self) -> &str {
        self.scope.get(self.prefix()).map(String::as_str).unwrap_or("")
    }
    pub fn is(&self, ns: &str, local: &str) -> bool {
        self.local() == local && self.ns() == ns
    }
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
    pub fn elements(&self) -> impl Iterator<Item = &Element> {
        self.children.iter().filter_map(|n| if let Node::Element(e) = n { Some(e) } else { None })
    }
    pub fn child(&self, ns: &str, local: &str) -> Option<&Element> {
        self.elements().find(|e| e.is(ns, local))
    }
    /// Every element below (depth first), this one first.
    pub fn all(&self) -> Vec<&Element> {
        let mut out = vec![self];
        for e in self.elements() {
            out.extend(e.all());
        }
        out
    }
    pub fn text(&self) -> String {
        let mut s = String::new();
        for n in &self.children {
            match n {
                Node::Text(t) => s.push_str(t),
                Node::Element(e) => s.push_str(&e.text()),
            }
        }
        s
    }
}

// ───────── parsing

fn unescape(s: &str) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let end = rest[i..].find(';').ok_or("xml.entity")? + i;
        let ent = &rest[i + 1..end];
        let c = match ent {
            "amp" => '&',
            "lt" => '<',
            "gt" => '>',
            "quot" => '"',
            "apos" => '\'',
            _ if ent.starts_with("#x") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32).ok_or("xml.entity")?,
            _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32).ok_or("xml.entity")?,
            _ => return Err("xml.entity".into()),
        };
        out.push(c);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

/// Parses a document: its root element. No DTDs (a document with one is refused).
pub fn parse(text: &str) -> Result<Element, String> {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let b = text.as_str();
    let mut i = 0;
    let mut stack: Vec<Element> = Vec::new();
    let mut root: Option<Element> = None;
    while i < b.len() {
        if b[i..].starts_with("<?") {
            i += b[i..].find("?>").ok_or("xml.pi")? + 2;
        } else if b[i..].starts_with("<!--") {
            i += b[i..].find("-->").ok_or("xml.comment")? + 3;
        } else if b[i..].starts_with("<![CDATA[") {
            let end = b[i..].find("]]>").ok_or("xml.cdata")? + i;
            if let Some(top) = stack.last_mut() {
                top.children.push(Node::Text(b[i + 9..end].to_string()));
            }
            i = end + 3;
        } else if b[i..].starts_with("<!") {
            return Err("xml.doctype".into());
        } else if b[i..].starts_with("</") {
            let end = b[i..].find('>').ok_or("xml.end")? + i;
            let name = b[i + 2..end].trim();
            let e = stack.pop().ok_or("xml.unbalanced")?;
            if e.name != name {
                return Err("xml.unbalanced".into());
            }
            match stack.last_mut() {
                Some(parent) => parent.children.push(Node::Element(e)),
                None => {
                    if root.is_some() {
                        return Err("xml.twoRoots".into());
                    }
                    root = Some(e);
                }
            }
            i = end + 1;
        } else if b[i..].starts_with('<') {
            // A start tag: name, attributes (quoted values may hold '>').
            let mut j = i + 1;
            let bytes = b.as_bytes();
            while j < b.len() && !bytes[j].is_ascii_whitespace() && bytes[j] != b'>' && bytes[j] != b'/' {
                j += 1;
            }
            let name = b[i + 1..j].to_string();
            if name.is_empty() {
                return Err("xml.name".into());
            }
            let mut e = Element { name, scope: stack.last().map(|p| p.scope.clone()).unwrap_or_default(), ..Default::default() };
            let mut seen = HashSet::new();
            loop {
                while j < b.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j >= b.len() {
                    return Err("xml.tag".into());
                }
                if bytes[j] == b'>' || b[j..].starts_with("/>") {
                    break;
                }
                let eq = b[j..].find('=').ok_or("xml.attr")? + j;
                let an = b[j..eq].trim().to_string();
                let mut q = eq + 1;
                while q < b.len() && bytes[q].is_ascii_whitespace() {
                    q += 1;
                }
                let quote = *bytes.get(q).ok_or("xml.attr")?;
                if quote != b'"' && quote != b'\'' {
                    return Err("xml.attr".into());
                }
                let close = b[q + 1..].find(quote as char).ok_or("xml.attr")? + q + 1;
                // Attribute-value normalization: literal white space becomes a space.
                let raw: String = b[q + 1..close].chars().map(|c| if c == '\t' || c == '\n' { ' ' } else { c }).collect();
                let value = unescape(&raw)?;
                if !seen.insert(an.clone()) {
                    return Err("xml.duplicateAttr".into());
                }
                if an == "xmlns" {
                    e.decls.push((String::new(), value));
                } else if let Some(p) = an.strip_prefix("xmlns:") {
                    e.decls.push((p.to_string(), value));
                } else {
                    e.attrs.push((an, value));
                }
                j = close + 1;
            }
            for (p, u) in &e.decls {
                e.scope.insert(p.clone(), u.clone());
            }
            if !e.scope.contains_key(e.prefix()) && !e.prefix().is_empty() {
                return Err("xml.unboundPrefix".into());
            }
            if b[j..].starts_with("/>") {
                match stack.last_mut() {
                    Some(parent) => parent.children.push(Node::Element(e)),
                    None => {
                        if root.is_some() {
                            return Err("xml.twoRoots".into());
                        }
                        root = Some(e);
                    }
                }
                i = j + 2;
            } else {
                stack.push(e);
                i = j + 1;
            }
        } else {
            let end = b[i..].find('<').map(|k| k + i).unwrap_or(b.len());
            let t = unescape(&b[i..end])?;
            if let Some(top) = stack.last_mut() {
                top.children.push(Node::Text(t));
            } else if !t.trim().is_empty() {
                return Err("xml.textOutside".into());
            }
            i = end;
        }
    }
    if !stack.is_empty() {
        return Err("xml.unbalanced".into());
    }
    root.ok_or_else(|| "xml.empty".into())
}

// ───────── exclusive canonicalization

fn esc_text(s: &str, out: &mut String) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\r' => out.push_str("&#xD;"),
            _ => out.push(c),
        }
    }
}

fn esc_attr(s: &str, out: &mut String) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '"' => out.push_str("&quot;"),
            '\t' => out.push_str("&#x9;"),
            '\n' => out.push_str("&#xA;"),
            '\r' => out.push_str("&#xD;"),
            _ => out.push(c),
        }
    }
}

/// The Exclusive XML Canonicalization of `e` (comments left out), without the element `skip`
/// points at (the enveloped signature), treating the prefixes in `inclusive` as the inclusive
/// canonicalization would.
pub fn exc_c14n(e: &Element, skip: Option<*const Element>, inclusive: &[String]) -> String {
    let mut out = String::new();
    c14n_into(e, skip, inclusive, &BTreeMap::new(), &mut out);
    out
}

fn c14n_into(e: &Element, skip: Option<*const Element>, inclusive: &[String], rendered: &BTreeMap<String, String>, out: &mut String) {
    // The namespaces this element visibly uses: its own prefix and those of its attributes.
    let mut used: Vec<String> = vec![e.prefix().to_string()];
    for (n, _) in &e.attrs {
        if let Some((p, _)) = n.split_once(':') {
            if p != "xml" {
                used.push(p.to_string());
            }
        }
    }
    for p in inclusive {
        let p = if p == "#default" { String::new() } else { p.clone() };
        if e.scope.contains_key(&p) {
            used.push(p);
        }
    }
    let mut decls: BTreeMap<String, String> = BTreeMap::new();
    for p in used {
        let uri = e.scope.get(&p).cloned().unwrap_or_default();
        let before = rendered.get(&p).cloned().unwrap_or_default();
        if p.is_empty() {
            // xmlns="" only to undo a default an output ancestor declared.
            if uri != before {
                decls.insert(p, uri);
            }
        } else if rendered.get(&p) != Some(&uri) {
            decls.insert(p, uri);
        }
    }
    out.push('<');
    out.push_str(&e.name);
    for (p, u) in &decls {
        if p.is_empty() {
            out.push_str(" xmlns=\"");
        } else {
            out.push_str(" xmlns:");
            out.push_str(p);
            out.push_str("=\"");
        }
        esc_attr(u, out);
        out.push('"');
    }
    // Attributes by namespace URI, then local name (unqualified ones first).
    let mut attrs: Vec<(String, String, &String, &String)> = e
        .attrs
        .iter()
        .map(|(n, v)| {
            let (uri, local) = match n.split_once(':') {
                Some(("xml", l)) => ("http://www.w3.org/XML/1998/namespace".to_string(), l.to_string()),
                Some((p, l)) => (e.scope.get(p).cloned().unwrap_or_default(), l.to_string()),
                None => (String::new(), n.clone()),
            };
            (uri, local, n, v)
        })
        .collect();
    attrs.sort();
    for (_, _, n, v) in attrs {
        out.push(' ');
        out.push_str(n);
        out.push_str("=\"");
        esc_attr(v, out);
        out.push('"');
    }
    out.push('>');
    let mut now = rendered.clone();
    now.extend(decls);
    for c in &e.children {
        match c {
            Node::Text(t) => esc_text(t, out),
            Node::Element(x) => {
                if skip == Some(x as *const Element) {
                    continue;
                }
                c14n_into(x, skip, inclusive, &now, out);
            }
        }
    }
    out.push_str("</");
    out.push_str(&e.name);
    out.push('>');
}

// ───────── certificates (DER)

fn der(b: &[u8]) -> Result<(u8, &[u8], &[u8]), String> {
    let tag = *b.first().ok_or("der.short")?;
    let first = *b.get(1).ok_or("der.short")?;
    let (len, start) = if first < 0x80 {
        (first as usize, 2)
    } else {
        let n = (first & 0x7f) as usize;
        if n == 0 || n > 4 || b.len() < 2 + n {
            return Err("der.length".into());
        }
        (b[2..2 + n].iter().fold(0usize, |a, x| (a << 8) | *x as usize), 2 + n)
    };
    if b.len() < start + len {
        return Err("der.short".into());
    }
    Ok((tag, &b[start..start + len], &b[start + len..]))
}

/// The key of a certificate (PEM, or its base64 body): ("rsa", PKCS#1 key) or ("ec", point).
pub fn cert_key(pem: &str) -> Result<(String, Vec<u8>), String> {
    // The text between the markers (also when the line breaks were lost on the way).
    let body: String = pem.split("-----").filter(|p| !p.starts_with("BEGIN") && !p.starts_with("END")).collect::<String>().chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD.decode(body).map_err(|_| "cert.base64")?;
    let (_, cert, _) = der(&bytes)?; // Certificate
    let (_, tbs, _) = der(cert)?; // TBSCertificate
    let mut rest = tbs;
    let mut fields = Vec::new();
    while !rest.is_empty() {
        let (tag, value, next) = der(rest)?;
        fields.push((tag, value));
        rest = next;
    }
    // [0] version is optional: subjectPublicKeyInfo is the 6th field after it.
    let offset = if fields.first().is_some_and(|(t, _)| *t == 0xa0) { 1 } else { 0 };
    let (_, spki) = fields.get(offset + 5).ok_or("cert.noKey")?;
    let (_, alg, after) = der(spki)?;
    let (_, oid, _) = der(alg)?;
    let (tag, bits, _) = der(after)?;
    if tag != 0x03 || bits.is_empty() {
        return Err("cert.noKey".into());
    }
    let key = bits[1..].to_vec();
    const RSA: &[u8] = &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];
    const EC: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
    if oid == RSA {
        Ok(("rsa".into(), key))
    } else if oid == EC {
        Ok(("ec".into(), key))
    } else {
        Err("cert.unsupportedKey".into())
    }
}

// ───────── signatures

fn digest(alg: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let a = match alg {
        "http://www.w3.org/2000/09/xmldsig#sha1" => &ring::digest::SHA1_FOR_LEGACY_USE_ONLY,
        "http://www.w3.org/2001/04/xmlenc#sha256" => &ring::digest::SHA256,
        "http://www.w3.org/2001/04/xmldsig-more#sha384" => &ring::digest::SHA384,
        "http://www.w3.org/2001/04/xmlenc#sha512" => &ring::digest::SHA512,
        _ => return Err("sig.badDigest".into()),
    };
    Ok(ring::digest::digest(a, data).as_ref().to_vec())
}

fn inclusive_of(transform: &Element) -> Vec<String> {
    transform.elements().find(|x| x.local() == "InclusiveNamespaces").and_then(|x| x.attr("PrefixList")).map(|l| l.split_whitespace().map(String::from).collect()).unwrap_or_default()
}

/// Checks the signature that is a child of `signed` and covers it (Reference URI="#its ID"), with
/// the certificate's key. Ok when it holds.
pub fn verify_enveloped(signed: &Element, cert_pem: &str) -> Result<(), String> {
    let sig = signed.child(DS, "Signature").ok_or("sig.missing")?;
    let info = sig.child(DS, "SignedInfo").ok_or("sig.malformed")?;
    let c14n = info.child(DS, "CanonicalizationMethod").and_then(|x| x.attr("Algorithm")).unwrap_or("");
    if c14n != EXC_C14N {
        return Err("sig.badCanonicalization".into());
    }
    let id = signed.attr("ID").ok_or("sig.noId")?;
    let refs: Vec<&Element> = info.elements().filter(|x| x.is(DS, "Reference")).collect();
    if refs.len() != 1 {
        return Err("sig.references".into());
    }
    let r = refs[0];
    if r.attr("URI") != Some(&format!("#{id}")) {
        return Err("sig.wrongReference".into());
    }
    let transforms: Vec<&Element> = r.child(DS, "Transforms").map(|t| t.elements().filter(|x| x.is(DS, "Transform")).collect()).unwrap_or_default();
    let mut inclusive = Vec::new();
    let mut enveloped = false;
    for t in &transforms {
        match t.attr("Algorithm").unwrap_or("") {
            ENVELOPED => enveloped = true,
            EXC_C14N => inclusive = inclusive_of(t),
            _ => return Err("sig.badTransform".into()),
        }
    }
    if !enveloped {
        return Err("sig.notEnveloped".into());
    }
    let data = exc_c14n(signed, Some(sig as *const Element), &inclusive);
    let want = base64::engine::general_purpose::STANDARD.decode(r.child(DS, "DigestValue").map(|x| x.text()).unwrap_or_default().split_whitespace().collect::<String>()).map_err(|_| "sig.malformed")?;
    let alg = r.child(DS, "DigestMethod").and_then(|x| x.attr("Algorithm")).unwrap_or("");
    if digest(alg, data.as_bytes())? != want {
        return Err("sig.digestMismatch".into());
    }
    let info_inclusive = info.child(DS, "CanonicalizationMethod").map(inclusive_of).unwrap_or_default();
    let canon = exc_c14n(info, None, &info_inclusive);
    let value = base64::engine::general_purpose::STANDARD.decode(sig.child(DS, "SignatureValue").map(|x| x.text()).unwrap_or_default().split_whitespace().collect::<String>()).map_err(|_| "sig.malformed")?;
    let method = info.child(DS, "SignatureMethod").and_then(|x| x.attr("Algorithm")).unwrap_or("");
    let (kind, key) = cert_key(cert_pem)?;
    let a: &dyn signature::VerificationAlgorithm = match (kind.as_str(), method) {
        ("rsa", "http://www.w3.org/2000/09/xmldsig#rsa-sha1") => &signature::RSA_PKCS1_2048_8192_SHA1_FOR_LEGACY_USE_ONLY,
        ("rsa", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256") => &signature::RSA_PKCS1_2048_8192_SHA256,
        ("rsa", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384") => &signature::RSA_PKCS1_2048_8192_SHA384,
        ("rsa", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512") => &signature::RSA_PKCS1_2048_8192_SHA512,
        ("ec", "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256") => &signature::ECDSA_P256_SHA256_FIXED,
        ("ec", "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha384") => &signature::ECDSA_P384_SHA384_FIXED,
        _ => return Err("sig.badMethod".into()),
    };
    UnparsedPublicKey::new(a, &key).verify(canon.as_bytes(), &value).map_err(|_| "sig.badSignature".to_string())
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[test]
    fn parse_and_canonicalize() {
        let doc = "<?xml version=\"1.0\"?>\r\n<!-- note --><a:r xmlns:a=\"urn:a\" xmlns:b=\"urn:b\" xmlns=\"urn:d\" z=\"1\" b:y=\"2&amp;3\" a=\"x\ty\"><c>t &lt; u &gt; &#x41;</c><b:e/><![CDATA[<raw>]]></a:r>";
        let r = parse(doc).unwrap();
        assert_eq!((r.local(), r.ns()), ("r", "urn:a"));
        assert_eq!(r.attr("a"), Some("x y"), "white space in a value becomes a space");
        let c = exc_c14n(&r, None, &[]);
        // Only the namespaces used where they are used; attributes in order; empty element as a pair.
        assert_eq!(c, "<a:r xmlns:a=\"urn:a\" xmlns:b=\"urn:b\" a=\"x y\" z=\"1\" b:y=\"2&amp;3\"><c xmlns=\"urn:d\">t &lt; u &gt; A</c><b:e></b:e>&lt;raw&gt;</a:r>");
        assert!(parse("<!DOCTYPE x [<!ENTITY a 'b'>]><x/>").is_err(), "no DTDs");
        assert!(parse("<a><b></a></b>").is_err());
        assert!(parse("<p:a/>").is_err(), "an unbound prefix");
    }

    #[test]
    fn inclusive_prefixes_and_default_namespace() {
        let r = parse("<x xmlns=\"urn:d\" xmlns:p=\"urn:p\"><y xmlns=\"\"><z/></y></x>").unwrap();
        assert_eq!(exc_c14n(&r, None, &[]), "<x xmlns=\"urn:d\"><y xmlns=\"\"><z></z></y></x>");
        assert_eq!(exc_c14n(&r, None, &["p".into()]), "<x xmlns=\"urn:d\" xmlns:p=\"urn:p\"><y xmlns=\"\"><z></z></y></x>");
        // An inner element alone takes its in-scope namespaces with it.
        let y = r.elements().next().unwrap();
        assert_eq!(exc_c14n(y, None, &[]), "<y><z></z></y>");
    }
}

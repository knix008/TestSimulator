//! NTLMv2 messages (MS-NLMP): Negotiate (type 1), parsing the Challenge (type 2), Authenticate (type 3).

use hmac::{Hmac, Mac};
use md4::{Digest, Md4};
use md5::Md5;

const SIGNATURE: &[u8; 8] = b"NTLMSSP\0";
pub const NEGOTIATE_UNICODE: u32 = 0x0000_0001;
const NEGOTIATE_OEM: u32 = 0x0000_0002;
const REQUEST_TARGET: u32 = 0x0000_0004;
const NEGOTIATE_NTLM: u32 = 0x0000_0200;
const ALWAYS_SIGN: u32 = 0x0000_8000;
const EXTENDED_SESSION_SECURITY: u32 = 0x0008_0000;
const NEGOTIATE_TARGET_INFO: u32 = 0x0080_0000;
const NEGOTIATE_128: u32 = 0x2000_0000;
const NEGOTIATE_56: u32 = 0x8000_0000;

pub const NEGOTIATE_FLAGS: u32 =
    NEGOTIATE_UNICODE | NEGOTIATE_OEM | REQUEST_TARGET | NEGOTIATE_NTLM | ALWAYS_SIGN | EXTENDED_SESSION_SECURITY | NEGOTIATE_128 | NEGOTIATE_56;

#[derive(Debug, Clone, Default)]
pub struct Credentials {
    pub username: String,
    pub password: String,
    pub domain: String,
    pub workstation: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Challenge {
    pub flags: u32,
    pub server_challenge: [u8; 8],
    pub target_info: Vec<u8>,
}

fn utf16le(s: &str) -> Vec<u8> {
    s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
}

fn hmac_md5(key: &[u8], parts: &[&[u8]]) -> [u8; 16] {
    let mut mac = <Hmac<Md5> as Mac>::new_from_slice(key).expect("HMAC takes any key length");
    for p in parts {
        mac.update(p);
    }
    mac.finalize().into_bytes().into()
}

/// Type 1 message.
pub fn negotiate_message() -> Vec<u8> {
    let mut m = Vec::with_capacity(32);
    m.extend_from_slice(SIGNATURE);
    m.extend_from_slice(&1u32.to_le_bytes());
    m.extend_from_slice(&NEGOTIATE_FLAGS.to_le_bytes());
    m.extend_from_slice(&[0u8; 16]); // empty domain and workstation fields
    m
}

/// Parses a type 2 message.
pub fn parse_challenge(data: &[u8]) -> Option<Challenge> {
    if data.len() < 32 || &data[..8] != SIGNATURE || u32::from_le_bytes(data[8..12].try_into().ok()?) != 2 {
        return None;
    }
    let flags = u32::from_le_bytes(data[20..24].try_into().ok()?);
    let server_challenge: [u8; 8] = data[24..32].try_into().ok()?;
    let mut target_info = Vec::new();
    if data.len() >= 48 {
        let len = u16::from_le_bytes([data[40], data[41]]) as usize;
        let off = u32::from_le_bytes(data[44..48].try_into().ok()?) as usize;
        if len > 0 && off + len <= data.len() {
            target_info = data[off..off + len].to_vec();
        }
    }
    Some(Challenge { flags, server_challenge, target_info })
}

/// MD4 of the UTF-16LE password.
pub fn nt_hash(password: &str) -> [u8; 16] {
    Md4::digest(utf16le(password)).into()
}

/// NTOWFv2 = HMAC-MD5(MD4(password), UPPER(user) + domain).
pub fn ntowf_v2(username: &str, password: &str, domain: &str) -> [u8; 16] {
    let who = utf16le(&format!("{}{}", username.to_uppercase(), domain));
    hmac_md5(&nt_hash(password), &[&who])
}

/// The timestamp in the server's target information (MsvAvTimestamp), if any.
pub fn target_info_timestamp(info: &[u8]) -> Option<u64> {
    let mut i = 0;
    while i + 4 <= info.len() {
        let id = u16::from_le_bytes([info[i], info[i + 1]]);
        let len = u16::from_le_bytes([info[i + 2], info[i + 3]]) as usize;
        if id == 0 || i + 4 + len > info.len() {
            break;
        }
        if id == 7 && len == 8 {
            return Some(u64::from_le_bytes(info[i + 4..i + 12].try_into().ok()?));
        }
        i += 4 + len;
    }
    None
}

pub struct V2Responses {
    pub nt_response: Vec<u8>,
    pub lm_response: Vec<u8>,
    pub session_base_key: [u8; 16],
}

/// NTLMv2 and LMv2 responses (MS-NLMP 3.3.2).
pub fn v2_responses(ntowf: &[u8; 16], server_challenge: &[u8; 8], client_challenge: &[u8; 8], timestamp: u64, target_info: &[u8]) -> V2Responses {
    let mut temp = vec![1u8, 1, 0, 0, 0, 0, 0, 0];
    temp.extend_from_slice(&timestamp.to_le_bytes());
    temp.extend_from_slice(client_challenge);
    temp.extend_from_slice(&[0u8; 4]);
    temp.extend_from_slice(target_info);
    temp.extend_from_slice(&[0u8; 4]);
    let proof = hmac_md5(ntowf, &[server_challenge, &temp]);
    let mut nt_response = proof.to_vec();
    nt_response.extend_from_slice(&temp);
    let mut lm_response = hmac_md5(ntowf, &[server_challenge, client_challenge]).to_vec();
    lm_response.extend_from_slice(client_challenge);
    let session_base_key = hmac_md5(ntowf, &[&proof]);
    V2Responses { nt_response, lm_response, session_base_key }
}

/// Windows FILETIME now (100 ns since 1601).
pub fn filetime_now() -> u64 {
    let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    (unix.as_secs() + 11_644_473_600) * 10_000_000 + u64::from(unix.subsec_nanos() / 100)
}

/// Type 3 message for the challenge. `client_challenge` / `timestamp` are parameters for testing.
pub fn authenticate_message(creds: &Credentials, ch: &Challenge, client_challenge: [u8; 8], timestamp: Option<u64>) -> Vec<u8> {
    let server_time = target_info_timestamp(&ch.target_info);
    let ts = server_time.or(timestamp).unwrap_or_else(filetime_now);
    let ntowf = ntowf_v2(&creds.username, &creds.password, &creds.domain);
    let r = v2_responses(&ntowf, &ch.server_challenge, &client_challenge, ts, &ch.target_info);
    // With a server timestamp the LM response is all zeros (MS-NLMP 3.1.5.1.2).
    let lm = if server_time.is_some() { vec![0u8; 24] } else { r.lm_response };
    let unicode = ch.flags & NEGOTIATE_UNICODE != 0 || ch.flags & NEGOTIATE_OEM == 0;
    let enc = |s: &str| if unicode { utf16le(s) } else { s.as_bytes().to_vec() };
    let domain = enc(&creds.domain);
    let user = enc(&creds.username);
    let ws = enc(&creds.workstation);
    let mut flags = NEGOTIATE_FLAGS & !(NEGOTIATE_OEM) | (ch.flags & (NEGOTIATE_TARGET_INFO | EXTENDED_SESSION_SECURITY));
    if !unicode {
        flags = (flags & !NEGOTIATE_UNICODE) | NEGOTIATE_OEM;
    }
    let header_len = 64usize;
    let mut payload: Vec<u8> = Vec::new();
    let mut fields: Vec<(usize, usize)> = Vec::new();
    for part in [&lm, &r.nt_response, &domain, &user, &ws] {
        fields.push((part.len(), header_len + payload.len()));
        payload.extend_from_slice(part);
    }
    let mut m = Vec::with_capacity(header_len + payload.len());
    m.extend_from_slice(SIGNATURE);
    m.extend_from_slice(&3u32.to_le_bytes());
    for (len, off) in &fields {
        m.extend_from_slice(&(*len as u16).to_le_bytes());
        m.extend_from_slice(&(*len as u16).to_le_bytes());
        m.extend_from_slice(&(*off as u32).to_le_bytes());
    }
    // Encrypted random session key: empty.
    m.extend_from_slice(&0u16.to_le_bytes());
    m.extend_from_slice(&0u16.to_le_bytes());
    m.extend_from_slice(&((header_len + payload.len()) as u32).to_le_bytes());
    m.extend_from_slice(&flags.to_le_bytes());
    m.extend_from_slice(&payload);
    m
}

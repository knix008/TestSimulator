//! Two-step sign-in: the six-digit codes of an authenticator app (TOTP, RFC 6238: HMAC-SHA1, 30
//! seconds, six digits) and the recovery codes for when the phone is gone (only their hash is kept).

use serde::{Deserialize, Serialize};

const STEP: u64 = 30;
const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// An account's second step.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TwoFactor {
    /// The shared secret (base32, as the authenticator app has it).
    pub secret: String,
    /// On once a first code proved that the app has the secret.
    pub on: bool,
    /// The last 30-second step a code was taken from: a code works once.
    pub last: u64,
    /// Hashes of the recovery codes not used yet.
    pub recovery: Vec<String>,
}

pub fn base32(data: &[u8]) -> String {
    let mut out = String::new();
    let (mut buf, mut bits) = (0u32, 0);
    for b in data {
        buf = (buf << 8) | u32::from(*b);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(ALPHABET[((buf >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(ALPHABET[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

pub fn from_base32(text: &str) -> Option<Vec<u8>> {
    let (mut buf, mut bits) = (0u32, 0);
    let mut out = Vec::new();
    for c in text.bytes().filter(|c| !b" -=".contains(c)) {
        let v = ALPHABET.iter().position(|a| *a == c.to_ascii_uppercase())? as u32;
        buf = (buf << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

/// The code of one 30-second step.
pub fn code_at(secret: &[u8], step: u64) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret);
    let tag = ring::hmac::sign(&key, &step.to_be_bytes());
    let d = tag.as_ref();
    let i = (d[19] & 15) as usize;
    let n = u32::from_be_bytes([d[i] & 0x7f, d[i + 1], d[i + 2], d[i + 3]]);
    format!("{:06}", n % 1_000_000)
}

/// What an authenticator app takes (as a QR code, or typed): otpauth://totp/…
pub fn uri(secret: &str, server: &str, who: &str) -> String {
    let enc = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~@".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    format!("otpauth://totp/{}:{}?secret={secret}&issuer={}&digits=6&period=30", enc(server), enc(who), enc(server))
}

fn hash(code: &str) -> String {
    let code: String = code.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
    crate::config::salted("recovery", &code)
}

impl TwoFactor {
    /// A new secret, not on yet.
    pub fn start() -> TwoFactor {
        let raw: [u8; 20] = rand::random();
        TwoFactor { secret: base32(&raw), ..TwoFactor::default() }
    }

    /// Whether a code is the app's now (one step early or late is fine), each code once.
    pub fn check(&mut self, code: &str, now_ms: u64) -> bool {
        let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
        let Some(secret) = from_base32(&self.secret).filter(|s| !s.is_empty()) else { return false };
        let step = now_ms / 1000 / STEP;
        for s in [step, step.saturating_sub(1), step + 1] {
            if s > self.last && crate::config::same(&code_at(&secret, s), &code) {
                self.last = s;
                return true;
            }
        }
        false
    }

    /// A code of the app, or one of the recovery codes (which is used up).
    pub fn check_any(&mut self, code: &str, now_ms: u64) -> bool {
        if self.check(code, now_ms) {
            return true;
        }
        let h = hash(code);
        match self.recovery.iter().position(|r| crate::config::same(r, &h)) {
            Some(i) => {
                self.recovery.remove(i);
                true
            }
            None => false,
        }
    }

    /// Ten new recovery codes (shown once; the old ones stop working).
    pub fn new_recovery(&mut self) -> Vec<String> {
        let codes: Vec<String> = (0..10)
            .map(|_| {
                let raw: [u8; 7] = rand::random();
                let t = base32(&raw).to_lowercase();
                format!("{}-{}", &t[..5], &t[5..10])
            })
            .collect();
        self.recovery = codes.iter().map(|c| hash(c)).collect();
        codes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_codes_of_the_standard() {
        // RFC 6238, appendix B (SHA-1; the last six of its eight digits).
        let secret = b"12345678901234567890";
        assert_eq!(code_at(secret, 59 / 30), "287082");
        assert_eq!(code_at(secret, 1_111_111_109 / 30), "081804");
        assert_eq!(code_at(secret, 20_000_000_000 / 30), "353130");
        assert_eq!(base32(secret), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(from_base32("gezd gnbv-GY3TQOJQGEZDGNBVGY3TQOJQ").unwrap(), secret);
        assert!(from_base32("0189").is_none());
    }

    #[test]
    fn a_code_works_once_and_a_recovery_code_too() {
        let mut t = TwoFactor::start();
        let secret = from_base32(&t.secret).unwrap();
        assert_eq!(secret.len(), 20);
        let now = 1_800_000_000_000;
        let code = code_at(&secret, now / 30_000);
        assert!(t.check(&code, now));
        assert!(!t.check(&code, now), "the same code again");
        assert!(!t.check(&code_at(&secret, now / 30_000 - 1), now), "an older one after a newer one");
        assert!(t.check(&code_at(&secret, now / 30_000 + 2), now + 35_000), "a clock a little ahead");
        let codes = t.new_recovery();
        assert_eq!(codes.len(), 10);
        assert!(!format!("{t:?}").contains(&codes[0]), "only hashes are kept");
        assert!(t.check_any(&codes[3].to_uppercase(), now));
        assert!(!t.check_any(&codes[3], now));
        assert_eq!(t.recovery.len(), 9);
        assert!(uri("ABC", "My Server", "kim@x.y").starts_with("otpauth://totp/My%20Server:kim@x.y?secret=ABC&issuer=My%20Server"));
    }
}

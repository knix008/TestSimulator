//! HMAC-SHA-256 deterministic random bit generator (NIST SP 800-90A HMAC_DRBG).
//!
//! Seeded from caller-supplied bytes (the web page passes bytes from the
//! browser's secure random source); native builds also mix in OS entropy.

use hmac::{Hmac, Mac};
use rand_core::{CryptoRng, RngCore};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

/// Cryptographically secure random generator.
pub struct Rng {
    k: [u8; 32],
    v: [u8; 32],
    counter: u64,
}

fn hmac(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    let mut m = HmacSha256::new_from_slice(key).expect("HMAC takes any key length");
    for p in parts {
        m.update(p);
    }
    m.finalize().into_bytes().into()
}

impl Rng {
    /// New generator. `seed` should hold at least 32 bytes from a secure source.
    pub fn new(seed: &[u8]) -> Rng {
        let mut material = seed.to_vec();
        #[cfg(not(target_arch = "wasm32"))]
        {
            let mut os = [0u8; 48];
            if getrandom::fill(&mut os).is_ok() {
                material.extend_from_slice(&os);
            }
        }
        // Personalization: distinguishes this generator's use from any other.
        material.extend_from_slice(b"pdfcore signature DRBG v1");
        let mut r = Rng { k: [0; 32], v: [1; 32], counter: 0 };
        r.update(&material);
        r
    }

    /// Mixes more entropy into the state.
    pub fn reseed(&mut self, extra: &[u8]) {
        self.update(extra);
    }

    fn update(&mut self, data: &[u8]) {
        self.k = hmac(&self.k, &[&self.v, &[0], data]);
        self.v = hmac(&self.k, &[&self.v]);
        if !data.is_empty() {
            self.k = hmac(&self.k, &[&self.v, &[1], data]);
            self.v = hmac(&self.k, &[&self.v]);
        }
    }

    fn generate(&mut self, out: &mut [u8]) {
        for chunk in out.chunks_mut(32) {
            self.v = hmac(&self.k, &[&self.v]);
            chunk.copy_from_slice(&self.v[..chunk.len()]);
        }
        // Backtracking resistance; the counter keeps successive states distinct.
        self.counter = self.counter.wrapping_add(1);
        let c = self.counter.to_be_bytes();
        self.update(&c);
    }
}

impl RngCore for Rng {
    fn next_u32(&mut self) -> u32 {
        let mut b = [0u8; 4];
        self.generate(&mut b);
        u32::from_le_bytes(b)
    }

    fn next_u64(&mut self) -> u64 {
        let mut b = [0u8; 8];
        self.generate(&mut b);
        u64::from_le_bytes(b)
    }

    fn fill_bytes(&mut self, dest: &mut [u8]) {
        self.generate(dest);
    }

    fn try_fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), rand_core::Error> {
        self.generate(dest);
        Ok(())
    }
}

impl CryptoRng for Rng {}

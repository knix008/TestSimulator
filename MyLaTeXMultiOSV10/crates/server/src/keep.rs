//! What the server remembers: accounts, who is signed in, projects and who may do what with them. One JSON file,
//! written whole or not at all.
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub type R<T> = Result<T, String>;
pub fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }
/// Letters nobody can guess.
pub fn chance(n: usize) -> String {
    let mut b = vec![0u8; n]; getrandom::fill(&mut b).expect("the system has no source of chance");
    b.iter().map(|b| b"abcdefghijkmnpqrstuvwxyz23456789"[(b % 32) as usize] as char).collect()
}
pub fn digest(s: &str) -> String { Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect() }
pub fn hash(password: &str) -> R<String> {
    let mut b = [0u8; 16]; getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    let salt = SaltString::encode_b64(&b).map_err(|e| e.to_string())?;
    Ok(Argon2::default().hash_password(password.as_bytes(), &salt).map_err(|e| e.to_string())?.to_string())
}
pub fn fits(password: &str, hash: &str) -> bool { PasswordHash::new(hash).is_ok_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok()) }

#[derive(Clone, Serialize, Deserialize)]
pub struct User { pub id: String, pub name: String, pub hash: String, #[serde(default)] pub admin: bool, pub created: u64 }
#[derive(Clone, Copy, PartialEq, PartialOrd, Eq, Serialize, Deserialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Role { View, Edit, Owner }
#[derive(Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String, pub name: String, pub owner: String, pub created: u64, pub changed: u64,
    #[serde(default)] pub members: BTreeMap<String, Role>,
    /// The secrets of the two links that let others in.
    #[serde(default)] pub view: Option<String>, #[serde(default)] pub edit: Option<String>,
}
impl Project { pub fn role(&self, user: &str) -> Option<Role> { if self.owner == user { Some(Role::Owner) } else { self.members.get(user).copied() } } }
#[derive(Clone, Serialize, Deserialize)]
pub struct Session { pub user: String, pub until: u64 }

#[derive(Default, Serialize, Deserialize)]
pub struct Keep {
    pub users: Vec<User>, pub projects: Vec<Project>,
    /// By the digest of the cookie, so that the file alone signs nobody in.
    pub sessions: BTreeMap<String, Session>,
    /// Anyone may make an account.
    #[serde(default)] pub open: bool,
    /// Asked for with the first account.
    #[serde(default)] pub code: String,
    #[serde(skip)] file: PathBuf,
}
pub const MONTH: u64 = 30 * 86_400_000;
impl Keep {
    pub fn load(dir: &Path) -> R<Keep> {
        let file = dir.join("server.json");
        let mut k: Keep = match std::fs::read(&file) { Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("{}: {e}", file.display()))?, Err(_) => Keep::default() };
        k.file = file; let t = now(); k.sessions.retain(|_, s| s.until > t);
        if k.code.is_empty() { k.code = chance(10) }
        k.save()?; Ok(k)
    }
    pub fn save(&self) -> R<()> { texbuild::write_whole(&self.file, &serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?) }
    pub fn user(&self, id: &str) -> Option<&User> { self.users.iter().find(|u| u.id == id) }
    pub fn named(&self, name: &str) -> Option<&User> { let n = name.trim().to_lowercase(); self.users.iter().find(|u| u.name.to_lowercase() == n) }
    pub fn project(&self, id: &str) -> Option<&Project> { self.projects.iter().find(|p| p.id == id) }
    pub fn project_mut(&mut self, id: &str) -> Option<&mut Project> { self.projects.iter_mut().find(|p| p.id == id) }
    pub fn signed_in(&self, cookie: &str) -> Option<&User> { let s = self.sessions.get(&digest(cookie))?; if s.until < now() { return None } self.user(&s.user) }
    /// → the cookie
    pub fn sign_in(&mut self, user: &str) -> R<String> { let c = chance(40); self.sessions.insert(digest(&c), Session { user: user.into(), until: now() + MONTH }); self.save()?; Ok(c) }
    pub fn add_user(&mut self, name: &str, password: &str, admin: bool) -> R<User> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) { return Err("bad name".into()) }
        if self.named(name).is_some() { return Err("the name is taken".into()) }
        good(password)?;
        let u = User { id: chance(12), name: name.into(), hash: hash(password)?, admin, created: now() };
        self.users.push(u.clone()); self.save()?; Ok(u)
    }
}
pub fn good(password: &str) -> R<()> { if password.chars().count() < 8 { Err("the password is too short".into()) } else if password.len() > 200 { Err("the password is too long".into()) } else { Ok(()) } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accounts() {
        let d = std::env::temp_dir().join(format!("keep-{}", chance(8))); std::fs::create_dir_all(&d).unwrap();
        let mut k = Keep::load(&d).unwrap();
        let u = k.add_user("가나", "password1", true).unwrap();
        assert!(k.add_user(" 가나 ", "password1", false).is_err()); assert!(k.add_user("b", "short", false).is_err());
        assert!(fits("password1", &u.hash) && !fits("password2", &u.hash));
        let c = k.sign_in(&u.id).unwrap(); let k = Keep::load(&d).unwrap();
        assert_eq!(k.signed_in(&c).unwrap().name, "가나"); assert!(k.signed_in("x").is_none());
        assert!(!std::fs::read_to_string(d.join("server.json")).unwrap().contains(&c));
        let _ = std::fs::remove_dir_all(d);
    }
}

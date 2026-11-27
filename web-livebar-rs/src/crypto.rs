use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use rand::{rngs::OsRng, RngCore};
use sha2::{Digest, Sha256};
use std::{env, path::Path};

pub fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    OsRng.fill_bytes(&mut buf);
    hex::encode(buf)
}

pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn load_or_init_vault_key(db_path: &Path) -> [u8; 32] {
    if let Ok(secret) = env::var("TIKLIVE_SECRET") {
        if !secret.trim().is_empty() {
            let mut h = Sha256::new();
            h.update(secret.trim().as_bytes());
            return h.finalize().into();
        }
    }

    let key_path = db_path
        .parent()
        .unwrap_or_else(|| Path::new("data"))
        .join(".vault_key");

    if let Ok(raw) = std::fs::read_to_string(&key_path) {
        if let Ok(bytes) = hex::decode(raw.trim()) {
            if bytes.len() == 32 {
                let mut arr = [0u8; 32];
                arr.copy_from_slice(&bytes);
                return arr;
            }
        }
    }

    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    if let Some(parent) = key_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(&key_path, hex::encode(key));
    key
}

pub fn encrypt_secret(key: &[u8; 32], plaintext: &str) -> Result<String, String> {
    if plaintext.is_empty() {
        return Ok(String::new());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ct = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|e| format!("encrypt failed: {e}"))?;
    Ok(format!("{}:{}", hex::encode(nonce_bytes), hex::encode(ct)))
}

pub fn decrypt_secret(key: &[u8; 32], encoded: &str) -> Result<String, String> {
    if encoded.trim().is_empty() {
        return Ok(String::new());
    }
    let Some((nonce_hex, ct_hex)) = encoded.split_once(':') else {
        return Err("invalid encrypted payload".to_string());
    };
    let nonce_bytes = hex::decode(nonce_hex).map_err(|e| e.to_string())?;
    if nonce_bytes.len() != 12 {
        return Err("invalid nonce".to_string());
    }
    let ct = hex::decode(ct_hex).map_err(|e| e.to_string())?;
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let pt = cipher
        .decrypt(nonce, ct.as_slice())
        .map_err(|e| format!("decrypt failed: {e}"))?;
    String::from_utf8(pt).map_err(|e| e.to_string())
}

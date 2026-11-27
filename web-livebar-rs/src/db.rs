use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand::{rngs::OsRng, RngCore};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub id: i64,
    pub username: String,
    pub display_name: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserSettings {
    pub default_tiktok_username: String,
    pub overlay_theme: String,
    pub chroma_key: bool,
    pub dj_speed_ms: i64,
    pub show_chat: bool,
    pub show_gifts: bool,
    pub show_top_gifters: bool,
    pub overlay_key: String,
}

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            default_tiktok_username: String::new(),
            overlay_theme: "cyber".to_string(),
            chroma_key: false,
            dj_speed_ms: 90,
            show_chat: true,
            show_gifts: true,
            show_top_gifters: true,
            overlay_key: String::new(),
        }
    }
}

pub struct Database {
    conn: Mutex<Connection>,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    OsRng.fill_bytes(&mut buf);
    hex::encode(buf)
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
        }

        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS user_settings (
                user_id INTEGER PRIMARY KEY,
                default_tiktok_username TEXT NOT NULL DEFAULT '',
                overlay_theme TEXT NOT NULL DEFAULT 'cyber',
                chroma_key INTEGER NOT NULL DEFAULT 0,
                dj_speed_ms INTEGER NOT NULL DEFAULT 90,
                show_chat INTEGER NOT NULL DEFAULT 1,
                show_gifts INTEGER NOT NULL DEFAULT 1,
                show_top_gifters INTEGER NOT NULL DEFAULT 1,
                overlay_key TEXT NOT NULL UNIQUE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            ",
        )
        .map_err(|e| e.to_string())?;

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn register(
        &self,
        username: &str,
        display_name: &str,
        password: &str,
    ) -> Result<(UserProfile, UserSettings, String), String> {
        let salt = SaltString::generate(&mut OsRng);
        let password_hash = Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map_err(|e| format!("Lỗi mã hóa mật khẩu: {e}"))?
            .to_string();

        let created_at = now_secs();
        let overlay_key = random_hex(16);
        let raw_token = random_hex(32);
        let token_hash = sha256_hex(&raw_token);
        let expires_at = created_at + 30 * 24 * 3600;

        let mut conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let existing: Option<i64> = tx
            .query_row(
                "SELECT id FROM users WHERE lower(username) = lower(?1)",
                params![username],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if existing.is_some() {
            return Err("Tên đăng nhập đã tồn tại".to_string());
        }

        tx.execute(
            "INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![username, display_name, password_hash, created_at],
        )
        .map_err(|e| e.to_string())?;

        let user_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO user_settings (user_id, overlay_key) VALUES (?1, ?2)",
            params![user_id, overlay_key],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)",
            params![token_hash, user_id, expires_at],
        )
        .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())?;

        let profile = UserProfile {
            id: user_id,
            username: username.to_string(),
            display_name: display_name.to_string(),
            created_at,
        };
        let settings = UserSettings {
            overlay_key,
            ..UserSettings::default()
        };

        Ok((profile, settings, raw_token))
    }

    pub fn login(
        &self,
        username: &str,
        password: &str,
    ) -> Result<(UserProfile, UserSettings, String), String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        let row: Option<(i64, String, String, String, i64)> = conn
            .query_row(
                "SELECT id, username, display_name, password_hash, created_at FROM users WHERE lower(username) = lower(?1)",
                params![username],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((user_id, db_user, display_name, hash_str, created_at)) = row else {
            return Err("Sai tên đăng nhập hoặc mật khẩu".to_string());
        };

        let parsed = PasswordHash::new(&hash_str).map_err(|_| "Lỗi xác thực mật khẩu".to_string())?;
        if Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_err()
        {
            return Err("Sai tên đăng nhập hoặc mật khẩu".to_string());
        }

        let now = now_secs();
        let raw_token = random_hex(32);
        let token_hash = sha256_hex(&raw_token);
        let expires_at = now + 30 * 24 * 3600;

        conn.execute(
            "DELETE FROM sessions WHERE expires_at < ?1",
            params![now],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)",
            params![token_hash, user_id, expires_at],
        )
        .map_err(|e| e.to_string())?;

        let settings = Self::query_settings(&conn, user_id)?;
        let profile = UserProfile {
            id: user_id,
            username: db_user,
            display_name,
            created_at,
        };

        Ok((profile, settings, raw_token))
    }

    pub fn authenticate(&self, raw_token: &str) -> Option<(UserProfile, UserSettings)> {
        if raw_token.trim().is_empty() {
            return None;
        }
        let token_hash = sha256_hex(raw_token.trim());
        let now = now_secs();
        let conn = self.conn.lock().ok()?;

        let (id, username, display_name, created_at): (i64, String, String, i64) = conn
            .query_row(
                "SELECT u.id, u.username, u.display_name, u.created_at
                 FROM sessions s
                 JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.expires_at > ?2",
                params![token_hash, now],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .ok()??;

        let settings = Self::query_settings(&conn, id).ok()?;
        Some((
            UserProfile {
                id,
                username,
                display_name,
                created_at,
            },
            settings,
        ))
    }

    pub fn logout(&self, raw_token: &str) {
        if raw_token.trim().is_empty() {
            return;
        }
        let token_hash = sha256_hex(raw_token.trim());
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "DELETE FROM sessions WHERE token_hash = ?1",
                params![token_hash],
            );
        }
    }

    pub fn update_settings(
        &self,
        user_id: i64,
        default_tiktok_username: &str,
        overlay_theme: &str,
        chroma_key: bool,
        dj_speed_ms: i64,
        show_chat: bool,
        show_gifts: bool,
        show_top_gifters: bool,
    ) -> Result<UserSettings, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        conn.execute(
            "UPDATE user_settings
             SET default_tiktok_username = ?1,
                 overlay_theme = ?2,
                 chroma_key = ?3,
                 dj_speed_ms = ?4,
                 show_chat = ?5,
                 show_gifts = ?6,
                 show_top_gifters = ?7
             WHERE user_id = ?8",
            params![
                default_tiktok_username,
                overlay_theme,
                if chroma_key { 1 } else { 0 },
                dj_speed_ms,
                if show_chat { 1 } else { 0 },
                if show_gifts { 1 } else { 0 },
                if show_top_gifters { 1 } else { 0 },
                user_id,
            ],
        )
        .map_err(|e| e.to_string())?;

        Self::query_settings(&conn, user_id)
    }

    pub fn settings_by_overlay_key(&self, key: &str) -> Option<UserSettings> {
        let conn = self.conn.lock().ok()?;
        conn.query_row(
            "SELECT default_tiktok_username, overlay_theme, chroma_key, dj_speed_ms, show_chat, show_gifts, show_top_gifters, overlay_key
             FROM user_settings WHERE overlay_key = ?1",
            params![key.trim()],
            |r| {
                Ok(UserSettings {
                    default_tiktok_username: r.get(0)?,
                    overlay_theme: r.get(1)?,
                    chroma_key: r.get::<_, i64>(2)? != 0,
                    dj_speed_ms: r.get(3)?,
                    show_chat: r.get::<_, i64>(4)? != 0,
                    show_gifts: r.get::<_, i64>(5)? != 0,
                    show_top_gifters: r.get::<_, i64>(6)? != 0,
                    overlay_key: r.get(7)?,
                })
            },
        )
        .optional()
        .ok()
        .flatten()
    }

    fn query_settings(conn: &Connection, user_id: i64) -> Result<UserSettings, String> {
        conn.query_row(
            "SELECT default_tiktok_username, overlay_theme, chroma_key, dj_speed_ms, show_chat, show_gifts, show_top_gifters, overlay_key
             FROM user_settings WHERE user_id = ?1",
            params![user_id],
            |r| {
                Ok(UserSettings {
                    default_tiktok_username: r.get(0)?,
                    overlay_theme: r.get(1)?,
                    chroma_key: r.get::<_, i64>(2)? != 0,
                    dj_speed_ms: r.get(3)?,
                    show_chat: r.get::<_, i64>(4)? != 0,
                    show_gifts: r.get::<_, i64>(5)? != 0,
                    show_top_gifters: r.get::<_, i64>(6)? != 0,
                    overlay_key: r.get(7)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }
}

use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand::rngs::OsRng;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::crypto::{decrypt_secret, encrypt_secret, load_or_init_vault_key, random_hex, sha256_hex};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub id: i64,
    pub username: String,
    pub display_name: String,
    pub overlay_key: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub default_tiktok_username: String,
    pub has_session_id: bool,
    pub session_health: String,
    pub last_checked_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneRecord {
    pub id: i64,
    pub name: String,
    pub hotkey: String,
    pub transition: String,
    pub bg_mode: String,
    pub theme: String,
    pub performance_guard: bool,
    pub chroma_key: bool,
    pub layers: serde_json::Value,
    pub is_active: bool,
    pub sort_order: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleRecord {
    pub id: i64,
    pub name: String,
    pub trigger_type: String,
    pub min_diamonds: i64,
    pub keyword: String,
    pub cooldown_sec: i64,
    pub queue_mode: String,
    pub actions: serde_json::Value,
    pub enabled: bool,
    pub trigger_count: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioBundle {
    pub vault: VaultInfo,
    pub scenes: Vec<SceneRecord>,
    pub rules: Vec<RuleRecord>,
    pub tts: serde_json::Value,
    pub sounds: serde_json::Value,
    pub games: serde_json::Value,
}

pub struct Database {
    conn: Mutex<Connection>,
    vault_key: [u8; 32],
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn default_layers_dj() -> serde_json::Value {
    json!([
        {
            "id": "lyr_floor", "type": "dance_floor", "name": "Sàn nhảy DJ 60FPS",
            "visible": true, "locked": false, "x": 0, "y": 0, "w": 100, "h": 100, "z": 1,
            "content": { "title": "TikLive Dance Floor", "maxDancers": 24 },
            "style": { "opacity": 100, "radius": 0, "glass": 70, "fontSize": 13 },
            "effect": { "inAnim": "fade", "durationMs": 300 }
        },
        {
            "id": "lyr_welcome", "type": "welcome_card", "name": "Welcome Card",
            "visible": true, "locked": false, "x": 4, "y": 3, "w": 92, "h": 9, "z": 10,
            "content": { "template": "Chào mừng {user} đến phòng LIVE!" },
            "style": { "opacity": 95, "radius": 16, "glass": 75, "fontSize": 13 },
            "effect": { "inAnim": "slide", "durationMs": 3200 }
        },
        {
            "id": "lyr_top", "type": "top_podium", "name": "Top 3 VIP Podium",
            "visible": true, "locked": false, "x": 4, "y": 13, "w": 92, "h": 9, "z": 12,
            "content": { "limit": 3 },
            "style": { "opacity": 95, "radius": 16, "glass": 70, "fontSize": 12 },
            "effect": { "inAnim": "zoom", "durationMs": 300 }
        },
        {
            "id": "lyr_alert", "type": "gift_alert", "name": "Hộp cảnh báo Quà 3D",
            "visible": true, "locked": false, "x": 6, "y": 24, "w": 88, "h": 14, "z": 20,
            "content": { "template": "{user} vừa tặng {count}× {gift} (+{coins} xu)" },
            "style": { "opacity": 100, "radius": 18, "glass": 82, "fontSize": 14 },
            "effect": { "inAnim": "bounce", "durationMs": 3600 }
        },
        {
            "id": "lyr_goal", "type": "goal_jar", "name": "Hũ Mục Tiêu Kim Cương",
            "visible": true, "locked": false, "x": 66, "y": 40, "w": 30, "h": 16, "z": 15,
            "content": { "label": "Mục tiêu", "target": 5000 },
            "style": { "opacity": 92, "radius": 16, "glass": 75, "fontSize": 12 },
            "effect": { "inAnim": "fade", "durationMs": 300 }
        },
        {
            "id": "lyr_challenge", "type": "gift_challenge", "name": "Thanh Thử Thách Quà",
            "visible": false, "locked": false, "x": 4, "y": 58, "w": 58, "h": 10, "z": 16,
            "content": { "label": "10 Hoa Hồng = Nhảy 1 bài", "target": 10, "current": 0 },
            "style": { "opacity": 95, "radius": 14, "glass": 74, "fontSize": 12 },
            "effect": { "inAnim": "slide", "durationMs": 300 }
        },
        {
            "id": "lyr_chat", "type": "chat_feed", "name": "Khung Chat trực tiếp",
            "visible": true, "locked": false, "x": 4, "y": 68, "w": 86, "h": 28, "z": 14,
            "content": { "maxLines": 6 },
            "style": { "opacity": 96, "radius": 14, "glass": 68, "fontSize": 13 },
            "effect": { "inAnim": "slide", "durationMs": 14000 }
        }
    ])
}

pub fn default_layers_minimal() -> serde_json::Value {
    json!([
        {
            "id": "lyr_welcome", "type": "welcome_card", "name": "Welcome Card",
            "visible": true, "locked": false, "x": 4, "y": 4, "w": 92, "h": 9, "z": 10,
            "content": { "template": "Xin chào {user}!" },
            "style": { "opacity": 95, "radius": 16, "glass": 78, "fontSize": 13 },
            "effect": { "inAnim": "slide", "durationMs": 3000 }
        },
        {
            "id": "lyr_goal", "type": "goal_jar", "name": "Hũ Mục Tiêu Kim Cương",
            "visible": true, "locked": false, "x": 66, "y": 16, "w": 30, "h": 16, "z": 15,
            "content": { "label": "Mục tiêu", "target": 2000 },
            "style": { "opacity": 92, "radius": 16, "glass": 75, "fontSize": 12 },
            "effect": { "inAnim": "fade", "durationMs": 300 }
        },
        {
            "id": "lyr_alert", "type": "gift_alert", "name": "Hộp cảnh báo Quà",
            "visible": true, "locked": false, "x": 6, "y": 34, "w": 88, "h": 14, "z": 20,
            "content": { "template": "Cảm ơn {user} tặng {gift}!" },
            "style": { "opacity": 100, "radius": 18, "glass": 82, "fontSize": 14 },
            "effect": { "inAnim": "zoom", "durationMs": 3400 }
        },
        {
            "id": "lyr_chat", "type": "chat_feed", "name": "Khung Chat trực tiếp",
            "visible": true, "locked": false, "x": 4, "y": 66, "w": 84, "h": 30, "z": 14,
            "content": { "maxLines": 6 },
            "style": { "opacity": 96, "radius": 14, "glass": 72, "fontSize": 13 },
            "effect": { "inAnim": "slide", "durationMs": 14000 }
        }
    ])
}

pub fn default_layers_pk() -> serde_json::Value {
    json!([
        {
            "id": "lyr_floor", "type": "dance_floor", "name": "Đấu Trường PK / Game",
            "visible": true, "locked": false, "x": 0, "y": 0, "w": 100, "h": 100, "z": 1,
            "content": { "title": "PK Arena", "maxDancers": 18 },
            "style": { "opacity": 100, "radius": 0, "glass": 70, "fontSize": 13 },
            "effect": { "inAnim": "fade", "durationMs": 300 }
        },
        {
            "id": "lyr_alert", "type": "gift_alert", "name": "Alert PK",
            "visible": true, "locked": false, "x": 6, "y": 14, "w": 88, "h": 14, "z": 20,
            "content": { "template": "{user} tiếp sức +{coins} xu!" },
            "style": { "opacity": 100, "radius": 18, "glass": 84, "fontSize": 14 },
            "effect": { "inAnim": "glitch", "durationMs": 3000 }
        },
        {
            "id": "lyr_chat", "type": "chat_feed", "name": "Chat cổ vũ",
            "visible": true, "locked": false, "x": 4, "y": 70, "w": 84, "h": 26, "z": 14,
            "content": { "maxLines": 5 },
            "style": { "opacity": 92, "radius": 14, "glass": 68, "fontSize": 12 },
            "effect": { "inAnim": "slide", "durationMs": 12000 }
        }
    ])
}

pub fn default_tts_json() -> serde_json::Value {
    json!({
        "enabled": true,
        "outputTarget": "browser", // browser | overlay
        "voiceLang": "vi-VN",
        "rate": 1.08,
        "pitch": 1.0,
        "volume": 90,
        "maxChars": 160,
        "userCooldownSec": 8,
        "ignoreCommands": true,
        "ignoreStreamer": true,
        "collapseRepeats": true,
        "template": "{user} nói: {text}",
        "dictionary": [
            { "from": "ko", "to": "không" },
            { "from": "k", "to": "không" },
            { "from": "dc", "to": "được" },
            { "from": "đc", "to": "được" },
            { "from": "tym", "to": "tim" },
            { "from": "ib", "to": "nhắn tin" },
            { "from": "vl", "to": "vãi luôn" }
        ]
    })
}

pub fn default_sounds_json() -> serde_json::Value {
    json!({
        "masterVol": 85,
        "bgmVol": 45,
        "ttsVol": 90,
        "sfxVol": 85,
        "gameVol": 75,
        "duckingEnabled": true,
        "duckLevelPct": 30,
        "duckAttackMs": 120,
        "duckReleaseMs": 800,
        "bgmUrl": "",
        "events": {
            "follow": { "preset": "chime_neon", "url": "", "vol": 85 },
            "gift_small": { "preset": "coin_pop", "url": "", "vol": 85 },
            "gift_big": { "preset": "bass_drop", "url": "", "vol": 95 },
            "like": { "preset": "bubble_soft", "url": "", "vol": 55 },
            "chat": { "preset": "tick_soft", "url": "", "vol": 40 }
        }
    })
}

pub fn default_games_json() -> serde_json::Value {
    json!({
        "activeGame": "dance_floor",
        "danceFloor": {
            "bassSensitivity": 75,
            "maxDancers": 100,
            "beams": true,
            "smoke": true,
            "useDjSprite": true,
            "mediaType": "youtube",
            "mediaUrl": "https://www.youtube.com/watch?v=K4DyBUG242c",
            "mediaMuted": false,
            "cameraPreset": "auto_top_orbit",
            "allowedChars": ["pin_neko", "pin_suit", "pin_wuxia", "china_waifu"],
            "crowdFilter": "all"
        },
        "luckyWheel": {
            "triggerMinDiamonds": 1,
            "slices": [
                { "label": "Hát 1 bài", "weight": 25, "shade": "#27272a" },
                { "label": "Đọc tên VIP", "weight": 30, "shade": "#3f3f46" },
                { "label": "Thử thách 10s", "weight": 20, "shade": "#18181b" },
                { "label": "Ghim bình luận", "weight": 15, "shade": "#52525b" },
                { "label": "Chúc may mắn", "weight": 10, "shade": "#111115" }
            ]
        },
        "pkArena": {
            "cyanName": "LIGHT SIDE",
            "pinkName": "DARK SIDE",
            "durationSec": 90,
            "cyanScore": 1480,
            "pinkScore": 1320,
            "running": false
        },
        "diamondRain": {
            "gravity": 1.0,
            "density": 30,
            "stormThreshold": 100
        },
        "liveRacer": {
            "lanes": 5,
            "targetDist": 100,
            "keyword": "!dua"
        },
        "bossRaid": {
            "bossName": "OBSIDIAN TITAN",
            "maxHp": 5000,
            "hp": 5000,
            "level": 1
        },
        "luckyDice": {
            "lastRoll": [6, 6],
            "lastUser": "VIP"
        }
    })
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
        }

        let vault_key = load_or_init_vault_key(path);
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
                overlay_key TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS user_vault (
                user_id INTEGER PRIMARY KEY,
                default_tiktok_username TEXT NOT NULL DEFAULT '',
                sessionid_enc TEXT NOT NULL DEFAULT '',
                session_health TEXT NOT NULL DEFAULT 'unknown',
                last_checked_at INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS scenes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                hotkey TEXT NOT NULL DEFAULT '',
                transition TEXT NOT NULL DEFAULT 'fade',
                bg_mode TEXT NOT NULL DEFAULT 'club',
                theme TEXT NOT NULL DEFAULT 'cyber',
                performance_guard INTEGER NOT NULL DEFAULT 0,
                chroma_key INTEGER NOT NULL DEFAULT 0,
                layers_json TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS automation_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                trigger_type TEXT NOT NULL,
                min_diamonds INTEGER NOT NULL DEFAULT 0,
                keyword TEXT NOT NULL DEFAULT '',
                cooldown_sec INTEGER NOT NULL DEFAULT 2,
                queue_mode TEXT NOT NULL DEFAULT 'queue',
                actions_json TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                trigger_count INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS studio_configs (
                user_id INTEGER PRIMARY KEY,
                tts_json TEXT NOT NULL,
                sounds_json TEXT NOT NULL,
                games_json TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            ",
        )
        .map_err(|e| e.to_string())?;

        Ok(Self {
            conn: Mutex::new(conn),
            vault_key,
        })
    }

    pub fn register(
        &self,
        username: &str,
        display_name: &str,
        password: &str,
    ) -> Result<(UserProfile, StudioBundle, String), String> {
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
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if existing.is_some() {
            return Err("Tên đăng nhập đã tồn tại".to_string());
        }

        tx.execute(
            "INSERT INTO users (username, display_name, password_hash, overlay_key, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![username, display_name, password_hash, overlay_key, created_at],
        )
        .map_err(|e| e.to_string())?;
        let user_id = tx.last_insert_rowid();

        tx.execute(
            "INSERT INTO user_vault (user_id) VALUES (?1)",
            params![user_id],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "INSERT INTO studio_configs (user_id, tts_json, sounds_json, games_json) VALUES (?1, ?2, ?3, ?4)",
            params![
                user_id,
                default_tts_json().to_string(),
                default_sounds_json().to_string(),
                default_games_json().to_string()
            ],
        )
        .map_err(|e| e.to_string())?;

        // Seed 3 starter scenes
        tx.execute(
            "INSERT INTO scenes (user_id, name, hotkey, transition, bg_mode, theme, layers_json, is_active, sort_order)
             VALUES (?1, 'Sàn Nhảy DJ', 'F1', 'fade', 'club', 'cyber', ?2, 1, 1)",
            params![user_id, default_layers_dj().to_string()],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "INSERT INTO scenes (user_id, name, hotkey, transition, bg_mode, theme, layers_json, is_active, sort_order)
             VALUES (?1, 'Live Nói Chuyện', 'F2', 'fade', 'transparent', 'cyber', ?2, 0, 2)",
            params![user_id, default_layers_minimal().to_string()],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "INSERT INTO scenes (user_id, name, hotkey, transition, bg_mode, theme, layers_json, is_active, sort_order)
             VALUES (?1, 'Đấu Trường PK', 'F3', 'cut', 'club', 'gold', ?2, 0, 3)",
            params![user_id, default_layers_pk().to_string()],
        )
        .map_err(|e| e.to_string())?;

        // Seed 3 starter automation rules
        let seed_rules = [
            (
                "Quà VIP >= 100 xu",
                "gift_min",
                100,
                "",
                3,
                "queue",
                json!({ "alert": true, "sound": "gift_big", "tts": "Cảm ơn {user} đã tặng {count} {gift}!", "fireworks": true, "challengeAdd": true }),
            ),
            (
                "Cảm ơn Follow mới",
                "follow",
                0,
                "",
                5,
                "queue",
                json!({ "alert": true, "sound": "follow", "tts": "Cảm ơn {user} đã bấm theo dõi!", "fireworks": false, "challengeAdd": false }),
            ),
            (
                "Từ khóa !hype",
                "keyword",
                0,
                "!hype",
                4,
                "stack",
                json!({ "alert": false, "sound": "gift_small", "tts": "", "fireworks": true, "challengeAdd": false }),
            ),
        ];

        for (name, ttype, min_d, kw, cd, qm, acts) in seed_rules {
            tx.execute(
                "INSERT INTO automation_rules (user_id, name, trigger_type, min_diamonds, keyword, cooldown_sec, queue_mode, actions_json, enabled)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1)",
                params![user_id, name, ttype, min_d, kw, cd, qm, acts.to_string()],
            )
            .map_err(|e| e.to_string())?;
        }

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
            overlay_key,
            created_at,
        };
        let bundle = Self::load_bundle_conn(&conn, user_id)?;
        Ok((profile, bundle, raw_token))
    }

    pub fn login(
        &self,
        username: &str,
        password: &str,
    ) -> Result<(UserProfile, StudioBundle, String), String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        let row: Option<(i64, String, String, String, String, i64)> = conn
            .query_row(
                "SELECT id, username, display_name, password_hash, overlay_key, created_at
                 FROM users WHERE lower(username) = lower(?1)",
                params![username],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((user_id, db_user, display_name, hash_str, overlay_key, created_at)) = row else {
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

        let _ = conn.execute("DELETE FROM sessions WHERE expires_at < ?1", params![now]);
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)",
            params![token_hash, user_id, expires_at],
        )
        .map_err(|e| e.to_string())?;

        let profile = UserProfile {
            id: user_id,
            username: db_user,
            display_name,
            overlay_key,
            created_at,
        };
        let bundle = Self::load_bundle_conn(&conn, user_id)?;
        Ok((profile, bundle, raw_token))
    }

    pub fn authenticate(&self, raw_token: &str) -> Option<UserProfile> {
        if raw_token.trim().is_empty() {
            return None;
        }
        let token_hash = sha256_hex(raw_token.trim());
        let now = now_secs();
        let conn = self.conn.lock().ok()?;
        let row: (i64, String, String, String, i64) = conn
            .query_row(
                "SELECT u.id, u.username, u.display_name, u.overlay_key, u.created_at
                 FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.expires_at > ?2",
                params![token_hash, now],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .ok()??;
        Some(UserProfile {
            id: row.0,
            username: row.1,
            display_name: row.2,
            overlay_key: row.3,
            created_at: row.4,
        })
    }

    pub fn logout(&self, raw_token: &str) {
        if raw_token.trim().is_empty() {
            return;
        }
        let token_hash = sha256_hex(raw_token.trim());
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM sessions WHERE token_hash = ?1", params![token_hash]);
        }
    }

    pub fn get_bundle(&self, user_id: i64) -> Result<StudioBundle, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        Self::load_bundle_conn(&conn, user_id)
    }

    pub fn get_bundle_by_overlay_key(&self, key: &str) -> Option<StudioBundle> {
        let conn = self.conn.lock().ok()?;
        let user_id: i64 = conn
            .query_row(
                "SELECT id FROM users WHERE overlay_key = ?1",
                params![key.trim()],
                |r| r.get(0),
            )
            .optional()
            .ok()??;
        Self::load_bundle_conn(&conn, user_id).ok()
    }

    pub fn save_vault(
        &self,
        user_id: i64,
        default_tiktok: &str,
        session_id_plain: Option<&str>,
    ) -> Result<VaultInfo, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        if let Some(sid) = session_id_plain {
            let enc = encrypt_secret(&self.vault_key, sid.trim())?;
            let health = if sid.trim().is_empty() { "unknown" } else { "saved" };
            conn.execute(
                "UPDATE user_vault SET default_tiktok_username = ?1, sessionid_enc = ?2, session_health = ?3 WHERE user_id = ?4",
                params![default_tiktok, enc, health, user_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE user_vault SET default_tiktok_username = ?1 WHERE user_id = ?2",
                params![default_tiktok, user_id],
            )
            .map_err(|e| e.to_string())?;
        }
        Self::query_vault(&conn, user_id)
    }

    pub fn update_vault_health(&self, user_id: i64, health: &str) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE user_vault SET session_health = ?1, last_checked_at = ?2 WHERE user_id = ?3",
                params![health, now_secs(), user_id],
            );
        }
    }

    pub fn get_decrypted_session_id(&self, user_id: i64) -> Option<String> {
        let conn = self.conn.lock().ok()?;
        let enc: String = conn
            .query_row(
                "SELECT sessionid_enc FROM user_vault WHERE user_id = ?1",
                params![user_id],
                |r| r.get(0),
            )
            .optional()
            .ok()??;
        let plain = decrypt_secret(&self.vault_key, &enc).ok()?;
        if plain.trim().is_empty() {
            None
        } else {
            Some(plain)
        }
    }

    pub fn create_scene(
        &self,
        user_id: i64,
        name: &str,
        hotkey: &str,
        transition: &str,
        bg_mode: &str,
        theme: &str,
        layers: &serde_json::Value,
    ) -> Result<Vec<SceneRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        let next_order: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM scenes WHERE user_id = ?1",
                params![user_id],
                |r| r.get(0),
            )
            .unwrap_or(1);
        conn.execute(
            "INSERT INTO scenes (user_id, name, hotkey, transition, bg_mode, theme, layers_json, is_active, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
            params![user_id, name, hotkey, transition, bg_mode, theme, layers.to_string(), next_order],
        )
        .map_err(|e| e.to_string())?;
        Self::query_scenes(&conn, user_id)
    }

    pub fn update_scene(
        &self,
        user_id: i64,
        scene_id: i64,
        name: &str,
        hotkey: &str,
        transition: &str,
        bg_mode: &str,
        theme: &str,
        performance_guard: bool,
        chroma_key: bool,
        layers: &serde_json::Value,
    ) -> Result<Vec<SceneRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        conn.execute(
            "UPDATE scenes SET name = ?1, hotkey = ?2, transition = ?3, bg_mode = ?4, theme = ?5,
             performance_guard = ?6, chroma_key = ?7, layers_json = ?8
             WHERE id = ?9 AND user_id = ?10",
            params![
                name,
                hotkey,
                transition,
                bg_mode,
                theme,
                if performance_guard { 1 } else { 0 },
                if chroma_key { 1 } else { 0 },
                layers.to_string(),
                scene_id,
                user_id
            ],
        )
        .map_err(|e| e.to_string())?;
        Self::query_scenes(&conn, user_id)
    }

    pub fn activate_scene(&self, user_id: i64, scene_id: i64) -> Result<Vec<SceneRecord>, String> {
        let mut conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("UPDATE scenes SET is_active = 0 WHERE user_id = ?1", params![user_id])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE scenes SET is_active = 1 WHERE id = ?1 AND user_id = ?2",
            params![scene_id, user_id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Self::query_scenes(&conn, user_id)
    }

    pub fn delete_scene(&self, user_id: i64, scene_id: i64) -> Result<Vec<SceneRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM scenes WHERE user_id = ?1", params![user_id], |r| r.get(0))
            .unwrap_or(1);
        if count <= 1 {
            return Err("Phải giữ ít nhất 1 Cảnh".to_string());
        }
        conn.execute("DELETE FROM scenes WHERE id = ?1 AND user_id = ?2", params![scene_id, user_id])
            .map_err(|e| e.to_string())?;
        let has_active: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM scenes WHERE user_id = ?1 AND is_active = 1",
                params![user_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if has_active == 0 {
            let _ = conn.execute(
                "UPDATE scenes SET is_active = 1 WHERE id = (SELECT id FROM scenes WHERE user_id = ?1 ORDER BY sort_order ASC LIMIT 1)",
                params![user_id],
            );
        }
        Self::query_scenes(&conn, user_id)
    }

    pub fn upsert_rule(
        &self,
        user_id: i64,
        rule_id: Option<i64>,
        name: &str,
        trigger_type: &str,
        min_diamonds: i64,
        keyword: &str,
        cooldown_sec: i64,
        queue_mode: &str,
        actions: &serde_json::Value,
        enabled: bool,
    ) -> Result<Vec<RuleRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        if let Some(id) = rule_id {
            conn.execute(
                "UPDATE automation_rules SET name = ?1, trigger_type = ?2, min_diamonds = ?3, keyword = ?4,
                 cooldown_sec = ?5, queue_mode = ?6, actions_json = ?7, enabled = ?8
                 WHERE id = ?9 AND user_id = ?10",
                params![
                    name,
                    trigger_type,
                    min_diamonds,
                    keyword,
                    cooldown_sec,
                    queue_mode,
                    actions.to_string(),
                    if enabled { 1 } else { 0 },
                    id,
                    user_id
                ],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "INSERT INTO automation_rules (user_id, name, trigger_type, min_diamonds, keyword, cooldown_sec, queue_mode, actions_json, enabled)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    user_id,
                    name,
                    trigger_type,
                    min_diamonds,
                    keyword,
                    cooldown_sec,
                    queue_mode,
                    actions.to_string(),
                    if enabled { 1 } else { 0 }
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        Self::query_rules(&conn, user_id)
    }

    pub fn delete_rule(&self, user_id: i64, rule_id: i64) -> Result<Vec<RuleRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        conn.execute(
            "DELETE FROM automation_rules WHERE id = ?1 AND user_id = ?2",
            params![rule_id, user_id],
        )
        .map_err(|e| e.to_string())?;
        Self::query_rules(&conn, user_id)
    }

    pub fn increment_rule_count(&self, rule_id: i64) -> i64 {
        let Ok(conn) = self.conn.lock() else {
            return 0;
        };
        let _ = conn.execute(
            "UPDATE automation_rules SET trigger_count = trigger_count + 1 WHERE id = ?1",
            params![rule_id],
        );
        conn.query_row(
            "SELECT trigger_count FROM automation_rules WHERE id = ?1",
            params![rule_id],
            |r| r.get(0),
        )
        .unwrap_or(0)
    }

    pub fn get_rules(&self, user_id: i64) -> Vec<RuleRecord> {
        self.conn
            .lock()
            .ok()
            .and_then(|c| Self::query_rules(&c, user_id).ok())
            .unwrap_or_default()
    }

    pub fn update_studio_configs(
        &self,
        user_id: i64,
        tts: Option<&serde_json::Value>,
        sounds: Option<&serde_json::Value>,
        games: Option<&serde_json::Value>,
    ) -> Result<StudioBundle, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock error".to_string())?;
        if let Some(v) = tts {
            conn.execute(
                "UPDATE studio_configs SET tts_json = ?1 WHERE user_id = ?2",
                params![v.to_string(), user_id],
            )
            .map_err(|e| e.to_string())?;
        }
        if let Some(v) = sounds {
            conn.execute(
                "UPDATE studio_configs SET sounds_json = ?1 WHERE user_id = ?2",
                params![v.to_string(), user_id],
            )
            .map_err(|e| e.to_string())?;
        }
        if let Some(v) = games {
            conn.execute(
                "UPDATE studio_configs SET games_json = ?1 WHERE user_id = ?2",
                params![v.to_string(), user_id],
            )
            .map_err(|e| e.to_string())?;
        }
        Self::load_bundle_conn(&conn, user_id)
    }

    fn load_bundle_conn(conn: &Connection, user_id: i64) -> Result<StudioBundle, String> {
        let vault = Self::query_vault(conn, user_id)?;
        let scenes = Self::query_scenes(conn, user_id)?;
        let rules = Self::query_rules(conn, user_id)?;
        let (tts_str, sounds_str, games_str): (String, String, String) = conn
            .query_row(
                "SELECT tts_json, sounds_json, games_json FROM studio_configs WHERE user_id = ?1",
                params![user_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(|e| e.to_string())?;

        Ok(StudioBundle {
            vault,
            scenes,
            rules,
            tts: serde_json::from_str(&tts_str).unwrap_or_else(|_| default_tts_json()),
            sounds: serde_json::from_str(&sounds_str).unwrap_or_else(|_| default_sounds_json()),
            games: serde_json::from_str(&games_str).unwrap_or_else(|_| default_games_json()),
        })
    }

    fn query_vault(conn: &Connection, user_id: i64) -> Result<VaultInfo, String> {
        conn.query_row(
            "SELECT default_tiktok_username, sessionid_enc, session_health, last_checked_at FROM user_vault WHERE user_id = ?1",
            params![user_id],
            |r| {
                let enc: String = r.get(1)?;
                Ok(VaultInfo {
                    default_tiktok_username: r.get(0)?,
                    has_session_id: !enc.trim().is_empty(),
                    session_health: r.get(2)?,
                    last_checked_at: r.get(3)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    fn query_scenes(conn: &Connection, user_id: i64) -> Result<Vec<SceneRecord>, String> {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, hotkey, transition, bg_mode, theme, performance_guard, chroma_key, layers_json, is_active, sort_order
                 FROM scenes WHERE user_id = ?1 ORDER BY sort_order ASC, id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![user_id], |r| {
                let lyr_str: String = r.get(8)?;
                Ok(SceneRecord {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    hotkey: r.get(2)?,
                    transition: r.get(3)?,
                    bg_mode: r.get(4)?,
                    theme: r.get(5)?,
                    performance_guard: r.get::<_, i64>(6)? != 0,
                    chroma_key: r.get::<_, i64>(7)? != 0,
                    layers: serde_json::from_str(&lyr_str).unwrap_or_else(|_| json!([])),
                    is_active: r.get::<_, i64>(9)? != 0,
                    sort_order: r.get(10)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(Result::ok).collect())
    }

    fn query_rules(conn: &Connection, user_id: i64) -> Result<Vec<RuleRecord>, String> {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, trigger_type, min_diamonds, keyword, cooldown_sec, queue_mode, actions_json, enabled, trigger_count
                 FROM automation_rules WHERE user_id = ?1 ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![user_id], |r| {
                let act_str: String = r.get(7)?;
                Ok(RuleRecord {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    trigger_type: r.get(2)?,
                    min_diamonds: r.get(3)?,
                    keyword: r.get(4)?,
                    cooldown_sec: r.get(5)?,
                    queue_mode: r.get(6)?,
                    actions: serde_json::from_str(&act_str).unwrap_or_else(|_| json!({})),
                    enabled: r.get::<_, i64>(8)? != 0,
                    trigger_count: r.get(9)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(Result::ok).collect())
    }
}

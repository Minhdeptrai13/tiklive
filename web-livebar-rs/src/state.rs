use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tokio::{
    sync::{broadcast, Mutex, RwLock},
    task::JoinHandle,
};

use crate::db::Database;

pub const MAX_EVENTS: usize = 80;
pub const SNAPSHOT_EVENTS: usize = 30;
pub const MAX_PULSE_BUCKETS: usize = 36; // 3 mins of 5s buckets

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub viewers: i64,
    pub peak_viewers: i64,
    pub chats: u64,
    pub gifts: u64,
    pub diamonds: i64,
    pub likes: i64,
    pub follows: u64,
    pub shares: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PulseBucket {
    pub ts: u64,
    pub chats: u64,
    pub likes: i64,
    pub diamonds: i64,
    pub spike: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserDto {
    pub id: String,
    pub unique_id: String,
    pub nickname: String,
    pub avatar: String,
    pub is_moderator: bool,
    pub is_subscriber: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopGifter {
    pub user: UserDto,
    pub diamonds: i64,
    pub count: u64,
    pub streak: i32,
}

#[derive(Clone, Debug, Serialize)]
pub struct GiftDtoWire {
    pub id: i64,
    pub name: String,
    pub image: String,
    #[serde(rename = "diamondCount")]
    pub diamond_count: i32,
    #[serde(rename = "repeatCount")]
    pub repeat_count: i32,
    pub streak: bool,
    #[serde(rename = "final")]
    pub is_final: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotPayload {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub status: String,
    pub is_demo: bool,
    pub username: Option<String>,
    pub message: String,
    pub room_id: Option<String>,
    pub started_at: Option<u64>,
    pub metrics: Metrics,
    pub top_gifters: Vec<TopGifter>,
    pub events: Vec<serde_json::Value>,
    pub pulse: Vec<PulseBucket>,
    pub clients: usize,
    pub uptime: u64,
}

pub struct LiveState {
    pub status: String, // idle | connecting | live | error
    pub is_demo: bool,
    pub username: Option<String>,
    pub message: String,
    pub room_id: Option<String>,
    pub started_at: Option<u64>,
    pub metrics: Metrics,
    pub top_gifters: HashMap<String, TopGifter>,
    pub events: VecDeque<serde_json::Value>,
    pub pulse: VecDeque<PulseBucket>,
    pub last_connect_at: Option<Instant>,
    pub active_task: Option<JoinHandle<()>>,
    pub ws_clients: usize,
    pub active_owner_id: Option<i64>,
}

impl LiveState {
    pub fn new() -> Self {
        Self {
            status: "idle".to_string(),
            is_demo: false,
            username: None,
            message: "Chưa kết nối".to_string(),
            room_id: None,
            started_at: None,
            metrics: Metrics::default(),
            top_gifters: HashMap::new(),
            events: VecDeque::with_capacity(MAX_EVENTS),
            pulse: VecDeque::with_capacity(MAX_PULSE_BUCKETS),
            last_connect_at: None,
            active_task: None,
            ws_clients: 0,
            active_owner_id: None,
        }
    }

    pub fn reset_session(&mut self) {
        self.metrics = Metrics::default();
        self.room_id = None;
        self.started_at = None;
        self.top_gifters.clear();
        self.events.clear();
        self.pulse.clear();
    }

    pub fn push_event(&mut self, ev: serde_json::Value) {
        if self.events.len() >= MAX_EVENTS {
            self.events.pop_front();
        }
        self.events.push_back(ev);
    }

    pub fn record_pulse(&mut self, chats: u64, likes: i64, diamonds: i64, spike: Option<String>) {
        let now = now_ms();
        let bucket_ts = (now / 5000) * 5000;
        if let Some(last) = self.pulse.back_mut() {
            if last.ts == bucket_ts {
                last.chats += chats;
                last.likes += likes;
                last.diamonds += diamonds;
                if spike.is_some() {
                    last.spike = spike;
                }
                return;
            }
        }
        if self.pulse.len() >= MAX_PULSE_BUCKETS {
            self.pulse.pop_front();
        }
        self.pulse.push_back(PulseBucket {
            ts: bucket_ts,
            chats,
            likes,
            diamonds,
            spike,
        });
    }

    pub fn sorted_top_gifters(&self, limit: usize) -> Vec<TopGifter> {
        let mut list: Vec<TopGifter> = self.top_gifters.values().cloned().collect();
        list.sort_by(|a, b| b.diamonds.cmp(&a.diamonds));
        list.truncate(limit);
        list
    }

    pub fn snapshot(&self, uptime: u64) -> SnapshotPayload {
        let len = self.events.len();
        let skip = len.saturating_sub(SNAPSHOT_EVENTS);
        let recent: Vec<serde_json::Value> = self.events.iter().skip(skip).cloned().collect();
        SnapshotPayload {
            kind: "snapshot",
            status: self.status.clone(),
            is_demo: self.is_demo,
            username: self.username.clone(),
            message: self.message.clone(),
            room_id: self.room_id.clone(),
            started_at: self.started_at,
            metrics: self.metrics.clone(),
            top_gifters: self.sorted_top_gifters(5),
            events: recent,
            pulse: self.pulse.iter().cloned().collect(),
            clients: self.ws_clients,
            uptime,
        }
    }
}

pub struct AppState {
    pub db: Database,
    pub live: RwLock<LiveState>,
    pub connect_lock: Mutex<()>,
    pub rule_cooldowns: Mutex<HashMap<i64, Instant>>,
    pub tx: broadcast::Sender<String>,
    pub started_at: Instant,
    pub public_dir: PathBuf,
    pub frames_dir: PathBuf,
}

impl AppState {
    pub fn uptime_secs(&self) -> u64 {
        self.started_at.elapsed().as_secs()
    }

    pub fn broadcast_json(&self, val: &serde_json::Value) {
        if let Ok(s) = serde_json::to_string(val) {
            let _ = self.tx.send(s);
        }
    }

    pub fn set_status(&self, st: &mut LiveState, status: &str, message: impl Into<String>) {
        let msg = message.into();
        st.status = status.to_string();
        st.message = msg;
        self.broadcast_json(&serde_json::json!({
            "type": "status",
            "status": st.status,
            "isDemo": st.is_demo,
            "message": st.message,
            "username": st.username,
            "startedAt": st.started_at,
        }));
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn clean(input: &str, max: usize) -> String {
    input
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

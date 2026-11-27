use std::{
    collections::{HashMap, VecDeque},
    env,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{header, HeaderValue, StatusCode},
    response::{Html, IntoResponse, Json},
    routing::{get, post},
    Router,
};
use futures_util::{SinkExt, StreamExt};
use piratetok_live_rs::{
    structs::{
        proto::{messages::WebcastGiftMessage, user::UserIdentity},
        TikTokLiveEvent,
    },
    TikTokLive,
};
use serde::{Deserialize, Serialize};
use tokio::{
    sync::{broadcast, Mutex, RwLock},
    task::JoinHandle,
};
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
};

const MAX_EVENTS: usize = 60;
const SNAPSHOT_EVENTS: usize = 20;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Metrics {
    viewers: i64,
    chats: u64,
    gifts: u64,
    diamonds: i64,
    likes: i64,
    follows: u64,
    shares: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UserDto {
    id: String,
    unique_id: String,
    nickname: String,
    avatar: String,
    is_moderator: bool,
    is_subscriber: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TopGifter {
    user: UserDto,
    diamonds: i64,
    count: u64,
}

#[derive(Clone, Debug, Serialize)]
struct GiftDtoWire {
    id: i64,
    name: String,
    image: String,
    #[serde(rename = "diamondCount")]
    diamond_count: i32,
    #[serde(rename = "repeatCount")]
    repeat_count: i32,
    streak: bool,
    #[serde(rename = "final")]
    is_final: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotPayload {
    #[serde(rename = "type")]
    kind: &'static str,
    status: String,
    username: Option<String>,
    message: String,
    room_id: Option<String>,
    title: Option<String>,
    started_at: Option<u64>,
    metrics: Metrics,
    top_gifters: Vec<TopGifter>,
    events: Vec<serde_json::Value>,
    clients: usize,
    uptime: u64,
}

struct LiveState {
    status: String,
    username: Option<String>,
    message: String,
    room_id: Option<String>,
    title: Option<String>,
    started_at: Option<u64>,
    metrics: Metrics,
    top_gifters: HashMap<String, TopGifter>,
    events: VecDeque<serde_json::Value>,
    last_connect_at: Option<Instant>,
    active_task: Option<JoinHandle<()>>,
    ws_clients: usize,
}

impl LiveState {
    fn new() -> Self {
        Self {
            status: "idle".to_string(),
            username: None,
            message: "Chưa kết nối".to_string(),
            room_id: None,
            title: None,
            started_at: None,
            metrics: Metrics::default(),
            top_gifters: HashMap::new(),
            events: VecDeque::with_capacity(MAX_EVENTS),
            last_connect_at: None,
            active_task: None,
            ws_clients: 0,
        }
    }

    fn reset_session(&mut self) {
        self.metrics = Metrics::default();
        self.room_id = None;
        self.title = None;
        self.started_at = None;
        self.top_gifters.clear();
        self.events.clear();
    }

    fn push_event(&mut self, ev: serde_json::Value) {
        if self.events.len() >= MAX_EVENTS {
            self.events.pop_front();
        }
        self.events.push_back(ev);
    }

    fn sorted_top_gifters(&self, limit: usize) -> Vec<TopGifter> {
        let mut list: Vec<TopGifter> = self.top_gifters.values().cloned().collect();
        list.sort_by(|a, b| b.diamonds.cmp(&a.diamonds));
        list.truncate(limit);
        list
    }

    fn snapshot(&self, uptime: u64) -> SnapshotPayload {
        let len = self.events.len();
        let skip = len.saturating_sub(SNAPSHOT_EVENTS);
        let recent: Vec<serde_json::Value> = self.events.iter().skip(skip).cloned().collect();
        SnapshotPayload {
            kind: "snapshot",
            status: self.status.clone(),
            username: self.username.clone(),
            message: self.message.clone(),
            room_id: self.room_id.clone(),
            title: self.title.clone(),
            started_at: self.started_at,
            metrics: self.metrics.clone(),
            top_gifters: self.sorted_top_gifters(5),
            events: recent,
            clients: self.ws_clients,
            uptime,
        }
    }
}

struct AppState {
    live: RwLock<LiveState>,
    connect_lock: Mutex<()>,
    tx: broadcast::Sender<String>,
    started_at: Instant,
    public_dir: PathBuf,
    frames_dir: PathBuf,
}

impl AppState {
    fn uptime_secs(&self) -> u64 {
        self.started_at.elapsed().as_secs()
    }

    fn broadcast_json(&self, val: &serde_json::Value) {
        if let Ok(s) = serde_json::to_string(val) {
            let _ = self.tx.send(s);
        }
    }

    fn set_status(&self, st: &mut LiveState, status: &str, message: impl Into<String>) {
        let msg = message.into();
        st.status = status.to_string();
        st.message = msg.clone();
        self.broadcast_json(&serde_json::json!({
            "type": "status",
            "status": st.status,
            "message": st.message,
            "username": st.username,
        }));
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn clean(input: &str, max: usize) -> String {
    input
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

fn is_valid_username(u: &str) -> bool {
    let len = u.len();
    (2..=40).contains(&len)
        && u.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
}

fn user_of(user: Option<&UserIdentity>) -> UserDto {
    let Some(u) = user else {
        return UserDto {
            id: String::new(),
            unique_id: String::new(),
            nickname: String::new(),
            avatar: String::new(),
            is_moderator: false,
            is_subscriber: false,
        };
    };

    let avatar = u
        .avatar_thumb
        .as_ref()
        .and_then(|img| img.url_list.first())
        .map(|s| clean(s, 400))
        .unwrap_or_default();

    let is_moderator = u
        .user_attr
        .as_ref()
        .map(|a| a.is_admin)
        .unwrap_or(false);

    let is_subscriber = u
        .subscribe_info
        .as_ref()
        .map(|s| s.is_subscribe)
        .unwrap_or(false);

    let unique_id = clean(&u.unique_id, 60);
    let nickname = if u.nickname.trim().is_empty() {
        unique_id.clone()
    } else {
        clean(&u.nickname, 60)
    };

    UserDto {
        id: u.user_id.to_string(),
        unique_id,
        nickname,
        avatar,
        is_moderator,
        is_subscriber,
    }
}

fn resolve_frames_dir() -> PathBuf {
    let candidates = [
        PathBuf::from("LiveAssets/DJ_GIF"),
        PathBuf::from("../LiveAssets/DJ_GIF"),
        PathBuf::from("../tiktok-live-bar/LiveAssets/DJ_GIF"),
        PathBuf::from("../../tiktok-live-bar/LiveAssets/DJ_GIF"),
    ];
    for c in candidates {
        if c.is_dir() {
            return c;
        }
    }
    PathBuf::from("../tiktok-live-bar/LiveAssets/DJ_GIF")
}

async fn disconnect_internal(state: &Arc<AppState>, silent: bool) {
    let mut st = state.live.write().await;
    if let Some(handle) = st.active_task.take() {
        handle.abort();
    }
    if !silent {
        state.set_status(&mut st, "idle", "Đã ngắt kết nối");
    }
}

async fn start_connect(state: Arc<AppState>, raw_username: String) -> Result<String, String> {
    let _guard = state.connect_lock.lock().await;

    let username = clean(&raw_username, 60).trim_start_matches('@').to_string();
    if username.is_empty() {
        return Err("Thiếu username TikTok".to_string());
    }
    if !is_valid_username(&username) {
        return Err("Username không hợp lệ".to_string());
    }

    {
        let mut st = state.live.write().await;
        if let Some(last) = st.last_connect_at {
            if last.elapsed() < Duration::from_secs(5) {
                return Err("Vui lòng chờ vài giây rồi thử lại".to_string());
            }
        }
        st.last_connect_at = Some(Instant::now());
        if let Some(handle) = st.active_task.take() {
            handle.abort();
        }
        st.reset_session();
        st.username = Some(username.clone());
        state.set_status(&mut st, "connecting", format!("Đang kết nối tới @{username} ..."));
    }

    let mut builder = TikTokLive::builder(&username)
        .timeout(Duration::from_secs(15))
        .max_retries(5);

    if let Ok(session_id) = env::var("TIKTOK_SESSIONID") {
        let sid = session_id.trim();
        if !sid.is_empty() {
            builder = builder.cookies(format!("sessionid={sid}"));
        }
    }

    let mut stream = match builder.connect().await {
        Ok(s) => s,
        Err(err) => {
            let msg = clean(&err.to_string(), 200);
            let mut st = state.live.write().await;
            state.set_status(&mut st, "error", msg.clone());
            return Err(msg);
        }
    };

    let state_clone = Arc::clone(&state);
    let user_clone = username.clone();
    let handle = tokio::spawn(async move {
        while let Ok(event) = stream.next_event().await {
            handle_tiktok_event(&state_clone, &user_clone, event).await;
        }
        let mut st = state_clone.live.write().await;
        if st.status == "live" {
            state_clone.set_status(&mut st, "idle", "Mất kết nối tới TikTok");
        }
    });

    let mut st = state.live.write().await;
    st.active_task = Some(handle);

    Ok(username)
}

async fn handle_tiktok_event(state: &Arc<AppState>, username: &str, event: TikTokLiveEvent) {
    match event {
        TikTokLiveEvent::Connected { room_id } => {
            let mut st = state.live.write().await;
            st.room_id = Some(clean(&room_id, 40));
            st.started_at = Some(now_ms());
            state.set_status(&mut st, "live", format!("Đang LIVE — @{username}"));
            let snap = st.snapshot(state.uptime_secs());
            if let Ok(val) = serde_json::to_value(snap) {
                state.broadcast_json(&val);
            }
        }
        TikTokLiveEvent::Reconnecting { attempt, max_retries, .. } => {
            let mut st = state.live.write().await;
            state.set_status(
                &mut st,
                "connecting",
                format!("Đang kết nối lại @{username} ({attempt}/{max_retries})..."),
            );
        }
        TikTokLiveEvent::RoomUserSeq(seq) => {
            let mut st = state.live.write().await;
            if seq.viewer_count > 0 {
                st.metrics.viewers = seq.viewer_count;
            }
            state.broadcast_json(&serde_json::json!({
                "type": "metrics",
                "metrics": st.metrics,
            }));
        }
        TikTokLiveEvent::Member(member) => {
            let mut st = state.live.write().await;
            if member.member_count > 0 {
                st.metrics.viewers = i64::from(member.member_count);
            }
            let u = user_of(member.user.as_ref());
            state.broadcast_json(&serde_json::json!({
                "type": "member",
                "user": u,
                "viewerCount": st.metrics.viewers,
            }));
            state.broadcast_json(&serde_json::json!({
                "type": "metrics",
                "metrics": st.metrics,
            }));
        }
        TikTokLiveEvent::Chat(chat) => {
            let mut st = state.live.write().await;
            st.metrics.chats += 1;
            let ev = serde_json::json!({
                "type": "chat",
                "user": user_of(chat.user.as_ref()),
                "comment": clean(&chat.comment, 300),
                "ts": now_ms(),
            });
            st.push_event(ev.clone());
            state.broadcast_json(&ev);
            state.broadcast_json(&serde_json::json!({
                "type": "metrics",
                "metrics": st.metrics,
            }));
        }
        TikTokLiveEvent::Gift(gift) => {
            handle_gift_event(state, gift).await;
        }
        TikTokLiveEvent::Like(like) => {
            let mut st = state.live.write().await;
            let count = i64::from(like.like_count.max(1));
            st.metrics.likes += count;
            let total = st.metrics.likes;
            state.broadcast_json(&serde_json::json!({
                "type": "like",
                "user": user_of(like.user.as_ref()),
                "count": count,
                "total": total,
            }));
            state.broadcast_json(&serde_json::json!({
                "type": "metrics",
                "metrics": st.metrics,
            }));
        }
        TikTokLiveEvent::Follow(social) => {
            let mut st = state.live.write().await;
            st.metrics.follows += 1;
            let ev = serde_json::json!({
                "type": "follow",
                "user": user_of(social.user.as_ref()),
                "ts": now_ms(),
            });
            st.push_event(ev.clone());
            state.broadcast_json(&ev);
            state.broadcast_json(&serde_json::json!({
                "type": "metrics",
                "metrics": st.metrics,
            }));
        }
        TikTokLiveEvent::Share(social) => {
            let mut st = state.live.write().await;
            st.metrics.shares += 1;
            let ev = serde_json::json!({
                "type": "share",
                "user": user_of(social.user.as_ref()),
                "ts": now_ms(),
            });
            st.push_event(ev.clone());
            state.broadcast_json(&ev);
            state.broadcast_json(&serde_json::json!({
                "type": "metrics",
                "metrics": st.metrics,
            }));
        }
        TikTokLiveEvent::LiveEnded(_) => {
            let mut st = state.live.write().await;
            state.set_status(&mut st, "idle", "Live đã kết thúc");
        }
        TikTokLiveEvent::Disconnected => {
            let mut st = state.live.write().await;
            if st.status == "live" {
                state.set_status(&mut st, "idle", "Mất kết nối tới TikTok");
            }
        }
        _ => {}
    }
}

async fn handle_gift_event(state: &Arc<AppState>, gift: WebcastGiftMessage) {
    let Some(details) = gift.gift_details.as_ref() else {
        return;
    };

    let repeat = gift.repeat_count.max(1);
    let is_streak = details.gift_type == 1 || details.combo;
    let finalize = !is_streak || gift.repeat_end == 1;
    let diamonds = i64::from(details.diamond_count.max(0)) * i64::from(repeat);
    let user = user_of(gift.user.as_ref());

    let gift_image = details
        .gift_image
        .as_ref()
        .or(details.icon.as_ref())
        .and_then(|img| img.url_list.first())
        .map(|s| clean(s, 400))
        .unwrap_or_default();

    let mut st = state.live.write().await;
    if finalize {
        st.metrics.gifts += 1;
        st.metrics.diamonds += diamonds;

        let key = if !user.unique_id.is_empty() {
            user.unique_id.clone()
        } else if !user.id.is_empty() {
            user.id.clone()
        } else {
            "unknown".to_string()
        };

        let entry = st.top_gifters.entry(key).or_insert_with(|| TopGifter {
            user: user.clone(),
            diamonds: 0,
            count: 0,
        });
        entry.user = user.clone();
        entry.diamonds += diamonds;
        entry.count += 1;
    }

    let gift_wire = GiftDtoWire {
        id: if details.id > 0 { details.id } else { i64::from(gift.gift_id) },
        name: clean(&details.gift_name, 60),
        image: gift_image,
        diamond_count: details.diamond_count.max(0),
        repeat_count: repeat,
        streak: is_streak,
        is_final: finalize,
    };

    let ev = serde_json::json!({
        "type": "gift",
        "user": user,
        "gift": gift_wire,
        "ts": now_ms(),
    });

    st.push_event(ev.clone());
    state.broadcast_json(&ev);
    state.broadcast_json(&serde_json::json!({
        "type": "metrics",
        "metrics": st.metrics,
    }));
    state.broadcast_json(&serde_json::json!({
        "type": "top_gifters",
        "topGifters": st.sorted_top_gifters(5),
    }));
}

/* ── HTTP Handlers ────────────────────────────────────────────────────────── */

async fn api_health(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let st = state.live.read().await;
    Json(serde_json::json!({
        "ok": true,
        "status": st.status,
        "uptime": state.uptime_secs(),
        "engine": "rust-axum",
    }))
}

async fn api_state(State(state): State<Arc<AppState>>) -> Json<SnapshotPayload> {
    let st = state.live.read().await;
    Json(st.snapshot(state.uptime_secs()))
}

#[derive(Deserialize)]
struct ConnectReq {
    username: Option<String>,
}

async fn api_connect(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ConnectReq>,
) -> impl IntoResponse {
    let raw = body.username.unwrap_or_default();
    match start_connect(state, raw).await {
        Ok(username) => (
            StatusCode::OK,
            Json(serde_json::json!({ "ok": true, "username": username })),
        ),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": err })),
        ),
    }
}

async fn api_disconnect(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    disconnect_internal(&state, false).await;
    Json(serde_json::json!({ "ok": true }))
}

async fn api_demo(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let _guard = state.connect_lock.lock().await;
    {
        let mut st = state.live.write().await;
        if let Some(handle) = st.active_task.take() {
            handle.abort();
        }
        st.reset_session();
        st.username = Some("demo_livebar".to_string());
        st.room_id = Some("999999999".to_string());
        st.started_at = Some(now_ms());
        st.metrics.viewers = 128;
        state.set_status(&mut st, "live", "Đang chạy DEMO — @demo_livebar");
        let snap = st.snapshot(state.uptime_secs());
        if let Ok(val) = serde_json::to_value(snap) {
            state.broadcast_json(&val);
        }
    }

    let st_clone = Arc::clone(&state);
    let handle = tokio::spawn(async move {
        let demo_users = [
            ("minh_dj", "Minh DJ"),
            ("linh_kute", "Linh Kute"),
            ("tuan_vip", "Tuấn VIP"),
            ("hoa_hong", "Hoa Hồng"),
        ];
        let demo_chats = [
            "Nhạc cháy quá DJ ơi!!",
            "Quẩy lên anh em ơi 🔥",
            "Xin chào cả nhà đang xem live!",
            "Bài này hay vãi luôn 😍",
        ];
        let demo_gifts = [
            (5655, "Rose", 1),
            (5269, "TikTok", 5),
            (5879, "Doughnut", 30),
            (7122, "Galaxy", 1000),
        ];

        let mut tick: usize = 0;
        loop {
            tokio::time::sleep(Duration::from_millis(1400)).await;
            let (uid, nick) = demo_users[tick % demo_users.len()];
            let user = serde_json::json!({
                "id": (1000 + (tick % 4)).to_string(),
                "uniqueId": uid,
                "nickname": nick,
                "avatar": "",
                "isModerator": tick % 4 == 0,
                "isSubscriber": tick % 2 == 0,
            });

            if tick % 3 == 0 {
                let (gid, gname, gdim) = demo_gifts[(tick / 3) % demo_gifts.len()];
                let mut st = st_clone.live.write().await;
                st.metrics.gifts += 1;
                st.metrics.diamonds += gdim;
                st.metrics.viewers = 120 + ((tick as i64 * 7) % 45);
                let entry = st.top_gifters.entry(uid.to_string()).or_insert_with(|| TopGifter {
                    user: UserDto {
                        id: (1000 + (tick % 4)).to_string(),
                        unique_id: uid.to_string(),
                        nickname: nick.to_string(),
                        avatar: String::new(),
                        is_moderator: tick % 4 == 0,
                        is_subscriber: tick % 2 == 0,
                    },
                    diamonds: 0,
                    count: 0,
                });
                entry.diamonds += gdim;
                entry.count += 1;

                let ev = serde_json::json!({
                    "type": "gift",
                    "user": user,
                    "gift": {
                        "id": gid,
                        "name": gname,
                        "image": "",
                        "diamondCount": gdim,
                        "repeatCount": 1,
                        "streak": false,
                        "final": true,
                    },
                    "ts": now_ms(),
                });
                st.push_event(ev.clone());
                st_clone.broadcast_json(&ev);
                st_clone.broadcast_json(&serde_json::json!({ "type": "metrics", "metrics": st.metrics }));
                st_clone.broadcast_json(&serde_json::json!({ "type": "top_gifters", "topGifters": st.sorted_top_gifters(5) }));
            } else if tick % 3 == 1 {
                let mut st = st_clone.live.write().await;
                st.metrics.chats += 1;
                let ev = serde_json::json!({
                    "type": "chat",
                    "user": user,
                    "comment": demo_chats[tick % demo_chats.len()],
                    "ts": now_ms(),
                });
                st.push_event(ev.clone());
                st_clone.broadcast_json(&ev);
                st_clone.broadcast_json(&serde_json::json!({ "type": "metrics", "metrics": st.metrics }));
            } else {
                let mut st = st_clone.live.write().await;
                st.metrics.likes += 15;
                let total = st.metrics.likes;
                st_clone.broadcast_json(&serde_json::json!({ "type": "like", "user": user, "count": 15, "total": total }));
                st_clone.broadcast_json(&serde_json::json!({ "type": "metrics", "metrics": st.metrics }));
            }

            tick = tick.wrapping_add(1);
        }
    });

    let mut st = state.live.write().await;
    st.active_task = Some(handle);
    Json(serde_json::json!({ "ok": true, "demo": true }))
}

#[derive(Deserialize)]
struct TriggerReq {
    kind: Option<String>,
}

async fn api_demo_trigger(
    State(state): State<Arc<AppState>>,
    Json(body): Json<TriggerReq>,
) -> Json<serde_json::Value> {
    let kind = body.kind.unwrap_or_else(|| "gift".to_string());
    let user = serde_json::json!({
        "id": "8888",
        "uniqueId": "tester_pro",
        "nickname": "Tester Pro",
        "avatar": "",
        "isModerator": true,
        "isSubscriber": true,
    });

    let mut st = state.live.write().await;
    match kind.as_str() {
        "chat" => {
            st.metrics.chats += 1;
            let ev = serde_json::json!({
                "type": "chat",
                "user": user,
                "comment": "Test chat từ Control Panel 🔥",
                "ts": now_ms(),
            });
            st.push_event(ev.clone());
            state.broadcast_json(&ev);
        }
        "like" => {
            st.metrics.likes += 20;
            let total = st.metrics.likes;
            state.broadcast_json(&serde_json::json!({
                "type": "like",
                "user": user,
                "count": 20,
                "total": total,
            }));
        }
        "follow" => {
            st.metrics.follows += 1;
            let ev = serde_json::json!({
                "type": "follow",
                "user": user,
                "ts": now_ms(),
            });
            st.push_event(ev.clone());
            state.broadcast_json(&ev);
        }
        _ => {
            st.metrics.gifts += 1;
            st.metrics.diamonds += 100;
            let entry = st.top_gifters.entry("tester_pro".to_string()).or_insert_with(|| TopGifter {
                user: UserDto {
                    id: "8888".to_string(),
                    unique_id: "tester_pro".to_string(),
                    nickname: "Tester Pro".to_string(),
                    avatar: String::new(),
                    is_moderator: true,
                    is_subscriber: true,
                },
                diamonds: 0,
                count: 0,
            });
            entry.diamonds += 100;
            entry.count += 1;

            let ev = serde_json::json!({
                "type": "gift",
                "user": user,
                "gift": {
                    "id": 7001,
                    "name": "Perfume",
                    "image": "",
                    "diamondCount": 100,
                    "repeatCount": 1,
                    "streak": false,
                    "final": true,
                },
                "ts": now_ms(),
            });
            st.push_event(ev.clone());
            state.broadcast_json(&ev);
            state.broadcast_json(&serde_json::json!({
                "type": "top_gifters",
                "topGifters": st.sorted_top_gifters(5),
            }));
        }
    }
    state.broadcast_json(&serde_json::json!({
        "type": "metrics",
        "metrics": st.metrics,
    }));
    Json(serde_json::json!({ "ok": true, "kind": kind }))
}

async fn api_frames(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let dir = state.frames_dir.clone();
    let frames = tokio::task::spawn_blocking(move || read_frames(&dir))
        .await
        .unwrap_or_default();
    Json(serde_json::json!({ "frames": frames }))
}

fn read_frames(dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| {
            let lower = name.to_ascii_lowercase();
            lower.starts_with("frame_")
                && lower.ends_with(".png")
                && lower[6..lower.len() - 4].chars().all(|c| c.is_ascii_digit())
        })
        .collect();
    names.sort();
    names.into_iter().map(|f| format!("/frames/{f}")).collect()
}

async fn serve_html(path: PathBuf) -> impl IntoResponse {
    match tokio::fs::read_to_string(path).await {
        Ok(html) => (StatusCode::OK, Html(html)).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}

async fn root_handler(
    ws: Result<WebSocketUpgrade, axum::extract::ws::rejection::WebSocketUpgradeRejection>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if let Ok(ws) = ws {
        let rx = state.tx.subscribe();
        return ws
            .max_message_size(16 * 1024)
            .on_upgrade(move |socket| handle_ws(socket, state, rx))
            .into_response();
    }
    serve_html(state.public_dir.join("index.html")).await.into_response()
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let rx = state.tx.subscribe();
    ws.max_message_size(16 * 1024)
        .on_upgrade(move |socket| handle_ws(socket, state, rx))
}

async fn handle_ws(
    socket: WebSocket,
    state: Arc<AppState>,
    mut rx: broadcast::Receiver<String>,
) {
    let (mut sender, mut receiver) = socket.split();

    let snap_str = {
        let mut st = state.live.write().await;
        st.ws_clients += 1;
        serde_json::to_string(&st.snapshot(state.uptime_secs())).ok()
    };

    if let Some(msg) = snap_str {
        if sender.send(Message::Text(msg.into())).await.is_err() {
            let mut st = state.live.write().await;
            st.ws_clients = st.ws_clients.saturating_sub(1);
            return;
        }
    }

    let mut ping_interval = tokio::time::interval(Duration::from_secs(30));

    loop {
        tokio::select! {
            res = rx.recv() => {
                match res {
                    Ok(txt) => {
                        if sender.send(Message::Text(txt.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            msg = receiver.next() => {
                match msg {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Ping(p))) => {
                        if sender.send(Message::Pong(p)).await.is_err() {
                            break;
                        }
                    }
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
            _ = ping_interval.tick() => {
                if sender.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
        }
    }

    let mut st = state.live.write().await;
    st.ws_clients = st.ws_clients.saturating_sub(1);
}

#[tokio::main]
async fn main() {
    let port: u16 = env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3000);

    let public_dir = PathBuf::from("public");
    let frames_dir = resolve_frames_dir();
    let (tx, _) = broadcast::channel::<String>(512);

    let state = Arc::new(AppState {
        live: RwLock::new(LiveState::new()),
        connect_lock: Mutex::new(()),
        tx,
        started_at: Instant::now(),
        public_dir: public_dir.clone(),
        frames_dir: frames_dir.clone(),
    });

    if let Ok(auto_user) = env::var("TIKTOK_USERNAME") {
        let u = auto_user.trim().to_string();
        if !u.is_empty() {
            let st = Arc::clone(&state);
            tokio::spawn(async move {
                if let Err(err) = start_connect(st, u).await {
                    eprintln!("[tiktok-livebar-rs] auto-connect lỗi: {err}");
                }
            });
        }
    }

    let index_path = public_dir.join("index.html");
    let overlay_path = public_dir.join("overlay.html");

    let app = Router::new()
        .route(
            "/",
            get(root_handler).head({
                let p = index_path.clone();
                move || serve_html(p.clone())
            }),
        )
        .route(
            "/overlay",
            get({
                let p = overlay_path;
                move || serve_html(p.clone())
            }),
        )
        .route("/ws", get(ws_handler))
        .route("/api/health", get(api_health))
        .route("/api/state", get(api_state))
        .route("/api/connect", post(api_connect))
        .route("/api/disconnect", post(api_disconnect))
        .route("/api/demo", post(api_demo))
        .route("/api/demo/trigger", post(api_demo_trigger))
        .route("/api/frames", get(api_frames))
        .nest_service("/frames", ServeDir::new(&frames_dir))
        .fallback_service(
            ServeDir::new(&public_dir).not_found_service(ServeFile::new(public_dir.join("index.html"))),
        )
        .layer(SetResponseHeaderLayer::overriding(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
        .with_state(state);

    if let Ok(self_url) = env::var("RENDER_EXTERNAL_URL").or_else(|_| env::var("SELF_URL")) {
        let base = self_url.trim().trim_end_matches('/').to_string();
        if !base.is_empty() {
            tokio::spawn(async move {
                let client = reqwest::Client::new();
                let mut interval = tokio::time::interval(Duration::from_secs(600));
                interval.tick().await;
                loop {
                    interval.tick().await;
                    let _ = client.get(format!("{base}/api/health")).send().await;
                }
            });
        }
    }

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("[tiktok-livebar-rs] đang chạy tại http://{addr}");
    println!("[tiktok-livebar-rs] frames dir: {}", frames_dir.display());

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("không bind được port");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server lỗi");
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

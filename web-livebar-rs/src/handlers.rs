use std::sync::Arc;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path as AxumPath, Query, State,
    },
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse, Json, Response},
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::broadcast;

use crate::{
    db::{default_layers_dj, UserProfile},
    state::{clean, now_ms, AppState, TopGifter, UserDto},
    tiktok::{check_sessionid_health, disconnect_internal, evaluate_rules, start_connect, start_demo_loop},
};

pub const SESSION_COOKIE: &str = "tiklive_sid";

fn is_valid_account_username(u: &str) -> bool {
    let len = u.len();
    (3..=30).contains(&len)
        && u.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
}

fn extract_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let part = part.trim();
        if let Some((k, v)) = part.split_once('=') {
            if k.trim() == name {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

fn auth_from_headers(state: &AppState, headers: &HeaderMap) -> Option<UserProfile> {
    let token = extract_cookie(headers, SESSION_COOKIE)?;
    state.db.authenticate(&token)
}

fn build_session_cookie(token: &str, max_age: i64) -> HeaderValue {
    let s = format!("{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}");
    HeaderValue::from_str(&s).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn json_error(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "ok": false, "error": msg.into() }))).into_response()
}

/* ── Auth ─────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterReq {
    username: String,
    display_name: Option<String>,
    password: String,
}

pub async fn api_register(State(state): State<Arc<AppState>>, Json(body): Json<RegisterReq>) -> Response {
    let username = clean(&body.username, 30);
    if !is_valid_account_username(&username) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Tên đăng nhập phải dài 3-30 ký tự (chữ, số, _, -, .)",
        );
    }
    if body.password.len() < 6 || body.password.len() > 128 {
        return json_error(StatusCode::BAD_REQUEST, "Mật khẩu phải từ 6 ký tự trở lên");
    }
    let display_name = body
        .display_name
        .as_deref()
        .map(|s| clean(s, 40))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| username.clone());

    match state.db.register(&username, &display_name, &body.password) {
        Ok((user, bundle, token)) => {
            let mut resp = (StatusCode::OK, Json(json!({ "ok": true, "user": user, "bundle": bundle }))).into_response();
            resp.headers_mut().insert(header::SET_COOKIE, build_session_cookie(&token, 2_592_000));
            resp
        }
        Err(err) => json_error(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
pub struct LoginReq {
    username: String,
    password: String,
}

pub async fn api_login(State(state): State<Arc<AppState>>, Json(body): Json<LoginReq>) -> Response {
    let username = clean(&body.username, 30);
    if username.is_empty() || body.password.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Vui lòng nhập đầy đủ thông tin");
    }
    match state.db.login(&username, &body.password) {
        Ok((user, bundle, token)) => {
            let mut resp = (StatusCode::OK, Json(json!({ "ok": true, "user": user, "bundle": bundle }))).into_response();
            resp.headers_mut().insert(header::SET_COOKIE, build_session_cookie(&token, 2_592_000));
            resp
        }
        Err(err) => json_error(StatusCode::UNAUTHORIZED, err),
    }
}

pub async fn api_logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    if let Some(token) = extract_cookie(&headers, SESSION_COOKIE) {
        state.db.logout(&token);
    }
    let mut resp = (StatusCode::OK, Json(json!({ "ok": true }))).into_response();
    resp.headers_mut().insert(header::SET_COOKIE, build_session_cookie("", 0));
    resp
}

pub async fn api_me(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Json<serde_json::Value> {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return Json(json!({ "authenticated": false }));
    };
    match state.db.get_bundle(user.id) {
        Ok(bundle) => Json(json!({ "authenticated": true, "user": user, "bundle": bundle })),
        Err(_) => Json(json!({ "authenticated": false })),
    }
}

/* ── Vault (TikTok Username + Encrypted SessionID) ────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultReq {
    default_tiktok_username: Option<String>,
    session_id: Option<String>,
}

pub async fn api_save_vault(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<VaultReq>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    let tiktok = body
        .default_tiktok_username
        .map(|s| clean(&s, 40).trim_start_matches('@').to_string())
        .unwrap_or_default();

    match state
        .db
        .save_vault(user.id, &tiktok, body.session_id.as_deref())
    {
        Ok(vault) => (StatusCode::OK, Json(json!({ "ok": true, "vault": vault }))).into_response(),
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn api_check_vault(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    let sid = state.db.get_decrypted_session_id(user.id).unwrap_or_default();
    let health = check_sessionid_health(&sid).await;
    state.db.update_vault_health(user.id, health);
    (StatusCode::OK, Json(json!({ "ok": true, "health": health }))).into_response()
}

/* ── Scenes (Multi-Scene OBS Control) ─────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSceneReq {
    name: String,
    hotkey: Option<String>,
    transition: Option<String>,
    bg_mode: Option<String>,
    theme: Option<String>,
    layers: Option<serde_json::Value>,
}

pub async fn api_create_scene(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<CreateSceneReq>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    let name = clean(&body.name, 40);
    if name.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Tên cảnh không được để trống");
    }
    let hotkey = clean(body.hotkey.as_deref().unwrap_or(""), 10);
    let transition = body.transition.unwrap_or_else(|| "fade".to_string());
    let bg_mode = body.bg_mode.unwrap_or_else(|| "club".to_string());
    let theme = body.theme.unwrap_or_else(|| "cyber".to_string());
    let layers = body.layers.unwrap_or_else(default_layers_dj);

    match state
        .db
        .create_scene(user.id, &name, &hotkey, &transition, &bg_mode, &theme, &layers)
    {
        Ok(scenes) => {
            broadcast_studio_sync(&state, user.id);
            (StatusCode::OK, Json(json!({ "ok": true, "scenes": scenes }))).into_response()
        }
        Err(e) => json_error(StatusCode::BAD_REQUEST, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSceneReq {
    name: String,
    hotkey: Option<String>,
    transition: Option<String>,
    bg_mode: Option<String>,
    theme: Option<String>,
    performance_guard: Option<bool>,
    chroma_key: Option<bool>,
    layers: serde_json::Value,
}

pub async fn api_update_scene(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    AxumPath(scene_id): AxumPath<i64>,
    Json(body): Json<UpdateSceneReq>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    let name = clean(&body.name, 40);
    let hotkey = clean(body.hotkey.as_deref().unwrap_or(""), 10);
    let transition = body.transition.unwrap_or_else(|| "fade".to_string());
    let bg_mode = body.bg_mode.unwrap_or_else(|| "club".to_string());
    let theme = body.theme.unwrap_or_else(|| "cyber".to_string());

    match state.db.update_scene(
        user.id,
        scene_id,
        &name,
        &hotkey,
        &transition,
        &bg_mode,
        &theme,
        body.performance_guard.unwrap_or(false),
        body.chroma_key.unwrap_or(false),
        &body.layers,
    ) {
        Ok(scenes) => {
            broadcast_studio_sync(&state, user.id);
            (StatusCode::OK, Json(json!({ "ok": true, "scenes": scenes }))).into_response()
        }
        Err(e) => json_error(StatusCode::BAD_REQUEST, e),
    }
}

pub async fn api_activate_scene(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    AxumPath(scene_id): AxumPath<i64>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    match state.db.activate_scene(user.id, scene_id) {
        Ok(scenes) => {
            broadcast_studio_sync(&state, user.id);
            (StatusCode::OK, Json(json!({ "ok": true, "scenes": scenes }))).into_response()
        }
        Err(e) => json_error(StatusCode::BAD_REQUEST, e),
    }
}

pub async fn api_delete_scene(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    AxumPath(scene_id): AxumPath<i64>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    match state.db.delete_scene(user.id, scene_id) {
        Ok(scenes) => {
            broadcast_studio_sync(&state, user.id);
            (StatusCode::OK, Json(json!({ "ok": true, "scenes": scenes }))).into_response()
        }
        Err(e) => json_error(StatusCode::BAD_REQUEST, e),
    }
}

/* ── Automation Rules ─────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertRuleReq {
    id: Option<i64>,
    name: String,
    trigger_type: String,
    min_diamonds: Option<i64>,
    keyword: Option<String>,
    cooldown_sec: Option<i64>,
    queue_mode: Option<String>,
    actions: serde_json::Value,
    enabled: Option<bool>,
}

pub async fn api_upsert_rule(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<UpsertRuleReq>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    let name = clean(&body.name, 60);
    if name.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Tên luật không được trống");
    }
    let keyword = clean(body.keyword.as_deref().unwrap_or(""), 60);
    let qmode = body.queue_mode.unwrap_or_else(|| "queue".to_string());

    match state.db.upsert_rule(
        user.id,
        body.id,
        &name,
        &body.trigger_type,
        body.min_diamonds.unwrap_or(0),
        &keyword,
        body.cooldown_sec.unwrap_or(2).clamp(0, 300),
        &qmode,
        &body.actions,
        body.enabled.unwrap_or(true),
    ) {
        Ok(rules) => (StatusCode::OK, Json(json!({ "ok": true, "rules": rules }))).into_response(),
        Err(e) => json_error(StatusCode::BAD_REQUEST, e),
    }
}

pub async fn api_delete_rule(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    AxumPath(rule_id): AxumPath<i64>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    match state.db.delete_rule(user.id, rule_id) {
        Ok(rules) => (StatusCode::OK, Json(json!({ "ok": true, "rules": rules }))).into_response(),
        Err(e) => json_error(StatusCode::BAD_REQUEST, e),
    }
}

pub async fn api_test_rule(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    AxumPath(rule_id): AxumPath<i64>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    let rules = state.db.get_rules(user.id);
    let Some(rule) = rules.into_iter().find(|r| r.id == rule_id) else {
        return json_error(StatusCode::NOT_FOUND, "Không tìm thấy luật");
    };
    let new_count = state.db.increment_rule_count(rule.id);
    let actor = UserDto {
        id: "9999".to_string(),
        unique_id: "vip_tester".to_string(),
        nickname: "VIP Tester".to_string(),
        avatar: String::new(),
        is_moderator: true,
        is_subscriber: true,
    };
    state.broadcast_json(&json!({
        "type": "rule_triggered",
        "ruleId": rule.id,
        "name": rule.name,
        "triggerCount": new_count,
        "queueMode": rule.queue_mode,
        "actions": rule.actions,
        "actor": actor,
        "giftName": "Galaxy",
        "repeatCount": 1,
        "diamonds": rule.min_diamonds.max(100),
        "comment": if rule.keyword.is_empty() { "Test từ Signal Rack!" } else { rule.keyword.as_str() },
    }));
    (StatusCode::OK, Json(json!({ "ok": true, "triggerCount": new_count }))).into_response()
}

/* ── Studio Configs (TTS / Sounds / Interactive Games) ────────────────────── */

#[derive(Deserialize)]
pub struct StudioConfigsReq {
    tts: Option<serde_json::Value>,
    sounds: Option<serde_json::Value>,
    games: Option<serde_json::Value>,
}

pub async fn api_update_studio_configs(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<StudioConfigsReq>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };
    match state
        .db
        .update_studio_configs(user.id, body.tts.as_ref(), body.sounds.as_ref(), body.games.as_ref())
    {
        Ok(bundle) => {
            broadcast_studio_sync(&state, user.id);
            (StatusCode::OK, Json(json!({ "ok": true, "bundle": bundle }))).into_response()
        }
        Err(e) => json_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/* ── Overlay Config & Broadcast Sync ──────────────────────────────────────── */

#[derive(Deserialize)]
pub struct OverlayQuery {
    key: Option<String>,
}

pub async fn api_overlay_config(
    State(state): State<Arc<AppState>>,
    Query(q): Query<OverlayQuery>,
) -> Json<serde_json::Value> {
    if let Some(key) = q.key.as_deref() {
        if let Some(bundle) = state.db.get_bundle_by_overlay_key(key) {
            return Json(json!({
                "ok": true,
                "overlayKey": key,
                "scenes": bundle.scenes,
                "tts": bundle.tts,
                "sounds": bundle.sounds,
                "games": bundle.games,
            }));
        }
    }
    Json(json!({
        "ok": true,
        "overlayKey": "",
        "scenes": [{
            "id": 0, "name": "Mặc định", "hotkey": "F1", "transition": "fade",
            "bgMode": "club", "theme": "cyber", "performanceGuard": false, "chromaKey": false,
            "layers": default_layers_dj(), "isActive": true, "sortOrder": 1
        }],
        "tts": crate::db::default_tts_json(),
        "sounds": crate::db::default_sounds_json(),
        "games": crate::db::default_games_json(),
    }))
}

fn broadcast_studio_sync(state: &Arc<AppState>, user_id: i64) {
    if let Ok(bundle) = state.db.get_bundle(user_id) {
        state.broadcast_json(&json!({
            "type": "studio_sync",
            "userId": user_id,
            "scenes": bundle.scenes,
            "tts": bundle.tts,
            "sounds": bundle.sounds,
            "games": bundle.games,
        }));
    }
}

/* ── Live Control, Simulator, Panic & Pin ─────────────────────────────────── */

pub async fn api_health(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let st = state.live.read().await;
    Json(json!({
        "ok": true,
        "status": st.status,
        "isDemo": st.is_demo,
        "uptime": state.uptime_secs(),
        "engine": "rust-axum-sqlite-v3",
    }))
}

pub async fn api_state(State(state): State<Arc<AppState>>) -> Json<crate::state::SnapshotPayload> {
    let st = state.live.read().await;
    Json(st.snapshot(state.uptime_secs()))
}

#[derive(Deserialize)]
pub struct ConnectReq {
    username: Option<String>,
}

pub async fn api_connect(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<ConnectReq>,
) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập để điều khiển");
    };
    let raw = body.username.unwrap_or_default();
    match start_connect(state, raw, Some(user.id)).await {
        Ok(username) => (StatusCode::OK, Json(json!({ "ok": true, "username": username }))).into_response(),
        Err(err) => json_error(StatusCode::BAD_REQUEST, err),
    }
}

pub async fn api_disconnect(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    if auth_from_headers(&state, &headers).is_none() {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    }
    let summary = {
        let st = state.live.read().await;
        json!({
            "username": st.username,
            "startedAt": st.started_at,
            "endedAt": now_ms(),
            "metrics": st.metrics,
            "topGifters": st.sorted_top_gifters(3),
        })
    };
    disconnect_internal(&state, false).await;
    (StatusCode::OK, Json(json!({ "ok": true, "summary": summary }))).into_response()
}

pub async fn api_demo(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let Some(user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập để chạy Demo");
    };
    start_demo_loop(state, user.id).await;
    (StatusCode::OK, Json(json!({ "ok": true, "demo": true }))).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerReq {
    kind: Option<String>,
    gift_name: Option<String>,
    diamonds: Option<i64>,
    repeat: Option<i32>,
    comment: Option<String>,
}

pub async fn api_demo_trigger(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<TriggerReq>,
) -> Response {
    let Some(auth_user) = auth_from_headers(&state, &headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    };

    let kind = body.kind.unwrap_or_else(|| "gift".to_string());
    let actor = UserDto {
        id: "8888".to_string(),
        unique_id: "tester_pro".to_string(),
        nickname: "Tester Pro".to_string(),
        avatar: String::new(),
        is_moderator: true,
        is_subscriber: true,
    };

    match kind.as_str() {
        "chat" => {
            let txt = clean(body.comment.as_deref().unwrap_or("Test chat từ Broadcast Console!"), 200);
            {
                let mut st = state.live.write().await;
                st.metrics.chats += 1;
                st.record_pulse(1, 0, 0, None);
                let ev = json!({ "type": "chat", "user": actor, "comment": txt, "ts": now_ms() });
                st.push_event(ev.clone());
                state.broadcast_json(&ev);
                state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
            }
            evaluate_rules(&state, auth_user.id, "chat", 0, &txt, &actor, "", 1).await;
        }
        "like" => {
            let mut st = state.live.write().await;
            st.metrics.likes += 30;
            st.record_pulse(0, 30, 0, None);
            let total = st.metrics.likes;
            state.broadcast_json(&json!({ "type": "like", "user": actor, "count": 30, "total": total }));
            state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
        }
        "follow" => {
            {
                let mut st = state.live.write().await;
                st.metrics.follows += 1;
                let ev = json!({ "type": "follow", "user": actor, "ts": now_ms() });
                st.push_event(ev.clone());
                state.broadcast_json(&ev);
                state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics }));
            }
            evaluate_rules(&state, auth_user.id, "follow", 0, "", &actor, "", 1).await;
        }
        _ => {
            let gname = clean(body.gift_name.as_deref().unwrap_or("Galaxy"), 60);
            let rep = body.repeat.unwrap_or(1).max(1);
            let dim_each = body.diamonds.unwrap_or(100).max(1);
            let total_d = dim_each * i64::from(rep);
            {
                let mut st = state.live.write().await;
                st.metrics.gifts += 1;
                st.metrics.diamonds += total_d;
                st.record_pulse(0, 0, total_d, Some(format!("Tester Pro: +{total_d} xu ({gname})")));

                let entry = st.top_gifters.entry("tester_pro".to_string()).or_insert_with(|| TopGifter {
                    user: actor.clone(),
                    diamonds: 0,
                    count: 0,
                    streak: rep,
                });
                entry.diamonds += total_d;
                entry.count += 1;
                if rep > entry.streak {
                    entry.streak = rep;
                }

                let ev = json!({
                    "type": "gift",
                    "user": actor,
                    "gift": {
                        "id": 7122,
                        "name": gname,
                        "image": "",
                        "diamondCount": dim_each,
                        "repeatCount": rep,
                        "streak": rep > 1,
                        "final": true,
                    },
                    "ts": now_ms(),
                });
                st.push_event(ev.clone());
                state.broadcast_json(&ev);
                state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
                state.broadcast_json(&json!({ "type": "top_gifters", "topGifters": st.sorted_top_gifters(5) }));
            }
            evaluate_rules(&state, auth_user.id, "gift", total_d, "", &actor, &gname, rep).await;
        }
    }

    (StatusCode::OK, Json(json!({ "ok": true, "kind": kind }))).into_response()
}

pub async fn api_panic(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    if auth_from_headers(&state, &headers).is_none() {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    }
    state.broadcast_json(&json!({ "type": "panic", "ts": now_ms() }));
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

#[derive(Deserialize)]
pub struct PinReq {
    nickname: String,
    comment: String,
}

pub async fn api_pin(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<PinReq>,
) -> Response {
    if auth_from_headers(&state, &headers).is_none() {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    }
    state.broadcast_json(&json!({
        "type": "pin_chat",
        "nickname": clean(&body.nickname, 60),
        "comment": clean(&body.comment, 260),
        "ts": now_ms(),
    }));
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

#[derive(Deserialize)]
pub struct GameActionReq {
    action: String,
    payload: Option<serde_json::Value>,
}

pub async fn api_game_action(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<GameActionReq>,
) -> Response {
    if auth_from_headers(&state, &headers).is_none() {
        return json_error(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập");
    }
    state.broadcast_json(&json!({
        "type": "game_action",
        "action": clean(&body.action, 40),
        "payload": body.payload.unwrap_or(json!({})),
        "ts": now_ms(),
    }));
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

pub async fn api_frames(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let dir = state.frames_dir.clone();
    let frames = tokio::task::spawn_blocking(move || read_frames(&dir))
        .await
        .unwrap_or_default();
    Json(json!({ "frames": frames }))
}

#[derive(Deserialize)]
pub struct TtsQuery {
    q: String,
    tl: Option<String>,
}

pub async fn api_tts(Query(params): Query<TtsQuery>) -> Response {
    let text = clean(&params.q, 220);
    if text.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let tl = clean(params.tl.as_deref().unwrap_or("vi"), 10);
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(6))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let res = client
        .get("https://translate.googleapis.com/translate_tts")
        .query(&[
            ("ie", "UTF-8"),
            ("client", "gtx"),
            ("tl", tl.as_str()),
            ("q", text.as_str()),
        ])
        .send()
        .await;

    match res {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(bytes) = resp.bytes().await {
                return (
                    StatusCode::OK,
                    [
                        (header::CONTENT_TYPE, HeaderValue::from_static("audio/mpeg")),
                        (header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=3600")),
                    ],
                    bytes,
                )
                    .into_response();
            }
            StatusCode::BAD_GATEWAY.into_response()
        }
        _ => StatusCode::BAD_GATEWAY.into_response(),
    }
}

fn read_frames(dir: &std::path::Path) -> Vec<String> {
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

pub async fn serve_html(path: std::path::PathBuf) -> impl IntoResponse {
    match tokio::fs::read_to_string(path).await {
        Ok(html) => (StatusCode::OK, Html(html)).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}

pub async fn root_handler(
    ws: Result<WebSocketUpgrade, axum::extract::ws::rejection::WebSocketUpgradeRejection>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if let Ok(ws) = ws {
        let rx = state.tx.subscribe();
        return ws
            .max_message_size(32 * 1024)
            .on_upgrade(move |socket| handle_ws(socket, state, rx))
            .into_response();
    }
    serve_html(state.public_dir.join("index.html"))
        .await
        .into_response()
}

pub async fn ws_handler(ws: WebSocketUpgrade, State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let rx = state.tx.subscribe();
    ws.max_message_size(32 * 1024)
        .on_upgrade(move |socket| handle_ws(socket, state, rx))
}

async fn handle_ws(socket: WebSocket, state: Arc<AppState>, mut rx: broadcast::Receiver<String>) {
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

    let mut ping_interval = tokio::time::interval(std::time::Duration::from_secs(30));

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
                    Some(Ok(Message::Text(txt))) => {
                        if txt.as_str() == "ping" {
                            let _ = sender.send(Message::Text("pong".into())).await;
                        }
                    }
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

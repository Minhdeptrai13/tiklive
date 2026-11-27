use std::{
    env,
    sync::Arc,
    time::{Duration, Instant},
};

use piratetok_live_rs::{
    structs::{
        proto::{messages::WebcastGiftMessage, user::UserIdentity},
        TikTokLiveEvent,
    },
    TikTokLive,
};
use serde_json::json;

use crate::state::{clean, now_ms, AppState, GiftDtoWire, TopGifter, UserDto};

pub fn is_valid_tiktok_username(u: &str) -> bool {
    let len = u.len();
    (2..=40).contains(&len)
        && u.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
}

pub fn user_of(user: Option<&UserIdentity>) -> UserDto {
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

    let is_moderator = u.user_attr.as_ref().map(|a| a.is_admin).unwrap_or(false);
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

pub async fn check_sessionid_health(session_id: &str) -> &'static str {
    if session_id.trim().is_empty() {
        return "unknown";
    }
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
    {
        Ok(c) => c,
        Err(_) => return "blocked",
    };

    let res = client
        .get("https://www.tiktok.com/passport/web/account/info/")
        .header("Cookie", format!("sessionid={}", session_id.trim()))
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .send()
        .await;

    match res {
        Ok(resp) => {
            let status = resp.status().as_u16();
            if status == 403 || status == 429 {
                return "blocked";
            }
            if let Ok(txt) = resp.text().await {
                if txt.contains("\"user_id\"") && !txt.contains("\"error_code\":") {
                    return "healthy";
                }
                if txt.contains("\"message\":\"error\"") || txt.contains("session") {
                    return "expired";
                }
            }
            "expired"
        }
        Err(_) => "blocked",
    }
}

pub async fn disconnect_internal(state: &Arc<AppState>, silent: bool) {
    let mut st = state.live.write().await;
    if let Some(handle) = st.active_task.take() {
        handle.abort();
    }
    st.is_demo = false;
    if !silent {
        state.set_status(&mut st, "idle", "Đã ngắt kết nối");
    }
}

pub async fn start_connect(
    state: Arc<AppState>,
    raw_username: String,
    owner_id: Option<i64>,
) -> Result<String, String> {
    let _guard = state.connect_lock.lock().await;

    let username = clean(&raw_username, 60).trim_start_matches('@').to_string();
    if username.is_empty() {
        return Err("Thiếu username TikTok".to_string());
    }
    if !is_valid_tiktok_username(&username) {
        return Err("Username TikTok không hợp lệ".to_string());
    }

    {
        let mut st = state.live.write().await;
        if let Some(last) = st.last_connect_at {
            if last.elapsed() < Duration::from_secs(4) {
                return Err("Vui lòng chờ vài giây rồi thử lại".to_string());
            }
        }
        st.last_connect_at = Some(Instant::now());
        if let Some(handle) = st.active_task.take() {
            handle.abort();
        }
        st.reset_session();
        st.is_demo = false;
        st.active_owner_id = owner_id;
        st.username = Some(username.clone());
        state.set_status(&mut st, "connecting", format!("Đang kết nối tới @{username} ..."));
    }

    let mut builder = TikTokLive::builder(&username)
        .timeout(Duration::from_secs(15))
        .max_retries(5);

    let custom_sid = owner_id.and_then(|uid| state.db.get_decrypted_session_id(uid));
    let env_sid = env::var("TIKTOK_SESSIONID").ok().filter(|s| !s.trim().is_empty());
    if let Some(sid) = custom_sid.or(env_sid) {
        builder = builder.cookies(format!("sessionid={}", sid.trim()));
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
            state.set_status(&mut st, "live", format!("ON AIR — @{username}"));
            let snap = st.snapshot(state.uptime_secs());
            if let Ok(val) = serde_json::to_value(snap) {
                state.broadcast_json(&val);
            }
        }
        TikTokLiveEvent::Reconnecting {
            attempt,
            max_retries,
            ..
        } => {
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
                if seq.viewer_count > st.metrics.peak_viewers {
                    st.metrics.peak_viewers = seq.viewer_count;
                }
            }
            state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics }));
        }
        TikTokLiveEvent::Member(member) => {
            let mut st = state.live.write().await;
            if member.member_count > 0 {
                let v = i64::from(member.member_count);
                st.metrics.viewers = v;
                if v > st.metrics.peak_viewers {
                    st.metrics.peak_viewers = v;
                }
            }
            let u = user_of(member.user.as_ref());
            state.broadcast_json(&json!({
                "type": "member",
                "user": u,
                "viewerCount": st.metrics.viewers,
            }));
            state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics }));
        }
        TikTokLiveEvent::Chat(chat) => {
            let u = user_of(chat.user.as_ref());
            let comment = clean(&chat.comment, 300);
            let owner_id = {
                let mut st = state.live.write().await;
                st.metrics.chats += 1;
                st.record_pulse(1, 0, 0, None);
                let ev = json!({
                    "type": "chat",
                    "user": u,
                    "comment": comment,
                    "ts": now_ms(),
                });
                st.push_event(ev.clone());
                state.broadcast_json(&ev);
                state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
                st.active_owner_id
            };
            if let Some(uid) = owner_id {
                evaluate_rules(state, uid, "chat", 0, &comment, &u, "", 1).await;
            }
        }
        TikTokLiveEvent::Gift(gift) => {
            handle_gift_event(state, gift).await;
        }
        TikTokLiveEvent::Like(like) => {
            let u = user_of(like.user.as_ref());
            let count = i64::from(like.like_count.max(1));
            let owner_id = {
                let mut st = state.live.write().await;
                st.metrics.likes += count;
                st.record_pulse(0, count, 0, None);
                let total = st.metrics.likes;
                state.broadcast_json(&json!({ "type": "like", "user": u, "count": count, "total": total }));
                state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
                st.active_owner_id
            };
            if let Some(uid) = owner_id {
                evaluate_rules(state, uid, "like", count, "", &u, "", 1).await;
            }
        }
        TikTokLiveEvent::Follow(social) => {
            let u = user_of(social.user.as_ref());
            let owner_id = {
                let mut st = state.live.write().await;
                st.metrics.follows += 1;
                let ev = json!({ "type": "follow", "user": u, "ts": now_ms() });
                st.push_event(ev.clone());
                state.broadcast_json(&ev);
                state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics }));
                st.active_owner_id
            };
            if let Some(uid) = owner_id {
                evaluate_rules(state, uid, "follow", 0, "", &u, "", 1).await;
            }
        }
        TikTokLiveEvent::Share(social) => {
            let u = user_of(social.user.as_ref());
            let owner_id = {
                let mut st = state.live.write().await;
                st.metrics.shares += 1;
                let ev = json!({ "type": "share", "user": u, "ts": now_ms() });
                st.push_event(ev.clone());
                state.broadcast_json(&ev);
                state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics }));
                st.active_owner_id
            };
            if let Some(uid) = owner_id {
                evaluate_rules(state, uid, "share", 0, "", &u, "", 1).await;
            }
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
    let gift_name = clean(&details.gift_name, 60);

    let gift_image = details
        .gift_image
        .as_ref()
        .or(details.icon.as_ref())
        .and_then(|img| img.url_list.first())
        .map(|s| clean(s, 400))
        .unwrap_or_default();

    let owner_id = {
        let mut st = state.live.write().await;
        if finalize {
            st.metrics.gifts += 1;
            st.metrics.diamonds += diamonds;
            let spike = if diamonds >= 50 {
                Some(format!("{}: +{} xu ({})", user.nickname, diamonds, gift_name))
            } else {
                None
            };
            st.record_pulse(0, 0, diamonds, spike);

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
                streak: repeat,
            });
            entry.user = user.clone();
            entry.diamonds += diamonds;
            entry.count += 1;
            if repeat > entry.streak {
                entry.streak = repeat;
            }
        }

        let gift_wire = GiftDtoWire {
            id: if details.id > 0 { details.id } else { i64::from(gift.gift_id) },
            name: gift_name.clone(),
            image: gift_image,
            diamond_count: details.diamond_count.max(0),
            repeat_count: repeat,
            streak: is_streak,
            is_final: finalize,
        };

        let ev = json!({
            "type": "gift",
            "user": user,
            "gift": gift_wire,
            "ts": now_ms(),
        });

        st.push_event(ev.clone());
        state.broadcast_json(&ev);
        state.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
        state.broadcast_json(&json!({ "type": "top_gifters", "topGifters": st.sorted_top_gifters(5) }));
        st.active_owner_id
    };

    if finalize {
        if let Some(uid) = owner_id {
            evaluate_rules(state, uid, "gift", diamonds, "", &user, &gift_name, repeat).await;
        }
    }
}

pub async fn evaluate_rules(
    state: &Arc<AppState>,
    user_id: i64,
    ev_kind: &str,
    diamonds: i64,
    text: &str,
    actor: &UserDto,
    gift_name: &str,
    repeat: i32,
) {
    let rules = state.db.get_rules(user_id);
    if rules.is_empty() {
        return;
    }

    let now = Instant::now();
    let lower_text = text.to_lowercase();

    for rule in rules {
        if !rule.enabled {
            continue;
        }
        let matched = match rule.trigger_type.as_str() {
            "gift_any" => ev_kind == "gift",
            "gift_min" => ev_kind == "gift" && diamonds >= rule.min_diamonds,
            "gift_name" => {
                ev_kind == "gift"
                    && !rule.keyword.is_empty()
                    && gift_name.to_lowercase().contains(&rule.keyword.to_lowercase())
            }
            "follow" => ev_kind == "follow",
            "share" => ev_kind == "share",
            "like" => ev_kind == "like" && diamonds >= rule.min_diamonds.max(1),
            "keyword" => {
                ev_kind == "chat"
                    && !rule.keyword.is_empty()
                    && lower_text.contains(&rule.keyword.to_lowercase())
            }
            _ => false,
        };

        if !matched {
            continue;
        }

        {
            let mut cds = state.rule_cooldowns.lock().await;
            if let Some(last) = cds.get(&rule.id) {
                if now.duration_since(*last) < Duration::from_secs(rule.cooldown_sec.max(0) as u64) {
                    continue;
                }
            }
            cds.insert(rule.id, now);
        }

        let new_count = state.db.increment_rule_count(rule.id);
        state.broadcast_json(&json!({
            "type": "rule_triggered",
            "ruleId": rule.id,
            "name": rule.name,
            "triggerCount": new_count,
            "queueMode": rule.queue_mode,
            "actions": rule.actions,
            "actor": actor,
            "giftName": gift_name,
            "repeatCount": repeat,
            "diamonds": diamonds,
            "comment": text,
        }));
    }
}

pub async fn start_demo_loop(state: Arc<AppState>, owner_id: i64) {
    let _guard = state.connect_lock.lock().await;
    {
        let mut st = state.live.write().await;
        if let Some(handle) = st.active_task.take() {
            handle.abort();
        }
        st.reset_session();
        st.is_demo = true;
        st.active_owner_id = Some(owner_id);
        st.username = Some("tiklive_demo".to_string());
        st.room_id = Some("999999999".to_string());
        st.started_at = Some(now_ms());
        st.metrics.viewers = 168;
        st.metrics.peak_viewers = 168;
        state.set_status(&mut st, "live", "DEMO MODE — @tiklive_demo");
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
            ("khoa_remix", "Khoa Remix"),
        ];
        let demo_chats = [
            "Nhạc cháy quá DJ ơi!!",
            "!hype Quẩy banh nóc anh em ơi!",
            "Bài này remix nghe cuốn thật sự",
            "Xin chào cả nhà đang xem live nha",
            "Cho xin 1 lượt thả tim mạnh nào mọi người",
        ];
        let demo_gifts = [
            (5655, "Hoa Hồng", 1, 5),
            (5269, "TikTok", 5, 2),
            (5879, "Bánh Donut", 30, 1),
            (7122, "Galaxy", 1000, 1),
            (7001, "Nước Hoa", 120, 1),
        ];

        let mut tick: usize = 0;
        loop {
            tokio::time::sleep(Duration::from_millis(1600)).await;
            let (uid, nick) = demo_users[tick % demo_users.len()];
            let actor = UserDto {
                id: (1000 + (tick % 5)).to_string(),
                unique_id: uid.to_string(),
                nickname: nick.to_string(),
                avatar: String::new(),
                is_moderator: tick % 5 == 0,
                is_subscriber: tick % 2 == 0,
            };

            match tick % 4 {
                0 => {
                    let (gid, gname, gdim, rep) = demo_gifts[(tick / 4) % demo_gifts.len()];
                    let total_d = i64::from(gdim) * i64::from(rep);
                    {
                        let mut st = st_clone.live.write().await;
                        st.metrics.gifts += 1;
                        st.metrics.diamonds += total_d;
                        let v = 160 + ((tick as i64 * 9) % 70);
                        st.metrics.viewers = v;
                        if v > st.metrics.peak_viewers {
                            st.metrics.peak_viewers = v;
                        }
                        let spike = if total_d >= 50 {
                            Some(format!("{nick}: +{total_d} xu ({gname})"))
                        } else {
                            None
                        };
                        st.record_pulse(0, 0, total_d, spike);

                        let entry = st.top_gifters.entry(uid.to_string()).or_insert_with(|| TopGifter {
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
                                "id": gid,
                                "name": gname,
                                "image": "",
                                "diamondCount": gdim,
                                "repeatCount": rep,
                                "streak": rep > 1,
                                "final": true,
                            },
                            "ts": now_ms(),
                        });
                        st.push_event(ev.clone());
                        st_clone.broadcast_json(&ev);
                        st_clone.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
                        st_clone.broadcast_json(&json!({ "type": "top_gifters", "topGifters": st.sorted_top_gifters(5) }));
                    }
                    evaluate_rules(&st_clone, owner_id, "gift", total_d, "", &actor, gname, rep).await;
                }
                1 => {
                    let msg = demo_chats[tick % demo_chats.len()];
                    {
                        let mut st = st_clone.live.write().await;
                        st.metrics.chats += 1;
                        st.record_pulse(1, 0, 0, None);
                        let ev = json!({
                            "type": "chat",
                            "user": actor,
                            "comment": msg,
                            "ts": now_ms(),
                        });
                        st.push_event(ev.clone());
                        st_clone.broadcast_json(&ev);
                        st_clone.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
                    }
                    evaluate_rules(&st_clone, owner_id, "chat", 0, msg, &actor, "", 1).await;
                }
                2 => {
                    let mut st = st_clone.live.write().await;
                    st.metrics.likes += 25;
                    st.record_pulse(0, 25, 0, None);
                    let total = st.metrics.likes;
                    st_clone.broadcast_json(&json!({ "type": "like", "user": actor, "count": 25, "total": total }));
                    st_clone.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics, "pulse": st.pulse }));
                }
                _ => {
                    {
                        let mut st = st_clone.live.write().await;
                        st.metrics.follows += 1;
                        let ev = json!({ "type": "follow", "user": actor, "ts": now_ms() });
                        st.push_event(ev.clone());
                        st_clone.broadcast_json(&ev);
                        st_clone.broadcast_json(&json!({ "type": "metrics", "metrics": st.metrics }));
                    }
                    evaluate_rules(&st_clone, owner_id, "follow", 0, "", &actor, "", 1).await;
                }
            }

            tick = tick.wrapping_add(1);
        }
    });

    let mut st = state.live.write().await;
    st.active_task = Some(handle);
}

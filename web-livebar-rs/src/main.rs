mod crypto;
mod db;
mod handlers;
mod state;
mod tiktok;

use std::{
    collections::HashMap,
    env,
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    http::{header, HeaderValue},
    routing::{delete, get, post, put},
    Router,
};
use db::Database;
use handlers::{
    api_activate_scene, api_check_vault, api_connect, api_create_scene, api_delete_rule,
    api_delete_scene, api_demo, api_demo_trigger, api_disconnect, api_frames, api_game_action,
    api_health, api_login, api_logout, api_me, api_overlay_config, api_panic, api_pin,
    api_register, api_save_vault, api_state, api_test_rule, api_tts, api_update_scene,
    api_update_studio_configs, api_upsert_rule, root_handler, serve_html, ws_handler,
};
use state::{AppState, LiveState};
use tiktok::start_connect;
use tokio::sync::{broadcast, Mutex, RwLock};
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
};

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

fn resolve_dj_bg_file() -> PathBuf {
    let candidates = [
        PathBuf::from("DJ_VIDEO/nentiengioi.png"),
        PathBuf::from("../DJ_VIDEO/nentiengioi.png"),
        PathBuf::from("../tiktok-live-bar/DJ_VIDEO/nentiengioi.png"),
        PathBuf::from("../../tiktok-live-bar/DJ_VIDEO/nentiengioi.png"),
    ];
    for c in candidates {
        if c.is_file() {
            return c;
        }
    }
    PathBuf::from("../tiktok-live-bar/DJ_VIDEO/nentiengioi.png")
}

#[tokio::main]
async fn main() {
    let port: u16 = env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3000);

    let db_path = env::var("DATABASE_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("data/tiklive.db"));
    let db = Database::open(&db_path).expect("không khởi tạo được SQLite database");

    let public_dir = PathBuf::from("public");
    let frames_dir = resolve_frames_dir();
    let (tx, _) = broadcast::channel::<String>(1024);

    let state = Arc::new(AppState {
        db,
        live: RwLock::new(LiveState::new()),
        connect_lock: Mutex::new(()),
        rule_cooldowns: Mutex::new(HashMap::new()),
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
                if let Err(err) = start_connect(st, u, None).await {
                    eprintln!("[tiklive-studio] auto-connect lỗi: {err}");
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
                let p = index_path;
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
        .route("/api/auth/register", post(api_register))
        .route("/api/auth/login", post(api_login))
        .route("/api/auth/logout", post(api_logout))
        .route("/api/auth/me", get(api_me))
        .route("/api/vault", put(api_save_vault))
        .route("/api/vault/check", post(api_check_vault))
        .route("/api/scenes", post(api_create_scene))
        .route("/api/scenes/{id}", put(api_update_scene).delete(api_delete_scene))
        .route("/api/scenes/{id}/activate", post(api_activate_scene))
        .route("/api/rules", post(api_upsert_rule))
        .route("/api/rules/{id}", delete(api_delete_rule))
        .route("/api/rules/{id}/test", post(api_test_rule))
        .route("/api/studio/configs", put(api_update_studio_configs))
        .route("/api/overlay-config", get(api_overlay_config))
        .route("/api/connect", post(api_connect))
        .route("/api/disconnect", post(api_disconnect))
        .route("/api/demo", post(api_demo))
        .route("/api/demo/trigger", post(api_demo_trigger))
        .route("/api/panic", post(api_panic))
        .route("/api/pin", post(api_pin))
        .route("/api/games/action", post(api_game_action))
        .route("/api/frames", get(api_frames))
        .route("/api/tts", get(api_tts))
        .route_service("/media/dj-bg.png", ServeFile::new(resolve_dj_bg_file()))
        .nest_service("/frames", ServeDir::new(&frames_dir))
        .fallback_service(
            ServeDir::new(&public_dir)
                .not_found_service(ServeFile::new(public_dir.join("index.html"))),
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
    println!("[tiklive-studio] Broadcast Console v3.0 đang chạy tại http://{addr}");
    println!("[tiklive-studio] database: {}", db_path.display());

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

# TikTok Live Bar — Web Rust Edition (Render-ready)

Phiên bản web viết bằng **Rust (`axum` + `tokio` + `piratetok-live-rs`)** giúp chạy nhẹ, phản hồi nhanh và deploy trực tiếp lên Render.

## Tính năng
- **Kết nối TikTok LIVE trực tiếp** qua `@username` công khai (không cần mật khẩu, không cần TikFinity Desktop).
- **Chế độ Demo (`/api/demo`)** giả lập người xem, chat, tặng quà, thả tim để test giao diện & overlay ngay khi chưa phát live.
- **Control Panel (`/`)** & **Overlay trong suốt (`/overlay`)** cho OBS / TikTok Studio.
- **WebSocket realtime** (hỗ trợ cả `/` và `/ws`, heartbeat 30s) + serve 475 frame DJ tại `/frames/*`.

## Chạy local
```bash
cd web-livebar-rs
cargo run --release
# Mở http://localhost:3000
```

## Deploy lên Render
Repo đã có sẵn `render.yaml` (`runtime: rust`, `rootDir: web-livebar-rs`) và `Dockerfile`.
Biến môi trường tuỳ chọn trên Render:
- `TIKTOK_USERNAME`: tự động kết nối khi server khởi động.
- `TIKTOK_SESSIONID`: cookie `sessionid` nếu IP datacenter bị TikTok chặn.

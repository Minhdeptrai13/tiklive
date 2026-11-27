# TikTok Live Bar — Web Rust Edition

Phiên bản web chạy bằng **Rust (`axum` + `tokio` + `piratetok-live-rs`)**, tối ưu nhẹ RAM và phản hồi nhanh để deploy 24/7 trên **Render**.

## Cấu trúc chính
- `web-livebar-rs/`: Server Rust + giao diện web (`/`) & overlay OBS (`/overlay`).
- `tiktok-live-bar/LiveAssets/DJ_GIF/`: 475 frame ảnh DJ dùng cho web & overlay.
- `render.yaml` & `Dockerfile`: cấu hình deploy tự động lên Render.

## Chạy local
```powershell
cd web-livebar-rs
cargo run --release
```
Mở `http://localhost:3000` (bấm **Chạy Demo** hoặc **+Gift / +Chat / +Like** để test ngay) và `http://localhost:3000/overlay` để gắn vào OBS / TikTok Studio.

## Deploy lên Render
1. Push repo lên GitHub.
2. Trên Render chọn **New → Blueprint** → chọn repo → bấm **Apply**.
3. (Tuỳ chọn) Thêm `TIKTOK_USERNAME` hoặc `TIKTOK_SESSIONID` trong tab **Environment**.

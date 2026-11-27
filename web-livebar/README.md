# TikTok Live Bar — Web Edition (Render)

Bản web hoá của project desktop gốc: nhận sự kiện TikTok LIVE (chat, quà, like, follow, share)
và hiển thị overlay realtime trên trình duyệt. Chạy 24/7 trên Render, không cần bật máy.

## Kiến trúc

```
Browser (public/index.html)  ⇄  WebSocket  ⇄  Node server (server.js)  ⇄  tiktok-live-connector  ⇄  TikTok LIVE
```

- **Không cần mật khẩu / TikTok Studio.** `tiktok-live-connector` đọc luồng sự kiện công khai
  của một phòng live qua username. Chỉ cần username đang phát live.
- **Tài nguyên tái sử dụng:** toàn bộ frame `LiveAssets/DJ_GIF/*.png` được serve tại `/frames/...`
  và phát animation ~11 FPS ở client (nhẹ CPU server).
- **Tối ưu:** 1 process Node duy nhất, không build step, không DB. WebSocket broadcast JSON,
  tự heartbeat 30s, tự reconnect TikTok với backoff 3s→60s.

## Chạy local

```bash
cd web-livebar
npm install
npm start          # http://localhost:3000
```

Tuỳ chọn biến môi trường:

| Biến | Ý nghĩa |
|---|---|
| `PORT` | Cổng (Render tự set) |
| `TIKTOK_USERNAME` | Tự kết nối ngay khi khởi động |
| `TIKTOK_SESSIONID` | Cookie `sessionid` nếu TikTok chặn IP datacenter |

## Deploy Render

1. Push repo lên GitHub.
2. Render → **New → Web Service** → chọn repo.
3. Cấu hình:
   - **Root Directory:** `web-livebar`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Environment:** Node 20+
4. (Khuyến nghị) thêm `TIKTOK_SESSIONID` trong tab Environment.
5. Deploy → mở URL → nhập `@username` đang live → **Kết nối**.

## API

| Method | Path | Mô tả |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/state` | Snapshot trạng thái + metrics |
| POST | `/api/connect` | `{ "username": "abc" }` |
| POST | `/api/disconnect` | Ngắt kết nối |
| GET | `/api/frames` | Danh sách frame DJ |

## Lưu ý

- TikTok có thể chặn IP datacenter (Render) → dùng `TIKTOK_SESSIONID` hoặc proxy.
- Free tier Render sẽ sleep sau ~15 phút không traffic; dùng cron ping `/api/health` để giữ alive.
- Chỉ dùng cho mục đích cá nhân/phi thương mại, tuân thủ ToS của TikTok.

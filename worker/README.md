# T-Lab license server (Cloudflare Worker)

Kiểm tra mã kích hoạt trên máy chủ thay vì trong trình duyệt:

- Mã là chuỗi ngẫu nhiên lưu trên máy chủ, không thể tự tạo từ mã nguồn.
- Mỗi mã bị giới hạn số thiết bị (PRO: 3, ROLL/FEAT: 2, đổi được khi tạo mã).
- App nhận một **token ký số** (ECDSA P-256) gắn với thiết bị, hạn 30 ngày, tự làm mới mỗi khi mở app có mạng.
- Thu hồi mã (hoàn tiền, lạm dụng) có hiệu lực ở lần mở app kế tiếp có mạng.
- Mất mạng không làm khách mất Pro trong 30 ngày.

Giới hạn cần biết: app chạy hoàn toàn ở phía trình duyệt, nên người rành kỹ thuật vẫn có thể sửa mã nguồn trên máy của họ. Hệ thống này chặn việc tự tạo mã, chia sẻ mã tràn lan và giữ quyền thu hồi, không phải khóa tuyệt đối.

## Triển khai (làm một lần, khoảng 10 phút)

Cần Node 18+ và một tài khoản Cloudflare miễn phí.

```bash
cd worker
npx wrangler login

# 1. Tạo kho lưu mã, dán id được in ra vào wrangler.toml (REPLACE_WITH_KV_NAMESPACE_ID)
npx wrangler kv namespace create LICENSES

# 2. Tạo cặp khóa ký token
node gen-keys.mjs
#   - PRIVATE JWK: lưu làm secret (không commit):
npx wrangler secret put TOKEN_PRIVATE_JWK
#   - PUBLIC JWK: dán vào LICENSE_PUBLIC_JWK trong ../index.html

# 3. Mật khẩu quản trị (chuỗi dài, ngẫu nhiên)
npx wrangler secret put ADMIN_TOKEN

# 4. Đưa lên mạng
npx wrangler deploy
```

Sau `deploy` bạn nhận địa chỉ dạng `https://tlab-license.<tên>.workers.dev`.

## Bật trong app (`index.html`)

```js
const LICENSE_API_URL = 'https://tlab-license.<tên>.workers.dev';
const LICENSE_PUBLIC_JWK = { ...dán public JWK... };
const ALLOW_LEGACY_OFFLINE_KEYS = true;   // xem bên dưới
```

Nếu app chạy trong vỏ iOS/Android (Capacitor), thêm `capacitor://localhost` và `https://localhost` vào `ALLOWED_ORIGINS` trong `wrangler.toml`.

## Chuyển khách cũ sang hệ mới

Mã cũ (định dạng `TLAB-PRO-XXXX-XXXX`, kiểm tra bằng công thức trong app, và `scripts/pro-keys.mjs` có trong repo công khai) **vẫn dùng được khi `ALLOW_LEGACY_OFFLINE_KEYS = true`**, nhưng khi đó ai cũng có thể tự tạo mã hợp lệ. Lộ trình:

1. Triển khai worker, bật `LICENSE_API_URL` và `LICENSE_PUBLIC_JWK`, vẫn để `ALLOW_LEGACY_OFFLINE_KEYS = true`.
2. Với mỗi khách đã mua, tạo mã mới trong `admin.html` và gửi cho họ đổi.
3. Khi đã đổi xong, đặt `ALLOW_LEGACY_OFFLINE_KEYS = false`. Từ lúc này chỉ mã máy chủ có hiệu lực, mã cũ và mã tự tạo bị từ chối.

## Quy trình bán hàng hằng ngày

1. Khách chuyển khoản qua VietQR rồi gửi ảnh bill (Telegram).
2. Mở `https://sallydnguyen.github.io/teelabfilm/admin.html`, nhập địa chỉ máy chủ và `ADMIN_TOKEN`.
3. Tạo mã (PRO / ROLL / FEAT), ghi chú tên khách hoặc mã đơn, sao chép mã gửi khách.
4. Khách mở app, nhập mã. Khách đổi điện thoại: dùng "Hủy kích hoạt" trên máy cũ, hoặc bạn bấm "Reset thiết bị" trong `admin.html`.

ID cho mã FEAT: `slr-zoom`, `body-medium-6x6`, `body-half-frame`, `body-instax`. ID cho mã ROLL là id của film trong app.

## API

| Đường dẫn | Dùng bởi | Mô tả |
|---|---|---|
| `POST /v1/activate` | app | `{key, deviceId}` → token |
| `POST /v1/verify` | app | làm mới token, phát hiện thu hồi |
| `POST /v1/deactivate` | app | giải phóng một thiết bị |
| `POST /v1/admin/issue` | admin | tạo mã |
| `POST /v1/admin/lookup` | admin | xem mã và các thiết bị |
| `POST /v1/admin/revoke` | admin | thu hồi hoặc khôi phục |
| `POST /v1/admin/reset-devices` | admin | xóa danh sách thiết bị |

Quản trị cần header `Authorization: Bearer <ADMIN_TOKEN>`. Nhập sai mã quá 10 lần mỗi giờ từ một địa chỉ IP sẽ bị tạm chặn.

## Chạy thử

```bash
node --test worker/test/worker.test.mjs
```

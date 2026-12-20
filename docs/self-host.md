# Tự host Velocity trên máy chủ của bạn

Hướng dẫn này chạy toàn bộ Velocity trên một máy chủ của bạn bằng Docker Compose:
app, Postgres, Redis và Inngest đều chạy trong máy, không cần Upstash, Inngest Cloud,
Neon/Supabase hay Render.

Mọi file cho việc này nằm trong thư mục `deploy/`, cộng thêm `Dockerfile` ở gốc repo.
`docker-compose.yml` ở gốc repo vẫn chỉ dùng để phát triển trên máy.

## 1. Những gì chạy trong máy, những gì vẫn ở ngoài

| Thành phần | Trước đây | Khi tự host |
|---|---|---|
| Web app (Next.js) | Render | Container `app` (build từ `Dockerfile`) |
| Postgres | Postgres thuê (cấu hình trên Render) | Container `postgres` (Postgres 17), dữ liệu ở volume `pg_data` |
| Redis cho Agent | Upstash (REST) | Container `redis`, app nối qua `REDIS_URL` |
| Chạy việc nền (PRD, task, review PR) | Inngest Cloud, hoặc chạy thẳng trong app khi không có | Container `inngest` (`inngest start`), lưu trạng thái trong Postgres (database `inngest`) và Redis. Vẫn giữ đường chạy thẳng trong app khi Inngest không trả lời |
| Email (mời thành viên, mã xác minh, chia sẻ PRD) | Resend | SMTP của bạn qua `SMTP_URL`. Bỏ trống thì vẫn dùng Resend |
| HTTPS | Render | Caddy đi kèm (tự lấy chứng chỉ Let's Encrypt), hoặc reverse proxy của bạn |
| Đường hầm webhook khi dev | ngrok với domain của tác giả cũ | Không cần trên máy chủ. Khi dev, đặt domain ngrok của bạn vào `NGROK_DOMAIN` |

Những thứ vẫn phải ở ngoài, vì bản chất là dịch vụ của bên khác:

- **GitHub**: GitHub App, đăng nhập bằng GitHub, GitHub API và webhook. Velocity làm việc
  trên repo GitHub nên không thay được.
- **Mô hình AI**: OpenAI hoặc OpenRouter cho PRD, task và review; khóa riêng của từng
  người (OpenAI, Anthropic, Google) cho Agent. Nếu muốn cả phần này trong máy, đặt
  `OPENAI_BASE_URL` trỏ tới một máy chủ tương thích OpenAI mà bạn tự chạy (ví dụ Ollama
  hoặc vLLM). Chất lượng PRD và review khi đó phụ thuộc vào mô hình bạn chọn.
- **Đăng nhập bằng Google**: tùy chọn, bỏ trống `GOOGLE_CLIENT_*` thì nút này không dùng được.
- **Máy chủ email**: tự host được (Postfix, Mailcow...), nhưng thư gửi từ IP nhà riêng
  hoặc VPS mới hay bị đánh dấu spam. Một dịch vụ SMTP thuê vẫn dùng được qua `SMTP_URL`.

## 2. Cần chuẩn bị

- Một máy chủ Linux có Docker Engine và Docker Compose v2 (`docker compose version`).
  RAM nên từ 2 GB trở lên; lúc build image cần khoảng 3 GB trống trên đĩa.
- Một domain trỏ về IP máy chủ (bản ghi A), ví dụ `velocity.example.com`. GitHub cần một
  địa chỉ HTTPS công khai để gửi webhook và để đăng nhập.
- Cổng 80 và 443 mở ra Internet nếu dùng Caddy đi kèm.
- Một GitHub App (xem mục 6).

## 3. Điền cấu hình

```bash
git clone https://github.com/tienduoc/VelocityAI.git
cd VelocityAI/deploy
cp .env.example .env
```

Mở `deploy/.env` và điền. Tạo mỗi khóa bí mật bằng lệnh `openssl rand -hex 32`.

| Biến | Bắt buộc | Ghi chú |
|---|---|---|
| `APP_URL` | có | Địa chỉ người dùng mở, có `https://`, không có `/` ở cuối. Được đóng vào app lúc build, đổi thì phải build lại |
| `APP_DOMAIN` | khi dùng Caddy | Chỉ phần domain, ví dụ `velocity.example.com` |
| `APP_BIND_ADDRESS`, `APP_PORT` | không | Mặc định `127.0.0.1:3000`, chỉ trong máy. Giữ nguyên nếu có reverse proxy |
| `POSTGRES_PASSWORD` | có | Chỉ dùng chữ số hex (từ `openssl rand -hex 32`) vì nó nằm trong chuỗi kết nối |
| `BETTER_AUTH_SECRET` | có | Ký phiên đăng nhập |
| `AGENT_KEY_ENCRYPTION_SECRET` | có | Mã hóa khóa AI người dùng lưu cho Agent. Không được để trống |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | có | Cả hai phải là chuỗi hex. App và Inngest dùng chung |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `NEXT_PUBLIC_GITHUB_APP_NAME`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET` | có | Lấy từ GitHub App. Khóa riêng viết trên một dòng, thay xuống dòng bằng `\n` |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | có (một trong hai cách) | Hoặc dùng `OPENROUTER_API_KEY` thay cho OpenAI |
| `SMTP_URL`, `EMAIL_FROM` | không | Ví dụ `smtp://user:matkhau@mail.example.com:587`, hoặc `smtps://...:465`. Không có thì dùng `RESEND_API_KEY`; không có cả hai thì các tính năng gửi email báo lỗi |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | không | Đăng nhập bằng Google |

Bạn không cần đặt `DATABASE_URL`, `REDIS_URL`, `INNGEST_BASE_URL`, `BETTER_AUTH_URL`:
`deploy/docker-compose.yml` tự đặt chúng theo các container bên trong.

Nếu chuyển dữ liệu từ máy chủ cũ (Render) sang, hãy chép **đúng** `BETTER_AUTH_SECRET` và
`AGENT_KEY_ENCRYPTION_SECRET` từ đó. Khác giá trị thì người dùng phải đăng nhập lại và các
khóa AI đã lưu cho Agent không giải mã được nữa.

Đừng đưa `deploy/.env` lên git (đã có trong `.gitignore`).

## 4. Chạy lần đầu

Tất cả lệnh chạy trong thư mục `deploy/`.

```bash
# 1. Build image của app (vài phút)
docker compose build

# 2. Bật Postgres và Redis
docker compose up -d postgres redis

# 3. Tạo bảng trong database (xem mục 5)
docker compose run --rm migrate

# 4. Bật mọi thứ còn lại
docker compose up -d

# Nếu dùng Caddy cho HTTPS:
docker compose --profile caddy up -d
```

Kiểm tra:

```bash
docker compose ps                      # app, postgres, redis, inngest đều "healthy"
docker compose logs -f app             # log của app
curl -fsS http://127.0.0.1:3000/api/health   # {"ok":true}
```

Mở `APP_URL` trong trình duyệt và tạo tài khoản đầu tiên.

Bảng điều khiển Inngest (xem các lần chạy PRD, task, review) không có đăng nhập nên chỉ
mở trong máy chủ ở cổng 8288. Xem từ máy bạn qua đường hầm SSH:

```bash
ssh -L 8288:127.0.0.1:8288 ban@may-chu
# rồi mở http://localhost:8288
```

Trong mục **Apps** của bảng này, app `shipflow-ai` phải hiện là đã đồng bộ. Inngest tự đồng
bộ lại mỗi phút, nên ngay sau khi bật có thể phải chờ một chút.

### Dùng reverse proxy của bạn thay cho Caddy

Bỏ qua profile `caddy`, cho proxy của bạn chuyển tới `http://127.0.0.1:3000`. Agent trả kết
quả dạng luồng trong nhiều phút, nên tắt buffer và nâng thời gian chờ. Với nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 3600s;
}
```

## 5. Migration database: chạy có chủ đích

App **không** tự chạy migration khi khởi động. Mỗi lần nâng cấp có thay đổi database, bạn
chạy tay, sau khi sao lưu:

```bash
cd deploy
git pull
docker compose build
./backup.sh                     # hoặc lệnh sao lưu ở mục 7
docker compose run --rm migrate
docker compose up -d
```

`migrate` chạy `drizzle-kit migrate` với các file trong `packages/database/drizzle`. Nó chỉ
áp dụng những migration chưa chạy. Lưu ý migration `0017_drop_billing_and_device_code`
xóa các bảng billing cũ: với database mới thì không sao, với database chuyển từ nơi khác
sang thì hãy chắc đã có bản sao lưu.

## 6. GitHub App và webhook

Trong cài đặt GitHub App (GitHub → Settings → Developer settings → GitHub Apps):

1. **Homepage URL**: `https://<domain-của-bạn>`
2. **Callback URL** (đăng nhập bằng GitHub): `https://<domain-của-bạn>/api/auth/callback/github`
3. **Setup URL** (sau khi cài app vào repo): `https://<domain-của-bạn>/api/github/callback`
4. **Webhook URL**: `https://<domain-của-bạn>/api/github/webhook`
5. **Webhook secret**: trùng với `GITHUB_WEBHOOK_SECRET` trong `deploy/.env`
6. Quyền và sự kiện giữ như hướng dẫn GitHub App trong `README.md`.

Thay `<domain-của-bạn>` bằng domain thật, giống `APP_DOMAIN`. Domain ngrok cũ của tác giả
trước không còn dùng ở đâu nữa.

Kiểm tra: mở tab **Advanced → Recent Deliveries** của GitHub App, một lần gửi gần đây phải
trả mã 200. Nếu không thấy review trên PR, xem `docker compose logs app | grep github-webhook`
và lần chạy `review-pull-request` trong bảng Inngest.

## 7. Sao lưu và khôi phục

Dữ liệu cần giữ nằm trong volume `velocity_pg_data` (Postgres). Redis chỉ giữ lần chạy Agent
đang dở và hàng đợi của Inngest, mất cũng không mất dữ liệu chính.

Cách nhanh nhất là chạy `deploy/backup.sh`: nó ghi bản dump của cả hai database (`velocity` và
`inngest`) vào `deploy/backups/`. Nên đặt cron chạy hằng ngày và chép file ra một máy khác,
ví dụ:

```bash
# crontab -e
0 3 * * * /duong/dan/VelocityAI/deploy/backup.sh >> /var/log/velocity-backup.log 2>&1
```

Hoặc chạy tay từng lệnh. Database của app:

```bash
cd deploy
mkdir -p backups
docker compose exec -T postgres pg_dump -U velocity -Fc velocity > backups/velocity-$(date +%F).dump
```

Sao lưu cả database của Inngest nếu muốn giữ lịch sử các lần chạy:

```bash
docker compose exec -T postgres pg_dump -U velocity -Fc inngest > backups/inngest-$(date +%F).dump
```

Khôi phục vào một database trống:

```bash
docker compose stop app inngest
docker compose exec -T postgres pg_restore -U velocity -d velocity --clean --if-exists < backups/velocity-2026-12-20.dump
docker compose start app inngest
```

Chuyển dữ liệu từ máy chủ cũ: tạo bản dump trên máy cũ bằng `pg_dump -Fc "<DATABASE_URL cũ>"
> cu.dump`, chép sang, rồi chạy lệnh khôi phục ở trên với file đó, trước bước `migrate`.

Lệnh `docker compose down` giữ nguyên dữ liệu. Đừng chạy `docker compose down -v`: cờ `-v`
xóa luôn các volume, tức là xóa database.

## 8. Cập nhật phiên bản mới

```bash
cd deploy
git pull
docker compose build
# sao lưu (mục 7), rồi:
docker compose run --rm migrate
docker compose up -d
```

## 9. Gặp lỗi thường gặp

| Hiện tượng | Nguyên nhân hay gặp |
|---|---|
| `docker compose` báo `set APP_URL in deploy/.env` | Thiếu biến bắt buộc trong `deploy/.env` |
| App báo lỗi kết nối database | Chưa chạy `docker compose up -d postgres`, hoặc `POSTGRES_PASSWORD` có ký tự đặc biệt |
| Trang báo lỗi bảng không tồn tại | Chưa chạy `docker compose run --rm migrate` |
| PRD/task vẫn tạo được nhưng bảng Inngest trống | Inngest chưa đồng bộ app; app đang dùng đường chạy thẳng. Xem `docker compose logs inngest` và kiểm tra hai khóa `INNGEST_*` giống nhau |
| Database `inngest` không tồn tại | Volume Postgres được tạo trước khi có file `postgres-init`. Tạo tay: `docker compose exec postgres createdb -U velocity inngest` |
| Agent dừng khi tải lại trang | App không nối được Redis. Xem `docker compose logs app \| grep redis` |
| Không gửi được email | Sai `SMTP_URL`, hoặc máy chủ chặn cổng 25/587 ra ngoài |
| Đổi `APP_URL` mà app vẫn dùng địa chỉ cũ | `APP_URL` được đóng vào lúc build: chạy lại `docker compose build` rồi `up -d` |

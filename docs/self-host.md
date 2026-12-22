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
| Postgres | Postgres thuê (cấu hình trên Render) | Container `postgres` (Postgres 17 có pgvector), dữ liệu ở volume `pg_data` |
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

App **không** tự chạy migration khi khởi động. Nếu bạn dùng triển khai tự động (mục 10),
mỗi lần triển khai sẽ tự sao lưu rồi chạy migration, trừ khi bạn tắt bằng biến
`DEPLOY_RUN_MIGRATIONS=false`. Nếu cập nhật bằng tay, mỗi lần nâng cấp có thay đổi database bạn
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

Nếu đã bật triển khai tự động (mục 10), bạn không cần làm gì: gộp PR vào `main` là xong.
Cập nhật bằng tay:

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

## 10. Tự triển khai bằng GitHub Actions

Mỗi lần gộp một PR vào `main`:

1. Workflow **CI** (`.github/workflows/ci.yml`) chạy test, kiểm tra kiểu, lint, build và test
   e2e Playwright. Workflow này cũng chạy trên mọi PR, kèm một lần build thử image Docker.
2. Nếu CI xanh, workflow **Deploy** (`.github/workflows/deploy.yml`) build image Docker, đẩy
   lên GitHub Container Registry (`ghcr.io/<tên-bạn>/velocityai`), rồi SSH vào máy chủ và chạy
   `deploy/remote-deploy.sh`. Script này lấy đúng commit vừa gộp, tải image, sao lưu database
   bằng `backup.sh`, chạy migration, khởi động lại app và chờ tới khi mọi container "healthy".

Deploy **không làm gì** cho tới khi bạn đặt biến `DEPLOY_ENABLED=true` (mục 10.4). Vì vậy có
thể gộp workflow vào `main` trước khi máy chủ sẵn sàng.

### 10.1 Bật GitHub Actions cho repo

Repo này là bản fork, và GitHub tắt sẵn Actions trên fork. Mở tab **Actions** của repo; nếu
thấy thông báo workflow không chạy trên repo fork, bấm nút bật. Sau đó mỗi PR sẽ hiện kết quả
CI ở cuối trang PR.

### 10.2 Chuẩn bị máy chủ (làm một lần)

1. Làm xong mục 2, 3 và 4: clone repo, điền `deploy/.env`, chạy lần đầu. Đường dẫn thư mục
   clone, ví dụ `/opt/VelocityAI`, là giá trị của secret `DEPLOY_PATH`.
2. Docker Compose phải từ v2.20 trở lên (`docker compose version`), vì script dùng `up --wait`.
3. Chọn một user trên máy chủ cho GitHub đăng nhập. User này cần thuộc nhóm `docker`
   (`sudo usermod -aG docker <user>`) và có quyền ghi vào thư mục clone. Lưu ý: thành viên nhóm
   `docker` có quyền gần như root trên máy, nên khóa SSH bên dưới chỉ dùng cho việc này.
4. Trên máy của bạn, tạo một cặp khóa SSH riêng cho việc triển khai:

   ```bash
   ssh-keygen -t ed25519 -f velocity-deploy -N "" -C velocity-deploy
   ```

   Thêm nội dung `velocity-deploy.pub` vào `~/.ssh/authorized_keys` của user đó trên máy chủ.
   File `velocity-deploy` (không có `.pub`) là khóa riêng, dùng cho secret `DEPLOY_SSH_KEY`.
5. Lấy dấu vân tay của máy chủ cho secret `DEPLOY_SSH_KNOWN_HOSTS`:

   ```bash
   ssh-keyscan -p 22 <ip-hoặc-tên-máy-chủ>
   ```

   Để chắc là đúng máy, so dòng `ssh-ed25519` với kết quả của
   `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` chạy ngay trên máy chủ.
6. Đừng sửa các file mà git theo dõi trong thư mục clone (`deploy/docker-compose.yml`,
   `deploy/Caddyfile`...). Mỗi lần triển khai sẽ checkout đúng commit được gộp; nếu bạn đã sửa
   một file mà commit mới cũng đổi, lần triển khai dừng lại và báo lỗi. Cấu hình riêng của máy
   chủ để trong `deploy/.env`.
7. Nếu dùng Caddy đi kèm, thêm dòng `COMPOSE_PROFILES=caddy` vào `deploy/.env` để mỗi lần
   triển khai giữ Caddy chạy cùng.

### 10.3 Secret cần đặt

Trên GitHub: **Settings → Secrets and variables → Actions → tab Secrets → New repository secret**.

| Secret | Bắt buộc | Giá trị |
|---|---|---|
| `DEPLOY_SSH_HOST` | có | IP hoặc tên máy chủ |
| `DEPLOY_SSH_USER` | có | User ở bước 10.2 |
| `DEPLOY_SSH_KEY` | có | Toàn bộ nội dung file khóa riêng `velocity-deploy`, kể cả dòng `BEGIN` và `END` |
| `DEPLOY_SSH_KNOWN_HOSTS` | có | Kết quả lệnh `ssh-keyscan` ở bước 10.2 |
| `DEPLOY_PATH` | có | Đường dẫn thư mục clone trên máy chủ, ví dụ `/opt/VelocityAI` |
| `DEPLOY_SSH_PORT` | không | Cổng SSH, mặc định `22` |

Không cần secret nào cho GHCR: workflow dùng `GITHUB_TOKEN` mà GitHub tự cấp cho mỗi lần chạy,
và máy chủ tải image bằng chính token đó (token hết hạn khi lần chạy kết thúc, không lưu lại
trên máy chủ).

Các khóa của app (`BETTER_AUTH_SECRET`, `GITHUB_APP_*`, khóa AI...) **không** đặt trên GitHub:
chúng vẫn nằm trong `deploy/.env` trên máy chủ.

### 10.4 Biến cần đặt

Cùng trang đó, **tab Variables → New repository variable**. Đây là các giá trị không bí mật.

| Biến | Bắt buộc | Giá trị |
|---|---|---|
| `DEPLOY_ENABLED` | có | `true` để bật triển khai tự động. Bỏ hoặc đổi giá trị khác để tắt |
| `APP_URL` | có | Giống hệt `APP_URL` trong `deploy/.env`. Được đóng vào image lúc build |
| `NEXT_PUBLIC_GITHUB_APP_NAME` | nên có | Giống giá trị trong `deploy/.env` |
| `DEPLOY_RUN_MIGRATIONS` | không | Đặt `false` để bỏ bước sao lưu và migration |
| `DEPLOY_PLATFORM` | không | Mặc định `linux/amd64`. Máy chủ ARM đặt `linux/arm64` (build chậm hơn nhiều) |

### 10.5 Chạy thử, quay về bản cũ

- Chạy tay: tab **Actions → Deploy → Run workflow**, chọn nhánh `main`.
- Quay về bản trước: mở một lần chạy **Deploy** thành công trước đó, bấm **Re-run jobs** và
  chọn job **Deploy to server**. Migration không tự lùi lại: nếu bản mới đã đổi database, khôi
  phục từ bản sao lưu trong `deploy/backups/` (mục 7).
- Muốn bấm duyệt trước mỗi lần triển khai: **Settings → Environments → production →
  Required reviewers**. Môi trường `production` được tạo ở lần chạy Deploy đầu tiên.
- Nếu app không "healthy" trong 5 phút, job báo lỗi. Khi đó máy chủ vẫn đang chạy bản mới; xem
  `docker compose logs app` rồi sửa, hoặc quay về bản trước như trên.

### 10.6 Còn Render thì sao

Workflow này không đụng tới Render. Render vẫn tự triển khai từ `main` theo cấu hình trên
dashboard của nó. Khi máy chủ của bạn đã chạy ổn, tắt **Auto-Deploy** trên Render (hoặc xóa
service) để mỗi lần gộp không triển khai ra hai nơi.

### 10.7 Lưu ý

- Mỗi lần triển khai ghi thêm hai bản dump vào `deploy/backups/`. Thỉnh thoảng xóa bớt bản cũ
  (sau khi đã chép ra máy khác).
- Image khoảng 2,5 GB. Lúc chuyển bản, máy chủ cần đủ chỗ cho cả bản cũ và bản mới; sau khi bản
  mới chạy, script xóa image cũ.
- Lần build đầu trên GitHub mất khoảng 10 phút; các lần sau nhanh hơn nhờ cache.

## 11. Theo dõi lần gọi AI bằng Langfuse (tuỳ chọn)

Velocity có thể gửi mỗi lần gọi AI (PRD, task, làm rõ, review PR, Agent, trợ lý) sang
[Langfuse](https://langfuse.com): prompt, kết quả, model, số token và chi phí. Mỗi lần review PR
còn gửi điểm `pr-compliance` (0 đến 100), nên bạn xem được điểm review thay đổi thế nào theo
thời gian và theo prompt.

Mặc định tắt. Chỉ bật khi đặt đủ ba biến trong `deploy/.env`:

| Biến | Ý nghĩa |
| --- | --- |
| `LANGFUSE_PUBLIC_KEY` | Public key của project trong Langfuse (`pk-lf-...`) |
| `LANGFUSE_SECRET_KEY` | Secret key (`sk-lf-...`) |
| `LANGFUSE_BASE_URL` | Địa chỉ Langfuse, ví dụ `https://langfuse.example.com` |

Thiếu một trong ba biến thì app không gửi gì đi và chạy như cũ. Khi bật, log của app có dòng
`[langfuse] tracing AI calls to ...` lúc khởi động.

**Tự chạy Langfuse.** Langfuse cần Postgres, ClickHouse, Redis và một kho file kiểu S3, nên nó
không nằm chung `deploy/docker-compose.yml` của Velocity. Làm theo hướng dẫn Docker Compose
chính thức của Langfuse trên một máy (hoặc cùng máy, cổng khác), tạo project, lấy hai key rồi
điền ba biến trên và chạy lại `docker compose up -d app`.

**Lưu ý.** Prompt gửi đi có PRD và code trong repo của bạn. Dùng Langfuse bạn tự chạy, hoặc
chấp nhận việc dữ liệu đó nằm trên Langfuse Cloud. Lần chạy Agent cũng được ghi, kể cả khi
người dùng dùng key AI của riêng họ.

## 12. Sandbox: chạy build và test trước khi Agent mở PR (tuỳ chọn)

Khi bật, mỗi lần bấm mở PR trên trang Agent, Velocity tải bản chụp repo (nhánh PR đang có, hoặc
nhánh mặc định), chép các file Agent viết lên trên, rồi chạy build và test trong container
`sandbox` riêng. Kết quả nằm cuối mô tả PR:

- Qua: PR mở như thường, ghi "Build and tests passed".
- Lỗi hoặc quá giờ: PR mở ở dạng **draft**, kèm 60 dòng log cuối.
- Sandbox không chạy được (tắt, bận, repo quá lớn): PR mở như thường, ghi lý do.

Sandbox không bao giờ chặn việc mở PR.

**Bật lên.** Thêm vào `deploy/.env`:

```bash
COMPOSE_PROFILES=sandbox            # dùng cả Caddy thì: COMPOSE_PROFILES=caddy,sandbox
SANDBOX_URL=http://sandbox:8080
SANDBOX_TOKEN=$(openssl rand -hex 32)   # dán giá trị thật, không để nguyên lệnh
```

rồi chạy `docker compose up -d --build`. Lần triển khai tự động sau cũng giữ sandbox chạy nhờ
`COMPOSE_PROFILES`.

**Nó chạy gì.** Mặc định (`deploy/sandbox/run-checks.sh`): cài thư viện theo lockfile (pnpm,
yarn hoặc npm), rồi chạy script `build` và `test` nếu `package.json` có. Repo không phải
JavaScript thì đặt `SANDBOX_COMMAND`, ví dụ `SANDBOX_COMMAND=make test`. Ảnh sandbox chỉ có
Node 22; ngôn ngữ khác cần sửa `deploy/sandbox/Dockerfile`.

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `SANDBOX_TIMEOUT_SECONDS` | `600` | Thời gian tối đa cho một lần chạy |
| `SANDBOX_COMMAND` | trống | Lệnh thay cho `run-checks.sh` |
| `SANDBOX_MEMORY`, `SANDBOX_CPUS` | `4g`, `2` | Giới hạn RAM và CPU của container |
| `SANDBOX_MAX_REPO_MB` | `50` | Repo nén lớn hơn thì bỏ qua bước kiểm tra |

**An toàn.** Sandbox chạy code trong repo của bạn và code Agent viết, nên:

- Nó nằm trên mạng `sandbox` riêng: gọi được app và internet (để cài thư viện), không thấy
  Postgres, Redis hay Inngest. Không mở cổng nào ra ngoài.
- Chạy bằng user thường, bỏ mọi quyền đặc biệt (`cap_drop: ALL`), giới hạn RAM, CPU và số tiến
  trình. Mỗi lần chạy dùng thư mục tạm, xóa ngay sau đó.
- Token GitHub ở lại trong app: app tự tải repo rồi gửi file nén sang sandbox. Lệnh build không
  thấy `SANDBOX_TOKEN` trong biến môi trường, nhưng code chạy trong container vẫn có thể đọc
  được nó; token này chỉ dùng để gọi chính sandbox.
- Mỗi lúc chỉ chạy một lần kiểm tra. Lần bấm thứ hai trong lúc đó mở PR kèm ghi chú "đang bận".

## 13. Tìm code theo nghĩa bằng pgvector (tuỳ chọn)

Khi bật, Velocity chia code của mỗi repo đã kết nối thành từng đoạn khoảng 60 dòng, tạo
embedding cho từng đoạn và lưu vào bảng `code_chunk` (cột `vector(1536)`, chỉ mục HNSW). Mỗi lần
Agent chạy, Velocity tìm các đoạn gần nghĩa nhất với yêu cầu và đưa vào prompt, nên Agent thấy
được code thật chứ không chỉ bản tóm tắt vài file.

- Chỉ mục được dựng lại ở nền sau khi tạo bản tóm tắt repo, và sau mỗi lần nhánh mặc định có
  commit mới. File nào không đổi (cùng git blob) thì không tạo lại embedding.
- Mặc định tối đa 500 file và 4000 đoạn mỗi lần (`CODE_SEARCH_MAX_FILES`,
  `CODE_SEARCH_MAX_CHUNKS`).
- Embedding dùng `EMBEDDING_MODEL` (mặc định `text-embedding-3-small`) qua cùng
  `OPENAI_API_KEY` / `OPENAI_BASE_URL` với phần AI khác. Model phải trả vector 1536 chiều.
  OpenRouter có thể không hỗ trợ embedding; khi đó trỏ `OPENAI_BASE_URL` tới máy chủ khác có
  `/embeddings`.

### 13.1 Chuyển một database đang chạy sang image có pgvector

`deploy/docker-compose.yml` giờ dùng `pgvector/pgvector:1.0.0-pg17` thay cho
`postgres:17-alpine`. Cùng Postgres 17 nên dữ liệu đọc được ngay, nhưng image cũ dùng Alpine
(musl) còn image mới dùng Debian (glibc), hai bên sắp xếp chữ khác nhau. Vì vậy phải dựng lại
chỉ mục một lần, nếu không các chỉ mục trên cột chữ có thể trả kết quả sai.

Làm theo thứ tự, trên máy chủ, trong thư mục `deploy/`:

```bash
# 1. Sao lưu (mục 7)
./backup.sh

# 2. Chạy Postgres bằng image mới, giữ nguyên volume
docker compose up -d postgres

# 3. Dựng lại chỉ mục cho cả hai database
docker compose exec postgres psql -U velocity -d velocity -c "REINDEX DATABASE velocity;"
docker compose exec postgres psql -U velocity -d inngest -c "REINDEX DATABASE inngest;"

# 4. Chạy migration 0019 (tạo extension vector và bảng code_chunk)
docker compose run --rm migrate

# 5. Bật tính năng: thêm CODE_SEARCH_ENABLED=true vào deploy/.env, rồi
docker compose up -d app
```

Nếu bật tự triển khai (mục 10), hãy làm các bước trên trước lần triển khai đầu tiên có thay
đổi này, vì workflow tự chạy migration nhưng không chạy `REINDEX`.

**Postgres thuê (Render, Neon, Supabase...)**: các dịch vụ này có sẵn pgvector. Chạy
migration như thường (`pnpm db:migrate` với `DATABASE_URL` của bạn); migration 0019 tự chạy
`CREATE EXTENSION IF NOT EXISTS vector`. Nếu user của bạn không có quyền tạo extension, chạy
câu đó bằng user quản trị trước.

**Máy dev**: `docker compose up -d postgres` sẽ đổi image cho volume `pg17_data`. Chạy
`docker compose exec postgres psql -U postgres -d shipflow -c "REINDEX DATABASE shipflow;"`
một lần, rồi `pnpm db:migrate`.

Database không có pgvector thì migration 0019 báo lỗi và không đổi gì (migration chạy trong
một transaction).


# Kịch bản test Velocity AI (sau khi dọn gọn)

Năm kịch bản dưới đây dùng để thử tay bản Velocity AI đã dọn gọn (không còn thanh toán,
Copilot, Pusher; giữ Agent với Redis để chạy tiếp, và Inngest có đường dự phòng). Kịch bản 1 là luồng đầy
đủ "tạo một application với Velocity"; bốn kịch bản sau đi sâu từng phần.

Mỗi bước ghi **Làm gì**, **Kết quả mong đợi** và, khi cần, **Nếu lỗi thì xem gì**.

---

## Chuẩn bị chung (làm một lần)

### Phần mềm

- Node.js 22, pnpm 10 (`corepack enable`), Docker (cho Postgres và Inngest dev server).
- Tài khoản ngrok nếu muốn GitHub gửi webhook về máy (cần cho review PR tự động).

### Biến môi trường

```bash
./setup.sh            # tạo .env từ .env.example và liên kết vào từng package
```

Điền trong `.env`:

| Biến | Bắt buộc | Ghi chú |
|------|----------|---------|
| `DATABASE_URL` | có | Mặc định `postgres://postgres:postgres@localhost:5432/shipflow` khớp với docker compose |
| `BETTER_AUTH_SECRET` | có | Chuỗi ngẫu nhiên từ 32 ký tự |
| `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL` | có | `http://localhost:3000` (hoặc domain ngrok nếu test webhook) |
| `OPENAI_API_KEY` (hoặc `OPENROUTER_API_KEY`) | có | Khóa của server, dùng cho làm rõ yêu cầu, PRD, task, review PR, trợ lý |
| `OPENAI_MODEL` | không | Mặc định `gpt-4o-mini` |
| `INNGEST_DEV` | có khi chạy local | Đặt `1` để gửi sự kiện tới Inngest dev server |
| `INNGEST_SERVE_ORIGIN` | có khi Inngest chạy trong Docker | `http://host.docker.internal:3000` |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `NEXT_PUBLIC_GITHUB_APP_NAME` | có cho kịch bản 1, 4 | Lấy từ GitHub App |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | không | Chỉ khi muốn đăng nhập bằng GitHub |
| `AGENT_KEY_ENCRYPTION_SECRET` | không | Không đặt thì dùng `BETTER_AUTH_SECRET` để mã hóa khóa của Agent |
| `REDIS_URL` (hoặc `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) | có cho kịch bản 4 bước 5 | Redis tự chạy: `docker compose up -d redis` rồi đặt `REDIS_URL=redis://localhost:6379`. Hoặc dùng Upstash. Có thì Agent chạy tiếp được sau khi tải lại trang; không có thì Agent vẫn chạy nhưng tải lại trang sẽ dừng lần chạy |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | không | Chỉ cần nếu test gửi email mời |

Không cần nữa: `RAZORPAY_*`, `PUSHER_*`, `NEXT_PUBLIC_PUSHER_*`, `QSTASH_*`.

### GitHub App (cho kịch bản 1 và 4)

1. Tạo một GitHub App mới (Settings → Developer settings → GitHub Apps).
2. Quyền repository: **Contents: Read & write**, **Pull requests: Read & write**,
   **Issues: Read & write** (để đăng bình luận review), **Metadata: Read**.
3. Đăng ký sự kiện **Pull request**.
4. Webhook URL: `https://<domain-ngrok-của-bạn>/api/github/webhook`, secret trùng với
   `GITHUB_WEBHOOK_SECRET`.
5. Setup URL / Callback URL: `https://<domain>/api/github/callback`.
6. Tạo private key, dán vào `GITHUB_APP_PRIVATE_KEY` (một dòng có `\n` cũng được).
7. Chuẩn bị một **repo thử nghiệm** (có thể trống hoặc chỉ có README) để Agent viết code vào.

Lưu ý: script `pnpm dev:all` dùng domain ngrok trong biến `NGROK_DOMAIN` của `.env`. Đặt
domain ngrok của bạn vào đó, hoặc tự chạy `ngrok http 3000` ở terminal khác.

### Khởi động

```bash
pnpm install --frozen-lockfile
docker compose up -d          # Postgres :5432, Inngest dev UI :8288
pnpm db:migrate               # áp toàn bộ migration, gồm 0017 (DB local mới thì an toàn)
pnpm dev                      # app ở http://localhost:3000
```

**Kết quả mong đợi:** mở `http://localhost:8288` thấy app `shipflow-ai` với 4 hàm
(`generate-prd`, `generate-tasks`, `generate-tasks-on-failure`, `review-pull-request`).

**Nếu lỗi thì xem gì:** Inngest không thấy app thì kiểm tra `INNGEST_SERVE_ORIGIN`, và
`curl http://localhost:3000/api/inngest` phải trả JSON.

---

## Kịch bản 1: Tạo một application với Velocity từ đầu đến cuối

**Mục tiêu:** từ một ý tưởng, Velocity làm rõ yêu cầu, viết PRD, sinh task, Agent viết code
vào một PR trên GitHub, AI review PR theo tiêu chí trong PRD, Agent sửa theo nhận xét, rồi
duyệt và ship.

**Ví dụ dùng xuyên suốt:** ứng dụng "Todo list có lọc theo trạng thái" bằng Next.js trong
repo thử nghiệm.

**Điều kiện trước:** đã làm phần Chuẩn bị chung, có GitHub App, có ngrok trỏ về `:3000`,
`BETTER_AUTH_URL` và `NEXT_PUBLIC_APP_URL` đặt theo domain ngrok, và có một khóa OpenAI,
Anthropic hoặc Google riêng cho Agent.

| # | Làm gì | Kết quả mong đợi | Nếu lỗi thì xem gì |
|---|--------|------------------|--------------------|
| 1 | Mở `/`, chọn đăng ký bằng email và mật khẩu | Chuyển sang `/sign-in`, đăng ký xong vào app; menu trái hiện tên workspace (không có ô chuyển tổ chức, không có mục Billing) | Lỗi 500 khi đăng ký: kiểm tra `DATABASE_URL`, đã chạy `pnpm db:migrate` chưa |
| 2 | Vào `/projects`, tạo project "Todo App" | Project hiện trong danh sách; không có thông báo giới hạn theo gói | Có thông báo "Upgrade": báo lại, vì giới hạn gói đã bị gỡ |
| 3 | Vào `/github`, bấm kết nối GitHub App, cài vào repo thử nghiệm, rồi kết nối repo với project "Todo App" | Repo hiện trong danh sách của project | Popup không đóng: kiểm tra Callback URL của GitHub App và `NEXT_PUBLIC_GITHUB_APP_NAME` |
| 4 | Ở bảng repo, bấm **Index repo** (hoặc mở khung trợ lý → Draft a change → Index repo) | Hiện "Indexed · N files · <stack>" | Lỗi: kiểm tra `OPENAI_API_KEY` và quyền Contents của GitHub App |
| 5 | Vào `/features/new`, tạo feature "Todo list có lọc theo trạng thái", mô tả 2–3 câu | Mở trang feature, tab làm rõ yêu cầu; AI hỏi câu đầu tiên. Trạng thái `clarifying` | AI không trả lời: kiểm tra khóa server và log terminal |
| 6 | Trả lời 2–4 câu hỏi của AI (người dùng, vấn đề, tiêu chí thành công, phạm vi) | Khi AI đủ thông tin, trạng thái sang `prd_generating`, trang hiện tiến độ tạo PRD | Kẹt ở `prd_generating` quá 2 phút: mở `http://localhost:8288` xem lần chạy `generate-prd`; xem kịch bản 5 |
| 7 | Chờ PRD xong | Trạng thái `prd_ready`; tab PRD có vấn đề, mục tiêu, user stories, tiêu chí chấp nhận, rủi ro, ước lượng giờ. Danh sách `/features` tự cập nhật trong khoảng 10 giây | Lần chạy lỗi: feature quay về `clarifying` (hành vi mới), bấm tạo PRD lại |
| 8 | (Tùy chọn) Dùng ô "Edit with AI" sửa PRD, ví dụ "thêm tiêu chí: lọc giữ nguyên khi tải lại trang" | PRD cập nhật, phiên bản không đổi cho tới khi tạo lại | — |
| 9 | Bấm **Approve PRD** hoặc **Approve & generate tasks** (tài khoản là owner nên đủ quyền) | Trạng thái `in_progress`, sau đó `tasks_ready`; tab Tasks có 4–10 task, mỗi task có loại, ưu tiên, giờ ước lượng, người được giao | Kẹt ở `in_progress`: xem lần chạy `generate-tasks` trong Inngest; lỗi hết lượt thử thì feature về `prd_ready` |
| 10 | Vào `/agent`, bấm biểu tượng khóa, thêm khóa OpenAI, Anthropic hoặc Google của bạn, chọn model | Khóa lưu thành công, nút gửi không còn bị khóa | Báo lỗi lưu khóa: kiểm tra `BETTER_AUTH_SECRET` (dùng để mã hóa) |
| 11 | Ở `/agent`, chọn repo thử nghiệm và feature "Todo list…", gõ "Implement all tasks for this feature" rồi gửi | Agent stream: tóm tắt, kế hoạch, rồi từng file (đường dẫn và nội dung) hiện dần | Báo lỗi ngay: thường là khóa sai hoặc model không có quyền; đọc thông báo lỗi trên màn hình |
| 12 | Khi Agent xong, bấm **Create pull request** (hoặc "Raise PR"), giữ tiêu đề gợi ý, xác nhận | Mở được PR trên GitHub ở nhánh `feature/<slug>`; trong app, tin nhắn đổi sang "Open #N" | Lỗi quyền: GitHub App cần Contents và Pull requests ghi |
| 13 | Chờ webhook (ngrok phải đang chạy) | Trong vòng 1–2 phút, feature sang `in_review`; trên PR có bình luận "VelocityAI Review" với điểm tuân thủ PRD và danh sách nhận xét | Không có review: xem tab Recent Deliveries của GitHub App (mã 200?), log `[github-webhook]` ở terminal, lần chạy `review-pull-request` trong Inngest |
| 14 | Mở `/reviews`, bấm vào lượt review mới | Ngăn chi tiết hiện điểm, tóm tắt, danh sách nhận xét; có nút **Fix with Agent** nếu còn nhận xét chưa xử lý | Không thấy lượt review: kiểm tra PR có được liên kết với feature (nhánh `feature/<slug>`) |
| 15 | Bấm **Fix with Agent** | Mở `/agent`, đã chọn đúng repo và feature, ô nhập có sẵn danh sách nhận xét (file, dòng, vấn đề, cách sửa); thanh địa chỉ chỉ còn `/agent` | Ô nhập trống: báo lại kèm đường dẫn đã mở |
| 16 | Gửi yêu cầu, chờ Agent xong, bấm tạo hoặc cập nhật PR | Agent thêm **commit thứ hai vào cùng PR** (không mở PR mới) | Mở PR mới thay vì cập nhật: kiểm tra feature đã chọn trên `/agent` có đúng feature của PR không |
| 17 | Chờ review chạy lại | Lượt review mới (cycle 2) trên PR và ở `/reviews`; điểm tăng hoặc ít nhận xét hơn. Có thể bấm **Resolve** cho từng nhận xét đã xử lý | — |
| 18 | Khi review đạt, feature tự sang `approved`. Chuyển tất cả task sang Done (ở `/tasks` hoặc tab Tasks), rồi ở **Release Verification Checklist** trên trang feature bấm **Ship**. Nếu feature còn ở `in_review` mà không còn nhận xét chặn, bấm **Approve release** trước | Trạng thái chuyển `shipped`; checklist đủ tiêu chí | Nút Ship bị khóa: còn task chưa Done hoặc feature chưa ở `approved` |
| 19 | Merge PR trên GitHub | Repo context được làm mới tự động (lần index sau hiện commit mới) | — |

**Đạt khi:** đi hết 19 bước không phải sửa tay dữ liệu, PR trên GitHub có code chạy được
cho tính năng Todo, và không lúc nào xuất hiện thông báo về gói, credit hay "Upgrade".

---

## Kịch bản 2: Tạo PRD, sửa, tạo lại và duyệt

**Mục tiêu:** kiểm tra vòng đời PRD và hàm xử lý lỗi mới cho `generate-prd`.

**Điều kiện trước:** app và Inngest dev server đang chạy, có một project.

| # | Làm gì | Kết quả mong đợi |
|---|--------|------------------|
| 1 | Tạo feature mới, trả lời AI tới khi PRD được tạo | `clarifying` → `prd_generating` → `prd_ready` |
| 2 | Ở tab PRD, bấm tạo lại PRD (Regenerate) | Trạng thái về `prd_generating`, xong thì PRD lên phiên bản 2, task cũ (nếu có) bị xóa |
| 3 | Bấm hủy khi đang tạo PRD (Cancel) | Trạng thái về `clarifying`, không lưu PRD dở dang |
| 4 | Tạo lại, rồi bấm Approve | PRD bị khóa: nút Regenerate không còn tác dụng; task bắt đầu được tạo |
| 5 | Thử lỗi: đặt tạm `OPENAI_API_KEY=sai`, khởi động lại `pnpm dev`, tạo PRD cho feature khác | Inngest thử lại 2 lần rồi dừng; feature tự về `clarifying` (trước đây bị kẹt ở `prd_generating`). Trả lại khóa đúng sau khi thử |
| 6 | Bấm tạo PRD 6 lần liên tiếp trong 1 phút | Các lần 2–5 báo PRD đang được tạo; lần thứ 6 báo "You're generating PRDs too quickly" (giới hạn tần suất cố định 5 lần mỗi phút vẫn còn) |

**Nếu lỗi thì xem gì:** trang Runs của Inngest (`http://localhost:8288`) cho biết bước nào
lỗi; log terminal có dòng `[jobs]` nếu đang chạy đường dự phòng.

---

## Kịch bản 3: Sinh task và giao việc

**Mục tiêu:** kiểm tra `generate-tasks`, việc giao task theo chuyên môn và khôi phục khi lỗi.

**Điều kiện trước:** một feature ở `prd_ready`. Nên có 2 thành viên trong workspace (mời
thêm một tài khoản qua `/settings/team`).

| # | Làm gì | Kết quả mong đợi |
|---|--------|------------------|
| 1 | Ở `/settings/team`, đặt chuyên môn: bạn là `frontend`, thành viên kia là `backend` | Lưu thành công |
| 2 | Duyệt PRD | `in_progress` → `tasks_ready`; task loại frontend giao cho bạn, backend giao cho người kia |
| 3 | Mở `/tasks`, kéo một task sang cột khác | Trạng thái task đổi; tải lại trang vẫn giữ |
| 4 | Ở tab Tasks của feature, bấm tạo lại task (trigger task generation) | Bộ task cũ được thay, không bị nhân đôi |
| 5 | Bấm tạo task rồi hủy ngay (Cancel task generation) | Trạng thái về `prd_ready` |
| 6 | Tài khoản thứ hai đăng nhập sau khi nhận lời mời | Menu trái của tài khoản đó hiện ô chuyển tổ chức (vì thuộc 2 workspace); chuyển qua lại được. Trang Settings không còn form tạo tổ chức |

---

## Kịch bản 4: Agent với khóa riêng, Fix with Agent và Open in Agent

**Mục tiêu:** kiểm tra phần thay thế Copilot.

**Điều kiện trước:** repo đã kết nối và đã index; có một feature có task và một PR đã
được review có nhận xét (có thể dùng kết quả kịch bản 1).

| # | Làm gì | Kết quả mong đợi |
|---|--------|------------------|
| 1 | Vào `/agent` khi chưa có khóa nào | Gửi yêu cầu thì mở hộp thoại nhập khóa |
| 2 | Nhập khóa sai, gửi một yêu cầu | Hiện thông báo lỗi từ nhà cung cấp; không treo; tin nhắn đã gửi vẫn còn |
| 3 | Sửa khóa đúng, gửi yêu cầu dài (ví dụ "build the whole app") rồi bấm dừng giữa chừng | Giữ lại phần đã sinh, có thông báo "Generation stopped" |
| 4 | Gửi một yêu cầu, trong lúc đang chạy chuyển sang trang `/features` rồi quay lại `/agent` | Lần chạy vẫn tiếp tục và hoàn tất (store nằm ngoài trang) |
| 5 | Đặt `REDIS_URL` (hoặc `UPSTASH_REDIS_REST_*`), khởi động lại app. Gửi một yêu cầu dài, trong lúc chạy tải lại cả trang (F5) | Sau khi tải lại, Agent nối lại lần chạy và tiếp tục hiện file cho tới khi xong; không mất phần đã sinh. Nếu không đặt hai biến này thì lần chạy dừng, lịch sử chat vẫn còn |
| 6 | Mở khung trợ lý (nút góc dưới) → phần soạn thay đổi, chọn repo và feature, gõ một yêu cầu, bấm **Open in Agent** | Mở `/agent` đã chọn đúng repo, feature và có sẵn yêu cầu |
| 7 | Ở `/reviews`, mở review còn nhận xét, bấm **Fix with Agent**, gửi | Agent thêm commit vào PR của feature đó |
| 8 | Mở review không còn nhận xét mở (đã Resolve hết) | Không có nút Fix with Agent |
| 9 | Truy cập `/copilot` | Trang 404 (Copilot đã bị gỡ) |

---

## Kịch bản 5: Inngest tắt, đường dự phòng và không còn giới hạn gói

**Mục tiêu:** kiểm tra app vẫn chạy khi Inngest không chạy, và mọi phần thanh toán đã biến mất.

**Điều kiện trước:** app đang chạy, có project.

| # | Làm gì | Kết quả mong đợi | Nếu lỗi thì xem gì |
|---|--------|------------------|--------------------|
| 1 | `docker compose stop inngest` (giữ `INNGEST_DEV=1`) | Inngest dev UI không mở được | — |
| 2 | Tạo feature, trả lời AI tới khi đủ thông tin | Terminal in dòng `[jobs] inngest send failed for "feature/clarification-complete", running inline`; feature vẫn đi tới `prd_ready` (không kẹt ở `prd_generating`) | Vẫn kẹt: kiểm tra log có dòng `[jobs]` không; nếu không có thì sự kiện đã gửi được tới đâu đó (kiểm tra `INNGEST_EVENT_KEY` có đang đặt nhầm không) |
| 3 | Duyệt PRD | Terminal in dòng tương tự cho `prd/approved`; feature tới `tasks_ready` | — |
| 4 | Đẩy một commit vào PR đã liên kết (cần ngrok) | Terminal in `inngest enqueue failed, running review inline`; review vẫn được đăng lên PR | — |
| 5 | Mở `/features` ở một tab, tạo PRD ở tab khác | Tab đầu tự cập nhật trạng thái trong khoảng 10 giây, hoặc ngay khi quay lại tab | — |
| 6 | Tạo 5 project, 10 feature, mời 5 thành viên, kết nối 3 repo | Không có thông báo giới hạn theo gói hay "Upgrade" | — |
| 7 | Truy cập `/billing`, `/api/razorpay/webhook`, `/api/pusher/auth` | Đều trả 404 | — |
| 8 | Mở DevTools → Network khi dùng app | Không còn kết nối tới Pusher (`ws-*.pusher.com`) | — |
| 9 | `docker compose start inngest`, tạo PRD mới | Lần chạy hiện trong Inngest dev UI như bình thường | — |

---

## Kiểm tra tự động

```bash
pnpm test && pnpm check-types && pnpm lint && pnpm build
```

Playwright (`pnpm test:e2e`) cần tải trình duyệt Chromium (`pnpm test:e2e:install`); khi
dọn gọn chưa chạy được bộ này trong môi trường tự động vì không tải được Chromium.

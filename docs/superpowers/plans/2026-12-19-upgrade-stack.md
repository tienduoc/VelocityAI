# Nâng cấp toàn bộ stack VelocityAI lên bản mới nhất — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nâng mọi phụ thuộc của monorepo VelocityAI (gói npm ở mọi workspace, pnpm, Node, image Docker, GitHub Actions) lên bản mới nhất mà không đổi hành vi sản phẩm. Sau đó chứng minh bằng test, type-check, lint, build, e2e và một lần chạy thật (app + Inngest self-host).

**Architecture:** Nâng theo lớp, mỗi lớp là một commit trên nhánh `chore/upgrade-stack`, theo thứ tự:
1. Runtime và công cụ (Node, pnpm, CI).
2. Hạ tầng Docker.
3. Mọi bump minor/patch.
4. Từng nhóm bump có breaking change: TypeScript, ESLint, AI SDK, better-auth, thư viện UI, CLI.

Sau mỗi task, bốn cổng kiểm tra phải xanh, nên nếu có gì hỏng thì biết ngay lớp nào gây ra.

**Tech Stack:**
- Turborepo + pnpm workspaces
- Next.js 16 (App Router, `next build --webpack`), React 19, tRPC 11
- Drizzle + PostgreSQL, BetterAuth, Vercel AI SDK
- Inngest self-host (`inngest start`)
- CLI: commander + tsup
- ESLint flat config, Playwright, GitHub Actions, Docker Compose

**Spec:** Yêu cầu của người dùng ngày 2026-12-19: "upgrade all stack to the newest version". Không có tài liệu spec riêng; phiên bản đích và các ngoại lệ đã chốt nằm ở Global Constraints.

Nguồn breaking change:
- https://pnpm.io/migration
- https://ai-sdk.dev/docs/migration-guides/migration-guide-7-0
- https://eslint.org/docs/head/use/migrate-to-10.0.0
- https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/
- https://better-auth.com/docs/guides/1-7-upgrade-guide
- https://lucide.dev/guide/version-1
- https://daypicker.dev/next/upgrading
- https://motion.dev/changelog
- https://github.com/tj/commander.js/releases/tag/v15.0.0
- https://hub.docker.com/_/postgres (mục `PGDATA`)

## Global Constraints

**Nhánh và phiên bản đích**
- Nhánh `chore/upgrade-stack` được tạo từ HEAD `10da2ea` của `chore/self-host-inngest` (stack lên trên).
- "Mới nhất" là dist-tag `latest` trên npm đã phát hành ít nhất 24 giờ. Giữ mặc định `minimumReleaseAge: 1440` của pnpm 11+, không tắt.
- Ngoại lệ duy nhất: `typescript` ghim chính xác `6.0.3`, không lên 7.x. Lý do: `typescript-eslint@8.76` (bản mới nhất) có peer `typescript >=4.8.4 <6.1.0`.
- Giữ kiểu specifier hiện có của từng gói: gói đang ghim chính xác (`next`, `recharts`, `typescript`) vẫn ghim chính xác; gói dùng `^` vẫn dùng `^`.

**Runtime và công cụ**
- Node 26 LTS:
  - `.node-version` = `26`
  - root `engines.node` = `^22.18.0 || ^24.11.0 || >=26.0.0`
  - CLI `engines.node` = `>=22.12.0`
- pnpm `12.30.1`: `"packageManager": "pnpm@12.30.1"`. CI dùng `pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1` và không truyền `version`; action tự đọc `packageManager`.
- GitHub Actions:
  - `actions/checkout@v7`
  - `actions/setup-node@v7` với `node-version-file: .node-version` và `cache: pnpm`
  - `actions/upload-artifact@v7`
- Docker:
  - `postgres:19`, volume `pg19_data` mount ở `/var/lib/postgresql` (image 18+ đặt `PGDATA` ở `/var/lib/postgresql/<major>/docker`)
  - `inngest/inngest:v1.58.0`
  - Volume cũ `velocityai_pg_data` giữ nguyên làm bản lùi.

**Phạm vi**
- Không đổi hành vi sản phẩm. Chỉ được sửa tối thiểu khi API thư viện bắt buộc, và phải ghi rõ trong commit.
- Không làm ngoài phạm vi, chỉ ghi vào báo cáo cuối:
  - đổi `framer-motion` thành `motion`
  - chuyển tsup sang tsdown
  - xoá gói không dùng (`@better-auth/infra`, `@hookform/resolvers`, `recharts`, `react-day-picker`)
  - đổi danh sách model trong `apps/web/features/agent/providers.ts`
- Production trên Render giữ PostgreSQL 15. Plan chỉ ghi chú, không đụng production.

**Cổng kiểm tra**
- Sau mỗi task, bốn lệnh sau đều phải exit 0:
  - `pnpm test` (81 test hiện có đều pass; số test chỉ được tăng)
  - `pnpm check-types`
  - `pnpm lint` (`--max-warnings 0`)
  - `pnpm build`
- E2E chỉ chạy project `chromium` (Firefox và WebKit chạy trong CI). Tiêu chí: không có test fail mới so với baseline.

**Quy ước làm việc**
- Không in giá trị bí mật trong `.env`. Đọc khoá vào biến shell và không bao giờ `echo`, ví dụ:
  - `EK=$(grep -E '^INNGEST_EVENT_KEY=' .env | cut -d= -f2-)`
  - `SK=$(grep -E '^INNGEST_SIGNING_KEY=' .env | cut -d= -f2-)`
- Git Bash trên Windows:
  - Thêm Docker vào PATH bằng `export PATH="/c/Program Files/Docker/Docker/resources/bin:$PATH"`.
  - Lệnh `docker` có đường dẫn trong container cần tiền tố `MSYS_NO_PATHCONV=1`.
  - Dump và restore đi qua stdout/stdin (đã thử: 64 KB, 28 mục TABLE DATA đọc lại được).
- `S` = `C:/Users/tiend/AppData/Local/Temp/claude/d9a94661167a7a56/a50aec43-8e7e-47d0-8e96-5e6b5cc04bb1/scratchpad`. Thư mục này đã có `baseline/{test,check-types,lint}.log`.
- Đếm dữ liệu (dùng ở Task 0, 2, 7 và 10):
  `docker exec shipflow-postgres psql -U postgres -d shipflow -Atc "select 'user=' || (select count(*) from \"user\") || ' org=' || (select count(*) from organization) || ' account=' || (select count(*) from account) || ' project=' || (select count(*) from project)"`
- Commit và push:
  - Mỗi task kết thúc bằng một commit, message tiếng Anh theo Conventional Commits, kết thúc bằng dòng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Push ngay sau mỗi commit bằng `git push` (lần đầu: `git push -u origin chore/upgrade-stack`).
  - Không tạo PR.

## Review Focus

1. **Trợ lý AI trong app.** `runAssistantChat` đưa system prompt vào `messages`. AI SDK 7 từ chối điều này mặc định lúc chạy, và type-check không bắt được, nên người dùng chat sẽ nhận lỗi. Kỳ vọng: chat vẫn trả lời. Test: Task 6 Step 2.
2. **Deploy Render.** Node 26 không còn kèm corepack và Render có thể không cung cấp pnpm 12, nên build production có thể hỏng dù máy local xanh. Kỳ vọng: build sạch trên Linux với Node 26 + pnpm 12.30.1 chạy được. Test: Task 10 Step 5.
3. **Lint xanh giả.** `eslint-plugin-react@7.37.5` chưa hỗ trợ ESLint 10 (issue #3977, #3970), nên có thể crash hoặc âm thầm không chạy rule. Kỳ vọng: rule React, hooks và Next vẫn báo lỗi. Test: Task 5 Step 1.
4. **CLI `velocityai`.** commander 13+ ném lỗi khi định nghĩa short flag nhiều ký tự, làm mọi lệnh crash ngay lúc khởi động. Kỳ vọng: mọi lệnh đều hiện được `--help`. Test: Task 9 Step 1.
5. **Dữ liệu local khi đổi `postgres:15` sang `postgres:19`.** Thư mục dữ liệu không tương thích giữa hai bản, và image 18+ đổi `PGDATA`. Kỳ vọng: tài khoản đã đăng ký vẫn còn. Test: Task 2 Step 5.

---

### Task 0: Nhánh, baseline và sao lưu

**Files:**
- Create: `docs/superpowers/plans/2026-12-19-upgrade-stack.md` (file này)

- [ ] **Step 1: Dừng tiến trình đang giữ cổng 3000.** Đây là `pnpm start` (trong phiên tạo plan là task nền `b1p6mufth`). Kiểm: `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000` → `000`.
- [ ] **Step 2: Tạo nhánh, commit và push plan.**
  ```bash
  git switch -c chore/upgrade-stack
  git add docs/superpowers/plans/2026-12-19-upgrade-stack.md
  git commit -m "docs: add stack upgrade plan"
  git push -u origin chore/upgrade-stack
  ```
- [ ] **Step 3: Chạy baseline e2e.**
  ```bash
  pnpm exec playwright install chromium
  pnpm test:e2e --project=chromium > "$S/baseline/e2e-chromium.log" 2>&1
  ```
  Ghi lại số pass, fail và skip. Không sửa test đang fail.
- [ ] **Step 4: Ghi số liệu và dump DB Postgres 15.**
  - Chạy câu đếm dữ liệu, lưu vào `$S/baseline/pg-counts.txt`. Hiện tại: `user=1 org=1`.
  - Dump: `docker exec shipflow-postgres pg_dump -U postgres -d shipflow -Fc > "$S/pg15-shipflow.dump"`.
  - Kiểm: `docker exec -i shipflow-postgres pg_restore --list < "$S/pg15-shipflow.dump" | grep -c "TABLE DATA"` ra số lớn hơn 0.

### Task 1: Node 26, pnpm 12 và CI

**Files:**
- Create: `.node-version`
- Modify:
  - `package.json` (`packageManager`, `engines`)
  - `pnpm-workspace.yaml`, `pnpm-lock.yaml` (sinh lại)
  - `.github/workflows/ci.yml`, `.github/workflows/playwright.yml`
  - `README.md:597-598,725`, `CONTRIBUTING.md:11-12,91`

- [ ] **Step 1: Cài pnpm mới.** `npm install -g pnpm@12.30.1`. Kiểm: `pnpm -v` → `12.30.1`.
- [ ] **Step 2: Cập nhật phiên bản trong `package.json`.**
  - `"packageManager": "pnpm@12.30.1"`
  - `"engines": { "node": "^22.18.0 || ^24.11.0 || >=26.0.0" }`
  - Tạo `.node-version` với nội dung `26`.
- [ ] **Step 3: Thêm vào `pnpm-workspace.yaml`:**
  ```yaml
  allowBuilds:
    esbuild: true
    protobufjs: true
    sharp: true
  ```
- [ ] **Step 4: Cài lại.** `pnpm install` → exit 0.
  - Nếu một gói có build script chưa khai báo: đặt `true` khi gói đó tải hoặc biên dịch binary native, ngược lại đặt `false`. Ghi lý do vào commit.
  - Nếu gặp lỗi `blockExoticSubdeps`: dừng và báo người dùng, không tắt cài đặt này.
- [ ] **Step 5: Cập nhật hai workflow.**
  - `actions/checkout@v4` → `@v7`.
  - Dòng `pnpm/action-setup@fe02…` → `pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1`, và xoá khối `with: version: 9.0.0`.
  - `actions/setup-node@v4` → `@v7`; thay `node-version: 22` bằng `node-version-file: .node-version`; giữ `cache: pnpm`.
  - Trong `playwright.yml`: `actions/upload-artifact@v4` → `@v7`.
  - Kiểm: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W):/repo" -w /repo rhysd/actionlint:latest -color` → exit 0.
- [ ] **Step 6: Cập nhật tài liệu (tiếng Anh, giữ giọng văn hiện có).**
  - README.md:597-598 và CONTRIBUTING.md:11-12 → `**Node.js 26** (see .node-version; 22.18+ also works)` và `**pnpm 12** (npm install -g pnpm@12.30.1 — Node 26 no longer ships corepack)`.
  - README.md:725 và CONTRIBUTING.md:91: `Node 22 / pnpm 9` → `Node 26 / pnpm 12`.
- [ ] **Step 7: Chạy bốn cổng.** Tất cả exit 0.
- [ ] **Step 8: Commit và push.** Message: `chore: move toolchain to Node 26 and pnpm 12`.

### Task 2: Docker — Postgres 19 và ghim phiên bản Inngest

**Files:**
- Modify: `docker-compose.yml` (service `postgres`, image `inngest`, khối `volumes:`), `README.md:599`, `CONTRIBUTING.md:13`

- [ ] **Step 1: Sửa `docker-compose.yml`.**
  - `image: postgres:15` → `image: postgres:19`
  - `- pg_data:/var/lib/postgresql/data` → `- pg19_data:/var/lib/postgresql`
  - Trong khối `volumes:` cuối file: `pg_data:` → `pg19_data:`. Volume Docker `velocityai_pg_data` vẫn nằm trên đĩa, không bị xoá.
  - `image: inngest/inngest:latest` → `image: inngest/inngest:v1.58.0`
- [ ] **Step 2: Khởi động lại container.** `docker compose up -d`. Kiểm:
  - `docker inspect -f '{{.State.Health.Status}}' shipflow-postgres` → `healthy`
  - `docker exec shipflow-postgres postgres --version` → `PostgreSQL) 19.`
- [ ] **Step 3: Khôi phục dữ liệu.** `docker exec -i shipflow-postgres pg_restore -U postgres -d shipflow --no-owner --exit-on-error < "$S/pg15-shipflow.dump"` → exit 0.
- [ ] **Step 4: Chạy migration.** `pnpm db:migrate` → exit 0, không áp migration mới.
- [ ] **Step 5: Kiểm dữ liệu (Review Focus 5).** Chạy lại câu đếm dữ liệu. Kết quả phải giống hệt `$S/baseline/pg-counts.txt`.
- [ ] **Step 6: Kiểm Inngest.**
  - `docker inspect -f '{{.Config.Image}}' shipflow-inngest` → `inngest/inngest:v1.58.0`.
  - `curl -s http://127.0.0.1:8288/v0/gql -H 'content-type: application/json' -d '{"query":"{ apps { name functionCount } }"}'` → có `shipflow-ai` với `functionCount` = 4.
- [ ] **Step 7: Cập nhật tài liệu.** README.md:599 và CONTRIBUTING.md:13: `your own Postgres 15` → `your own Postgres 19`. README.md:103 và 146 nói về production nên giữ `PostgreSQL 15`.
- [ ] **Step 8: Chạy bốn cổng.** Tất cả exit 0.
- [ ] **Step 9: Commit và push.** Message: `chore(docker): move local Postgres to 19 and pin the Inngest image`.

### Task 3: Mọi bump minor và patch

**Files:**
- Modify: `package.json`, `apps/web/package.json`, `packages/*/package.json`, `pnpm-lock.yaml`

Loại trừ (để dành cho Task 4–9, tổng 24 gói):
- `typescript`, `@types/node`
- `eslint`, `@eslint/js`, `@next/eslint-plugin-next`, `eslint-plugin-react-hooks`, `globals`
- `ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`
- `better-auth` (bump minor nhưng có migration schema)
- `lucide-react`, `framer-motion`, `three`, `@types/three`, `recharts`, `react-day-picker`, `@hookform/resolvers`
- `commander`, `tsup`, `concurrently`, `dotenv`, `@better-auth/infra`

- [ ] **Step 1: Cập nhật trong range hiện có.** `pnpm -r update "!better-auth"`.
- [ ] **Step 2: Cập nhật các gói ghim chính xác.** `pnpm outdated -r --format json > "$S/outdated-step2.json"`. Với mỗi gói còn lại có `latest` cùng major với bản đang cài (ví dụ `next` đang ghim `16.1.0`) và không nằm trong danh sách loại trừ, chạy `pnpm -r update --latest <tên gói…>`.
- [ ] **Step 3: Kiểm danh sách còn lại.** `pnpm outdated -r` chỉ còn các gói trong danh sách loại trừ, cộng những bản phát hành dưới 24 giờ (ghi tên chúng vào commit). Kiểm: `pnpm --filter @shipflow/web list better-auth` → vẫn `1.6.x`.
- [ ] **Step 4: Cài browser cho Playwright mới.** `pnpm exec playwright install chromium`.
- [ ] **Step 5: Chạy bốn cổng.** Tất cả exit 0.
- [ ] **Step 6: Commit và push.** Message: `chore(deps): bump every package within its current major`.

### Task 4: TypeScript 6.0.3 và @types/node 26

**Files:**
- Modify — `"typescript": "6.0.3"` ở `package.json`, `apps/web/package.json`, `packages/{cli,database,eslint-config,logger,services,trpc}/package.json`
- Modify — `"@types/node": "^26.6.12"`:
  - ở `package.json`, `apps/web/package.json`, `packages/cli/package.json`, `packages/services/package.json`
  - thêm vào devDependencies của `packages/{database,logger,trpc}/package.json` (hiện chúng dựa vào bản ở root)
- Modify: `packages/typescript-config/base.json` (thêm `"types": ["node"]`), `apps/web/tsconfig.json` (xoá `"baseUrl": "."`)
- Create (chỉ khi cần): `apps/web/types/css.d.ts`

- [ ] **Step 1: Đổi phiên bản như trên, rồi `pnpm install`.**
- [ ] **Step 2: Chạy type-check lần đầu.** `pnpm check-types 2>&1 | tee "$S/ts6-first.log"`. Dự kiến có lỗi:
  - TS5101 (`baseUrl` đã deprecated) ở `apps/web`
  - Không tìm thấy `process`/`Buffer` ở các package Node, vì `types` mặc định giờ là `[]`
- [ ] **Step 3: Sửa cấu hình.**
  - `packages/typescript-config/base.json`: thêm `"types": ["node"]`.
  - `apps/web/tsconfig.json`: xoá `baseUrl`, giữ `paths` (đã là `./*`).
  - Nếu còn lỗi side-effect import file `.css` (do `noUncheckedSideEffectImports` giờ bật mặc định): tạo `apps/web/types/css.d.ts` chứa `declare module "*.css";` và đảm bảo file nằm trong `include`.
  - Không dùng `ignoreDeprecations`, không nới `strict`. Lỗi còn lại thì sửa tối thiểu trong code.
- [ ] **Step 4: Chạy bốn cổng.** Tất cả exit 0.
- [ ] **Step 5: Commit và push.** Message: `chore(deps): upgrade TypeScript to 6.0.3 and @types/node to 26`.

### Task 5: ESLint 10

**Files:**
- Create: `packages/eslint-config/test/next-config.test.mjs`
- Modify:
  - `packages/eslint-config/package.json` (phiên bản; script `"test": "node --test \"test/*.test.mjs\""`)
  - `packages/eslint-config/next.js` (rule react-hooks)
  - `apps/web/package.json` (`eslint`)
- Có thể sửa: file trong `apps/web` vi phạm 3 rule mới của `eslint:recommended`

**Interfaces:**
- Consumes: `export const nextJsConfig` từ `packages/eslint-config/next.js`

- [ ] **Step 1: Viết test bảo vệ (Review Focus 3).**
  ```js
  import assert from "node:assert/strict";
  import test from "node:test";
  import { fileURLToPath } from "node:url";
  import { ESLint } from "eslint";
  import { nextJsConfig } from "../next.js";

  const cwd = fileURLToPath(new URL(".", import.meta.url));
  const code = `import { useState } from "react";
  export function List({ items, flag }: { items: string[]; flag: boolean }) {
    if (flag) { useState(0); }
    return <ul>{items.map((i) => <li>{i}</li>)}<img src="/a.png" alt="" /></ul>;
  }
  `;

  test("next config still runs the React, hooks and Next rules", async () => {
    const eslint = new ESLint({ cwd, overrideConfigFile: true, overrideConfig: nextJsConfig });
    const [result] = await eslint.lintText(code, { filePath: `${cwd}/List.tsx` });
    const ruleIds = new Set(result.messages.map((m) => m.ruleId));
    assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
    for (const id of ["react/jsx-key", "react-hooks/rules-of-hooks", "@next/next/no-img-element"]) {
      assert.ok(ruleIds.has(id), `${id} did not fire; got: ${[...ruleIds].join(", ")}`);
    }
  });
  ```
- [ ] **Step 2: Chứng minh test hoạt động, trên ESLint 9.**
  - Thêm script `test` như phần Files.
  - `pnpm --filter @repo/eslint-config test` → PASS.
  - Đặt tạm `"react/jsx-key": "off"` trong `next.js` → FAIL với thông báo `react/jsx-key did not fire`. Hoàn tác.
- [ ] **Step 3: Nâng phiên bản.**
  - `packages/eslint-config/package.json`: `eslint` `^10.17.0`, `@eslint/js` `^10.0.1`, `@next/eslint-plugin-next` `^16.5.3`, `eslint-plugin-react-hooks` `^7.1.1`, `globals` `^17.15.0`
  - `apps/web/package.json`: `eslint` `^10.17.0`
  - Chạy `pnpm install`.
- [ ] **Step 4: Giữ bộ rule react-hooks cũ.** Trong `next.js`, thay `...pluginReactHooks.configs.recommended.rules` bằng `"react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "warn"`. Mục đích: không bật các rule React Compiler mới của v7. Để ghi vào báo cáo, đếm số cảnh báo của chúng một lần với cấu hình đầy đủ: `pnpm --filter @shipflow/web exec eslint . -f json -o "$S/react-hooks-v7-findings.json"` (dùng cấu hình tạm, rồi hoàn tác).
- [ ] **Step 5: Chạy lại test guard.** `pnpm --filter @repo/eslint-config test`.
  - PASS → sang Step 6.
  - Crash (`context.getSourceCode is not a function`, `sourceCode.getAllComments is not a function`) hoặc `react/jsx-key` không chạy:
    - Thêm `@eslint/compat` `^2.1.1` vào devDependencies.
    - Trong `next.js`, dùng `{ ...pluginReact.configs.flat.recommended, plugins: { react: fixupPluginRules(pluginReact) } }`.
    - Chạy lại test.
  - Vẫn fail: lùi `eslint` và `@eslint/js` về bản 9.x mới nhất (`pnpm view eslint@9 version`), giữ các bump còn lại, và ghi vào báo cáo "ESLint 10 bị chặn bởi eslint-plugin-react #3977".
- [ ] **Step 6: Sửa lỗi lint mới.** `pnpm lint`. Nếu `no-unassigned-vars`, `no-useless-assignment` hoặc `preserve-caught-error` báo lỗi trong `apps/web`, sửa code tối thiểu và không đổi hành vi. Với `preserve-caught-error`: thêm `{ cause: err }` khi rethrow `new Error(...)` trong `catch`. Không tắt rule.
- [ ] **Step 7: Chạy bốn cổng.** Tất cả exit 0; `pnpm test` giờ có thêm test của eslint-config.
- [ ] **Step 8: Commit và push.** Message: `chore(deps): upgrade ESLint to v10 and its plugins`.

### Task 6: AI SDK 7 và providers 4

**Files:**
- Create: `apps/web/features/ai/assistant-chat-prompt.ts`, `apps/web/features/ai/assistant-chat-prompt.test.ts`
- Modify:
  - `apps/web/features/ai/assistant-chat.ts:6-77`
  - `apps/web/package.json`: `ai` `^7.1.15`, `@ai-sdk/openai` `^4.0.141`, `@ai-sdk/anthropic` `^4.0.125`, `@ai-sdk/google` `^4.0.146`
- Modify — đổi option `system:` thành `instructions:` (`system` deprecated ở v7), tất cả trong `apps/web/features/`:
  - `ai/clarification-agent.ts:33`
  - `ai/impl-prompt-generator.ts:70,148`
  - `ai/prd-generator.ts:85,114`
  - `ai/task-generator.ts:64`
  - `copilot/server/agent.ts:84`
  - `copilot/server/repo-context.ts:131`
  - `agent/server/engine.ts:144` — chỉ khi đây là option của lời gọi AI SDK; field `system: string` ở dòng 111 là kiểu riêng của dự án, giữ nguyên.

**Interfaces:**
- Produces trong `assistant-chat-prompt.ts` (không import `server-only`, để test chạy được dưới tsx):
  - `export type AssistantChatMessage` và `export type RunAssistantChatInput`, chuyển nguyên văn từ `assistant-chat.ts`
  - `export const ASSISTANT_SYSTEM_PROMPT: string`, nguyên văn `SYSTEM_PROMPT` hiện tại
  - `export function buildAssistantChatPrompt(input: RunAssistantChatInput): { instructions: string; messages: ModelMessage[] }`
- `assistant-chat.ts` re-export hai type trên. `runAssistantChat(input: RunAssistantChatInput): Promise<{ reply: string }>` giữ nguyên chữ ký.

- [ ] **Step 1: Nâng phiên bản.** Sửa bốn gói trong `apps/web/package.json`, rồi `pnpm install`.
- [ ] **Step 2: Viết test (Review Focus 1).** Tạo `assistant-chat-prompt.test.ts` theo kiểu `features/auth/utils/index.test.ts`. Dữ liệu dùng chung, kiểu `RunAssistantChatInput`: `context` = `"ORG CONTEXT"`; `messages` = user `"hi"`, assistant `"hello"`, user `"status?"`.
  ```ts
  test("instructions carry the system prompt and the workspace context", () => {
    assert.equal(buildAssistantChatPrompt(input).instructions,
      `${ASSISTANT_SYSTEM_PROMPT}\n\n=== WORKSPACE CONTEXT ===\nORG CONTEXT`);
  });
  test("messages never contain a system-role message", () => {
    assert.deepEqual(buildAssistantChatPrompt(input).messages, input.messages);
  });
  test("AI SDK 7 generateText accepts the built prompt", async () => {
    // model: mock từ "ai/test" (bản v7, ví dụ MockLanguageModelV4) trả về một text part "ok"
    // và lưu options.prompt; tra đúng tên export và kiểu trả về của doGenerate qua Context7 /vercel/ai.
    const { text } = await generateText({ model, ...buildAssistantChatPrompt(input) });
    assert.equal(text, "ok");
    assert.equal(seenPrompt[0].role, "system");
    assert.equal(seenPrompt.filter((m) => m.role === "system").length, 1);
  });
  ```
- [ ] **Step 3: Xác nhận test fail.** `pnpm --filter @shipflow/web exec tsx --test features/ai/assistant-chat-prompt.test.ts` → FAIL vì không tìm thấy module `./assistant-chat-prompt`.
- [ ] **Step 4: Cài đặt.**
  - Viết `buildAssistantChatPrompt`: `instructions` = prompt + `\n\n=== WORKSPACE CONTEXT ===\n` + context; `messages` = map `{ role, content }`.
  - Sửa `runAssistantChat` thành `generateText({ model: openai(process.env.OPENAI_MODEL ?? "gpt-4o-mini"), ...buildAssistantChatPrompt(input) })`.
- [ ] **Step 5: Xác nhận test pass.** Chạy lại lệnh ở Step 3 → PASS (3 test).
- [ ] **Step 6: Đổi `system:` thành `instructions:`** ở các chỗ liệt kê trong Files. Nếu lời gọi nào báo lỗi type vì không nhận `instructions` (ví dụ `streamObject`), giữ `system:` ở chỗ đó và ghi vào commit.
- [ ] **Step 7: Sửa lỗi type còn lại và chạy bốn cổng.** Lỗi type do AI SDK 7 (đổi tên kiểu, thuộc tính `LanguageModelUsage` bị xoá) thì sửa theo migration guide. Bốn cổng exit 0.
- [ ] **Step 8: Commit và push.** Message: `chore(deps): upgrade AI SDK to v7 and pass system prompts as instructions`.

### Task 7: better-auth 1.7.31

**Files:**
- Modify: `apps/web/package.json` (`better-auth` `^1.7.31`)
- Modify: `packages/database/models/user.ts:63-64` (thêm `.unique()` cho `deviceCode` và `userCode`)
- Create (do drizzle-kit sinh): `packages/database/drizzle/0017_*.sql`, `packages/database/drizzle/meta/0017_snapshot.json`; Modify: `packages/database/drizzle/meta/_journal.json`

- [ ] **Step 1: Kiểm dữ liệu trùng trước khi nâng.**
  ```bash
  docker exec shipflow-postgres psql -U postgres -d shipflow -Atc "select count(*) from (select provider_id, account_id from account group by 1,2 having count(*) > 1) d"
  docker exec shipflow-postgres psql -U postgres -d shipflow -Atc "select (select count(*) from (select device_code from device_code group by 1 having count(*) > 1) a) + (select count(*) from (select user_code from device_code group by 1 having count(*) > 1) b)"
  ```
  Kỳ vọng `0` và `0`. Nếu khác: dừng và báo người dùng.
- [ ] **Step 2: Nâng phiên bản.** Sửa `better-auth` thành `^1.7.31`, rồi `pnpm install`.
- [ ] **Step 3: Sửa model.** `deviceCode: text("device_code").notNull().unique()` và `userCode: text("user_code").notNull().unique()`.
- [ ] **Step 4: Sinh migration.** `pnpm db:generate` phải tạo đúng một file `0017_*.sql`, chỉ chứa hai ràng buộc `UNIQUE` trên `device_code`. Nếu có câu lệnh khác: dừng và xem lại model.
- [ ] **Step 5: Áp migration.** `pnpm db:migrate` → exit 0. Kiểm: `docker exec shipflow-postgres psql -U postgres -d shipflow -Atc "select conname from pg_constraint where conrelid = 'device_code'::regclass and contype = 'u'"` → 2 dòng.
- [ ] **Step 6: Chạy bốn cổng.** Tất cả exit 0.
- [ ] **Step 7: Smoke test HTTP.** Chạy `pnpm start` ở nền với log ghi vào `$S/app.log`; đợi `/sign-in` trả 200. Mọi `POST` đều gửi kèm `-H 'origin: http://localhost:3000' -H 'content-type: application/json'`.
  - Device flow:
    - `POST /api/auth/device/code` với `{"client_id":"VelocityAI-cli","scope":"cli"}` → 200, có `device_code`, `user_code`, và `verification_uri` kết thúc bằng `/device`.
    - Cùng lệnh với `"client_id":"unknown-client"` → 4xx.
    - `POST /api/auth/device/token` với `{"grant_type":"urn:ietf:params:oauth:grant-type:device_code","device_code":"<từ trên>","client_id":"VelocityAI-cli"}` → 400, lỗi `authorization_pending`.
  - Email và session:
    - `POST /api/auth/sign-up/email` với `{"email":"upgrade-smoke@example.invalid","password":"<mật khẩu ngẫu nhiên 24 ký tự>","name":"Upgrade smoke"}` → 200.
    - `POST /api/auth/sign-in/email` → 200, có `set-cookie` chứa `session_token`.
    - `GET /api/auth/get-session` kèm cookie đó → `user.email` = `upgrade-smoke@example.invalid`.
  - Dọn dữ liệu smoke: xoá user, org tạo kèm (nếu có) và các dòng `device_code` có `user_id is null`, cho tới khi câu đếm dữ liệu khớp `$S/baseline/pg-counts.txt`. Dừng app.
- [ ] **Step 8: Commit và push.** Message: `chore(deps): upgrade better-auth to 1.7 and add unique device-code constraints`.

### Task 8: Thư viện UI

**Files:**
- Modify: `apps/web/package.json`:
  - `lucide-react` `^1.94.0`, `framer-motion` `^15.0.3`
  - `three` `^0.187.0`, `@types/three` `^0.187.0`
  - `recharts` `3.11.3` (ghim chính xác), `react-day-picker` `^10.0.3`
  - `@hookform/resolvers` `^7.0.22`
- Modify (chỉ khi type-check báo lỗi): `apps/web/components/ui/chart.tsx`, `apps/web/components/ui/calendar.tsx`

- [ ] **Step 1: Nâng phiên bản.** Sửa các gói trên, rồi `pnpm install`.
- [ ] **Step 2: Sửa lỗi type.** Chạy `pnpm check-types`, rồi:
  - `chart.tsx` (recharts 3): `Customized` và `CategoricalChartState` đã bị xoá; kiểu tooltip và legend đổi. Sửa kiểu tối thiểu, giữ nguyên các export.
  - `calendar.tsx` (react-day-picker 10): bỏ hoặc đổi các prop đã bị xoá (`fromMonth`, `toMonth`, `fromYear`, `toYear`, `fromDate`, `toDate`, `initialFocus`); giữ nguyên các export.
  - Nếu một trong hai file cần viết lại phần lớn: dừng và báo người dùng. Cả hai component hiện không được import ở đâu.
  - lucide 1.x: nếu tên icon nào bị đổi hoặc xoá, đổi theo https://lucide.dev/guide/version-1.
- [ ] **Step 3: Chạy bốn cổng.** Tất cả exit 0.
- [ ] **Step 4: Chạy e2e.** `pnpm test:e2e --project=chromium` → không có fail mới so với `$S/baseline/e2e-chromium.log`.
- [ ] **Step 5: Commit và push.** Message: `chore(deps): upgrade lucide-react, framer-motion, three, recharts and react-day-picker`.

### Task 9: CLI và công cụ còn lại

**Files:**
- Create: `packages/cli/src/cli-help.test.ts`
- Modify:
  - `packages/cli/package.json`: `commander` `^15.1.0`, `tsup` `^9.0.0`, `engines.node` `>=22.12.0`
  - `packages/cli/tsup.config.ts:6`: `target: "node22"`
  - `package.json`: `concurrently` `^10.1.0`, `@better-auth/infra` `^0.4.36`
  - `packages/database/package.json`: `dotenv` `^18.0.10` (bản 18 vẫn là CJS, hợp với package không có `"type": "module"`)

- [ ] **Step 1: Viết test (Review Focus 4).** Test chạy entry bằng tsx, không cần build: `spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", ...args], { cwd: <thư mục packages/cli>, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } })`.
  - `test("velocityai --help exits 0")`: `status === 0` và stdout chứa `Usage:`.
  - `test("velocityai --version prints the package version")`: stdout sau `trim()` bằng `version` trong `packages/cli/package.json`.
  - `test("every top-level command prints its help")`: lấy tên lệnh trong mục `Commands:` của `--help` (bỏ `help`); với mỗi tên, `<tên> --help` có `status === 0`. Thông báo lỗi kèm tên lệnh và stderr.
- [ ] **Step 2: Chạy test trên commander 12.** `pnpm --filter ./packages/cli test` → PASS. Lưu ý: root cũng tên `velocityai`, nên filter theo đường dẫn.
- [ ] **Step 3: Nâng phiên bản.** Sửa phiên bản, `engines` và tsup target như phần Files, rồi `pnpm install`.
- [ ] **Step 4: Chạy lại test.** `pnpm --filter ./packages/cli test` → PASS. Nếu commander báo lỗi định nghĩa option, sửa theo release notes v13–v15 và giữ nguyên tên flag dài.
- [ ] **Step 5: Build CLI.** `pnpm --filter ./packages/cli build && node packages/cli/dist/index.js --help` → exit 0. `head -1 packages/cli/dist/index.js` → `#!/usr/bin/env node`.
- [ ] **Step 6: Kiểm concurrently.**
  - `pnpm exec concurrently --version` → `10.`
  - `pnpm exec concurrently --names "a,b" --prefix-colors "cyan,yellow" "node -e 0" "node -e 0"` → exit 0. Đây là đúng các cờ mà `dev:all` dùng.
- [ ] **Step 7: Kiểm dotenv 18.** `pnpm db:migrate` → exit 0, không có migration mới.
- [ ] **Step 8: Chạy bốn cổng.** Tất cả exit 0.
- [ ] **Step 9: Commit và push.** Message: `chore(deps): upgrade commander, tsup, concurrently, dotenv and @better-auth/infra`.

### Task 10: Kiểm tra cuối và tài liệu

**Files:**
- Modify: `README.md:98-115` (cột phiên bản trong bảng stack), `README.md` mục deploy (khoảng dòng 735; thêm ghi chú cho Render)

- [ ] **Step 1: Cài sạch từ lockfile.** `pnpm install --frozen-lockfile` → exit 0. `pnpm outdated -r` chỉ còn `typescript` (giữ 6.0.3 có chủ đích) và các bản phát hành dưới 24 giờ (ghi tên).
- [ ] **Step 2: Chạy toàn bộ kiểm tra.** Bốn cổng, rồi `pnpm test:e2e --project=chromium` → không có fail mới so với baseline.
- [ ] **Step 3: Chạy thật.** `pnpm build`, rồi `pnpm start` ở nền. Kiểm:
  - `/` → 200, `/sign-in` → 200, `/dashboard` → 307
  - `GET /api/inngest` không có chữ ký → 401
- [ ] **Step 4: Smoke test Inngest**, lặp lại đúng lần kiểm chứng trước nâng cấp.
  - Trong vòng 60 giây, GQL `{ apps { name connected functionCount error } }` trả `shipflow-ai` với `connected: true`, `functionCount: 4`, `error: null`.
  - Tạo fixture bằng `docker exec -i shipflow-postgres psql -U postgres -d shipflow -v ON_ERROR_STOP=1`:
    ```sql
    insert into "user"(id, name, email) values ('inngest-smoke-user','Inngest smoke test','inngest-smoke@example.invalid');
    insert into organization(id, name, slug) values ('inngest-smoke-org','Inngest smoke test','inngest-smoke-test');
    insert into project(id, organization_id, name, slug, created_by) values ('inngest-smoke-project','inngest-smoke-org','Smoke','smoke','inngest-smoke-user');
    insert into feature_request(id, project_id, organization_id, title, description, created_by) values ('inngest-smoke-feature','inngest-smoke-project','inngest-smoke-org','Smoke test','Inngest smoke test feature','inngest-smoke-user');
    insert into prd(id, feature_id, problem, goals, non_goals, user_stories, acceptance_criteria, edge_cases, success_metrics, raw_markdown) values ('inngest-smoke-prd','inngest-smoke-feature','x','x','x','x','x','x','x','x');
    ```
  - Gửi event bằng event key sai, `POST http://localhost:8288/e/wrong-key` → 401.
  - Gửi event bằng event key đúng, `POST http://localhost:8288/e/$EK` với body `{"name":"feature/clarification-complete","data":{"featureId":"inngest-smoke-feature","regenerate":false}}` → 200, có `ids[0]`.
  - Kiểm run: `GET http://localhost:8288/v1/events/<id>/runs` kèm `Authorization: Bearer $SK` → đúng 1 run, `status` = `Completed`, `output` = `{"featureId":"inngest-smoke-feature","status":"skipped"}`.
  - Dọn: `delete from organization where id = 'inngest-smoke-org'; delete from "user" where id = 'inngest-smoke-user';`. Câu đếm dữ liệu phải khớp baseline.
- [ ] **Step 5: Build sạch trên Linux, mô phỏng Render (Review Focus 2).**
  ```bash
  git archive --format=tar HEAD | MSYS_NO_PATHCONV=1 docker run --rm -i -v "$(pwd -W)/.env:/env/.env:ro" node:26 bash -ec 'mkdir /app && tar -x -C /app && cd /app && cp /env/.env .env && npm install -g pnpm@12.30.1 && pnpm install --frozen-lockfile && pnpm build'
  ```
  Kỳ vọng exit 0. Chuỗi lệnh sau `cd /app` cũng chính là build command dự phòng cho Render.
- [ ] **Step 6: Cập nhật tài liệu.**
  - Bảng stack ở `README.md:98-115`: đổi sang major.minor thực tế sau nâng cấp (ví dụ `turbo 2.11 / pnpm 12`, Next.js 16.5, React 19.3, AI SDK 7, better-auth 1.7). Giữ `PostgreSQL 15` vì đó là production.
  - Mục deploy: thêm ghi chú cho Render:
    - Node 26 lấy từ `.node-version`.
    - Build command `npm install -g pnpm@12.30.1 && pnpm install --frozen-lockfile && pnpm build` nếu Render không cung cấp pnpm 12.
    - Trước khi deploy, chạy hai câu kiểm trùng ở Task 7 Step 1 trên DB production; sau đó `pnpm db:migrate` (áp `0017`).
- [ ] **Step 7: Commit và push.** Message: `docs: update stack versions and Render notes after the upgrade`.
- [ ] **Step 8: Trả lại môi trường và báo cáo.**
  - Để `pnpm start` chạy ở nền như trước khi bắt đầu.
  - Báo cáo cho người dùng:
    - bảng phiên bản trước → sau
    - lý do giữ TypeScript 6.0.3
    - kết quả ESLint 10 (hoặc phải lùi về 9)
    - số phát hiện của các rule React Compiler chưa bật
    - việc cần làm trên Render (Node 26, build command, kiểm trùng ở production, migration `0017`)
    - production vẫn dùng Postgres 15
    - volume cũ xoá được bằng `docker volume rm velocityai_pg_data` sau khi người dùng xác nhận
    - các việc ngoài phạm vi (tsdown, `motion`, gói không dùng, danh sách model)

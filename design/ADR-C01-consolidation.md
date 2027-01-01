# ADR-C01 Consolidation – hợp nhất aegis-code và governed-adlc-fw

> Imported from the Claude Doc "ADR-C01 Consolidation" (rev 27) on 2026-12-27. From this commit, this file is the source of truth; the Claude Doc is a read-only snapshot. Diagrams were exported as text.


20 thg 12, 2026 · @Nguyen Han Hoang Hai

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2026-12-27). Superseded một phần bởi [ADR-C05](ADR-C05-engine-in-governed-run.md) (2026-12-31), chỉ cho chế độ `governed`: câu chính của D3, dòng "Tạo PR đa forge, review round" ở mục 3, `run.heartbeat` và `pr.opened` do engine gửi ở mục 5 |
| Ngày | Bản nháp 2026-12-20; chốt 2026-12-27 |
| Sửa đổi | 2026-12-27 (#17): hai repo nguồn chuyển sang maintenance mode thay vì archive trong M0. Lý do: hai repo vẫn đang được quảng bá nên cần giữ public và còn nhận bản vá. Sửa D5, mục 6, 8, 9, 10. Riêng mục 4: README link tới danh sách thay vì chép lại, để chỉ phải bảo trì một bản rút gọn (#15). 2026-12-27 (#6): chốt `design/` theo Apache-2.0 như code; chỉ `handbook/` là CC BY 4.0. Trước đó mục 6 ghi "`handbook/` và tài liệu", không khớp với D5 và mục 10. Lý do: chỉ còn một ngoại lệ về license. Sửa mục 6 và 8. 2026-12-27 (#5): thêm một ngoại lệ tạm cho D2, là `engine/docker/egress/egress.py`. Lý do: `aegis-gate` nhúng script này để giới hạn mạng của bước fetch; viết lại ngay trong PR import sẽ trộn thay đổi bảo mật vào một bản sao nguyên trạng. Ngoại lệ hết khi #28 xong. Sửa D2. 2026-12-28 (#4): thêm ngoại lệ tạm thứ hai cho D2, là `platform/apps/docreader/` (`server.py`, `convert.py`). Lý do: D2 coi document reader là image của bên thứ ba, nhưng image đó chạy parser của WeKnora sau một HTTP server Python tự viết (ADR-M114); thay nó ngay trong PR import sẽ trộn thay đổi hành vi và bảo mật vào một bản sao nguyên trạng. Ngoại lệ hết khi #46 xong. Sửa D2. 2026-12-28 (#7): CI quét npm bằng `pnpm audit` (chặn từ mức high), không dùng OSV-Scanner; thêm Gitleaks và Semgrep. Lý do: cargo-deny và `pnpm audit` đã phủ cả hai lockfile, còn Gitleaks và Semgrep giữ mức bảo vệ CI của governed. Sửa mục 8. 2026-12-30 (#60): checklist M0 ghi issue của từng việc và đánh dấu việc đã xong; thêm dòng chuyển repo sang public (#20) và danh sách việc phát sinh trong M0 (#22, #26, #29). Lý do: nhìn checklist không biết việc nào được theo dõi ở đâu, và dòng import chưa được đánh dấu dù đã xong. Không đổi quyết định hay ranh giới nào. Sửa mục 8. 2027-01-01 (#113): trong giai đoạn chuyển, runner nhận schema 3 đến 6 thay vì chỉ 6 và 5. Lý do: run OpenHands và OpenCode vẫn được cấp schema 3, 4 hoặc 5 tới khi chuyển sang v6 (ADR-C06 D2). Sửa mục 5 |
| Người quyết | Harry (owner của ADR và contract; phát triển solo) |
| Liên quan | Tài liệu “Agentic SDLC Platform – Đặc tả chức năng và thiết kế hệ thống” (AD-01, AD-02, AD-03, AD-19, AD-20); governed ADR-M31, ADR-M69, ADR-M87, ADR-M105; aegis ADR 0003, ADR 0011, ADR 0018 |
| Thay thế | Không hủy ADR nào của hai repo. Hai repo `aegis-code` và `governed-adlc-fw` chuyển sang maintenance mode sau khi import vào monorepo mới (mục 6) |

## 1. Bối cảnh

Hai platform đang phát triển song song và làm trùng nhiều phần. Nếu không chốt ranh giới ngay, mỗi tính năng mới (registry, RAG, interceptor) sẽ phải làm hai lần, và hai nơi giữ budget, audit sẽ lệch nhau.

|  | governed-adlc-fw | aegis-code |
| --- | --- | --- |
| Vai trò hiện tại | Control plane: gate G1–G8, autonomy L0–L4, Evidence Pack | Execution engine: sửa code, gate kiểm chứng, PR, lane AMS |
| Stack | TypeScript, NestJS, Temporal, PostgreSQL | Rust, PostgreSQL |
| Phát hành | Theo tag (V12, V15) | release-please |
| License | MIT (docs CC BY 4.0) | Apache-2.0 |
| Tự làm trùng | Sandbox, ledger, kill switch, audit, dashboard, CLI, eval, memory, tenant | Sandbox, ledger, kill switch, audit, dashboard, CLI, eval, memory, tenant |

Phương án B đã được chọn: một thiết kế thống nhất, code gom dần theo kiểu strangler, không viết lại. ADR này biến lựa chọn đó thành các quy tắc cụ thể mà cả hai repo phải theo.

Platform do một người phát triển (solo). Các quy tắc separation of duties của platform áp dụng cho repo dự án chạy qua platform; chúng không phải điều kiện cho việc phát triển chính platform. Việc phát triển platform dùng kiểm soát bù ở D9.

## 2. Quyết định

Governed-adlc-fw là lõi của platform hợp nhất. Aegis-code trở thành execution engine và agent first-party đầu tiên. Hai bên nối với nhau chỉ qua một contract có version.

1. **D1 – Nguồn sự thật:** Control plane (governed) sở hữu intent, gate, policy, approval, budget, audit, evidence, registry. Aegis không giữ bản sao nào của các dữ liệu này khi chạy ở chế độ governed.
2. **D2 – Chính sách ngôn ngữ:** Rust chỉ dùng cho Execution engine (agent loop, context AST, model routing, verification gate, language profile). Mọi phần khác dùng TypeScript. Không có code Python của mình; Python chỉ nằm trong image của bên thứ ba (LiteLLM, document reader). Ngoại lệ tạm: `engine/docker/egress/egress.py`, tới khi được viết lại bằng Rust (#28); và `platform/apps/docreader/` (`server.py`, `convert.py`), tới khi được thay (#46). Điều kiện đi kèm ở D9.
3. **D3 – Contract duy nhất:** Run Contract `schema_version 6` (tiếp nối bản 5 của governed-adlc-fw; số 4 và 5 đã được governed dùng) và Run Events là điểm nối duy nhất. Không đọc chéo database. *(Superseded bởi [ADR-C05](ADR-C05-engine-in-governed-run.md) D3: thêm Engine API, cũng có schema trong `contracts/`.)*
4. **D4 – Đóng băng phần trùng:** từ ngày ADR được duyệt, các phần trong mục 4 chỉ nhận sửa lỗi và vá bảo mật.
5. **D5 – Monorepo mới ngay từ M0:** tạo một repo mới; import snapshot của hai repo, không giữ lịch sử commit. Hai repo cũ vẫn public ở maintenance mode (chỉ sửa lỗi và vá bảo mật), có thông báo trỏ sang ProvEx; archive khi ngừng quảng bá, xem lại ở exit M1 (#18). Toàn bộ code theo Apache-2.0, handbook giữ CC BY 4.0. Chi tiết ở mục 6.
6. **D6 – Aegis có hai chế độ:** `standalone` (giữ cho trial local và eval) và `governed` (mặc định khi chạy trong platform).
7. **D7 – Model Gateway duy nhất là LiteLLM** ở chế độ governed (AD-19). Quyết định này phụ thuộc kết quả spike prompt cache.
8. **D8 – Không tính năng mới nào được làm ở cả hai nơi.** Mọi yêu cầu mới được gán cho đúng một owner theo mục 3 trước khi làm.
9. **D9 – Rust trong engine và kiểm soát bù:** engine vẫn được phát triển, không bị đóng băng. Platform do một người phát triển, nên thay đổi ở gate và phần áp quyền phải qua kiểm soát bù: contract test, eval đối chiếu KPI, test dạng property hoặc fuzz cho gate, AI Reviewer làm lớp tư vấn. Trước khi platform chạy trên dự án khách hàng thật ở production (M4), cần một lần review độc lập engine, có thể mời người bên ngoài. Khi exit M2 xem lại: nếu phần lớn thay đổi nằm ở lớp điều phối (orchestrator, router), chuyển riêng lớp đó sang TypeScript sau contract để giảm phụ thuộc vào Rust. Gate và AST giữ Rust.
10. **D10 – Mỗi ranh giới chỉ một bộ enforcement:** ở chế độ governed, Docker được bảo vệ bằng Docker authz plugin của governed (ADR-M105); `aegis-docker-proxy` chỉ còn dùng ở `standalone`. Interceptor được viết một lần bằng TypeScript trong Interceptor Service; LiteLLM gọi nó qua Generic Guardrail API, Tool Gateway gọi trực tiếp.

## 3. Ranh giới sở hữu

Mỗi năng lực có đúng một owner. Bên còn lại chỉ dùng qua contract, hoặc ngừng phát triển phần của mình.

| Năng lực | Owner | Bên còn lại |
| --- | --- | --- |
| Intent, spec, plan, gate G1–G8 | governed | aegis nhận việc qua Run Contract |
| Policy, autonomy, approval, pool, delegation | governed | aegis không tự quyết định merge hay deploy |
| Audit, Evidence Pack, AI record | governed | aegis gửi Run Events; kết quả gate thành evidence G5 |
| Budget, ledger tập trung | governed (Cost Controller) | aegis gửi ledger chi tiết từng lần gọi; dừng theo budget trong contract |
| Tenant, RBAC, OIDC, dashboard, CLI | governed | Phần tương ứng của aegis bị đóng băng |
| Kill switch | governed | aegis tôn trọng lệnh dừng từ Control plane |
| Registry agent, skill, tool, interceptor | governed (mở rộng ADR-M31, ADR-M69) | aegis đăng ký là một agent first-party |
| Eval service, task set, scorecard | governed | Dataset và bộ test injection của aegis chuyển vào |
| Knowledge Service, memory | governed | Memory 4 kênh của aegis được chuyển sang, không phát triển thêm |
| Model Gateway | governed (LiteLLM) | `aegis-provider` giữ routing tier và prompt cache, gọi qua gateway; client gọi thẳng provider chỉ dùng ở `standalone` |
| Interceptor | governed (Interceptor Service, TypeScript) | aegis không tự viết rule interceptor |
| Agent loop sửa code, context AST, model routing | aegis (Rust) | governed không xây logic sửa code riêng |
| Verification gate (11 bước), language profile, sandbox image | aegis (Rust) | governed dùng lại cho mọi agent |
| Docker enforcement | governed (Docker authz plugin, ADR-M105) | `aegis-docker-proxy` chỉ dùng ở `standalone` |
| mTLS, remote execution | aegis | governed runner dùng lại khi cần |
| Intake APM, ITSM, Sonar, CVE | aegis | Thay vì tạo job, tạo intent trong governed |
| Tạo PR đa forge, review round | aegis (`aegis-pr`) | Merge và status check do governed quyết định. *(Superseded bởi [ADR-C05](ADR-C05-engine-in-governed-run.md) D5 ở chế độ `governed`: platform commit, push, mở PR; `aegis-pr` chỉ dùng ở `standalone`.)* |
| Git host adapter cho Control plane | governed (GitHub trước) | Forge khác: port từ `aegis-pr` ở M3, không viết mới |

## 4. Danh sách đóng băng

Các phần dưới đây chỉ nhận sửa lỗi và vá bảo mật kể từ khi ADR được duyệt. Bản rút gọn của danh sách nằm trong [`CLAUDE.md` gốc](../CLAUDE.md#frozen-areas) để agent và người đóng góp cùng thấy. README của monorepo chỉ link tới đó, không chép lại.

### aegis-code

Engine (`aegis-lifecycle`, `aegis-gate`, `aegis-lang`, `aegis-aci`, `aegis-orchestrator`, `aegis-router`) không bị đóng băng và tiếp tục phát triển trong monorepo theo D9. Chỉ các phần nằm ngoài engine bị đóng băng:

| Thành phần | Lý do | Khi nào ngừng hẳn |
| --- | --- | --- |
| `aegis-server`: API, webhook, RBAC, OIDC | Control plane làm việc này | Khi chế độ governed chạy được pilot (exit M1) |
| `aegis-web` (dashboard), `aegis-client` (CLI) | Trùng dashboard và CLI `adlc` | Exit M1 |
| Tenant, hợp đồng, báo cáo AMS trong `aegis-store` | Trùng tenant của governed | Exit M3, sau khi báo cáo AMS chuyển sang dashboard chung |
| Kill switch riêng | Trùng POL-07 | Exit M1 |
| `aegis-docker-proxy` | Ở governed dùng Docker authz plugin (D10) | Exit M1; chỉ giữ cho `standalone` |
| Client gọi thẳng Bedrock, Vertex, OpenAI trong `aegis-provider` | Ở governed gọi qua LiteLLM (D7) | Exit M1; chỉ giữ cho `standalone` |
| Memory 4 kênh, `pgvector` recall | Chuyển vào Knowledge Service | Exit M2 |
| Eval harness (phần engine) | Chuyển vào Eval Service; dataset giữ lại | Exit M2 |

### governed-adlc-fw

| Thành phần | Lý do | Khi nào mở lại |
| --- | --- | --- |
| Git host mới (X09 và các việc tiếp theo) | `aegis-pr` đã có GitLab, Bitbucket, Azure DevOps | M3, bằng cách port từ `aegis-pr` |
| Agent adapter mới ngoài OpenHands, OpenCode | Chờ registry mở rộng (skill, manifest, tier) | Exit M2 |
| Bất kỳ logic sửa code nào ngoài agent | Đây là việc của aegis | Không mở lại |
| Tính năng Person A/B cố định | Thay bằng capability và pool | Không mở lại; giữ tương thích qua preset `pilot-2n` |

## 5. Contract giữa hai stack

Contract là rủi ro kỹ thuật lớn nhất của phương án B, nên nó được chốt trước mọi việc khác. Nguồn sự thật là JSON Schema trong thư mục `contracts/` của monorepo. Type TypeScript và crate Rust (`provex-contract`) đều được sinh từ schema này, không viết tay, và được dùng qua path dependency, không phát hành riêng.

### Run Contract `schema_version 6` (Control → Engine)

| Nhóm | Trường | Ghi chú |
| --- | --- | --- |
| Định danh | `run_id`, `intent_id`, `tenant`, `project`, `correlation_id` | `correlation_id` xuyên suốt log, trace, audit của cả hai stack |
| Agent | `agent_key`, `version`, `fingerprint`, `adapter` | Engine từ chối nếu fingerprint khác bản nó đang chạy |
| Quyền | `allowed_tools`, `tool_grants` (kèm `call_rules_sha256`), `file_scope`, `egress` | Giữ nguyên như bản 3 (ADR-M69) |
| Ngân sách | `budget_usd`, `max_model_calls` | Thay cấu hình $4 / call cap riêng của aegis |
| Model | `gateway_url`, token bọc dùng một lần cho virtual key, `residency` | Không chứa API key thật của provider |
| Interceptor | `interceptor_chain` (artifact, version, hook, mode) | Mới ở bản 4 |
| Repo | `repo_url`, `base_sha`, `branch_prefix` (`agent/*`) | Engine không có quyền push vào nhánh chính |
| Kiểm chứng | `verification_steps` | Danh sách bước gate bắt buộc cho run |
| An toàn | `expires_at`, `signature` | Chữ ký của Control plane; hết hạn thì engine không chạy |

### Run Events (Engine → Control)

`run.started`, `model.call` (model, token, USD, cache read), `tool.call` (số lượng), `gate.step` (bước, kết quả), `interceptor.decision`, `pr.opened` (số PR, `head_sha`), `run.heartbeat`, `run.finished` (`pr_opened`, `stopped_budget`, `stopped_steps`, `failed`, `killed`).

- Mỗi event có `event_id` duy nhất; Control plane xử lý idempotent.
- Event không chứa nội dung prompt, code hay text của khách hàng, chỉ mã, số, hash.
- Mất heartbeat quá ngưỡng thì Control plane đánh dấu run lỗi và gọi kill.
- *(Superseded bởi [ADR-C05](ADR-C05-engine-in-governed-run.md) D5–D7: engine không gửi `pr.opened`; không có `run.heartbeat`, runner biết engine còn sống qua Engine API.)*

### Versioning và kiểm thử

- schema\_version là số nguyên và đóng vai trò major. Trong giai đoạn chuyển sang ProvEx, runner chấp nhận 6 cho engine, và 3, 4, 5 cho OpenHands và OpenCode tới khi hai adapter này chuyển sang v6 (ADR-C06 D2); engine từ chối major nó không biết.
- Bộ fixture contract chạy trong CI của monorepo cho cả phía TypeScript và phía Rust. Một PR làm gãy bất kỳ phía nào thì không được merge.
- Mỗi thay đổi contract ghi vào changelog của `contracts/` và tăng version theo semver.

## 6. Tổ chức repo (Q-02)

Quyết định ngày 2026-12-27: tạo **monorepo mới ngay trong M0**. Khuyến nghị ban đầu là giữ hai repo tới exit M2. Monorepo đổi lại được một CI, một nơi làm việc, và đổi contract trong một PR; cái giá là toàn bộ việc gộp CI, release và license dồn vào M0.

### Cấu trúc thư mục

```text
provex/
  platform/    TypeScript: api, worker, runner, dashboard, cli, interceptor, knowledge (từ governed)
  engine/      Rust: lifecycle, gate, lang, aci, orchestrator, router, provider, pr, tracker (từ aegis)
  contracts/   JSON Schema + type TypeScript + crate Rust sinh ra
  handbook/    quy trình và policy (CC BY 4.0)
  design/      ADR: giữ mã ADR-Mxx (governed), đổi ADR 00xx của aegis thành ADR-Exx, ADR mới dùng ADR-Cxx
  deploy/      compose, helm, opentofu
  eval/        dataset và harness
```

### Quy tắc import

- Import snapshot tại một commit có tag của mỗi repo, không giữ lịch sử commit.
- Ghi SHA nguồn của hai repo vào `design/IMPORT.md` để truy vết ngược.
- Hai repo cũ vẫn public ở maintenance mode: README mở đầu bằng thông báo trỏ sang ProvEx, chỉ nhận sửa lỗi và vá bảo mật. Khi ngừng quảng bá thì archive (chỉ đọc, không xóa); xem lại ở exit M1 (#18). Link tới ADR và issue cũ vẫn mở được.
- Issue còn mở được chuyển sang repo mới bằng tính năng transfer của GitHub, hoặc đóng kèm lý do; issue đã đóng ở lại repo cũ.

### License

- Toàn bộ code theo Apache-2.0. Phần từ governed được relicense từ MIT sang Apache-2.0.
- Trước khi relicense, liệt kê tác giả của mọi commit trong governed. Nếu có đóng góp của người khác, xin đồng ý hoặc viết lại phần đó.
- Chỉ `handbook/` giữ CC BY 4.0. Mọi thứ khác, kể cả `design/`, theo Apache-2.0. ADR của governed đang là CC BY 4.0 nên cũng được relicense khi import.
- Tài liệu và code của bên thứ ba giữ license gốc kèm file license của nó; danh sách ở `design/IMPORT.md`.

### Release và package

- Một quy trình release theo tag cho cả repo; image GHCR đặt tên theo component.
- Một CLI duy nhất (`provex`). Package npm cũ (`@hoanghainh/aegis`, `agentic-sdlc-cli`) được đánh dấu deprecated, trỏ sang package mới.
- Nếu gộp release vượt thời gian (xem mục 8), dời phần thống nhất release và deprecate package sang đầu M1. Contract và CI chung không được dời.

## 7. Hai chế độ chạy của aegis

Aegis giữ chế độ `standalone` để không làm gãy người dùng hiện tại, trial 30 phút và eval. Chế độ `governed` là mặc định khi chạy trong platform.

| Hành vi | `standalone` (như hiện nay) | `governed` |
| --- | --- | --- |
| Nhận việc | Webhook, poller, `aegis submit` | Chỉ từ Run Contract đã ký |
| Budget | Cấu hình của aegis ($4, call cap) | Từ contract |
| Gọi model | Thẳng tới provider qua `aegis-provider` | Qua LiteLLM |
| Interceptor | Không có (chỉ residency guard của aegis) | Chuỗi interceptor TypeScript, qua LiteLLM và Tool Gateway |
| Docker enforcement | `aegis-docker-proxy` | Docker authz plugin của governed (D10) |
| Lưu trạng thái | PostgreSQL của aegis | Chỉ dữ liệu tạm của run; mọi thứ khác gửi qua Run Events |
| Tenant, RBAC, dashboard | Của aegis | Của governed |
| Merge | Không bao giờ | Không bao giờ; Merge Controller của governed quyết định |
| Kill switch | Của aegis | Lệnh từ Control plane |

- Tính năng mới chỉ làm cho `governed`. `standalone` chỉ nhận sửa lỗi.
- Khi exit M3, xem lại có còn cần `standalone` không. Nếu chỉ còn dùng cho eval, thu gọn nó thành `aegis-local`.

## 8. Kế hoạch M0

M0 không tạo tính năng nào cho người dùng. Mục tiêu là dựng monorepo, khóa ranh giới và contract để M1 chạy được walking skeleton. Timebox **4 tuần** (làm solo), review cuối mỗi tuần. Nếu hết tuần 2 mà CI chung chưa xanh, dời việc thống nhất release và deprecate package sang đầu M1.

### Công việc

- [x] Chọn tên repo và tên sản phẩm (Q-06): đã chốt ProvEx, repo và CLI là provex.
- [x] Tạo repo mới. Import snapshot của governed vào `platform/`, `handbook/`, `design/`; import aegis vào `engine/`, `eval/`. Ghi SHA nguồn vào `design/IMPORT.md` (#4, #5, #30).
- [x] Liệt kê tác giả commit của governed, rồi đổi license code sang Apache-2.0; `handbook/` giữ CC BY 4.0 (#6).
- [x] CI chung: một workflow cho pnpm và cargo, chạy theo thư mục thay đổi; cargo-deny, `pnpm audit`, Trivy, Gitleaks, Semgrep (#7, #22).
- [x] `CLAUDE.md` gốc: cấu trúc thư mục, chính sách ngôn ngữ (D2), danh sách đóng băng (mục 4) (#13).
- [x] `contracts/`: JSON Schema cho Run Contract `schema_version 6` và Run Events; sinh type TypeScript và crate Rust; fixture chạy trong CI cho cả hai phía (#3, #26).
- [x] Thêm cờ `governed` vào engine: đọc contract, bỏ intake riêng, đọc budget từ contract. Chưa cần chạy thật (#8).
- [ ] Một quy trình release theo tag; tên image GHCR và package npm mới; deprecate package cũ. Có thể dời sang đầu M1 (#9).
- [x] Viết plan cho spike 1: prompt cache của `aegis-provider` qua LiteLLM (D7) (#10).
- [x] Viết plan cho spike 2: agentgateway gọi Interceptor Service (D10) (#11).
- [x] Chọn repo pilot cho M1 và xác nhận yêu cầu vùng dữ liệu (Q-04): đã chốt pilot là chính repo `provex`, không giới hạn vùng dữ liệu ở M1–M2.
- [x] Chuyển repo `provex` sang public (#20). Làm trước #12, vì thông báo ở hai repo cũ không được trỏ tới một repo private.
- [x] Đưa hai repo cũ vào maintenance mode, có thông báo trong README trỏ sang ProvEx; chuyển hoặc đóng các issue còn mở (#12). Việc archive không thuộc M0: làm khi ngừng quảng bá, xem lại ở exit M1 (#18).

Một số việc phát sinh trong M0, không có trong kế hoạch ban đầu:

- [x] Hàm parse có kiểm tra dữ liệu cho TypeScript trong `contracts/` (#26).
- [x] Quyết định cách phát hành nội dung issue upstream trong `eval/` trước khi mở public (#29).
- [x] Kiểm tra link và anchor trong file Markdown (#22).

### Điều kiện exit M0

1. ADR-C01 ở trạng thái Accepted (đã đạt ngày 2026-12-27).
2. Repo mới có CI xanh cho cả `platform/` và `engine/`; trial local chạy được từ repo mới.
3. Contract `schema_version 6` đã merge; cả hai phía dùng type sinh ra; fixture xanh.
4. License Apache-2.0 có hiệu lực; README của cả hai repo cũ trỏ sang ProvEx; hai repo đó chỉ nhận sửa lỗi và vá bảo mật.
5. Plan của hai spike đã duyệt; repo pilot đã chọn.

## 9. Rủi ro, rollback và hệ quả

### Rủi ro

| Rủi ro | Dấu hiệu sớm | Cách xử lý |
| --- | --- | --- |
| Phụ thuộc một người (phát triển solo) | Không ai khác sửa được engine khi người làm platform vắng | ADR, runbook và `CLAUDE.md` đủ để người khác tiếp quản; kiểm soát bù ở D9; review độc lập trước M4; xem lại lớp điều phối khi exit M2 |
| Gộp CI và release kéo dài M0 | Hết tuần 2 CI chung chưa xanh | Ưu tiên contract và CI; dời thống nhất release và deprecate package sang đầu M1 |
| Relicense phần governed vướng đóng góp của người khác | Có commit của tác giả khác trong governed | Xin đồng ý hoặc viết lại phần đó; nếu không được, giữ phần đó MIT theo thư mục |
| Mất truy vết vì không giữ lịch sử commit | Không tìm được lý do của một đoạn code cũ | Repo cũ không bị xóa; `design/IMPORT.md` ghi SHA nguồn để tra ngược |
| Phải vá bảo mật hai lần khi code tồn tại ở cả repo cũ và ProvEx | Một lỗ hổng đã vá ở một bên nhưng bên kia chưa vá | Phần đã import: viết bản vá ở ProvEx, port sang repo cũ nếu cũng bị ảnh hưởng, và công bố hai bên cùng lúc. Trước khi cả hai bên có bản vá, chỉ trao đổi qua kênh riêng (`SECURITY.md`), không mô tả lỗ hổng trong issue hay PR public; sau đó mới link hai PR với nhau. Phần chưa import: vá ở repo cũ, rồi import từ commit đã vá. Ngày xem lại: exit M1 (#18), dựa trên số bản vá phải làm hai lần và việc hai repo còn được quảng bá hay không |
| Danh sách đóng băng không được tuân thủ | PR mới chạm thành phần đã đóng băng | Rule trong `CLAUDE.md` gốc và kiểm tra tự động; review hàng tuần |
| Spike prompt cache thất bại | Tỷ lệ cache qua LiteLLM thấp hơn rõ so với gọi thẳng | Mở lại D7: cho aegis gọi thẳng provider, nhưng vẫn gọi Interceptor Service qua HTTP trước và sau mỗi lời gọi. Không viết lại rule bằng Rust (D10) |
| Độ trễ interceptor vượt ngân sách | p95 vượt 300 ms | Tối ưu Interceptor Service trước; chỉ khi vẫn vượt mới xét viết lại đúng phần đó bằng Rust, sau cùng contract |
| Người dùng `standalone` bị ảnh hưởng | Issue về trial hoặc eval | `standalone` giữ nguyên hành vi; chỉ sửa lỗi |

### Rollback

ADR này không xóa code nào. Nếu walking skeleton ở M1 cho thấy hướng tích hợp không khả thi, platform và engine vẫn chạy độc lập trong monorepo: bỏ cờ `governed`, engine chạy `standalone`, gỡ danh sách đóng băng bằng một ADR mới. Hai repo cũ không bị xóa: đang ở maintenance mode, và kể cả khi archive sau này vẫn mở lại được nếu cần.

### Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Viết lại toàn bộ thành một platform mới | Mất KPI đã đo của aegis và các ADR governance của governed; vượt quá năng lực của một người |
| Aegis làm lõi, thêm governance vào aegis | Phải viết lại mô hình gate, autonomy, evidence mà governed đã có |
| Giữ hai repo, contract trong governed, xem lại monorepo khi exit M2 | Khuyến nghị ban đầu; không chọn vì muốn có một CI và đổi contract trong một PR ngay từ đầu |
| Dùng governed-adlc-fw hoặc aegis-code làm gốc monorepo | Sản phẩm hợp nhất cần tên và repo riêng, không phải một bên nuốt bên kia |
| Giữ lịch sử commit khi import | Tốn công gộp lịch sử hai repo; repo cũ không bị xóa nên vẫn tra cứu được |
| Đưa toàn bộ về TypeScript (port engine, khoảng 87k dòng Rust kể cả test) | Khối lượng lớn; rủi ro mất KPI agent; Rust phù hợp hơn cho gate và phần áp quyền. Giữ làm đường lui qua contract (D9) |
| Đưa toàn bộ về Rust | Phải viết lại governance, Temporal workflow, dashboard |
| Viết interceptor phía LLM bằng Python | Cùng một rule tồn tại ở hai ngôn ngữ và sẽ lệch nhau |
| Đọc chéo database thay cho contract | Khóa hai schema vào nhau; không kiểm thử được tương thích |

### Hệ quả

- Tốt: một nguồn sự thật cho governance; tính năng mới chỉ làm một lần; aegis tập trung vào chất lượng agent.
- Chi phí: duy trì hai stack và một contract có version; chế độ `standalone` tồn tại song song một thời gian.
- Ràng buộc dài hạn: mọi thay đổi ranh giới sau này phải bằng một ADR mới thay thế ADR này.

## 10. Trạng thái các điểm mở

**Đã chốt ngày 2026-12-27:**

- Q-01 – Owner của ADR và contract: Harry.
- Q-02 – Tổ chức repo: monorepo mới ngay trong M0, không giữ lịch sử commit, hai repo cũ ở maintenance mode (D5, mục 6).
- License: Apache-2.0 cho toàn bộ code; handbook giữ CC BY 4.0.
- Danh sách đóng băng ở mục 4: đồng ý như hiện tại.
- Chế độ `standalone` của aegis: giữ tới exit M3.
- Timebox M0: 4 tuần.

**Còn mở:**

- [x] Tên repo và tên sản phẩm (Q-06): đã chốt ProvEx ngày 2026-12-27. Còn giữ tên trên GitHub, npm, crates.io, kiểm tra domain và tra WIPO trước khi công bố.
- [ ] Review độc lập engine trước M4 (D9): mời ai, phạm vi gồm những phần nào. Không chặn M0.

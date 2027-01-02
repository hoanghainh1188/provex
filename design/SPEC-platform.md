# Agentic SDLC Platform – Đặc tả chức năng và thiết kế hệ thống

> Imported from the Claude Doc "Agentic SDLC Platform – Đặc tả chức năng và thiết kế hệ thống" (rev 61) on 2026-12-27. From this commit, this file is the source of truth; the Claude Doc is a read-only snapshot. Diagrams were redrawn in Mermaid.


20 thg 12, 2026 · @Nguyen Han Hoang Hai · Bản nháp v0.1

## Tóm tắt

Hệ thống mới (tên làm việc: **ADLC Platform**) là một platform duy nhất, gom governed-adlc-fw và aegis-code theo phương án B. Thiết kế được viết lại thống nhất. Code thì gom dần theo kiểu strangler: thay từng phần, hệ thống cũ vẫn chạy song song, không viết lại từ đầu.

- **4 plane:** Control (policy, gate, approval, evidence), Agent Supply Chain (agent, skill, tool), Execution (runner, sandbox, gateway), Delivery & Ops (merge, deploy, vận hành).
- **Mức tự động cấu hình theo `hành động × risk tier × môi trường`**, không phải một công tắc chung cho cả project.
- **Tách bất biến khỏi con người:** quy tắc separation of duties nằm trong code, còn ai giữ quyền duyệt thì cấu hình qua pool.
- **Agent, skill, tool, interceptor là artifact** có version, được kiểm chứng trước khi dùng và chia sẻ được theo scope. Mọi lời gọi LLM và tool đi qua chuỗi interceptor lắp được theo project.
- **Tái sử dụng:** governed-adlc-fw làm lõi Control plane và registry. aegis-code trở thành execution engine và agent first-party đầu tiên. Phần làm mới gồm AI Reviewer, Delivery adapter, phần mở rộng của registry, policy engine có pool và Interceptor Service.

## Bối cảnh, mục tiêu và phạm vi

Hai platform hiện có, mỗi cái giải một nửa bài toán. governed-adlc-fw (TypeScript) có gate G1–G8, mô hình tự chủ L0–L4 và Evidence Pack, nhưng phải dựa vào agent bên ngoài. aegis-code (Rust) có agent sửa code chất lượng cao, đã đo KPI, nhưng không bao giờ merge và không deploy. Cả hai cùng làm lại nhiều phần giống nhau: sandbox, ledger, kill switch, audit, dashboard, CLI, eval.

### Mục tiêu

| Mã | Mục tiêu | Cách đo |
| --- | --- | --- |
| G-1 | Rút ngắn lead time từ issue tới production cho thay đổi risk thấp | Lead time trung vị theo risk tier |
| G-2 | Giảm thời gian người dành cho review và bảo trì, không tăng regression | Phút người mỗi intent; số regression lọt tới reviewer |
| G-3 | Cấu hình được mức tự động cho từng hành động, từng project | Tỷ lệ intent đi hết luồng không cần can thiệp, theo tier |
| G-4 | Đưa agent mới vào an toàn và chia sẻ trong tổ chức | Thời gian từ đăng ký tới `active`; số sự cố do artifact chia sẻ |
| G-5 | Có bằng chứng cho khách hàng: ai yêu cầu, ai duyệt, agent làm gì, tốn bao nhiêu, dữ liệu nằm ở đâu | Tỷ lệ intent có Evidence Pack niêm phong đầy đủ |

### Phạm vi

- **Trong phạm vi:** toàn bộ SDLC, gồm intake, spec, plan, code, review, merge, deploy, vận hành và bảo trì. Cùng với đó là registry agent/skill/tool, governance, evidence và chi phí.
- **Ngoài phạm vi:** không tự xây Git host, CI runner, CD engine, APM hay ITSM, chỉ tích hợp với chúng. Không làm marketplace công khai, plugin IDE, hay train/fine-tune model.

### Giả định (cần xác nhận)

- A-1: Platform do một người phát triển (solo). Team dự án dùng platform có quy mô bất kỳ.
- A-2: Chạy self-hosted: on-premise bằng Compose, Kubernetes, hoặc AWS.
- A-3: Có khách hàng chỉ cho phép xử lý dữ liệu trong lãnh thổ Nhật.
- A-4: Ưu tiên GitHub trước; GitLab, Bitbucket và Azure DevOps làm sau.
- A-5: Dự án đã có CI. Platform gọi CI chứ không thay CI.

## Stakeholder và persona

Platform có 8 loại người dùng và một loại actor không phải người là agent. Agent được làm việc nhưng không bao giờ được duyệt. Vai trò chỉ là “mũ”: một người có thể đội nhiều mũ, miễn là bất biến separation of duties vẫn giữ.

| Persona | Mục tiêu | Việc chính trên platform | Quyền điển hình |
| --- | --- | --- | --- |
| Developer | Giao việc lặp lại cho agent, tập trung vào việc khó | Tạo intent, theo dõi run, xử lý review | Tạo intent, xem run của project |
| Reviewer / Tech lead | Duyệt nhanh, đủ bằng chứng | Duyệt spec, plan, PR; đọc review pack | `approve:G2/G3/G7` theo pool |
| Release owner / SRE | Ra production an toàn, rollback được | Duyệt release, theo dõi canary, xử lý incident | `approve:G8`, `rollback`, kill switch project |
| Project owner / PM / BrSE | Kiểm soát phạm vi, chi phí, cam kết với khách | Xác nhận intent, chọn preset policy, xem báo cáo | Quản lý pool và grant trong project |
| Agent author | Đưa agent, skill, tool mới vào dùng | Đăng ký artifact, chạy kiểm chứng, publish | Tạo artifact scope `private`/`team` |
| Governance / Tenant admin | Giữ policy sàn, tuân thủ hợp đồng | Quản lý tenant, policy sàn, trust tier, scope `org` | Sửa policy sàn (dual), break-glass |
| Security officer | Không để agent thành lỗ hổng | Duyệt artifact tier cao, xem threat report, quarantine | `approve:artifact`, `quarantine` |
| Khách hàng (chỉ đọc) | Biết AI được dùng thế nào trên dự án | Đọc Evidence Pack, AI disclosure, báo cáo AMS | Đọc evidence của project mình |
| Agent (không phải người) | Làm việc trong phạm vi được cấp | Code, test, mở PR, review, triển khai theo policy | Theo Run Contract; **không bao giờ duyệt** |

## Danh mục chức năng

Hệ thống có 14 module chức năng, mỗi chức năng có mã riêng để truy vết vào use case, backlog và ADR. Ưu tiên theo MoSCoW. Milestone theo phần Lộ trình ở cuối tài liệu.

### Module 1 — Intake (INT)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| INT-01 | Nhận việc từ issue có label, lệnh trong comment (`/adlc`), và CLI | Must | M1 |
| INT-02 | Nhận CI fail trên nhánh chính, cảnh báo Sonar và CVE | Must | M1 |
| INT-03 | Nhận từ ITSM (Jira SM, ServiceNow, Backlog) và APM (Sentry, Datadog, CloudWatch) | Should | M3 |
| INT-04 | Mọi việc đều trở thành một Intent. Hệ thống tự gợi ý risk tier, người xác nhận theo policy | Must | M1 |
| INT-05 | Triage tự động: phân loại, gộp việc trùng, gán P1–P3 theo SLA | Should | M2 |
| INT-06 | Shadow mode cho repo pilot: chạy hết các gate nhưng không ghi gì lên Git host | Should | M1 |

### Module 2 — Spec và Plan (SPC)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| SPC-01 | Agent soạn spec nháp có acceptance criteria từ intent | Must | M2 |
| SPC-02 | Spec lưu trong repo, có version, liên kết với intent | Must | M2 |
| SPC-03 | Architect agent đề xuất plan: RFC, DAG các sub-task, file scope, tool, budget | Should | M2 |
| SPC-04 | Duyệt hoặc yêu cầu sửa plan qua comment (`/approve`, `/revise`) hoặc dashboard | Must | M2 |
| SPC-05 | Spec song ngữ Việt–Nhật: template và hỗ trợ dịch | Could | M3 |

### Module 3 — Policy và Autonomy (POL)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| POL-01 | Policy dạng code: `hành động × risk × môi trường → oversight mode` (auto, HOTL, HITL, dual, forbidden) | Must | M1 |
| POL-02 | Preset policy (conservative, standard, aggressive), cho phép override theo project | Must | M1 |
| POL-03 | Policy sàn cấp tổ chức. Project không được nới dưới sàn | Must | M1 |
| POL-04 | Thay đổi policy cũng phải qua gate: siết lại cần 1 người duyệt, nới ra cần dual | Must | M2 |
| POL-05 | Dry-run: intent X sẽ qua những gate nào, ai duyệt, có được tự động không | Should | M2 |
| POL-06 | Nâng trần tự chủ dựa trên evidence về năng lực agent theo lớp task | Could | M4 |
| POL-07 | Kill switch theo phạm vi: toàn hệ thống, tenant, project, agent, artifact | Must | M1 |
| POL-08 | Cấu hình chuỗi interceptor theo project trong policy-as-code; interceptor built-in thuộc policy sàn | Must | M1 |

### Module 4 — Approval và Access (ACC)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| ACC-01 | Bất biến SoD nằm trong code: producer ≠ approver, dual là 2 người khác nhau, agent không được duyệt | Must | M1 |
| ACC-02 | Capability gắn với pool người duyệt, routing round-robin hoặc least-loaded | Must | M1 |
| ACC-03 | Ủy quyền có thời hạn, không được ủy quyền tiếp, không ủy cho producer | Should | M2 |
| ACC-04 | Fallback và escalation khi quá SLA. Gate HITL không bao giờ tự duyệt | Must | M1 |
| ACC-05 | Approval gắn với digest và scope, có hạn. Quyết định quan trọng xác nhận bằng passkey | Must | M1 |
| ACC-06 | SSO/OIDC, RBAC theo tenant, project, team | Must | M1 |
| ACC-07 | Break-glass có thời hạn, bắt buộc review sau | Should | M2 |

### Module 5 — Agent Supply Chain (REG)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| REG-01 | Registry cho 4 loại artifact: agent, skill, tool, interceptor. Mỗi artifact có version, hash, owner | Must | M1 |
| REG-02 | Permission manifest. Quyền thực tế = giao của manifest, policy project và Run Contract | Must | M1 |
| REG-03 | Pipeline kiểm chứng 5 bước: static, behavior, adversarial, capability eval, approval | Must | M2 |
| REG-04 | Trust tier (first-party, internal-verified, experimental) giới hạn autonomy và môi trường | Must | M2 |
| REG-05 | Vòng đời: proposed → active → suspended / quarantined → retired. Recertify tối đa 3 tháng | Must | M1 |
| REG-06 | Chia sẻ theo scope `private` / `team` / `org`. Publish lên scope rộng hơn phải qua gate | Should | M3 |
| REG-07 | Bên dùng pin version, nâng cấp chủ động. Auto-update chỉ cho bản patch đã qua eval | Should | M3 |
| REG-08 | Thu hồi lan: quarantine một artifact sẽ dừng mọi run đang dùng nó | Must | M2 |
| REG-09 | Fork tạo ra artifact mới, bắt đầu ở tier experimental | Could | M3 |
| REG-10 | Catalog: tìm kiếm, xem scorecard eval, xem ai đang dùng | Should | M3 |

### Module 6 — Execution và Sandbox (EXE)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| EXE-01 | Run Contract ký số cho mỗi run: fingerprint agent, quyền, budget, file scope, chuỗi interceptor | Must | M1 |
| EXE-02 | Sandbox `--network none`, cap-drop, non-root; Docker authz plugin (ADR-M105) kiểm tra nội dung request | Must | M1 |
| EXE-03 | Tool Gateway: agentgateway riêng cho từng run, kiểm tra từng lời gọi tool theo quyền thực tế | Must | M2 |
| EXE-04 | Model Gateway duy nhất (LiteLLM): nhiều provider, chọn vùng dữ liệu, tier Light/Core/Expert, prompt cache; `aegis-provider` gọi qua đây | Must | M1 |
| EXE-05 | Budget theo run, project, tenant. Circuit breaker theo chi phí và số lần gọi model | Must | M1 |
| EXE-06 | Agent adapter: aegis, OpenHands, OpenCode; mở để thêm agent khác | Must | M1 |
| EXE-07 | Verification gate: format, lint, repro test FAIL→PASS, full suite, coverage, Sonar, secret, scope, dependency. Ở governed trong M1: chưa có Sonar, và patch đổi dependency không pass (ADR-C05 D2) | Must | M1 |
| EXE-08 | Checkpoint, resume khi worker lỗi, pool máy thực thi từ xa | Could | M3 |
| EXE-09 | Platform commit/push thay đổi của agent lên nhánh `agent/*` sau khi tính lại diff ngoài sandbox, rồi mở PR kèm RCA, evidence và chi phí (ADR-C05 D5) | Must | M1 |
| EXE-10 | Interceptor pipeline ở Model Gateway: `pre_llm`, `during_llm`, `post_llm` | Must | M1 |
| EXE-11 | Interceptor pipeline ở Tool Gateway: `pre_tool`, `post_tool` qua Interceptor Service | Must | M2 |
| EXE-12 | Quyết định của interceptor: allow, modify, deny; ghi run event không chứa nội dung | Must | M1 |
| EXE-13 | Quyết định `escalate`: tạm dừng run, Policy Engine quyết định HOTL/HITL, duyệt qua pool | Should | M3 |
| EXE-14 | `post_llm` soi tool call model đề xuất, kể cả lệnh terminal, trước khi agent chạy | Must | M2 |
| EXE-15 | Mode `enforce` / `monitor` / `shadow` và `on_error` `fail_closed` / `fail_open` cho từng interceptor | Must | M2 |

### Module 7 — Code Review (REV)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| REV-01 | AI Reviewer review mọi PR, của người lẫn của agent, comment theo từng dòng | Must | M2 |
| REV-02 | Reviewer độc lập với producer: khác agent, khác model hoặc khác prompt | Must | M2 |
| REV-03 | Kết luận có cấu trúc: pass / request changes / block, kèm lý do và mức nghiêm trọng | Must | M2 |
| REV-04 | Agent producer tự xử lý comment (review round), không force-push | Must | M1 |
| REV-05 | Review pack cho người duyệt: intent, spec, diff, test, security evidence, giả định còn mở | Must | M1 |
| REV-06 | Giới hạn kích thước diff để người đọc được | Must | M1 |

### Module 8 — Delivery (DEL)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| DEL-01 | Auto-merge theo policy khi đủ điều kiện: check xanh, AI review pass, đủ approval | Must | M2 |
| DEL-02 | CD adapter: GitHub Actions environments, Argo Rollouts, Flagger | Must | M3 |
| DEL-03 | Deploy preview/staging tự động; production theo policy | Must | M3 |
| DEL-04 | Canary hoặc feature flag; promote hay rollback theo metric | Should | M3 |
| DEL-05 | Release record: artifact digest, SBOM, chữ ký, rollback target | Must | M3 |
| DEL-06 | Tự rollback cho thay đổi đảo ngược được | Should | M4 |
| DEL-07 | Khóa release theo lịch (freeze window) | Should | M3 |

### Module 9 — Vận hành và Bảo trì (OPS)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| OPS-01 | Lane sửa bug: repro test → patch → PR | Must | M1 |
| OPS-02 | Lane vá CVE trong dependency | Should | M2 |
| OPS-03 | Lane xử lý cảnh báo Sonar theo lô | Should | M2 |
| OPS-04 | Lane chẩn đoán: phân tích nguyên nhân, đề xuất, không sửa code | Should | M3 |
| OPS-05 | Vòng khép kín: incident → intent → fix → deploy → xác minh SLO | Should | M4 |
| OPS-06 | Báo cáo AMS: MTTR, tỷ lệ đúng SLA, chi phí theo hợp đồng | Should | M3 |
| OPS-07 | Việc định kỳ: nâng cấp dependency, dọn tech debt | Could | M4 |

### Module 10 — Evidence, Audit và Chi phí (EVD)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| EVD-01 | Audit log chỉ ghi thêm (append-only), có hash chain | Must | M1 |
| EVD-02 | Evidence Pack niêm phong cho mỗi intent, lưu WORM tối thiểu 180 ngày | Must | M1 |
| EVD-03 | Project AI record và AI disclosure note cho khách hàng | Must | M1 |
| EVD-04 | Ledger chi phí theo từng lần gọi model, run, project, khách hàng | Must | M1 |
| EVD-05 | Xuất evidence cho khách hàng (PDF/JSON) | Should | M2 |
| EVD-06 | Xóa dữ liệu khách hàng theo yêu cầu | Should | M2 |
| EVD-07 | Evidence Pack ghi chuỗi interceptor và version đã áp dụng cho run, cùng các quyết định modify/deny/escalate | Must | M1 |

### Module 11 — Knowledge và Memory (KNW)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| KNW-01 | Code index (AST, call graph) làm context cho agent | Must | M1 |
| KNW-02 | Project memory lưu trong repo, có duyệt | Should | M2 |
| KNW-03 | Incident memory và domain memory, học từ PR được merge hay bị từ chối | Could | M3 |
| KNW-04 | Tìm kiếm tài liệu dự án như một tool của agent | Should | M2 |
| KNW-05 | Ingestion từ repo, file upload, wiki, incident, lesson; cập nhật khi merge | Must | M2 |
| KNW-06 | Đọc Word, Excel, PowerPoint, PDF thành text để đưa vào index | Should | M2 |
| KNW-07 | Tool `search_knowledge`: lọc quyền ở tầng query, trả chunk kèm nguồn | Must | M2 |
| KNW-08 | Ghi provenance của context (tài liệu, hash) vào evidence | Must | M2 |
| KNW-09 | Đo retrieval: hit@k, MRR, A/B có và không có RAG | Must | M2 |
| KNW-10 | Adapter Bedrock Knowledge Bases cho tenant chỉ chạy trên AWS | Could | M4 |

### Module 12 — Evaluation (EVL)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| EVL-01 | Eval harness với task set cố định, chạy trên server và máy dev | Must | M1 |
| EVL-02 | Task set riêng của project, lấy từ các intent đã merge | Should | M2 |
| EVL-03 | Scorecard agent: acceptance, regression, chi phí, thời gian review, tỷ lệ người phải can thiệp | Must | M2 |
| EVL-04 | Bắt buộc chạy eval khi fingerprint đổi: model, prompt, skill, tool | Must | M2 |
| EVL-05 | Test prompt injection định kỳ | Must | M2 |
| EVL-06 | Đo tỷ lệ chặn nhầm và độ trễ của interceptor ở mode `monitor` trước khi chuyển sang `enforce` | Must | M2 |
| EVL-07 | Gom triệu chứng lỗi của run thành finding có mã, do code suy ra từ event đã có ([ADR-C10](ADR-C10-harness-improvement-loop.md) D1) | Should | M2 |
| EVL-08 | Agent chỉ đọc chẩn đoán nguyên nhân; code gom finding thành flaw để người xử lý (ADR-C10 D2–D4) | Should | M2 |
| EVL-09 | Người mở intent từ flaw, AI viết bản sửa harness; chỉ nhận khi có evaluation trước và sau (ADR-C10 D5, D6) | Could | M3 |

EVL-07 đến EVL-09 còn có điều kiện bắt đầu và điều kiện dừng riêng (ADR-C10 D7). Milestone ở bảng là sớm nhất, không phải cam kết.

### Module 13 — Quản trị và Tích hợp (ADM)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| ADM-01 | Multi-tenant theo hợp đồng: cô lập quyền, budget, secret, worktree | Must | M1 |
| ADM-02 | Tích hợp GitHub (GitHub App) | Must | M1 |
| ADM-03 | Tích hợp GitLab, Bitbucket, Azure DevOps | Should | M3 |
| ADM-04 | Onboarding repo bằng wizard, kèm preflight check | Should | M1 |
| ADM-05 | Cài đặt: on-premise (Compose), Kubernetes (Helm), AWS (OpenTofu) | Must | M1 |
| ADM-06 | Secret qua OpenBao hoặc Secrets Manager. Agent không giữ secret thật | Must | M1 |
| ADM-07 | Data residency theo tenant, ví dụ chỉ xử lý tại Nhật | Must | M1 |

### Module 14 — Giao diện (UI)

| Mã | Chức năng | Ưu tiên | Milestone |
| --- | --- | --- | --- |
| UI-01 | Dashboard: intent, gate, run, chi phí, approval, registry | Must | M1 |
| UI-02 | Một CLI duy nhất (`adlc`) | Must | M1 |
| UI-03 | ChatOps trong comment của PR/issue (`/adlc approve`, `/adlc fix`) | Must | M1 |
| UI-04 | Thông báo qua Slack, Teams, email | Should | M2 |
| UI-05 | Giao diện tiếng Anh, Nhật, Việt | Should | M2 |

## Use case chính

Có 10 use case chính, đi qua đủ 14 module. Cột “Mặc định với preset standard” cho thấy mức tự động khi project chưa override policy.

| Mã | Use case | Actor chính | Kích hoạt | Kết quả | Mặc định với preset standard | Chức năng liên quan |
| --- | --- | --- | --- | --- | --- | --- |
| UC-01 | Sửa bug risk Low tới production | Developer, agent | Label trên issue, hoặc CI fail | Fix đã chạy trên production, có Evidence Pack | Tự động hết luồng; production qua canary | INT, EXE, REV, DEL, EVD |
| UC-02 | Phát triển feature risk Medium | Developer, Reviewer | Intent mới | Feature đã merge, đã deploy staging | Duyệt spec, plan, PR; staging tự động | SPC, POL, ACC, EXE, REV |
| UC-03 | AI review PR do developer viết | Developer, AI Reviewer | Mở PR | Comment theo dòng, kết luận có cấu trúc | Tự động; người vẫn merge | REV |
| UC-04 | Xử lý incident P1 từ APM | SRE, agent | Cảnh báo APM hoặc ticket ITSM | RCA, fix hoặc rollback, SLO được xác minh | Chẩn đoán tự động; fix và deploy cần SRE duyệt | INT, OPS, DEL |
| UC-05 | Vá CVE trong dependency | Agent, Reviewer | Báo cáo CVE | PR nâng version kèm test | PR tự động; merge theo risk tier | OPS, EXE |
| UC-06 | Đưa agent hoặc skill mới vào dùng | Agent author, Security | Đăng ký artifact | Artifact `active` với trust tier và scorecard | Kiểm chứng tự động; duyệt bởi người khác tác giả | REG, EVL |
| UC-07 | Chia sẻ agent cho team khác | Agent author, Governance | Yêu cầu publish lên scope rộng hơn | Agent xuất hiện trong catalog của team đích | Luôn có người duyệt | REG, ACC |
| UC-08 | Đổi mức tự động của project | Project owner | PR vào file policy | Policy mới có hiệu lực | Siết: 1 người duyệt; nới: dual | POL, ACC |
| UC-09 | Thu hồi agent có lỗ hổng | Security officer | Phát hiện lỗ hổng | Artifact bị quarantine, mọi run dừng | Ngay lập tức, không cần chờ duyệt | REG, POL |
| UC-10 | Xuất evidence cho khách hàng | PM / BrSE | Khách hàng yêu cầu, hoặc định kỳ | Gói evidence và AI disclosure | Tự động | EVD |

### UC-01 — Sửa bug risk Low tới production

**Tiền điều kiện:** repo đã onboard; agent có tier đủ cao cho production; dịch vụ đích có canary và rollback đã kiểm chứng.

1. Developer gắn label `adlc` vào issue. Hệ thống tạo intent và gợi ý risk Low.
2. Policy engine xác nhận: G1 được tự động với Low, không cần spec riêng.
3. Control plane cấp Run Contract chứa fingerprint agent, quyền thực tế, budget và file scope.
4. Agent viết repro test và xác nhận test FAIL trên code hiện tại.
5. Agent sửa code. Verification gate chạy trong sandbox, mỗi bước một container riêng.
6. Platform tính lại diff, push nhánh `agent/*` và mở PR kèm RCA, bằng chứng gate và chi phí.
7. AI Reviewer review PR và kết luận `pass`.
8. Policy cho phép auto-merge với Low khi CI xanh và review pass. Hệ thống merge.
9. CD adapter deploy staging, chạy smoke test, rồi chạy canary trên production.
10. Metric canary đạt ngưỡng thì promote. Hệ thống niêm phong Evidence Pack và đóng intent.

**Luồng thay thế:**

- Bước 4: không tái hiện được bug → chuyển sang lane chẩn đoán, báo lại cho developer.
- Bước 5: gate fail quá số lần cho phép, hoặc chạm circuit breaker → dừng và bàn giao cho người.
- Bước 7: reviewer kết luận `request changes` → agent chạy review round trên cùng nhánh.
- Bước 10: metric xấu → tự rollback, mở lại intent, báo SRE.

### UC-06 — Đưa agent hoặc skill mới vào dùng

**Tiền điều kiện:** tác giả có quyền tạo artifact ở scope `private` hoặc `team`.

1. Tác giả đăng ký artifact kèm permission manifest. Trạng thái: `proposed`, tier `experimental`.
2. Pipeline chạy bước static: kiểm manifest, SBOM, CVE, license, secret, nội dung instruction.
3. Pipeline chạy bước behavior trong sandbox và ghi lại các lần thử vượt quyền.
4. Pipeline chạy bộ test prompt injection.
5. Pipeline chạy eval trên task set và so với baseline, sinh ra scorecard.
6. Người duyệt (khác tác giả) xem báo cáo và chọn tier. Artifact chuyển `active`.

**Luồng thay thế:** bất kỳ bước tự động nào phát hiện vi phạm nghiêm trọng → artifact bị `quarantined` ngay, tác giả nhận báo cáo.

## Yêu cầu phi chức năng

Các ngưỡng chất lượng agent lấy từ ADR 0005 của aegis-code. Ngưỡng ghi “đề xuất” là mục tiêu thiết kế ban đầu, cần chốt lại sau pilot.

| Nhóm | Yêu cầu | Ngưỡng |
| --- | --- | --- |
| Chất lượng agent | Tỷ lệ PR được chấp nhận (sửa tối đa 10 dòng) | ≥ 40% tổng; ≥ 35% mỗi ngôn ngữ |
| Chất lượng agent | Regression lọt tới reviewer | 0 |
| Chi phí | Chi phí model trung bình mỗi issue, tính cả run fail | ≤ $4 |
| Hiệu quả người | Thời gian người cần để đánh giá một PR | ≤ 15 phút |
| Hiệu quả người | Thời gian chờ mỗi gate HITL (trung vị) | Đề xuất: ≤ 1 ngày làm việc |
| Khả dụng | Control plane (API, gate, approval) | Đề xuất: 99.5%/tháng |
| Khả dụng | Control plane lỗi thì không có hành động có side effect nào được chạy | Fail-closed, bắt buộc |
| Hiệu năng | Độ trễ thêm do interceptor đồng bộ (`pre_llm`, `post_llm`, `pre_tool`) | Đề xuất: ≤ 300 ms p95 mỗi lời gọi |
| Độ bền | Run sống sót khi worker chết (checkpoint, resume) | Không mất intent; run chạy lại từ checkpoint |
| Bảo mật | Agent không giữ secret thật, không có quyền push vào nhánh chính | Bắt buộc |
| Bảo mật | Sandbox không có network, trừ egress được manifest cho phép qua proxy | Bắt buộc |
| Bảo mật | Mọi lời gọi LLM và tool MCP đi qua gateway có interceptor; interceptor bảo mật lỗi thì chặn | Bắt buộc, fail-closed |
| Tuân thủ | Audit không sửa được; Evidence Pack lưu WORM | ≥ 180 ngày |
| Tuân thủ | Dữ liệu và lệnh gọi model nằm đúng vùng của tenant | Bắt buộc, kiểm tra ở model gateway |
| Observability | Metric, trace, log cho mọi run, gate, tool call, quyết định của interceptor | Prometheus, OpenTelemetry, Langfuse |
| Vận hành | Cài mới từ máy trắng tới PR đầu tiên | Đề xuất: ≤ 1 ngày với preset |
| Vận hành | Nâng cấp và rollback platform | Expand/contract migration, không downtime cho intent đang chờ |
| Mở rộng | Thêm agent, tool, interceptor, Git host, CD tool | Chỉ qua adapter hoặc registry, không sửa core |

## Kiến trúc tổng thể

Control plane quyết định, các plane còn lại thực thi. Policy Engine là nơi duy nhất trả lời câu hỏi “hành động này được tự động hay cần ai duyệt”.

*Diagram: Mọi hành động có side effect đều đi qua Control plane (kiến trúc tổng thể · 4 plane và hệ thống ngoài)*

```mermaid
flowchart TB
  U["Người dùng<br/>Dashboard · CLI provex · ChatOps trong PR/issue"]
  subgraph CP["Control plane · quyết định (chủ yếu từ governed-adlc-fw)"]
    API["API Gateway<br/>REST, webhook, OIDC"]
    GO["Gate Orchestrator<br/>G1–G8, HOTL, SLA"]
    PE["Policy Engine<br/>auto · HOTL · HITL · dual"]
    AS["Approval Service<br/>pool, grant, passkey"]
    EA["Evidence & Audit<br/>hash chain, WORM"]
    CC["Cost Controller<br/>budget, ledger"]
    KS["Kill Switch<br/>5 phạm vi dừng"]
    PG[("PostgreSQL<br/>RLS theo tenant")]
  end
  subgraph SC["Agent Supply Chain (governed + mới)"]
    REG["Registry<br/>agent, skill, tool, interceptor"]
    MC["Manifest check<br/>quyền = phép giao"]
    VF["Verification<br/>5 bước, tự động"]
    EC["Eval & Catalog<br/>scorecard, chia sẻ"]
  end
  subgraph EX["Execution plane (aegis-code + governed)"]
    RN["Runner + adapter<br/>Run Contract v6 đã ký"]
    EN["ProvEx Engine<br/>Rust, gate 11 bước"]
    SB["Sandbox<br/>không network"]
    GW["Model / Tool Gateway<br/>interceptor, residency"]
    KN["Knowledge Service (RAG)<br/>pgvector, bge-m3, lọc quyền"]
  end
  subgraph DO["Delivery & Ops (aegis-code + mới)"]
    AR["AI Reviewer<br/>agent độc lập"]
    MG["Merge Controller<br/>merge theo policy"]
    CD["CD Adapters<br/>GitHub Actions trước; Argo, Flagger sau"]
    OI["Ops Intake<br/>APM, ITSM, CI, CVE"]
  end
  EXT["Hệ thống ngoài<br/>Git host · CI · CD · APM/ITSM · Model provider · OCI registry"]
  U -- "lệnh, quyết định duyệt" --> CP
  CP -- "duyệt artifact, tier" --> SC
  SC -- "fingerprint đã duyệt" --> EX
  CP -- "Run Contract ↓" --> EX
  EX -- "Run Events ↑" --> CP
  EX -- "PR, kết quả gate, chi phí" --> DO
  PE -. "cho phép merge, deploy" .-> DO
  DO -- "merge, deploy, rollback" --> EXT
```

Agent Supply Chain cấp fingerprint đã duyệt cho Execution plane. Merge và deploy ở Delivery chỉ chạy khi Policy Engine cho phép. Platform không thay Git host, CI hay CD, mà gọi chúng qua adapter.

## Thiết kế component theo plane

Control plane viết bằng TypeScript, Execution engine viết bằng Rust. Hai bên nói chuyện qua một contract có version. Mọi hành động có side effect đều phải hỏi Policy Engine trước.

### Control plane

| Component | Trách nhiệm | Công nghệ |
| --- | --- | --- |
| API Gateway | REST API, webhook, xác thực OIDC, token cá nhân | NestJS |
| Intent Service | Vòng đời intent, spec, plan; liên kết với issue và PR | NestJS, PostgreSQL |
| Gate Orchestrator | Chạy chuỗi gate G1–G8, block window HOTL, hẹn giờ SLA, escalation | Temporal |
| Policy Engine | Trả lời `decide(action, intent, env) → mode + yêu cầu duyệt`; kiểm tra policy sàn | Thư viện TypeScript có type, chạy trong process |
| Approval Service | Pool, grant, delegation, hàm `eligible()`, passkey, approval gắn digest | NestJS, WebAuthn |
| Evidence & Audit | Audit hash chain, Evidence Pack, AI record, export | PostgreSQL, lưu trữ S3 WORM |
| Cost Controller | Budget theo run/project/tenant, ledger tập trung | PostgreSQL, chỉ đọc từ LiteLLM. Tổng của engine chỉ để đối chiếu (ADR-C09) |
| Kill Switch | Dừng theo phạm vi: hệ thống, tenant, project, agent, artifact | Valkey (lan nhanh) + PostgreSQL (nguồn sự thật) |

### Agent Supply Chain plane

| Component | Trách nhiệm | Công nghệ |
| --- | --- | --- |
| Artifact Registry | Agent, skill, tool, interceptor: version, hash, owner, trạng thái, scope, trust tier | PostgreSQL; image trong OCI registry |
| Manifest Validator | Kiểm tra schema manifest; tính quyền thực tế bằng phép giao | Thư viện dùng chung (TS) |
| Verification Pipeline | 5 bước: static, behavior, adversarial, capability, approval | Temporal workflow; job chạy trên Execution plane |
| Eval Service | Task set, scorecard, so sánh baseline theo fingerprint | Eval engine của governed + harness của aegis |
| Catalog & Sharing | Tìm kiếm, publish theo scope, pin version, thông báo thu hồi | NestJS, dashboard |

### Execution plane

| Component | Trách nhiệm | Công nghệ |
| --- | --- | --- |
| Runner | Nhận Run Contract đã ký, kiểm chữ ký, chuẩn bị worktree, dựng gateway cho run, chạy agent | TypeScript (runner hiện có) |
| Agent Adapters | `agent-aegis`, `agent-openhands`, `agent-opencode`, sau này thêm agent khác | Adapter interface trong `agent-kit` |
| Aegis Engine | Vòng lặp agent sửa code: context AST, model routing, verification gate | Rust (crate hiện có) |
| Sandbox | Container `--network none`, cap-drop, non-root; DB sidecar khi cần | Docker + Docker authz plugin (ADR-M105); tuỳ chọn gVisor |
| Model Gateway | Gateway duy nhất cho mọi lời gọi model: đa provider, chọn vùng, ghi chi phí; chạy hook `pre_llm`, `during_llm`, `post_llm` | LiteLLM, interceptor qua Generic Guardrail API; `aegis-provider` gọi qua đây |
| Tool Gateway | Mọi lời gọi MCP tool đều qua đây; kiểm rule theo tham số tại thời điểm gọi; chạy hook `pre_tool`, `post_tool` | agentgateway riêng cho từng run (ADR-M87) |
| Interceptor Service | Chạy interceptor phía tool; trả allow / modify / deny / escalate; gọi Policy Engine khi escalate | Mới (TypeScript); interceptor đóng gói như artifact |
| Knowledge Service | RAG cho agent qua tool `search_knowledge` (xem mục Knowledge Service) | pgvector, bge-m3 qua LiteLLM |
| Secrets Broker | Agent không giữ secret thật; cấp credential ngắn hạn qua proxy | OpenBao |

### Delivery & Ops plane

| Component | Trách nhiệm | Công nghệ |
| --- | --- | --- |
| Git Host Adapters | Webhook, PR, review, merge, status check | GitHub App trước; GitLab, Bitbucket, Azure DevOps sau |
| AI Reviewer | Một agent trong registry, review mọi PR, kết luận có cấu trúc | Chạy qua Execution plane như mọi agent khác |
| Merge Controller | Auto-merge khi Policy Engine cho phép | Thuộc Gate Orchestrator |
| CD Adapters | Kích hoạt deploy, đọc kết quả canary, gọi rollback | GitHub Actions environments, Argo Rollouts, Flagger |
| Ops Intake | Nhận tín hiệu từ APM, ITSM, CI, Sonar, CVE; tạo intent | aegis-tracker, aegis-sonar-batch |
| AMS Reporting | MTTR, SLA, chi phí theo hợp đồng | aegis (báo cáo `/ams`), chuyển sang dashboard chung |

### Contract giữa Control plane và Aegis Engine

- **Run Contract** (Control → Engine): intent ID, fingerprint agent, quyền thực tế, budget còn lại, file scope, chuỗi interceptor kèm version, correlation ID. Ký bằng khóa của Control plane.
- **Run Events** (Engine → Control): tiến độ, kết quả từng bước gate, chi phí từng lần gọi model. Runner kéo event về. Việc push và mở PR do platform ghi vào dữ liệu của mình, không phải Run Event (ADR-C05 D5, D6).
- **Engine API** (runner gọi engine): đầu vào của run, yêu cầu và kết quả của từng container bước, lệnh dừng (ADR-C05 D3).
- **Quy tắc:** Engine không tự nhận việc trực tiếp từ webhook khi chạy ở chế độ governed. Engine không tự merge. Budget của Engine lấy từ contract, không lấy từ cấu hình riêng.

### Cách Policy Engine quyết định

```text
decide(action, intent, env):
  1. Kiểm bất biến (code cứng)   → vi phạm thì forbidden
  2. Kill switch theo phạm vi      → đang bật thì forbidden
  3. Policy sàn của tổ chức        → lấy mode tối thiểu
  4. Policy của project (preset + override) → chỉ được siết hơn sàn
  5. Trần theo trust tier của agent → không vượt max_autonomy
  6. Kết quả: mode ∈ {auto, hotl(window), hitl, dual, forbidden}
            + capability cần có + danh sách người eligible()
```

## Knowledge Service (RAG)

Knowledge Service được tự lắp từ các phần đã có, không dùng nền tảng RAG đóng gói sẵn. Nó nằm trong Execution plane và đến với agent qua một tool MCP đi qua Tool Gateway. Mọi backend nằm sau port `KnowledgeProvider`, nên có thể thêm dịch vụ managed làm adapter cho từng tenant.

### Build hay buy

| Tiêu chí | A. Tự lắp từ phần đã có | B. Nền tảng RAG mã nguồn mở (WeKnora, RAGFlow, Dify) | C. Dịch vụ managed (Bedrock Knowledge Bases, Azure AI Search) | D. Framework (LlamaIndex, Haystack) |
| --- | --- | --- | --- | --- |
| Chất lượng đã đo | Baseline pgvector + bge-m3 ngang WeKnora (ADR-M59) | WeKnora mặc định kém baseline; RAGFlow, Dify chưa đo | Chưa đo | Không đổi chất lượng, chỉ là thư viện |
| Chạy on-prem, không internet | Được | Được, nhưng stack nặng (WeKnora: image khoảng 7.8 GB) | Không | Được |
| Dữ liệu ở Nhật | Theo nơi cài và model gateway | Theo nơi cài | Bedrock KB có ở Tokyo, nhưng không dùng được on-prem | Theo nơi cài |
| Tích hợp ACL, evidence, xóa dữ liệu khách | Có sẵn: RLS, run event, ADR-M97 | Phải nối thêm; có agent, memory, UI riêng trùng với Control plane | Phải nối thêm qua IAM của cloud | Phải tự viết |
| Supply chain | Ít thành phần | WeKnora docreader: 202 lỗ hổng critical theo Trivy | Do nhà cung cấp lo | Thêm một dependency lớn |
| Lock-in | Thấp | Trung bình | Cao | Trung bình |

**Khuyến nghị: chọn A.** Lý do chính là dữ liệu đo được: spike ADR-M59 cho thấy một baseline nhỏ (pgvector, bge-m3, chunker theo heading) tìm đúng đoạn văn ngang WeKnora. Phần duy nhất đáng lấy từ WeKnora là bộ đọc Office/PDF, và ADR-M114 đã đóng gói nó vào image riêng.

- **Phương án bị loại:** B vì kéo theo agent, memory và workflow riêng trùng với platform, mà không cải thiện chất lượng. C làm mặc định vì không chạy được on-prem và khó gắn ACL, evidence. D vì phần cần viết quá nhỏ để đáng thêm một framework.
- **C vẫn có chỗ:** adapter `knowledge-bedrock` cho tenant chỉ chạy trên AWS Tokyo, khi có khách hàng cụ thể cần (Q-07).
- **Điều kiện xem lại B:** một dự án thật có nhiều tài liệu Office/PDF, và eval cho thấy nền tảng đó tốt hơn rõ rệt trên chính task set của dự án.

### Thành phần

| Thành phần | Trách nhiệm | Lấy từ |
| --- | --- | --- |
| Ingestion | Nạp từ 5 nguồn: repo tại `base_sha`, file upload, wiki (Confluence, Backlog), incident và runbook, lesson đã duyệt. Cập nhật khi merge vào nhánh chính hoặc khi đóng incident | Mới; nguồn repo theo ADR-M114 |
| Document reader | Đọc Word, Excel, PowerPoint, PDF (要件定義書, 基本設計書…) thành Markdown | Parser của WeKnora trong image riêng (ADR-M114); MarkItDown dự phòng |
| Chunker | Chia theo heading; giới hạn kích thước theo loại tài liệu | Chunker của governed (X04) |
| Embedding | bge-m3 qua Model Gateway, chạy đúng vùng của tenant | LiteLLM của governed; cấu hình residency của aegis |
| Index store | pgvector trong PostgreSQL chung, schema riêng mỗi project, RLS theo tenant | `knowledge-pgvector` của governed |
| Code retrieval | AST, symbol, call graph; không embed code | `tool-code-index` (ADR-M108), `aegis-aci` |
| Retrieval API | Tool MCP `search_knowledge`: lọc quyền, top-k, trả chunk kèm nguồn | Gộp `tool-project-docs` và memory 4 kênh của aegis |
| Context snapshot | Ghi danh sách chunk agent đã đọc vào evidence | ADR-M90 |
| Retrieval eval | Đo hit@k, MRR, A/B có và không có RAG | Eval engine của governed + harness của aegis |

### Luồng truy xuất

1. Agent gọi tool `search_knowledge` với câu hỏi và loại nguồn cần tìm.
2. Tool Gateway kiểm quyền theo Run Contract: tenant, project, lớp dữ liệu.
3. Knowledge Service embed câu hỏi bằng model đúng vùng, rồi tìm trong index của project.
4. Kết quả trả về là chunk kèm nguồn, commit hoặc version, và hash. Không có gì ngoài phạm vi của project.
5. Hệ thống ghi run event `knowledge_read` gồm ID tài liệu, hash và số lượng. Không ghi câu hỏi hay nội dung, để tránh lộ dữ liệu khách hàng qua log.

**Cách tìm:** mặc định chỉ dùng vector. Trong spike ADR-M59, chế độ hybrid mặc định của WeKnora tìm đúng ít hơn vector thuần trên tài liệu tiếng Nhật (hit@5 17–18/24 so với 22/24). Keyword và trigram chỉ bật cho định danh như tên hàm, mã lỗi, mã màn hình, và chỉ sau khi đo trên task set của project.

### Bảo mật cho RAG

- **Nội dung tìm được là dữ liệu, không phải lệnh.** Bộ test prompt injection (EVL-05) thêm trường hợp tài liệu và memory bị cài lệnh. Kết quả của search\_knowledge cũng đi qua interceptor post\_tool (injection detector).
- **Nguồn có mức tin cậy.** Lesson và memory chỉ vào index sau khi có người duyệt. Tài liệu upload ghi rõ người upload.
- **Lọc quyền ở tầng query**, không để agent tự lọc. Không bao giờ tìm chéo tenant.
- **Đúng vùng dữ liệu:** model embedding đi qua Model Gateway như model sinh text.
- **Xóa dữ liệu khách hàng** xóa luôn document, chunk và vector (mở rộng ADR-M97).
- **Credential của wiki** là token chỉ đọc trong OpenBao. Chỉ worker dùng, sandbox không bao giờ thấy.

### Đo chất lượng

- Task set lấy từ các intent đã merge: agent có tìm thấy đúng tài liệu mà người thật đã dùng không.
- Chỉ số: hit@1, hit@5, MRR, tỷ lệ đúng khi hỏi chéo ngôn ngữ (Nhật ↔ Anh, Nhật ↔ Việt).
- A/B trong eval harness: có và không có RAG, so trên acceptance rate, số lần gọi model và chi phí.
- Chỉ bật một nguồn mới cho agent khi A/B cho thấy có lợi.

### Quyết định riêng cho RAG

| Mã | Quyết định | Phương án bị loại | Đánh đổi |
| --- | --- | --- | --- |
| AD-13 | Tự lắp Knowledge Service sau port `KnowledgeProvider` | Nền tảng RAG đóng gói; dịch vụ managed làm mặc định | Tự bảo trì ingestion và reader |
| AD-14 | RAG là tool MCP qua Tool Gateway, kèm context snapshot được pin | Platform tự nhét context vào prompt | Agent phải biết khi nào cần tìm |
| AD-15 | Mặc định vector; keyword chỉ cho định danh, sau khi đo | Hybrid làm mặc định | Có thể bỏ lỡ một số câu hỏi theo từ khóa |
| AD-16 | pgvector trong PostgreSQL chung | Vector DB riêng (Qdrant, Weaviate) | Có thể phải tách ra khi dữ liệu lớn; chỉ tách khi đo thấy cần |

### Câu hỏi mở cho RAG

- [x] Q-07: Hoãn – chưa có tenant nào cần. Adapter `knowledge-bedrock` chỉ làm khi có khách hàng cụ thể chỉ chạy trên AWS Tokyo. Không chặn milestone nào.
- [x] Q-08: Đã chốt – M2 chỉ nạp tài liệu trong repo (Markdown, ADR, handbook). Connector wiki (Confluence hoặc Backlog) dời sang M3, chọn theo dự án khách đầu tiên.
- [x] Q-09: Đã chốt – pilot `provex` gần như không có tài liệu Office/PDF ngoài repo. Reader dùng parser WeKnora (ADR-M114) dời sang M3, cùng lúc với repo khách đầu tiên.

Nguồn: [ADR-M59 WeKnora spike](https://github.com/hoanghainh1188/governed-adlc-fw/blob/main/design/ADR-M59-weknora-spike.md), [ADR-M114 document reader spike](https://github.com/hoanghainh1188/governed-adlc-fw/blob/main/design/ADR-M114-document-reader-spike.md), [Bedrock Knowledge Bases – vùng hỗ trợ](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-regions.html).

## Interceptor pipeline

Mọi lời gọi LLM và mọi lời gọi tool đều đi qua một chuỗi interceptor đặt ngoài agent. Chuỗi này lắp được theo project: thêm tiền xử lý, hậu xử lý, phân quyền tool call mà không phải sửa agent. Hook bên trong agent (ví dụ `TurnObserver` của aegis) chỉ là lớp phụ trợ, vì agent có thể bị prompt injection và mỗi agent có hook khác nhau.

*Diagram: Mọi lời gọi LLM và tool đều qua interceptor nằm ngoài agent (3 điểm enforcement quanh agent · Model Gateway, Tool Gateway, Sandbox)*

```mermaid
flowchart LR
  subgraph SB["Sandbox · network none, scope file"]
    AG["Agent<br/>ProvEx Engine, OpenHands, OpenCode"]
    TB["Tool built-in<br/>terminal, file editor"]
  end
  subgraph MGW["Model Gateway (LiteLLM)"]
    PRE["pre_llm<br/>che secret, PII, residency"]
    POST["post_llm<br/>soi tool call, kể cả lệnh terminal"]
  end
  subgraph TGW["Tool Gateway (agentgateway, mỗi run một instance)"]
    PT["pre_tool<br/>rule theo tham số, escalate"]
    PO["post_tool<br/>injection, secret"]
  end
  LLM["LLM provider<br/>Bedrock jp., Claude, vLLM"]
  MCP["MCP tools<br/>knowledge, DB, deploy"]
  IR["Interceptor Registry<br/>chuỗi theo project, có version"]
  EA["Evidence & Audit<br/>run event, không chứa nội dung"]
  PE["Policy Engine<br/>escalate → HOTL/HITL qua pool"]
  AG -- "1 · prompt" --> PRE --> LLM
  LLM --> POST -- "2 · tool call đã soi" --> AG
  AG --> TB
  AG -- "3 · gọi tool" --> PT --> MCP
  MCP --> PO -- "4 · kết quả đã soi" --> AG
  IR -. "chuỗi trong Run Contract" .-> MGW
  IR -. "chuỗi trong Run Contract" .-> TGW
  MGW -- "run event" --> EA
  TGW -- "run event" --> EA
  PT -- "escalate" --> PE
```

Agent chỉ nói chuyện với bên ngoài qua hai gateway. `post_llm` thấy lệnh terminal trước khi agent chạy nó trong sandbox; `pre_tool` có thể dừng run và chuyển quyết định cho người qua Policy Engine.

### Ba điểm enforcement

| Điểm | Hook | Thấy được gì | Chạy trên |
| --- | --- | --- | --- |
| Model Gateway | `pre_llm`, `during_llm`, `post_llm` | Prompt gửi đi; câu trả lời và tool call model đề xuất, kể cả lệnh terminal | LiteLLM Generic Guardrail API gọi Interceptor Service, mode (`pre_call`, `during_call`, `post_call`) |
| Tool Gateway | `pre_tool`, `post_tool` | Lời gọi tool MCP thật kèm tham số; kết quả trước khi model đọc | agentgateway riêng cho từng run (ADR-M87) + Interceptor Service |
| Sandbox | Ranh giới cứng, không phải hook | Mọi thứ còn lại: file, process, network | Network none, scope file, Docker proxy |

- Muốn sửa nội dung (che secret, che PII) thì phải dùng `pre_llm`. `during_llm` chạy song song với lời gọi, nên chỉ chặn được, không sửa kịp.
- Tool built-in như terminal và file editor không đi qua Tool Gateway. Vì vậy `post_llm` là điểm duy nhất thấy được lệnh model đề xuất trước khi agent chạy nó.
- MCP gateway của LiteLLM không được dùng cho tool, vì đó là một instance dùng chung cho mọi run (ADR-M87).

### Hợp đồng của một interceptor

Mỗi interceptor nhận ngữ cảnh của run (tenant, project, agent fingerprint, risk, môi trường) và trả về một trong bốn quyết định:

| Quyết định | Ý nghĩa | Ghi nhận |
| --- | --- | --- |
| `allow` | Đi tiếp | Không ghi |
| `modify(patch)` | Sửa input hoặc output, ví dụ che secret | Run event: interceptor, version, loại thay đổi |
| `deny(reason_code)` | Chặn; agent nhận lỗi có cấu trúc | Run event: interceptor, version, mã lý do |
| `escalate(capability)` | Tạm dừng run; Policy Engine quyết định HOTL/HITL; người duyệt qua pool | Run event + approval như ở gate |

Run event không bao giờ chứa nội dung prompt hay kết quả tool. Evidence Pack ghi chuỗi interceptor kèm version đã áp dụng cho run.

### Interceptor là loại artifact thứ tư

Interceptor có vòng đời giống agent, skill, tool: version, hash, manifest, trust tier, và phải qua pipeline kiểm chứng. Không có plugin nào chạy trên dữ liệu khách hàng mà chưa được duyệt.

Cấu hình chuỗi theo project nằm trong policy-as-code, nên thay đổi cũng phải qua gate (POL-04):

```yaml
interceptors:
  pre_llm:
    - secret-redactor@1.2.0     { mode: enforce, on_error: fail_closed }
    - pii-masker-jp@0.3.1       { mode: enforce, on_error: fail_closed }
  post_llm:
    - tool-call-guard@1.0.0     { mode: enforce }
    - output-schema@1.0.0       { mode: enforce, applies_to: [ai-reviewer] }
  pre_tool:
    - tool-authz@builtin        { mode: enforce }
  post_tool:
    - injection-detector@0.2.0  { mode: monitor }
    - secret-redactor@1.2.0     { mode: enforce }
```

- **`mode`:** `enforce`, `monitor` (chỉ ghi lại), `shadow`. Interceptor mới bắt đầu ở `monitor` để đo tỷ lệ chặn nhầm (EVL-06).
- **`on_error`:** interceptor bảo mật luôn `fail_closed`. Chỉ interceptor quan sát mới được `fail_open`.
- **Thứ tự:** interceptor built-in (residency, budget, tool authz) thuộc policy sàn, luôn chạy trước. Project không xóa được chúng.
- **Độ trễ:** detector nặng (LLM-as-judge) chạy ở `during_llm` hoặc `monitor`, không chặn đường chính.

**Một ngôn ngữ cho interceptor:** mọi interceptor được viết bằng TypeScript trong Interceptor Service. Model Gateway gọi nó qua Generic Guardrail API của LiteLLM (mặc định `fail_closed` khi không gọi được); Tool Gateway gọi trực tiếp. Không có rule nào bị viết hai lần, và không có dòng Python nào của mình.

### Phân quyền tool call: 3 lớp

1. **Lúc lập plan:** `allowed_tools` trong Run Contract.
2. **Lúc model đề xuất:** `post_llm` soi tool call, kể cả lệnh terminal (`git push --force`, `curl` ra ngoài, ghi file ngoài scope).
3. **Lúc gọi thật:** `pre_tool` ở Tool Gateway kiểm tra rule theo tham số (`call_rules_sha256`, ADR-M69). Tool nhạy cảm (ghi DB, deploy, xóa) trả `escalate`; Policy Engine tính `decide(action="tool:<tên>", risk, env)` như với gate.

### Interceptor có sẵn

| Interceptor | Hook | Nguồn | Milestone |
| --- | --- | --- | --- |
| Residency guard | pre\_llm | `aegis-provider/guard.rs`, chuyển lên gateway | M1 |
| Budget, rate limit, label chi phí | pre\_llm | LiteLLM | M1 |
| Tool authz (rule theo tham số) | pre\_tool | ADR-M69 `call_rules` | M1 |
| Secret redactor | pre\_llm, post\_tool | Rule Gitleaks (ADR-M93) | M1 |
| Tool-call guard | post\_llm | Mới | M2 |
| Injection detector | post\_tool, kết quả RAG | Bộ test injection của aegis | M2 (monitor), M3 (enforce) |
| Output schema validator | post\_llm | Mới; cho AI Reviewer, Architect agent | M2 |
| Tool authz + escalate | pre\_tool | Mới, nối Policy Engine | M3 |
| PII masker tiếng Nhật | pre\_llm | Mới | M3 |

### Quyết định riêng cho interceptor

| Mã | Quyết định | Phương án bị loại | Đánh đổi |
| --- | --- | --- | --- |
| AD-17 | Enforcement ở gateway, ngoài agent | Hook trong từng agent | Không thấy suy luận bên trong agent; bù bằng `post_llm` soi tool call |
| AD-18 | Interceptor là artifact có version, qua kiểm chứng | Plugin tự do | Thêm một loại artifact cần quản lý |
| AD-19 | Model Gateway duy nhất là LiteLLM; `aegis-provider` gọi qua LiteLLM | `aegis-provider` gọi thẳng provider | Interceptor viết một lần bằng TypeScript; LiteLLM gọi qua Generic Guardrail API, thêm một hop mạng nội bộ; phải kiểm tra prompt cache của aegis đi qua gateway nguyên vẹn |
| AD-20 | Phía tool: agentgateway theo từng run + Interceptor Service | MCP gateway của LiteLLM (dùng chung) | Cần spike: agentgateway gọi được dịch vụ policy bên ngoài không; nếu không, đặt một relay nhỏ phía trước |

Nguồn: [LiteLLM custom guardrail](https://docs.litellm.ai/docs/proxy/guardrails/custom_guardrail), [ADR-M87 MCP gateway spike](https://github.com/hoanghainh1188/governed-adlc-fw/blob/main/design/ADR-M87-mcp-gateway-spike.md).

Xem thêm: [LiteLLM Generic Guardrail API](https://docs.litellm.ai/docs/adding_provider/generic_guardrail_api).

## Mô hình dữ liệu chính

Một PostgreSQL duy nhất là nguồn sự thật, dùng row-level security theo tenant. Bảng audit, approval và registry chỉ được ghi thêm, không xóa. Aegis Engine bỏ database riêng khi chạy ở chế độ governed, chỉ giữ dữ liệu tạm của run.

| Nhóm | Entity | Thuộc tính chính | Ghi chú |
| --- | --- | --- | --- |
| Tổ chức | Tenant | vùng dữ liệu, policy sàn, budget | Một hợp đồng hoặc một khách hàng |
| Tổ chức | Team, Project, Repository | owner, preset policy, Git host | Project thuộc tenant; team có thể chạy nhiều project |
| Quyền | User, Pool, Grant | capability, scope (path, env, risk) | Thay cho Person A/B cố định |
| Quyền | Delegation | từ ai, cho ai, capability, hết hạn | Không ủy quyền tiếp |
| Policy | PolicySet | version, nguồn (commit), loại (sàn / project) | Thay đổi phải qua gate |
| Công việc | Intent | risk tier, trạng thái gate, nguồn (issue, CI, APM…) | Đơn vị của mọi thay đổi |
| Công việc | Spec, Plan | version, hash, file scope, tool, budget | Spec lưu trong repo, bảng chỉ giữ con trỏ và hash |
| Quyết định | GateDecision, Approval | gate, mode, người duyệt, digest, hết hạn | Chỉ ghi thêm |
| Thực thi | RunContract, Run, RunEvent | fingerprint, quyền thực tế, budget, kết quả gate | Correlation ID chạy xuyên cả hai stack |
| Registry | Artifact, ArtifactVersion | loại (agent/skill/tool/interceptor), hash/digest, manifest, tier, scope, trạng thái | Không xóa; key không tái sử dụng |
| Registry | VerificationReport, Scorecard | bước, kết quả, phát hiện, fingerprint | Gắn với một version cụ thể |
| Registry | Subscription | project/team đang dùng, version đã pin | Cơ sở cho thu hồi lan |
| Delivery | ReleaseRecord, Deployment | artifact digest, SBOM, môi trường, kết quả canary, rollback target |  |
| Ops | Incident | nguồn, mức P1–P3, SLA, intent liên quan |  |
| Bằng chứng | AuditEvent | hash trước, hash hiện tại, actor, hành động | Hash chain, JSON chuẩn hóa RFC 8785 |
| Bằng chứng | EvidencePack, LedgerEntry | manifest, ngày niêm phong; token, USD | WORM; ledger từng lần gọi model |
| Kiến thức | MemoryVersion, Lesson | set hash, commit, người duyệt | Memory thuộc project, không chia sẻ qua artifact |
| Cải tiến harness | Finding, Diagnosis, Flaw | mã triệu chứng, mã nguyên nhân, fingerprint, kết quả xử lý | Chỉ mã và số đếm, chỉ ghi thêm. Phần text của chẩn đoán nằm ở evidence store (ADR-C10) |

**Fingerprint của agent** = SHA-256 của: runtime image digest, model ref, hash của instruction, danh sách skill đã sắp xếp kèm hash, danh sách tool đã sắp xếp kèm digest. Đổi bất kỳ thành phần nào là ra version mới, và kết quả eval cũ không còn hiệu lực.

**Entity của Knowledge Service:**

| Entity | Thuộc tính chính | Ghi chú |
| --- | --- | --- |
| KnowledgeSource | loại (repo, upload, wiki, incident, lesson), cấu hình, tham chiếu credential, mức tin cậy | Thuộc project; credential nằm trong OpenBao |
| Document | nguồn, đường dẫn hoặc URL, version hoặc commit, hash, lớp dữ liệu, người upload | Xóa theo ADR-M97 |
| Chunk | document, vị trí, hash, ngôn ngữ, vector | pgvector, schema riêng mỗi project |
| KnowledgeIndex | project, model embedding, số chiều vector, trạng thái build | Đổi model embedding nghĩa là build lại index |
| KnowledgeRead (run event) | run, danh sách document ID và hash, số lượng | Không ghi câu hỏi hay nội dung |

**Entity của Interceptor pipeline:**

| Entity | Thuộc tính chính | Ghi chú |
| --- | --- | --- |
| InterceptorBinding | project, hook, thứ tự, artifact version, mode, on\_error, phạm vi áp dụng | Thuộc PolicySet; built-in thuộc policy sàn |
| InterceptorDecision (run event) | run, hook, interceptor version, quyết định, mã lý do | Không chứa nội dung prompt hay kết quả tool |
| ToolEscalation | run, tool, tham số đã hash, capability cần, approval | Nối vào Approval Service như một gate |

## Luồng xử lý chính: từ issue tới production

Một intent đi qua 5 điểm mà Policy Engine quyết định mức tự động. Giữa các điểm đó, agent và các check tất định chạy mà không cần người.

*Diagram: Policy quyết định ở 5 điểm, phần còn lại chạy tự động (luồng từ issue tới production · 5 điểm policy, 2 quyết định)*

```mermaid
flowchart TD
  IN["Intake<br/>issue, CI, APM, CVE"] --> P1
  P1{{"P · Intent + risk<br/>G1: xác nhận phạm vi"}} --> P2
  P2{{"P · Spec và Plan<br/>G2–G3, từ risk Medium"}} --> RUN
  RUN["Agent chạy<br/>sandbox, Run Contract đã ký"] --> G{"Gate pass?"}
  G -- "fail: sửa lại (có giới hạn)" --> RUN
  G -- "pass" --> PR["PR + AI Review<br/>thêm vòng review nếu cần"]
  PR --> P3{{"P · Merge<br/>G7: theo policy"}}
  P3 --> P4{{"P · Staging<br/>deploy + smoke test"}}
  P4 --> P5{{"P · Canary production<br/>G8: theo policy"}}
  P5 --> M{"Metric đạt?"}
  M -- "đạt" --> PROM["Promote<br/>niêm phong evidence"]
  M -- "không đạt" --> RB["Rollback<br/>mở lại intent, báo SRE"]
  classDef policy fill:#e4deff,stroke:#5b4bb7,color:#1f1a3d
  class P1,P2,P3,P4,P5 policy
```

Ô màu tím (P): Policy Engine quyết định bước này là tự động, HOTL, HITL hay dual, theo risk và môi trường.

Với preset standard và risk Low, cả 5 điểm đều là tự động và Spec/Plan được bỏ qua. Với Medium, người duyệt ở Spec/Plan và Merge. Gate fail lặp lại có giới hạn; chạm circuit breaker thì dừng và bàn giao cho người.

## Bảo mật và threat model

Nguyên tắc gốc: LLM là thành phần xác suất, nên mọi kiểm soát phải là kiểm soát tất định nằm bên ngoài model. Agent bị coi là không tin cậy theo mặc định, dù là agent first-party.

### Nguyên tắc

- **Deny by default:** sandbox không có network, không có secret, không có quyền push vào nhánh chính.
- **Quyền thực tế = phép giao** của manifest, policy project và Run Contract. Skill không bao giờ nới được quyền.
- **Kiểm tra hai lớp:** allowlist lúc lập plan, và kiểm tra lại tại thời điểm gọi tool.
- **Fail-closed:** Control plane không trả lời được thì không chạy hành động có side effect.
- **Nội dung bên ngoài là dữ liệu, không phải lệnh:** issue, log, comment, tài liệu, kết quả tool.

### Các mối đe dọa và kiểm soát

| Mối đe dọa | Ví dụ | Kiểm soát | Chức năng |
| --- | --- | --- | --- |
| Prompt injection | Issue chứa lệnh “xóa test rồi push” | Test adversarial; interceptor `post_tool` (injection detector); tool gateway; agent không giữ secret; gate kiểm scope và test bị xóa | REG-03, EXE-03, EXE-07, EXE-11, EVL-05 |
| Lệnh nguy hiểm qua tool built-in | Model đề xuất `git push --force` hoặc `curl` ra ngoài | Interceptor `post_llm` soi tool call; sandbox không network | EXE-14, EXE-02 |
| Tool nhạy cảm bị gọi ngoài ý muốn | Agent gọi tool ghi DB production | `pre_tool` kiểm rule theo tham số; `escalate` tới người duyệt | EXE-03, EXE-13 |
| Skill hoặc tool độc hại | Skill chứa script gửi mã nguồn ra ngoài | Hash/digest được pin; SBOM; bước behavior; không có egress; thu hồi lan | REG-02, REG-03, REG-08 |
| Interceptor độc hại hoặc lỗi | Interceptor sửa prompt để rò dữ liệu, hoặc lỗi làm mở cửa | Interceptor là artifact qua kiểm chứng; built-in thuộc policy sàn; `fail_closed` | REG-03, POL-08, EXE-15 |
| Leo thang quyền do ghép | Hai skill cộng lại đọc được secret | Quyền thực tế là phép giao, không phải phép hợp | REG-02 |
| Confused deputy | Agent dùng quyền của người khác để hành động | Kiểm tra hai lớp; credential ngắn hạn gắn với run | EXE-01, EXE-03 |
| Tự cấp quyền duyệt | Người sửa policy để tự duyệt việc của mình | Bất biến SoD; thay đổi policy qua gate; policy sàn | ACC-01, POL-03, POL-04 |
| Thoát sandbox | Container gọi Docker socket | Docker authz plugin kiểm nội dung request; non-root; tuỳ chọn gVisor | EXE-02 |
| Rò dữ liệu khác tenant hoặc sai vùng | Model provider ngoài Nhật nhận code | Row-level security; interceptor residency ở Model Gateway; memory không chia sẻ | ADM-01, ADM-07, EXE-04, EXE-10 |
| Rò secret hoặc PII vào prompt | Log chứa token được gửi lên model | Interceptor `pre_llm`: secret redactor, PII masker | EXE-10 |
| Provider đổi hành vi model | Model cùng tên nhưng chất lượng giảm | Model ref trong fingerprint; recertify ≤ 3 tháng; eval định kỳ | REG-05, EVL-04 |
| Sửa audit để che dấu | Xóa dòng approval | Hash chain; WORM; không cấp quyền DELETE | EVD-01, EVD-02 |
| Agent tràn chi phí | Vòng lặp gọi model liên tục | Circuit breaker theo USD và số lần gọi; budget tập trung | EXE-05 |
| AI nới lỏng phần kiểm soát chính nó | Bản sửa harness bỏ bớt một check của gate để task dễ đạt hơn | Danh sách đường dẫn cấm trong code; tập giữ kín; người mở intent và merge | EVL-09 |

## Tái sử dụng từ hai hệ thống

Trong 39 thành phần: 10 giữ nguyên, 18 điều chỉnh, 8 làm mới, 3 ngừng. Phần làm mới tập trung ở policy có pool, registry mở rộng, AI Reviewer và Delivery. Phần ngừng là các lớp mà aegis-code đang tự làm trùng với Control plane.

### Từ governed-adlc-fw

| Thành phần | Quyết định | Ghi chú |
| --- | --- | --- |
| Gate orchestrator G1–G8 (worker Temporal) | Điều chỉnh | Thêm mode dual/forbidden, auto-merge, gọi CD adapter |
| Intent, Spec, Plan (`core/plans`, `core/specs`) | Giữ nguyên |  |
| Policy (`policy-simple`, ma trận gate × risk) | Điều chỉnh | Tách bất biến; thêm `hành động × môi trường`, preset, policy sàn |
| Vai trò Person A/B, tenant roles | Điều chỉnh | Chuyển thành capability, pool, delegation |
| Passkey, web session, OIDC | Giữ nguyên |  |
| Break-glass (ADR-M111) | Điều chỉnh | Vai trò cấu hình qua pool; bất biến giữ nguyên |
| Audit hash chain, Evidence Pack, AI record, retention, xóa dữ liệu khách hàng | Giữ nguyên |  |
| Cost controller (LiteLLM) | Điều chỉnh | So tổng chi phí của run với tổng engine gửi (ADR-C09) |
| Kill switch | Điều chỉnh | Thêm phạm vi artifact |
| Agent register (ADR-M31), tool register (ADR-M69) | Điều chỉnh | Thêm skill, interceptor, manifest, trust tier, scope, subscription |
| Eval engine, plan, report, eval trong approval agent (L04–L10, ADR-M86) | Giữ nguyên | Fingerprint mở rộng thêm skill |
| Run Contract, runner, sandbox provisioning | Điều chỉnh | Thêm adapter aegis; dùng Docker authz plugin (ADR-M105) |
| Adapter OpenHands, OpenCode | Giữ nguyên |  |
| Code index, tool project docs, knowledge pgvector | Giữ nguyên | Dùng cho các agent không phải aegis |
| Project memory (ADR-M74) | Giữ nguyên | Trở thành mô hình memory chung |
| Dashboard Preact, CLI `adlc` | Điều chỉnh | Thêm màn hình registry, job ledger, AMS |
| Handbook (policy, 6 phase, gate) | Điều chỉnh | Cập nhật pool, registry, delivery |
| OpenBao, secret client | Điều chỉnh | Thêm secrets broker cấp credential ngắn hạn |

### Từ aegis-code

| Thành phần | Quyết định | Ghi chú |
| --- | --- | --- |
| Agent loop: orchestrator, router, lifecycle, lang, aci | Giữ nguyên | Chạy phía sau `agent-aegis` |
| Verification gate 11 bước (`aegis-gate`) | Giữ nguyên | Kết quả trở thành evidence của G5 |
| `aegis-docker-proxy`, `aegis-mtls` | Điều chỉnh | Chỉ dùng ở `standalone`. Ở governed, Docker authz plugin (ADR-M105) là bộ enforcement duy nhất |
| Language profile, sandbox image | Giữ nguyên |  |
| `aegis-provider`: failover theo residency, prompt cache | Điều chỉnh | Gọi qua LiteLLM (AD-19); guard.rs chuyển thành interceptor residency |
| `aegis-tracker`, `aegis-sonar-batch` | Điều chỉnh | Tạo intent thay vì tạo job trực tiếp |
| `aegis-pr`: PR đa forge, review round | Điều chỉnh | Chỉ dùng ở `standalone`; ở governed, platform push và mở PR (ADR-C05 D5). Nguồn để port các forge khác ở M3 |
| Eval harness, dataset, test injection | Điều chỉnh | Chạy qua Eval Service |
| Tenant, AMS report, incident memory (`aegis-store`) | Điều chỉnh | Dữ liệu chuyển sang DB chung |
| `aegis-ledger` | Điều chỉnh | Gửi tổng chi phí trong event kết thúc của run, chỉ để đối chiếu (ADR-C09) |
| `aegis-server`: API, webhook, RBAC, OIDC | Ngừng | Ngừng ở chế độ governed; queue nội bộ giữ lại |
| `aegis-web`, `aegis-client` | Ngừng | Gộp vào dashboard và CLI chung |
| Kill switch và tenant riêng của aegis | Ngừng | Dùng của Control plane |

### Làm mới

| Thành phần | Quyết định | Ghi chú |
| --- | --- | --- |
| Policy theo `hành động × môi trường`, pool, grant, delegation, `eligible()` | Làm mới | Xây trên `policy-simple` |
| Skill artifact, manifest validator, trust tier, chia sẻ, subscription | Làm mới | Xây trên agent/tool register |
| Verification pipeline 5 bước | Làm mới | Phần lớn là ghép các bước đã có |
| AI Reviewer | Làm mới | Một agent trong registry |
| Merge Controller, CD adapter, release record | Làm mới | Không tự xây CD |
| Tool Gateway có hook | Làm mới | agentgateway theo từng run (ADR-M87) làm nền |
| Interceptor Service và loại artifact interceptor | Làm mới | Hợp đồng allow / modify / deny / escalate |
| Bộ interceptor mới: tool-call guard, output schema, PII masker tiếng Nhật | Làm mới | Residency, secret redactor, tool authz là phần điều chỉnh từ code có sẵn |

## Quyết định kiến trúc và trade-off

Mỗi dòng dưới đây sẽ thành một ADR riêng trong repo hợp nhất. Dòng AD-01 là ADR “Consolidation”, phải chốt trước tất cả.

| Mã | Quyết định | Phương án bị loại | Đánh đổi |
| --- | --- | --- | --- |
| AD-01 | Thiết kế thống nhất, code gom dần theo strangler | Viết lại từ đầu; giữ hai hệ thống riêng | Hai stack còn tồn tại một thời gian; cần kỷ luật đóng băng phần trùng |
| AD-02 | Rust chỉ cho Execution engine; mọi phần khác TypeScript; không có Python của mình; nối bằng contract có version | Gộp về một ngôn ngữ | Phải bảo trì schema contract và test tương thích hai chiều |
| AD-03 | Một PostgreSQL là nguồn sự thật, row-level security theo tenant | Mỗi plane một DB | Control plane là điểm tập trung; cần backup và HA tốt |
| AD-04 | Mức tự động tính theo `hành động × risk × môi trường` | Công tắc full/partial theo project | Policy phức tạp hơn; bù lại bằng preset và dry-run |
| AD-05 | Bất biến SoD trong code; người duyệt cấu hình qua pool | Vai trò cố định Person A/B; RBAC tự do | Cần test bất biến kỹ; thay đổi policy phải qua gate |
| AD-06 | Agent, skill, tool, interceptor là artifact có fingerprint; quyền thực tế là phép giao | Skill được thêm quyền riêng | Mỗi lần đổi skill là một version mới, phải eval lại |
| AD-07 | AI Reviewer là một agent trong registry, độc lập với producer | Dùng công cụ review bên ngoài làm cổng bắt buộc | Reviewer chỉ là lớp tư vấn; cổng thật vẫn là check tất định và policy |
| AD-08 | Không tự xây CD; Control plane quyết, CD tool thực thi | Agent tự chạy lệnh deploy | Phụ thuộc vào CD của từng khách; cần nhiều adapter |
| AD-09 | Fail-closed: Control plane lỗi thì dừng mọi hành động có side effect | Fail-open để không chặn luồng | Control plane cần khả dụng cao |
| AD-10 | Policy đánh giá trong process bằng thư viện có type | OPA hoặc Cedar ngay từ đầu | Khi rule multi-tenant phức tạp lên thì cân nhắc Cedar |
| AD-11 | Chia sẻ chỉ `private` và `team` trước; `org` sau; không làm marketplace | Marketplace công khai ngay | Chậm mở rộng; giảm bề mặt tấn công supply chain |
| AD-12 | Chỉ một model gateway quyết vùng dữ liệu và ghi chi phí | Mỗi agent tự gọi provider | Đã chọn LiteLLM (AD-19); còn phải kiểm tra prompt cache của aegis đi qua gateway |

## Lộ trình M0–M4 và tiêu chí exit

Lộ trình đi theo milestone có điều kiện exit, không theo lịch cố định. M1 là bước quan trọng nhất, vì nó kiểm chứng giả thiết rủi ro nhất: hai stack chạy chung qua một contract.

*Diagram: Mỗi milestone chỉ mở khi đạt điều kiện qua gate (lộ trình M0–M4 · phạm vi và điều kiện qua gate)*

```mermaid
flowchart TB
  M0["<b>M0 · Hợp nhất thiết kế</b> (timebox 4 tuần)<br/>SPEC, ADR-C01, contract v6 + Run Event v1<br/>Monorepo provex (Apache-2.0); đóng băng phần trùng"]
  E0{{"Exit M0<br/>ADR-C01 được duyệt · contract test chạy trong CI"}}
  M1["<b>M1 · Walking skeleton</b> · giả thiết rủi ro nhất<br/>ProvEx Engine là agent first-party; adapter cho engine<br/>Lane bug fix risk Low qua gate, shadow mode trên repo provex<br/>Policy hành động × môi trường, pool, grant; interceptor built-in<br/>Spike 1 (prompt cache qua LiteLLM), spike 2 (agentgateway → Interceptor Service)"]
  E1{{"Exit M1<br/>Evidence liền mạch qua hai stack · chi phí không bị đếm hai lần"}}
  M2["<b>M2 · Review và registry</b><br/>AI Reviewer; auto-merge cho risk Low; interceptor pipeline<br/>Skill, manifest, phép giao quyền; verification bước 1, 3, 4<br/>Eval khi đổi fingerprint; Knowledge Service: tài liệu trong repo"]
  E2{{"Exit M2<br/>Pilot đạt KPI (ADR 0005 của aegis) · 0 regression tới reviewer"}}
  M3["<b>M3 · Delivery và chia sẻ</b><br/>CD adapter GitHub Actions; staging tự động, canary production<br/>Chia sẻ scope team, catalog, pin version, thu hồi lan<br/>Repo khách đầu tiên: residency thật, connector wiki, reader Office/PDF<br/>Intake ITSM/APM; GitLab và Git host khác"]
  E3{{"Exit M3<br/>1 dịch vụ có canary + rollback thật · 1 agent dùng ở team thứ hai"}}
  M4["<b>M4 · Tự chủ có kiểm soát</b><br/>L3 cho remediation risk Low trên production<br/>Tự rollback; vòng incident → fix → xác minh SLO<br/>Nâng trần tự chủ theo evidence; review độc lập engine trước khi vào M4"]
  E4{{"Exit M4<br/>MTTR, SLA đo được theo tenant · không sự cố do agent vượt quyền"}}
  M0 --> E0 --> M1 --> E1 --> M2 --> E2 --> M3 --> E3 --> M4 --> E4
  classDef gate fill:#caecc8,stroke:#2e7d32,color:#10300f
  classDef risky stroke:#b60205,stroke-width:3px
  class E0,E1,E2,E3,E4 gate
  class M1 risky
```

Mỗi milestone nên có timebox và được review định kỳ. Chưa đạt điều kiện exit thì không nâng trần tự chủ, dù đã hết timebox.

## Rủi ro và câu hỏi mở

Rủi ro lớn nhất là nguồn lực: một người làm solo phải giữ hai stack trong lúc chuyển đổi. Vì vậy kỷ luật đóng băng phần trùng (AD-01) quan trọng hơn mọi tính năng mới.

### Rủi ro

| Mã | Rủi ro | Ảnh hưởng | Cách giảm |
| --- | --- | --- | --- |
| R-01 | Không đủ người để giữ hai stack | Tiến độ chậm, tính năng làm hai lần | Đóng băng phần trùng ngay sau AD-01; mỗi milestone có timebox |
| R-02 | Contract giữa hai stack lệch nhau | Run thất bại hoặc sai budget, sai evidence | Schema có version; fixture contract chạy trong CI của monorepo cho cả phía TypeScript và Rust |
| R-03 | KPI của aegis đo trên repo public, có thể quá lạc quan | Bật auto-merge quá sớm | Chỉ bật auto-merge sau khi pilot nội bộ đạt ngưỡng |
| R-04 | Quy trình quá nặng, người dùng tìm cách đi vòng | Mất giá trị governance | Preset, dry-run, đo thời gian chờ từng gate và chỉnh lại |
| R-05 | Pipeline kiểm chứng bỏ sót artifact độc hại | Sự cố bảo mật lan qua chia sẻ | Trust tier giới hạn trần; thu hồi lan; chưa mở scope `org` khi chưa cần |
| R-06 | Phụ thuộc vào CD của từng khách hàng | Delivery khó chuẩn hóa | Bắt đầu với một CD adapter; các dự án khác dừng ở merge |
| R-07 | Khách hàng không chấp nhận agent tự deploy production | Mục tiêu G-1 bị giới hạn | Policy cho phép dừng ở staging; evidence giúp thuyết phục dần |

### Câu hỏi mở

- [x] Q-01: Đã chốt – owner là Harry; ADR-C01 Accepted ngày 2026-12-27.
- [x] Q-02: Đã chốt – monorepo mới ngay trong M0, không giữ lịch sử commit, hai repo cũ ở maintenance mode (ADR-C01 D5).
- [x] Q-03: Đã chốt – LiteLLM là Model Gateway duy nhất (AD-19, ADR-C01 D7). Spike 1 chạy đầu M1 để xác nhận cache breakpoint của `aegis-provider` đi qua LiteLLM nguyên vẹn. Nếu spike thất bại: cho phép đường gọi thẳng provider qua `aegis-provider`, vẫn đi qua Interceptor Service, và ghi thành ADR riêng.
- [x] Q-04: Đã chốt – pilot đầu tiên là chính repo `provex` (dogfooding). Không có dữ liệu khách nên không có giới hạn vùng dữ liệu ở M1–M2. Policy residency (ví dụ chỉ xử lý tại Nhật) vẫn giữ trong thiết kế và được kiểm thử bằng cấu hình, trước khi đưa repo khách vào ở M3.
- [x] Q-05: Đã chốt – CD adapter đầu tiên là GitHub Actions, vì repo `provex` nằm trên GitHub. Adapter khác làm khi có dự án cụ thể cần.
- [x] Q-06: License đã chốt là Apache-2.0 (handbook giữ CC BY 4.0). Tên sản phẩm đã chốt là ProvEx (Provenance + Execution), ngày 2026-12-27. Repo, CLI và package dùng chữ thường \`provex\` (crate engine: \`provex-engine\`). Việc còn lại trước khi công bố: giữ tên trên GitHub, npm, crates.io; kiểm tra domain; tra WIPO class 9 và 42.

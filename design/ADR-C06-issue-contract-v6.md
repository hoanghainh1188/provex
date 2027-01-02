# ADR-C06 Cấp và kiểm Run Contract v6 ở platform

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2027-01-01) |
| Ngày | 2027-01-01 |
| Sửa đổi | 2027-01-01 (#114): Cost Controller đọc được v6 ngay trong #114 thay vì #120. Lý do: #114 nối `prepareRun` với đường cấp v6; nếu Cost Controller chưa đọc được v6 thì mọi lần chuẩn bị run đều hỏng rồi cấp lại contract mới, không dừng (ADR-C07 D4). Sửa mục 4. 2027-01-02 (#122, Harry duyệt): D1 và D4: contract v6 nào cũng có các interceptor built-in, kể cả shadow run. Lý do: gateway đã áp dụng được chuỗi (ADR-C08). Luật từ chối của D4 không đổi |
| Người quyết | Harry (owner của ADR và contract). Đã chọn trước khi viết: runner nhận schema 3 đến 6 (D2); `environment` luôn là `prod` (D3); runner từ chối chuỗi interceptor rỗng theo mặc định (D4) |
| Liên quan | Issue #113; ADR-C01 D10 và mục 5; ADR-C04 D2, D4; ADR-C05 D4, D9 và mục 4; ADR-M22 mục 2.3, 2.4; ADR-M34; `contracts/README.md` mục 1, 3, 4 |
| Thay thế | Không thay ADR nào. ADR-C01 mục 5 và ADR-M22 được sửa tại chỗ (xem mục 5) |

## 1. Bối cảnh

Engine chỉ nhận contract schema 6 (ADR-C04). Platform hiện cấp schema 3, 4 và 5, với type viết tay ở
`platform/packages/contracts`. Có bốn điểm mà các ADR trước chưa nói:

- `contracts/README.md` và ADR-C01 ghi runner nhận 6 và 5. Nhưng phần lớn run OpenHands và OpenCode
  được cấp schema 3 hoặc 4, và #113 giữ nguyên điều đó.
- v6 cần `governance`: môi trường và chế độ của từng hành động. Policy hôm nay là bảng gate × risk,
  không có khái niệm môi trường. Policy mới là việc của #124.
- Schema chỉ cho `interceptors` rỗng ở dry run L0. Nhưng v6 không có trường nào nói run là L0 hay
  shadow, và chưa có code nào chặn chuỗi rỗng.
- Engine chưa có trong register (#114), nên chưa có image đã ghim để tính fingerprint.

## 2. Quyết định

### D1 – v6 có đường cấp riêng, dùng type và parser chung

Hàm cấp v6 nằm trong `platform/packages/core`, cạnh hàm cấp schema 3–5. Hai hàm dùng chung phần kiểm
intent, plan và project. Schema 3–5 không đổi một byte nào.

- Type và parser của v6 chỉ lấy từ `@provex/contracts`. Đây là lần đầu code platform dùng package đó,
  nên CI phải chạy job `ts` khi `contracts/**` đổi.
- Contract được dựng, kiểm bằng `parseContract`, rồi ký trên canonical JSON bằng OpenBao Transit.
  Envelope gửi cho engine cũng là canonical JSON (ADR-C04 D2).
- v6 chỉ dành cho adapter `provex-engine`. Runner gặp v6 với adapter khác thì từ chối `mismatch`,
  giống engine.
- Trước #114, chưa agent nào trong register chọn được `provex-engine`. Vì vậy PR của #113 chưa nối hàm
  này vào bước chuẩn bị run; #114 nối, và truyền digest của image vào.

Các trường chưa có nguồn dữ liệu:

| Trường | Giá trị | Khi nào đổi |
| --- | --- | --- |
| `correlation_id` | UUID ngẫu nhiên, mỗi run một mã | Không |
| `agent.trust_tier` | `first_party`, do platform đặt | #114 lấy từ register |
| `fingerprint_components.runtime_image_digest` | Đầu vào bắt buộc của hàm cấp | #114 lấy từ image đã ghim |
| `fingerprint_components.skills` | Rỗng: register chưa có skill | Khi có skill |
| `memory` | `disabled` khi project tắt memory | Không |
| `knowledge` | `null`: chưa tool nào có quyền `search_knowledge` | Khi có tool đó |
| `interceptors` | Các interceptor built-in (ADR-C08 D7) | Khi project chọn được interceptor (POL-08) |

### D2 – Runner nhận schema 3, 4, 5 và 6

- Schema 3–5 dành cho OpenHands và OpenCode, tới khi hai adapter này chuyển sang v6. Lúc đó bỏ cả ba.
- Schema 6 dành cho engine.
- Runner không nhận schema 2 nữa: worker đã thôi cấp nó, và contract chưa chạy sẽ hết hạn sau 15 phút
  (mặc định). Code đọc lại contract cũ trong database vẫn hiểu schema 2.
- Version khác bị từ chối bằng `schema_unsupported`, sau khi chữ ký đúng.

### D3 – `governance` lấy từ policy hôm nay theo một bảng

| Trường v6 | Nguồn hôm nay |
| --- | --- |
| `risk_tier` | Risk của intent, cùng tên |
| `environment` | Luôn `prod` |
| `data_class` | `public`, `internal` giữ nguyên; `client_confidential` → `confidential`; `client_restricted` → `restricted`. `prohibited` thì không cấp contract |
| `policy_sha256` | `config_hash` của cấu hình hiệu lực dùng để tính các chế độ |
| `push_branch`, `open_pr` | Run L2: gate G5, vì platform chỉ push và mở PR sau khi G5 cho qua. Run L1: `forbidden`, vì kết quả chỉ là đề xuất (ADR-M33 mục 2.9) |
| `post_comment` | `auto`: platform tự đăng comment chỉ gồm mã; engine không đăng gì |
| `merge` | Gate G7, tính cả các cờ cần hai người duyệt của plan |
| `deploy` | Gate G8, bảng `production` |

Chế độ của gate đổi sang chế độ của hành động:

| Gate | v6 |
| --- | --- |
| HITL, một người duyệt | `hitl` |
| HITL, từ hai người duyệt | `dual` |
| HOTL | `hotl`, kèm thời gian chặn; thời gian chặn bằng 0 thì là `auto` |
| AUDIT, POLICY | `auto` |

- Không biết môi trường thì chọn mức chặt nhất. Với `prod`, `merge` và `deploy` không bao giờ `auto`
  (I7), và interceptor không được `fail_open` (I8). Cái giá là evidence ghi `prod` cho cả project thử.
- `block_window_min` là số phút **làm việc**, vì cấu hình tính theo lịch làm việc: 4 giờ làm việc là
  240. Quá 1440 thì ghi 1440, mức trần của schema. Thời hạn thật vẫn do Control plane tính.
- Chế độ là giá trị lúc cấp contract. Control plane vẫn tính lại ở từng gate, ví dụ khi G5 bị vượt giới
  hạn. Engine không thực hiện hành động nào trong bảng này.
- `model_policy`: `local_only` khi lớp dữ liệu chỉ được dùng model `self_hosted`, còn lại là `any`.
  Chưa có luật theo vùng (`allowed_prefixes`).

#124 thay toàn bộ bảng này. Code đặt nó trong một hàm duy nhất.

### D4 – Chuỗi interceptor rỗng bị từ chối, trừ shadow run

Runner từ chối bằng `interceptor_not_enforceable` khi:

- chuỗi rỗng, và nơi gọi không nói rõ đây là shadow run; hoặc
- chuỗi có mục mà runner không xác nhận được là gateway áp dụng.

Mặc định của cả hai là từ chối. Chưa code production nào báo shadow; #125 thêm phần đó từ cài đặt của
project.

Từ #122, hàm cấp luôn đặt các interceptor built-in vào chuỗi, kể cả cho shadow run (ADR-C08 D7). Chuỗi rỗng vì vậy chỉ
còn ở contract cấp trước #122, và vẫn bị từ chối như trên. Interceptor Service cũng từ chối chuỗi thiếu built-in.

### D5 – Thứ tự kiểm v6 ở runner

1. Hình dạng envelope: `malformed`.
2. Chữ ký trên canonical JSON của contract: `bad_signature`.
3. Version: `schema_unsupported`.
4. Schema và I1–I12 bằng parser chung: I3 là `fingerprint_mismatch`, còn lại là `malformed`.
5. Adapter khác `provex-engine`: `mismatch`.
6. Các bước đang có với database: `unknown_contract`, `mismatch`, `not_yet_valid`, `expired`,
   `revoked`, `run_not_startable`.
7. Quyền: `tool_not_enforceable`, rồi `interceptor_not_enforceable`.

Từ bước 3 trở đi chữ ký đã đúng, nên mọi lần từ chối một run đã biết được ghi như ADR-M22 mục 2.4
(`contract_rejected` và audit). "Đã biết" nghĩa là chữ ký vừa kiểm trùng với chữ ký đang lưu của run.

Bước 1–5 theo đúng thứ tự của engine, nên một contract sai cho cùng một mã ở hai bên. Schema 3–5 giữ
thứ tự cũ của ADR-M22. Runner không kiểm `repo_path` của v6: gate của engine áp dụng nó (ADR-C05 D9).

### D6 – Test hai ngôn ngữ đi qua một fixture đã ký

Test TypeScript dựng và ký contract bằng code thật, rồi so từng byte với
`contracts/fixtures/signed/`. Test Rust đưa đúng file đó cho engine: file nguyên vẹn được nhận, đổi một
byte thì `bad_signature`. Ed25519 cho cùng chữ ký với cùng key và nội dung, nên fixture ổn định.

Key chỉ dùng cho test, được tính từ một câu cố định trong test, và không nằm trong repo dưới dạng file
key. Platform không bao giờ tin key này.

## 3. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Cấp schema 5 cho mọi run OpenHands và OpenCode để giữ "6 và 5" | Đổi contract của hai adapter đang chạy ổn, trái #113 |
| `environment` là `dev` | Nới I7 và I8 cho cả project thật |
| Thêm `environment` vào cấu hình project | Đổi schema cấu hình cho một mapping tạm; #124 sẽ thiết kế lại |
| Chỉ ghi luật shadow vào tài liệu | Bật engine trước #122 thì run thật chạy mà không có interceptor nào |
| Thêm trường `shadow` vào v6 | Đổi contract; quyết định chạy shadow là của Control plane, engine không cần biết |
| Test TypeScript gọi thẳng binary của engine | Job `ts` của CI phải build Rust, thêm nhiều phút cho mỗi PR |

## 4. Hệ quả

- Tốt: hai bên dùng chung type, parser và mã lỗi; không có bản chép tay thứ hai của v6.
- Contract có tên model chứa `@` hoặc `+` bị từ chối lúc cấp, vì v6 không cho hai ký tự này.
- Project đặt `run.contract_validity_minutes` trên 1440 không cấp được v6 (I12); lỗi nêu tên cấu hình này.
- Sửa nội dung fixture đã ký phải chạy lại lệnh sinh; quên thì test TypeScript fail.
- Code đọc lại contract đã lưu chưa hiểu v6, ở sáu chỗ: Cost Controller (#114 sửa, ADR-C07 D4), snapshot,
  `tools/credentials.ts`, `knowledge-read.ts` của runner, `workflow/publish.ts` của core (dùng
  `autonomy_level`, v6 không có), và `workspace/publish.ts` của runner (dùng `agent_id`, v6 đặt trong
  `agent`). #120 đã sửa năm chỗ còn lại: chúng đọc contract qua `readContractView` của core. #121 test phần chi
  phí, trước khi có run engine thật.

## 5. Việc đi kèm trong cùng PR

| Nơi | Thay đổi |
| --- | --- |
| ADR-C01 mục 5 | Runner nhận 3–6 trong giai đoạn chuyển |
| ADR-M22 mục 2.4 | Ba mã mới và thứ tự kiểm của v6 |
| D-03 mục 8 (version 1.62) | Runner nhận 3–6; field của v6 nằm ở `contracts/` |
| `contracts/README.md` mục 1 | Các version runner nhận |
| `.github/workflows/ci.yml` | `contracts/**` chạy cả job `ts` |

# ADR-C08 Interceptor Service và residency guard ở Model Gateway

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2027-01-02) |
| Ngày | 2027-01-02 |
| Người quyết | Harry (owner của ADR), duyệt 2027-01-02 |
| Sửa đổi | 2027-01-02 (#122): `modify` chỉ dùng được ở `pre_llm`; ở `post_llm` nó là lỗi của interceptor. Lý do: thử trên LiteLLM v1.116.0 với service thật, khi câu trả lời là stream thì LiteLLM bỏ bản đã sửa và agent nhận bản gốc; service không biết call có stream hay không. Sửa D3 và bảng ở mục 1. Harry duyệt 2027-01-02<br>2027-01-02 (#122): D6: key của run dùng ProvEx Engine chỉ mở `/v1/messages` và `/key/info`; ghi giới hạn đã biết với message không có chữ. Lý do: review độc lập thấy, và test thật xác nhận, LiteLLM không gọi guardrail trước call khi prompt không có chữ. D9: nói rõ lỗi của chính service chỉ có log mã và metric. Harry duyệt 2027-01-02 |
| Liên quan | Issue #122; SPEC mục Interceptor pipeline, EXE-10, EXE-12, POL-08, ADM-07; ADR-C01 D10; ADR-C05 D9; ADR-C06 D1, D4; ADR-M24; ADR-M110 |
| Thay thế | Không thay ADR nào. ADR-C05 và ADR-C06 được sửa tại chỗ (xem mục 5) |

## 1. Bối cảnh

ADR-C01 D10 và SPEC đã chốt: interceptor viết một lần bằng TypeScript, và LiteLLM gọi qua Generic Guardrail
API. Hai tài liệu đó chưa nói service biết run nào đang gọi bằng cách nào, hash tính trên cái gì, và run của
agent cũ thì sao.

Trước khi viết, đã thử thật với đúng image LiteLLM đang ghim (v1.116.0):

| Đã thử | Kết quả |
| --- | --- |
| Giả danh run khác bằng `metadata`, `litellm_metadata`, field ở body hay header `x-litellm-*` | Không được. Service luôn nhận alias thật của virtual key |
| Tắt guardrail từ body (`guardrails: []`, `disable_global_guardrails`…) | Không được |
| `deny` ở `pre_llm` | 400, text lỗi chỉ là mã. Provider không nhận gì |
| `deny` ở `during_llm`, `post_llm` | 400, nhưng provider đã nhận prompt |
| `modify` ở `pre_llm`, và ở `post_llm` khi không stream | Nội dung được sửa |
| `modify` ở `post_llm` khi stream | **LiteLLM bỏ bản đã sửa, agent nhận bản gốc** |
| Service tắt, chậm, trả HTTP 500 hay trả không phải JSON | Call bị chặn (500) |
| Service trả `{}` hoặc `action` lạ | **LiteLLM cho qua** |
| `POST /v1/messages/count_tokens` | **Prompt tới provider mà không qua guardrail nào** |
| `fallbacks` trong body, model dự phòng có trong key | **Chạy model dự phòng, guardrail chỉ thấy tên model đầu** |
| `fallbacks` trong body, model dự phòng không có trong key | 403 |
| Stream, với `streaming_buffer_until_moderated` | `deny` ở `post_llm` chặn được, không lộ chữ nào |
| Độ trễ thêm với service giả, đủ ba hook | p95 cả call 27 ms (150 call tuần tự trên máy dev) |

Bốn dòng in đậm là bốn lỗ phải bịt. D3, D5 và D6 xử lý chúng.

## 2. Quyết định

### D1 – Một service riêng, rule nằm trong `core`

- App mới `platform/apps/interceptor`: HTTP nội bộ, không mở port ra máy chủ. LiteLLM gọi ba đường `/pre_llm`,
  `/during_llm`, `/post_llm`; hook lấy từ đường dẫn, không lấy từ body.
- LiteLLM phải gửi một service key. Key nằm trong OpenBao, tới LiteLLM qua sidecar đang có, tới service qua
  file credential. Thiếu hay sai key thì 401.
- Code của interceptor và phần chạy chuỗi nằm trong `platform/packages/core/src/interceptors/`, không có I/O.
  App chỉ lo HTTP, database và cấu hình. Nhờ vậy hàm cấp contract, runner và service dùng chung một danh sách.
- Không thêm thư viện mới.

### D2 – Run được nhận ra từ virtual key, chuỗi được đọc từ database

- Service lấy run từ alias của key (`run-<id>`, `tool-<id>-<tool>`) và tenant từ team (`sdlc-tenant-<slug>`).
  LiteLLM tự điền hai giá trị này sau khi kiểm key; agent không đổi được.
- Contract được đọc từ database trong phạm vi tenant đó (row-level security, ADR-M110). Không đọc chuỗi, model
  policy hay ID nào từ request.
- Không có alias, không thấy run, sai tenant, hoặc run đã kết thúc: `deny` với mã `run_not_active`.

### D3 – Chạy chuỗi: chỉ kết quả đúng hình dạng mới được đi tiếp

- Với mỗi hook, service chạy các mục của contract theo `order`. `modify` chuyển nội dung đã sửa cho mục sau.
  `deny` dừng chuỗi. `modify` chỉ dùng được ở `pre_llm`: ở `during_llm` prompt đã đi rồi, còn ở
  `post_llm` LiteLLM bỏ bản đã sửa khi câu trả lời là stream. Ở hai hook đó, `modify` là lỗi của interceptor. M2 mở lại
  `post_llm` khi có cách áp dụng cho stream. `escalate` là việc của M2.
- Mỗi interceptor chạy trong `timeout_ms` của contract. Quá giờ, ném lỗi hoặc trả sai hình dạng đều là lỗi của
  interceptor. `fail_closed` thì chặn, `fail_open` thì đi tiếp. Contract hôm nay luôn là `prod`, nên I8 không
  cho `fail_open`.
- Service không bao giờ trả `{}` hay `action` lạ cho LiteLLM: câu trả lời đi qua một type chỉ có ba dạng. Lỗi
  ngoài dự tính thành `BLOCKED`.
- Service có hạn chung 2,5 giây cho mỗi call; LiteLLM chờ 3 giây với `unreachable_fallback: fail_closed`. Nhờ vậy service
  thường tự trả mã. LiteLLM chỉ tự chặn khi service không trả lời.
- Agent chỉ nhận mã: `model_not_allowed`, `interceptor_failed`, `interceptor_chain_mismatch`, `run_not_active`.

### D4 – Hash tính trên code của interceptor

- Mỗi interceptor có key, version và SHA-256. Hash tính trên các file nguồn của interceptor đó, xếp theo đường dẫn.
- Giá trị được ghim trong code. Một test tính lại từ file: sửa code mà không đổi hash thì test đỏ. Đổi hash thì phải
  đổi version; một file khoá giữ các version đã phát hành, như `migrations.lock.json`.
- Service so từng mục của chuỗi với danh sách của mình: key, version, hash, hook, thứ tự, `on_failure`, timeout.
  Lệch một giá trị thì từ chối mọi call của run (`interceptor_chain_mismatch`). Runner so như vậy trước khi chạy.
- Hệ quả: nâng version giữa lúc có run thì run đó bị chặn. Khi nâng, phải chờ run engine đang chạy kết thúc.

### D5 – Residency guard

Là interceptor built-in đầu tiên: key `residency-guard`, hook `pre_llm`, `order` 0, `fail_closed`. Chỉ `pre_llm` có tên
model của gateway và chạy trước khi prompt ra ngoài; `post_llm` chỉ thấy tên của provider.

| `model_policy` | Cho qua khi |
| --- | --- |
| `any` | Model có trong `allowed_models` |
| `allowed_prefixes` | Như trên, và tên bắt đầu bằng một prefix, phân biệt hoa thường |
| `local_only` | Như trên, và model là `self_hosted` |

- Guard kiểm model được gọi **và mọi model trong `allowed_models`**. Key của run chỉ gọi được các model đó, kể cả
  qua `fallbacks`. Vậy không model nào ngoài policy tới được provider, dù guardrail không thấy model dự phòng.
- Test lấy lại các trường hợp của `aegis-provider/guard.rs`, gồm cả danh sách dự phòng có một model cloud.
- `provider_type` của model: sidecar của LiteLLM render thêm một file chỉ có tên model và `provider_type`, từ một
  template thứ hai cạnh `config.ctmpl`, vào volume riêng. Một test giữ hai template cùng danh sách model. Service đọc file này, không cần master key. Model không có trong file thì bị từ chối
  khi policy là `local_only`.

### D6 – LiteLLM chỉ mở các route platform dùng

`general_settings.allowed_routes` liệt kê từng route. Đã thử: danh sách này so khớp chính xác, nên
`/v1/messages/count_tokens` bị 403 trong khi `/v1/messages` vẫn chạy. `allowed_routes` đặt ở từng key thì so theo
prefix, nên không dùng được.

- `allowed_routes` nằm ở cả `config.ctmpl` và `config.yaml`. Khối `guardrails` chỉ ở `config.ctmpl`, vì `config.yaml`
  (máy dev, không có profile `models`) không có model nào.
- Danh sách gồm route gọi model của ba adapter và của tool, cộng các route quản trị mà Cost Controller và runner gọi.
- Test trên LiteLLM thật kiểm từng route: route gọi model phải qua guardrail; route ngoài danh sách bị 403. Nâng version LiteLLM phải chạy lại test này.
- LiteLLM chỉ gọi guardrail trước call khi tìm thấy chữ trong prompt. Đã thử: embedding bằng token ID tới thẳng
  provider, không hook nào chạy. Vì vậy key của run có contract v6 chỉ mở `/v1/messages` và `/key/info`, đúng
  hai route mà engine và runner cần. So theo prefix ở đây không hại, vì danh sách chung vẫn chặn route con.
- Giới hạn đã biết: message chỉ có ảnh hoặc document, không kèm chữ nào, tới provider trước; chỉ `post_llm` chặn
  câu trả lời. Interceptor cũng chỉ thấy chữ, không thấy ảnh, document hay tool call. Hôm nay chấp nhận được:
  chỉ engine giữ key, engine luôn gửi chữ, và key vẫn giới hạn danh sách model. Phải bịt trước khi có
  interceptor đầu tiên soi nội dung. Test thật giữ hành vi này, để biết khi LiteLLM thay đổi.
- Khi run v6 dùng tool tài liệu (chưa có), việc tạo index cần một key riêng có route embedding.

### D7 – Built-in thuộc policy sàn

- Hàm cấp v6 luôn đặt toàn bộ built-in vào đầu chuỗi, cho cả shadow run. Danh sách là hằng số trong code.
- M1 chỉ có `residency-guard`. Budget đã do virtual key áp dụng (ADR-M34); tool authz thuộc hook `*_tool` (M2).
- M1 chưa thêm phần `interceptors` vào cấu hình project, vì chưa có interceptor nào để chọn. Project vì vậy không có
  cách nào gỡ hay sửa built-in. Phần cấu hình của POL-08 làm cùng interceptor tuỳ chọn đầu tiên.
- Service từ chối contract v6 thiếu built-in, kể cả chuỗi rỗng. Đây là lớp kiểm thứ hai, phòng khi bước cấp sai.

### D8 – Run của OpenHands, OpenCode và evaluation đi qua, không có chuỗi

Guardrail áp dụng cho mọi call của gateway. Contract schema 3–5 không có `interceptors` và `model_policy`.

- Service tra database. Run đang chạy có contract schema 3–5, hoặc evaluation run đang chạy, thì được trả `NONE`:
  không sửa, không chặn, không ghi event.
- Quyền của các run này giữ như hôm nay: danh sách model của key, tính từ policy.
- Cái giá: service dừng thì các run này cũng bị chặn, và response stream của chúng bị giữ tới khi xong. Khi hai adapter cũ
  chuyển sang v6 thì bỏ phần này.

### D9 – Event và đo độ trễ

- `modify`, `deny` và mọi lỗi của một interceptor được ghi vào `run_events_v1` với nguồn `interceptor`, trước khi trả lời LiteLLM.
  Không ghi được thì chặn call. `allow` không được ghi, đúng SPEC.
- `run_not_active` và `interceptor_chain_mismatch` không gắn với interceptor nào, nên chỉ có log mã và metric.
- Lỗi của chính service (quá hạn chung, body sai hay quá lớn, database hỏng) cũng vậy: event bắt buộc có
  `interceptor_key`, và lúc đó service thường chưa biết run hoặc không ghi được. Call vẫn bị chặn. Quyết định xong
  sau hạn chung thì không ghi event, vì LiteLLM không nhận được nó.
- Event, log và metric không chứa prompt, kết quả hay tên rule. Service không log body.
- Thời gian của cả chuỗi là một histogram. `pnpm test:interceptor` đo p95 trên LiteLLM và PostgreSQL thật, và đỏ khi
  vượt 300 ms.

## 3. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Chạy interceptor trong `api` | `api` nhận request từ người dùng; lỗi hay tải ở đó sẽ chặn mọi call model |
| Gửi chuỗi trong metadata của virtual key | Thêm một bản sao của contract, có thể lệch với bản đã ký |
| Gắn guardrail theo từng key để chừa run cũ | Quên gắn thì run không được bảo vệ. Bật cho mọi call thì mặc định đã là chặn |
| Reverse proxy trước LiteLLM để chặn `count_tokens` | Thêm một thành phần; `allowed_routes` đã đủ |
| Chặn `fallbacks` trong body ở service | Guardrail API không gửi field đó sang |
| Service gọi `/model/info` bằng master key | Đưa key mạnh nhất của gateway vào thêm một nơi |
| Hash trên image của service | Đổi một dòng ngoài interceptor cũng đổi hash, và hash chỉ có sau khi build |

## 4. Hệ quả

- Tốt: engine có chuỗi được áp dụng thật, nên runner thôi từ chối vì `interceptor_not_enforceable`.
- Interceptor Service thành phần bắt buộc: nó dừng thì mọi call model dừng. Nó cần health check, và `doctor` phải kiểm nó.
- Khi LiteLLM không gọi được service, text lỗi có địa chỉ nội bộ của service. Chỉ engine nhận text này; không có dữ
  liệu hay rule nào trong đó.
- Mỗi call thêm một tới ba lần đọc database. Nếu p95 gần 300 ms thì cache contract theo run, nhưng vẫn đọc trạng thái run.
- `allowed_prefixes` đã được áp dụng nhưng chưa project nào đặt được. Nguồn cấu hình theo vùng (ADM-07) là việc riêng.

## 5. Việc đi kèm trong cùng PR

| Nơi | Thay đổi |
| --- | --- |
| ADR-C06 | D1: `interceptors` là các built-in của ADR này thay vì rỗng. D4: shadow run cũng có chuỗi. Thêm dòng "Sửa đổi" |
| ADR-C05 | Mục Interceptor và mục 4: danh sách của runner không còn rỗng. Thêm dòng "Sửa đổi" |
| ADR-M24 | Ghi `guardrails`, `allowed_routes` và file `provider_type` |
| `design/RULES.md`, `CLAUDE.md` liên quan | Luật mới cho service, route của LiteLLM và hash của interceptor |
| `platform/deploy` | Service trong Compose, role OpenBao, image trong `docker-compose.images.yml` và `images.sh`, `doctor` |
| Runbook, handbook | Cách cấp credential, và cách nâng version interceptor |

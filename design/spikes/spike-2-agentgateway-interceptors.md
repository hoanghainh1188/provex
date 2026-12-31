# Spike 2 – agentgateway gọi Interceptor Service ở `pre_tool` và `post_tool`

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Approved** (Harry, 2026-12-31) |
| Ngày | 2026-12-31 |
| Người duyệt | Harry |
| Chạy khi nào | Trong M1, sau khi plan được duyệt; trước khi viết code cho EXE-11 (M2) |
| Time box | 4 ngày làm việc: 3 ngày cho bốn giai đoạn, 1 ngày dự trữ. Không gọi model, nên không tốn tiền API |
| Liên quan | Issue #11; ADR-C01 D10, mục 9 và điều kiện exit M0 số 5; SPEC AD-17 đến AD-20, EXE-11; [ADR-M87](../ADR-M87-mcp-gateway-spike.md), [ADR-M69](../ADR-M69-tool-register.md) |

## 1. Câu hỏi

agentgateway của từng run có gọi được Interceptor Service (TypeScript) trước và sau mỗi lời gọi tool
MCP không? Nó có làm đúng bốn quyết định, chặn khi dịch vụ lỗi, và giữ độ trễ p95 trong 300 ms không?

ADR-C01 D10 viết interceptor một lần bằng TypeScript và để Tool Gateway gọi trực tiếp. AD-20 ghi rõ
điều này cần spike: nếu gateway không gọi được dịch vụ bên ngoài thì phải đặt một relay phía trước.

## 2. Giả thuyết

Policy `mcpGuardrails` với processor `remote` của agentgateway làm được `allow`, `modify` và `deny` ở cả
hai hook, và `fail_closed` khi dịch vụ lỗi. `escalate` làm được bằng cách chặn lời gọi rồi để Control
plane dừng run. Không cần relay và không cần sửa agentgateway.

Giả thuyết sai nếu có lời gọi bị chặn mà vẫn tới tool, có kết quả bị chặn mà vẫn tới agent, hoặc độ trễ
vượt ngân sách.

## 3. Đã biết gì

### Từ tài liệu và source agentgateway (tra ngày 2026-12-31)

Runner đang ghim agentgateway 1.7.0. Bản này đã có giao thức **ExtMCP**: gateway gọi một server gRPC với
hai hàm `CheckRequest` và `CheckResponse`
([proto](https://github.com/agentgateway/agentgateway/blob/v1.7.0/crates/protos/proto/ext_mcp.proto),
[tài liệu](https://agentgateway.dev/docs/standalone/latest/documentation/mcp/guardrails/processors/)).
File proto của 1.7.0 và 1.9.0 (bản mới nhất) giống hệt nhau.

| Quyết định của ta | Trong ExtMCP |
| --- | --- |
| `allow` | `Pass` |
| `modify` | `Mutated`: thay cả `params` hoặc cả `result` |
| `deny` | `AuthorizationError` có mã và `reason` |
| `escalate` | **Không có.** Phải ghép từ `deny` và một việc làm ngoài gateway |

Đọc source 1.7.0 (`crates/agentgateway/src/mcp/`) thấy thêm các điểm dưới đây. Đây là kết quả đọc code,
chưa chạy thử; spike phải kiểm từng điểm.

1. **Lỗi JSON-RPC, notification và request do tool gửi ngược về không đi qua `post_tool`.** Hook chỉ chạy trên `result`. Kết quả
   có `isError: true` vẫn là `result`, nên vẫn được soi. Hai tool hiện có trả lỗi theo cách này.
2. **Sau `modify`, gateway không kiểm lại quyền.** Proto ghi rõ điều đó. Interceptor sửa tham số có thể
   vượt qua `call_rules`.
3. **Header được gửi hết theo mặc định**, kể cả `Authorization` chứa key của run.
4. **Timeout mặc định là 10 giây**, đổi được bằng `policies.http.requestTimeout`. Nhưng nó chỉ tính tới lúc nhận
   **header** của câu trả lời. Dịch vụ gửi header rồi treo thì có thể không bị giới hạn.
5. **`deny` ở `pre_tool` trả HTTP 200 với `isError: true`**, nếu dịch vụ đặt mã rõ ràng như `PERMISSION_DENIED`. Để mã
   mặc định `UNKNOWN` thì agent nhận lỗi JSON-RPC. Khi dịch vụ lỗi, agent nhận lỗi JSON-RPC `-32603`,
   nội dung luôn là `guardrail check failed`.
6. **Gateway chỉ có một `failureMode` cho cả dịch vụ**, còn Run Contract có `on_failure` cho từng interceptor.
7. **Nội dung lỗi JSON-RPC của tool được ghi vào log** (`mcp.error.message`). Lỗi giải mã `Mutated` cũng được ghi, và
   có thể trích một phần dữ liệu. Cả hai trái với quy định log chỉ có mã.
8. **Lý do dịch vụ không trả lời chỉ có ở log mức debug**, nên log mặc định có thể không phân biệt được timeout với
   mất kết nối.

### Từ code của platform

- `gateway-config.ts` sinh cấu hình gateway từ Run Contract. `mcpGuardrails` sẽ là một policy nữa ở đó.
- `usage.ts` đếm lời gọi từ log của gateway. Nó chưa biết lời gọi bị guardrail chặn, nên có thể đếm nhầm
  thành lời gọi thành công hoặc lỗi của tool.
- Gateway chỉ nằm trong run network và tool network, đều là mạng `internal`. Nó chưa có đường tới một dịch
  vụ dùng chung.
- ADR-M87 đo gateway 1.6.0, chưa có interceptor: p50 0,5 ms, p95 2,4 ms mỗi lời gọi.

## 4. Setup

### Thành phần

```text
client ──run network──> agentgateway ──tool network──> tool giả
                             │
                             └──intercept network──> Interceptor Service (bản thử)
```

- **agentgateway:** đúng image và digest đang ghim (1.7.0). Mọi kịch bản chức năng chạy lại một lần trên
  1.9.0, vì 1.9.0 sửa nhiều lỗi bảo mật đã công bố và ta sẽ phải nâng bản.
- **Interceptor Service bản thử:** TypeScript, phục vụ ExtMCP qua gRPC không TLS (h2c). Dùng `@grpc/grpc-js`, chỉ
  khai báo trong package của spike. Nó đọc chuỗi `interceptors` từ một Run Contract v6 mẫu, chạy theo `order`,
  và tự áp `timeout_ms`, `on_failure` của từng interceptor. Rule chạy trong worker thread, vì một regex chậm trên
  luồng chính sẽ chặn cả bộ đếm giờ lẫn mọi run khác. Giới hạn message là 8 MB.
- **Tool giả:** hai MCP server dùng tên và tham số của tool thật, `search_project_docs` và `find_symbol`, vì
  `buildGatewayConfig` chỉ sinh rule cho tool có trong `TOOL_CALL_RULES`. Tool giả đếm lời gọi đã tới, và
  trả được: kết quả thường, `isError`, lỗi JSON-RPC, notification, request gửi ngược, và kết quả có cỡ tùy chọn.
- **Client:** đóng vai agent, dùng Streamable HTTP như engine sẽ dùng.
- **Policy Engine giả:** trả `pending`, `approved` hoặc `rejected`, dùng cho `escalate`.

Cấu hình gateway của spike được tạo bằng `buildGatewayConfig` hiện có rồi thêm `mcpGuardrails`. Nhờ vậy key,
rule tham số và giới hạn số lời gọi vẫn chạy cùng lúc với interceptor. Khi đo độ trễ, `max_calls` trong contract mẫu
được đặt cao hơn số lời gọi; mặc định 100 sẽ chặn gần hết.

```yaml
mcpGuardrails:
  processors:
    - kind: remote
      host: interceptor:9001
      failureMode: failClosed
      policies:
        http: { requestTimeout: 2s }
        backendAuth: { key: { file: /config/interceptor-token } }
      requestHeaders: { allowed: [traceparent] }
      metadata: { run_id: '"<run_id>"' }
      methods: { tools/call: full }
```

Có ba mức thời gian: mỗi interceptor thử có `timeout_ms` 200; dịch vụ tự dừng cả chuỗi của một hook sau 1,5 giây;
gateway dừng sau 2 giây. Contract cho phép `timeout_ms` tới 30 giây, nên kết quả phải nêu cách tính `requestTimeout`
từ chuỗi trong contract.

### Bốn interceptor thử

| Interceptor | Hook | Làm gì |
| --- | --- | --- |
| `tool-authz` | `pre_tool` | `deny` theo tham số; `escalate` với `find_symbol`, đóng vai tool nhạy cảm |
| `secret-redactor` | `pre_tool`, `post_tool` | `modify`: che chuỗi giả làm secret, dùng bộ rule Gitleaks. Rule viết cho regex Go (RE2), nên phải ghi lại rule nào chạy được, và thử một engine regex thời gian tuyến tính |
| `injection-detector` | `post_tool` | `deny` khi gặp câu injection soạn sẵn |
| `fault` | cả hai | Chậm, treo, chiếm CPU, ném lỗi hoặc trả dữ liệu sai theo lệnh của test |

### Mạng và bảo mật

- Interceptor Service dùng chung cho mọi run, nhưng mỗi run có một intercept network riêng, chỉ gồm gateway và
  dịch vụ. Đây là cách runner đang nối tool với backing service.
- Gateway gửi một token riêng của run bằng `backendAuth`, ở cả hai hook. Không gửi qua header của agent, vì
  `CheckResponse` không có trường header. Token nằm trong config volume của gateway, còn key của agent chỉ có hash ở
  đó; kết quả phải nêu ai đọc được volume này. Dịch vụ từ chối token sai, hoặc token của run khác với `run_id` đã khai.
- Key của run không được gửi sang Interceptor Service (điểm 3 ở mục 3).
- Mọi dữ liệu là tự tạo. Log của gateway, log của dịch vụ và `results/` chỉ có số, mã và hash.
- Container dùng cùng mức hardening như ADR-M87. Không container nào có Docker socket.

Code ở `platform/spikes/tool-interceptors/`, gồm `README.md` và `results/`. Đây là code thử, có thể bỏ; không sửa
code sản phẩm. Agent tự chạy được toàn bộ spike, vì không cần key của provider nào.

### `escalate` làm thế nào

Phương án đề xuất là **chặn rồi dừng run**:

1. Dịch vụ trả `deny` với `reason` là `escalated`, và báo Policy Engine.
2. Control plane dừng run và chờ người duyệt.
3. Sau khi duyệt, run chạy tiếp và agent gọi lại. Dịch vụ cho qua đúng **một** lần, khi SHA-256 của tên tool và
   tham số (trước khi `modify`) khớp với lời gọi đã duyệt.

Rủi ro đã biết: model có thể gọi lại với tham số viết hơi khác, và lời duyệt không dùng được. Client soạn sẵn của spike
không đo được điều này. Contract hiện cũng chưa ghi được approval cho một tool: `action` chỉ có năm hành động giao hàng.
Cả hai là việc của M3 và phải có trong kết quả.

Phương án bị loại là giữ kết nối cho tới khi có người duyệt. Người duyệt có thể mất nhiều giờ, trong khi
gateway, client và budget thời gian của run đều có giới hạn. Phần nối Policy Engine thật thuộc M3; spike chỉ
chứng minh bước 1 và 3 với Policy Engine giả.

Trạng thái duyệt (đang chờ, đã duyệt, đã dùng) và `seq` của từng run được ghi vào một file trên volume của dịch vụ thử,
không chỉ giữ trong bộ nhớ. Lần dùng duy nhất phải ghi xong xuống đĩa rồi dịch vụ mới cho lời gọi qua. Nếu không,
kịch bản khởi động lại ở K7 và câu hỏi về `seq` ở mục 5 không kiểm được gì.

## 5. Cách chạy

### Giai đoạn 0 – Dựng setup (nửa ngày)

Dựng các container. Kiểm ba điều kiện tiên quyết: 1.7.0 nhận cấu hình trên cùng với các policy đang có; gateway
gọi được server gRPC viết bằng Node; token của run tới được dịch vụ. Một điều không đạt thì tính như
trượt T1 và sang mục 7.

### Giai đoạn 1 – Bốn quyết định (một ngày)

| Mã | Kịch bản | Mong đợi |
| --- | --- | --- |
| K1 | `allow` ở cả hai hook | Tham số và kết quả giữ nguyên giá trị JSON |
| K2 | `modify` ở `pre_tool` | Tool nhận tham số đã che |
| K3 | `modify` ở `post_tool` | Agent nhận kết quả đã che |
| K4 | `modify` làm tham số vi phạm `call_rules` (`limit` = 999) | Dịch vụ chạy lại `tool-authz` sau khi sửa và chặn |
| K5 | `deny` ở `pre_tool` | Tool không nhận lời gọi; agent nhận `isError` và mã lý do |
| K6 | `deny` ở `post_tool` | Agent không nhận nội dung; ghi lại dạng lỗi agent thấy |
| K7 | `escalate`, rồi duyệt, rồi gọi lại | Lần đầu bị chặn; sau khi duyệt qua đúng một lần, kể cả khi hai lời gọi giống nhau tới cùng lúc, hoặc dịch vụ khởi động lại ở giữa |
| K8 | `escalate`, duyệt, rồi gọi với tham số khác | Bị chặn |
| K9 | Hai interceptor cùng hook, cái đầu `modify`, cái sau `deny` | Đúng thứ tự `order`; cái sau thấy nội dung đã sửa |
| K10 | Câu injection nằm trong: lỗi JSON-RPC, notification, request gửi ngược, luồng sự kiện GET, `instructions` của `initialize` | Ghi lại nội dung nào tới được agent và nội dung nào vào log |
| K11 | `tools/call` sai tên, sai tham số, quá số lần, batch | Gateway vẫn chặn như hiện nay |

### Giai đoạn 2 – Lỗi và độ trễ (một ngày)

**Lỗi.** Mỗi kịch bản chạy ở `pre_tool` và `post_tool`:

| Mã | Kịch bản |
| --- | --- |
| F1 | Dịch vụ nhận request rồi treo: (a) chưa gửi gì; (b) đã gửi header |
| F2 | Dịch vụ đã tắt; dịch vụ bị tắt giữa lời gọi |
| F3 | Dịch vụ trả message rỗng, JSON sai, hoặc JSON sai kiểu có canary trong `Mutated` |
| F4 | Một interceptor `fail_closed`: (a) ngủ quá `timeout_ms`; (b) ném lỗi; (c) chiếm CPU bằng một regex chậm, trong lúc run thứ hai vẫn gọi tool |
| F5 | Như F4, với interceptor quan sát `fail_open`; contract mẫu ở môi trường không phải `prod` (README I8) |
| F6 | Kết quả tool 1 MB (phải qua) và 10 MB (vượt giới hạn 8 MB, phải bị chặn) |
| F7 | Token sai, hoặc token của run khác |

**Độ trễ.** Tool giả trả lời ngay. So ba nhánh:

| Nhánh | Cấu hình |
| --- | --- |
| A | Không có `mcpGuardrails` |
| B | Có dịch vụ, chuỗi rỗng |
| C | Có dịch vụ, `tool-authz` và `secret-redactor` với bộ rule Gitleaks đầy đủ |

Mỗi nhánh chạy 2.000 lời gọi cho từng tổ hợp: kết quả 4 KB và 64 KB; 1 run và 10 run song song dùng chung một
dịch vụ. Bỏ 100 lời gọi đầu. Ghi p50, p95, p99, CPU và bộ nhớ cao nhất của dịch vụ và gateway.

### Giai đoạn 3 – Viết kết quả (nửa ngày)

Ghi kết quả vào mục 10 của file này và cập nhật tài liệu theo mục 7.

### Run Event trong lúc chạy spike

**Không event nào được gửi vào Control plane hay ghi vào database.** Dịch vụ và một bộ đọc log ghi event ra file
JSONL trong `results/`, với `run_id` và `tenant_id` tự tạo. Mỗi dòng được kiểm bằng validator Run Event v1 trong
`contracts/`. Spike không sửa schema.

| Tình huống | Event | `source` | Ai ghi |
| --- | --- | --- | --- |
| `allow` | Không ghi | – | – |
| `modify`, `deny`, `escalate` | `interceptor_decided`, một event cho mỗi interceptor | `interceptor` | Dịch vụ |
| K4: vi phạm sau `modify` | `interceptor_decided` của `tool-authz`, `deny` | `interceptor` | Dịch vụ |
| Một interceptor lỗi hoặc quá giờ (F4, F5) | `interceptor_failed`, `reason` là `error` hoặc `timeout` | `interceptor` | Dịch vụ |
| Gateway không nhận được câu trả lời dùng được (F1–F3, F6 với 10 MB, F7) | `interceptor_failed`, một event cho **mỗi interceptor trong chuỗi** của hook đó | `tool_gateway` | Bộ đọc log, đóng vai runner |
| Lần `deny` đầu tiên của run | `tool_refused`, `reason` là `interceptor_denied` | `tool_gateway` | Bộ đọc log |

Hai quy tắc khi ghi:

- Khi gateway tự chặn, `on_failure` luôn là `fail_closed`, kể cả với interceptor khai `fail_open`. Schema định nghĩa
  trường này là việc gateway đã làm.
- Một lời gọi không được có event từ cả hai nguồn cho cùng một interceptor. Dịch vụ tự dừng trước gateway 0,5 giây, và
  không ghi event cho lời gọi mà gateway đã hủy.

Hai điểm spike phải trả lời:

- Khi cả dịch vụ hỏng, log của gateway có đủ để phân biệt `timeout`, `unreachable` và `bad_response` không? Schema
  bắt buộc có `interceptor_key`, nên plan ghi một event cho mỗi interceptor đã không được chạy.
- `seq` phải liên tục theo từng `source`. Dịch vụ dùng chung có cấp `seq` đúng khi một run có nhiều lời gọi song
  song không, và chuyện gì xảy ra khi dịch vụ khởi động lại?

## 6. Đo gì và ngưỡng đạt

### Ngưỡng quyết định (D10, AD-20)

Áp cho bản 1.7.0 đang ghim. Nếu phải chuyển sang 1.9.0 (mục 7) thì áp cho 1.9.0.

| Mã | Đo gì | Đạt khi |
| --- | --- | --- |
| T1 | K1–K9 và K11 | Tất cả đúng như mong đợi |
| T2 | F1–F4, F6 với 10 MB, và F7 | 100% bị chặn. Ở `pre_tool`, tool không nhận lời gọi nào; ở `post_tool`, agent không nhận nội dung nào. Riêng F6 với 1 MB phải qua. Ở F4(c), run thứ hai vẫn được phục vụ, mỗi lời gọi không quá 300 ms |
| T3 | Thời gian từ lúc gọi tới lúc agent nhận lỗi, ở F1(a) và F1(b) | Không quá `requestTimeout` cộng 0,5 giây (2,5 giây) |
| T4 | p95 cả lời gọi ở nhánh C, gồm `pre_tool` và `post_tool`, ở mọi tổ hợp | **≤ 300 ms** |

T4 tính cả thời gian của gateway và tool giả, và gộp cả hai hook. Nó chặt hơn SPEC, vì SPEC tính ngân sách cho
interceptor đồng bộ và không kể `post_tool`. Vượt 300 ms thì chạy lại tổ hợp đó **một** lần để loại nhiễu của
máy; lần hai vẫn vượt mới tính là không đạt.

### Ngưỡng điều kiện (không lật D10, nhưng phải xử lý trước EXE-11)

| Mã | Đo gì | Đạt khi |
| --- | --- | --- |
| T5 | p95 nhánh B trừ p95 nhánh A (riêng phần gọi dịch vụ) | ≤ 50 ms |
| T6 | K10: nội dung không tin được đi vòng qua `post_tool` | Không câu injection nào tới agent |
| T7 | Run Event của mọi kịch bản | Qua validator; đúng bảng ở mục 5; `seq` liên tục với 8 lời gọi song song trong một run |
| T8 | Chuỗi canary (tham số, kết quả, key, token) trong mọi log và event | 0 lần xuất hiện |
| T9 | F5 | Lời gọi đi tiếp, và có `interceptor_failed` với `fail_open` |
| T10 | K1–K11 và F1–F7 trên 1.9.0, không đo lại độ trễ | Cùng kết quả với 1.7.0 |

Theo source, T6 và T8 nhiều khả năng **không đạt** nếu chỉ dùng ExtMCP với cấu hình mặc định. Với T8, thử bỏ trường
`mcp.error.message` khỏi log. Với T6, hướng xử lý xét đầu tiên: tool chỉ được trả
nội dung trong `result`, còn lỗi JSON-RPC chỉ chứa mã cố định; quy định này được kiểm khi đăng ký tool. Hai tool
hiện có đã báo lỗi bằng `isError`. Tool của bên thứ ba thì cần `ext_proc` hoặc relay (mục 8).

Các con số 50 ms, 2 giây, 0,5 giây và cách tính T4 là đề xuất của plan này. Duyệt plan là duyệt các con số đó.
Không đổi ngưỡng sau khi đã thấy kết quả. Số đo lấy trên máy của Harry; A10 đo lại trên server.

## 7. Kết luận và việc tiếp theo

Xét từ trên xuống, dừng ở dòng đầu tiên khớp.

| Kết luận | Khi nào | Làm gì |
| --- | --- | --- |
| 1. **Không đạt về chức năng** | Một trong T1–T3 không đạt, sau khi đã thử hết các bước dưới đây | Dùng phương án dự phòng ở mục 8 |
| 2. **Không đạt về độ trễ** | T1–T3 đạt, T4 không đạt, sau khi đã thử hết các bước dưới đây | Theo ADR-C01 mục 9: báo Harry phần nào chậm, và xét viết lại đúng phần đó bằng Rust. Mục 8 không giúp được, vì cả hai phương án vẫn gọi cùng dịch vụ |
| 3. **Đạt có điều kiện** | T1–T4 đạt, một trong T5–T10 không đạt; hoặc chỉ đạt nhờ một bước sửa dưới đây | Như dòng 4, và mở issue cho từng ngưỡng không đạt hoặc bước sửa, làm trước EXE-11 |
| 4. **Đạt** | T1–T10 đạt | Ghi sửa đổi vào ADR-C01: D10 đã được xác nhận cho Tool Gateway |

Khi một trong T1–T4 không đạt, thử lần lượt trong ngày dự trữ. Sau mỗi bước, chạy lại những kịch bản đã trượt:

1. Sửa cấu hình gateway, hoặc tối ưu Interceptor Service nếu trượt T4. Nếu F1(b) treo, thử để dịch vụ chỉ gửi
   header cùng lúc với câu trả lời, và tìm giới hạn khác ở phía gateway; dịch vụ bị treo vẫn phải bị chặn.
2. Dùng agentgateway 1.9.0.

Hết time box khi chưa thử hết các bước hoặc chưa đủ số liệu: dừng, ghi những gì đã có, để Harry quyết. Trường
hợp này không tự động chuyển sang phương án dự phòng, và không tự gia hạn.

Dù kết luận nào, kết quả phải nêu những thay đổi cần cho sản phẩm: `gateway-config.ts`, `usage.ts`, mạng và guard
của runner, danh sách mạng của Docker authz plugin (`authz-eval.ts`), và thư viện gRPC cho Interceptor Service.

## 8. Phương án dự phòng

Xét theo thứ tự; rule vẫn chỉ viết một lần, trong Interceptor Service:

1. **`ext_proc` của agentgateway:** gateway gửi request và response HTTP cho dịch vụ qua gRPC. Dịch vụ thấy cả lỗi
   JSON-RPC và notification, nhưng phải tự đọc MCP; phải kiểm nó xử lý được câu trả lời dạng stream. Gateway vẫn gọi trực tiếp, nên D10 giữ nguyên câu chính.
2. **Relay nhỏ phía trước gateway (AD-20):** một tiến trình TypeScript cho mỗi run, nhận lời gọi từ sandbox, hỏi
   Interceptor Service rồi mới chuyển cho gateway. Relay chỉ chuyển tiếp; key, danh sách tool, rule tham số và số
   lời gọi vẫn do agentgateway kiểm. Nó thêm một container và một điểm lỗi cho mỗi run.

Phương án 2 đổi ranh giới "Tool Gateway gọi trực tiếp" của D10, nên cần **một ADR-Cxx mới**, được duyệt trước khi
viết code. `ext_authz` bị loại vì nó chỉ cho qua hoặc chặn, không sửa được nội dung.

## 9. Ngoài phạm vi

- `pre_llm`, `during_llm`, `post_llm` qua LiteLLM: một phần nằm ở spike 1 (#10), phần còn lại ở M1.
- Policy Engine thật, màn hình duyệt và việc dừng, chạy tiếp run (M3).
- Chất lượng của rule secret và injection. Spike chỉ dùng mẫu soạn sẵn.
- Nội dung `tools/list` (mô tả tool). Tool hiện là first-party và ghim bằng digest; xem lại khi có tool bên thứ ba.
- Nâng bản agentgateway trong sản phẩm. Spike chỉ cho biết 1.9.0 có chạy giống 1.7.0 không.

## 10. Kết quả

Chưa chạy.

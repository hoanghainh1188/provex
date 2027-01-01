# Spike 1 – Prompt cache của `aegis-provider` qua LiteLLM

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Approved** (Harry, 2026-12-31) |
| Ngày | 2026-12-31 |
| Người duyệt | Harry |
| Chạy khi nào | Đầu M1, sau khi plan được duyệt |
| Time box | 3 ngày làm việc: 2 ngày cho bốn giai đoạn, 1 ngày dự trữ để chạy lại hoặc thử cách sửa. Trần chi phí API là 10 USD cho tất cả |
| Liên quan | Issue #10; ADR-C01 D7, D10, mục 9 và điều kiện exit M0 số 5; SPEC AD-12, AD-19, EXE-04, Q-03; ADR-M24 (LiteLLM), ADR-M71 |

## 1. Câu hỏi

Khi `aegis-provider` gọi Claude qua LiteLLM thay vì gọi thẳng, các cache breakpoint có tới Claude API
nguyên vẹn không, và engine có còn hưởng cùng tỷ lệ cache với cùng chi phí không?

ADR-C01 D7 chọn LiteLLM làm Model Gateway duy nhất, nhưng quyết định đó phụ thuộc câu trả lời này.
Agent loop gửi lại toàn bộ hội thoại ở mỗi lượt. Với kịch bản ở mục 5, cache giảm tiền gọi model từ
khoảng 0,38 USD xuống 0,08 USD mỗi hội thoại, tức hơn bốn lần. Mất cache là mất phần đó.

## 2. Giả thuyết

LiteLLM chuyển tiếp nguyên vẹn request `/v1/messages` tới deployment `anthropic/`. Vì vậy tỷ lệ đọc
cache qua gateway chỉ lệch không quá 2 điểm phần trăm so với gọi thẳng.

Giả thuyết sai nếu gateway bỏ hoặc sửa một breakpoint, đổi nội dung của prefix giữa các lượt, hoặc
làm mất số liệu cache trong `usage`.

## 3. Đã biết gì

### Từ code

`build_body` (`engine/crates/aegis-provider/src/body.rs`) đặt tối đa bốn breakpoint cho Claude API:

| Breakpoint | Vị trí | TTL |
| --- | --- | --- |
| BP1 | Tool cuối cùng | `static_ttl` |
| BP2 | Khối `system` cuối cùng | `static_ttl` |
| BP3 | Khối cuối của message chứa issue | `static_ttl` |
| BP4 | `cache_control` ở **cấp request** (automatic caching) | 5 phút |

- Vòng lặp chính dùng `static_ttl` 5 phút (`aegis-lifecycle/src/run/prepare.rs`). TTL 1 giờ chỉ dùng
  khi giải quyết conflict (`feature_integrate.rs`).
- Engine cảnh báo `CacheMiss` khi một lượt sau lượt 1 đọc được 0 token từ cache, trừ lượt ngay sau khi
  thu gọn lịch sử. KPI của engine là tỷ lệ đọc cache ≥ 70% (`CACHE_READ_MIN`).
- `ClaudeApi` gửi key trong header `x-api-key` tới `{base_url}/v1/messages`, không streaming.
- LiteLLM của platform lúc chạy spike là `ghcr.io/berriai/litellm:v1.106.6`. Adapter chỉ đọc tổng số token đọc từ
  cache; nó không đọc phần ghi cache.

### Từ tài liệu (tra ngày 2026-12-31)

- LiteLLM nói `/v1/messages` chuyển tiếp `cache_control` như đã gửi, kể cả `ttl: "1h"`, với deployment
  `anthropic/` ([native passthrough](https://docs.litellm.ai/docs/anthropic_unified/native_passthrough)).
  Tài liệu mô tả bản mới nhất, không phải riêng bản đang ghim.
- Các trang đã đọc **không nói rõ** điều gì xảy ra với `cache_control` ở cấp request (BP4) và
  `output_config.effort` khi deployment là `anthropic/`. BP4 là chỗ rủi ro nhất, vì nó cache phần hội
  thoại tăng dần.
- Claude API: cache chỉ trúng khi prefix giống hệt; cache tách theo workspace; prompt ngắn hơn mức tối
  thiểu (512 token với Haiku 5.5, Sonnet 5.5 và Opus 5.5) thì không được cache và không báo lỗi
  ([prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)).
- Cũng theo trang đó, khối cuối đã có `cache_control` với TTL **khác** BP4 thì API trả lỗi 400. Kịch
  bản 1 giờ vì vậy không đặt BP3 (xem mục 9).

## 4. Setup

### Ba nhánh so sánh

| Nhánh | Đường đi | Trả lời điều gì |
| --- | --- | --- |
| A – gọi thẳng | driver → recorder → Claude API | Mốc so sánh |
| B – qua gateway | driver → recorder → LiteLLM → Claude API | Câu hỏi chính của D7 |
| C – gateway có guardrail | như B, LiteLLM gọi thêm một guardrail giả qua Generic Guardrail API (`pre_call`) | Interceptor (D10) có làm hỏng cache không |

### Thành phần

- **Driver:** một example Rust của `aegis-provider`, dùng đúng `ClaudeApi` và `with_base_url`. Không
  viết lại client, vì thứ cần đo là request thật của engine.
- **Recorder:** proxy nhỏ bằng TypeScript trên `127.0.0.1`. Nó ghi thời gian, status, `usage` và header
  `x-litellm-*`. Cả ba nhánh đều đi qua nó, nên độ trễ nó thêm vào là như nhau. `ClaudeApi` chỉ nhận
  `http` với địa chỉ loopback, nên recorder phải chạy trên máy host.
- **Upstream giả và guardrail giả:** TypeScript, dùng ở giai đoạn 1; guardrail giả dùng cả ở nhánh C.
- **LiteLLM:** đúng image đang ghim, ghi lại digest, chạy trong một Compose project riêng có PostgreSQL.
  Tắt retry, fallback và response caching. Mỗi model chỉ có một deployment. Có ba model của engine:
  `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`.
- **Vị trí code:** driver ở `engine/crates/aegis-provider/examples/`; phần còn lại, `README.md` và
  `results/` ở `platform/spikes/litellm-cache/`. Đây là code thử, có thể bỏ. Không sửa code sản phẩm và
  không thêm Python.

### Bảo mật

- Driver dùng virtual key riêng cho nhánh B và C, `max_budget` 5 USD, chỉ cho phép ba model trên.
- **Harry tự chạy** mọi lần gọi API thật (giai đoạn 0 và 2) trong Terminal của mình; agent không giữ và
  không thấy provider key (R028, R035). Agent chuẩn bị lệnh và đọc file kết quả.
- Key vào qua biến môi trường. Nhánh A và LiteLLM dùng key của cùng một workspace.
  Key không được ghi vào file, log hay kết quả.
- Prompt là nội dung tự tạo, không lấy từ repo của khách. `results/` chỉ có số, mã và hash.

## 5. Cách chạy

### Giai đoạn 0 – Chuẩn bị (nửa ngày)

Dựng setup. Gọi thử một request ở mỗi nhánh để biết, trên đúng bản LiteLLM đang ghim:

- Virtual key dùng được qua `x-api-key`.
- `/v1/messages` có trả header `x-litellm-overhead-duration-ms`. Nếu không có, T7 được đo bằng upstream
  giả ở giai đoạn 1.
- Generic Guardrail API có chạy với `/v1/messages`.

### Giai đoạn 1 – So request, không tốn tiền (nửa ngày)

LiteLLM trỏ tới upstream giả. Upstream giả lưu body nhận được và trả về `usage` định sẵn, có đủ phần
tách 5 phút và 1 giờ. Kiểm các trường hợp:

1. Hội thoại 10 lượt, TTL 5 phút và 1 giờ, có `effort`, có khối `thinking` kèm chữ ký.
2. Guardrail trả về nội dung không đổi.
3. Guardrail thay một chuỗi giả làm secret trong kết quả tool cũ, theo cùng một cách ở mọi lượt.
4. Upstream trả 429 kèm `retry-after`, 529 và 400; virtual key hết budget. Ghi lại engine nhận lỗi nào.

**Chỉ khi giai đoạn 0 cho thấy thiếu header `x-litellm-overhead-duration-ms`:** đo thêm độ trễ của gateway
cho T7. Upstream giả trả lời ngay. Riêng phép đo này, nhánh A đi driver → recorder → upstream giả. Gọi ít
nhất 200 lần ở mỗi nhánh A và B, xen kẽ nhau, bỏ 20 lần đầu của mỗi nhánh. Thời gian đo tại recorder. Không
dùng API thật để tính phần chênh này, vì thời gian trả lời của model dao động lớn hơn 150 ms rất nhiều.

Nếu T1 hoặc T2 (mục 6) không đạt: dừng, chưa chạy giai đoạn 2, chuyển sang "Khi có ngưỡng
không đạt" ở mục 7.

### Giai đoạn 2 – Gọi Claude API thật (nửa ngày)

Kịch bản hội thoại **soạn sẵn**, để mọi nhánh gửi cùng số token:

- 10 lượt. Phần đầu khoảng 12.000 token (tool 5.000, `system` 3.000, issue 4.000); mỗi lượt thêm
  khoảng 1.500 token gồm `tool_use` và `tool_result`. `max_tokens` là 32.
- Mọi request gửi `effort` là `high` với Sonnet và Opus; Haiku không gửi. Guardrail của nhánh C trả về
  nội dung không đổi.
- Câu trả lời của model không được đưa vào lượt sau; lượt sau dùng câu trả lời soạn sẵn.
- Mỗi hội thoại có một nonce cùng độ dài ở tool **đầu tiên**. Nhờ vậy hội thoại nào cũng bắt đầu với
  cache trống và các nhánh không đọc cache của nhau.
- Các lượt chạy nối tiếp, cách nhau dưới 5 phút. Các nhánh chạy xen kẽ (A, B, C, A, B, C…).

| Kịch bản | Model | TTL | Nhánh | Số hội thoại mỗi nhánh | Ước tính USD |
| --- | --- | --- | --- | --- | --- |
| S1 | Sonnet 5.5 (Core) | 5 phút | A, B, C | 5 | 1,25 |
| S2 | Sonnet 5.5 (Core) | 1 giờ, không BP3 | A, B | 3 | 0,57 |
| S3 | Haiku 5.5 (Light) | 5 phút | A, B | 3 | 0,03 |
| S4 | Opus 5.5 (Expert) | 5 phút | A, B | 2 | 0,67 |
| S5 | Sonnet 5.5, 5 lượt, gửi lại câu trả lời **thật** của model | 5 phút | A, B | 1 | dưới 0,50 |

Tổng khoảng 3 USD. Driver tự dừng khi chi phí tính được chạm 10 USD. Theo tính toán, tỷ lệ đọc cache lý
tưởng của S1 là 86% (162.000 trên 187.500 token). S5 chỉ kiểm việc gửi lại khối `thinking` thật không
gây lỗi; không dùng để so tỷ lệ, vì hai nhánh có câu trả lời khác nhau. Kết quả S5 vẫn là một ngưỡng quyết
định (mục 6).

### Giai đoạn 3 – Viết kết quả (nửa ngày)

Ghi kết quả vào mục 10 của file này và cập nhật tài liệu theo mục 7.

## 6. Đo gì và ngưỡng đạt

Tỷ lệ đọc cache dùng công thức của KPI trong engine:
`cache_read / (input + cache_read + cache_creation)`, cộng token của cả hội thoại rồi mới chia.

### Ngưỡng quyết định (D7)

Áp cho nhánh B, và cho nhánh C với guardrail **không đổi nội dung**. Nhánh C cũng quyết định, vì ở chế
độ governed mọi lời gọi model đều đi qua interceptor: cache hỏng ở C là hỏng khi chạy thật. Riêng S5 chỉ
chạy ở A và B, nên chỉ xét nhánh B.

| Mã | Đo gì | Đạt khi |
| --- | --- | --- |
| T1 | Request tới upstream giả, so với request driver gửi | Mọi breakpoint còn đúng vị trí, `type` và `ttl`, ở mọi lượt. `tools`, `system`, `messages` và `output_config` giống nhau về giá trị JSON. Bỏ `cache_control` ra, phần chung giữa hai lượt liên tiếp giống nhau từng byte |
| T2 | `usage` thô mà recorder nhận từ gateway, so với `usage` upstream giả trả về. Không dùng `Usage` của engine, vì engine tự điền phần tách TTL khi bị thiếu | Bằng nhau ở `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` và phần tách 5 phút/1 giờ |
| T3 | Tỷ lệ đọc cache trung bình, S1–S4 | Với từng kịch bản: thấp hơn A không quá 2 điểm phần trăm, và ≥ 70% |
| T4 | Lượt sau lượt 1 đọc 0 token từ cache, S1–S4 | Không nhiều hơn A |
| T5 | Chi phí **đầu vào** (input, đọc và ghi cache) trung bình mỗi hội thoại, tính từ `usage` bằng `engine/config/pricing.toml`. Không tính output, vì độ dài câu trả lời không kiểm soát được | Với từng kịch bản S1–S4: ≤ 1,02 × A |
| S5 | Lỗi khi gửi lại khối `thinking` thật có chữ ký (kịch bản S5) | Không lời gọi nào ở B gặp lỗi mà A không gặp. Lỗi 429 và 529 của provider không tính là S5 không đạt |

S5 ngang mức với T1–T5, vì engine không gửi lại được `thinking` qua gateway thì không chạy được agent loop.

**Một lần trượt cache lẻ không đủ để kết luận.** Một lần trượt ở lượt cuối của S1 đã kéo tỷ lệ trung
bình xuống khoảng 2,6 điểm. Vì vậy khi T1 và T2 đạt mà T3, T4 hoặc T5 không đạt, chạy lại đúng kịch bản
đó **một** lần cho mọi nhánh. Lần hai đạt thì tính là đạt và ghi cả hai lần vào kết quả; lần hai vẫn
không đạt thì tính là không đạt.

**S5 có quy tắc chạy lại riêng**, vì nó xét lỗi chứ không xét cache. Lỗi ở đây không kể 429 và 529:

- B lỗi mà A không lỗi: chạy lại S5 **một** lần ở cả hai nhánh. Lần hai vẫn vậy thì tính là không đạt.
- A cũng lỗi: đó không phải bằng chứng chống lại gateway. Kết luận là "Chưa kết luận" (mục 7), phải sửa
  kịch bản.
- S5 bị ngắt vì 429 hoặc 529: chạy lại cho tới khi đủ 5 lượt ở cả hai nhánh. Chưa đủ thì chưa được tính là đạt.

### Ngưỡng điều kiện (không lật D7, nhưng phải xử lý trong M1)

| Mã | Đo gì | Đạt khi |
| --- | --- | --- |
| T6 | Chi phí LiteLLM ghi, so với chi phí tính từ cùng `usage`, gồm cả output | Lệch không quá 1% mỗi hội thoại, cả TTL 5 phút và 1 giờ |
| T7 | `x-litellm-overhead-duration-ms` của mọi lời gọi ở nhánh B (khoảng 130 lời gọi). Nếu LiteLLM không trả header này: p95 của B trừ p95 của A, đo với upstream giả ở giai đoạn 1 | p95, hoặc hiệu hai p95, ≤ 150 ms |
| T8 | Guardrail **có thay** nội dung (giai đoạn 1, trường hợp 3) | Đạt T1, trừ đúng đoạn được thay |
| T9 | Lỗi 429, 529, 400 và hết budget | Engine phân loại đúng: 429 và 529 được thử lại, 400 và hết budget thì không |

Báo cáo thêm, không đặt ngưỡng: tổng thời gian mỗi lời gọi (p50, p95) của A, B, C, và phần C chậm hơn
B. Ngân sách p95 300 ms của interceptor được đo ở spike 2 (#11), không đo ở đây.

Các con số 2 điểm, 2%, 1% và 150 ms là đề xuất của plan này, chưa có trong ADR nào. Duyệt plan là duyệt
các con số đó. Không đổi ngưỡng sau khi đã thấy kết quả.

## 7. Kết luận và việc tiếp theo

Xét từ trên xuống, dừng ở dòng đầu tiên khớp.

| Kết luận | Khi nào | Làm gì |
| --- | --- | --- |
| 1. **Chưa kết luận** | Nhánh A tự nó dưới 70%, hoặc quá 5% lời gọi lỗi vì provider, hoặc S5 lỗi ở cả A và B (không kể 429, 529) | Sửa kịch bản hoặc chạy lại giai đoạn 2 **một** lần. Vẫn vậy thì báo Harry |
| 2. **Không đạt** | Một trong T1–T5 hoặc S5 không đạt, sau khi đã thử hết các bước dưới đây | Dùng phương án dự phòng ở mục 8 |
| 3. **Đạt có điều kiện** | T1–T5 và S5 đạt, một trong T6–T9 không đạt; hoặc chỉ đạt nhờ một bước sửa dưới đây | D7 giữ nguyên. Mở issue M1 cho từng ngưỡng không đạt hoặc bước sửa |
| 4. **Đạt** | T1–T9 và S5 đạt | Ghi sửa đổi vào ADR-C01: D7 đã được xác nhận |

Khi một trong T1–T5 hoặc S5 không đạt, thử lần lượt trong ngày dự trữ. Sau mỗi bước, chạy lại giai đoạn 1;
đạt thì chạy lại các kịch bản đã trượt:

1. Sửa cấu hình LiteLLM.
2. Đặt BP4 bằng tay ở khối cuối, như `body.rs` đang làm cho Bedrock. Recorder sửa body trước khi
   chuyển tiếp, vì `build_body` không mở ra ngoài crate và code sản phẩm không đổi.
3. Thử bản LiteLLM ổn định mới nhất.

Endpoint `/anthropic` của LiteLLM (pass-through) có thể dùng để tìm nguyên nhân. Nó không được tính là
đạt khi chưa chứng minh được budget, danh sách model và guardrail vẫn có hiệu lực trên đường đó.

Hết time box khi chưa thử hết các bước hoặc chưa đủ số liệu: dừng, ghi những gì đã có, để Harry quyết.
Trường hợp này không tự động chuyển sang phương án dự phòng, và không tự gia hạn.

## 8. Phương án dự phòng

Nếu không đạt: cho phép `aegis-provider` **gọi thẳng provider ở chế độ governed, nhưng vẫn gọi
Interceptor Service qua HTTP trước và sau mỗi lời gọi model**. Rule không được viết lại bằng Rust (D10).

Việc này đảo câu chính của D7 và đổi ranh giới sở hữu, nên cần **một ADR-Cxx mới**, được duyệt trước
khi viết code. ADR đó phải thay cả ba chỗ của ADR-C01: D7; dòng Model Gateway ở mục 3 và dòng "Gọi
model" ở mục 7; câu "LiteLLM gọi interceptor" của D10. Nó cũng phải nói rõ các quyết định còn lại của
ADR-C01 vẫn có hiệu lực, vì `CLAUDE.md` chỉ có trạng thái `Superseded` cho cả ADR.

ADR đó phải trả lời những thứ LiteLLM đang làm và đường gọi thẳng sẽ mất:

- Provider key nằm ở đâu. Hiện sandbox chỉ thấy virtual key của run, không thấy provider key.
- Ai chặn khi vượt budget, và kill switch thu hồi quyền gọi model bằng cách nào.
- Chi phí vào `cost_records` bằng đường nào mà không bị đếm hai lần (điều kiện exit M1).
- Làm sao bảo đảm engine không bỏ qua Interceptor Service, và `fail_closed` khi dịch vụ đó không trả lời.
- Residency và danh sách model được áp ở đâu.

Model tự host và agent khác vẫn đi qua LiteLLM; phương án dự phòng chỉ áp dụng cho engine với Claude.

## 9. Ngoài phạm vi

- Bedrock, Vertex AI, model tự host, streaming và chất lượng câu trả lời.
- Interceptor thật và độ trễ của nó (spike 2, #11).

Hai điều thấy khi viết plan, không xử lý trong spike:

- `ClaudeApi::with_base_url` từ chối `http` ngoài loopback, còn sandbox gọi LiteLLM ở
  `http://litellm:4000`. Adapter cho engine ở M1 phải giải quyết việc này.
- Theo tài liệu Claude API, lượt đầu của phiên giải quyết conflict (BP3 1 giờ và BP4 5 phút trên cùng
  một khối) sẽ bị trả lỗi 400. Chưa kiểm với API thật; cần một issue riêng.

## 10. Kết quả

**Kết luận: Đạt có điều kiện** (dòng 3 của mục 7). Mọi ngưỡng T1–T9 và S5 đều đạt với LiteLLM v1.116.0.
Nhánh C không đạt T1 với v1.106.6 đang ghim, nên kết quả này chỉ có nhờ bước sửa 3.

- D7 giữ nguyên: LiteLLM là Model Gateway duy nhất ở chế độ governed. Không cần phương án ở mục 8.
- Điều kiện: nâng LiteLLM của platform lên v1.116.0 trở lên trước khi engine gọi model qua gateway có
  guardrail. Việc này là issue #149.

Cả bốn giai đoạn chạy trong ngày 2027-01-01 và tốn 2,99 USD.

Cách chạy lại và số liệu thô: [`platform/spikes/litellm-cache/`](../../platform/spikes/litellm-cache/README.md).

### Giai đoạn 1

Mỗi dòng là một bước ở mục 7. "Nhánh C" gồm guardrail trả về không kèm nội dung, trả lại nội dung không
đổi, và thay nội dung (T8), ở cả TTL 5 phút và 1 giờ.

| Bước | LiteLLM | T1 nhánh B | T1 và T8 nhánh C | T2 | T9 | Guardrail thấy mọi lời gọi |
| --- | --- | --- | --- | --- | --- | --- |
| Theo mục 4 | v1.106.6 | Đạt | **Không đạt** | Đạt | Đạt | Có |
| 1. Sửa cấu hình: `scan_only_tool_results` | v1.106.6 | Đạt | Đạt | Đạt | Đạt | **Không** |
| 2. BP4 đặt bằng tay | v1.106.6 | Đạt | **Không đạt** | Đạt | Đạt | Có |
| 3. Bản ổn định mới nhất | v1.116.0 | Đạt | Đạt | Đạt | Đạt | Có |

- **Nguyên nhân nhánh C không đạt:** sau khi gọi guardrail, v1.106.6 đổi `tools` sang dạng OpenAI rồi đổi
  ngược lại, kể cả khi guardrail không sửa gì. Mỗi tool bị thêm `"type": "custom"` và đổi thứ tự khóa.
  Bốn breakpoint, `system`, `messages` và `output_config` vẫn nguyên. v1.116.0 giữ nguyên tool nào
  guardrail không sửa.
- **Bước 1 đạt ngưỡng nhưng không dùng được cho D10.** Guardrail chỉ nhận kết quả tool: nó không được gọi
  ở lượt 1 và không thấy `system`, issue hay câu trả lời của model. Plan không có ngưỡng nào cho
  việc này, nên bỏ qua bước 1 và chạy giai đoạn 2 với bước 3 là một điểm lệch khỏi mục 7.
  Harry duyệt ngày 2027-01-01, trước khi gọi API thật.
- **Lỗi mà engine nhận (T9):** phân loại thử lại đúng ở mọi nhánh. Ba điểm khác với gọi thẳng:
  - Header `retry-after` của lỗi 429 không tới engine, ở cả hai bản. Engine phải tự chọn thời gian chờ.
  - v1.106.6 đổi 529 thành 500. Engine vẫn thử lại, nhưng không biết là provider quá tải. v1.116.0 giữ 529.
  - Hết budget trả về 422, và LiteLLM không gọi provider. v1.106.6 ghi loại lỗi là `budget_exceeded`;
    v1.116.0 ghi `invalid_request_error`, và chuyển `budget_exceeded` sang `error.litellm_error_type`
    (sửa ngày 2027-01-01, #149: bản đầu ghi là không phân biệt được hết budget với request sai). Engine
    hiện không đọc trường này.

### Giai đoạn 0

Lần gọi thử bị từ chối với lỗi 401 ở cả ba nhánh, kể cả nhánh gọi thẳng, vì API key sai. Giai đoạn 0 không
được chạy lại; đây là điểm lệch thứ hai khỏi plan. 185 lời gọi qua gateway ở giai đoạn 2, với key đúng, trả lời cả ba câu hỏi của nó:

- Virtual key dùng được qua `x-api-key`.
- Mọi lời gọi đều có header `x-litellm-overhead-duration-ms`, nên T7 không cần đo bằng upstream giả.
- Guardrail chạy với `/v1/messages`: 50 lần gọi guardrail cho 50 lời gọi ở nhánh C.

### Giai đoạn 2

320 lời gọi, không lỗi nào, không lần nào phải chạy lại. Nhánh B và C dùng LiteLLM v1.116.0.

| Kịch bản | Nhánh | Tỷ lệ đọc cache, A | Tỷ lệ đọc cache (T3) | Lượt trượt cache, A / nhánh này (T4) | Chi phí đầu vào so với A (T5) |
| --- | --- | --- | --- | --- | --- |
| S1 Sonnet, 5 phút | B | 86,53% | 86,53% | 0 / 0 | 100,00% |
| S1 Sonnet, 5 phút | C | 86,53% | 86,53% | 0 / 0 | 100,00% |
| S2 Sonnet, 1 giờ | B | 86,53% | 86,53% | 0 / 0 | 100,00% |
| S3 Haiku, 5 phút | B | 86,53% | 86,53% | 0 / 0 | 100,00% |
| S4 Opus, 5 phút | B | 86,14% | 86,53% | 0 / 0 | 97,87% |

Ở S1, S2 và S3, `usage` đầu vào của mọi nhánh bằng nhau ở từng lượt. Ở S4, một hội thoại của nhánh A đọc cache
ít hơn ở một lượt; nhánh B giống hội thoại còn lại của A.

| Mã | Kết quả | Đạt |
| --- | --- | --- |
| T1, T2, T8, T9 | Xem giai đoạn 1, dòng v1.116.0 | Đạt |
| T3, T4, T5 | Bảng trên | Đạt |
| S5 | Không lời gọi nào bị từ chối; A và B đều gửi lại 4 khối `thinking` thật | Đạt |
| T6 | Lệch lớn nhất 0,000% trên 19 hội thoại, gồm cả TTL 1 giờ | Đạt |
| T7 | p95 là 44 ms, p50 là 14 ms, trên 135 lời gọi | Đạt |

Tổng thời gian mỗi lời gọi, chỉ báo cáo: A p50 1.567 ms, p95 2.613 ms; B p50 1.739 ms, p95 2.718 ms; C p50
1.821 ms, p95 2.498 ms. A và B tính trên mọi kịch bản, C chỉ có S1. Tính riêng S1, C chậm hơn B 6 ms ở p50 và
nhanh hơn 220 ms ở p95.

Những điều các ngưỡng không cho thấy:

- **B chậm hơn A nhiều hơn con số của T7.** So từng cặp lời gọi cùng hội thoại và lượt, trung vị của B trừ A là
  khoảng 120 ms trên mọi kịch bản và 240 ms ở S1, trong khi LiteLLM tự báo 14 ms. Ở S2 thì B nhanh hơn. Thời
  gian của model dao động lớn và A luôn chạy trước, nên số liệu này chưa chứng minh gateway chậm, cũng chưa loại trừ.
- **34 câu trả lời báo 0 token output** (32 của Haiku, chia đều A và B; 2 của Opus ở A). Với chúng, T6 chỉ so
  được phần đầu vào.
- **T1 chỉ so các phần plan nêu.** LiteLLM còn thêm `"stream": false` ở cấp request; T1 không báo điều này.
  Giai đoạn 1 chỉ dùng request của Sonnet.

# ADR-C10 Vòng cải tiến harness: từ lỗi của run tới thay đổi đã được kiểm chứng

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2027-01-02) |
| Ngày | 2027-01-02 |
| Người quyết | Harry (owner của ADR), duyệt 2027-01-02. Đã chọn ngày 2027-01-02: cấm cả `platform/` với intent `--from-flaw` (D5); giữ các ngưỡng như đề xuất (D4, D7) |
| Sửa đổi | 2027-01-02 (#174): đổi số từ ADR-C09 sang ADR-C10, vì [ADR-C09](ADR-C09-engine-run-cost.md) đã là ADR về chi phí của run dùng engine (#121). Không quyết định nào đổi. 2027-01-02 (#174, Harry duyệt): D3 chốt agent chẩn đoán chạy ở worker, và chỉ đọc event, diff và `run_report`, không đọc Langfuse. Thêm việc gateway và sổ chi phí phải nhận. Bỏ câu hỏi mở 1. Lý do: code hiện chưa đọc được nội dung trace, một project Langfuse chứa dữ liệu của mọi tenant, và Interceptor Service chặn call không thuộc run nào. Câu chính của D3 không đổi |
| Liên quan | Issue #171, #174; SPEC EVL-02, EVL-03, EVL-04, KNW-03, REG-01; ADR-C05 D6, D10; ADR-C07 D2, D6; ADR-E09; ADR-M31 mục 2.5; ADR-M34; ADR-M40 mục 2.2; ADR-M51; ADR-M53; ADR-M81; ADR-M82 mục 2.3, 2.6; ADR-M83 mục 2.3; ADR-M85; ADR-M86; ADR-M97; ADR-M109 |
| Thay thế | Không thay ADR nào. Giữ nguyên ADR-M109 mục 2.5: platform không tự mở thay đổi |

## 1. Bối cảnh

Khi agent làm hỏng một run, nguyên nhân có thể nằm ở harness: hướng dẫn khó hiểu, tool báo lỗi không rõ,
vòng lặp dừng sai lúc. Platform đã ghi nhiều tín hiệu về việc này, nhưng chưa có chỗ nào gom lại. Người
muốn cải tiến phải đọc từng run.

Mục tiêu: gom lỗi thành dữ liệu có cấu trúc, rồi dùng AI để chẩn đoán và viết bản sửa cho chính harness.

Những thứ đã có và được dùng lại:

| Đã có | Dùng cho |
| --- | --- |
| `run_events` và `run_events_v1`, chỉ ghi thêm (ADR-C05 D6) | Nguồn tín hiệu |
| Fingerprint của agent; digest của image engine ghim trong register (ADR-C07 D2) | Biết lỗi thuộc version nào của harness |
| Evaluation, prompt variant, phép so `differs` (ADR-M81, M82, M83, M86) | Kiểm chứng bản sửa |
| Task set riêng của project (ADR-M85) | Biến lỗi đã sửa thành bài kiểm tra |
| Lesson ở G8 (ADR-M109) | Bài học do **người** ghi. ADR này lo phần do **máy** phát hiện |

Các ràng buộc có sẵn mà thiết kế phải theo:

- Payload của Run Event và bảng chỉ ghi thêm không chứa text tự do hay dữ liệu khách (R030).
- Platform không tự sửa `AGENTS.md`, memory, cấu hình hay handbook (ADR-M109 mục 1 và 2.5).
- G5 chặn mọi run thêm, sửa hoặc xoá file hướng dẫn của agent (ADR-M34). Vì vậy agent không sửa được
  `AGENTS.md` trong một run, kể cả khi có người yêu cầu.
- Evaluation chưa chạy được cho engine (ADR-C07 D6).

"Harness" trong ADR này gồm hai phần: **cấu hình agent** trong register (file hướng dẫn, `allowed_tools`), và
**code của engine** chạy agent (prompt, ACI, vòng lặp, context). Gate, policy, contract và interceptor là bên
kiểm soát harness, không phải harness.

## 2. Quyết định

Luồng chung:

```text
Event đã có ──(code)──> finding ──(AI chẩn đoán)──> diagnosis ──(code gom nhóm)──> flaw
                                                                                     │
                       người đọc và mở intent  <─────────────────────────────────────┘
                                  │
        AI viết bản sửa trong một run bình thường, qua G1–G8
                                  │
        evaluation trước/sau  ──> người duyệt ──> version mới trong register
```

### D1 – Finding do code suy ra từ event đã có, không dùng LLM

**Finding** là một triệu chứng quan sát được trong một run. Một bước của worker đọc event của run rồi ghi
finding vào bảng mới `run_findings`, chỉ ghi thêm, chỉ có mã, ID và số đếm.

| Mã `symptom` | Suy ra từ | `detail` |
| --- | --- | --- |
| `gate_not_passed` | v1 `agent_failed`, lý do `gate_failed` | Bước fail ở lần thử cuối |
| `gate_step_repeated` | v1 `gate_step_finished`: cùng bước `fail` từ 2 lần thử trở lên | Mã bước |
| `gave_up` | v1 `agent_failed`, lý do `agent_gave_up` hoặc `no_usable_answer` | Mã lý do |
| `loop` | `loop_detected` | – |
| `limit_reached` | v1 `agent_stopped` (`budget`, `duration`, `iterations`) hoặc `outcome` `max_*` của `agent_finished` | Loại giới hạn |
| `ci_failed_after_finish` | Agent báo xong, nhưng `ci_checked` của cùng `head_sha` là `failed` | – |
| `out_of_scope` | `changes_checked` có `out_of_scope` lớn hơn 0 | – |
| `tool_failing` | `tool_used`: từ 3 lời gọi, và từ một nửa trở lên hỏng | Mã tool |
| `tool_refused` | `tool_refused` | Mã lý do |
| `changes_requested` | `g7_checked` có `changes_requested` lớn hơn 0 | – |

- Mỗi dòng có: `tenant_id`, `project_id`, `run_id`, agent và version, fingerprint khi có, `symptom`, `detail`, số
  đếm, `detector_version`.
- `(run_id, symptom, detail, detector_version)` là duy nhất, nên chạy lại không sinh dòng trùng. Tín hiệu CI và
  review tới sau khi run kết thúc; bước này chạy lại khi có `ci_checked` hoặc `g7_checked` mới.
- Lỗi hạ tầng không thành finding: `model_gateway_failed`, `engine_lost`, `engine_error`, `provisioning_failed`
  và run do người kill. Đó là lỗi của platform hoặc quyết định của người, không nói gì về cách agent làm việc. Run có bằng chứng v1 không đủ (ADR-C05 D6) cũng bị bỏ
  qua, và được đếm riêng.
- Finding không đổi kết quả run, không chặn gate, không tạo escalation.

**Contract không đổi.** Giới hạn cần biết: engine chưa gửi số liệu về tool có sẵn của nó (ví dụ sửa file sai
chỗ, tham số sai). Muốn có thì cần một loại Run Event mới, chỉ gồm mã và số đếm. Đó là thay đổi contract, làm
bằng issue riêng khi dữ liệu của giai đoạn 1 cho thấy cần.

### D2 – Triệu chứng và nguyên nhân là hai bảng

Triệu chứng là sự thật do code ghi. Nguyên nhân là phán đoán của AI và có thể sai. Vì vậy chẩn đoán nằm ở bảng
riêng `finding_diagnoses`, chỉ ghi thêm: finding, mã `layer`, fingerprint của agent chẩn đoán, hash của phần text.
Chẩn đoán lại thì thêm dòng mới.

| `layer` | Nghĩa | Ai sửa |
| --- | --- | --- |
| `instructions` | File hướng dẫn của agent | AI viết prompt variant (D5) |
| `engine_prompt` | Prompt trong `engine/prompts/` | AI viết bản sửa |
| `context` | Chọn và cắt context | AI viết bản sửa |
| `tool` | Schema, mô tả, thông báo lỗi, code của ACI | AI viết bản sửa |
| `loop` | Retry, điều kiện dừng trong engine | AI viết bản sửa |
| `gate`, `policy` | Gate hoặc policy sai hay quá chặt | Chỉ người |
| `task` | Intent, spec hoặc plan chưa rõ | Không sửa harness |
| `repository` | Test chập chờn, build hỏng sẵn | Không sửa harness |
| `evaluation` | Bài kiểm tra sai | Chỉ người |
| `model` | Giới hạn của model | Không sửa harness; xem chọn model |
| `unknown` | Không đủ bằng chứng | Không làm gì |

Sáu nhóm cuối là bắt buộc. Thiếu chúng, AI sẽ vá harness cho cả lỗi không thuộc về harness.

Phần giải thích bằng chữ lưu trong evidence store, loại mới `finding_diagnosis`. Nó theo đúng luật lưu giữ, hold và
xoá dữ liệu khách đang có (ADR-M51, ADR-M97).

### D3 – Agent chẩn đoán chỉ đọc và không có tool

- Là một agent trong register, có fingerprint và phải được duyệt. Không có tool, không có workspace, không có quyền ghi.
- Chạy trong **worker**, bằng vòng lặp thường, không qua Temporal. Agent không chạy lệnh nào, nên sandbox của runner không bảo vệ
  thêm được nhiều. Cái giá: worker xử lý text không tin cậy cạnh credential của platform. Vì vậy câu trả lời chỉ được parse theo
  schema, có giới hạn kích thước, và không bao giờ được dùng làm lệnh, đường dẫn hay câu truy vấn.
- Gọi model qua LiteLLM như mọi agent, có budget riêng theo tháng. Hết budget thì dừng tới tháng sau.
- Interceptor Service chặn mọi call không thuộc run đang chạy (ADR-C08 D8, D9), và một dòng chi phí chỉ thuộc về intent hoặc evaluation
  run. Cả hai phải nhận thêm loại việc "chẩn đoán". Cách làm cần ADR riêng trước khi code (#176).
- Đầu vào: finding, chuỗi event, và diff cùng `run_report` trong evidence store. Thiếu phần nào thì ghi là thiếu; không đủ bằng chứng
  thì trả `unknown`.
- **Không đọc Langfuse.** Một project Langfuse chứa trace của mọi tenant (ADR-M53), nên key đọc sẽ thấy hết.
- Giới hạn cần biết: run `failed` của engine không có diff, và chỉ run `succeeded` mới có báo cáo (ADR-C05). Với `gate_not_passed` và
  `gave_up`, agent chỉ có chuỗi event. Nếu 20 chẩn đoán đầu có quá nhiều `unknown`, bước tiếp theo là để engine xuất một bản ghi
  riêng cho từng run, bằng ADR mới.
- Đầu ra theo schema cố định. Sai schema thì bỏ, không đoán.
- Mọi đầu vào là **dữ liệu không tin cậy**: redact secret, vô hiệu tag của platform, gắn nhãn dữ liệu (ADR-E09).
- Chạy theo lô, không chạy trong lúc run đang diễn ra.
- Chỉ chạy với project đã bật `learning.diagnosis`; mặc định tắt. Data class của project vẫn quyết định model nào được
  dùng. `prohibited` thì không bao giờ chạy. Project đầu tiên là `provex`, vì nó không có dữ liệu khách.

### D4 – Flaw là nhóm finding có cùng mã, gom bằng code

- **Flaw** gom theo `(tenant, project, agent, layer, symptom, detail)`. Không dùng LLM để gom, nên kết quả lặp lại được và
  giải thích được. Hai nguyên nhân khác nhau có thể rơi vào một nhóm; người đọc tách chúng khi mở intent.
- Flaw hiện ra khi có finding ở từ 3 intent khác nhau trong 30 ngày. Riêng `out_of_scope` hiện ngay từ lần đầu. Hai con số này là
  cấu hình: `learning.flaw_min_intents`, `learning.flaw_window_days`.
- Kết quả của flaw lưu ở `harness_flaw_outcomes`, chỉ ghi thêm, như lesson: `applied` (kèm intent), `dropped` (kèm mã lý do:
  `not_harness`, `duplicate`, `wont_fix`, `fix_rejected`). Bản sửa bị loại vẫn được giữ, để không ai thử lại đúng cách đã hỏng.
- Sau khi áp dụng, flaw gặp lại ở fingerprint mới thì mở lại. Đây là thước đo thật của bản sửa.

### D5 – AI viết bản sửa trong một run bình thường; người mở intent và người merge

Người đọc flaw rồi chạy `adlc intent create --from-flaw <id>`. Từ đó là một intent như mọi intent, qua đủ G1–G8. Platform
**không** tự mở intent, không tự merge, không tự đổi register.

- **Text của chẩn đoán không tự động đi vào prompt của agent sửa.** Người viết mô tả của intent bằng lời của mình. Đây là
  chỗ cắt đường đi của prompt injection: trace của một run xấu không thể tự nó thành lệnh cho run sau.
- **`instructions`:** AI không sửa file hướng dẫn đang dùng, vì G5 chặn. Nó viết một prompt variant trong `eval/prompts/`
  (ADR-M82 mục 2.3). Evaluation so variant với file hiện tại. Nếu tốt hơn, người chép nội dung vào file hướng dẫn và tạo version
  mới trong register.
- **`engine_prompt`, `context`, `tool`, `loop`:** intent trên repo `provex`, sửa code dưới `engine/`.
- **Agent luôn chạy bằng image đã ghim**, không chạy từ nhánh nó đang sửa. ADR-C07 D2 đã bảo đảm điều này: digest nằm trong
  register và trong contract.

**Đường dẫn bị cấm.** Plan của một intent `--from-flaw` không được nhận các đường dẫn sau, ngoài `.github/`, `.sdlc/` và file
hướng dẫn mà mọi plan đã bị cấm (ADR-M40 mục 2.2):

- `contracts/`, `design/`, `handbook/`
- `platform/`
- `engine/policies/`, `engine/crates/aegis-gate/`, và các crate `provex-contract*`, `provex-governed`

Danh sách nằm trong code, không phải cấu hình, và dùng đúng phép kiểm `protected_path` của plan. Cần sửa những chỗ này thì
người mở một intent thường. Lý do: bên bị kiểm tra không được tự sửa bên kiểm tra nó, kể cả khi bản sửa trông hợp lý.

### D6 – Bản sửa chỉ được nhận khi có số liệu trước và sau

Người duyệt chỉ kích hoạt version mới khi có đủ:

1. Một evaluation trên cả task set của project, gồm version hiện tại và version mới, đạt các điều kiện của ADR-M86 mục 2.3.
   "Không kém hơn" vẫn chỉ do phép so `differs` quyết định.
2. Một evaluation trên **tập giữ kín**, cũng không kém hơn. Tập này là task set riêng gắn vào server bằng `SDLC_EVAL_TASKS_DIR`
   (ADR-M81). Nó không nằm trong repo, vì repo công khai và agent đọc được mọi file trong bản clone. Kết quả trả cho người duyệt;
   ID và nội dung task không vào PR, issue hay flaw.
   Giới hạn: task set gắn kiểu này hiện chỉ chạy trên repo mẫu (ADR-M85 mục 1), nên nó đo năng lực chung, không đo riêng trên `provex`.
3. Nếu tái hiện được: một task mới lấy từ intent đã merge của flaw (ADR-M85). Task đó do người duyệt, như mọi task.

**Giới hạn thống kê.** Với task set nhỏ, phép so chỉ bắt được thay đổi lớn. "Không kém hơn" nghĩa là "chưa thấy kém
hơn", không phải "đã tốt hơn". Bằng chứng tốt hơn đến từ D4: flaw có gặp lại hay không.

**Điều kiện trước.** Bản sửa code engine chỉ được làm theo D5 khi evaluation đã chạy được cho engine và digest của image đã nằm
trong phép so bằng chứng (ADR-C07 D6). Trước đó, flaw của engine chỉ để người đọc.

### D7 – Làm theo ba giai đoạn, mỗi giai đoạn có điều kiện dừng

| Giai đoạn | Nội dung | Điều kiện để bắt đầu | Dừng lại nếu |
| --- | --- | --- | --- |
| 1. Đếm | D1, `adlc metrics findings` | Exit M1: đã có run thật của pilot #125 | Sau 30 run, không triệu chứng nào lặp lại |
| 2. Chẩn đoán | D2, D3, D4, `adlc flaws list` | Giai đoạn 1 cho thấy có triệu chứng lặp lại | Harry kiểm 20 chẩn đoán, `layer` đúng dưới 70% |
| 3. Sửa | D5, D6 | Giai đoạn 2 đạt; với engine thì thêm điều kiện ở D6 | 5 bản sửa liên tiếp không được nhận |

Không phần nào nằm trong M1. Các ngưỡng là mức khởi đầu Harry đã chọn, chỉnh lại khi có dữ liệu thật. Mỗi giai đoạn là một issue riêng.

## 3. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Agent tự sửa harness ngay trong lúc chạy | Không tái lập được run; fingerprint trong contract không còn đúng |
| AI tự mở intent và tự merge bản sửa | Trái ADR-M109 mục 2.5. Chưa có dữ liệu để tin |
| LLM gom nhóm và đặt tên flaw | Kết quả đổi theo mỗi lần chạy, không theo dõi được theo thời gian |
| Ghi lời giải thích vào Run Event hoặc bảng finding | Trái R030; không xoá được khi khách yêu cầu |
| Agent chẩn đoán chạy ở runner | Cần contract mới, hàng đợi và container cho một việc không chạy lệnh nào |
| Đọc các lần gọi model trong Langfuse | Key đọc được mọi tenant; chỉ một bộ lọc tag ngăn cách họ |
| Engine xuất bản ghi riêng cho từng run ngay từ đầu | Phải đổi contract và lưu thêm dữ liệu nhạy cảm, khi chưa biết có cần không |
| Tự đưa chẩn đoán vào prompt của agent sửa | Mở đường cho prompt injection đi từ trace của run này sang run khác |
| Đặt tập giữ kín trong repo | Agent đọc được, nên không còn là giữ kín |
| Thêm Run Event mới ngay từ đầu | Chưa biết cần số liệu nào; event đã có đủ cho giai đoạn 1 |
| Dùng lại bảng `intent_lessons` | Lesson do người ghi, gắn với một intent. Finding do máy ghi, gắn với run, và nhiều hơn nhiều |

## 4. Hệ quả

- Tốt: giai đoạn 1 có ích ngay cả khi không làm tiếp, vì nó cho biết nên sửa gì trước. Không tốn tiền model.
- Tốt: bản sửa của AI đi cùng đường với mọi thay đổi khác, nên không có cửa phụ nào cần bảo vệ riêng.
- Đánh đổi: vòng này chậm, vì người phải mở intent, viết mô tả và duyệt. Đó là chủ ý. Khi có đủ dữ liệu, nới phần nào thì
  viết ADR mới.
- Đánh đổi: cấm cả `platform/` nghĩa là AI không sửa runner qua đường này, dù runner cũng ảnh hưởng tới agent.
- Rủi ro lớn nhất là chẩn đoán sai mà điểm vẫn nhích lên do may mắn. D2, D6 và điều kiện dừng ở giai đoạn 2 giảm rủi ro
  này, không xoá được nó.
- Cần làm khi ADR được duyệt: thêm chức năng vào SPEC Module 12, thêm dòng vào threat model ADR-M80 cho agent chẩn đoán, và ba issue.

## 5. Test cần có

- Giai đoạn 1: mỗi `symptom` có fixture có và không có triệu chứng. Chạy lại không sinh dòng trùng. `ci_checked` tới muộn vẫn được
  tính. Lỗi hạ tầng và run bị kill không sinh finding. Bảng chỉ ghi thêm và không có cột text. Hai tenant không thấy dữ liệu của nhau.
- Giai đoạn 2: đầu ra sai schema bị bỏ. Payload tấn công trong log và diff không đổi được `layer` sang mã ngoài danh sách. Project chưa
  bật thì không có lần gọi model nào. Xoá dữ liệu khách xoá luôn phần text.
- Giai đoạn 3: plan của `--from-flaw` bị từ chối với từng đường dẫn cấm, kể cả qua glob. Text chẩn đoán không có trong prompt của run.

## 6. Câu hỏi mở

1. Có cần tập giữ kín chạy trên chính `provex` không? Lịch sử repo đã công khai, và task set gắn riêng hiện chỉ chạy trên repo mẫu.
2. Có cần cho phép flaw gom qua nhiều project của cùng tenant không? Bản này không cho, để tránh trộn dữ liệu.

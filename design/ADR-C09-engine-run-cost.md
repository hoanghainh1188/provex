# ADR-C09 Chi phí của run dùng engine: một nguồn, và một lần đối chiếu

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2027-01-02) |
| Ngày | 2027-01-02 |
| Người quyết | Harry (owner của ADR và contract), duyệt 2027-01-02 |
| Liên quan | Issue #121; SPEC EXE-05, EVD-04; ADR-C05 D6, D9; ADR-C06 mục 4; ADR-M24 mục 2.5; ADR-M45; ADR-M49; spike 1 (T6) |
| Thay thế | Không thay ADR nào. ADR-C05 và ADR-M24 được sửa tại chỗ (mục 5) |

## 1. Bối cảnh

Một run dùng engine có hai nơi đếm tiền. LiteLLM ghi từng lời gọi, và platform chép vào `cost_records`.
Engine cũng có ledger riêng để tự dừng khi hết budget. ADR-C05 D6 đã chốt số chính thức là của LiteLLM,
nhưng còn ba điểm chưa rõ:

- SPEC vẫn viết Cost Controller "đọc từ LiteLLM và aegis-ledger". Làm đúng câu này thì tiền bị cộng hai lần.
- Engine chỉ gửi tổng tiền trong `agent_finished`. Run bị dừng hoặc thất bại thì không có số để so.
- Chưa ADR nào nói so khi nào, và báo ở đâu.

Đã thử trên LiteLLM v1.116.0 (image đang ghim) với provider giả và Claude Haiku 4.5, ngày 2027-01-02:

| Tình huống | LiteLLM ghi | Ledger của engine |
| --- | --- | --- |
| Gateway tự thử lại sau lỗi 529 | Một dòng, cho lần thành công | Một lần gọi |
| Provider ngắt kết nối | Một dòng `failure`, 0 USD | Không có |
| Client ngắt trước khi có câu trả lời | Một dòng, đủ tiền, sau khi provider trả lời xong (10/10 lần) | Không có |
| Ghi cache 5 phút, ghi cache 1 giờ, đọc cache | Đúng 1,25 lần, 2 lần và 0,1 lần giá input | Cùng hệ số |
| Hai câu trả lời trùng ID của provider | Chỉ một dòng | Hai lần gọi |

Bảng giá có sẵn của LiteLLM cho ba model `jp.` đã gồm 10% phụ phí vùng, giống engine.

## 2. Quyết định

### D1 – `cost_records` chỉ có một nguồn là LiteLLM

- Số của engine chỉ nằm trong `run_events_v1`. Không code nào cộng nó vào `cost_records`, budget hay báo cáo.
- Lời gọi client đã ngắt vẫn được tính, vì provider vẫn thu tiền.
- Luật duy nhất `(tenant_id, source_ref)` giữ cho việc sync lại không ghi thêm dòng nào.

### D2 – Engine gửi tổng tiền ở cả ba event kết thúc

- `agent_stopped` và `agent_failed` có thêm `cost_usd`, **không bắt buộc**. `agent_finished` giữ nguyên.
- Engine gửi trường này mỗi khi biết tổng. Job bị bỏ giữa chừng (không tự báo kết thúc) thì engine không
  biết, nên không gửi; nó không bao giờ gửi 0 thay cho "không biết". Runner và Control plane không gửi, vì không biết số của engine.
- Ý nghĩa giống `agent_finished`: tổng của cả run, gồm phần trước một lần crash, làm tròn lên 6 chữ số.
- Vẫn là Run Event v1: event cũ vẫn hợp lệ. Platform cũ sẽ từ chối event mới, nên phải cập nhật platform
  trước image engine.

### D3 – So một lần cho mỗi run, sau khi chi phí đã về đủ

- Vòng sync của worker làm việc này, sau một lượt sync thành công và trong cùng lock. Không thêm vòng mới.
- Run được so khi có contract v6, đã kết thúc quá `SDLC_WORKER_COST_SYNC_SETTLE_MINUTES` (mặc định 30
  phút), và chưa được so. Lý do phải chờ: LiteLLM ghi theo lô, và lời gọi bị ngắt chỉ được ghi khi
  provider trả lời xong (engine chờ tối đa 10 phút).
- Chỉ so run bắt đầu trong khoảng `SDLC_WORKER_COST_SYNC_CATCH_UP_MINUTES` (mặc định 24 giờ), là khoảng
  vòng sync đọc lại được. Run cũ hơn có thể thiếu chi phí sau một lần dừng lâu, và kết quả so không sửa
  được, nên không so. Khoảng thiếu đã có cảnh báo `worker.cost_sync_gap`.
- Lời gọi mà vòng sync đọc được nhưng bỏ qua (ví dụ model không rõ) bị thiếu trong tổng, nên run báo
  `above`. Kết quả này không được so lại khi lời gọi đó được ghi sau.
- Lệch khi `|LiteLLM − engine| × 100 > LiteLLM`, tính bằng số nguyên phần triệu USD. Đúng 1% thì chưa lệch.
  LiteLLM bằng 0 mà engine lớn hơn 0 là lệch.

### D4 – Kết quả là một event gồm mã và số tiền, không chặn gì

- Platform ghi event `engine_cost_checked` vào `run_events`: `result`, `gateway_cost_usd` và
  `engine_cost_usd` (không có khi engine không gửi). Event này cũng là dấu "đã so".
- `result` là `within`, `above` (lệch quá 1%) hoặc `no_engine_total` (ví dụ engine chết giữa chừng).
- `above` còn ghi log mức warning `worker.engine_cost_mismatch`, chỉ có ID của run và hai số tiền.
- Kết quả không đổi `cost_records`, không chặn gate nào và không tạo escalation.
- Event này **không vào Evidence Pack**. Nó tới sau khi run kết thúc, nên có thể đổi `release_sha256` và làm
  mất hiệu lực một lần duyệt G8. Pack vẫn có số chính thức và event kết thúc của engine.

### D5 – "Run chạy tiếp" trong M1

M1 không chạy tiếp một run sau crash (ADR-C05 D6). Test phủ hai trường hợp có thật:

- Lời gọi trước và sau một khoảng ngắt của cùng một run: mỗi lời gọi một dòng, và tổng của engine gồm cả
  hai phần.
- Intent chạy tiếp sau G5 bằng run mới: mỗi run có tổng riêng, tổng của intent là tổng các run.

## 3. Phương án đã loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Chỉ so run kết thúc bằng `agent_finished` | Không cần đổi contract, nhưng bỏ qua run bị dừng vì hết budget, là run cần so nhất |
| Gửi từng dòng ledger của engine về platform | Hai bản chi phí chi tiết, dễ bị cộng nhầm |
| So ngay khi run kết thúc | Chi phí chưa về đủ nên báo lệch sai |
| Bảng riêng cho kết quả so | Thêm migration và một bảng append-only cho một event mỗi run |
| Lệch thì tạo escalation | Lời gọi bị ngắt cũng gây lệch hợp lệ; chưa có số liệu thật để đặt ngưỡng |

## 4. Hệ quả

- Tốt: sai giá ở một bên được thấy ngay ở run đầu tiên, kể cả run thất bại.
- Run có lời gọi bị ngắt sẽ báo `above`, với LiteLLM cao hơn. Đây là số đúng, không phải lỗi.
- Run rất rẻ có thể báo `above` chỉ vì làm tròn từng lời gọi.
- Run của eval chưa được so, vì engine chưa chạy eval ở platform.

## 5. Việc đi kèm trong cùng PR

| Nơi | Thay đổi |
| --- | --- |
| `contracts/` | `cost_usd` ở hai event, code sinh, fixture đúng và sai, README |
| `engine/crates/provex-governed` | Gửi `cost_usd` khi bị dừng và khi thất bại |
| ADR-C05 D6 | `cost_usd` có ở cả ba event kết thúc; dẫn tới ADR này |
| ADR-M24 mục 2.5 | Bước so sau lượt sync |
| D-05 mục 6.4 | Run event `engine_cost_checked` |
| SPEC, mục Cost Controller và hai bảng chuyển đổi | Bỏ "đọc từ aegis-ledger"; engine chỉ gửi tổng để đối chiếu |
| `design/RULES.md`, `platform/packages/core/CLAUDE.md` | Luật mới: số của engine không bao giờ vào `cost_records` |

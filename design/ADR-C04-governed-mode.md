# ADR-C04 Chế độ governed: nhận Run Contract đã ký

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2026-12-30) |
| Ngày | 2026-12-30 |
| Sửa đổi | 2026-12-30 (#8, từ review độc lập): D6 ghi thêm ba việc phải xong trước khi chạy thật. Lý do: chưa có đường chạy thật để nối giới hạn vào, và trần thời gian còn hai khoảng hở. Không quyết định nào đổi. 2026-12-31 (#112): D1 và D3, khi chạy thật runner đưa envelope và public key qua lời gọi `start` của Engine API (ADR-C05 D3, D4), không qua `--contract` và `--contract-keys`. Lý do: runner tạo container trước rồi mới giao việc. Hai cờ này vẫn dùng để kiểm một contract từ dòng lệnh. Cách kiểm (D2, D4), và việc public key do người vận hành cấp, không đổi. 2027-01-01 (#115): D6, việc thứ hai và thứ ba ghi rõ cách làm: trần thời gian cắt ngang cả lần gọi model và tool call; thời gian tính theo đồng hồ từ lần bắt đầu đầu tiên. Lý do: hai việc này chưa nói dừng thế nào và phần còn lại tính ra sao. Không quyết định nào đổi |
| Người quyết | Harry (owner của ADR và contract) |
| Liên quan | Issue #8; ADR-C01 D1, D3, D6 và mục 7; ADR-C02 D2; ADR-M21, ADR-M22, ADR-M42; `contracts/README.md` mục 3 và 4; review của PR #27 |
| Thay thế | Không thay ADR nào |

## 1. Bối cảnh

ADR-C01 yêu cầu engine ở chế độ `governed` chỉ nhận việc từ Run Contract đã ký và lấy giới hạn từ
contract. `provex-contract` đã parse và kiểm I1–I12, nhưng chưa kiểm chữ ký. Các điểm chưa ADR nào
chốt:

- Làm sao kiểm chữ ký trên **đúng các byte đã ký** trước khi parse contract, trong khi contract nằm
  bên trong envelope `{ contract, signature }`.
- Engine lấy public key ở đâu.
- Lỗi nào thành mã `contract_rejected` nào.
- Bốn giới hạn của contract ứng với phần nào của engine. Engine hiện chỉ có trần USD và trần số lần
  gọi model; chưa có trần thời gian cả job và chưa phát hiện lặp.

## 2. Quyết định

1. **D1 – Cờ chế độ nằm ở CLI của engine.** `aegis-local run --mode governed --contract <file>
   --contract-keys <file>`. Mặc định là `standalone`, giữ nguyên hành vi hiện tại. Ở `governed`, các
   cờ nhận việc riêng (`--issue`, `--issue-file`, `--id`) và các lệnh khác bị từ chối. `aegis-server`
   (webhook, poller) đang đóng băng nên không sửa; chế độ `governed` không khởi động nó.
2. **D2 – Cắt đúng byte, kiểm chữ ký, rồi mới parse contract.** Engine đọc lớp ngoài của envelope
   bằng `serde_json::value::RawValue`: chỉ lấy ra chuỗi chữ ký và đoạn byte thô của `contract`, không
   diễn giải nội dung. Sau đó kiểm Ed25519 trên đoạn byte đó, rồi đưa **chính đoạn đó** vào
   `parse_contract`. Engine không canonical hoá lại để thử. Trường lạ, trường trùng ở lớp ngoài hoặc
   file quá 1 MiB bị từ chối.
   - Hệ quả cho bên gửi: envelope phải được ghi bằng JSON canonical (RFC 8785), để đoạn `contract`
     trùng byte với bản đã ký. Thêm câu này vào `contracts/README.md` mục 3. Schema không đổi.
3. **D3 – Public key do người vận hành cấp, theo version.** File `--contract-keys` là JSON: version
   của key → public key Ed25519 (32 byte, base64), đúng dạng OpenBao Transit xuất ra. Engine không gọi
   OpenBao và không giữ private key. Version không có trong file → `bad_signature`.
4. **D4 – Thứ tự kiểm và mã từ chối.** Dừng ở lỗi đầu tiên:

   | # | Kiểm | Mã |
   | --- | --- | --- |
   | 1 | Lớp ngoài của envelope và dạng chữ ký | `malformed` |
   | 2 | Chữ ký trên byte thô, theo version của key | `bad_signature` |
   | 3 | `schema_version` khác 6 | `schema_unsupported` |
   | 4 | I3 | `fingerprint_mismatch` |
   | 5 | JSON, schema, type và các invariant còn lại | `malformed` |
   | 6 | `agent.adapter` khác `provex-engine` | `mismatch` |
   | 7 | Trước `issued_at` (không có dung sai) | `not_yet_valid` |
   | 8 | Từ `expires_at` trở đi | `expired` |

   Bước 4 và 5 là một lần gọi `parse_contract`: invariant được kiểm theo thứ tự ở README, bảng chỉ
   nói lỗi nào thành mã nào. Mã lấy từ type Rust sinh ra, không viết tay. Log và lỗi chỉ có mã, không
   có nội dung contract.
5. **D5 – Bốn giới hạn lấy từ contract và engine áp dụng cả bốn.** Cấu hình `[budget]` và trần theo
   ngôn ngữ không được đọc ở `governed`.

   | Contract | Engine |
   | --- | --- |
   | `max_budget_usd` | Trần USD hiện có (`BudgetLimits`) |
   | `max_iterations` | Trần số lần gọi model Core và Expert hiện có |
   | `max_duration_min` | Mới: hết giờ thì huỷ job qua `CancellationToken`, nên dừng cả bước gate |
   | `loop_threshold` | Mới: dừng khi số lần gọi tool giống hệt nhau liên tiếp **lớn hơn** ngưỡng, như ADR-M42 mục 2.7 |

   So sánh tool call bằng tên và SHA-256 của tham số canonical. Số tiền trong contract là chuỗi thập
   phân; ledger hiện dùng `f64`, nên chỉ đổi ở một chỗ và làm tròn xuống, để trần không bao giờ cao
   hơn contract.
6. **D6 – Chưa chạy thật.** Khi contract được nhận, lệnh in mã `contract_accepted` cùng các giới hạn
   rồi kết thúc, không tạo sandbox và không gọi model. Engine chưa áp dụng được `tool_grants`,
   `interceptors` và `egress_allowlist`; trước khi bật chạy thật ở M1 phải có phần này hoặc từ chối
   bằng `tool_not_enforceable` / `interceptor_not_enforceable`. Ba việc nữa cũng phải xong trước đó:
   - Nối giới hạn của contract đã nhận vào `RunConfig.contract_limits` của job, có test đi từ envelope
     tới job.
   - Trần thời gian dừng cả lần gọi model và các tool call đang chạy, không chỉ bước gate (#115). Khoảng
     chờ giữa hai lần thử gọi model cũng dừng ngay, và không có lần gọi nào được gửi sau đó. Cách dừng
     ở ADR-C05 D8.
   - Job chạy tiếp từ checkpoint chỉ được phần thời gian còn lại (#115). Checkpoint giữ thời điểm job bắt
     đầu lần đầu. Thời gian tính theo đồng hồ từ lúc đó, kể cả lúc engine không chạy, như runner đang
     tính. Hết giờ trong lúc engine không chạy thì job dừng ngay khi chạy tiếp, không gọi model.
7. **D7 – Code nằm ở crate mới `provex-governed`.** Crate chứa phần kiểm envelope và đổi giới hạn.
   Phần áp trần mới nằm ở `aegis-lifecycle` và `aegis-orchestrator`, dùng chung một struct giới hạn.
   Dependency: `aws-lc-rs`, `base64`, `serde_json` (bật thêm feature `raw_value`), đều đã có trong
   workspace.

## 3. Ngoài phạm vi

- Gửi Run Event cho Control plane, và ba mã cần dữ liệu của Control plane: `unknown_contract`,
  `revoked`, `run_not_startable`. Runner kiểm ba mã này (ADR-M22 mục 2.4).
- So fingerprint của contract với image mà engine đang chạy: engine chưa biết digest của chính nó.
- Chống dùng lại một contract: trạng thái run nằm ở Control plane.

## 4. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Parse envelope, canonical hoá lại contract rồi kiểm chữ ký | Đã parse trước khi kiểm; hai bản canonical hoá lệch nhau thì sinh lỗi khó tìm. Trái tiêu chí của #8 |
| Chuyển contract thành chuỗi base64 trong envelope | Tách byte sạch hơn, nhưng phải đổi schema và tăng `schema_version` |
| Hai file rời: contract và chữ ký | Bỏ envelope mà schema v6 đã định nghĩa |
| Engine hỏi OpenBao Transit để kiểm | Engine cần mạng và token chỉ để kiểm chữ ký |
| Đọc duration và loop từ contract nhưng chưa áp dụng | Giới hạn có vẻ được tuân thủ mà không phải |
| Đặt cờ ở `aegis-server` | Đang đóng băng (ADR-C01 mục 4) |

## 5. Hệ quả

- Tốt: nội dung chưa được ký không bao giờ tới parser của contract.
- Envelope viết xuống dòng cho dễ đọc sẽ bị từ chối `bad_signature`, dù nội dung đúng.
- `max_iterations` ở engine đếm lần gọi model, còn ở OpenHands đếm tool call (ADR-M29). Cùng một con
  số nên có nghĩa hơi khác giữa hai adapter.
- Đổi public key là đổi file cấu hình; key cũ phải giữ tới khi contract cuối cùng ký bằng nó hết hạn.

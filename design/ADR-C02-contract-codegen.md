# ADR-C02 Sinh type từ schema của contract

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2026-12-27) |
| Ngày | 2026-12-27 |
| Người quyết | Harry (owner của ADR và contract) |
| Liên quan | Issue #3; ADR-C01 D3 và mục 5; `contracts/README.md` mục 4 và 6 |
| Thay thế | Không thay ADR nào. Trả lời điểm mở đầu tiên ở `contracts/README.md` mục 6 |

## 1. Bối cảnh

ADR-C01 mục 5 yêu cầu type TypeScript và crate Rust đều được sinh từ `contracts/schema/`, không
viết tay. Đã chạy thử hai generator trên schema thật: json-schema-to-typescript 17.0.2 và
typify 0.11.0. Chạy thẳng thì không dùng được:

| Cấu trúc trong schema | json-schema-to-typescript | typify |
| --- | --- | --- |
| `if/then/else` (`memory`, `action_mode`, `model_policy`) | Bỏ qua, không báo | Panic "not supported" |
| `oneOf` + `discriminator` của Run Event | Giao của type chung và 21 variant có field optional | Dùng được nếu mỗi variant là một object đầy đủ |
| Payload viết inline trong từng variant | Đúng | 21 payload dồn vào **một** struct `RunEventPayload`, không báo |
| `const: 6` không có `type` | `6` | `f64`, trái quy tắc không dùng số thực |

Type sinh ra cũng không kiểm hết schema. Trên 24 fixture hiện có, nếu chỉ parse vào type Rust thì
`contract-hotl-no-window` và `event-wrong-source` lọt qua. Giới hạn số, `maxItems` và `uniqueItems`
cũng không được kiểm đủ (ví dụ `count` thành `i64`, nhận cả số âm).

## 2. Quyết định

1. **D1 – Schema gốc không đổi vì generator.** Một script tạo ra bản chuẩn hóa từ schema gốc, và cả
   hai generator đọc bản đó. Bản chuẩn hóa chỉ dùng để sinh type, không dùng để validate. Script:
   - gộp ba file schema thành một, mọi `$ref` trỏ vào trong file;
   - bỏ `if/then/else`;
   - ghép phần chung của Run Event vào từng variant, và đặt tên riêng cho từng payload;
   - thêm `type: integer` cho `const` là số nguyên.
2. **D2 – Type mô tả hình dạng; schema gốc quyết định đúng sai.** Dữ liệu đi qua ranh giới luôn theo
   thứ tự: validate bằng schema gốc, parse vào type, kiểm I1–I12. TypeScript dùng `ajv` (đã có), Rust
   dùng crate `jsonschema`. Crate Rust nhúng schema gốc lúc build và tắt tính năng tải schema qua HTTP
   và file.
3. **D3 – Commit file sinh ra, kèm kiểm tra cũ/mới.** File sinh ra nằm trong git để PR cho thấy type
   đổi thế nào. `just gen-contracts` sinh lại; `just check` và CI sinh lại rồi so sánh, khác nhau thì
   fail. Phần gọi typify là crate riêng `provex-contract-codegen`: nó vẫn build được khi type cũ không
   còn khớp, và typify không vào bản build của engine.
4. **D4 – I12 từ chối ngày không tồn tại.** `Date.parse` của Node đổi `2026-02-30` thành 2 tháng 3 và
   nhận `24:00:00`, nên hai phía có thể kết luận khác nhau. Cả hai phía coi các giá trị này là vi phạm
   I12. Thêm fixture cho trường hợp này. Không tăng `schema_version`: Control plane không bao giờ ký
   ngày như vậy.

## 3. Dependency mới

| Phía | Package | Dùng ở đâu | License |
| --- | --- | --- | --- |
| TypeScript | `json-schema-to-typescript`, `typescript` | dev | MIT, Apache-2.0 |
| Rust | `typify`, `prettyplease`, `syn` | chỉ trong `provex-contract-codegen` | Apache-2.0; MIT hoặc Apache-2.0 |
| Rust | `regress`, `json-serde` | runtime, code do typify sinh ra cần | MIT hoặc Apache-2.0; Apache-2.0 |
| Rust | `jsonschema` (`default-features = false`) | runtime, D2 | MIT |
| Rust | `serde_json_canonicalizer`, `sha2` | runtime, I3 | MIT; MIT hoặc Apache-2.0 |

`jsonschema` kéo theo khoảng 55 crate. Đây là cái giá lớn nhất của ADR này.

## 4. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Viết tay phần generator không diễn đạt được (gợi ý cũ ở README mục 6) | Có bản chép tay thứ hai của schema, đúng điều ADR-C01 mục 5 muốn tránh |
| Đổi `if/then/else` thành `oneOf` trong schema gốc | Sửa contract để chiều công cụ; lỗi validate khó đọc hơn; type Rust thành enum khó dùng |
| Rust không dùng `jsonschema`, tự viết kiểm tra cho phần thiếu | Ít dependency hơn, nhưng mỗi lần đổi schema phải nhớ sửa code Rust; quên thì engine nhận contract mà Control plane từ chối |
| Sinh type trong `build.rs` | Không thấy type đổi trong PR; typify vào mọi lần build engine |

## 5. Hệ quả

- Tốt: đổi schema chỉ cần chạy lại một lệnh; hai phía validate bằng cùng một file.
- Chi phí: phải bảo trì script chuẩn hóa. Nếu schema dùng cấu trúc mà script chưa biết, script phải
  dừng và báo lỗi, không được bỏ qua.
- Người gọi không được parse thẳng vào type rồi coi là hợp lệ. Crate Rust cung cấp hàm parse làm đủ
  ba bước ở D2, và tài liệu của crate chỉ tới hàm đó.

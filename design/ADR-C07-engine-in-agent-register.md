# ADR-C07 ProvEx Engine trong agent register

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2027-01-01) |
| Ngày | 2027-01-01 |
| Người quyết | Harry (owner của ADR và register). Đã chọn trước khi viết: nối đường cấp v6 vào bước chuẩn bị run, kèm Cost Controller (D4); digest của image ghim trong register (D2); #114 làm image tối thiểu có label (D5) |
| Liên quan | Issue #114; SPEC REG-01, REG-04, REG-05, EXE-06; ADR-C05 D1, D2; ADR-C06 D1, D4 và mục 4; ADR-M31 mục 2; ADR-M86 mục 2.1; ADR-M88; invariant I3 |
| Thay thế | Thay một phần ADR-M88, chỉ với adapter `provex-engine`: mục 2.2 (image theo project), mục 3 (dòng "The register pins the image per agent version") và mục 4 (việc cần làm khi thêm adapter). Phần còn lại của ADR-M88 giữ nguyên |
| Sửa đổi | 2027-01-02 (#158, Harry duyệt): D5 cập nhật nội dung image: thêm ACI, git và danh sách image bước; user là 10001; lệnh build tạo cả bộ image. Lý do: #114 chỉ làm image tối thiểu để đăng ký, còn image này phải chạy được run thật (ADR-C05 D1, D2). Không quyết định nào đổi |

## 1. Bối cảnh

Run Contract v6 cần digest của image engine, vì digest là một phần của fingerprint (I3). Code cấp v6 đã
có (#113) nhưng chưa ai gọi: register chưa có agent nào chạy bằng engine. Có năm điểm cần quyết:

- Hiện image nằm trong cấu hình project (ADR-M88 mục 2.2). Đổi image thì version của agent không đổi.
  Nhưng #114 đòi image mới là version mới, phải duyệt lại.
- Trust tier chưa có chỗ nào trong register.
- Danh sách adapter dùng chung cho register, contract schema 3–5, evaluation và image của project. Thêm
  một mã vào đó thì cả bốn nơi cùng nhận mã mới.
- Nối đường cấp v6 mà không sửa gì thêm thì bị lặp. Cost Controller không đọc được v6, nên run bị huỷ;
  workflow thử lại và cấp contract mới, không dừng.
- Repo chưa có Dockerfile nào cho engine.

## 2. Quyết định

### D1 – Mã adapter `provex-engine` chỉ mở ở register

Register, API, CLI và dashboard nhận ba mã: `openhands`, `opencode`, `provex-engine`. Contract schema 3–5,
evaluation và image của project vẫn chỉ nhận hai mã cũ. Code tách thành hai danh sách, nên type bắt được
chỗ dùng nhầm.

Engine chưa nhận tool của register (`ADAPTER_TOOL_TRANSPORTS` rỗng). G4 từ chối bằng
`tool_transport_not_supported`, như với OpenCode.

### D2 – Register ghim image của engine

Agent có thêm hai trường, theo cách của tool register (ADR-M69):

| Trường | Nội dung | Dùng để |
| --- | --- | --- |
| `runtime_image_ref` | Tên image, không có tag hay digest | Runner biết kéo image từ đâu (#120) |
| `runtime_image_digest` | `sha256:…` | Vào `fingerprint_components` của contract |

- Với `provex-engine`, cả hai bắt buộc. Với adapter khác, cả hai phải trống. CHECK của database và code
  cùng kiểm.
- Hai trường là cấu hình của agent. Chỉ đổi được khi agent ở `proposed` hoặc `suspended`, và phải kèm
  version mới. Trigger `agents_changes` ép điều này, như với model và instructions.
- Version mới thì phải duyệt lại theo Ch.20. Agent chưa `active` thì G4 từ chối, nên không có run.
- Audit event của agent có thêm digest, không có tên image.
- Digest cũng nằm trong hash của đề xuất run mà G4 quyết. Đổi image rồi dùng lại nhãn version cũ thì
  quyết định G4 trước đó không còn dùng được. Agent của adapter khác giữ nguyên hash như trước.
- Register chỉ đòi nhãn version mới khác nhãn hiện tại, như trước nay. Vì vậy nhãn không định danh
  được image; fingerprint mới làm việc đó.

ADR-M88 từng loại cách này vì image chứa toolchain của project. Lý do đó không đúng với engine: image của
engine không có toolchain (ADR-C05 D1), và mọi project dùng chung một image.

### D3 – Trust tier do platform suy ra từ adapter

`provex-engine` là `first_party`. Tier được tính bằng một hàm trong `core`, không có cột và không có đầu
vào: API và CLI từ chối request có trường này. API, CLI và dashboard chỉ hiển thị. Hàm cấp v6 dùng đúng
hàm đó.

Hai adapter cũ chưa có tier; API trả `null`. REG-04 (M2) sẽ quyết tier của chúng và giới hạn theo tier.

Giới hạn cần biết: platform chưa kiểm được image có đúng do ProvEx build hay không. Label do người build
tự ghi. Trước khi có release (#9), `first_party` dựa vào người duyệt digest khi kích hoạt agent.

### D4 – `prepareRun` cấp v6 cho agent engine

- Bước chuẩn bị run chọn hàm cấp theo adapter của agent vừa được G4 kiểm. Engine đi đường v6, hai adapter
  kia đi đường cũ.
- Hàm cấp schema 3–5 từ chối `provex-engine`. Vì vậy không thể có contract cũ cho engine.
- `issueRunKey` của Cost Controller đọc được v6. Phần này chuyển từ #120 sang #114. Năm chỗ còn lại của
  ADR-C06 mục 4 vẫn thuộc #120.
- Schema 6 chặt hơn cấu hình, gateway và register: tên model không có `@` hay `+`, contract sống tối đa
  24 giờ. G4 dựng thử contract trước khi quyết. Nếu không dựng được, G4 fail (`agent_not_runnable`,
  nguyên nhân `engine_contract_invalid`) và intent chờ người sửa. Nếu không, hàm cấp sẽ báo lỗi trước khi
  có run, và workflow thử lại mãi vì giới hạn số lần chỉ đếm contract hết hạn.
- Trước #120, runner vẫn từ chối mọi run của engine (`interceptor_not_enforceable`, ADR-C06 D4). Khi đó
  luật đang có áp dụng: contract hết hạn (mặc định 15 phút) thì cấp lại, tối đa
  `run.contract_attempts_max` lần (mặc định 3). Sau đó intent tạm dừng và có escalation. Có test cho thấy
  vòng này dừng. PR này không đổi luật đó.

### D5 – Image tối thiểu của engine

- Dockerfile ở `engine/docker/engine/`, build nhiều tầng. Image cuối chỉ có engine, ACI, git, chứng chỉ CA và
  danh sách image bước, chạy bằng user 10001. Chi tiết ở ADR-C05 D1. Image nền ghim theo digest.
- Hai label như mọi image agent: `sdlc.agent.adapter=provex-engine` và `sdlc.agent.version` là version
  của engine. Runner kiểm label adapter như cũ; với engine, thiếu label version cũng bị từ chối
  (`adapter_mismatch`).
- Một lệnh build local tạo các image bước và image engine, rồi in ra tên và digest của image engine để đăng ký. Không push lên registry công khai. Việc phát hành
  đi cùng #9.
- Label `dev.provex.step-images` liệt kê các image bước theo digest (ADR-C05 D2). Image có health check.

### D6 – Chưa chạy evaluation cho engine

Evaluation chạy agent bằng image của project và contract riêng, nên chưa dùng được cho engine. Platform
từ chối tạo cấu hình evaluation từ agent engine. Hệ quả: project đặt `agents.evaluation.mode: required`
chưa kích hoạt được agent engine; đó là hành vi đúng vì chưa có bằng chứng.

Khi mở evaluation cho engine, digest của image phải vào phép so bằng chứng của ADR-M86 mục 2.1. Nếu không,
kết quả của image cũ sẽ được tính cho image mới.

### D7 – Fingerprint được so bằng fixture chung

`contracts/fixtures/fingerprint/` chứa các bộ component và fingerprint mong đợi, gồm trường hợp đổi model,
đổi instructions và đổi image. Code cấp v6 của TypeScript và phép kiểm I3 của Rust cùng tính lại từng bộ.
Schema và invariant không đổi.

## 3. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| Image engine trong `sandbox.images` của project | Đổi image không ra version mới, trái tiêu chí của #114 |
| Một trường gộp `tên@digest` | Tool register đã tách hai trường; fingerprint chỉ cần digest |
| Cột `trust_tier` trong `agents` | Chưa có giá trị đúng cho hai adapter cũ; REG-04 mới quyết |
| Để #120 nối `prepareRun` | Trái ADR-C06 D1; digest đã ghim sẽ chưa được dùng ở đâu |
| Chuyển cả sáu chỗ đọc v6 sang #114 | Năm chỗ kia chỉ chạy khi runner nhận run của engine |
| Lấy digest từ cấu hình của runner | Runner tự khai image thì fingerprint không còn là thứ người duyệt đã xem |

## 4. Hệ quả

- Tốt: fingerprint trong contract đúng là thứ người duyệt đã xem; đổi image luôn để lại version và audit.
- Nâng version engine cần suspend agent, cập nhật, rồi duyệt lại ở từng tenant.
- Thêm adapter mới sau này phải chọn: image theo project (ADR-M88) hoặc image ghim trong register (ADR này).
- Migration 0068 chỉ thêm cột và nới CHECK của `agents`. Agent đang có không đổi.

## 5. Việc đi kèm trong cùng PR

| Nơi | Thay đổi |
| --- | --- |
| ADR-M88 | Ghi phần bị thay vào ô Status và đánh dấu tại ba mục |
| ADR-C06 mục 4 | Cost Controller chuyển sang #114; thêm dòng "Sửa đổi" |
| ADR-M31 mục 2 | Thêm hai trường image vào cấu hình của agent, ghi vào lịch sử version |
| D-05 mục 6.1 | Hai cột mới và mã adapter mới của `agents` |
| Handbook Ch.20 | Cách đăng ký engine và đổi image |
| Issue #120 | Bỏ Cost Controller khỏi tiêu chí cuối |

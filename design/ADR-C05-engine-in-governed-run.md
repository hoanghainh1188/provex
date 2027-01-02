# ADR-C05 Engine chạy thế nào trong một run governed

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2026-12-31) |
| Ngày | 2026-12-31 |
| Người quyết | Harry (owner của ADR và contract). Đã chọn trước khi viết: runner tạo container cho từng bước (D1, D2); platform push và mở PR (D5); chỉ thay phần liên quan của ADR-C01 |
| Liên quan | Issue #112; ADR-C01 D1, D3, D6, D10, mục 3, 5 và 7; ADR-C04 D3, D6; ADR-E23; ADR-M25, ADR-M29, ADR-M38, ADR-M42, ADR-M80, ADR-M81 mục 2.5, ADR-M105; `platform/apps/runner/CLAUDE.md` |
| Thay thế | Một phần ADR-C01, chỉ cho chế độ `governed`: câu chính của D3, dòng "Tạo PR đa forge, review round" ở mục 3, và `run.heartbeat` cùng `pr.opened` do engine gửi ở mục 5. Phần còn lại của ADR-C01 giữ nguyên |
| Sửa đổi | 2026-12-31 (#127): D2 thêm thư mục làm việc trong cây, gọi cache bằng tên, và nói rõ output khi bị cắt. D3 thêm dạng HTTP, trạng thái, giới hạn kích thước và ba luật A1–A3. Lý do: viết schema Engine API v1 cần các chi tiết này. Không quyết định nào đổi. 2027-01-01 (#116, Harry duyệt): D9 thêm cách engine gọi LiteLLM: model của ba tier, địa chỉ HTTP, lỗi hết budget và text của lỗi. Lý do: contract chỉ có danh sách model được phép, không nói tier nào dùng model nào. Không quyết định nào đổi. 2027-01-01 (#117, Harry duyệt): D4 thêm ID của run vào `start`. D6 ghi rõ file hàng đợi, event nào được gửi khi nào, và mã của `agent_failed`. Lý do: contract bị từ chối thì engine không biết run nào để ghi event; runner (#118) cần đọc được file khi engine chết. Không quyết định nào đổi. 2027-01-01 (#115): D7 và D8 thêm cách engine dừng: lý do nào được ghi, thời hạn dọn dẹp, và ai tính thời gian chờ. Lý do: engine không biết thời gian chờ mà runner được cấu hình, và hai lý do dừng có thể tới gần như cùng lúc. Không quyết định nào đổi. 2027-01-01 (#128, Harry duyệt): D2 thêm "Chi tiết để runner làm được": dạng của label `dev.provex.step-images`, tên thư mục trong volume trạng thái, tên biến môi trường được phép, cách áp dụng thời hạn và giới hạn output, giới hạn RAM và CPU riêng. D8 thêm cách dừng container bước. Lý do: D2 nói tới label và danh sách cho phép nhưng chưa nói dạng của chúng; runner (#128) và image engine (#119) phải hiểu giống nhau. Không quyết định nào đổi. 2027-01-02 (#156, Harry duyệt): D3 thêm "Chi tiết để engine làm server": lệnh, port, thứ tự kiểm một lời gọi, và lúc nào engine thoát. D9 thêm cách engine hiểu mã tool có sẵn, và cách chọn profile ngôn ngữ từ `repo_path`. Lý do: register chỉ có ba mã tool chung, khác tên tool của engine; contract không có ngôn ngữ của repo. Không quyết định nào đổi. 2027-01-02 (#157, Harry duyệt): D1 bỏ giới hạn "formatter đọc stdin chưa hỗ trợ", và thêm dbt, OpenTofu và repo nhiều ngôn ngữ vào phần chưa hỗ trợ. D2 thêm "Chi tiết để engine chạy bước": engine đồng bộ cây và chép thư mục dependency thế nào, ACI nhờ engine chạy bước qua đâu, và cách kết thúc nào của bước không pass. Lý do: formatter của Rust cũng đọc stdin, nên giữ giới hạn cũ thì pilot không sửa được file Rust; runner không mount được cache nằm trong `/work`; ACI là process riêng nên cần đường gọi bước. Không quyết định nào đổi 2027-01-02 (#158, Harry duyệt): D1 thêm "Chi tiết của image engine": nội dung image, user, lệnh health check. D2 thêm "Chi tiết của các image bước": gồm ngôn ngữ nào, label được tạo từ đâu, và engine biết image bước của mình bằng cách nào. Lý do: engine phải gửi digest và tên cache trong mỗi yêu cầu bước, nhưng process trong container không đọc được label của chính image đó. Không quyết định nào đổi. 2027-01-02 (#119, Harry duyệt): D1 nói rõ một `repo_path` là thư mục con vẫn chạy được. D5 thêm "Chi tiết để engine chạy job thật": job lấy gì từ contract, `planned_files` được so thế nào, text của việc vào prompt ra sao, và cái gì còn lại sau job. D7 và D9 thêm cách đếm tiến độ, phụ phí `jp.` và cách báo tier dùng model của Core. Lý do: các mục trước nói engine phải làm gì, chưa nói job lấy các giá trị đó từ đâu. Không quyết định nào đổi. 2027-01-02 (#118): D6 thêm "Chi tiết để platform nhận event": bảng riêng cho Run Event v1, thứ tự kiểm một event, cách ghi `run_ended`, khi nào bằng chứng là đủ. D7 thêm thứ tự việc khi mất engine. D10 nói rõ Evidence Pack chứa gì. Lý do: các mục trước nói runner lưu event, chưa nói lưu ở đâu và so với `run_events` của platform thế nào. Không quyết định nào đổi. 2027-01-02 (#120): sau D10 thêm "Chi tiết để runner lái engine": phần thêm của interface adapter, nguồn của từng trường trong `start`, bảng trạng thái kết thúc, đường đi của báo cáo tới PR, và cách so interceptor. Lý do: các mục trước nói runner phải làm gì, chưa nói nối vào vòng lái hiện có ra sao và báo cáo đi qua đâu. Không quyết định nào đổi. 2027-01-02 (#122, Harry duyệt): đoạn "Interceptor" ở phần runner lái engine, và mục 4: danh sách của runner không còn rỗng. Lý do: gateway đã áp dụng chuỗi built-in (ADR-C08). Không quyết định nào đổi 2027-01-02 (#121, Harry duyệt): D6: `agent_stopped` và `agent_failed` của engine cũng có `cost_usd`. Lý do: run bị dừng hoặc thất bại cũng cần được đối chiếu chi phí (ADR-C09 D2). Không quyết định nào đổi |

## 1. Bối cảnh

Engine đã nhận và kiểm được Run Contract đã ký, nhưng chưa chạy job thật (ADR-C04 D6). Hai bên đang
có những chỗ không khớp:

- Gate của engine tự gọi `docker` để chạy từng bước trong container riêng, dùng bind mount. Sandbox
  của platform không có Docker (R061), và authz plugin cấm bind mount (ADR-M105).
- ADR-C01 mục 3 và SPEC EXE-09 giao việc mở PR cho engine. R064 chỉ cho runner push, sau khi tính lại
  diff ngoài sandbox.
- Contract không chứa text của issue, virtual key hay workspace. Chưa ADR nào nói chúng tới engine
  bằng đường nào.
- ADR-C01 mục 5 có `run.heartbeat`, nhưng Run Event v1 không có loại này.

Từ dùng trong ADR này:

- **Container engine:** nơi process engine chạy.
- **Container bước:** container chạy đúng một lệnh trên code của repo, ví dụ format, build hoặc test.

## 2. Quyết định

### D1 – Engine chạy trong một container của run, và không chạy code của repo

- Runner tạo container engine trên mạng `sdlc-run-<run_id>`, ở vị trí của sandbox trong run OpenHands
  và cùng tên `sdlc-sandbox-<run_id>`, nên các endpoint Docker và phần dọn dẹp hiện có
  vẫn đúng: user 10001, root chỉ đọc, bỏ hết capability, không publish port, không có Docker socket. Luật guard riêng `assertSafeEngineSpec`
  cho phép đúng hai mount (D2); luật của sandbox hiện chỉ cho một.
- Image engine chỉ có engine, ACI và git, không có toolchain. Mọi lệnh có thể chạy code của repo hoặc
  của patch đều chạy trong container bước (D2). Gồm: formatter, `run_tests`, mọi bước gate, và bước
  tải dependency.
- Language server **tắt** ở `governed` trong M1. Nó là process sống lâu, và có server chạy code của
  repo lúc phân tích (ví dụ `build.rs`). ACI đã biết ẩn các tool này khi không có server.
- Sidecar database chưa hỗ trợ trong M1. Repo cần sidecar thì engine dừng run, không bỏ qua bước test.
- dbt và OpenTofu cũng chưa hỗ trợ trong M1: bước gate của chúng cần mount hoặc biến môi trường ngoài danh
  sách ở D2. Engine dừng run, như với sidecar.
- Repo khai báo nhiều thư mục có ngôn ngữ riêng (`repo.dirs`) cũng chưa hỗ trợ trong M1: engine dừng run.
  Một `repo_path` là thư mục con thì được: cả run chỉ có một ngôn ngữ, và mọi lệnh chạy trong thư mục đó (#119).

**Chi tiết của image engine** (#158):

- Image cuối đi từ `scratch`. Nó chỉ có `aegis-local`, `aegis-aci`, git cùng các thư viện git cần, chứng chỉ CA, và file
  danh sách image bước (D2). Không có shell, trình quản lý package, trình biên dịch hay interpreter. Test liệt kê mọi
  file chạy được trong image và so với danh sách này.
- User là 10001. `/workspace` và `/state` có sẵn, rỗng, thuộc user này, vì Docker chép chủ sở hữu của thư mục sang
  volume mới.
- Lệnh mặc định là `aegis-local serve --mode governed`. Health check của image là `aegis-local health`: lệnh này gọi
  `GET /health` trên chính container, và thành công khi nhận 204. Cần lệnh riêng vì image không có `curl` hay shell.

### D2 – Runner tạo container cho từng bước, theo yêu cầu của engine

Engine không gọi Docker. Nó gửi yêu cầu bước qua Engine API (D3); runner kiểm, tạo container, chờ, trả
kết quả rồi xoá. Trait `SandboxBackend` (ADR-E23) hiện trả về một process con, còn formatter của ACI và
bước fetch gọi `docker` riêng, nên cả ba chỗ phải chuyển sang đường này, không chỉ thêm một backend. Runner vẫn là nơi duy nhất có quyền Docker, và authz
plugin vẫn là bộ enforcement Docker duy nhất (ADR-C01 D10).

**Yêu cầu** gồm: ID, loại (`check` hoặc `fetch`), digest của image, argv, biến môi trường, cây code
(`work` hoặc `base`) cùng thư mục làm việc trong cây, tên các cache, thời gian tối đa. **Kết quả** gồm: ID, cách kết thúc (`exited`, `timed_out`,
`out_of_memory`, `never_started`, `refused`, `cancelled`), exit code, output.

Luật guard mới `assertSafeStepSpec` áp dụng ngay trước Docker socket, theo kiểu allowlist:

| Mục | Luật |
| --- | --- |
| Tên, label | `sdlc-step-<run_id>-<n>`, cùng label run như sandbox, để dọn dẹp và quét orphan tìm thấy |
| Hardening | Như sandbox: user 10001, root chỉ đọc, bỏ hết capability, `no-new-privileges`, giới hạn RAM, CPU, process, cùng `Runtime` đã cấu hình |
| Mạng | `check`: `none`. `fetch`: mạng của run, để tới package proxy, như bước `install` của scoring (ADR-M81 mục 2.5) |
| Image | Chỉ digest có trong label `dev.provex.step-images` của image engine |
| Lệnh | argv tuỳ ý, vì container không có mạng, secret hay quyền. Đây là chỗ nới so với sandbox và scoring |
| Biến môi trường | Danh sách tên cho phép trong guard. Không bao giờ có virtual key hay session key |
| Mount | Chỉ thư mục con của volume trạng thái (dưới đây), và volume tạm cho các thư mục ghi được mà label của image engine liệt kê |

**Hai volume cho mỗi run:**

- `sdlc-ws-<run_id>` giữ clone của repo, như hiện nay. Chỉ container engine mount.
- `sdlc-ws-<run_id>-state` giữ cây code của patch (`/state/change`), cây làm việc của các bước, cây base,
  cache và hàng đợi event. Container engine mount cả volume. Container bước chỉ mount thư mục con
  bằng `VolumeOptions.Subpath`:
  - cây làm việc của các bước, hoặc cây base, vào `/work`, ghi được;
  - `.git` của cây đó, chỉ đọc (giữ luật #902 của aegis-code);
  - cache, chỉ đọc; riêng `fetch` ghi được.

  Tiền tố `sdlc-ws-` là cố ý: authz plugin dùng nó để bắt buộc runtime mạnh hơn khi được cấu hình.

Các luật đi kèm:

- Luôn mount cả cây vào `/work`; thư mục con của monorepo chỉ là working directory. Nếu mount thẳng thư
  mục con, một bước có thể thay nó bằng symlink trỏ tới `/state/change` cho bước sau.
- Yêu cầu chỉ gọi cache bằng tên. Đường dẫn của cache trong container nằm trong label của image engine,
  cạnh digest của image bước, nên yêu cầu không chọn được chỗ mount.
- `/state/change` chỉ engine ghi, không bao giờ mount vào container bước. Trước mỗi bước, engine đồng bộ
  cây làm việc cho khớp `/state/change`, xoá file lạ nhưng giữ thư mục build đã được ignore (ví dụ
  `target/`) để build vẫn tăng dần. Nhờ vậy file do test tạo hoặc sửa không lọt vào diff, kể cả khi run
  bị kill giữa bước. Việc đồng bộ không đi theo symlink mà bước trước để lại.
- Với formatter, engine chỉ chép ngược những file nó đã yêu cầu format và nằm trong phạm vi được sửa.
  Nội dung chép về là dữ liệu không tin cậy: chỉ file thường, không đi theo symlink, có trần kích thước.
- Mỗi run chạy một container bước tại một thời điểm. Bước của patch không thấy cây base và ngược lại.
- `fetch` chỉ chạy trên cây base. Cache không dùng chung giữa các run trong M1.
- M1 chỉ chạy lane sửa bug, và patch đổi dependency (manifest hoặc lockfile) thì bước `dependencies`
  không pass. Luật này chặt hơn chính sách `Locked`, vốn còn cho thêm package trong danh sách được
  phép, nên engine phải thêm nó cho `governed`. Vì vậy chưa cần fetch trên cây của patch, audit license hay so hai cây, là
  những việc cần mạng ra ngoài package proxy. Lane CVE, upgrade và feature bị từ chối ở `governed` tới
  khi có quyết định riêng.
- Sonar chưa chạy ở `governed` trong M1, vì cần mạng và `SONAR_TOKEN`. Bước không chạy được ghi là
  `not_run`, không bao giờ là pass.
- Output là stdout và stderr gộp lại, tối đa 4.194.304 ký tự. Byte không phải UTF-8 được thay bằng
  U+FFFD. Vượt trần thì giữ phần cuối, nơi test runner in tổng kết, và ghi là bị cắt. Bước bị cắt không
  được tính là pass. Trần này thấp hơn 32 MiB của `standalone`, vì output đi trong một body JSON.
- argv, đường dẫn và output là dữ liệu của khách hàng: runner chỉ chuyển tiếp, không ghi log, không
  đưa vào Run Event.
- Digest của image bước nằm trong image engine, nên fingerprint của agent đã bao gồm chúng
  (`runtime_image_digest`). Không cần thêm trường vào contract.

`Subpath` cần Docker Engine 26 (API 1.45); client của runner và socket proxy hiện ghim 1.44, nên phải
nâng ở cả hai nơi. Đã thử trên Docker 29.10.2, ngày 2026-12-31:

| Thử | Kết quả |
| --- | --- |
| Ghi, xoá, đổi tên `.git` hoặc ghi cache từ trong container bước | Bị chặn |
| Thư mục con là symlink trỏ ra ngoài volume, hoặc có `..` | Docker từ chối tạo |
| Dùng API 1.44 | Docker từ chối |
| Thời gian năm lần chạy, có và không có mount | 0,54 s và 0,51 s |

**Chi tiết để runner làm được** (#128):

*Label `dev.provex.step-images`* của image engine là một JSON, tối đa 64 KiB. Runner đọc label từ image
đã ghim bằng digest. Sai dạng hoặc có khoá lạ thì run dừng trước khi tạo container.

```json
{
  "version": 1,
  "images": {
    "sha256:<64 hex>": {
      "name": "step-rust",
      "caches": { "cargo-registry": "/usr/local/cargo/registry" },
      "writable": ["/home/aegis", "/usr/local/cargo"]
    }
  }
}
```

- `name` là tên cuối của repository. Registry và namespace lấy theo image engine: engine ở
  `registry:5000/sdlc/provex-engine@…` thì bước ở `registry:5000/sdlc/step-rust@sha256:…`. Nhờ vậy label vẫn
  đúng khi chép cả bộ image sang registry khác.
- `caches` là tên cache và chỗ mount; `writable` là các thư mục có volume tạm. Mọi đường dẫn phải tuyệt
  đối, không có `..`, và không nằm trong `/work`, `/tmp`, `/proc`, `/sys`, `/dev` hay là `/`.

*Thư mục trong volume trạng thái* (container engine mount volume repo ở `/workspace`, volume trạng thái ở
`/state`, và không có mount nào khác):

| Thư mục | Nội dung | Container bước thấy |
| --- | --- | --- |
| `/state/change` | Cây code của patch | Không bao giờ |
| `/state/events.jsonl` | Hàng đợi event | Không bao giờ |
| `/state/work` | Cây làm việc của các bước | `/work` khi `tree` là `work` |
| `/state/base` | Cây base | `/work` khi `tree` là `base` |
| `/state/cache/<tên>` | Một cache | Chỗ mount ghi trong label |
| `/state/deps` | Bản sạch của các thư mục dependency mà `fetch` để lại trong cây base (#157) | Không bao giờ |

File tạm của engine và socket của ACI cũng nằm trong volume này, ngoài mọi thư mục mà bước thấy.

Engine tạo các thư mục này trước khi yêu cầu bước. Thiếu thư mục thì Docker từ chối, và bước kết thúc là
`never_started`.

*Biến môi trường.* Engine chỉ được gửi các tên: `CI`, `LANG`, `LC_ALL`, `TZ`, `DO_NOT_TRACK`,
`DBT_SEND_ANONYMOUS_USAGE_STATS`, `RUST_BACKTRACE`, `CARGO_NET_OFFLINE`, `UV_OFFLINE`, `PIP_NO_INDEX`. Với `fetch`,
runner tự thêm địa chỉ package proxy (`NPM_CONFIG_REGISTRY`, `COREPACK_NPM_REGISTRY`); engine không gửi được hai tên
này. Tên khác thì bước là `refused`. Repo cần biến riêng cho test thì chưa hỗ trợ trong M1.

*Thời hạn và output.*

- Thời gian tính từ lúc container chạy. Hết giờ thì runner kill container, đọc output, rồi xoá. Vì vậy
  endpoint `kill` mở thêm đúng một dạng tên, `sdlc-step-<run_id>-<n>`, ở cả client lẫn socket proxy.
- Log của container dùng driver `local`, hai file, mỗi file 64 MB, nên một bước in vô hạn không làm đầy đĩa.
  Runner đọc log theo luồng và chỉ giữ phần cuối trong bộ nhớ.
- Docker tự xoá file log cũ mà không báo. Nếu phần đọc được, tính cả phần phụ của từng dòng, đủ lớn để
  việc đó có thể đã xảy ra, runner cũng ghi là bị cắt. Ghi nhầm theo hướng này chỉ làm bước không pass.

*Giới hạn.* `SDLC_RUNNER_STEP_MEMORY_MB` (4096), `SDLC_RUNNER_STEP_CPUS` (2), `SDLC_RUNNER_STEP_PIDS` (4096),
`SDLC_RUNNER_STEP_TMP_MB` (1024). Chúng tách khỏi giới hạn của sandbox. `/tmp` nằm trong RAM nên tính vào
giới hạn RAM.

*Volume tạm* mang label của run và bị xoá cùng container. Chúng không có trần dung lượng, như volume repo
hiện nay.

*Phiên bản Docker.* Lúc khởi động, runner đọc phiên bản API của Docker và không chạy nếu thấp hơn 1.45.

**Chi tiết để engine chạy bước** (#157):

*Đồng bộ cây.* Trước mỗi bước, engine làm cho cây của bước khớp với nguồn của nó. Nguồn của `work` là
`/state/change`; nguồn của `base` là một bản base chỉ engine thấy.

- File khác nội dung, khác quyền chạy hoặc khác loại thì bị xoá rồi tạo mới. File giống thì giữ nguyên, để thời
  gian sửa file không đổi và build tăng dần vẫn đúng.
- Thứ không có trong nguồn thì bị xoá. Chỉ giữ thư mục có tên nằm trong `cache_dirs` hoặc `dependencies.dirs`
  của profile, khi nguồn không có thư mục đó. Engine không đọc `.gitignore` cho việc này, vì patch sửa được nó.
- Engine không đi theo symlink trong cây của bước. Nó chỉ đồng bộ khi không còn bước nào chạy: sau khi một bước
  bị cắt ngang, engine không chạy bước nào nữa trong run đó, vì container cũ có thể còn đang ghi.
- `.git` trong cây của bước là một thư mục rỗng, chỉ để có chỗ mount.

*Thư mục dependency.* `node_modules`, `.venv` và tương tự nằm trong cây, nên không thể là cache có tên. Sau
`fetch` trên cây base, engine chép chúng sang `/state/deps`, rồi từ đó sang cả hai cây. Trước mỗi lần gate, engine
chép lại, và xoá thư mục dependency mà `fetch` không để lại, nên thứ mà `run_tests` đã sửa không còn khi gate chạy.

*Rủi ro còn lại.* Thư mục build (`target`, `build`) không bị xoá giữa các bước, để không phải build lại từ đầu. Vì
vậy code chạy trong `run_tests` có thể để lại file build giả mà gate dùng lại. CI của pull request build từ đầu,
ngoài tầm với của agent.

*Kết quả trong cây.* Diff luôn lấy từ `/state/change`. Gate tìm report của bước, ví dụ coverage, trong
`/state/work`, và không đi theo symlink.

*Formatter.* Chạy trên cây `work`. Formatter đọc stdin thì chạy qua một đoạn `sh` cố định của engine; đường dẫn và
lệnh là tham số, không ghép vào đoạn đó. Engine đọc lại đúng file đã yêu cầu, chỉ khi nó là file thường, là
UTF-8, và không quá giới hạn của một file nguồn. ACI ghi nội dung đó vào file mà nó đang sửa.

*ACI.* ACI nhờ engine chạy bước qua một Unix socket, mỗi kết nối một yêu cầu. Yêu cầu chỉ có lệnh, thư mục, biến
môi trường, thời hạn và file cần đọc lại. Engine chọn image, cache, loại bước, và luôn dùng cây `work`. ACI đóng
kết nối thì engine cắt bước. Ở chế độ này ACI không gọi `docker`, không chạy lệnh nào của profile trong container
engine, và không mở language server.

*Kết quả của bước:*

| Cách kết thúc | Engine hiểu là |
| --- | --- |
| `exited`, output đủ | Exit code của lệnh |
| `exited`, output bị cắt | Không pass, kể cả khi exit code là 0. Không đem so với base |
| `timed_out`, `out_of_memory` | Bước fail |
| `cancelled` | Gate dừng |
| `never_started`, `refused` | Lỗi của engine, không phải kết quả của patch |

Ở `governed`, gate không tự cập nhật file kết quả mẫu của test (`update_references`).

**Chi tiết của các image bước** (#158):

- Có chín image, mỗi profile được hỗ trợ một image: `step-dotnet`, `step-go`, `step-helm`, `step-java`, `step-kotlin`,
  `step-node`, `step-php`, `step-python`, `step-rust`. dbt và OpenTofu không có, vì M1 chưa hỗ trợ (D1).
- Chúng dùng lại Dockerfile của `standalone` ở `engine/docker/<tên>/`, không có bản thứ hai. Dockerfile không đặt
  `USER`, vì egress proxy của `standalone` cũng chạy bằng image Python. Runner luôn đặt user 10001, và guard từ chối
  container bước có user khác.
- Cạnh mỗi Dockerfile có `step-image.json`: phần của image đó trong label (`name`, `caches`, `writable`). Một test của
  engine so file này với `[sandbox]` của profile, nên hai nơi không lệch nhau được.
- Lệnh build tạo các image bước trước, lấy digest, ghép các file trên thành một JSON, rồi build image engine. JSON đó
  vào label cho runner, và vào `/etc/provex/step-images.json` cho engine. Hai bản là cùng một giá trị của lần build.
- Engine đọc file này lúc `serve` khởi động. Thiếu hoặc sai dạng thì engine thoát ngay, như khi thiếu session key.
- Engine chọn image theo profile: `aegis-sandbox-<tên>` trong profile ứng với `step-<tên>`. Không có image tương ứng,
  hoặc cache không khớp với profile, thì engine từ chối contract ngay khi nhận `start` (`folder_not_enforceable`).
- Image nền của các image bước chưa ghim theo digest, nên hai lần build cách nhau có thể ra image khác. Digest trong
  label vẫn ghim đúng image đã build, và image khác thì fingerprint của agent cũng khác.

### D3 – `contracts/` là điểm nối duy nhất, và có thêm Engine API

Câu chính mới của ADR-C01 D3: **mọi thứ đi qua giữa platform và engine đều có schema trong
`contracts/`: Run Contract, Run Event và Engine API. Không đọc chéo database.**

Engine API v1 là HTTP do **engine** mở trong container của nó, và **runner** là bên gọi duy nhất.
Runner vẫn không mở port nào (ADR-M29 mục 2.3). Mọi lời gọi, trừ health check, cần session key ngẫu
nhiên của run. Key này tới engine qua biến môi trường `SESSION_API_KEY`, như sandbox hiện nay; engine
không chuyển nó cho container bước.

| Lời gọi | Mục đích |
| --- | --- |
| `start` | Đưa đầu vào (D4). Chỉ nhận một lần |
| `poll` | Trả trạng thái, bộ đếm tiến độ, các Run Event sau `seq` đã nhận, và yêu cầu bước đang chờ |
| `step result` | Trả kết quả của một bước |
| `stop` | Dừng (D8) |
| `result` | Kết quả cuối: outcome và báo cáo RCA dạng text |

Container bước `fetch` nằm cùng mạng với API này, nên API tự bảo vệ:

- Health check chỉ trả engine đã sẵn sàng hay chưa, không có thông tin nào của run.
- Session key được so sánh theo thời gian cố định.
- Lời gọi không có key đúng bị từ chối trước khi đọc body. Mọi body đều có trần kích thước.

**Dạng HTTP.** Body là JSON, có `api_version` bằng 1:

| Lời gọi | HTTP | Body gửi | Trả về |
| --- | --- | --- | --- |
| health check | `GET /health` | không | 204 khi sẵn sàng, 503 khi chưa |
| `start` | `POST /v1/start` | `start_request` | 204 |
| `poll` | `POST /v1/poll` | `poll_request` | 200, `poll_response` |
| `step result` | `POST /v1/step-result` | `step_result` | 204, kể cả khi gửi lại kết quả của bước đã nhận |
| `stop` | `POST /v1/stop` | `stop_request` | 204, kể cả khi đang dừng |
| `result` | `GET /v1/result` | không | 200, `run_result` |

- Session key nằm trong header `X-Session-API-Key`, như Agent Server hiện nay.
- Lỗi chỉ là mã HTTP, không có body: 400 tài liệu sai schema, 401 sai key, 409 sai thời điểm (ví dụ `start`
  lần hai, `result` khi chưa xong), 413 quá lớn. Vì vậy lỗi không lộ nội dung và không cần schema.
- `start` trả 204 khi đã nhận đầu vào. Contract được chấp nhận hay không nằm ở Run Event và `run_result`.
  Envelope đi dưới dạng một chuỗi, vì chữ ký tính trên đúng các byte đó.
- Địa chỉ LiteLLM là `host:port` theo HTTP, cùng dạng với `egress_allowlist`, nên engine so được trực tiếp.
- Trạng thái trong `poll_response`: `running`, `stopping`, `finished`. Cùng một yêu cầu bước được trả lại ở
  mỗi lần `poll` cho tới khi có kết quả. ID bước là số tăng dần từ 1, cũng là `<n>` trong tên container.
- Engine giữ API tới khi runner đã xác nhận event cuối và lấy `result`, hoặc tới khi hết giờ ở D7, D8.

**Chi tiết để engine làm server** (#156):

- Lệnh là `aegis-local serve --mode governed`, không có cờ nào khác. Image chạy lệnh này mặc định, vì runner
  không đặt lệnh cho container engine. Engine nghe ở port 8000, mặc định của `SDLC_RUNNER_AGENT_PORT`.
- Engine đọc `SESSION_API_KEY` một lần lúc khởi động. Thiếu key, hoặc key không đúng dạng runner sinh ra (32 tới
  128 ký tự `A-Z a-z 0-9 _ -`), thì engine thoát ngay. Process con, kể cả ACI, không nhận biến này.
- Mỗi lời gọi được kiểm theo thứ tự: key, rồi kích thước, rồi schema, rồi thời điểm. Engine chỉ đọc body tới trần
  trong schema. Đường dẫn hay method lạ cũng cần đúng key trước, nên người không có key chỉ thấy 401.
- Có đúng key mà gọi đường dẫn hay method lạ thì nhận 404. Lỗi của chính engine (ví dụ không ghi được hàng đợi event,
  hay không đọc được workspace) là 500, cũng không có body; nếu lỗi xảy ra ở `start` thì engine thoát.
- 60 giây chờ `start` tính từ lúc health check trả 204. `start` sai schema không làm đồng hồ chạy lại.
- `poll`, `stop` và `step result` trước `start` là 409. `step result` cho bước chưa từng được yêu cầu cũng là 409.
- Contract bị từ chối thì engine vẫn giữ API: runner lấy event `contract_rejected` và `result` (`refused`, lý do
  là đúng mã đó), rồi engine mới thoát.

**Kích thước.** Mọi chuỗi và danh sách đều có trần trong schema. Trần của body cũng nằm trong schema, và
hàm parse kiểm nó trước khi đọc JSON (lỗi `size`). Trần của body luôn đủ cho tài liệu lớn nhất mà schema
cho phép, nên bên gửi chỉ phải cắt text. Có test tính lại điều này từ schema.

**Luật kiểm bằng code**, ngoài schema, ở cả TypeScript và Rust:

| Mã | Luật |
| --- | --- |
| A1 | `seq` của các event trong một `poll_response` liền nhau |
| A2 | Danh sách có khoá thì xếp theo khoá và không trùng: public key theo version, biến môi trường và cache theo tên |
| A3 | Chỉ có yêu cầu bước khi trạng thái là `running` |

Runner vẫn tự kiểm phần cần biết về run: event đầu tiên nối tiếp `seq` đã lưu, và đúng run (D6).

Text và virtual key chỉ có trong Engine API. Luật "không free text" của Run Event không đổi. Type của
Engine API được sinh từ schema như hai tài liệu kia (ADR-C02), và cả hai bên parse bằng hàm chung.

### D4 – Đầu vào của engine

| Đầu vào | Đường đi |
| --- | --- |
| Workspace | Runner clone ở `base_sha`, đóng gói và upload vào volume trước khi container khởi động, như hiện nay. Engine không clone, không giữ token GitHub |
| Envelope | Trong `start`, đúng các byte canonical đã ký. Engine kiểm theo ADR-C04 D2–D4 |
| Public key | Trong `start`, lấy từ cấu hình của runner |
| `run_id`, `tenant_id`, `correlation_id` | Trong `start`. Engine ghi chúng vào mọi Run Event |
| Virtual key, URL của LiteLLM | Trong `start`; engine chỉ giữ trong bộ nhớ. Không qua biến môi trường, file hay volume |
| Text của việc (spec, plan, feedback) | Trong `start`, thành các khối riêng có nhãn nguồn. Runner làm sạch và cắt độ dài (R066); engine đưa vào prompt như dữ liệu, không phải chỉ dẫn |

- ID của run nằm riêng trong `start`, vì mọi Run Event cần chúng, kể cả `contract_rejected` khi envelope
  hỏng hoặc sai chữ ký. Engine không đọc ID từ contract chưa kiểm được. Khi contract hợp lệ mà một trong
  ba ID khác với `start`, engine từ chối bằng `mismatch`: đó là envelope của run khác.
- Runner so plan và spec gốc với hash đã duyệt trước khi làm sạch, như hiện nay (`task_unavailable`
  nếu lệch). Engine không so lại được, vì `plan_sha256` tính trên file gốc còn engine nhận bản đã cắt.
- Vì runner đưa cả envelope lẫn public key, chữ ký ở engine không chống được một runner đã bị chiếm.
  Nó bắt lỗi trộn nhầm hay sửa contract giữa đường. Runner tự kiểm chữ ký độc lập bằng OpenBao.
- `start` phải tới trong 60 giây sau khi engine sẵn sàng. Quá hạn thì engine tự thoát.

### D5 – Engine để lại thay đổi; platform commit, push và mở PR

- Cây code của patch luôn nằm ở một đường dẫn cố định, `/state/change`, và chỉ engine ghi (D2). Runner đọc thay đổi từ đó, dù
  run xong, hết budget hay bị kill. Engine không push, không gọi Git host.
- Từ đó giống mọi agent khác: runner lấy cây ra, tính lại diff bằng git đã hardening, quét
  secret, đo kích thước, rồi G5. Runner tạo commit và push nhánh `agent/INT-…`; worker mở PR (ADR-M38).
- Báo cáo RCA của engine vào phần mô tả PR như text không tin cậy: làm sạch, cắt độ dài, và ghi rõ là
  do agent viết. Chi phí và evidence lấy từ số liệu của platform.
- Review round là một run mới trên cùng nhánh. Engine sửa code, platform push và trả lời comment.
- `aegis-pr` vẫn dùng ở `standalone`, và là nguồn để port các forge khác ở M3.

**Chi tiết để engine chạy job thật** (#119):

- Cấu hình của job được dựng trong code từ contract đã kiểm, `start`, và hai bảng nằm sẵn trong binary: model của
  từng tier, và giá model. Không đọc file cấu hình, biến môi trường hay file của repo.

  | Job cần | Lấy từ |
  | --- | --- |
  | Budget, số lần gọi, thời gian, ngưỡng lặp | Giới hạn của contract (ADR-C04 D5) |
  | Commit gốc | `base_sha`. Workspace không có commit đó thì job kết thúc bằng `agent_failed`, trước mọi lần gọi model |
  | Mã của job | Phần sau `agent/` của `branch`. Engine không tạo nhánh; platform push nhánh đó |
  | Thư mục chạy lệnh | `repo_path`, cho fetch, formatter, `run_tests` và mọi bước gate |
  | Tool của model | Đúng danh sách ở D9, không thêm tool nào khác |
  | Image bước, ngôn ngữ | Kết quả kiểm contract (D2, D9) |

- **Chỉ lane sửa bug.** Contract và `start` không có trường nào chọn lane, nên engine đặt cứng lane này. Nó không gọi
  model Light để phân loại, vì text của việc không được phép chuyển job sang lane khác. Việc thật ra là tính năng mới
  thì không có test nào fail trước, nên không qua được gate.
- **Sidecar.** M1 chưa có chỗ nào để một repo governed khai báo sidecar. Nếu sau này có, engine vẫn dừng run như D1.
  Hiện tại, test cần database sẽ fail vì container bước không có mạng; engine không bỏ qua test đó.
- **`planned_files` và `repo_path` do bước `scope` của gate kiểm.** File đổi nằm ngoài một trong hai thì bước này fail,
  và agent được báo tên file để sửa. Luật này luôn bật, khác với các giới hạn `scope` có sẵn. File test tái hiện bug
  cũng phải nằm trong plan, giống G5. Prompt có danh sách này, để agent biết trước khi sửa.
  File bị `.gitignore` bỏ qua cũng được tính là file đổi. Agent viết được `.gitignore`, nên nếu không tính thì nó giấu được
  file khỏi gate trong khi test vẫn chạy với file đó.
- **Cách so** giống `checkScope` của platform: đúng nguyên văn, hoặc theo pattern `*`, `**`, `?` và `{a,b}`. `*` và `**`
  không khớp tên bắt đầu bằng dấu chấm. Pattern dùng cú pháp khác (`[...]`, `@(...)`, `{1..3}`, `\`) chỉ khớp nguyên
  văn, nên engine có thể chặt hơn G5, không bao giờ lỏng hơn. Một bảng ca mẫu chung được test ở cả hai phía. Engine tự
  viết phần so này, không thêm thư viện: thư viện glob của Rust xử lý dấu chấm và `*` khác với Node.
- **Text của việc.** Spec, plan và feedback vào prompt thành ba khối có tên nguồn, kèm câu nói rõ đây là dữ liệu, không
  phải chỉ dẫn. Thẻ giả trong text bị làm hỏng như với issue hiện nay. Khối nào bị runner cắt thì prompt nói là bị cắt.
  Engine không cắt thêm.
- **Sau job, `/state/change` còn nguyên**, dù job xong, dừng hay lỗi. `standalone` xoá worktree khi job kết thúc; nếu
  governed cũng làm vậy thì runner không còn gì để đọc.
- Sổ ghi của job là file trong `/state/engine`, thư mục mà container bước không mount. Không dùng PostgreSQL. Intake, server,
  đường merge, code graph, remote cache, build cache và Sonar của engine đều tắt.
- Không mở PR và không có token của Git host nào. Test chứng minh không có lời gọi nào tới Git host và không có push.
- Process con (git, ACI) không nhận `SESSION_API_KEY`.
- **Báo cáo** trong `run_result` lấy từ câu trả lời cuối của agent: nguyên nhân, các chỗ đã sửa, test tái hiện, hoặc lý do
  bỏ cuộc. Nếu agent nói đã sửa mà gate không qua, báo cáo nói rõ điều đó ở dòng đầu. Báo cáo được che secret và cắt
  theo giới hạn của contract. Không có câu trả lời thì báo cáo là `null`.

### D6 – Run Event: engine giữ, runner kéo về

- Engine ghi mỗi event vào hàng đợi trên volume trạng thái trước khi gửi. `poll` mang theo `seq` cuối
  cùng runner đã lưu; đó cũng là lời xác nhận. Gửi lại giữ nguyên `event_id`.
- Runner parse bằng `parseEvent`, rồi kiểm: đúng `run_id`, `tenant_id`, `correlation_id`; `source` là
  `engine`; loại nằm trong danh sách engine được gửi; `seq` liền nhau. Sau đó mới lưu. Event sai thì
  run kết thúc `failed`, vì bằng chứng đã hỏng.
- Kết quả từng bước gate đi bằng một loại event mới, `gate_step_finished`, `source` là `engine`: mã
  bước (11 mã của gate), kết quả (`pass`, `fail`, `not_run`), lần thử, thời gian. Đây là `gate.step` của
  ADR-C01 mục 5. `gate_evaluated` chỉ dành cho G1–G8 và do Control plane gửi.
- Engine **không** gửi `gate_evaluated`, `pr_opened`, `action_requested`, `action_executed` và
  `run_ended`.
- Ở `governed` không ai gửi `pr_opened`. PR mở sau G5, khi run đã kết thúc, còn `run_ended` là event cuối
  của run. Platform ghi việc push và PR như hiện nay (`branch_pushed`, `intent.pr_linked`), và Evidence
  Pack lấy từ đó.
- `run_ended` do platform ghi, đúng một lần: runner khi nó giữ run; Control plane khi run chưa tới runner
  hoặc runner đã mất. Bên nào đổi được trạng thái run trong database (cập nhật có điều kiện, ADR-M42 mục
  2.2) thì ghi event, trong cùng transaction. Engine bị kill thì không thể tự ghi event cuối cùng.

**Hàng đợi** là file `/state/events.jsonl`, chỉ engine ghi và chỉ ghi thêm:

- Mỗi dòng là JSON của một Run Event, kết thúc bằng xuống dòng, theo thứ tự `seq` từ 1. File giữ mọi event
  tới hết run; xác nhận không xoá gì.
- Event chỉ được đưa ra `poll` sau khi đã nằm trên đĩa (fsync). Dòng cuối không có xuống dòng là lần ghi
  bị cắt: cả engine lẫn runner đều bỏ qua nó.
- Engine khởi động lại thì đọc file, rồi ghi tiếp từ `seq` cuối. File hỏng, `seq` hở hoặc ID của run khác
  thì engine không ghi tiếp, và run kết thúc `failed`. Không ghi được event thì job cũng dừng như vậy.
- Các event của một lần chạy gate được ghi cùng lúc. Máy mất điện đúng lúc đó thì lần thử ấy có thể thiếu
  các bước cuối. `seq` vẫn liền nhau, và gate chạy lại là lần thử mới với đủ 11 bước.

**Engine gửi event nào, khi nào:**

| Event | Khi nào |
| --- | --- |
| `contract_accepted` hoặc `contract_rejected` | Một lần, sau khi kiểm envelope. Bị từ chối thì không có event nào nữa |
| `engine_started` | Một lần, trước lần gọi model đầu tiên. Chạy tiếp sau crash thì không gửi lại |
| `gate_step_finished` | Sau mỗi lần chạy gate, đủ 11 bước theo thứ tự của gate. Lần thử tính từ 1 trong cả run; gate chạy lại sau crash là lần thử mới. Bước bị bỏ qua vì bất kỳ lý do gì là `not_run` |
| `loop_detected` | Khi vượt `loop_threshold`, ngay trước `agent_stopped`. `idle_minutes` luôn là 0 |
| `agent_finished`, `agent_stopped` hoặc `agent_failed` | Đúng một event, và là event cuối của engine |

- `agent_finished` chỉ khi gate đã pass. `agent_stopped` khi bị dừng: `kill`, `budget`, `duration`,
  `iterations`, `loop`.
- Mã của `agent_failed` từ engine: `agent_gave_up` (agent trả lời là không sửa được), `no_usable_answer`,
  `gate_failed` (hết lượt sửa mà gate vẫn fail), `model_gateway_failed`, `engine_error`. Text của lỗi
  không bao giờ vào event.
- `cost_usd` trong `agent_finished`, `agent_stopped` và `agent_failed` là số engine tự tính, làm tròn lên
  6 chữ số. Số chính thức vẫn là của LiteLLM; platform chỉ dùng số của engine để đối chiếu (ADR-C09).
- Engine chưa nạp skill nào, nên chưa gửi `skill_loaded`.

| Tình huống | Event |
| --- | --- |
| Lưu event lỗi (database tạm hỏng) | Runner không tăng `seq` đã nhận; engine gửi lại ở lần `poll` sau |
| Engine xong việc hoặc nhận `stop` | Engine giữ API tới khi event cuối được xác nhận. Runner kéo hết rồi mới xoá container |
| Engine chết | Runner đọc phần còn lại của hàng đợi từ volume, qua container đã dừng, và kiểm như trên. Không đọc được thì phần đó mất. Cả hai trường hợp runner đều ghi `agent_failed` với lý do `engine_lost` |
| Runner chết | Run thành `failed` / `runner_restarted` và mọi thứ được dọn (ADR-M25 mục 2.8). Event chưa kéo bị mất. M1 không chạy tiếp run dở |

**Chi tiết để platform nhận event (#118):**

*Nơi lưu.* Run Event v1 nằm trong bảng riêng `run_events_v1`, chỉ ghi thêm, giữ nguyên envelope. Bảng
`run_events` hiện có vẫn là nhật ký nội bộ của platform. Lý do tách: `agent_finished` và `agent_stopped` có
ở cả hai bên nhưng payload khác nhau, và code hiện nay đọc `run_events` theo tên loại.

- Database giữ hai luật duy nhất: `(run_id, source, seq)` và `(run_id, event_id)`. Mỗi run có tối đa một
  `run_ended`.
- Vì event được lưu nguyên loại và payload, mọi loại v1 map 1–1 và không loại nào bị bỏ. Bảng sau chỉ nói
  loại nào của `run_events` gần nghĩa nhất, để người đọc không nhầm hai bảng:

| Run Event v1 | `run_events` của platform | Khác nhau |
| --- | --- | --- |
| `contract_accepted`, `contract_rejected` | Cùng tên | Bản v1 là engine tự kiểm; bản platform là runner kiểm trước khi tạo container |
| `engine_started` | `agent_started` | v1 có version và fingerprint của engine |
| `gate_step_finished` | Không có | Chỉ ở v1 |
| `loop_detected`, `agent_failed` | Cùng tên | Với run của engine chỉ ghi bản v1 |
| `agent_finished` | Cùng tên | v1 có token và USD; platform có `outcome`, `head_sha`, `commit` |
| `agent_stopped` | Cùng tên | Mã lý do khác nhau: ví dụ `budget` và `max_budget` |
| `skill_loaded` | Không có | Được nhận, engine chưa gửi |
| `run_ended` | Không có | Platform ghi vào bảng v1 |
| Loại của gateway, interceptor, `approval_decided`, `action_*`, `gate_evaluated` | Tuỳ loại | Chưa ai gửi bản v1. Engine gửi thì bị từ chối |

*Thứ tự kiểm.* Một event phải qua hết các bước, mã lỗi là của bước đầu tiên không qua:

| Kiểm | Mã |
| --- | --- |
| Run chưa kết thúc | `run_over` |
| `parseEvent` nhận, và `occurred_at` là thời điểm có thật. Schema cũng giới hạn loại theo `source`, nên loại engine không được gửi bị từ chối ở đây | `invalid_event` |
| `source` là `engine` | `source_not_allowed` |
| `run_id`, `tenant_id`, `correlation_id` đúng như contract v6 đã lưu của run | `other_run`, `other_tenant`, `other_correlation` |
| Đã có `seq` này: phải cùng `event_id` và cùng nội dung, khi đó không làm gì | `seq_conflict` |
| `event_id` chưa dùng cho `seq` khác | `event_id_reused` |
| `seq` là số kế tiếp | `seq_gap` |
| Chưa có event cuối của engine (`contract_rejected`, `agent_finished`, `agent_stopped`, `agent_failed`) | `after_last_event` |
| Run có tối đa 10.000 event từ engine | `too_many_events` |

- Cả nhóm event của một `poll` được lưu trong một transaction, có khoá dòng của run. Một event bị từ chối thì
  không event nào của nhóm được lưu.
- Khi từ chối, runner ghi `engine_events_refused` vào `run_events`: chỉ có mã và số event bị bỏ. Log cũng chỉ có
  hai giá trị đó. Run kết thúc `failed` / `engine_events_refused`, và container bị kill.
- Cả câu trả lời `poll` không qua được `parsePollResponse` cũng bị xử lý như trên, với mã `invalid_event`. Khi đó
  không có số event, vì không đọc được câu trả lời.
- Lỗi database không phải là từ chối: runner giữ nguyên `last_seq` và `poll` lại. Lỗi mà thử lại
  cũng không hết, ví dụ thiếu quyền, thì runner kill engine và báo lỗi lên trên.

*`run_ended`.* Chỉ ghi cho run có contract v6, vì event cần `correlation_id`, và contract 3 đến 5 không có.

- Mọi lần chuyển run sang trạng thái cuối đi qua một hàm duy nhất. Hàm đó cập nhật có điều kiện và ghi
  `run_ended` trong cùng transaction. Hàm chuyển trạng thái thường không nhận trạng thái cuối nữa.
- `seq` của `runner` và `control` được cấp khi đang khoá dòng của run. Sau `run_ended`, bảng không nhận thêm
  event nào của run đó. Nhật ký `run_events` vẫn ghi tiếp, ví dụ `branch_pushed`.
- `status` lấy từ trạng thái run: `succeeded` và `succeeded_proposal_only` là `succeeded`; mọi `stopped_*` là
  `stopped`; `cancelled` là `refused`, vì run chưa từng chạy; `failed` là `failed`, trừ khi engine từ chối
  contract (`contract_rejected`) thì là `refused`.

*Khi nào bằng chứng là đủ.* Platform tính lại từ bảng, không lưu cờ. Đủ khi có cả bốn điều sau; thiếu điều nào
thì báo mã của điều đó:

| Điều kiện | Mã khi thiếu |
| --- | --- |
| Mỗi `source` có `seq` liền nhau từ 1 | `seq_missing` |
| Có event của engine, và event cuối của engine nằm trong danh sách ở trên | `engine_events_missing`, `engine_not_ended` |
| Có `run_ended` | `run_not_ended` |
| Không có event nào của engine bị từ chối (`engine_events_refused`) | `engine_events_refused` |

Run bị huỷ trước khi tới engine cũng báo `engine_events_missing`: nó không có bằng chứng nào của engine.

### D7 – Sống hay chết: bằng `poll`, không có event heartbeat

Heartbeat không phải bằng chứng, nên không đưa vào Run Event. Có ba lớp:

| Ai theo dõi ai | Cách biết | Ngưỡng | Kết quả |
| --- | --- | --- | --- |
| Runner → engine | Container đã thoát, hoặc `poll` không trả lời | Ngay lần `poll` sau (1 giây); hoặc 30 giây không trả lời | `failed` / `engine_lost`, dọn dẹp |
| Runner → engine còn trả lời nhưng không làm gì | Bộ đếm tiến độ không tăng | Cửa sổ `no_progress` hiện có (ADR-M42 mục 2.7) | `stopped_stalled` |
| Engine → runner | Không có `poll` nào | 2 phút | Engine huỷ lần gọi model đang chạy và tự thoát, để không tiêu tiền khi không ai theo dõi |
| Worker → runner | Heartbeat của Temporal (đã có) | 2 phút | `abandonRun`, thu hồi virtual key |

Bộ đếm tiến độ đếm lần gọi model, tool call và bước gate đã xong. Khi một bước đang chạy, runner không
tính thời gian đó là đứng yên, vì bước đã có thời gian tối đa riêng.

Engine đếm 2 phút từ lúc nhận `start`, rồi từ mỗi lần `poll`. Chỉ `poll` mới tính; lời gọi khác thì không.
Hết 2 phút thì engine dừng theo D8 với lý do `kill`, rồi thoát mà không chờ xác nhận. Event cuối vẫn nằm
trong hàng đợi. Luật này vẫn đúng khi engine đang dừng hoặc đã xong việc.

Engine đếm một lần gọi model khi có câu trả lời, kể cả model Light; đếm tool call khi lượt của model xong; và đếm các
bước gate đã chạy khi gate xong (#119). Trong lúc gate chạy thì có bước đang chạy, nên số đứng yên không bị coi là treo.

**Khi mất engine, runner làm theo thứ tự (#118):**

1. Kill container nếu nó còn chạy. Từ đây hàng đợi không đổi nữa.
2. Đọc `/state/events.jsonl` qua container đã dừng, bằng endpoint đọc archive runner đang được phép dùng. Chỉ
   nhận một file thường, tối đa 32 MiB.
3. Kiểm và lưu các event sau `seq` cuối đã có, như khi `poll`. File không đọc được hoặc event sai thì phần đó
   mất, và được ghi bằng `engine_events_refused` nếu là event sai.
4. Trong một transaction: ghi `agent_failed` / `engine_lost` với `source` là `runner`, chuyển run sang `failed` /
   `engine_lost`, rồi ghi `run_ended`.
5. Dọn dẹp.

- Trả lời với trạng thái lỗi (4xx, 5xx) cũng tính là không trả lời. 30 giây tính từ câu trả lời đúng gần nhất.
- Container thoát sau khi event cuối đã được xác nhận là kết thúc bình thường. Thoát trước đó là mất engine, kể cả
  khi hàng đợi có `agent_finished`, vì kết quả ở `GET /v1/result` không còn.
- Nếu run đang bị kill thì nó vẫn kết thúc `stopped_killed` (ADR-M42 mục 2.2).

### D8 – Dừng

Kill, hết budget, hết giờ và phát hiện lặp đều đi cùng một đường. Runner đọc trạng thái run mỗi giây,
độc lập với `poll`:

1. Runner ngừng nhận yêu cầu bước, xoá container bước đang chạy, và gọi `stop`.
2. Engine huỷ lần gọi model và tool call đang chạy (#115), ghi event cuối, và chờ runner xác nhận.
3. Quá `SDLC_RUNNER_AGENT_STOP_GRACE_SECONDS` (mặc định 30 giây) thì runner kill container engine,
   nhưng chưa xoá.
4. Runner lưu diff từ `/state/change`. Với run bị kill, theo đúng thứ tự và thời hạn của ADR-M42 mục
   2.6: chỉ sau khi mọi process đã dừng và virtual key đã bị từ chối. Lưu lỗi thì vẫn dọn.
5. Runner dọn mọi container bước theo label, rồi mạng và cả hai volume. Worker thu hồi virtual key
   ngay khi có lệnh kill, không chờ bước nào ở trên.

**Trong runner** (#128): sau bước 1, không container bước nào được tạo nữa, kể cả yêu cầu đã nhận nhưng chưa
chạy; bước đang chạy trả về `cancelled`. Khi runner chết và khởi động lại, phần dọn dẹp hiện có tìm container
bước và volume trạng thái theo label. Thứ tự xoá là container bước, tool, container engine, mạng, rồi hai volume.

**Trong engine** (#115):

- `stop`, giới hạn của contract và mất `poll` đều báo vào một chỗ duy nhất. Lý do tới trước được ghi vào
  `agent_stopped`; lý do tới sau bị bỏ qua. `stop` mang lý do nào thì event ghi lý do đó.
- Engine cắt ngang việc đang chạy, không chờ nó xong: lần gọi model, khoảng chờ trước lần thử lại, tool
  call, bước gate, và việc khởi động ACI. Token của lần gọi bị cắt không có trong số liệu của engine;
  LiteLLM vẫn tính, và số của LiteLLM là số chính thức.
- Sau đó engine đóng các process con. ACI tự kill container của `run_tests` và của formatter trước khi
  thoát. Việc dọn này có thời hạn 10 giây; quá hạn thì engine kill process và vẫn ghi event cuối, để event
  tới được runner trong thời gian chờ.
- Engine không có số riêng cho thời gian chờ ở bước 3, và `start` không gửi số đó. Runner là bên đếm và
  kill. Engine giữ API tới khi event cuối được xác nhận và `result` đã được lấy, hoặc tới khi mất `poll` 2
  phút (D7).
- `standalone` không đổi: lệnh huỷ vẫn có tác dụng ở bước gate và trước lần gọi model kế tiếp.

Mục tiêu: không còn code nào của run chạy sau **60 giây** kể từ lúc lệnh được ghi vào database, khi
runner còn sống. Trần cứng vẫn là 5 phút của FR-34, kể cả khi runner đã mất.

### D9 – Ai áp dụng quyền nào

Nguyên tắc: bên nào áp dụng được thì áp dụng; không bên nào áp dụng được thì từ chối trước khi chạy.

| Trường | Bên áp dụng | Khi nào engine từ chối |
| --- | --- | --- |
| `allowed_tools` (tool có sẵn) | Engine chỉ đưa cho model các tool được cấp. Container bước giới hạn những gì tool đó làm được | Mã tool engine không biết: `tool_not_enforceable` |
| `tool_grants` (tool trong register) | MCP gateway của run (ADR-M87) | M1: có bất kỳ grant nào thì `tool_not_enforceable`, vì engine chưa gọi tool qua gateway |
| `interceptors` hook `*_llm` | LiteLLM gọi Interceptor Service (#122) | Engine không tự từ chối: nó không biết gateway có áp dụng không. **Runner** từ chối bằng `interceptor_not_enforceable` nếu gateway chưa áp dụng được đúng artifact và version đó |
| `interceptors` hook `*_tool` | Tool Gateway (M2) | M1: `interceptor_not_enforceable`, vì tool của engine không đi qua gateway |
| `egress_allowlist` | Mạng nội bộ của run: runner chỉ gắn đúng dịch vụ trong danh sách, và từ chối mục nó không áp dụng được (đã có) | Địa chỉ LiteLLM trong `start` không có trong danh sách: mã mới `egress_not_enforceable` |
| `allowed_models`, budget | LiteLLM qua virtual key; engine kiểm thêm lần nữa | Không |
| `planned_files`, `repo_path` | Gate của engine, rồi G5 tính lại từ diff | Thư mục không mở được riêng: `folder_not_enforceable` |

**Mã tool có sẵn** (#156). Register và plan dùng ba mã chung cho mọi agent (`AGENT_TOOLS`). Engine hiểu chúng
như sau, và chỉ đưa cho model các tool được mở:

| Mã trong `allowed_tools` | Tool của engine được mở |
| --- | --- |
| `file_editor` | Đọc, tìm và sửa file: `open`, `goto`, `scroll_down`, `scroll_up`, `find_file`, `search_text`, `search_symbol`, `find_definition`, `find_references`, `edit`, `create_file`, `delete_file` |
| `terminal` | Chỉ `run_tests`. Engine không có shell, nên quyền thật hẹp hơn quyền được cấp |
| `task_tracker` | Không tool nào. Mã được nhận, vì nó không cấp quyền gì mà engine phải giới hạn |
| Mã khác, kể cả `tool:<key>` | Từ chối: `tool_not_enforceable` |

- Đây là mức tối đa. `find_definition` và `find_references` cần language server, mà D2 không cho engine mở, nên model
  không thấy hai tool này. `run_tests` cũng không có khi profile không có lệnh chạy một test (#119).
- Không có `file_editor` thì engine cũng từ chối bằng `tool_not_enforceable`: nó không thể sửa bug mà không sửa file.
- Các bước gate không phải tool của agent. Chúng luôn chạy, kể cả khi contract không có `terminal`.

**Profile ngôn ngữ** (#156). Engine nhìn tên file nằm ngay trong thư mục `repo_path` của workspace và so với file
đánh dấu của từng profile (`Cargo.toml`, `package.json`…). Phép này chỉ đọc tên file, nên không chạy code của repo.

- Đúng một profile khớp thì dùng profile đó. Không có, hoặc có nhiều hơn một, thì từ chối bằng
  `folder_not_enforceable`, trước mọi bước và mọi lần gọi model.
- `repo_path` không tồn tại, không phải thư mục, hoặc đi qua symlink cũng bị từ chối bằng mã này.
- Java và Kotlin có chung file đánh dấu của Gradle, nên project Gradle luôn khớp cả hai và bị từ chối. Project Java
  dùng Maven (`pom.xml`) thì chạy được.
- Hệ quả cho pilot trên `provex` (#125): gốc repo có cả Rust và TypeScript, còn `engine/` không có file đánh dấu,
  nên cả hai đều bị từ chối. Mỗi run phải chọn một crate (`engine/crates/<tên>`) hoặc một package
  (`platform/apps/<tên>`). Repo nhiều ngôn ngữ cần quyết định riêng nếu cách này quá hẹp.

**Engine gọi LiteLLM thế nào** (#116):

- Ở `governed`, engine chỉ có một client: client của gateway, dựng từ `start` và contract. Nó không đọc
  `[provider]`, biến môi trường hay provider key, nên không có cách chọn client gọi thẳng provider.
- Client chỉ gọi model có tên đúng nguyên văn trong `allowed_models`. Model khác bị từ chối trước khi gửi.
- Model của ba tier:

  | Tier | Model |
  | --- | --- |
  | Core | `model_ref` trong fingerprint của contract |
  | Light, Expert | Bảng tier trong image engine. Model không có trong `allowed_models` thì tier đó dùng `model_ref` |

  Fingerprint có `model_ref` và digest của image, nên đổi model Core hay bảng tier đều ra fingerprint mới.
  `allowed_models` không nằm trong fingerprint: hai contract cùng fingerprint mà khác danh sách này có thể
  dùng model Light, Expert khác nhau. Model thật của mỗi tier vẫn suy ra được từ contract đã ký và digest
  của image, nên contract không cần thêm trường.
- HTTP không mã hoá chỉ được dùng cho đúng địa chỉ `model_gateway` trong `start`, và địa chỉ đó phải có
  trong `egress_allowlist`. Client không đi theo redirect và không dùng proxy của môi trường, để virtual
  key không tới nơi khác. `standalone` vẫn bắt buộc HTTPS ngoài loopback.
- Hết budget là 422 kèm `budget_exceeded` ở `error.type` hoặc `error.litellm_error_type` (ADR-M24 mục 2.2).
  Engine không thử lại, và job kết thúc với lý do hết budget. 429 và 529 được thử lại; engine tự chọn thời
  gian chờ khi không có `retry-after` (429: 20 giây rồi 40 giây, vì giới hạn tính theo phút).
- Text lỗi của LiteLLM có thể chứa virtual key, nên engine bỏ nó và chỉ giữ mã.
- Tier Light hoặc Expert phải dùng model của Core thì engine ghi một dòng ra stderr, gồm tên tier và model (#119).
  Không thêm vào Run Event: như trên, thông tin này suy ra được từ contract và digest của image.
- Engine cộng 10% phụ phí vùng cho mọi model có tên bắt đầu bằng `jp.`, tính theo từng lần gọi (#119). Model nào của ba
  tier không có giá trong bảng thì job dừng trước lần gọi đầu tiên, vì engine không đếm được tiền của nó.
- Engine không tự gửi label chi phí. Platform đã gắn label vào virtual key, và LiteLLM chép chúng vào mọi
  lời gọi (ADR-M24 mục 2.2).

Mã `egress_not_enforceable` được thêm vào lý do của `contract_rejected`. Vẫn là Run Event v1, vì chưa
có bên nào đọc event này trong thực tế. `gate_step_finished` (D6) cũng vậy.

### D10 – Kết quả gate của engine là bằng chứng, không phải quyết định

Patch không chạy chung container với engine, nên code của patch không sửa được kết quả và không đọc
được virtual key. Vì vậy kết quả gate (`gate_step_finished`) được dùng làm evidence cho G5. Nhưng quyết định G5 vẫn thuộc
Control plane, và CI ở G6 vẫn bắt buộc. Diff luôn được tính lại ngoài sandbox (R064).

Với mỗi run có contract v6, Evidence Pack có thêm `correlation_id`, mọi Run Event v1 theo `source` và `seq`, và
câu trả lời bằng chứng đã đủ chưa, kèm mã nếu chưa (#118). Bản Markdown có bảng các bước gate của lần thử cuối.
Run cũ không có các trường này, nên hash của pack cũ không đổi. Code quyết định G5 không đọc `gate_step_finished`.

### Chi tiết để runner lái engine (#120)

Mục này nói D1, D4, D5, D8 và D9 được làm thế nào trong runner. Không quyết định nào ở trên đổi.

**Adapter.** Engine dùng chung vòng lái `driveAgent` với OpenHands và OpenCode: kill, budget, thời gian, lưu diff,
quét secret, đo kích thước và G5 đều là code đang có. Phần riêng của engine nằm trong `runner/src/engine/`.

- Runner đăng ký mỗi adapter cùng một **hồ sơ sandbox**: image lấy từ đâu, cần volume nào, spec của container, và
  thay đổi nằm ở đường dẫn nào. OpenHands và OpenCode dùng chung hồ sơ hiện nay (`/workspace`, image của project).
  Engine có hồ sơ riêng (`/state/change`, image trong register theo ADR-C07 D2).
- Interface `AgentAdapter` có thêm các phần **không bắt buộc**. Adapter cũ không khai báo thì chạy như trước:

  | Phần thêm | Ý nghĩa |
  | --- | --- |
  | `busy` trong trạng thái | Đang có bước chạy, nên không tính là đứng yên (D7) |
  | `stopCause`, `errorCode` trong trạng thái | Agent tự dừng vì giới hạn nào, hoặc hỏng vì mã nào |
  | Lý do khi gọi `stop` | Để engine ghi đúng lý do vào `agent_stopped` |
  | `halt` | Chấm dứt mọi process của agent. Vòng lái gọi nó khi hết thời gian chờ, trước khi đọc thay đổi |
  | `report` | Báo cáo của agent, là text không tin cậy |
  | Không có `commitWork`, `collectOutputs` | Agent không để lại commit hay log. Số file đổi lấy từ diff mà runner tính |

- Ngoài `runner/src/engine/` và chỗ đăng ký, không code nào của runner hỏi "có phải engine không". Một test quét mã
  nguồn để giữ luật này. Các chỗ có trước #120 (register, hàm cấp và hàm kiểm contract) không đổi.
- Runner đọc contract v6 qua một hàm đổi sang dạng chung trong `core`. Contract v6 có `push_branch` là `forbidden` thì run chỉ
  tạo đề xuất, như L1. Năm chỗ ở ADR-C06 mục 4 và mọi chỗ khác của runner dùng hàm này.

**Đầu vào của `start`** (D4):

| Trường | Lấy từ |
| --- | --- |
| `envelope` | Canonical JSON của contract vừa kiểm và chữ ký đang lưu |
| `public_keys` | Cấu hình của runner: `SDLC_RUNNER_CONTRACT_VERIFIERS`, dạng `<version>:<base64>`, cách nhau bằng dấu phẩy. Thiếu version đã ký contract thì run dừng trước khi tạo container |
| `task.spec` | File spec ở commit đã duyệt, đọc từ bản clone của runner, so với hash đã duyệt ở G2 |
| `task.plan` | Text của plan như hiện nay; plan cũ không có file thì dùng `summary` |
| `task.feedback` | Yêu cầu sửa ở G7. Run chạy lại vì CI hỏng thì là một câu cố định của platform, không có log CI |

- Spec và plan được làm sạch và cắt như hiện nay (R066). Spec dài tối đa 64.000 ký tự. Lệch hash, không đọc được hoặc
  rỗng sau khi làm sạch thì run kết thúc `task_unavailable`.
- **Engine chưa nhận memory** của project (ADR-M74), vì `start` không có trường đó. Runner không đọc ghi chú memory cho run của engine
  và ghi `memory_read` với lý do `unsupported`.

**Kết thúc run:**

| Event cuối của engine | Trạng thái run | `stop_reason` |
| --- | --- | --- |
| `agent_finished` | `succeeded` | không có |
| `agent_stopped`: `budget` | `stopped_budget` | `max_budget` |
| `agent_stopped`: `iterations` | `stopped_budget` | `max_iterations` |
| `agent_stopped`: `duration` | `stopped_timeout` | `max_duration` |
| `agent_stopped`: `loop` | `stopped_stalled` | `loop_detected` |
| `agent_stopped`: `kill` mà runner không yêu cầu | `failed` | `engine_lost` |
| `agent_failed` | `failed` | đúng mã của engine |
| `contract_rejected` | `failed` | `contract_rejected` |

- Khi runner là bên dừng thì lý do của runner được dùng, không phải lý do trong event.
- Trong lúc dừng, runner **vẫn `poll`** để nhận và xác nhận event cuối (D8 bước 2). Hết 30 giây thì runner kill container, rồi
  đọc nốt hàng đợi event như khi mất engine. Sau đó mới lưu diff.
- Run dừng vì giới hạn đi tới G5 kèm diff, như mọi agent. Run `failed` không có diff.
- Không lấy được `result` thì run vẫn giữ kết quả của event cuối, và báo cáo coi như không có.

**Báo cáo đi từ runner tới PR:**

1. Chỉ run `succeeded` mới có báo cáo. Runner làm sạch nó, cắt còn 16.000 ký tự, rồi quét secret bằng đúng Gitleaks và cấu hình
   đang dùng cho diff. Có secret, có virtual key của run, hoặc quét lỗi thì báo cáo bị bỏ (`report_withheld`, chỉ có mã).
2. Runner lưu nó trong evidence store, cạnh diff, với loại mới `run_report` (migration 0070). Event `report_stored` chỉ có
   hash và kích thước. Text không vào Temporal, bảng, log hay Evidence Pack.
3. Worker đọc lại bằng credential đang có, so hash, rồi đặt vào cuối phần mô tả PR: dưới tiêu đề nói rõ "do agent viết, chưa được
   platform kiểm", trong một khối code. Trong khối code, GitHub không xử lý mention, link, ảnh, HTML hay `Closes #…`.
   Hàng rào của khối luôn dài hơn mọi chuỗi backtick trong báo cáo.
4. Thiếu báo cáo, hoặc đọc lỗi, thì PR vẫn được mở và có một dòng nói là không có báo cáo.

- Lỗi ở báo cáo không bao giờ đổi kết quả của run. PR đã mở rồi thì run sau không sửa phần mô tả.
- Luật R060 ("text của PR chỉ là mã") có thêm đúng một ngoại lệ: khối báo cáo này.

**Interceptor** (D9). Runner có một danh sách những gì gateway đang áp dụng, và chỉ nhận contract khi mỗi mục trong chuỗi trùng
hoàn toàn: key, version, hash, hook, thứ tự, cách xử lý khi lỗi và timeout. Từ #122, danh sách production là các
interceptor built-in của ADR-C08 D7, cùng hằng số mà hàm cấp contract và Interceptor Service dùng. Không code production nào
báo shadow run trước #125 (ADR-C06 D4).

**Test.** `pnpm test:engine-run` chạy image engine thật trên Docker, với database và model theo kịch bản: một intent tới G5,
kill có đo thời gian, hết budget, hết giờ, engine chết, và các tấn công ở ADR-M80 mục 4.3. Cần image từ `just engine-image`, nên
chạy trên máy, không chạy trong CI, như `pnpm test:engine-image`.

## 3. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| **Nơi chạy:** engine và gate chung một sandbox, bước gate là process con | Ít việc nhất. Nhưng code của patch chạy cùng user với engine, nên đọc được virtual key và làm giả được kết quả gate |
| **Nơi chạy:** engine gọi thẳng Docker qua authz plugin | Thêm một nơi có quyền Docker. Plugin là denylist, không thay được guard của runner; bind mount cũng bị cấm |
| **Nơi chạy:** Docker trong Docker | Cần container `privileged`, bị plugin từ chối |
| **Nơi chạy:** một container bước sống suốt run, chạy lệnh bằng `exec` | `exec` bị cấm (ADR-M105); các bước để lại process và file cho nhau |
| **Chia sẻ cây code:** upload và tải archive cho từng bước | Chép cả cây ở mỗi bước, mất tính tăng dần của build cache |
| **Chia sẻ cây code:** mount thẳng `/state/change` vào container bước | File do test tạo hoặc sửa lọt vào diff khi run bị dừng giữa bước |
| **Chia sẻ cây code:** mount cả volume vào container bước | Patch sửa được cây base và hàng đợi event |
| **Image bước:** danh sách trong cấu hình của runner hoặc dự án | Đổi image làm đổi kết quả gate mà fingerprint của agent không đổi |
| **Đẩy PR:** engine push bằng `aegis-pr` | Sandbox phải có token và đường ra GitHub; push xảy ra trước khi G5 kiểm diff |
| **Event:** engine gửi thẳng tới api, hoặc ghi database | Thêm một đích mạng và một credential trong sandbox; ghi database trái ADR-C01 D3 |
| **Event:** đọc từ stdout của container | Không có xác nhận, và lẫn với log |
| **Heartbeat** thành một loại Run Event | Event không xoá được và là bằng chứng; mỗi phút một dòng không chứng minh gì |
| **Key, text** đưa vào Run Contract | Contract được ký và lưu; virtual key và text của khách hàng không được nằm ở đó |

## 4. Hệ quả

- Tốt: gap G-2 của ADR-M80 (agent đọc được virtual key) không còn với engine này.
- Tốt: quyền Docker vẫn chỉ ở runner. Mỗi bước vẫn có container riêng như ở `standalone`.
- Runner nhận thêm việc: nhận lệnh tuỳ ý từ engine và chạy trong container bị khoá. Đây là bề mặt mới,
  được ghi vào threat model.
- Một run cần RAM cho hai container cùng lúc. Giới hạn của container bước là cấu hình riêng, vì build
  Rust cần nhiều hơn 2 GiB mặc định của sandbox.
- Cache lạnh ở mỗi run, nên run đầu tiên chậm hơn `standalone`. Đo ở #125 rồi mới tính cache chung.
- Engine tối thiểu của Docker trên máy chạy runner tăng từ 25 lên 26.
- **Thiếu cho pilot:** package proxy hiện chỉ có npm. Pilot là chính repo `provex`, có code Rust, nên
  cần thêm proxy cho crates.io trước #125.
- Schema v6 ghi `interceptors` chỉ được rỗng ở dry run L0. #113 để rỗng tới khi có #122; từ #122 mọi
  contract v6 có chuỗi built-in (ADR-C08 D7).

### Việc đi kèm

Sáu dòng đầu nằm trong cùng PR với ADR này; các issue được sửa hoặc mở sau khi PR merge.

| Nơi | Thay đổi |
| --- | --- |
| ADR-C01 | Trạng thái ghi phần đã bị ADR-C05 thay; ghi chú tại D3, mục 3 và mục 5 |
| `CLAUDE.md` | Luật đổi ADR: cho phép thay một phần, khi các quyết định khác của ADR cũ vẫn đúng |
| `SPEC-platform.md` | EXE-09, UC-01 bước 5 và 6, dòng `aegis-pr`, mục Run Events: platform push và mở PR |
| ADR-M80 | Ranh giới, đầu vào và gap của cách đặt mới |
| ADR-C04 | Sửa đổi D1, D3: ở run thật, envelope và public key tới qua `start`; cách kiểm không đổi |
| ADR-M25 | Sửa đổi: volume trạng thái, container bước, API 1.45 (Docker Engine 26) |
| #117 | Thêm `gate_step_finished` và `egress_not_enforceable` vào schema. Bỏ `engine` khỏi `source` của `gate_evaluated`, `action_requested`, `action_executed`, `run_ended`. Bỏ `pr_opened`, vì không còn ai gửi. Event được kéo về |
| #118 | Kết quả gate lấy từ `gate_step_finished`; ai ghi `run_ended` |
| #113, #115, #119, #120 | Thêm phần Engine API, đường chạy bước mới của engine, `assertSafeEngineSpec`, `assertSafeStepSpec` và volume trạng thái |
| Issue mới | Schema Engine API v1 trong `contracts/`; container bước trong runner; proxy cho crates.io; bước `dependencies` đầy đủ và Sonar ở `governed` (EXE-07) |

# ADR-C03 Kiểm tra link trong Markdown bằng lychee

| Mục | Giá trị |
| --- | --- |
| Trạng thái | **Accepted** (2026-12-29) |
| Ngày | 2026-12-29 |
| Người quyết | Harry |
| Liên quan | Issue #22; ADR-C01 mục 8 (CI chung); ADR-M93 (cách ghim Gitleaks) |
| Thay thế | Không thay ADR nào |

## 1. Bối cảnh

Link tương đối và anchor hỏng trong Markdown hiện không bị ai chặn. PR #16 và #19 dựa vào script
riêng không nằm trong repo. Issue #22 cần một lệnh chạy giống nhau ở máy cá nhân và CI, phủ mọi file
`*.md`, kể cả anchor tiếng Việt có dấu, và không gọi ra mạng để kiểm link ngoài.

Đã chạy thử hai công cụ trên các file `*.md` của repo tại commit `e8cdc9f`:

| | `remark-validate-links` 13.1.0 | lychee 0.25.0 |
| --- | --- | --- |
| Kết quả trên file hiện tại | 48 cảnh báo, đều là báo sai: không nhận anchor `<a id="…">` mà handbook dùng | 0 lỗi, 940 link đạt, 223 link bỏ qua |
| Thời gian | khoảng 3 giây | dưới 0,1 giây |
| Cài đặt | npm, khoảng 170 package | một file chạy |
| License | MIT | Apache-2.0 hoặc MIT |

Với một file thử riêng, lychee báo đúng: file thiếu, ảnh thiếu, link kiểu tham chiếu, `<a href>` và
`<img src>` trong HTML, anchor sai. Anchor có dấu đúng thì đạt, bỏ dấu thì báo lỗi.

## 2. Quyết định

1. **D1 – Dùng lychee, chế độ `--offline --include-fragments=anchor-only`.** Chỉ kiểm file trong
   repo và anchor. Link ra ngoài bị bỏ qua, nên một trang web hỏng không chặn được PR.
2. **D2 – Ghim lychee 0.24.2 bằng version và SHA-256, trong một script.** Script tải bản build từ
   GitHub release và kiểm lại SHA-256 ở mỗi lần chạy, như `platform/deploy/scripts/gitleaks.sh`.
   Không dùng 0.25.0: bản này mới ra ngày 2026-12-28 và không có bản build cho Mac chip Apple.
3. **D3 – Một lệnh cho cả hai nơi: `scripts/check-links.sh`.** `just check` gọi nó qua
   `just check-links`; CI gọi đúng script đó. Danh sách file lấy từ `git ls-files`.
4. **D4 – Trong CI, chạy ở job `scan`, ở mọi PR.** Link có thể trỏ tới bất kỳ file nào, nên xoá hay
   đổi tên một file code cũng có thể làm hỏng link; lọc theo đường dẫn sẽ bỏ sót. Job `scan` đã chạy
   ở mọi PR và `ci-ok` đã phụ thuộc nó. Không thêm job vì GitHub tính tròn mỗi job lên một phút.

## 3. Phương án bị loại

| Phương án | Vì sao bị loại |
| --- | --- |
| `remark-validate-links` | Không nhận `<a id>`; phải thêm plugin hoặc đổi handbook để chiều công cụ |
| `lycheeverse/lychee-action` | Chỉ chạy trong CI, nên lệnh khác với máy cá nhân; thêm một action phải ghim |
| `brew install lychee` hoặc `cargo install` | Không ghim được version giống nhau; `cargo install` phải build lâu |
| Tự viết script Node | Phải tự làm lại parser Markdown và cách GitHub sinh anchor |
| Job CI riêng, lọc theo `**/*.md` | Bỏ sót trường hợp đổi tên hoặc xoá file được link; tốn thêm một phút mỗi PR |

## 4. Hệ quả

- Lần chạy đầu cần mạng để tải lychee; các lần sau dùng cache.
- Dependabot không cập nhật lychee. Nâng version là đổi version và các SHA-256 trong script.
- lychee tìm file trên đĩa, không tìm trong git. Link tới file bị gitignore đạt ở máy cá nhân nhưng fail
  ở CI.
- Link tới thư mục kèm anchor (`docs/#muc`) bị báo lỗi dù GitHub mở được. Viết `docs/README.md#muc`.
- Script không đọc `lychee.toml` hay `.lycheeignore` trong repo, nên không file nào tắt được kiểm tra.
- Trên macOS, tên file không phân biệt hoa thường, nên link sai hoa thường chỉ lộ ra ở CI (Linux).
- Bản 0.24.2 đã chạy trên cùng các file và cho kết quả giống 0.25.0: 940 link đạt, 0 lỗi, 223 link
  bỏ qua.

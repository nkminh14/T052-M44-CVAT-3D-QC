# Runbook trình diễn M44 trên máy QA

## Chuẩn bị trước khi trình bày

- Dùng đúng checkout nhánh `integration/m44-kitti-checker`, image `cvat/ui:m44-kitti-checker-integration-local` và Compose project `m44-ui-acceptance-20261213` đã được tạo cho buổi nghiệm thu. Không khởi động hoặc sửa stack CVAT production.
- Nếu dựng từ checkout mới, build UI bằng `docker build -f Dockerfile.ui -t cvat/ui:m44-kitti-checker-integration-local .`; cần image backend `cvat/server:v2.74.1`. Chạy `& dev/prepare_m44_qa_compose.ps1 -Project m44-ui-demo -Port 18181 -Out outputs/m44-ui-demo`, kiểm tra `docker compose -f outputs/m44-ui-demo/compose.qa.json config` rồi khởi động đúng năm service dưới đây với file config mới. Script tạo volume/network riêng và chỉ publish cổng loopback; không dùng lại Task ID #2 ở môi trường mới.
- Từ gốc repo, kiểm tra `docker compose -f outputs/m44-ui-acceptance/compose.qa.json config` rồi chạy `docker compose -f outputs/m44-ui-acceptance/compose.qa.json up -d cvat_server cvat_ui traefik cvat_worker_import cvat_worker_chunks`. Chỉ mở `http://127.0.0.1:18180` ở máy này. Nếu chuyển máy, phải tạo lại Compose config với project/volume/cổng QA riêng; file config cục bộ trong `outputs/` không được push.
- Dữ liệu KITTI gốc: `C:/Users/ad/Desktop/VinAI/6. Dataset/KITTI/object/` (ba ZIP image_2, label_2, calib). Fixture cục bộ: `outputs/m44-ui-acceptance/fixture/task-images.zip`, `kitti-source.zip`, `controlled-shift-source.zip`. Để tái tạo ở máy có KITTI gốc, chạy [script chuẩn bị](../../dev/prepare_m44_acceptance_fixture.py) với `--dataset` và `--out` mới; kiểm hash trong `fixture-manifest.json`.
- Mở **Task #2** tại `http://127.0.0.1:18180/tasks/2`. Task có 8 frame thật và 3 Job: #1 (0–2), #2 (3–5), #3 (6–7). Đăng nhập tài khoản QA `m44_qa`; mật khẩu chỉ lưu trong file cục bộ `outputs/m44-ui-acceptance/qa-password.txt`, không nằm trong repo hoặc slide. Không dùng tài khoản production.
- Mở tab Job #2 trước để xác nhận `003001.png` ở index 4 và ảnh hiện bình thường. Đóng tab Job trước khi bắt đầu demo.

## Checklist 2 phút trước demo

- [ ] `docker compose ... ps` cho thấy server, UI, DB, Redis, Traefik, worker import/chunks đều `running`.
- [ ] `http://127.0.0.1:18180/api/server/about` trả HTTP 200.
- [ ] Task #2 hiển thị nút **M44 · QC KITTI Object**.
- [ ] Hai ZIP tham chiếu và ZIP dịch X có trong thư mục fixture; hash khớp manifest.
- [ ] Màn hình có độ phân giải đủ để modal 1050 px đọc được; tắt thông báo nổi không liên quan.
- [ ] Không còn tab QA cũ ở trạng thái lọc/error; reload Task trước khi bắt đầu.

## Trình tự 8–10 phút và kết quả kỳ vọng

1. **Nguồn và Task (1 phút).** Mở Task #2, bấm nút M44. Chỉ rõ 8 ảnh `image_2` gốc đã tạo Task; ZIP trong panel chỉ cung cấp `label_2` và `calib`. Chọn `kitti-source.zip`; UI báo `8 mã frame · 8 label_2 · 8 calib`.
2. **Quét (1,5 phút).** Để trống mã frame, nhập `0.85` như ngưỡng demo, bấm **Quét lô ảnh**. Kỳ vọng `8/8 frame đã đo · 0 FLAG · 21 REVIEW · 13 PASS`. Không gọi 0,85 là ngưỡng production.
3. **Visual (1,5 phút).** Tab **Đạt ngưỡng**, lọc `000008`, quét lại và chọn `K6`. Kỳ vọng IoU `0.971`, lệch biên `0.5 px`, ảnh thật 1242×375; xanh lá bbox, xanh dương 12 cạnh, cam nét đứt envelope. `K6` là dòng 6 của file nhãn gốc.
4. **Điều hướng (1 phút).** Lọc `003001`, quét, tab PASS, chọn `K3`, bấm **Mở frame trong job**. Tab mới là Job #2, thanh frame hiển thị `003001.png` và index `4`. Một ca thứ hai: `006000/K1` → Job #3, index 7.
5. **Lỗi tiêm có đáp án (1,5 phút).** Trở lại Task, nạp `controlled-shift-source.zip`, lọc `000008`, quét. Kỳ vọng `1 FLAG`; `K6` IoU `0.334`, lệch biên `18.5 px`. Ảnh/bbox/calib gốc không đổi, chỉ vị trí camera X ở **bản sao** tăng 1 m.
6. **An toàn và hạn chế (1 phút).** Nạp `outputs/m44-ui-acceptance/security/traversal.zip`. Panel phải báo đường dẫn không hợp lệ và vẫn giữ `1 FLAG` từ bước trước. Giải thích QC không ghi annotation; natural recall và sai số reprojection vật lý vẫn `N/A`.

Xem [kịch bản chi tiết](./M44_demo_scenarios.md) và [báo cáo nghiệm thu](../m44-kitti-object-acceptance.md) để chuẩn bị câu hỏi mentor.

## Khi demo lỗi

1. Đọc [troubleshooting](./troubleshooting.md). Không xóa volume hoặc dùng `docker compose down -v`.
2. Nếu UI cũ còn cache, hard reload Task; xác nhận image ID của `cvat_ui` đúng bản build cục bộ. Nếu chỉ UI lỗi, `docker compose -f outputs/m44-ui-acceptance/compose.qa.json up -d --no-deps --force-recreate cvat_ui` chỉ khởi động lại UI QA.
3. Nếu Task #2 hoặc fixture không còn, tạo Task QA mới từ `task-images.zip` với label `Car`, segment size `3`; ghi **Task/Job IDs mới theo API** trước khi cập nhật slide/runbook. Không giả định ID vẫn là #2 trên máy khác.
4. Nếu browser chưa đăng nhập, dùng tài khoản QA và file mật khẩu cục bộ. Không đưa mật khẩu vào log/slide/Git.

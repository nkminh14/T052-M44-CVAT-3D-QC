# Hướng dẫn sử dụng M44 KITTI Object QC

## Chức năng và điều kiện đầu vào

Nút **M44 · QC KITTI Object** nằm ở trang **Task** của CVAT. Panel dùng cặp bbox 2D và cuboid 3D từ **cùng một dòng `Car`** trong KITTI Object `label_2`. Nó không chấm cuboid người dùng đang sửa trong Job 3D; luồng đó là **Kiểm tra M44** riêng của nhóm T052.

Task cần ảnh camera trái thật (`image_2`) với tên file sáu chữ số, ví dụ `000008.png`. Chọn cùng lúc ZIP `data_object_label_2.zip` và `data_object_calib.zip`, hoặc một ZIP nhỏ có `training/label_2/<frame>.txt` và `training/calib/<frame>.txt` cho cùng ID. Có thể chọn thư mục chứa `label_2/` và `calib/`. **Đừng dùng Upload annotations của CVAT** để nạp các ZIP tham chiếu này; chọn trong panel M44.

## Quy trình

1. Mở Task QA/được phép thử, xác nhận tên frame trong Task khớp `label_2` và `calib` theo stem. Bấm **M44 · QC KITTI Object**.
2. Nạp ZIP hoặc thư mục. Panel phải hiển thị số mã frame, file label và calib. Nếu thiếu một loại nguồn, sửa file và nạp lại; lần nạp lỗi không xóa kết quả trước đó.
3. Để trống **Mã frame KITTI** để quét toàn Task, hoặc nhập ID cách nhau bằng dấu phẩy/khoảng trắng. Nhập ngưỡng IoU cho **lần demo/đánh giá**. Không có ngưỡng triển khai mặc định được phê duyệt; `0,85` trong runbook chỉ là ngưỡng minh họa lịch sử.
4. Bấm **Quét lô ảnh**. Đọc số frame đã đo và bảng lỗi frame. Một frame không có Car vẫn tính là đã đọc nhưng tạo 0 dòng object. Frame thiếu nguồn, ID trùng hoặc không có ảnh camera không được coi là đã đo.
5. Xem các tab **Cảnh báo theo ưu tiên**, **Chưa đủ căn cứ** và **Đạt ngưỡng**. Chọn **Xem cặp** để xem ảnh thật: xanh lá là bbox KITTI, xanh dương là 12 cạnh cuboid chiếu, cam nét đứt là envelope. Bảng thông số là H/W/L, bottom-center camera, rotation_y, IoU và trung bình lệch bốn biên.
6. Bấm **Mở frame trong job**. Một tab Job mới hiện đúng filename, job và index CVAT. `K<n>` là dòng nhãn gốc 1-based, không phải ID CVAT. QC không tự sửa hay lưu annotation.

## Diễn giải kết quả

- **PASS:** cặp đủ điều kiện và IoU không dưới ngưỡng. PASS chỉ cho biết không phát hiện xung đột envelope 2D; không chứng minh hình học 3D đúng.
- **FLAG:** cặp đủ điều kiện nhưng IoU dưới ngưỡng. Đây là ứng viên để người duyệt xem, không phải lỗi tự nhiên đã được xác nhận.
- **REVIEW:** nhãn bị che/cắt biên, hình học không hợp lệ hoặc score không đủ điều kiện. Một số REVIEW vẫn có IoU để tham khảo nhưng không được gán verdict nhị phân.
- Sai số tái chiếu **điểm vật lý độc lập** là `N/A` khi chưa có điểm LiDAR–pixel được xác nhận là cùng một đặc trưng vật lý. Lệch bốn biên bbox không phải metric đó.

## Cài đặt và kiểm tra từ mã nguồn

Từ gốc repository CVAT này, build image UI: `docker build -f Dockerfile.ui -t cvat/ui:m44-kitti-checker-integration-local .`. Chỉ chạy image đó trong Compose project **QA riêng** với volume và port loopback riêng; xem [runbook local](./demo/M44_demo_runbook.md). Backend CVAT v2.74.1 không cần migration cho panel client-side này. Không dùng image QA để thay production.

Sau khi có Node LTS, chạy `node dev/verify_m44_kitti_task_qc.mjs` và `node dev/verify_m44_parity.mjs`. Khi có dataset KITTI thật, chạy [script fixture](../dev/prepare_m44_acceptance_fixture.py), [Python baseline](../dev/m44_python_baseline.py), [TypeScript parity](../dev/verify_m44_python_ts_parity.mjs) và [browser acceptance](../dev/run_m44_browser_acceptance.py). Scripts không đưa ảnh KITTI hay mật khẩu lên Git.

Xem [nghiệm thu](./m44-kitti-object-acceptance.md) và [troubleshooting](./demo/troubleshooting.md) trước buổi demo.

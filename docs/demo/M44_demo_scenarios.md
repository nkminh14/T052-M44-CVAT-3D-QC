# Kịch bản demo M44

**Thông điệp:** CVAT hiển thị trực tiếp kết quả đối chiếu bbox 2D với cuboid 3D của KITTI Object, giúp người duyệt tìm cặp cần xem và mở đúng frame. Demo này không kết luận mọi lỗi 3D đều được phát hiện.

## Bản chính 8–10 phút

| Thời gian | Cảnh | Thao tác thật | Kỳ vọng và lời nói chính |
| --- | --- | --- | --- |
| 0:00–1:00 | Bài toán | Chỉ ảnh `000008` và một cuboid | Sai X/kích thước/yaw có thể làm bao chiếu lệch bbox, nhưng yaw 180° có thể vẫn cho bao gần giống. |
| 1:00–2:00 | Nguồn | Mở Task #2, nút M44; nạp `kitti-source.zip` | UI báo 8 frame, 8 `label_2`, 8 `calib`. ZIP là nguồn tham chiếu, không phải annotation import. |
| 2:00–3:30 | Quét | Nhập ngưỡng **minh họa** 0,85 và quét toàn Task | 8/8 frame, 34 Car: 13 PASS, 21 REVIEW, 0 FLAG. Không có Car ở `004002`. |
| 3:30–5:00 | Visual | Tab PASS, chọn `000008/K6` | Ảnh thật, bbox xanh lá, khung 3D xanh dương, envelope cam; IoU 0,971. `REVIEW` khác `FLAG`. |
| 5:00–6:00 | Điều hướng | Chọn `003001/K3`, bấm **Mở frame trong job** | Job #2, index 4, filename `003001.png` dù ZIP ảnh ghi ngược thứ tự và ID KITTI khác index CVAT. |
| 6:00–7:30 | Lỗi có kiểm soát | Nạp `controlled-shift-source.zip`, lọc `000008`, quét | Cùng ảnh/bbox/calib, chỉ X của K6 thêm 1 m: FLAG, IoU 0,334. Đây là lỗi tiêm vào bản sao. |
| 7:30–8:30 | An toàn | Nạp `traversal.zip` | UI từ chối đường dẫn, giữ kết quả cũ và không sửa annotation QA. |
| 8:30–10:00 | Giới hạn | Chỉ slide kết quả synthetic và hạn chế | Natural recall N/A, reprojection theo landmark N/A, threshold production null; hai workflow KITTI Object và cuboid CVAT tách riêng. |

## Bản rút gọn 3–5 phút

1. Mở Task #2 và nạp ZIP nguồn: 8/8 file ghép theo frame ID.
2. Quét ở 0,85, chọn `000008/K6`, giải thích overlay và IoU 0,971.
3. Mở `003001/K3` trong Job #2/index 4, kiểm tra filename.
4. Nạp ZIP dịch X +1 m, quan sát K6 thành FLAG IoU 0,334; nhấn mạnh chỉ là lỗi nhân tạo.
5. Nêu ba giới hạn: natural recall, landmark reprojection, ngưỡng triển khai.

## Ba kịch bản có thể chạy lại độc lập

- **S1: Cặp KITTI gốc.** `000008/K6` trong source ZIP, ngưỡng 0,85 → PASS, IoU 0,971.
- **S2: Dịch X có kiểm soát.** Cùng frame/ảnh, source ZIP bản sao → FLAG, IoU 0,334; chỉ có một trường 3D đổi.
- **S3: Mapping khác thứ tự.** `003001/K3` ở index 4 → Job #2; `006000/K1` ở index 7 → Job #3. ZIP ảnh ghi ngược thứ tự, CVAT metadata sắp xếp lại.

Số liệu `25,34%`/`51,72%` recall và `0%`/`51,72%` clean FPR thuộc **synthetic research benchmark** của Python checker, không phải kết quả của Task #2. Không gộp vào 34 dòng UI.

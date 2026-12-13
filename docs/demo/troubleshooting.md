# Troubleshooting M44 QA

| Hiện tượng | Kiểm tra | Cách khắc phục an toàn |
| --- | --- | --- |
| Trang QA trả 502 | `docker compose -f outputs/m44-ui-acceptance/compose.qa.json ps`, log `cvat_server` | Chờ migration/startup trong project QA. Không tác động stack khác. |
| Nút M44 vắng mặt | Image `cvat_ui` và Task dimension/mode | Dùng image build của nhánh này, reload trang Task annotation 2D/3D, không dùng Task audio. |
| ZIP báo thiếu nguồn | Cấu trúc `training/label_2/<id>.txt` và `training/calib/<id>.txt` | Chọn đồng thời hai archive KITTI đúng loại hoặc `kitti-source.zip`. Đừng nạp bằng Upload annotations. |
| 0 object hoặc REVIEW nhiều | Xem frame filter, quality flags `occluded`/`truncated` và lý do từng dòng | Frame `004002` có 0 Car; 21 REVIEW trong fixture gốc là trạng thái cần xem, không phải 21 lỗi. |
| Sai frame sau điều hướng | So href, metadata filename và job start/stop | Mã KITTI sáu số khác index CVAT; Task #2 dùng Job #1:0–2, #2:3–5, #3:6–7. Không suy index từ thứ tự ZIP. |
| Overlay không hiện | Xem ảnh frame và lỗi canvas/contextImage | Chỉ dùng frame có ảnh `image_2` cùng ID. Cuboid KITTI trong hệ camera dùng `P2` trực tiếp. |
| ZIP bị từ chối vì quá lớn | Giới hạn 64 MiB/ZIP, 1 MiB/text entry, 20.000 entries | Tạo ZIP subset 5–10 frame bằng script fixture; không tắt giới hạn để nạp archive không đáng tin. |
| Browser hiện 404 user-agreements/503 Lambda | Log browser và API Task | Hai endpoint tùy chọn không phải M44. Chỉ xem là blocker nếu Task/Job/M44 không tải được. |
| Demo cần khôi phục | File ZIP nguồn và task QA | Reload Task, nạp lại ZIP và quét. Chức năng không lưu QC server-side, không xóa/sửa annotation. |

Không chạy `down -v`, không xóa volume hoặc migration production để sửa demo. Nếu lỗi không khôi phục nhanh, trình bày ảnh chụp **nghiệm thu thật** trong `outputs/m44-ui-acceptance/evidence/headless/` và nêu rõ đây là bằng chứng lịch sử của lần chạy QA, không phải live demo.

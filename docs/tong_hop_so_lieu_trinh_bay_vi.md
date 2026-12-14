# Tổng hợp số liệu M44 để trình bày

*Cập nhật theo bộ báo cáo nghiên cứu ngày 12/12/2026. Phạm vi: kiểm tra tính nhất quán bbox 2D – cuboid 3D cho lớp `Car` trên KITTI Object.*

## Thông điệp chính

M44 đã được chạy trên **50 frame có cuboid do người gán** và được đánh giá có kiểm soát trên **benchmark synthetic 40 frame** cùng **holdout 20 frame mới**. Bộ benchmark gốc có **9.112/9.112 mẫu được audit độc lập**; trên holdout, cấu hình nghiên cứu IoU `0,96` phát hiện **2.375/6.666 lỗi synthetic (35,63%)**, với **0/101 báo nhầm quan sát được** trên Car sạch. Phần mềm vượt qua **118/118 bài kiểm thử**. Các số liệu này hỗ trợ một **demo/pilot có giới hạn** và một **benchmark synthetic có thể tái lập**; chưa chứng minh hiệu quả phát hiện lỗi annotation tự nhiên hay mức sẵn sàng triển khai production.

> **Phân biệt ba tập dữ liệu:** 50 frame A/B/C là lô cuboid **do người gán** để chạy QC thực tế; 40 frame là benchmark **lỗi tạo có kiểm soát**; 20 frame là **holdout synthetic mới**. Không cộng ba con số thành một cỡ mẫu duy nhất vì mục đích và mẫu số đánh giá khác nhau.

## 1. QC trên 50 frame có nhãn người gán — lô A/B/C

| Chỉ số | Lô A | Lô B | Lô C | Tổng |
| --- | ---: | ---: | ---: | ---: |
| Frame đã quét | 20/20 | 20/20 | 10/10 | **50/50** |
| Cuboid `Car` do người gán | 103 | 113 | 50 | **266** |
| Bbox `Car` KITTI để đối chiếu | 77 | 76 | 21 | **174** |
| Cặp bbox–cuboid được ghép và chấm điểm | 47 | 48 | 15 | **110** |
| Đạt quy tắc QC của panel / cảnh báo | 45 / 2 | 47 / 1 | 15 / 0 | **107 / 3** |
| Cuboid ngoài ảnh camera trái | 52 | 61 | 35 | **148** |
| Cuboid chưa xác định được xe | 4 | 4 | 0 | **8** |
| Bbox chưa có cặp ghép xác nhận | 30 | 28 | 6 | **64** |

Panel dùng quy tắc vận hành **IoU ≥ 0,60** và sai lệch tâm 2D **≤ 20% đường chéo bbox** cho cặp đã ghép. Ba cảnh báo là ca ưu tiên duyệt, **chưa phải ba lỗi thật được xác nhận**. Tương tự, 107 cặp “đạt” chưa phải 107 nhãn đã được chứng nhận đúng; 148 cuboid ngoài ảnh và 64 bbox chưa ghép không tự chứng minh nhãn sai hoặc bị thiếu. [Nguồn: kết quả A/B/C và quy tắc QC](cvat-integration.md#bổ-sung-lô-b--kết-quả-tổng-hợp-abc).

Một lượt kết luận do chủ dự án xác nhận đã có đủ **110/110 cặp**: **83 khớp, 12 lệch rõ, 15 chưa đủ căn cứ**. Đây là một lượt duyệt, chưa phải ground truth đã được hai người đánh giá độc lập và phân xử. Lượt AI xem mù điểm trên 110 ảnh cho **18 khớp, 3 lệch, 89 chưa chắc**; mức trùng giữa chủ dự án và AI là **32/110**, Cohen’s κ **0,0709**. Kết quả phân xử AI vẫn để **91/110 ca chưa chắc**. Vì vậy **precision, recall và F1 chính thức trên lỗi tự nhiên vẫn N/A**. [Nguồn: báo cáo duyệt tự nhiên](WP3_natural_review_report.md).

## 2. Benchmark lỗi synthetic trên ảnh KITTI thật

| Thành phần | Số liệu |
| --- | ---: |
| Frame được chọn | **40** (24 train, 8 validation, 8 test) |
| Car sạch làm điểm gốc | **136** |
| Biến thể lỗi được tạo | **8.976** |
| Tổng số mẫu | **9.112** |
| Thao tác được audit độc lập | **9.112/9.112** |
| Bài kiểm thử phần mềm và contract | **118/118 đạt** |

Trên **test cố định** gồm **29 Car sạch + 1.914 biến thể lỗi**:

| Ngưỡng IoU | Lỗi synthetic được phát hiện | Recall | Báo nhầm trên Car sạch | Mẫu `REVIEW` |
| ---: | ---: | ---: | ---: | ---: |
| `0,85` — mốc so sánh | 485/1.914 | **25,34%** | **0/29** | 938/1.943 |
| `0,99` — điểm chọn theo F1 validation | 990/1.914 | **51,72%** | **15/29** | 938/1.943 |

Ngưỡng `0,99` bắt được nhiều lỗi tạo hơn nhưng báo nhầm **15/15 Car sạch đủ điều kiện chấm** trong test. Đây là một đánh đổi bất lợi, **không phải ngưỡng được khuyến nghị triển khai**. Mỗi Car gốc có 66 biến thể lỗi liên quan với nhau; precision/F1 trên tỷ lệ lỗi nhân tạo này không đại diện cho môi trường vận hành. [Nguồn: báo cáo đánh giá](final_report.md), [audit khoa học](../outputs/research_final/final_scientific_audit.json).

## 3. Holdout mới: kiểm tra khả năng lặp lại ngoài tập ban đầu

Policy được chọn bằng validation trước, rồi chấm **một lần** trên **20 frame KITTI chưa dùng trong benchmark 40 frame**: **101 Car sạch**, **6.666 biến thể lỗi**, tổng **6.767 mẫu**. Các biến thể đã được replay **6.666/6.666** và nguồn KITTI được kiểm tra hash. [Nguồn: báo cáo WP5](WP5_threshold_report.md), [kết quả máy đọc được](../outputs/wp5_threshold/holdout_results.json).

| Kịch bản IoU | Lỗi được phát hiện | Recall synthetic | Báo nhầm trên 101 Car sạch | `REVIEW` |
| ---: | ---: | ---: | ---: | ---: |
| `0,85` — mốc so sánh | 1.274/6.666 | **19,11%** | **0/101** | 4.087/6.767 |
| `0,96` — kịch bản báo nhầm thấp | 2.375/6.666 | **35,63%** | **0/101** | 4.087/6.767 |
| `0,97` — kịch bản nới ngưỡng | 2.522/6.666 | **37,83%** | **4/101** | 4.087/6.767 |
| `0,99` — đối chứng F1 | 2.640/6.666 | **39,60%** | **40/101** | 4.087/6.767 |

Trên cùng holdout, chuyển từ `0,85` sang `0,96` tăng recall **16,52 điểm phần trăm**, với **0/101 báo nhầm quan sát được** ở cả hai điểm. Tuy nhiên `REVIEW` chiếm **60,40%** tổng mẫu và không giảm theo ngưỡng. Quan sát 0/101 không bảo đảm tỷ lệ báo nhầm bằng 0 trong thực tế. Các ngưỡng trên là **kịch bản nghiên cứu**, còn ngưỡng triển khai vẫn là `null`.

## 4. Tích hợp CVAT và kiểm tra vận hành

- Trong QA cô lập, một lần chạy với **1 frame KITTI thật và 268 mẫu QC** đã lưu vào backend và hiển thị lại sau khi tải lại toàn bộ UI. Kiểm tra xung đột phiên bản với **hai tài khoản QA khác nhau** trả **HTTP 409** cho thao tác ghi từ phiên cũ; QC không sửa annotation nguồn. [Nguồn: nghiệm thu CVAT](cvat_acceptance_report.md).
- Ba vòng audit ngoại tuyến đều replay **9.112/9.112 mẫu**. Hai vòng có đo thời gian hoàn tất trong **62,287 giây** và **53,356 giây** (tương ứng **146,3** và **170,8 mẫu/giây**). Đây là thời gian **toàn bộ audit ngoại tuyến**, không phải thông lượng CVAT. [Nguồn: checkpoint hiệu năng](cvat_scale_test_report.md).
- Chưa có phép thử tải CVAT mới ở các mức 100–9.112 mẫu, chưa đo đồng thời 1–10 người dùng, độ trễ UI/API hay phục hồi DB ở quy mô mục tiêu. Các chỉ số CVAT scale là **N/A**. [Nguồn: WP6](WP6_cvat_scale_report.md).

## 5. Giới hạn cần nêu khi trình bày

1. `FLAG` nghĩa là **cần người kiểm tra**, không phải kết luận nhãn sai; `REVIEW` nghĩa là **chưa thể chấm tự động**.
2. Chưa có **precision/recall trên lỗi annotation tự nhiên đã được con người xác nhận độc lập**. Một lượt duyệt 110 ca và các lượt AI không thay thế hai lượt duyệt mù của con người cùng phân xử.
3. Đã tạo **210 điểm ảnh ứng viên** và **162 điểm LiDAR ứng viên**, nhưng chưa ghép được cặp cùng điểm vật lý. Sai số reprojection thực nghiệm Mean/Median/P95 vẫn **N/A**. [Nguồn: WP4](WP4_reprojection_report.md).
4. Kiểm tra hình bao 2D không xác nhận toàn bộ hình học 3D, nhất là độ sâu, che khuất và hướng xe gần đối xứng 180°. Chưa có ngưỡng production được phê duyệt. [Nguồn: giới hạn nghiên cứu](research_limitations.md).

## Đoạn nói gợi ý (khoảng một phút)

> “Chúng tôi đã đưa M44 vào luồng QC trên 50 frame có nhãn 3D do người gán, gồm 266 cuboid Car. Hệ thống ghép và chấm 110 cặp bbox–cuboid, đưa ra ba cảnh báo để người duyệt ưu tiên kiểm tra, đồng thời tách rõ các ca ngoài ảnh hoặc chưa ghép được. Để đo có kiểm soát, chúng tôi tạo benchmark trên ảnh KITTI thật với 9.112 mẫu, được audit độc lập toàn bộ. Trên 20 frame mới chưa dùng để chọn ngưỡng, kịch bản IoU 0,96 phát hiện 35,63% lỗi synthetic và không báo nhầm trong 101 Car sạch được quan sát. Bộ phần mềm vượt qua 118 bài kiểm thử. Đây là bằng chứng vững cho demo/pilot và benchmark có thể tái lập; bước tiếp theo là xác nhận lỗi tự nhiên bằng người duyệt độc lập và đo tải CVAT trước khi quyết định ngưỡng triển khai.”

## Nguồn đối chiếu chính *(nằm trong gói báo cáo & dữ liệu lưu ngoài repo)*

- `cvat-integration.md` — QC nhãn người gán A/B/C (50 frame)
- `WP3_natural_review_report.md` — Đánh giá 110 ca tự nhiên
- `final_report.md` — Báo cáo benchmark gốc (40 frame / 9.112 mẫu)
- `WP5_threshold_report.md` — Holdout 20 frame và đánh đổi ngưỡng
- `cvat_acceptance_report.md` — Nghiệm thu tích hợp CVAT
- `final_scientific_audit.json` — Audit khoa học tự động

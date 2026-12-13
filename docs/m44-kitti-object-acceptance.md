# Nghiệm thu M44 KITTI Object QC trên CVAT QA

**Ngày:** 13/12/2026 (Asia/Bangkok). **Phạm vi:** Task QA 2D, ảnh KITTI Object thật, frontend của nhánh `integration/m44-kitti-checker`. Không triển khai lên CVAT production.

## Môi trường và nguồn dữ liệu

- Compose project `m44-ui-acceptance-20261213`, chỉ công bố `127.0.0.1:18180`. Database, network và volume có tiền tố riêng của project; các stack CVAT cũ không bị khởi động hoặc xóa.
- UI image `cvat/ui:m44-kitti-checker-integration-local`; backend `cvat/server:v2.74.1`.
- Task QA **#2**, Job **#1** (index 0–2), **#2** (3–5), **#3** (6–7). Một bbox Car QA ở frame 0 được tạo trước phép đo bất biến annotation. Đây là annotation của task thử, không phải file nhãn KITTI nguồn.
- [Script tạo fixture](../dev/prepare_m44_acceptance_fixture.py) đọc byte từ ZIP KITTI Object gốc; 8 frame: `000008`, `000105`, `001000`, `002000`, `003001`, `004002`, `005000`, `006000`. `004002` không có Car. ZIP ảnh được ghi theo thứ tự ngược; CVAT sắp xếp theo tên. Manifest cục bộ `outputs/m44-ui-acceptance/fixture/fixture-manifest.json` ghi hash SHA-256 từng image/label/calib và từng ZIP. Media chỉ ở `outputs/`, bị Git ignore.
- `kitti-source.zip` chứa 8 `label_2` và 8 `calib` cùng frame ID. `controlled-shift-source.zip` chỉ sửa bản sao camera X của `000008/K6` thêm 1 m, không sửa ảnh, bbox hay calib gốc.

## Kết quả trên browser thật

Các ảnh dưới đây chỉ ở `outputs/m44-ui-acceptance/evidence/headless/` trên máy QA, không push lên Git vì chứa media KITTI thật.

| Gate | Kết quả | Bằng chứng |
| --- | --- | --- |
| Task entry | PASS | Nút `M44 · QC KITTI Object` và dialog mở trên Task #2; ảnh `01-task-entry.png` |
| Nạp ZIP | PASS | UI hiển thị 8 frame, 8 label, 8 calib; parser đã kiểm riêng từng nguồn theo frame ID; ảnh `03-after-upload.png` |
| Quét toàn Task | PASS | 8/8 frame, 34 Car: 0 FLAG, 21 REVIEW, 13 PASS ở **ngưỡng minh họa** 0,85; ảnh `04-scan-results.png` |
| Object mapping | PASS | `K<n>` là số dòng Car 1-based trong chính file `label_2` của frame đó. Đối chiếu 34/34 dòng với Python, không ghép lại bằng IoU. |
| Visualization | PASS | Ảnh camera thật, bbox xanh lá, 12 cạnh 3D xanh dương, envelope cam nét đứt; `000008/K6` IoU 0,971 và lệch biên 0,5 px; ảnh `05-real-camera-visualization.png` |
| Điều hướng Job/frame | PASS | `000008/K6` → Job #1/index 0; `000105/K2` → #1/index 1; `003001/K3` → #2/index 4; `006000/K1` → #3/index 7. Sau khi CVAT route bỏ query `?frame=`, browser vẫn hiện đúng filename và index trên Job; ảnh `06-open-job-2-frame-4.png`. |
| Lỗi có kiểm soát | PASS | Bản sao `000008/K6` X +1 m thành FLAG, IoU 0,334 và lệch biên 18,5 px; ảnh `07-controlled-shift-visualization.png`. Đây là lỗi nhân tạo trên ảnh thật, không phải lỗi tự nhiên. |
| Error handling | PASS | ZIP hỏng, thiếu nguồn, tên sai, nhãn sai, H/W/L không dương, calib thiếu P2, frame không thuộc Task và frame không có Car đều không tạo score giả; upload lỗi không xóa nguồn/kết quả cũ; ảnh `08-zip-error-retains-data.png`. |
| ZIP security | PASS | Từ chối path traversal, đường dẫn tuyệt đối, entry trùng, mục >1 MiB và ZIP hỏng. Không giải nén ra filesystem; parser còn giới hạn ZIP 64 MiB và tổng text 64 MiB. [Bộ ca kiểm](../dev/verify_m44_zip_security.mjs) nhận đúng 7.481 frame từ hai archive KITTI chính thức. |
| Annotation bất biến | PASS | Task có 1 bbox QA. SHA-256 canonical JSON trước/sau: `246e58a469b1376853d5ac2482645230dbe3e5561d0fa856b2ab39faf969c5cd`. ZIP nguồn giữ nguyên hash manifest. |
| Python parity | PASS | 34/34 object trên 8 frame, 8 điểm chiếu, envelope, bbox cắt, IoU, lệch biên và status khớp trong sai số tuyệt đối `1e-8`; báo cáo local `outputs/m44-ui-acceptance/evidence/python-ts-parity.json`. |
| Browser regression | PASS trong phạm vi Task/Job QA | Job #1–#3 đều mở và hiển thị ảnh. Không có `pageerror` JavaScript. Không suy rộng thành kiểm thử toàn CVAT. |

Browser ghi một HTTP 401 trước đăng nhập, 404 ở `/api/user-agreements` và 503 của dịch vụ Lambda tùy chọn. Không thấy lỗi mạng trong endpoint M44 (tính toán chạy client-side). Log `browser-events.json` và kết quả `browser-acceptance.json` nằm trong thư mục evidence cục bộ, không đưa vào Git.

## Phép đối chiếu toán học

KITTI `label_2` cung cấp `(h,w,l)`, tâm **đáy** trong hệ camera và `rotation_y`. Cả [Python release](https://github.com/xanhhangreal/kitti-2d-3d-consistency-checker/blob/eda0dc4af1d23c8cdb0cf6e4d3ba1f254dbbae0d/kitti_checker/projection.py) và [TypeScript](../cvat-ui/src/utils/m44-kitti-task-qc.ts) dựng tám đỉnh, xoay quanh Y, cộng location, chiếu **trực tiếp bằng P2**. Bao `min/max` và bbox 2D được cắt về `[0,w-1]×[0,h-1]`, sau đó tính IoU diện tích liên tục, không cộng 1 pixel. `REVIEW` dành cho che/cắt biên hoặc hình học không đủ điều kiện; `FLAG` khi eligible và IoU dưới ngưỡng người dùng nhập. Trong workflow cuboid LiDAR-native riêng, phép biến đổi là `Tr_velo_to_cam → R0_rect → P2`; không áp dụng hai ma trận extrinsic cho nhãn camera-space lần nữa.

## Kiểm thử và giới hạn

- [Script browser](../dev/run_m44_browser_acceptance.py): 15 gate PASS với Chrome headless, chụp ảnh thật từ phiên QA. [Script parity](../dev/verify_m44_python_ts_parity.mjs) và [script baseline](../dev/m44_python_baseline.py) tạo so sánh chính xác.
- Python checker: 118/118 `pytest` pass khi đặt `M44_CANDIDATE` và `KITTI_OBJECT_ROOT` tới repo/dataset thật. Hai bộ Node M44 parity và KITTI smoke đã PASS. UI Docker build PASS (Webpack có cảnh báo kích thước bundle, không có lỗi compile); TypeScript type-check PASS.
- Lint gốc `yarn lint` hiện bị chặn **trước khi xét file** vì repository cài ESLint 10 nhưng chỉ có `.eslintrc`; thử ESLint 8 lại vướng `plugin:security/recommended` thế hệ mới không tương thích. Một lần lint **tập trung** trên năm file TypeScript liên quan bằng ESLint 10 với flat config QA tối thiểu đạt 0 lỗi (hai warning `eslint-disable` không dùng trong config rút gọn). Không ghi gate lint toàn repo là PASS; không đổi cấu hình lint toàn CVAT chỉ để che lỗi tooling có sẵn.
- Natural Mismatch Recall, sai số tái chiếu theo điểm vật lý độc lập, ngưỡng production và tải đồng thời CVAT vẫn chưa được xác nhận. Kết quả synthetic của Python không phải metric đo trực tiếp bởi panel mới. Báo cáo nghiên cứu chi tiết có ở worktree local `research-paper/docs/M44_autonomous_completion_report.md`.

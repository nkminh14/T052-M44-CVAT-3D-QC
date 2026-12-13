# M44 KITTI Object Checker — báo cáo bàn giao UI

**Ngày:** 13/12/2026 (Asia/Bangkok). **Trạng thái:** UI functional acceptance **PASS** trên QA; push trực tiếp vào repo đích **BLOCKED (GitHub 403)**; nhánh trên fork và PR nháp đã tạo. **Không** tuyên bố production-ready hay Research Evaluation Complete.

## A. Implementation

Commit tính năng `ea59a67dd5f546adbf416e8af9be13a8d20a2914` bổ sung [Task panel](../cvat-ui/src/components/task-page/m44-kitti-task-qc.tsx), [lõi KITTI Object](../cvat-ui/src/utils/m44-kitti-task-qc.ts), bảo vệ [ZIP parser](../cvat-ui/src/utils/m44-zip.ts) và nút ở [Task page](../cvat-ui/src/components/task-page/task-page.tsx). Panel đọc `label_2`/`calib` từ browser, ghép bằng stem frame sáu số, lấy bbox và cuboid từ **cùng dòng Car**, chiếu P2 trong hệ camera, tính IoU/lệch bốn biên, rồi hiển thị PASS/FLAG/REVIEW và link Job/frame. Không có API ghi annotation hoặc migration mới. Job 3D QC và live projection của T052 vẫn là workflow khác.

Hai sửa nhỏ cho code có sẵn giúp type-check sạch: tên hằng số trong canvas 3D và khai báo/trả trường `gate` đã được UI dùng. Script trong [dev/](../dev/) tạo fixture KITTI thật, kiểm parity Python–TypeScript, thử ZIP độc hại và chạy browser acceptance. Tài liệu gồm [user guide](./m44-kitti-object-user-guide.md), [acceptance chi tiết](./m44-kitti-object-acceptance.md), [runbook](./demo/M44_demo_runbook.md), [kịch bản demo](./demo/M44_demo_scenarios.md) và [troubleshooting](./demo/troubleshooting.md). `LICENSE` và thông tin nguồn CVAT không thay đổi.

## B. UI Acceptance

QA stack: Compose project `m44-ui-acceptance-20261213`, chỉ mở cổng loopback `127.0.0.1:18180`, có DB/network/volume riêng. Task #2 tạo từ tám ảnh KITTI Object thật và chia thành ba Job. Mọi screenshot/log máy đọc được nằm cục bộ ở `outputs/m44-ui-acceptance/evidence/headless/`; không push media lên Git.

| Gate | Kết quả | Dữ kiện xác minh |
| --- | --- | --- |
| Task entry | PASS | Nút và dialog xuất hiện ở Task #2. |
| KITTI ZIP upload | PASS | 8 mã frame, 8 label, 8 calib; source ZIP hash `d2008c30d4294f93719134ae129655894a0592b3b8374bccf2e8cb091deec8aa`. |
| Frame scanning | PASS | 8/8 frame, 34 Car ở ngưỡng **minh họa** 0,85: 0 FLAG, 21 REVIEW, 13 PASS; `004002` không có Car. |
| Object mapping | PASS | `object_id` theo số dòng gốc 1-based; 34/34 cặp trùng Python, không ghép lại bằng IoU. |
| Visualization | PASS | Ảnh thật, bbox xanh lá, 12 cạnh xanh dương, envelope cam nét đứt; `000008/K6` IoU 0,971, lệch biên 0,5 px. |
| Job navigation | PASS | `000008/K6`→Job #1/index 0, `000105/K2`→#1/index 1, `003001/K3`→#2/index 4, `006000/K1`→#3/index 7; filename hiện đúng trên Job. |
| Error handling | PASS | ZIP hỏng/trùng/path traversal/oversize, nguồn thiếu, tên sai, nhãn/calib sai, zero Car và frame không thuộc Task đều được xử lý; lỗi upload giữ nguồn/kết quả trước, không tạo score giả. |
| Annotation immutability | PASS | Task QA có **1 bbox** trước test; SHA-256 canonical JSON trước/sau giống nhau: `246e58a469b1376853d5ac2482645230dbe3e5561d0fa856b2ab39faf969c5cd`. ZIP gốc giữ hash manifest. |
| Python parity | PASS | 34/34 Car, 8 điểm chiếu, envelope, clipped bbox, IoU, edge error và status trong sai số tuyệt đối `1e-8`. |
| Browser regression | PASS trong phạm vi QA | Ba Job mở được, ảnh đúng, không có JavaScript `pageerror`. Không suy rộng sang toàn CVAT. |

Browser ghi HTTP 401 trước login, 404 `user-agreements` và 503 Lambda tùy chọn; không có lỗi M44 API vì phép tính chạy client-side. Lỗi tạo X +1 m trên **bản sao** `000008/K6` làm IoU 0,971→0,334, lệch biên 0,5→18,5 px và tạo FLAG. Không sửa byte của ba nguồn KITTI gốc.

## C. Build và test

| Gate | Kết quả |
| --- | --- |
| Python checker | **118/118 pytest PASS** với `M44_CANDIDATE` là worktree nghiên cứu và `KITTI_OBJECT_ROOT` là Object ZIP thật. |
| Audit nghiên cứu | 9.112/9.112 mẫu synthetic đã audit PASS trong `research-paper/outputs/research_final/final_scientific_audit.json` (bằng chứng research checkpoint, không phải 9.112 dòng UI). |
| KITTI logic smoke | PASS: K6 gốc, X +1/+2 m, priority, stem mapping và source ZIP. |
| ZIP security + archive thật | PASS: từ chối path traversal/trùng/oversize/ZIP hỏng; index được 7.481 mã frame từ archive label/calib chính thức. |
| Existing M44 parity | PASS: 9 nhóm đối chiếu TypeScript với `M44-Cuboid-QC-Batch.html`. |
| TypeScript | PASS: `tsc --noEmit` cho UI. |
| UI build | PASS: Docker image `cvat/ui:m44-kitti-checker-integration-local`, ID `sha256:0f6a68839bed20d1a83a9f8973107f145e1c0ec9334bfc4c020b9650223724da` (build với `--provenance=false` để digest ổn định); Webpack chỉ cảnh báo bundle size. QA container đang dùng đúng ID này. |
| CVAT backend smoke | PASS: `manage.py check` báo 0 issue trên server QA. |
| Browser | PASS: 15 gate trong Chrome headless, log và screenshot thật cục bộ. |
| Repo-wide lint | **BLOCKED:** ESLint 10 với `.eslintrc` cũ; ESLint 8 retry không nhận `plugin:security/recommended` mới. Lint tập trung năm file TypeScript bằng flat config QA: **0 error**, hai warning vô hại do directive không dùng trong config rút gọn. Không gọi lint toàn repo là PASS. |

## D. Git và đường bàn giao

- Local branch: `integration/m44-kitti-checker`; `origin` vẫn là `https://github.com/nkminh14/T052-M44-CVAT-3D-QC.git`.
- Push trực tiếp vào `origin` thất bại: `Permission to nkminh14/T052-M44-CVAT-3D-QC.git denied to xanhhangreal` (HTTP 403). Tài khoản hiện chỉ có quyền READ; không đổi remote, không force-push, không merge `main`.
- Fork branch `https://github.com/xanhhangreal/T052-M44-CVAT-3D-QC/tree/integration/m44-kitti-checker` đã push commit tính năng `ea59a67dd5f546adbf416e8af9be13a8d20a2914`.
- Draft PR vào repo gốc: [nkminh14/T052-M44-CVAT-3D-QC#18](https://github.com/nkminh14/T052-M44-CVAT-3D-QC/pull/18). Chủ repo có thể review/merge theo quyền của họ. Patch `git format-patch` được lưu cục bộ trong `outputs/m44-ui-acceptance/handoff/` để dự phòng.
- Git không chứa KITTI media, credential, DB, Docker volume, browser screenshot hoặc presentation có nhúng ảnh KITTI.

## E. Demo

Task local `http://127.0.0.1:18180/tasks/2`; Job #1 (0–2), #2 (3–5), #3 (6–7). Frame: `000008`, `000105`, `001000`, `002000`, `003001`, `004002`, `005000`, `006000`. Fixture local ở `outputs/m44-ui-acceptance/fixture/`, manifest có hash. [Runbook](./demo/M44_demo_runbook.md) chuẩn bị 8–10 phút và bản 3–5 phút. Rủi ro: máy khác có Task ID khác; stack QA có thể cần khởi động lại; token/mật khẩu không nằm trong Git; UI QC không lưu server-side sau reload.

## F. Presentation

Các file giao cục bộ (bị Git ignore vì nhúng screenshot KITTI thật): `presentations/M44_project_presentation.pptx`, `presentations/M44_project_presentation.pdf`, `presentations/M44_speaker_notes.md`, `presentations/M44_demo_script.md`, `presentations/slide_source.md` và `presentations/assets/`. Deck **12 slide**, 223 editable text shapes, một bảng native; 12/12 trang có speaker notes. PDF 12 trang xuất trực tiếp bằng Microsoft PowerPoint từ PPTX. Đã render và kiểm tra từng slide ở 1600×900 px.

## G. Giới hạn còn lại

Natural Mismatch Recall chính thức vẫn `N/A` vì chưa có adjudication độc lập của hai người. Sai số reprojection theo điểm vật lý `N/A` vì chưa có landmark LiDAR–pixel cùng danh tính được xác nhận. Ngưỡng triển khai vẫn `null`; 0,85 ở demo chỉ là ví dụ, 0,99 có clean FPR cao trong synthetic test. CVAT scale/concurrency/recovery chưa được đo cho bản này. Bbox 2D không xác định duy nhất độ sâu, mặt khuất hoặc yaw; PASS không chứng minh nhãn 3D đúng. QA này chứng minh chức năng tích hợp, không phải chất lượng phát hiện lỗi tự nhiên hay sẵn sàng production.

**Kết luận trạng thái:** Sản phẩm A, C, D và tài liệu đã có ở máy QA. Sản phẩm B có branch/PR trên fork, nhưng **nhánh chưa thể push trực tiếp vào repository đích do quyền GitHub 403**; chỉ chủ repo mới có thể merge PR hoặc cấp quyền ghi.

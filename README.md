# T052 · M44 — Tích hợp Công cụ Kiểm tra Nhất quán Nhãn Cuboid 2D–3D vào CVAT

> **Nhóm thực hiện:** Nhóm **T052**  
> **Đề tài:** **M44 — 2D–3D Cuboid Consistency Checker & Full-Task QC trong CVAT**  
> **Nền tảng tích hợp:** [CVAT Community v2.74.1](https://github.com/cvat-ai/cvat) (`cvat-ui` & `cvat-canvas3d`)  
> **Chuẩn thuật toán đối chiếu:** [`M44-Cuboid-QC-Batch.html`](./M44-Cuboid-QC-Batch.html)

## Tích hợp checker KITTI Object của nhóm nghiên cứu

Trang **Task** có thêm nút **M44 · QC KITTI Object**. Chọn đồng thời ZIP `label_2` và `calib` của KITTI Object (hoặc thư mục chứa hai thư mục con đó), nhập ngưỡng IoU cho lần kiểm tra, rồi chọn **Quét lô ảnh**. Kết quả xếp các cặp `Car` theo mức cần xem lại, hiển thị bbox 2D và 12 cạnh cuboid chiếu trên ảnh camera, và mở đúng frame trong job CVAT. Frame thiếu nguồn hoặc ảnh được báo riêng, không được tính là đã đo.

Chế độ này dùng bbox và cuboid từ **cùng một dòng nhãn KITTI** với ma trận camera `P2`; nó **khác** nút **Kiểm tra M44** trong job 3D vốn kiểm tra cuboid CVAT đang gán. Kết quả chỉ tồn tại trong phiên trình duyệt, không ghi đè annotation và không tự xác nhận lỗi nhãn. Chưa có ngưỡng triển khai được phê duyệt; `FLAG` là ứng viên để người duyệt xem, còn `REVIEW` biểu thị chưa đủ điều kiện kết luận. Mismatch Recall trên lỗi tự nhiên và sai số tái chiếu theo điểm vật lý độc lập vẫn chưa có bằng chứng để công bố.

**Build và chạy trong môi trường QA riêng:** từ gốc repo, chạy `docker build -f Dockerfile.ui -t cvat/ui:m44-kitti-checker-integration-local .`. Trên PowerShell, tạo config cổng/volume/network riêng bằng `& dev/prepare_m44_qa_compose.ps1 -Project m44-ui-demo -Port 18181 -Out outputs/m44-ui-demo`, xem `docker compose -f outputs/m44-ui-demo/compose.qa.json config`, rồi chạy `docker compose -f outputs/m44-ui-demo/compose.qa.json up -d cvat_server cvat_ui traefik cvat_worker_import cvat_worker_chunks`. Không thay image hoặc Compose project production. Trên máy này, stack nghiệm thu hiện dùng cổng `18180`, Task #2 và Job #1–#3; ID có thể khác khi tạo QA mới.

**Tạo Task và dùng QC:** tạo Task annotation 2D từ ZIP ảnh `image_2` với tên sáu chữ số, label `Car` và segment size `3` nếu muốn thử nhiều Job. Nạp ZIP `label_2`/`calib` trong panel M44, nhập ngưỡng minh họa, quét, chọn cặp và bấm **Mở frame trong job**. Xem [hướng dẫn người dùng](docs/m44-kitti-object-user-guide.md), [nghiệm thu browser trên KITTI thật](docs/m44-kitti-object-acceptance.md), [runbook demo](docs/demo/M44_demo_runbook.md) và [xử lý sự cố](docs/demo/troubleshooting.md).

**Kiểm chứng:** `node dev/verify_m44_kitti_task_qc.mjs` và `node dev/verify_m44_parity.mjs` kiểm tra hai lõi riêng. Bản QA mới còn qua 34/34 cặp parity Python–TypeScript, các ca ZIP độc hại và luồng browser trên Task #2 với 1 annotation QA không đổi. Script và manifest fixture nằm trong `dev/`; ảnh KITTI, credentials và log QA chỉ nằm ở `outputs/`, không vào Git. Ngưỡng production vẫn chưa được duyệt.

---

## Mục lục

1. [Mục tiêu đề bài & Bài toán giải quyết](#1-mục-tiêu-đề-bài--bài-toán-giải-quyết)
2. [Tính năng chính đã tích hợp](#2-tính-năng-chính-đã-tích-hợp)
3. [Thuật toán chuẩn M44 & Các chỉ số đầu ra (Baseline → Pilot)](#3-thuật-toán-chuẩn-m44--các-chỉ-số-đầu-ra-baseline--pilot)
4. [Kiến trúc & Cấu trúc mã nguồn](#4-kiến-trúc--cấu-trúc-mã-nguồn)
5. [Hướng dẫn Cài đặt & Khởi chạy (Setup từ đầu với Docker)](#5-hướng-dẫn-cài-đặt--khởi-chạy-setup-từ-đầu-với-docker)
6. [Hướng dẫn Tạo Task 3D & Cách Sử dụng](#6-hướng-dẫn-tạo-task-3d--cách-sử-dụng)
7. [Chạy Kiểm chứng Thuật toán Tự động (Parity Verification)](#7-chạy-kiểm-chứng-thuật-toán-tự-động-parity-verification)
8. [Xử lý sự cố thường gặp (Troubleshooting)](#8-xử-lý-sự-cố-thường-gặp-troubleshooting)

---

## 1. Mục tiêu đề bài & Bài toán giải quyết

Trong quy trình gán nhãn dữ liệu xe tự hành đa cảm biến (**LiDAR 3D + Camera 2D**, tiêu biểu là chuẩn **KITTI**), người gán nhãn thao tác dựng hộp 3D (`Cuboid`) trên đám mây điểm LiDAR nhưng rất dễ gặp các lỗi khó phát hiện nếu chỉ nhìn trên không gian 3D:

- Hộp 3D bị dịch vị trí, sai kích thước (`L, W, H`) hoặc đặt lệch góc quay khiến hình chiếu lên ảnh camera không khớp với thân xe thực tế.
- Bỏ sót xe có xuất hiện trên camera (`missing box`) hoặc gán nhầm/thừa hộp ngoài vùng hợp lệ.
- Hộp 3D bị xoay ngược hướng đầu xe `180°` (vẫn bao điểm 3D và cho bbox 2D gần giống nhưng sai hướng chuyển động).
- Quy trình kiểm tra chất lượng (QC) rời rạc trước đây buộc người dùng phải **xuất JSON thủ công** từ CVAT, nhập từng frame vào trang HTML độc lập, rồi tự tìm lại frame/ID bên CVAT để sửa.

**Mục tiêu của dự án Nhóm T052:**

1. **Hiển thị trực tiếp hình chiếu 3D → 2D khi đang gán nhãn LiDAR:** Không cần bấm nút kiểm tra hay xuất file, ngay khi vẽ và chỉnh sửa hộp trên màn hình LiDAR chính, khung dây hình chiếu 3D hiển thị và cập nhật theo thời gian thực ngay trên ô Camera 2D của CVAT.
2. **Tích hợp nút “Kiểm tra M44” quét tự động toàn bộ Task:** Người duyệt chỉ cần tải bộ nhãn mẫu (`label_2`) của tất cả các frame lên một lần (file `.zip`, nhiều file `.txt` hoặc chọn cả thư mục), hệ thống tự khớp theo tên frame thực tế, quét toàn bộ Task, chỉ rõ **Frame nào và Box nào cần sửa**, và cho phép **bấm 1 chạm nhảy xuyên frame** tới đúng cuboid trên LiDAR để sửa ngay.
3. **Bảo toàn 100% thuật toán hình học chuẩn M44 & Mở rộng báo cáo `Baseline → Pilot`:** Giữ nguyên tuyệt đối công thức, hằng số, dấu so sánh và thời điểm làm tròn của [`M44-Cuboid-QC-Batch.html`](./M44-Cuboid-QC-Batch.html), đồng thời cung cấp đầy đủ đầu ra **Visualization + Consistency Score**, **Reprojection Error (`Mean / Median / P90`)** và **Mismatch Recall (`Baseline → Pilot`)**.

---

## 2. Tính năng chính đã tích hợp

### A. Chiếu trực tiếp LiDAR 3D → Camera 2D theo thời gian thực (Zero-Click Live Projection)
- **Tự động kích hoạt khi mở Job 3D:** Mọi cuboid đang hiển thị trên màn hình LiDAR (`Car`, `Pedestrian`, …) đều được chiếu trực tiếp lên ô Camera 2D (`ContextImage`) theo đúng màu nhãn CVAT kèm `#ID` và tên nhãn.
- **Khung xem trước khi đang rê chuột vẽ hộp mới:** Ngay khi chọn công cụ vẽ cuboid (`N`) và di chuyển chuột trên đám mây điểm LiDAR, một khung dây nét đứt xem trước xuất hiện đồng thời trên ảnh Camera 2D.
- **Đồng bộ 60fps & Thanh chỉ số Live HUD ngay trên ô Camera 2D:** Khi kéo dịch chuyển, xoay hoặc thay đổi kích thước cuboid ở các khung `Top / Side / Front`, khung dây trên Camera 2D co giãn theo tức thời, đồng thời thanh **Live HUD** dưới đáy ô Camera 2D hiển thị trực tiếp `Điểm · IoU · ΔTâm %` và chuyển viền Đỏ → Xanh lá ngay khoảnh khắc hộp đạt chuẩn mà không cần mở bảng lớn.
- **Tương tác hai chiều:** Bấm trực tiếp vào một hộp chiếu trên ô Camera 2D sẽ tự động chọn và zoom hội tụ camera LiDAR 3D vào đúng hộp đó. Thanh tiêu đề ô Camera 2D có nút `3D` (ẩn/hiện khung chiếu) và `Calib` (nạp ma trận `calib.txt` riêng nếu khác chuẩn KITTI mặc định).

### B. Cửa sổ Kiểm định M44 & Báo cáo Đối chiếu Toàn Task (Chuẩn CVAT Native)
- **Cửa sổ làm việc 2 chế độ (kéo thả & thu gọn linh hoạt):** Bấm **“Kiểm tra M44”** để mở cửa sổ kiểm định chuẩn CVAT Native với **2 Tab chuyên biệt**:
  - **Tab 1 — `Rà soát & Sửa lỗi` (Chế độ gọn ~590px, không cuộn ngang):** Giữ thoáng màn hình LiDAR 3D để sửa hộp nhanh; bấm vào dòng bất kỳ (kể cả **xe mẫu bị bỏ sót chưa vẽ cuboid** `Chưa có cặp xác nhận`) camera LiDAR 3D sẽ tự động lia tới đúng cụm điểm của xe đó kèm khung dẫn nét đứt 3D để đặt hộp ngay.
  - **Tab 2 — `Báo cáo & Thông số đối chiếu` (Chế độ phân tích đầy đủ):** Mở rộng 2 bảng ma trận thống kê phân phối + đối chứng `Baseline → Pilot`, thanh đối chiếu 3 cột và bảng 15 cột thông số kỹ thuật.
- **Nạp mẫu toàn Task trong 1 thao tác:** Hỗ trợ chọn trực tiếp file nén `.zip` (giải nén thuần TypeScript trên trình duyệt), chọn hàng loạt file `.txt` hoặc chọn cả thư mục KITTI (`label_2` / `calib` / `image_2`).
- **Hai bảng Báo cáo Kỹ thuật Song song (Đầy đủ thống kê & đối chứng):**
  - **Bảng 1 — Phân phối Chỉ số Đo Hình học & Nhất quán (`Mean / Median / P90 / Min–Max / Chuẩn nghiệm thu`):** Báo cáo đầy đủ `Consistency Score (100×IoU)`, `IoU 2D`, `BEV IoU 3D / Volumetric IoU 3D`, `Reprojection Error 8 đỉnh (px)`, `Sai lệch 4 cạnh Bbox (px)`, `Độ lệch tâm 2D (px & % đường chéo)` và `Lệch tâm 3D (m) / Góc Yaw (°)`.
  - **Bảng 2 — Tổng hợp Kiểm định & So sánh `Baseline → Pilot`:** Đối chiếu trực tiếp `Mismatch Recall`, `Precision / F1` và `TP / FP / FN / TN` giữa `Baseline 1 (Ngẫu nhiên 10%)`, `Baseline 2 (Naive IoU < 0.50)`, `Pilot M44` (trên tập nhiễu có kiểm soát) và kết quả thực tế trên Task.
- **Khung Đối chiếu Trực tiếp Cặp Đang Chọn & Bảng 15 Cột Thông số So sánh:** So sánh song song từng cặp `Cuboid CVAT` ↔ `Mẫu KITTI` từ tọa độ Bbox 2D, kích thước `L×W×H (m)`, khoảng cách tâm `Δ3D / Gate (m)`, `Rank ghép` vs `Điểm hiển thị`, `ΔYaw (°)` kèm thanh nhảy lỗi liên hoàn **`<` / `>` (`Alt + [` / `Alt + ]`)** và xuất `.csv` / `.md`.

---

## 3. Thuật toán chuẩn M44 & Các chỉ số đầu ra (Baseline → Pilot)

### 3.1. Giữ nguyên 100% thuật toán cốt lõi từ `M44-Cuboid-QC-Batch.html`
1. **Dựng 8 đỉnh & Phép chiếu:**
   - Từ `[x, y, z, rx, ry, rz, l, w, h]` trong hệ Velodyne, dựng 8 đỉnh cục bộ `(±l/2, ±w/2, ±h/2)`, nhân ma trận xoay Euler `R(rx, ry, rz)`.
   - Chuyển hệ tọa độ theo đúng thứ tự: `Tr_velo_to_cam → R0_rect → P2`.
   - Cắt các cạnh giao mặt phẳng độ sâu gần tại `d = 0.1 m` (loại cạnh có `max(dA, dB) < 0.1`, nội suy tuyến tính cạnh cắt qua `0.1`), chiếu phối cảnh `[u/d, v/d]` và giới hạn (`clip`) bbox bao ngoài trong kích thước ảnh `[0, w] × [0, h]`.
2. **Đổi tâm xe tham chiếu KITTI (`label_2`):**
   - Lọc lớp `Car`, giữ mã đối tượng `K{số_dòng}` theo đúng số dòng gốc trong `label_2`.
   - Đổi tâm đáy KITTI sang tâm hình học 3D trong hệ camera: `center = [x, y - h/2, z]`.
3. **Ghép cặp 2D–3D & Xếp hạng ứng viên:**
   - Cổng khoảng cách tâm 3D: `gate = max(1.5, 0.65 × length_ref)`, chỉ nhận ứng viên có `m <= gate`.
   - Điểm xếp hạng ghép xe: `rank = 0.75 × max(0, 1 − m / gate) + 0.25 × IoU`.
   - Kiểm tra xung đột & mơ hồ: gắn trạng thái **`Mơ hồ · cần duyệt`** nếu có xe khác có `IoU > 0.25` đồng thời `IoU > best.IoU + 0.15`, hoặc chênh lệch `rank` với ứng viên thứ hai / cuboid cạnh tranh `< 0.12`.
4. **Chấm điểm hiển thị & Kết luận (chỉ làm tròn khi hiển thị):**
   - **Consistency Score (Điểm hiển thị):** `100 × IoU`.
   - Độ lệch tâm 2D chuẩn hóa: `norm = center_px / đường_chéo_bbox_mẫu`.
   - **`Đạt`** khi đồng thời `IoU >= 0.6` **và** `norm <= 0.2`; ngược lại là **`Cảnh báo lệch`**. Các trường hợp khác giữ nguyên tên trạng thái: **`Ngoài ảnh`**, **`Chưa xác định xe`**, **`Mơ hồ · cần duyệt`**, **`Chưa có cặp xác nhận`**.

### 3.2. Nhóm chỉ số báo cáo mở rộng (Đầu ra & Baseline → Pilot)

| Nhóm tiêu chí | Chỉ số đo trong báo cáo M44 | Ý nghĩa |
|---|---|---|
| **Đầu ra chính** | **Visualization + Consistency Score** | Vẽ chồng trực tiếp khung dây 3D & bbox mẫu trên Camera 2D; thống kê `Mean / Median / Min` của `100 × IoU`, `IoU 2D` và **`BEV IoU 3D`** (IoU mặt bằng 3D có hướng). |
| **Reprojection Error** | **Reprojection Error 8 đỉnh (`px`)** & **Sai lệch 4 biên (`px`)** | Khoảng cách pixel Euclid trung bình của 8 đỉnh chiếu 3D cuboid so với 8 đỉnh chiếu hộp 3D mẫu KITTI (`Mean / Median / P90`), kèm `mean_edge_error_px` của 4 biên và lệch tâm 2D/3D. |
| **Mismatch Recall (Task)** | **`TP / (TP + FN)`**, `Precision`, `F1`, `Review Rate` | Tỷ lệ lỗi sai lệch 3D thực tế (so với hộp 3D mẫu KITTI / hộp thiếu / hộp thừa) được M44 phát hiện và gắn cờ cảnh báo trên Task hiện tại. |
| **Baseline → Pilot** | **Random 10% (`10.0%`) / Naive `IoU<0.5` → Pilot M44** | Tự động đánh giá trên tập biến thể lỗi có kiểm soát (`dịch ngang ±0.65m, ±1.1m, scale 0.68×–1.35×` trên các xe mẫu của Task) để đo mức cải thiện phát hiện lỗi từ Baseline lên Pilot M44. |

---

## 4. Kiến trúc & Cấu trúc mã nguồn

```mermaid
flowchart LR
    subgraph CVAT_3D["Không gian gán nhãn 3D (CVAT)"]
        Lidar["Canvas3D (LiDAR)\ncanvas.liveupdate / drawpreview"]
        Redux["Redux Annotation State\n(ObjectState, Frame, Meta)"]
        Cam2D["ContextImage (Camera 2D)\nChiếu trực tiếp 60fps"]
        TopBar["Nút 'Kiểm tra M44'\n(Top Bar 3D)"]
    end

    subgraph M44_Engine["Mô-đun M44 (TypeScript)"]
        Core["m44-cuboid-qc.ts\nproject / metric / assess\nReproj 8pt / BEV 3D / Recall"]
        Store["m44-store.ts & m44-zip.ts\nGiải nén .zip & Ghép mã frame KITTI"]
        Panel["m44-qc-panel.tsx\nQuét toàn Task & Nhảy xuyên Frame"]
    end

    Lidar --> Store
    Redux --> Cam2D
    Redux --> Panel
    Store --> Cam2D
    TopBar --> Panel
    Store --> Panel
    Core --> Cam2D
    Core --> Panel
    Panel -- "1-click changeFrame + focus" --> Lidar
```

### Các tệp đã thêm mới và chỉnh sửa

| Đường dẫn tệp | Vai trò |
|---|---|
| [`M44-Cuboid-QC-Batch.html`](./M44-Cuboid-QC-Batch.html) | File chuẩn gốc của nhóm (giữ nguyên 100% để đối chiếu thuật toán). |
| [`cvat-ui/src/utils/m44-cuboid-qc.ts`](./cvat-ui/src/utils/m44-cuboid-qc.ts) | Nhân thuật toán M44 bằng TypeScript (`project`, `metric`, `assess`, đọc `calib`/`label_2`, tính `Reprojection Error 8 đỉnh`, `BEV IoU 3D`, `Mismatch Recall` và xuất CSV/Markdown). |
| [`cvat-ui/src/utils/m44-zip.ts`](./cvat-ui/src/utils/m44-zip.ts) | Bộ đọc và giải nén trực tiếp tệp `.zip` trên trình duyệt thuần TypeScript (`DecompressionStream`). |
| [`cvat-ui/src/utils/m44-store.ts`](./cvat-ui/src/utils/m44-store.ts) | Kho lưu trữ phiên M44, quản lý calib mặc định/riêng và khớp tệp mẫu theo mã frame KITTI thực tế. |
| [`cvat-ui/src/components/annotation-page/standard3D-workspace/m44-qc-panel.tsx`](./cvat-ui/src/components/annotation-page/standard3D-workspace/m44-qc-panel.tsx) | Giao diện bảng Kiểm tra & Báo cáo toàn Task, quét đa frame tự động và điều hướng nhảy xuyên frame tới cuboid lỗi. |
| [`cvat-ui/src/components/annotation-page/standard3D-workspace/m44-qc-panel.scss`](./cvat-ui/src/components/annotation-page/standard3D-workspace/m44-qc-panel.scss) | Định dạng giao diện cho bảng M44, thẻ KPI, chip frame và nút thanh công cụ. |
| [`cvat-canvas3d/src/typescript/canvas3dView.ts`](./cvat-canvas3d/src/typescript/canvas3dView.ts) | Phát sự kiện `canvas.liveupdate` khi kéo/xoay/resize hộp 3D và `canvas.drawpreview` khi rê chuột đặt hộp mới. |
| [`cvat-ui/src/components/annotation-page/canvas/views/context-image/context-image.tsx`](./cvat-ui/src/components/annotation-page/canvas/views/context-image/context-image.tsx) | Vẽ khung chiếu 3D trực tiếp lên ô Camera 2D ngay khi gán nhãn LiDAR và hỗ trợ bấm chọn hộp từ ảnh 2D. |
| [`cvat-ui/src/components/annotation-page/top-bar/right-group.tsx`](./cvat-ui/src/components/annotation-page/top-bar/right-group.tsx) | Bổ sung nút **“Kiểm tra M44”** trên thanh công cụ của các Job 3D. |
| [`cvat-ui/src/components/annotation-page/standard3D-workspace/standard3D-workspace.tsx`](./cvat-ui/src/components/annotation-page/standard3D-workspace/standard3D-workspace.tsx) | Gắn `M44QCPanel` vào không gian làm việc 3D của CVAT. |
| [`dev/verify_m44_parity.mjs`](./dev/verify_m44_parity.mjs) | Script kiểm thử tự động đối chiếu từng kết quả số học và trường hợp biên giữa HTML gốc và TypeScript. |
| [`m44_data/`](./m44_data/) | Bộ dữ liệu KITTI mẫu đi kèm (`000008`, `000010`), gói zip tạo nhanh Task 3D [`M44_KITTI_3D_task.zip`](./m44_data/M44_KITTI_3D_task.zip) và nhãn mẫu `job43.json`. |

---

## 5. Hướng dẫn Cài đặt & Khởi chạy (Setup từ đầu với Docker)

### 5.1. Yêu cầu hệ thống
- **Docker Desktop** (Windows / macOS) hoặc **Docker Engine + Docker Compose v2** (Ubuntu / Linux).
- RAM trống tối thiểu **8 GB**, ổ cứng trống khoảng **10 GB**.
- *(Tùy chọn)* **Node.js >= 22.6 / 24+** nếu muốn chạy script kiểm chứng thuật toán độc lập trên máy host.

### 5.2. Cài đặt và chạy mới hoàn toàn

**Bước 1 — Clone mã nguồn:**
```bash
git clone https://github.com/nkminh14/T052-M44-CVAT-3D-QC.git
cd T052-M44-CVAT-3D-QC
```

**Bước 2 — Build giao diện `cvat_ui` tích hợp M44 và khởi chạy cụm dịch vụ CVAT:**

Cách nhanh nhất (dùng image backend chính thức `cvat/server:v2.74.1` và chỉ build lại giao diện `cvat_ui` chứa M44, tiết kiệm thời gian build backend):
```bash
docker build -f Dockerfile.ui -t cvat/ui:v2.74.1 .
docker compose -f docker-compose.yml up -d
```
*(Hoặc nếu muốn build toàn bộ cả server lẫn UI từ mã nguồn: `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build`).*

**Bước 3 — Tạo tài khoản quản trị viên (chỉ cần làm ở lần chạy đầu tiên):**
```bash
docker exec -it cvat_server bash -ic "python3 ~/manage.py createsuperuser"
```
Nhập `username`, `email` và `password` theo hướng dẫn trên màn hình.

**Bước 4 — Truy cập giao diện:**
- Mở trình duyệt (khuyến nghị Google Chrome / Edge) tại: **`http://localhost:8080`**
- Đăng nhập bằng tài khoản vừa tạo.

### 5.3. Lệnh cập nhật nhanh khi chỉnh sửa thêm giao diện Frontend
Khi sửa mã nguồn trong `cvat-ui/` hoặc `cvat-canvas3d/`, chỉ cần chạy 2 lệnh sau để cập nhật giao diện mà không ảnh hưởng dữ liệu đang có:
```bash
docker build -f Dockerfile.ui -t cvat/ui:v2.74.1 .
docker compose -f docker-compose.yml up -d --no-deps --force-recreate cvat_ui
```
Sau đó bấm **`Ctrl + Shift + R`** trên trình duyệt để nạp gói bundle mới.

---

## 6. Hướng dẫn Tạo Task 3D & Cách Sử dụng

### 6.1. Tạo nhanh Task 3D KITTI mẫu (có sẵn trong repo)
Trong thư mục [`m44_data/`](./m44_data/) đã đóng gói sẵn tệp [`m44_data/M44_KITTI_3D_task.zip`](./m44_data/M44_KITTI_3D_task.zip) gồm 2 frame KITTI thực tế (`000008` và `000010`) kèm ảnh camera `IMAGE_02`:

1. Trên CVAT (`http://localhost:8080`), vào **Tasks** → bấm dấu **`+`** → **Create a new task**.
2. Đặt tên Task (ví dụ `M44-KITTI-Demo`), thêm nhãn **`Car`** (kiểu hình dạng chọn **Cuboid** hoặc **Any**).
3. Ở mục **Select files**, chọn tệp **`m44_data/M44_KITTI_3D_task.zip`**.
4. Bấm **Submit & Open**, đợi CVAT xử lý xong dữ liệu rồi bấm mở **Job**.

> **Chuẩn đóng gói khi tự tạo Task 3D từ dữ liệu KITTI của riêng bạn:**  
> Để CVAT tự động nhận diện đám mây điểm 3D kèm ảnh Camera 2D cùng frame, hãy nén `.zip` theo một trong hai cấu trúc:
> ```text
> # Cấu trúc 1 (KITTI Raw — nhận trực tiếp file .bin của Velodyne):
> velodyne_points/data/000008.bin
> IMAGE_02/data/000008.png
>
> # Cấu trúc 2 (Supervisely Point Cloud — dùng file .pcd):
> pointcloud/000008.pcd
> related_images/000008_pcd/000008.png
> ```

### 6.2. Bước 1 — Gán nhãn LiDAR với hình chiếu 2D trực tiếp (không cần mở M44)
1. Mở Job 3D ở chế độ **Standard 3D**.
2. Chọn công cụ **Draw new cuboid** ở thanh bên trái (hoặc phím tắt `N`), di chuột lên đám mây điểm LiDAR và nhấp đúp để đặt hộp lên ô tô.
3. Quan sát **ô Camera 2D bên phải**: khung dây hình chiếu 3D của hộp xuất hiện ngay lập tức.
4. Tinh chỉnh vị trí, góc xoay và kích thước ở 3 khung chiếu trực giao **`Top / Side / Front`** bên dưới — khung dây trên Camera 2D sẽ chuyển động theo trực tiếp giúp căn chỉnh khớp thân xe dễ dàng.
5. *(Tùy chọn)* Nếu bộ dữ liệu dùng ma trận hiệu chuẩn khác chuẩn KITTI mặc định, bấm nút nhỏ **`Calib`** ngay trên thanh tiêu đề của ô Camera 2D để nạp tệp `calib.txt`.

### 6.3. Bước 2 — Kiểm tra độ khớp toàn Task với “Kiểm tra M44”
1. Sau khi gán nhãn xong, bấm nút **“Kiểm tra M44”** trên thanh công cụ góc phải trên cùng để mở cửa sổ **Kiểm định M44 — Đối chiếu Nhãn 2D–3D** (có thể kéo thanh tiêu đề để di chuyển cửa sổ tới vị trí thuận tiện).
2. Trên thanh công cụ của cửa sổ, bấm **“Nạp .zip / .txt”** (hoặc **“Thư mục”** và trỏ tới [`m44_data/kitti/label_2`](./m44_data/kitti/label_2) hoặc [`m44_data/kitti`](./m44_data/kitti)).
3. Hệ thống lập tức:
   - Quét toàn bộ các frame của Task và vẽ chồng các bbox `Car` mẫu (nét đứt xanh lá `K1, K2…`) lên ảnh Camera 2D.
   - Hiển thị **2 bảng báo cáo kỹ thuật song song** (`Phân phối Chỉ số Đo Hình học & Nhất quán` và `Tổng hợp Kiểm định & So sánh Baseline → Pilot`).
   - Hiển thị **bảng đối chiếu 15 cột thông số** giữa `Cuboid CVAT` và `Xe mẫu KITTI` kèm khung so sánh chi tiết cặp đang chọn.
4. **Sửa lỗi & Xuất báo cáo:** Nhấp vào dòng bất kỳ trong bảng (hoặc dùng nút **`<` / `>`** và phím tắt **`Alt + [` / `Alt + ]`**) để nhảy tới đúng frame và zoom thẳng vào cuboid cần sửa trên LiDAR. Bấm **“Xuất CSV”** hoặc **“Xuất .md”** để tải báo cáo nghiệm thu.

---

## 7. Chạy Kiểm chứng Thuật toán Tự động (Parity Verification)

Repo đi kèm script kiểm thử [`dev/verify_m44_parity.mjs`](./dev/verify_m44_parity.mjs) nạp trực tiếp khối `<script>` gốc từ [`M44-Cuboid-QC-Batch.html`](./M44-Cuboid-QC-Batch.html) vào môi trường ảo và đối chiếu từng con số với [`cvat-ui/src/utils/m44-cuboid-qc.ts`](./cvat-ui/src/utils/m44-cuboid-qc.ts):

```bash
node dev/verify_m44_parity.mjs
```

9 bộ kiểm tra tự động bao gồm:
- Đối chiếu mẫu `demo` và mẫu dịch lệch của HTML gốc.
- Đối chiếu bộ frame KITTI `1242 × 375` có trộn `Car`, `Pedestrian`, `DontCare`, hộp sau camera và hộp cắt mặt phẳng gần `0.1 m`.
- Kiểm tra sát tại toàn bộ các điểm biên để chống lỗi đổi dấu so sánh (`d === 0.1` vs `< 0.1`; `m === gate` vs `> gate`; `IoU === 0.6` và `norm === 0.2`; làm tròn chỉ khi hiển thị với `IoU = 0.5999`; ngưỡng mơ hồ `IoU === 0.25`, `best.IoU + 0.15` và khoảng cách `rank === 0.12`).
- Đối chiếu trực tiếp trên bộ dữ liệu thực tế của nhóm (`m44_data/kitti/000008` + `m44_data/job43.json`).

---

## 8. Xử lý sự cố thường gặp (Troubleshooting)

- **Đã cập nhật container nhưng trình duyệt vẫn hiện giao diện cũ:**  
  Bấm **`Ctrl + Shift + R`** (hoặc `Cmd + Shift + R` trên macOS) để xóa bộ nhớ đệm bundle JS cũ của trình duyệt.
- **Lỗi `unix:///var/run/docker.sock: connect: no such file or directory` trên Windows / WSL:**  
  Mở **Docker Desktop** → đảm bảo Engine đang ở trạng thái *Running*, chạy lệnh `docker compose` từ **PowerShell** tại thư mục repo (hoặc bật *Settings → Resources → WSL Integration* cho distro Ubuntu nếu chạy từ trong WSL).
- **Truy cập CVAT từ máy khác trong mạng LAN / Server:**  
  Đặt biến môi trường `CVAT_HOST=<địa-chỉ-IP-máy-chủ>` trước khi chạy `docker compose -f docker-compose.yml up -d`.

---

## Giấy phép (License)

Dự án được phát triển dựa trên mã nguồn mở [CVAT Community](https://github.com/cvat-ai/cvat) theo giấy phép [MIT License](./LICENSE).

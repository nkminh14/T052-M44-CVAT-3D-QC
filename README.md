# T052 · M44 — Kiểm tra Nhất quán Cuboid 2D–3D trong CVAT

> **Nhóm thực hiện:** Nhóm **T052** · **Đề tài:** **M44 — 2D–3D Cuboid Consistency Checker & Full-Task QC**  
> **Nền tảng:** [CVAT Community v2.74.1](https://github.com/cvat-ai/cvat) (`cvat-ui` & `cvat-canvas3d`)  
> **Web Demo Live:** **`https://m44cvat3d.id.vn`** *(hỗ trợ nút **Dùng thử Demo M44 (1 chạm)** trên màn hình đăng nhập)*  
> **Chuẩn thuật toán gốc:** [`M44-Cuboid-QC-Batch.html`](./M44-Cuboid-QC-Batch.html) · **Tổng hợp số liệu:** [`docs/tong_hop_so_lieu_trinh_bay_vi.md`](./docs/tong_hop_so_lieu_trinh_bay_vi.md)

---

## Truy cập nhanh

- **Trải nghiệm trực tiếp:** Mở `https://m44cvat3d.id.vn` → bấm **`Dùng thử Demo M44 (1 chạm)`** → mở Task **`[DEMO M44]`** → bấm **`Kiểm tra M44`** → bấm **`Nạp mẫu KITTI có sẵn (1 chạm)`**.
- **Bộ dữ liệu đầy đủ (`M44_du_lieu_hien_co_2026-12-13`):** Gói dữ liệu đầy đủ (~596 MB / file `.zip` ~422 MB) vượt giới hạn 100 MB/tệp của GitHub nên được lưu ngoài repo:
  - *Link tải dữ liệu ngoài (Google Drive / OneDrive):* `Cập nhật link Drive của nhóm tại đây`
  - *Dữ liệu mẫu nhẹ có sẵn trong repo:* [`m44_data/`](./m44_data/) (frame KITTI `000008`, `000010`, `M44_KITTI_3D_task.zip`) và bộ preset 111 frame tích hợp sẵn trong [`cvat-ui/src/utils/m44-demo-preset.json`](./cvat-ui/src/utils/m44-demo-preset.json).

---

## 1. Tính năng cốt lõi đã tích hợp

1. **Chiếu trực tiếp LiDAR 3D → Camera 2D (60fps, không cần `label_2`):**
   - Ngay khi vẽ (`N`) hoặc kéo/xoay/resize cuboid trên LiDAR, khung dây chiếu 3D cập nhật tức thời lên ô Camera 2D kèm `#ID`, tên nhãn và thanh **Live HUD** (`Điểm · IoU · ΔTâm %`).
   - Hỗ trợ bấm vào hộp trên ảnh Camera 2D để chọn và zoom camera LiDAR tới đúng cuboid đó, ẩn/hiện lớp chiếu (`3D`) và nạp ma trận hiệu chuẩn riêng (`Calib`).
2. **Bảng `"Kiểm tra M44"` quét toàn bộ Task:**
   - Nạp bộ nhãn mẫu KITTI `label_2` trong 1 thao tác qua `.zip`, nhiều file `.txt`, chọn cả `Thư mục`, hoặc bấm **`Mẫu có sẵn`** (preset 111 frame đóng gói sẵn).
   - **Tab 1 — `Rà soát & Sửa lỗi`:** gom các hộp lệch/thiếu, bấm 1 chạm nhảy xuyên frame tới đúng cuboid trên LiDAR (`Alt + [` / `Alt + ]`).
   - **Tab 2 — `Báo cáo & Thông số đối chiếu`:** thống kê phân phối (`Consistency Score`, `IoU 2D`, `BEV IoU 3D`, `Reprojection Error 8 đỉnh`, sai lệch 4 biên, `Δ3D`, `ΔYaw`), đối chứng `Baseline → Pilot`, bảng 15 cột và xuất `.csv` / `.md`.
3. **Bảo toàn 100% thuật toán chuẩn M44:**
   - Dựng 8 đỉnh Euler → `Tr_velo_to_cam → R0_rect → P2`, cắt đoạn thẳng tại độ sâu gần `0.1 m`, đổi tâm đáy KITTI `[x, y - h/2, z]`, cổng ghép `gate = max(1.5, 0.65 × length_ref)`, xử lý tranh chấp (`Mơ hồ · cần duyệt`) và quy tắc `Đạt` (`IoU >= 0.6` và `norm <= 0.2`).

---

## 2. Cấu trúc các tệp M44 chính trong repo

*(Repo giữ nguyên cấu trúc thư mục gốc của CVAT v2.74.1 để đảm bảo `docker build` và `yarn` workspace hoạt động ổn định; toàn bộ phần phát triển của nhóm T052 nằm ở các tệp sau:)*

| Tệp / Thư mục | Vai trò |
|---|---|
| [`M44-Cuboid-QC-Batch.html`](./M44-Cuboid-QC-Batch.html) | Bản chuẩn thuật toán gốc để đối chiếu parity. |
| [`docs/tong_hop_so_lieu_trinh_bay_vi.md`](./docs/tong_hop_so_lieu_trinh_bay_vi.md) | Báo cáo tổng hợp số liệu (50 frame A/B/C, benchmark 40 frame, holdout 20 frame). |
| [`cvat-ui/src/utils/m44-cuboid-qc.ts`](./cvat-ui/src/utils/m44-cuboid-qc.ts) | Nhân thuật toán M44 bằng TypeScript + xuất CSV/Markdown. |
| [`cvat-ui/src/utils/m44-store.ts`](./cvat-ui/src/utils/m44-store.ts) · [`m44-zip.ts`](./cvat-ui/src/utils/m44-zip.ts) | Quản lý phiên QC, giải nén `.zip` trên trình duyệt và nạp bộ preset mẫu [`m44-demo-preset.json`](./cvat-ui/src/utils/m44-demo-preset.json). |
| [`cvat-ui/src/components/annotation-page/standard3D-workspace/m44-qc-panel.tsx`](./cvat-ui/src/components/annotation-page/standard3D-workspace/m44-qc-panel.tsx) | Giao diện bảng Kiểm tra M44, quét toàn Task và điều hướng xuyên frame. |
| [`cvat-canvas3d/src/typescript/canvas3dView.ts`](./cvat-canvas3d/src/typescript/canvas3dView.ts) · [`context-image.tsx`](./cvat-ui/src/components/annotation-page/canvas/views/context-image/context-image.tsx) | Đồng bộ 60fps LiDAR → Camera 2D và khắc phục xung đột tải ảnh context. |
| [`cvat-ui/src/components/annotation-page/top-bar/right-group.tsx`](./cvat-ui/src/components/annotation-page/top-bar/right-group.tsx) · [`login-form.tsx`](./cvat-ui/src/components/login-page/login-form.tsx) | Nút **Kiểm tra M44** trên thanh công cụ 3D và nút **Dùng thử Demo M44 (1 chạm)**. |
| [`cvat/apps/dataset_manager/formats/velodynepoint.py`](./cvat/apps/dataset_manager/formats/velodynepoint.py) · [`jobs.rego`](./cvat/apps/engine/rules/jobs.rego) | Hỗ trợ dữ liệu Velodyne và phân quyền xem Ground Truth cho assignee. |
| [`Dockerfile.server`](./Dockerfile.server) · [`Dockerfile.ui`](./Dockerfile.ui) · [`docker-compose.tunnel.yml`](./docker-compose.tunnel.yml) | Đóng gói image custom và cấu hình chạy qua Cloudflare Tunnel HTTPS. |
| [`dev/verify_m44_parity.mjs`](./dev/verify_m44_parity.mjs) | Script kiểm chứng parity bit-for-bit giữa HTML gốc và TypeScript. |

---

## 3. Hướng dẫn Cài đặt & Triển khai (Docker)

### Yêu cầu hệ thống
- **Docker Engine + Docker Compose v2** (Ubuntu/Linux hoặc Docker Desktop trên Windows/macOS).
- Tối thiểu **8 GB RAM** (khuyên dùng 12 GB nếu chạy full stack), **40+ GB SSD**.

### Bước 1 — Clone nhánh `deploy` & build image custom
```bash
git clone -b deploy https://github.com/nkminh14/T052-M44-CVAT-3D-QC.git
cd T052-M44-CVAT-3D-QC

docker pull cvat/server:v2.74.1
docker tag cvat/server:v2.74.1 cvat/server:v2.74.1-base
docker build -f Dockerfile.server -t cvat/server:v2.74.1 .
docker build -f Dockerfile.ui -t cvat/ui:v2.74.1 .
```

### Bước 2 — Khởi chạy
- **Chạy local (`http://localhost:8080`):**
  ```bash
  docker compose -f docker-compose.yml up -d
  ```
- **Chạy public web qua Cloudflare Tunnel (`https://m44cvat3d.id.vn`):**
  Dùng kèm [`docker-compose.tunnel.yml`](./docker-compose.tunnel.yml) để giữ `X-Forwarded-Proto: https` và tắt nén gzip trên phản hồi chunk 3D `206 Partial Content`:
  ```bash
  CVAT_HOST=m44cvat3d.id.vn docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d
  docker run -d --restart unless-stopped --name m44-web-tunnel --network cvat_cvat \
    cloudflare/cloudflared:latest tunnel --no-autoupdate --protocol quic run --token <CLOUDFLARE_TUNNEL_TOKEN>
  ```
- **Tạo tài khoản admin (nếu khởi tạo DB mới):**
  ```bash
  docker exec -it cvat_server bash -ic "python3 ~/manage.py createsuperuser"
  ```

---

## 4. Hướng dẫn Test nhanh & Kiểm thử thuật toán

### Test nhanh trên giao diện Web
1. Mở **`https://m44cvat3d.id.vn`** (hoặc `http://localhost:8080`).
2. Bấm **`Dùng thử Demo M44 (1 chạm)`** ở trang đăng nhập (hoặc tự tạo Task 3D bằng [`m44_data/M44_KITTI_3D_task.zip`](./m44_data/M44_KITTI_3D_task.zip)).
3. Mở Job 3D → bấm **`Kiểm tra M44`** → bấm **`Nạp mẫu KITTI có sẵn (1 chạm)`** → click vào một dòng cảnh báo để nhảy thẳng tới hộp lỗi và kéo chỉnh trên LiDAR.

### Chạy kiểm chứng thuật toán tự động (Node.js ≥ 22.6 / 24+)
```bash
node dev/verify_m44_parity.mjs
```
Kiểm thử toàn bộ **9 bộ parity** (mẫu `demo`, các điểm biên `d === 0.1`, `m === gate`, `IoU === 0.6`, ngưỡng mơ hồ và bộ KITTI thực tế `000008 + job43.json`).

---

## Giấy phép

Phát triển trên nền tảng [CVAT Community](https://github.com/cvat-ai/cvat) theo giấy phép [MIT License](./LICENSE).

"""Run isolated, real-browser M44 KITTI Task QC acceptance with screenshots."""

import argparse
import hashlib
import json
import re
from pathlib import Path

from playwright.sync_api import sync_playwright


def sha_json(value: object) -> str:
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True,
                         separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def main(base: str, task_id: int, fixture: Path, security: Path,
         password_file: Path, output: Path, chrome: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((fixture / "fixture-manifest.json").read_text(encoding="utf-8"))
    password = password_file.read_text(encoding="ascii").strip()
    events: list[dict[str, object]] = []
    checks: dict[str, object] = {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, executable_path=str(chrome),
                                             args=["--no-sandbox"])
        context = browser.new_context(viewport={"width": 1600, "height": 1000},
                                      accept_downloads=True)
        page = context.new_page()
        page.on("console", lambda msg: events.append({"type": "console", "level": msg.type,
                                                       "text": msg.text[:500]}))
        page.on("pageerror", lambda exc: events.append({"type": "pageerror", "text": str(exc)[:500]}))
        page.on("response", lambda response: events.append({"type": "http_error",
            "status": response.status, "url": response.url}) if response.status >= 400 and
            response.url.startswith(base) else None)
        try:
            page.goto(f"{base}/tasks/{task_id}", wait_until="domcontentloaded")
            page.locator("input#credential").wait_for(timeout=30_000)
            page.locator("input#credential").fill("m44_qa")
            page.locator("input#password").fill(password)
            page.get_by_role("button", name="Next").click()
            page.get_by_role("button", name="M44 · QC KITTI Object").wait_for(timeout=30_000)
            checks["task_entry"] = {"status": "PASS", "url": page.url}
            page.screenshot(path=str(output / "01-task-entry.png"), full_page=True)

            annotations_before = context.request.get(f"{base}/api/tasks/{task_id}/annotations").json()
            assert len(annotations_before["shapes"]) >= 1, "QA task needs a non-empty source annotation"
            before_hash = sha_json(annotations_before)
            metadata = context.request.get(f"{base}/api/tasks/{task_id}/data/meta").json()
            jobs = context.request.get(f"{base}/api/jobs?task_id={task_id}").json()["results"]
            actual_names = [f["name"] for f in metadata["frames"]]
            expected_names = [f'{f["frame_id"]}.png' for f in manifest["frames"]]
            assert actual_names == expected_names, (actual_names, expected_names)
            checks["frame_mapping"] = {"status": "PASS", "frames": actual_names,
                "jobs": [{"id": j["id"], "start": j["start_frame"], "stop": j["stop_frame"]}
                         for j in jobs]}

            page.get_by_role("button", name="M44 · QC KITTI Object").click()
            dialog = page.get_by_role("dialog", name="M44 · QC KITTI Object")
            dialog.screenshot(path=str(output / "02-before-upload.png"))
            file_input = dialog.locator('input[type="file"][accept=".zip"]')
            file_input.set_input_files(str(fixture / "kitti-source.zip"))
            dialog.get_by_text("Đã nạp 8 mã frame KITTI · 8 label_2 · 8 calib").wait_for(timeout=10_000)
            checks["zip_upload"] = {"status": "PASS", "labels": 8, "calibration": 8}
            dialog.screenshot(path=str(output / "03-after-upload.png"))

            dialog.get_by_role("textbox", name="Ngưỡng IoU").fill("0.85")
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            dialog.get_by_text("8/8 frame đã đo · 0 FLAG · 21 REVIEW · 13 PASS").wait_for(timeout=20_000)
            checks["full_scan"] = {"status": "PASS", "frames": 8, "objects": 34,
                                   "flag": 0, "review": 21, "pass": 13}
            dialog.get_by_role("button", name="Đạt ngưỡng").click()
            dialog.screenshot(path=str(output / "04-scan-results.png"))

            nav_results = []
            for frame_id, object_id, frame_index, job_id in [
                ("000008", 6, 0, 1), ("000105", 2, 1, 1),
                ("003001", 3, 4, 2), ("006000", 1, 7, 3),
            ]:
                dialog.get_by_role("textbox", name="Mã frame KITTI").fill(frame_id)
                dialog.get_by_role("button", name="Quét lô ảnh").click()
                dialog.get_by_role("button", name="Đạt ngưỡng").click()
                row = dialog.locator("tbody tr").filter(has_text=frame_id).filter(has_text=f"K{object_id}")
                assert row.count() == 1, f"Missing result {frame_id}/K{object_id}"
                row.get_by_role("button", name="Xem cặp").click()
                dialog.get_by_text(f"KITTI {frame_id} / K{object_id}", exact=False).wait_for()
                canvas = dialog.locator('canvas[aria-label="Ảnh camera với bbox và cuboid chiếu"]')
                canvas.wait_for(state="visible", timeout=15_000)
                image_info = canvas.evaluate("c => ({width:c.width,height:c.height,pixel:[...c.getContext('2d').getImageData(10,10,1,1).data]})")
                assert image_info["width"] == metadata["frames"][frame_index]["width"]
                assert image_info["height"] == metadata["frames"][frame_index]["height"]
                assert image_info["pixel"][3] == 255
                if frame_id == "000008":
                    dialog.screenshot(path=str(output / "05-real-camera-visualization.png"))
                    canvas.screenshot(path=str(output / "05-real-camera-overlay.png"))
                link = dialog.get_by_role("link", name="Mở frame trong job")
                href = link.get_attribute("href")
                expected_href = f"/tasks/{task_id}/jobs/{job_id}?frame={frame_index}"
                assert href == expected_href, (href, expected_href)
                with page.expect_popup(timeout=10_000) as popup_info:
                    link.click()
                popup = popup_info.value
                popup.wait_for_load_state("domcontentloaded")
                popup.get_by_text(f"{frame_id}.png", exact=False).first.wait_for(timeout=30_000)
                assert f"/tasks/{task_id}/jobs/{job_id}" in popup.url, popup.url
                popup.screenshot(path=str(output / f"06-open-job-{job_id}-frame-{frame_index}.png"),
                                 full_page=True)
                nav_results.append({"frame_id": frame_id, "object_id": object_id,
                                    "index": frame_index, "job_id": job_id, "href": href,
                                    "job_page_url": popup.url, "image": image_info})
                popup.close()
            checks["navigation"] = {"status": "PASS", "cases": nav_results}

            dialog.get_by_role("textbox", name="Mã frame KITTI").fill("000008")
            file_input.set_input_files(str(fixture / "controlled-shift-source.zip"))
            dialog.get_by_text("Đã nạp 8 mã frame KITTI · 8 label_2 · 8 calib").wait_for()
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            dialog.get_by_text(re.compile(r"1/1 frame đã đo · 1 FLAG")).wait_for()
            assert "0.334" in dialog.inner_text(), "Controlled X shift score not visible"
            dialog.screenshot(path=str(output / "07-controlled-shift-flag.png"))
            shifted_row = dialog.locator("tbody tr").filter(has_text="000008").filter(has_text="K6")
            shifted_row.get_by_role("button", name="Xem cặp").click()
            shifted_canvas = dialog.locator('canvas[aria-label="Ảnh camera với bbox và cuboid chiếu"]')
            shifted_canvas.wait_for(state="visible", timeout=15_000)
            dialog.screenshot(path=str(output / "07-controlled-shift-visualization.png"))
            shifted_canvas.screenshot(path=str(output / "07-controlled-shift-overlay.png"))
            checks["controlled_shift"] = {"status": "PASS", "frame_id": "000008",
                "object_id": 6, "parameter": "camera_x_m", "delta": 1.0,
                "expected_iou_rounded": 0.334}

            errors = []
            for name in ["damaged.zip", "traversal.zip", "absolute.zip", "duplicate.zip",
                         "oversized-entry.zip", "unsupported-only.zip", "missing-label.zip",
                         "missing-calibration.zip", "bad-filename.zip"]:
                file_input.set_input_files(str(security / name))
                alert = dialog.locator('.ant-alert-error').first
                alert.wait_for(timeout=10_000)
                message = alert.inner_text()
                assert "Đã nạp 8 mã frame KITTI" in dialog.inner_text(), name
                assert "1/1 frame đã đo · 1 FLAG" in dialog.inner_text(), name
                errors.append({"case": name, "message": message})
                if name == "traversal.zip":
                    dialog.screenshot(path=str(output / "08-zip-error-retains-data.png"))
            checks["upload_errors_preserve_state"] = {"status": "PASS", "cases": errors}

            file_input.set_input_files(str(security / "invalid-dimensions.zip"))
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            dialog.get_by_text(re.compile(r"1/1 frame đã đo · 0 FLAG")).wait_for()
            dialog.get_by_role("button", name="Chưa đủ căn cứ").click()
            assert "Kích thước H/W/L phải dương" in dialog.inner_text()
            checks["invalid_dimensions"] = {"status": "PASS", "no_fake_score": True}
            file_input.set_input_files(str(security / "invalid-calibration.zip"))
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            assert "1 frame chưa kiểm tra được" in dialog.inner_text()
            checks["invalid_calibration"] = {"status": "PASS", "no_fake_score": True}
            dialog.screenshot(path=str(output / "09-calibration-error.png"))

            file_input.set_input_files(str(security / "malformed-label.zip"))
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            dialog.get_by_role("button", name="Chưa đủ căn cứ").click()
            assert "Dòng Car thiếu hoặc thừa trường" in dialog.inner_text()
            checks["malformed_label"] = {"status": "PASS", "no_fake_score": True}

            file_input.set_input_files(str(security / "empty-label.zip"))
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            dialog.get_by_text("1/1 frame đã đo · 0 FLAG · 0 REVIEW · 0 PASS").wait_for()
            checks["empty_label"] = {"status": "PASS", "objects": 0}
            dialog.get_by_role("textbox", name="Mã frame KITTI").fill("")
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            dialog.get_by_text("1/8 frame đã đo · 0 FLAG · 0 REVIEW · 0 PASS").wait_for()
            assert "7 frame chưa kiểm tra được" in dialog.inner_text()
            checks["missing_frame_sources"] = {"status": "PASS", "issues": 7}

            file_input.set_input_files(str(security / "wrong-frame-id.zip"))
            dialog.get_by_role("textbox", name="Mã frame KITTI").fill("999999")
            dialog.get_by_role("button", name="Quét lô ảnh").click()
            assert "Một hoặc nhiều mã frame không có trong task" in dialog.inner_text()
            checks["wrong_frame_id"] = {"status": "PASS", "no_fake_score": True}

            annotations_after = context.request.get(f"{base}/api/tasks/{task_id}/annotations").json()
            after_hash = sha_json(annotations_after)
            assert before_hash == after_hash, (before_hash, after_hash)
            checks["annotation_immutability"] = {"status": "PASS", "before_sha256": before_hash,
                "after_sha256": after_hash, "shapes": len(annotations_after["shapes"])}
            checks["source_fixture_immutability"] = {"status": "PASS",
                "zip_sha256": {key: hashlib.sha256((fixture / name).read_bytes()).hexdigest()
                               for key, name in {"images": "task-images.zip", "source": "kitti-source.zip",
                                                 "shifted": "controlled-shift-source.zip"}.items()}}
            assert checks["source_fixture_immutability"]["zip_sha256"] == manifest["zip_sha256"]
        finally:
            (output / "browser-events.json").write_text(json.dumps(events, ensure_ascii=False, indent=2),
                                                         encoding="utf-8")
            (output / "browser-acceptance.json").write_text(json.dumps(checks, ensure_ascii=False, indent=2),
                                                             encoding="utf-8")
            browser.close()
    print(json.dumps({key: value.get("status") for key, value in checks.items()}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:18180")
    parser.add_argument("--task-id", type=int, default=2)
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument("--security", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chrome", type=Path,
                        default=Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"))
    args = parser.parse_args()
    main(args.base, args.task_id, args.fixture, args.security, args.password_file, args.out, args.chrome)

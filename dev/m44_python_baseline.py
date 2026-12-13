"""Export per-object Python-checker results for a local KITTI QA fixture."""

import argparse
import json
import sys
from pathlib import Path
from zipfile import ZipFile


def main(fixture: Path, checker: Path, output: Path, threshold: float) -> None:
    sys.path.insert(0, str(checker.resolve()))
    from kitti_checker.labels import parse_cars, parse_p2
    from kitti_checker.scoring import classify, clip_box, measure

    manifest = json.loads((fixture / "fixture-manifest.json").read_text(encoding="utf-8"))
    rows = []
    with ZipFile(fixture / "kitti-source.zip") as source:
        for frame in manifest["frames"]:
            frame_id = frame["frame_id"]
            width, height = frame["image_size"]
            labels = source.read(f"training/label_2/{frame_id}.txt").decode("utf-8")
            calibration = source.read(f"training/calib/{frame_id}.txt").decode("utf-8")
            p2 = parse_p2(calibration)
            for car in parse_cars(labels):
                result = measure(car, p2, width, height)
                status, reason = classify(car, result, threshold)
                rows.append({
                    "frame_id": frame_id, "object_id": car.object_id,
                    "status": status, "reason": reason,
                    "iou": result.iou, "mean_edge_error_px": result.mean_edge_error_px,
                    "corners": result.corners.tolist() if result.corners is not None else [],
                    "projected_box": list(result.projected_box) if result.projected_box else None,
                    "clipped_projected_box": list(clip_box(result.projected_box, width, height))
                    if result.projected_box else None,
                    "clipped_bbox": list(clip_box(car.bbox_2d, width, height)),
                    "bbox": list(car.bbox_2d),
                    "dimensions_hwl": list(car.dimensions),
                    "location_camera_bottom": list(car.location),
                    "rotation_y": car.rotation_y,
                })
    result = {"engine": "kitti_checker.scoring.measure", "coordinate_frame": "camera",
              "projection": "P2 directly", "threshold": threshold, "rows": rows}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Exported {len(rows)} Python rows from {len(manifest['frames'])} real KITTI frames")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument("--checker", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--threshold", type=float, default=0.85)
    args = parser.parse_args()
    main(args.fixture, args.checker, args.out, args.threshold)

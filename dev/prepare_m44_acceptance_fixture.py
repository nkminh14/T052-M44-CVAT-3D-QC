"""Build a small, reproducible, local-only KITTI Object CVAT QA fixture.

Original KITTI bytes are read from the three official ZIPs and never modified.
The separate controlled-shift ZIP changes one copied Car label, not the source.
"""

import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ARCHIVES = {
    "image_2": "data_object_image_2.zip",
    "label_2": "data_object_label_2.zip",
    "calib": "data_object_calib.zip",
}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def features(label_bytes: bytes) -> dict[str, int | bool]:
    cars = [line.split() for line in label_bytes.decode("utf-8").splitlines()
            if line.split()[:1] == ["Car"]]
    return {
        "cars": len(cars),
        "clear": sum(float(c[1]) == 0 and int(c[2]) == 0 for c in cars),
        "occluded": any(int(c[2]) > 0 for c in cars),
        "truncated": any(float(c[1]) > 0 for c in cars),
    }


def choose_ids(labels: ZipFile, available: set[str]) -> list[tuple[str, str]]:
    descriptions = {}
    for name in labels.namelist():
        if name.startswith("training/label_2/") and name.endswith(".txt"):
            frame_id = Path(name).stem
            if frame_id in available:
                descriptions[frame_id] = features(labels.read(name))

    selected: list[tuple[str, str]] = []
    if "000008" in descriptions:
        selected.append(("000008", "known_multi_car_anchor"))
    predicates = [
        ("single_clear", 100, lambda d: d["cars"] == 1 and d["clear"] == 1),
        ("multiple_cars", 1000, lambda d: d["cars"] >= 2),
        ("occluded_car", 2000, lambda d: d["occluded"]),
        ("truncated_car", 3000, lambda d: d["truncated"]),
        ("no_car", 4000, lambda d: d["cars"] == 0),
        ("late_clear", 5000, lambda d: d["clear"] >= 1),
        ("late_multi", 6000, lambda d: d["cars"] >= 2),
    ]
    for role, minimum, predicate in predicates:
        candidates = [frame_id for frame_id, descriptor in descriptions.items()
                      if int(frame_id) >= minimum and predicate(descriptor)
                      and frame_id not in {item[0] for item in selected}]
        if candidates:
            selected.append((min(candidates), role))
    if len(selected) < 5:
        raise ValueError(f"Only {len(selected)} suitable source frames found")
    return selected


def main(dataset: Path, output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    paths = {key: output / filename for key, filename in {
        "images": "task-images.zip",
        "source": "kitti-source.zip",
        "shifted": "controlled-shift-source.zip",
        "manifest": "fixture-manifest.json",
    }.items()}
    if any(path.exists() for path in paths.values()):
        raise FileExistsError("Refusing to overwrite an existing QA fixture")

    with (ZipFile(dataset / ARCHIVES["image_2"]) as images,
          ZipFile(dataset / ARCHIVES["label_2"]) as labels,
          ZipFile(dataset / ARCHIVES["calib"]) as calibration):
        available = {Path(name).stem for name in images.namelist()
                     if name.startswith("training/image_2/") and name.endswith(".png")}
        available &= {Path(name).stem for name in calibration.namelist()
                      if name.startswith("training/calib/") and name.endswith(".txt")}
        selected = choose_ids(labels, available)
        records = []
        original = {}
        for frame_id, role in selected:
            data = {
                "image_2": images.read(f"training/image_2/{frame_id}.png"),
                "label_2": labels.read(f"training/label_2/{frame_id}.txt"),
                "calib": calibration.read(f"training/calib/{frame_id}.txt"),
            }
            original[frame_id] = data
            if data["image_2"][:8] != b"\x89PNG\r\n\x1a\n":
                raise ValueError(f"Invalid PNG for {frame_id}")
            width = int.from_bytes(data["image_2"][16:20], "big")
            height = int.from_bytes(data["image_2"][20:24], "big")
            records.append({
                "frame_id": frame_id, "role": role, "image_size": [width, height],
                "features": features(data["label_2"]),
                "sha256": {kind: digest(blob) for kind, blob in data.items()},
            })

        # Deliberately reverse archive order: the UI must map by filename, not ZIP position.
        with ZipFile(paths["images"], "w", ZIP_DEFLATED) as archive:
            for frame_id, _ in reversed(selected):
                archive.writestr(f"{frame_id}.png", original[frame_id]["image_2"])
        with ZipFile(paths["source"], "w", ZIP_DEFLATED) as archive:
            for frame_id, _ in selected:
                for kind in ("label_2", "calib"):
                    archive.writestr(f"training/{kind}/{frame_id}.txt", original[frame_id][kind])

        shifted_id = "000008" if "000008" in original else None
        shifted_object = None
        with ZipFile(paths["shifted"], "w", ZIP_DEFLATED) as archive:
            for frame_id, _ in selected:
                label_bytes = original[frame_id]["label_2"]
                if frame_id == shifted_id:
                    lines = label_bytes.decode("utf-8").splitlines()
                    candidates = [index for index, line in enumerate(lines)
                                  if line.split()[:1] == ["Car"]]
                    shifted_object = 6 if 5 in candidates else (candidates[-1] + 1 if candidates else None)
                    if shifted_object is not None:
                        fields = lines[shifted_object - 1].split()
                        fields[11] = str(float(fields[11]) + 1.0)
                        lines[shifted_object - 1] = " ".join(fields)
                        label_bytes = ("\n".join(lines) + "\n").encode("utf-8")
                archive.writestr(f"training/label_2/{frame_id}.txt", label_bytes)
                archive.writestr(f"training/calib/{frame_id}.txt", original[frame_id]["calib"])

    manifest = {
        "schema": "m44.qa.fixture.v1", "scope": "local-only real KITTI media",
        "source_archives": {kind: str(dataset / name) for kind, name in ARCHIVES.items()},
        "archive_order": "reverse frame_id in task-images.zip",
        "frames": records,
        "controlled_shift": {"frame_id": shifted_id, "object_id": shifted_object,
                             "parameter": "camera_x_m", "delta": 1.0,
                             "source_unchanged": True},
        "zip_sha256": {key: digest(path.read_bytes()) for key, path in paths.items()
                       if key != "manifest"},
    }
    paths["manifest"].write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                                 encoding="utf-8")
    print(json.dumps({"frames": [(r["frame_id"], r["role"], r["features"])
                                 for r in records],
                      "controlled_shift": manifest["controlled_shift"],
                      "zip_sha256": manifest["zip_sha256"]}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    main(args.dataset, args.out)

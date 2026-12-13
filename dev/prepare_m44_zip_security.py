"""Generate local-only malformed ZIP inputs for the M44 browser QA gate."""

import argparse
import warnings
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def create(output: Path, fixture: Path | None) -> None:
    output.mkdir(parents=True, exist_ok=True)
    cases = {
        "traversal.zip": [("../label_2/000008.txt", "Car")],
        "absolute.zip": [("/label_2/000008.txt", "Car")],
        "duplicate.zip": [("training/label_2/000008.txt", "Car"),
                          ("training/label_2/000008.txt", "Car")],
        "oversized-entry.zip": [("training/label_2/000008.txt", "X" * (1024 * 1024 + 1))],
        "unsupported-only.zip": [("training/label_2/000008.exe", "not a KITTI label")],
        "missing-label.zip": [("training/calib/000008.txt", "P2: " + "1 " * 12)],
        "missing-calibration.zip": [("training/label_2/000008.txt", "")],
        "bad-filename.zip": [("training/label_2/not-six.txt", "Car"),
                             ("training/calib/not-six.txt", "P2: 1 2")],
        "wrong-frame-id.zip": [("training/label_2/999999.txt", "Car"),
                               ("training/calib/999999.txt", "P2: 1 2")],
        "empty-label.zip": [("training/label_2/000008.txt", ""),
                            ("training/calib/000008.txt", "P2: " + "1 " * 12)],
        "invalid-calibration.zip": [("training/label_2/000008.txt", "Car"),
                                  ("training/calib/000008.txt", "P2: 1 2")],
    }
    if fixture is not None:
        with ZipFile(fixture / "kitti-source.zip") as source:
            labels = source.read("training/label_2/000008.txt").decode("utf-8")
            calibration = source.read("training/calib/000008.txt").decode("utf-8")
        lines = labels.splitlines()
        fields = lines[5].split()
        fields[8] = "0"
        lines[5] = " ".join(fields)
        cases["invalid-dimensions.zip"] = [
            ("training/label_2/000008.txt", "\n".join(lines) + "\n"),
            ("training/calib/000008.txt", calibration),
        ]
        cases["malformed-label.zip"] = [
            ("training/label_2/000008.txt", "Car 0 0\n"),
            ("training/calib/000008.txt", calibration),
        ]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        for name, entries in cases.items():
            with ZipFile(output / name, "w", ZIP_DEFLATED) as archive:
                for path, content in entries:
                    archive.writestr(path, content)
    (output / "damaged.zip").write_bytes(b"not a ZIP file")
    print(f"Wrote {len(cases) + 1} local-only ZIP error fixtures to {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--fixture", type=Path)
    args = parser.parse_args()
    create(args.out, args.fixture)

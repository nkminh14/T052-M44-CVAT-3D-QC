# Copyright (C) 2021-2022 Intel Corporation
# Copyright (C) CVAT.ai Corporation
#
# SPDX-License-Identifier: MIT

import json
import math
import os
import zipfile
from pathlib import Path
from typing import BinaryIO

from datumaro.components.dataset import Dataset
from datumaro.components.transformer import ItemTransform

from cvat.apps.dataset_manager.bindings import (
    CommonData,
    GetCVATDataExtractor,
    detect_dataset,
    import_dm_annotations,
)
from cvat.apps.dataset_manager.util import make_zip_archive
from cvat.apps.engine.models import DimensionType

from .registry import dm_env, exporter, importer


class RemoveTrackingInformation(ItemTransform):
    def transform_item(self, item):
        annotations = list(item.annotations)
        for anno in annotations:
            if hasattr(anno, "attributes") and "track_id" in anno.attributes:
                del anno.attributes["track_id"]
        return item.wrap(annotations=annotations)


@exporter(name="Kitti Raw Format", ext="ZIP", version="1.0", dimension=DimensionType.DIM_3D)
def _export_images(dst_file, temp_dir, task_data, save_images=False):
    with GetCVATDataExtractor(
        task_data,
        include_images=save_images,
        format_type="kitti_raw",
        dimension=DimensionType.DIM_3D,
    ) as extractor:
        dataset = Dataset.from_extractors(extractor, env=dm_env)
        dataset.transform(RemoveTrackingInformation)
        dataset.export(temp_dir, "kitti_raw", save_media=save_images, reindex=True)

    make_zip_archive(temp_dir, dst_file)


@importer(name="Kitti Raw Format", ext="ZIP, XML", version="1.0", dimension=DimensionType.DIM_3D)
def _import(src_file: BinaryIO, temp_dir, instance_data, load_data_callback=None, **kwargs):
    if zipfile.is_zipfile(src_file):
        zipfile.ZipFile(src_file).extractall(temp_dir)
        detect_dataset(
            temp_dir, format_name="kitti_raw", importer=dm_env.importers.get("kitti_raw")
        )
        dataset = Dataset.import_from(temp_dir, "kitti_raw", env=dm_env)
    else:
        tmp_src_file_link = Path(temp_dir) / "tracklet_labels.xml"
        tmp_src_file_link.symlink_to(src_file.name)
        dataset = Dataset.import_from(str(tmp_src_file_link.absolute()), "kitti_raw", env=dm_env)

    if load_data_callback is not None:
        load_data_callback(dataset, instance_data)
    import_dm_annotations(dataset, instance_data)


_DEFAULT_KITTI_R0_RECT = [
    9.999239000000e-01, 9.837760000000e-03, -7.445048000000e-03,
    -9.869795000000e-03, 9.999421000000e-01, -4.278459000000e-03,
    7.402527000000e-03, 4.351614000000e-03, 9.999631000000e-01,
]

_DEFAULT_KITTI_TR_VELO_TO_CAM = [
    7.533745000000e-03, -9.999714000000e-01, -6.166020000000e-04, -4.069766000000e-03,
    1.480249000000e-02, 7.280733000000e-04, -9.998902000000e-01, -7.631618000000e-02,
    9.998621000000e-01, 7.523790000000e-03, 1.480755000000e-02, -2.717806000000e-01,
]


def _extract_stem(path_str: str) -> str:
    base = os.path.basename(path_str.replace("\\", "/"))
    stem, _ = os.path.splitext(base)
    return stem.strip()


def _parse_kitti_calib(text: str) -> tuple[list[float], list[float]]:
    r0 = list(_DEFAULT_KITTI_R0_RECT)
    tr = list(_DEFAULT_KITTI_TR_VELO_TO_CAM)
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or ":" not in line:
            continue
        key, rest = line.split(":", 1)
        key = key.strip()
        vals = [float(v) for v in rest.strip().split() if v]
        if key in ("R0_rect", "R_rect") and len(vals) == 9:
            r0 = vals
        elif key in ("Tr_velo_to_cam", "Tr_velo_cam") and len(vals) == 12:
            tr = vals
    return r0, tr


def _camera_box_to_velodyne(
    r0: list[float],
    tr: list[float],
    cam_bottom: tuple[float, float, float],
    dims_hwl: tuple[float, float, float],
    ry_cam: float,
) -> tuple[float, float, float, float, float, float, float, float, float]:
    h, w, l = dims_hwl
    cx, cy_bottom, cz = cam_bottom
    cam_pt = (cx, cy_bottom - h / 2.0, cz)
    unrect = (
        r0[0] * cam_pt[0] + r0[3] * cam_pt[1] + r0[6] * cam_pt[2],
        r0[1] * cam_pt[0] + r0[4] * cam_pt[1] + r0[7] * cam_pt[2],
        r0[2] * cam_pt[0] + r0[5] * cam_pt[1] + r0[8] * cam_pt[2],
    )
    shifted = (unrect[0] - tr[3], unrect[1] - tr[7], unrect[2] - tr[11])
    vx = tr[0] * shifted[0] + tr[4] * shifted[1] + tr[8] * shifted[2]
    vy = tr[1] * shifted[0] + tr[5] * shifted[1] + tr[9] * shifted[2]
    vz = tr[2] * shifted[0] + tr[6] * shifted[1] + tr[10] * shifted[2]

    dir_cam = (math.cos(ry_cam), 0.0, -math.sin(ry_cam))
    dir_unrect = (
        r0[0] * dir_cam[0] + r0[3] * dir_cam[1] + r0[6] * dir_cam[2],
        r0[1] * dir_cam[0] + r0[4] * dir_cam[1] + r0[7] * dir_cam[2],
        r0[2] * dir_cam[0] + r0[5] * dir_cam[1] + r0[8] * dir_cam[2],
    )
    dir_velo_x = tr[0] * dir_unrect[0] + tr[4] * dir_unrect[1] + tr[8] * dir_unrect[2]
    dir_velo_y = tr[1] * dir_unrect[0] + tr[5] * dir_unrect[1] + tr[9] * dir_unrect[2]
    rz = math.atan2(dir_velo_y, dir_velo_x)
    return (vx, vy, vz, 0.0, 0.0, rz, l, w, h)


@importer(
    name="KITTI 3D Detection (label_2)",
    ext="ZIP, TXT",
    version="1.0",
    dimension=DimensionType.DIM_3D,
)
def _import_kitti_3d_label2(
    src_file: BinaryIO, temp_dir, instance_data, load_data_callback=None, **kwargs
):
    calib_by_stem: dict[str, tuple[list[float], list[float]]] = {}
    labels_by_stem: dict[str, str] = {}

    if zipfile.is_zipfile(src_file):
        src_file.seek(0)
        with zipfile.ZipFile(src_file) as zf:
            for member in zf.infolist():
                if member.is_dir() or not member.filename.lower().endswith(".txt"):
                    continue
                norm_path = member.filename.replace("\\", "/")
                if "/__MACOSX/" in f"/{norm_path}":
                    continue
                stem = _extract_stem(norm_path)
                if not stem:
                    continue
                content = zf.read(member).decode("utf-8", errors="replace").lstrip("\ufeff")
                lower_path = norm_path.lower()
                if "calib/" in lower_path or (
                    "P2:" in content and "Tr_velo_to_cam:" in content
                ):
                    calib_by_stem[stem.lower()] = _parse_kitti_calib(content)
                else:
                    labels_by_stem[stem.lower()] = content
    else:
        src_file.seek(0)
        raw_bytes = src_file.read()
        content = (
            raw_bytes.decode("utf-8", errors="replace")
            if isinstance(raw_bytes, (bytes, bytearray))
            else str(raw_bytes)
        ).lstrip("\ufeff")
        stem = _extract_stem(getattr(src_file, "name", "000000.txt")).lower()
        labels_by_stem[stem] = content

    task_labels = {
        lbl["name"].lower(): lbl["name"]
        for _, lbl in instance_data.meta[instance_data.META_FIELD]["labels"]
    }

    stem_to_abs_frames: dict[str, list[int]] = {}
    ordered_abs_frames: list[int] = []
    for abs_frame, info in sorted(instance_data.frame_info.items()):
        ordered_abs_frames.append(abs_frame)
        f_stem = _extract_stem(info.get("path", "")).lower()
        if f_stem:
            stem_to_abs_frames.setdefault(f_stem, []).append(abs_frame)

    if len(labels_by_stem) == 1 and len(ordered_abs_frames) == 1:
        only_text = next(iter(labels_by_stem.values()))
        only_stem = next(iter(stem_to_abs_frames.keys()), next(iter(labels_by_stem.keys())))
        labels_by_stem[only_stem] = only_text

    for stem_key, label_text in labels_by_stem.items():
        matched_frames = stem_to_abs_frames.get(stem_key, [])
        if not matched_frames and stem_key.isdigit():
            idx = int(stem_key)
            if idx in instance_data.frame_info:
                matched_frames = [idx]
        if not matched_frames:
            continue

        r0, tr = calib_by_stem.get(
            stem_key, (_DEFAULT_KITTI_R0_RECT, _DEFAULT_KITTI_TR_VELO_TO_CAM)
        )
        for raw_line in label_text.splitlines():
            parts = raw_line.strip().split()
            if len(parts) < 15:
                continue
            raw_cls = parts[0]
            if raw_cls.lower() == "dontcare":
                continue
            resolved_label = task_labels.get(raw_cls.lower(), raw_cls)
            if resolved_label.lower() not in task_labels:
                continue

            try:
                occluded_val = int(float(parts[2]))
                h, w, l = float(parts[8]), float(parts[9]), float(parts[10])
                cx, cy, cz = float(parts[11]), float(parts[12]), float(parts[13])
                ry = float(parts[14])
            except ValueError:
                continue

            if h <= 0 or w <= 0 or l <= 0:
                continue

            vx, vy, vz, rx, ry_v, rz, sl, sw, sh = _camera_box_to_velodyne(
                r0, tr, (cx, cy, cz), (h, w, l), ry
            )
            pts = (vx, vy, vz, rx, ry_v, rz, sl, sw, sh, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)

            for abs_frame in matched_frames:
                instance_data.add_shape(
                    CommonData.LabeledShape(
                        type="cuboid",
                        frame=abs_frame,
                        label=resolved_label,
                        points=pts,
                        occluded=occluded_val >= 1,
                        attributes=[],
                        source="file",
                    )
                )


@importer(
    name="CVAT 3D JSON",
    ext="JSON",
    version="1.0",
    dimension=DimensionType.DIM_3D,
)
def _import_cvat_3d_json(
    src_file: BinaryIO, temp_dir, instance_data, load_data_callback=None, **kwargs
):
    src_file.seek(0)
    raw = src_file.read()
    payload = json.loads(
        raw.decode("utf-8", errors="replace") if isinstance(raw, (bytes, bytearray)) else raw
    )
    task_labels_list = [
        lbl["name"] for _, lbl in instance_data.meta[instance_data.META_FIELD]["labels"]
    ]
    if not task_labels_list:
        return
    task_labels_lower = {name.lower(): name for name in task_labels_list}
    default_label = task_labels_lower.get("car", task_labels_list[0])

    def _resolve_label(item: dict) -> str:
        lbl_name = item.get("label") or item.get("label_name")
        if isinstance(lbl_name, str) and lbl_name.lower() in task_labels_lower:
            return task_labels_lower[lbl_name.lower()]
        return default_label

    for shape in payload.get("shapes", []):
        if shape.get("type") != "cuboid":
            continue
        pts = tuple(float(v) for v in shape.get("points", []))
        if len(pts) < 9:
            continue
        if len(pts) < 16:
            pts = pts[:9] + (0.0,) * (16 - len(pts[:9]))
        rel_frame = int(shape.get("frame", 0))
        abs_frame = instance_data.abs_frame_id(rel_frame)
        if abs_frame not in instance_data.frame_info:
            continue
        instance_data.add_shape(
            CommonData.LabeledShape(
                type="cuboid",
                frame=abs_frame,
                label=_resolve_label(shape),
                points=pts,
                occluded=bool(shape.get("occluded", False)),
                outside=bool(shape.get("outside", False)),
                attributes=[],
                source="file",
            )
        )

    for track in payload.get("tracks", []):
        lbl = _resolve_label(track)
        tracked_shapes = []
        for shape in track.get("shapes", []):
            if shape.get("type") != "cuboid":
                continue
            pts = tuple(float(v) for v in shape.get("points", []))
            if len(pts) < 9:
                continue
            if len(pts) < 16:
                pts = pts[:9] + (0.0,) * (16 - len(pts[:9]))
            rel_frame = int(shape.get("frame", track.get("frame", 0)))
            abs_frame = instance_data.abs_frame_id(rel_frame)
            if abs_frame not in instance_data.frame_info:
                continue
            tracked_shapes.append(
                CommonData.TrackedShape(
                    type="cuboid",
                    frame=abs_frame,
                    points=pts,
                    occluded=bool(shape.get("occluded", False)),
                    outside=bool(shape.get("outside", False)),
                    keyframe=True,
                    attributes=[],
                    source="file",
                    label=lbl,
                )
            )
        if tracked_shapes:
            instance_data.add_track(
                CommonData.Track(
                    label=lbl,
                    group=int(track.get("group", 0) or 0),
                    source="file",
                    shapes=tracked_shapes,
                )
            )

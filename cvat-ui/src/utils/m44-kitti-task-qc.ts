// SPDX-License-Identifier: MIT

// KITTI Object ground-truth pairs: unlike the live CVAT cuboid checker,
// both annotations belong to the same Car line and are never matched by IoU.
export type Point = [number, number];
export type Box = [number, number, number, number];
export type Status = 'FLAG' | 'PASS' | 'REVIEW';

export interface Pair {
    objectId: number;
    status: Status;
    reason: string;
    iou: number | null;
    meanEdgeErrorPx: number | null;
    bbox: Box;
    corners: Point[];
    projectedBox: Box | null;
    clippedProjectedBox: Box | null;
    dimensionsHwl: [number, number, number] | null;
    locationCamera: [number, number, number] | null;
    rotationY: number | null;
}

export interface Candidate {
    frame: number;
    kittiId: string;
    jobId: number;
    pair: Pair;
}

export interface Sources {
    labels?: string;
    calibration?: string;
}

export const EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6],
    [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7],
];

export function kittiFrameId(filename: string): string | null {
    return filename.match(/(?:^|[/\\])(\d{6})\.(?:png|jpe?g|pcd|bin)$/i)?.[1] ?? null;
}

// Context image keys from CVAT's decoder omit the final extension.
export function kittiContextId(name: string): string | null {
    return kittiFrameId(name) ?? name.match(/(?:^|[/\\])(\d{6})$/)?.[1] ?? null;
}

export function indexSources(entries: { path: string; text: string }[]): Map<string, Sources> {
    const frames = new Map<string, Sources>();
    for (const entry of entries) {
        const path = entry.path.replace(/\\/g, '/');
        if (path.startsWith('/') || path.includes('//') || path.split('/').some((segment) =>
            segment === '..' || segment === '.' || segment.includes(':') || segment.includes('\0'))) {
            throw new Error(`Đường dẫn KITTI không hợp lệ: ${path}`);
        }
        if (/(?:^|\/)testing\//i.test(path)) continue;
        const found = path.match(/(?:^|\/)(label_2|calib)\/(\d{6})\.txt$/i);
        if (!found) continue;
        const [, directory, id] = found;
        const key = directory.toLowerCase() === 'calib' ? 'calibration' : 'labels';
        const frame = frames.get(id) ?? {};
        if (frame[key] !== undefined) throw new Error(`Trùng tệp ${directory}/${id}.txt`);
        frame[key] = entry.text;
        frames.set(id, frame);
    }
    return frames;
}

function clippedBox(box: Box, width: number, height: number): Box {
    return box.map((item, index) => Math.max(0, Math.min(item, (index % 2 ? height : width) - 1))) as Box;
}

function area(box: Box): number {
    return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
}

export function checkPairs(labels: string, calibration: string, width: number, height: number,
    threshold: number): Pair[] {
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error('Ngưỡng IoU phải thuộc [0, 1].');
    if (width < 2 || height < 2) throw new Error('Kích thước ảnh không hợp lệ.');
    const lines = calibration.split(/\r?\n/).filter((line) => /^\s*P2\s*:/.test(line));
    const p2 = lines.length === 1 ? lines[0].split(':')[1].trim().split(/\s+/).map(Number) : [];
    if (p2.length !== 12 || !p2.every(Number.isFinite)) throw new Error('Thiếu hoặc sai ma trận P2.');

    return labels.split(/\r?\n/).flatMap((line, index): Pair[] => {
        const [kind, ...values] = line.trim().split(/\s+/);
        if (kind !== 'Car') return [];
        const [truncated, occluded, alpha, left, top, right, bottom, h, w, length, x, y, z, yaw] = values.map(Number);
        const bbox: Box = [left, top, right, bottom];
        const pair: Pair = {
            objectId: index + 1, status: 'REVIEW', reason: 'Hình học không hợp lệ', bbox, iou: null,
            meanEdgeErrorPx: null, corners: [], projectedBox: null, clippedProjectedBox: null,
            dimensionsHwl: null, locationCamera: null, rotationY: null,
        };
        if (values.length !== 14) { pair.reason = 'Dòng Car thiếu hoặc thừa trường'; return [pair]; }
        if (!Number.isFinite(alpha) || !Number.isInteger(occluded) ||
            occluded < 0 || occluded > 3 || !(truncated >= 0 && truncated <= 1)) {
            pair.reason = 'Truncated/occluded/alpha không hợp lệ'; return [pair];
        }
        if (![...bbox, h, w, length, x, y, z, yaw].every(Number.isFinite)) {
            pair.reason = 'Giá trị hình học không hữu hạn'; return [pair];
        }
        if (h <= 0 || w <= 0 || length <= 0) {
            pair.reason = 'Kích thước H/W/L phải dương'; return [pair];
        }
        if (area(bbox) <= 0) { pair.reason = 'Bbox 2D rỗng hoặc đảo chiều'; return [pair]; }
        pair.dimensionsHwl = [h, w, length];
        pair.locationCamera = [x, y, z];
        pair.rotationY = yaw;

        const halfL = length / 2;
        const halfW = w / 2;
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        const base = [[halfL, halfW], [halfL, -halfW], [-halfL, -halfW], [-halfL, halfW]];
        const corners: Point[] = [];
        for (const dy of [0, -h]) {
            for (const [dx, dz] of base) {
                const cameraX = c * dx + s * dz + x;
                const cameraY = dy + y;
                const cameraZ = -s * dx + c * dz + z;
                const q = [0, 4, 8].map((i) => (
                    p2[i] * cameraX + p2[i + 1] * cameraY + p2[i + 2] * cameraZ + p2[i + 3]
                ));
                if (cameraZ <= 0.01 || q[2] <= 0 || !q.every(Number.isFinite)) {
                    pair.reason = 'Đỉnh ở sau camera hoặc phép chiếu không hợp lệ'; return [pair];
                }
                const uv: Point = [q[0] / q[2], q[1] / q[2]];
                if (!uv.every(Number.isFinite)) {
                    pair.reason = 'Tọa độ chiếu không hữu hạn'; return [pair];
                }
                corners.push(uv);
            }
        }
        pair.corners = corners;
        const xs = corners.map(([u]) => u);
        const ys = corners.map(([, v]) => v);
        const a = clippedBox(bbox, width, height);
        pair.projectedBox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        const b = clippedBox(pair.projectedBox, width, height);
        pair.clippedProjectedBox = b;
        if (!area(a) || !area(b)) { pair.reason = 'Bbox sau khi cắt theo ảnh bị rỗng'; return [pair]; }
        const intersection = area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
        pair.iou = intersection / (area(a) + area(b) - intersection);
        pair.meanEdgeErrorPx = a.reduce((sum, edge, i) => sum + Math.abs(edge - b[i]), 0) / 4;
        if (occluded || truncated) {
            pair.reason = [occluded ? `Che khuất (${occluded})` : '', truncated ? `Cắt biên (${truncated})` : '']
                .filter(Boolean).join(' · ');
        } else {
            pair.status = pair.iou < threshold ? 'FLAG' : 'PASS';
            pair.reason = pair.status === 'FLAG' ? 'IoU dưới ngưỡng' : 'IoU đạt ngưỡng';
        }
        return [pair];
    });
}

export function rankedFlags(rows: Candidate[]): Candidate[] {
    return rows.filter(({ pair }) => pair.status === 'FLAG').sort((a, b) => (
        (a.pair.iou ?? 1) - (b.pair.iou ?? 1) || a.frame - b.frame || a.pair.objectId - b.pair.objectId
    ));
}

// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import {
    camera,
    M44CalibMatrices,
    M44KittiRef,
    M44Scene,
    project,
    Vec2,
} from './m44-cuboid-qc';

export type LiveGTStatus = 'pass' | 'warn' | 'fail';

export const LIVE_GT_COLORS: Record<LiveGTStatus, string> = {
    pass: '#52c41a',
    warn: '#faad14',
    fail: '#ff4d4f',
};

export interface LiveGTStateLike {
    clientID: number | null;
    serverID?: number | null;
    shapeType?: string;
    objectType?: string;
    points?: number[] | null;
    rotation?: number;
    outside?: boolean;
    hidden?: boolean;
    isGroundTruth?: boolean;
    elements?: LiveGTStateLike[];
    label?: {
        id?: number;
        name?: string;
        color?: string;
    };
}

export interface LiveGTOverride {
    clientID: number;
    shapeType?: string;
    points: number[];
    rotation?: number;
}

export interface LiveGTDrawPreview {
    shapeType: string;
    points: number[];
    rotation?: number;
    labelID?: number | null;
    labelName?: string;
    redraw?: number | null;
}

export interface LiveGTObjectEvaluation {
    clientID: number;
    shapeType: string;
    labelName: string;
    status: LiveGTStatus;
    color: string;
    matchedGtClientID: number | null;
    matchedGtLabelName: string | null;
    labelMatched: boolean;
    primaryMetric: number; // 0..1 (IoU 2D, 3D IoU, or proximity score)
    secondaryMetric: number | null; // e.g. BEV IoU in 3D or Center norm % in 2D
    score100: number; // 0..100
    centerDist: number | null; // px in 2D, meters in 3D
    centerNormPct: number | null; // % of GT diagonal in 2D
    yawDiffDeg: number | null; // degrees in 3D
    areaOrVolRatio: number | null;
    hint: string;
    badgeText: string;
    detailText: string;
    bbox2D: [number, number, number, number] | null;
}

export interface LiveGTMissingRef {
    gtClientID: number;
    shapeType: string;
    labelName: string;
    points: number[];
    rotation: number;
    bbox2D: [number, number, number, number] | null;
}

export interface LiveGTFrameComparison {
    hasGroundTruth: boolean;
    totalGtCount: number;
    totalUserCount: number;
    passCount: number;
    warnCount: number;
    failCount: number;
    missingCount: number;
    meanScore100: number | null;
    meanPrimaryMetric: number | null;
    byClientID: Record<number, LiveGTObjectEvaluation>;
    statusColorsByClientID: Record<number, string>;
    evaluations: LiveGTObjectEvaluation[];
    missingRefs: LiveGTMissingRef[];
    previewEvaluation: Omit<LiveGTObjectEvaluation, 'clientID'> | null;
}

function clipConvexPolygon(subject: Vec2[], clipper: Vec2[]): Vec2[] {
    let output = subject.slice();
    if (!output.length || clipper.length < 3) return [];

    // Ensure clipper winding is consistent (compute signed area)
    let signedArea = 0;
    for (let i = 0; i < clipper.length; i++) {
        const a = clipper[i];
        const b = clipper[(i + 1) % clipper.length];
        signedArea += a[0] * b[1] - b[0] * a[1];
    }
    const sign = signedArea >= 0 ? 1 : -1;

    for (let i = 0; i < clipper.length; i++) {
        const cp1 = clipper[i];
        const cp2 = clipper[(i + 1) % clipper.length];
        const input = output;
        output = [];
        if (!input.length) break;

        const isInside = (p: Vec2): boolean => (
            sign * ((cp2[0] - cp1[0]) * (p[1] - cp1[1]) - (cp2[1] - cp1[1]) * (p[0] - cp1[0])) >= -1e-9
        );

        const intersect = (s: Vec2, e: Vec2): Vec2 => {
            const dc: Vec2 = [cp1[0] - cp2[0], cp1[1] - cp2[1]];
            const dp: Vec2 = [s[0] - e[0], s[1] - e[1]];
            const n1 = cp1[0] * cp2[1] - cp1[1] * cp2[0];
            const n2 = s[0] * e[1] - s[1] * e[0];
            const denom = dc[0] * dp[1] - dc[1] * dp[0];
            if (Math.abs(denom) < 1e-12) return s;
            return [
                (n1 * dp[0] - n2 * dc[0]) / denom,
                (n1 * dp[1] - n2 * dc[1]) / denom,
            ];
        };

        let s = input[input.length - 1];
        for (const e of input) {
            if (isInside(e)) {
                if (!isInside(s)) {
                    output.push(intersect(s, e));
                }
                output.push(e);
            } else if (isInside(s)) {
                output.push(intersect(s, e));
            }
            s = e;
        }
    }
    return output;
}

function polygonAreaAbs(poly: Vec2[]): number {
    if (poly.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        sum += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(sum) * 0.5;
}

function pointInPolygon(px: number, py: number, poly: Vec2[]): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0];
        const yi = poly[i][1];
        const xj = poly[j][0];
        const yj = poly[j][1];
        const intersect = ((yi > py) !== (yj > py)) &&
            (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

function rotatedRectCorners(xtl: number, ytl: number, xbr: number, ybr: number, deg: number): Vec2[] {
    const cx = (xtl + xbr) * 0.5;
    const cy = (ytl + ybr) * 0.5;
    const hw = Math.abs(xbr - xtl) * 0.5;
    const hh = Math.abs(ybr - ytl) * 0.5;
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const local: Vec2[] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
    return local.map(([lx, ly]) => [cx + lx * c - ly * s, cy + lx * s + ly * c]);
}

function convexHull2D(pts: Vec2[]): Vec2[] {
    if (pts.length <= 3) return pts.slice();
    const sorted = pts.slice().sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
    const cross = (o: Vec2, a: Vec2, b: Vec2): number => (
        (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    );
    const lower: Vec2[] = [];
    for (const p of sorted) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
            lower.pop();
        }
        lower.push(p);
    }
    const upper: Vec2[] = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
        const p = sorted[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
            upper.pop();
        }
        upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
}

export function extract2DBBox(
    shapeType: string,
    points: number[],
    rotation = 0,
): [number, number, number, number] | null {
    if (!points || points.length < 2) return null;
    if (shapeType === 'rectangle' && points.length >= 4) {
        if (!rotation) {
            const x1 = Math.min(points[0], points[2]);
            const y1 = Math.min(points[1], points[3]);
            const x2 = Math.max(points[0], points[2]);
            const y2 = Math.max(points[1], points[3]);
            return [x1, y1, x2, y2];
        }
        const corners = rotatedRectCorners(points[0], points[1], points[2], points[3], rotation);
        const xs = corners.map((p) => p[0]);
        const ys = corners.map((p) => p[1]);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    if (shapeType === 'ellipse' && points.length >= 4) {
        const [cx, cy, rightX, topY] = points;
        const rx = Math.abs(rightX - cx);
        const ry = Math.abs(cy - topY);
        if (!rotation) {
            return [cx - rx, cy - ry, cx + rx, cy + ry];
        }
        const corners = rotatedRectCorners(cx - rx, cy - ry, cx + rx, cy + ry, rotation);
        const xs = corners.map((p) => p[0]);
        const ys = corners.map((p) => p[1]);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    if (shapeType === 'mask' && points.length >= 4) {
        const tail = points.slice(-4);
        return [
            Math.min(tail[0], tail[2]),
            Math.min(tail[1], tail[3]),
            Math.max(tail[0], tail[2]),
            Math.max(tail[1], tail[3]),
        ];
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < points.length; i += 2) {
        const x = points[i];
        const y = points[i + 1];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minX)) return null;
    return [minX, minY, maxX, maxY];
}

function shapeToPolygon2D(shapeType: string, points: number[], rotation = 0): Vec2[] | null {
    if (shapeType === 'rectangle' && points.length >= 4) {
        return rotatedRectCorners(points[0], points[1], points[2], points[3], rotation);
    }
    if (shapeType === 'ellipse' && points.length >= 4) {
        const [cx, cy, rightX, topY] = points;
        const rx = Math.abs(rightX - cx);
        const ry = Math.abs(cy - topY);
        const rad = (rotation * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const poly: Vec2[] = [];
        const N = 24;
        for (let i = 0; i < N; i++) {
            const ang = (2 * Math.PI * i) / N;
            const lx = rx * Math.cos(ang);
            const ly = ry * Math.sin(ang);
            poly.push([cx + lx * c - ly * s, cy + lx * s + ly * c]);
        }
        return poly;
    }
    if (shapeType === 'polygon' && points.length >= 6) {
        const poly: Vec2[] = [];
        for (let i = 0; i + 1 < points.length; i += 2) {
            poly.push([points[i], points[i + 1]]);
        }
        return poly;
    }
    if (shapeType === 'cuboid' && points.length >= 8) {
        const pts: Vec2[] = [];
        for (let i = 0; i + 1 < points.length; i += 2) {
            pts.push([points[i], points[i + 1]]);
        }
        return convexHull2D(pts);
    }
    if (shapeType === 'mask' && points.length >= 4) {
        const tail = points.slice(-4);
        return rotatedRectCorners(tail[0], tail[1], tail[2], tail[3], 0);
    }
    return null;
}

function bboxIoU2D(a: [number, number, number, number], b: [number, number, number, number]): {
    iou: number;
    areaA: number;
    areaB: number;
} {
    const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
    const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
    const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
    const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const inter = ix * iy;
    const union = areaA + areaB - inter;
    return {
        iou: union > 1e-9 ? inter / union : 0,
        areaA,
        areaB,
    };
}

function rasterPolygonIoU(
    polyA: Vec2[],
    boxA: [number, number, number, number],
    polyB: Vec2[],
    boxB: [number, number, number, number],
): { iou: number; areaRatio: number } {
    const ix = Math.min(boxA[2], boxB[2]) - Math.max(boxA[0], boxB[0]);
    const iy = Math.min(boxA[3], boxB[3]) - Math.max(boxA[1], boxB[1]);
    const areaA = polygonAreaAbs(polyA);
    const areaB = polygonAreaAbs(polyB);
    const areaRatio = areaB > 1e-6 ? areaA / areaB : 1;
    if (ix <= 0 || iy <= 0) {
        return { iou: 0, areaRatio };
    }

    const ux1 = Math.min(boxA[0], boxB[0]);
    const uy1 = Math.min(boxA[1], boxB[1]);
    const ux2 = Math.max(boxA[2], boxB[2]);
    const uy2 = Math.max(boxA[3], boxB[3]);
    const uw = ux2 - ux1;
    const uh = uy2 - uy1;
    if (uw <= 1e-6 || uh <= 1e-6) {
        return { iou: 0, areaRatio };
    }

    const GRID = 56;
    let interCount = 0;
    let unionCount = 0;
    for (let gy = 0; gy < GRID; gy++) {
        const py = uy1 + ((gy + 0.5) / GRID) * uh;
        for (let gx = 0; gx < GRID; gx++) {
            const px = ux1 + ((gx + 0.5) / GRID) * uw;
            const inA = px >= boxA[0] && px <= boxA[2] && py >= boxA[1] && py <= boxA[3] &&
                pointInPolygon(px, py, polyA);
            const inB = px >= boxB[0] && px <= boxB[2] && py >= boxB[1] && py <= boxB[3] &&
                pointInPolygon(px, py, polyB);
            if (inA && inB) interCount++;
            if (inA || inB) unionCount++;
        }
    }
    return {
        iou: unionCount > 0 ? interCount / unionCount : 0,
        areaRatio,
    };
}

function extractPointList2D(state: LiveGTStateLike, overridePts?: number[]): Vec2[] {
    if (state.shapeType === 'skeleton' && !overridePts && Array.isArray(state.elements)) {
        const pts: Vec2[] = [];
        for (const el of state.elements) {
            if (!el.outside && Array.isArray(el.points) && el.points.length >= 2) {
                pts.push([el.points[0], el.points[1]]);
            }
        }
        return pts;
    }
    const raw = overridePts || state.points || [];
    const pts: Vec2[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
        pts.push([raw[i], raw[i + 1]]);
    }
    return pts;
}

function resamplePolyline(pts: Vec2[], targetSamples = 24): Vec2[] {
    if (pts.length <= 1) return pts.slice();
    const segLens: number[] = [];
    let total = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
        const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
        segLens.push(len);
        total += len;
    }
    if (total <= 1e-6) return [pts[0]];
    const out: Vec2[] = [pts[0]];
    for (let s = 1; s < targetSamples - 1; s++) {
        const target = (s / (targetSamples - 1)) * total;
        let acc = 0;
        for (let i = 0; i < segLens.length; i++) {
            if (acc + segLens[i] >= target) {
                const t = segLens[i] > 1e-9 ? (target - acc) / segLens[i] : 0;
                out.push([
                    pts[i][0] + t * (pts[i + 1][0] - pts[i][0]),
                    pts[i][1] + t * (pts[i + 1][1] - pts[i][1]),
                ]);
                break;
            }
            acc += segLens[i];
        }
    }
    out.push(pts[pts.length - 1]);
    return out;
}

function comparePointSets2D(
    ptsA: Vec2[],
    ptsB: Vec2[],
    ordered: boolean,
): { score: number; meanDistPx: number } {
    if (!ptsA.length || !ptsB.length) return { score: 0, meanDistPx: Infinity };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of ptsB) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    }
    const diag = Math.max(24, Math.hypot(maxX - minX, maxY - minY));
    const scale = Math.max(12, diag * 0.08);

    if (ordered && ptsA.length === ptsB.length) {
        let sum = 0;
        for (let i = 0; i < ptsA.length; i++) {
            sum += Math.hypot(ptsA[i][0] - ptsB[i][0], ptsA[i][1] - ptsB[i][1]);
        }
        const meanDistPx = sum / ptsA.length;
        return { score: Math.exp(-meanDistPx / scale), meanDistPx };
    }

    const nearestMean = (src: Vec2[], dst: Vec2[]): number => {
        let sum = 0;
        for (const p of src) {
            let best = Infinity;
            for (const q of dst) {
                const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
                if (d < best) best = d;
            }
            sum += best;
        }
        return sum / src.length;
    };

    const meanDistPx = 0.5 * (nearestMean(ptsA, ptsB) + nearestMean(ptsB, ptsA));
    return {
        score: Math.exp(-meanDistPx / scale),
        meanDistPx,
    };
}

export function compute3DCuboidMetrics(ptsA: number[], ptsB: number[]): {
    iou3d: number;
    bevIou: number;
    centerDist3d: number;
    yawDiffDeg: number;
    volRatio: number;
} {
    const [xA, yA, zA, , , rzA, lA, wA, hA] = ptsA;
    const [xB, yB, zB, , , rzB, lB, wB, hB] = ptsB;

    const centerDist3d = Math.hypot(xA - xB, yA - yB, zA - zB);

    const bevCorners = (cx: number, cy: number, l: number, w: number, rz: number): Vec2[] => {
        const hl = Math.max(1e-4, Math.abs(l) * 0.5);
        const hw = Math.max(1e-4, Math.abs(w) * 0.5);
        const c = Math.cos(rz);
        const s = Math.sin(rz);
        const local: Vec2[] = [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]];
        return local.map(([lx, ly]) => [cx + lx * c - ly * s, cy + lx * s + ly * c]);
    };

    const polyA = bevCorners(xA, yA, lA, wA, rzA);
    const polyB = bevCorners(xB, yB, lB, wB, rzB);
    const clipped = clipConvexPolygon(polyA, polyB);
    const interBev = polygonAreaAbs(clipped);
    const areaA = Math.max(1e-6, Math.abs(lA * wA));
    const areaB = Math.max(1e-6, Math.abs(lB * wB));
    const unionBev = areaA + areaB - interBev;
    const bevIou = unionBev > 1e-9 ? interBev / unionBev : 0;

    const zMinA = zA - Math.abs(hA) * 0.5;
    const zMaxA = zA + Math.abs(hA) * 0.5;
    const zMinB = zB - Math.abs(hB) * 0.5;
    const zMaxB = zB + Math.abs(hB) * 0.5;
    const zOverlap = Math.max(0, Math.min(zMaxA, zMaxB) - Math.max(zMinA, zMinB));

    const interVol = interBev * zOverlap;
    const volA = Math.max(1e-6, areaA * Math.abs(hA));
    const volB = Math.max(1e-6, areaB * Math.abs(hB));
    const unionVol = volA + volB - interVol;
    const iou3d = unionVol > 1e-9 ? interVol / unionVol : 0;

    let rawYaw = Math.abs(((rzA - rzB) * 180) / Math.PI) % 360;
    if (rawYaw > 180) rawYaw = 360 - rawYaw;

    return {
        iou3d,
        bevIou,
        centerDist3d,
        yawDiffDeg: rawYaw,
        volRatio: volB > 1e-6 ? volA / volB : 1,
    };
}

interface CandidatePairMetric {
    userIdx: number;
    gtIdx: number;
    rank: number;
    primaryMetric: number;
    secondaryMetric: number | null;
    centerDist: number | null;
    centerNormPct: number | null;
    yawDiffDeg: number | null;
    areaOrVolRatio: number | null;
    labelMatched: boolean;
}

function measurePair(
    dimension: '2d' | '3d',
    uState: LiveGTStateLike,
    uPoints: number[],
    uRotation: number,
    gState: LiveGTStateLike,
    gPoints: number[],
    gRotation: number,
): Omit<CandidatePairMetric, 'userIdx' | 'gtIdx'> | null {
    const uLabel = (uState.label?.name || '').trim();
    const gLabel = (gState.label?.name || '').trim();
    const labelMatched = !uLabel || !gLabel || uLabel.toLowerCase() === gLabel.toLowerCase();

    if (dimension === '3d') {
        if (uPoints.length < 9 || gPoints.length < 9) return null;
        const m = compute3DCuboidMetrics(uPoints, gPoints);
        const gate = Math.max(2.0, 0.85 * Math.max(gPoints[6], gPoints[7], 2.0));
        if (m.iou3d <= 0 && m.bevIou <= 0 && m.centerDist3d > gate) {
            return null;
        }
        const distScore = Math.max(0, 1 - m.centerDist3d / gate);
        const rank = 0.65 * m.iou3d + 0.25 * m.bevIou + 0.10 * distScore + (labelMatched ? 0.04 : 0);
        return {
            rank,
            primaryMetric: m.iou3d,
            secondaryMetric: m.bevIou,
            centerDist: m.centerDist3d,
            centerNormPct: null,
            yawDiffDeg: m.yawDiffDeg,
            areaOrVolRatio: m.volRatio,
            labelMatched,
        };
    }

    // 2D comparison
    const uType = uState.shapeType || 'rectangle';
    const gType = gState.shapeType || 'rectangle';

    const isLineOrPoint = (t: string): boolean => (
        t === 'polyline' || t === 'points' || t === 'skeleton'
    );

    if (isLineOrPoint(uType) || isLineOrPoint(gType)) {
        if (uType !== gType) return null;
        let ptsA = extractPointList2D(uState, uPoints);
        let ptsB = extractPointList2D(gState, gPoints);
        if (uType === 'polyline') {
            ptsA = resamplePolyline(ptsA, 24);
            ptsB = resamplePolyline(ptsB, 24);
        }
        const { score, meanDistPx } = comparePointSets2D(ptsA, ptsB, uType === 'skeleton');
        if (score < 0.08) return null;
        return {
            rank: score + (labelMatched ? 0.05 : 0),
            primaryMetric: score,
            secondaryMetric: null,
            centerDist: meanDistPx,
            centerNormPct: null,
            yawDiffDeg: null,
            areaOrVolRatio: null,
            labelMatched,
        };
    }

    const boxA = extract2DBBox(uType, uPoints, uRotation);
    const boxB = extract2DBBox(gType, gPoints, gRotation);
    if (!boxA || !boxB) return null;

    const cxA = (boxA[0] + boxA[2]) * 0.5;
    const cyA = (boxA[1] + boxA[3]) * 0.5;
    const cxB = (boxB[0] + boxB[2]) * 0.5;
    const cyB = (boxB[1] + boxB[3]) * 0.5;
    const centerDist = Math.hypot(cxA - cxB, cyA - cyB);
    const diagB = Math.max(1, Math.hypot(boxB[2] - boxB[0], boxB[3] - boxB[1]));
    const centerNormPct = (centerDist / diagB) * 100;

    let iou = 0;
    let areaRatio = 1;

    if (uType === 'rectangle' && gType === 'rectangle' && !uRotation && !gRotation) {
        const res = bboxIoU2D(boxA, boxB);
        iou = res.iou;
        areaRatio = res.areaB > 1e-6 ? res.areaA / res.areaB : 1;
    } else if (uType === 'rectangle' && gType === 'rectangle') {
        const polyA = rotatedRectCorners(uPoints[0], uPoints[1], uPoints[2], uPoints[3], uRotation);
        const polyB = rotatedRectCorners(gPoints[0], gPoints[1], gPoints[2], gPoints[3], gRotation);
        const inter = polygonAreaAbs(clipConvexPolygon(polyA, polyB));
        const aA = polygonAreaAbs(polyA);
        const aB = polygonAreaAbs(polyB);
        const union = aA + aB - inter;
        iou = union > 1e-9 ? inter / union : 0;
        areaRatio = aB > 1e-6 ? aA / aB : 1;
    } else {
        const polyA = shapeToPolygon2D(uType, uPoints, uRotation);
        const polyB = shapeToPolygon2D(gType, gPoints, gRotation);
        if (polyA && polyB) {
            const res = rasterPolygonIoU(polyA, boxA, polyB, boxB);
            iou = res.iou;
            areaRatio = res.areaRatio;
        } else {
            const res = bboxIoU2D(boxA, boxB);
            iou = res.iou;
            areaRatio = res.areaB > 1e-6 ? res.areaA / res.areaB : 1;
        }
    }

    if (iou <= 0 && centerDist > diagB * 0.85) {
        return null;
    }

    const rank = iou + Math.max(0, 0.12 * (1 - centerDist / (diagB * 0.9))) + (labelMatched ? 0.05 : 0);
    return {
        rank,
        primaryMetric: iou,
        secondaryMetric: centerNormPct,
        centerDist,
        centerNormPct,
        yawDiffDeg: null,
        areaOrVolRatio: areaRatio,
        labelMatched,
    };
}

function buildEvaluationRecord(
    dimension: '2d' | '3d',
    clientID: number,
    shapeType: string,
    labelName: string,
    bbox2D: [number, number, number, number] | null,
    matchedGt: { clientID: number | null; labelName: string } | null,
    pair: Omit<CandidatePairMetric, 'userIdx' | 'gtIdx'> | null,
    passThreshold: number,
): LiveGTObjectEvaluation {
    if (!matchedGt || !pair) {
        return {
            clientID,
            shapeType,
            labelName,
            status: 'fail',
            color: LIVE_GT_COLORS.fail,
            matchedGtClientID: null,
            matchedGtLabelName: null,
            labelMatched: false,
            primaryMetric: 0,
            secondaryMetric: null,
            score100: 0,
            centerDist: null,
            centerNormPct: null,
            yawDiffDeg: null,
            areaOrVolRatio: null,
            hint: 'Không có hộp mẫu tương ứng (hộp thừa)',
            badgeText: `✕ Lệch · Không có mẫu (${labelName || shapeType})`,
            detailText: 'Hộp đang vẽ/chọn không khớp với đối tượng nào trong bộ label mẫu của frame này.',
            bbox2D,
        };
    }

    const score100 = pair.primaryMetric * 100;
    const warnThreshold = Math.max(0.20, passThreshold * 0.62);

    let status: LiveGTStatus = 'fail';
    let hint = '';

    if (dimension === '3d') {
        const flipped180 = (pair.yawDiffDeg ?? 0) > 135;
        const yawWarn = (pair.yawDiffDeg ?? 0) > 25;
        const geomPass = pair.primaryMetric >= passThreshold ||
            ((pair.secondaryMetric ?? 0) >= Math.min(0.95, passThreshold + 0.15) &&
                pair.primaryMetric >= passThreshold * 0.85);

        if (!pair.labelMatched) {
            status = geomPass ? 'warn' : 'fail';
            hint = `Sai nhãn (${labelName} ≠ mẫu ${matchedGt.labelName})`;
        } else if (flipped180) {
            status = 'warn';
            hint = `Ngược hướng đầu xe ~${(pair.yawDiffDeg ?? 180).toFixed(0)}°`;
        } else if (geomPass && !yawWarn) {
            status = 'pass';
            hint = 'Khớp chuẩn 3D';
        } else if (geomPass && yawWarn) {
            status = 'warn';
            hint = `Lệch góc Yaw ${(pair.yawDiffDeg ?? 0).toFixed(1)}°`;
        } else if (pair.primaryMetric >= warnThreshold || (pair.secondaryMetric ?? 0) >= 0.40) {
            status = 'warn';
            if ((pair.areaOrVolRatio ?? 1) > 1.25) {
                hint = `Hộp quá rộng (${((pair.areaOrVolRatio ?? 1) * 100).toFixed(0)}%)`;
            } else if ((pair.areaOrVolRatio ?? 1) < 0.78) {
                hint = `Hộp quá hẹp (${((pair.areaOrVolRatio ?? 1) * 100).toFixed(0)}%)`;
            } else {
                hint = `Cần căn chỉnh thêm (ΔTâm ${(pair.centerDist ?? 0).toFixed(2)}m)`;
            }
        } else {
            status = 'fail';
            hint = `Lệch nhiều (3D IoU ${(pair.primaryMetric * 100).toFixed(1)}%)`;
        }

        const icon = status === 'pass' ? '✓ Đạt' : status === 'warn' ? '⚠ Chỉnh' : '✕ Lệch';
        const bevTxt = pair.secondaryMetric !== null ? `BEV ${(pair.secondaryMetric * 100).toFixed(1)}%` : '';
        const badgeText = `${icon} · 3D IoU ${score100.toFixed(1)}% · ${bevTxt} · Δ${(pair.centerDist ?? 0).toFixed(2)}m` +
            (pair.yawDiffDeg !== null ? ` · ΔYaw ${pair.yawDiffDeg.toFixed(1)}°` : '');
        const detailText = `${hint} · Mẫu ${matchedGt.labelName}${matchedGt.clientID !== null ? ` #${matchedGt.clientID}` : ''}`;

        return {
            clientID,
            shapeType,
            labelName,
            status,
            color: LIVE_GT_COLORS[status],
            matchedGtClientID: matchedGt.clientID,
            matchedGtLabelName: matchedGt.labelName,
            labelMatched: pair.labelMatched,
            primaryMetric: pair.primaryMetric,
            secondaryMetric: pair.secondaryMetric,
            score100,
            centerDist: pair.centerDist,
            centerNormPct: null,
            yawDiffDeg: pair.yawDiffDeg,
            areaOrVolRatio: pair.areaOrVolRatio,
            hint,
            badgeText,
            detailText,
            bbox2D,
        };
    }

    // 2D status & badge formatting
    const isPointOrLine = shapeType === 'polyline' || shapeType === 'points' || shapeType === 'skeleton';
    const metricLabel = isPointOrLine ? 'Khớp' : 'IoU';

    if (!pair.labelMatched) {
        status = pair.primaryMetric >= passThreshold ? 'warn' : 'fail';
        hint = `Sai nhãn (${labelName} ≠ ${matchedGt.labelName})`;
    } else if (pair.primaryMetric >= passThreshold) {
        status = 'pass';
        hint = 'Đạt ngưỡng chuẩn';
    } else if (pair.primaryMetric >= warnThreshold) {
        status = 'warn';
        if (!isPointOrLine && (pair.areaOrVolRatio ?? 1) > 1.24) {
            hint = `Quá rộng (${((pair.areaOrVolRatio ?? 1) * 100).toFixed(0)}%)`;
        } else if (!isPointOrLine && (pair.areaOrVolRatio ?? 1) < 0.78) {
            hint = `Quá hẹp (${((pair.areaOrVolRatio ?? 1) * 100).toFixed(0)}%)`;
        } else {
            hint = `Lệch nhẹ Δ${(pair.centerDist ?? 0).toFixed(1)}px`;
        }
    } else {
        status = 'fail';
        if (!isPointOrLine && (pair.areaOrVolRatio ?? 1) > 1.30) {
            hint = 'Quá rộng · lệch khung';
        } else if (!isPointOrLine && (pair.areaOrVolRatio ?? 1) < 0.72) {
            hint = 'Quá hẹp · thiếu vùng';
        } else {
            hint = `Lệch vị trí Δ${(pair.centerDist ?? 0).toFixed(1)}px`;
        }
    }

    const icon = status === 'pass' ? '✓ Đạt' : status === 'warn' ? '⚠ Chỉnh' : '✕ Lệch';
    const distPart = pair.centerDist !== null ? ` · Δ${pair.centerDist.toFixed(1)}px` : '';
    const extraHint = !pair.labelMatched ? ` · ${hint}` : (status !== 'pass' ? ` · ${hint}` : '');
    const badgeText = `${icon} · ${metricLabel} ${score100.toFixed(1)}%${distPart}${extraHint}`;
    const detailText = `${hint} · Mẫu ${matchedGt.labelName}`;

    return {
        clientID,
        shapeType,
        labelName,
        status,
        color: LIVE_GT_COLORS[status],
        matchedGtClientID: matchedGt.clientID,
        matchedGtLabelName: matchedGt.labelName,
        labelMatched: pair.labelMatched,
        primaryMetric: pair.primaryMetric,
        secondaryMetric: pair.secondaryMetric,
        score100,
        centerDist: pair.centerDist,
        centerNormPct: pair.centerNormPct,
        yawDiffDeg: null,
        areaOrVolRatio: pair.areaOrVolRatio,
        hint,
        badgeText,
        detailText,
        bbox2D,
    };
}

export function evaluateLiveGTFrame(params: {
    dimension: '2d' | '3d';
    userStates: LiveGTStateLike[];
    gtStates: LiveGTStateLike[];
    liveOverride?: LiveGTOverride | null;
    drawPreview?: LiveGTDrawPreview | null;
    passThreshold?: number;
}): LiveGTFrameComparison {
    const {
        dimension,
        userStates,
        gtStates,
        liveOverride = null,
        drawPreview = null,
        passThreshold = dimension === '3d' ? 0.50 : 0.70,
    } = params;

    const validGt = gtStates.filter((s) => (
        !s.outside &&
        s.objectType !== 'tag' &&
        ((Array.isArray(s.points) && s.points.length >= 2) ||
            (s.shapeType === 'skeleton' && Array.isArray(s.elements) && s.elements.length > 0))
    ));

    const validUser = userStates.filter((s) => (
        !s.isGroundTruth &&
        !s.outside &&
        !s.hidden &&
        s.clientID !== null &&
        s.objectType !== 'tag' &&
        ((Array.isArray(s.points) && s.points.length >= 2) ||
            (s.shapeType === 'skeleton' && Array.isArray(s.elements) && s.elements.length > 0) ||
            (liveOverride !== null && liveOverride.clientID === s.clientID))
    ));

    if (!validGt.length) {
        return {
            hasGroundTruth: false,
            totalGtCount: 0,
            totalUserCount: validUser.length,
            passCount: 0,
            warnCount: 0,
            failCount: 0,
            missingCount: 0,
            meanScore100: null,
            meanPrimaryMetric: null,
            byClientID: {},
            statusColorsByClientID: {},
            evaluations: [],
            missingRefs: [],
            previewEvaluation: null,
        };
    }

    const candidates: CandidatePairMetric[] = [];
    const resolvedUserCoords = validUser.map((u) => {
        const isOverridden = liveOverride && liveOverride.clientID === u.clientID;
        const pts = isOverridden ? liveOverride.points : (u.points || []);
        const rot = isOverridden && liveOverride.rotation !== undefined ?
            liveOverride.rotation :
            (u.rotation || 0);
        return { state: u, pts, rot };
    });

    const resolvedGtCoords = validGt.map((g) => ({
        state: g,
        pts: g.points || [],
        rot: g.rotation || 0,
    }));

    for (let uIdx = 0; uIdx < resolvedUserCoords.length; uIdx++) {
        const u = resolvedUserCoords[uIdx];
        for (let gIdx = 0; gIdx < resolvedGtCoords.length; gIdx++) {
            const g = resolvedGtCoords[gIdx];
            const measured = measurePair(
                dimension,
                u.state,
                u.pts,
                u.rot,
                g.state,
                g.pts,
                g.rot,
            );
            if (measured) {
                candidates.push({
                    userIdx: uIdx,
                    gtIdx: gIdx,
                    ...measured,
                });
            }
        }
    }

    candidates.sort((a, b) => b.rank - a.rank);

    const matchedUser = new Map<number, CandidatePairMetric>();
    const matchedGtSet = new Set<number>();

    for (const cand of candidates) {
        if (matchedUser.has(cand.userIdx) || matchedGtSet.has(cand.gtIdx)) {
            continue;
        }
        matchedUser.set(cand.userIdx, cand);
        matchedGtSet.add(cand.gtIdx);
    }

    const evaluations: LiveGTObjectEvaluation[] = [];
    const byClientID: Record<number, LiveGTObjectEvaluation> = {};
    const statusColorsByClientID: Record<number, string> = {};

    let passCount = 0;
    let warnCount = 0;
    let failCount = 0;

    for (let uIdx = 0; uIdx < resolvedUserCoords.length; uIdx++) {
        const { state: uState, pts: uPts, rot: uRot } = resolvedUserCoords[uIdx];
        const clientID = uState.clientID as number;
        const shapeType = uState.shapeType || (dimension === '3d' ? 'cuboid' : 'rectangle');
        const labelName = uState.label?.name || '';
        const bbox2D = dimension === '2d' ?
            extract2DBBox(shapeType, extractPointList2D(uState, uPts).flatMap((p) => p), uRot) :
            null;

        const pair = matchedUser.get(uIdx) || null;
        const gtInfo = pair ? {
            clientID: resolvedGtCoords[pair.gtIdx].state.clientID,
            labelName: resolvedGtCoords[pair.gtIdx].state.label?.name || '',
        } : null;

        const ev = buildEvaluationRecord(
            dimension,
            clientID,
            shapeType,
            labelName,
            bbox2D,
            gtInfo,
            pair,
            passThreshold,
        );

        if (ev.status === 'pass') passCount++;
        else if (ev.status === 'warn') warnCount++;
        else failCount++;

        evaluations.push(ev);
        byClientID[clientID] = ev;
        statusColorsByClientID[clientID] = ev.color;
    }

    const missingRefs: LiveGTMissingRef[] = [];
    for (let gIdx = 0; gIdx < resolvedGtCoords.length; gIdx++) {
        if (matchedGtSet.has(gIdx)) continue;
        const { state: gState, pts: gPts, rot: gRot } = resolvedGtCoords[gIdx];
        const sType = gState.shapeType || (dimension === '3d' ? 'cuboid' : 'rectangle');
        const flatPts = dimension === '2d' && sType === 'skeleton' ?
            extractPointList2D(gState).flatMap((p) => p) :
            gPts;
        missingRefs.push({
            gtClientID: gState.clientID ?? -(gIdx + 1),
            shapeType: sType,
            labelName: gState.label?.name || '',
            points: flatPts,
            rotation: gRot,
            bbox2D: dimension === '2d' ? extract2DBBox(sType, flatPts, gRot) : null,
        });
    }

    // Evaluate live drawPreview (while user is actively drawing a new box/polygon/cuboid!)
    let previewEvaluation: Omit<LiveGTObjectEvaluation, 'clientID'> | null = null;
    if (drawPreview && Array.isArray(drawPreview.points) && drawPreview.points.length >= 2) {
        const previewState: LiveGTStateLike = {
            clientID: -1,
            shapeType: drawPreview.shapeType,
            points: drawPreview.points,
            rotation: drawPreview.rotation || 0,
            label: {
                id: drawPreview.labelID ?? undefined,
                name: drawPreview.labelName || '',
            },
        };
        let bestPair: (Omit<CandidatePairMetric, 'userIdx' | 'gtIdx'> & { gtIdx: number }) | null = null;
        for (let gIdx = 0; gIdx < resolvedGtCoords.length; gIdx++) {
            const g = resolvedGtCoords[gIdx];
            const measured = measurePair(
                dimension,
                previewState,
                drawPreview.points,
                drawPreview.rotation || 0,
                g.state,
                g.pts,
                g.rot,
            );
            if (!measured) continue;
            // Slightly prefer unmatched GT objects while drawing a new shape
            const adjustedRank = measured.rank + (!matchedGtSet.has(gIdx) ? 0.08 : 0);
            if (!bestPair || adjustedRank > bestPair.rank) {
                bestPair = { ...measured, rank: adjustedRank, gtIdx: gIdx };
            }
        }

        const previewBbox = dimension === '2d' ?
            extract2DBBox(drawPreview.shapeType, drawPreview.points, drawPreview.rotation || 0) :
            null;
        const fullPreviewEv = buildEvaluationRecord(
            dimension,
            -1,
            drawPreview.shapeType,
            drawPreview.labelName || '',
            previewBbox,
            bestPair ? {
                clientID: resolvedGtCoords[bestPair.gtIdx].state.clientID,
                labelName: resolvedGtCoords[bestPair.gtIdx].state.label?.name || '',
            } : null,
            bestPair,
            passThreshold,
        );
        const { clientID: _ignored, ...rest } = fullPreviewEv;
        previewEvaluation = rest;
    }

    const totalEvaluated = evaluations.length;
    const meanPrimaryMetric = totalEvaluated > 0 ?
        evaluations.reduce((s, e) => s + e.primaryMetric, 0) / totalEvaluated :
        null;
    const meanScore100 = meanPrimaryMetric !== null ? meanPrimaryMetric * 100 : null;

    return {
        hasGroundTruth: true,
        totalGtCount: validGt.length,
        totalUserCount: validUser.length,
        passCount,
        warnCount,
        failCount,
        missingCount: missingRefs.length,
        meanScore100,
        meanPrimaryMetric,
        byClientID,
        statusColorsByClientID,
        evaluations,
        missingRefs,
        previewEvaluation,
    };
}

/**
 * Converts server-stored 3D Ground Truth cuboid states into an M44Scene so Camera 2D
 * (`ContextImage`) and `M44QCPanel` automatically display projected reference boxes
 * without requiring a separate local `.txt` upload.
 */
export function buildM44SceneFromGroundTruthStates(
    gtStates: LiveGTStateLike[],
    calib: M44CalibMatrices,
    imageWidth: number,
    imageHeight: number,
    sceneName: string,
): M44Scene | null {
    const cuboids = gtStates.filter(
        (s) => !s.outside && s.shapeType === 'cuboid' && Array.isArray(s.points) && s.points.length >= 9,
    );
    if (!cuboids.length) return null;

    const baseScene = {
        ...calib,
        w: imageWidth || 1242,
        h: imageHeight || 375,
    };

    const refs: M44KittiRef[] = [];
    cuboids.forEach((st, idx) => {
        const pts = st.points as number[];
        const proj = project(baseScene, pts);
        const [vx, vy, vz, , , rz, l, w, h] = pts;
        const camCenter = camera(calib, [vx, vy, vz]);
        // Estimate camera-frame yaw ry from Velodyne forward direction
        const dirVelo = [Math.cos(rz), Math.sin(rz), 0];
        const r0 = calib.R0_rect;
        const tr = calib.Tr_velo_to_cam;
        const trDir = [
            tr[0] * dirVelo[0] + tr[1] * dirVelo[1] + tr[2] * dirVelo[2],
            tr[4] * dirVelo[0] + tr[5] * dirVelo[1] + tr[6] * dirVelo[2],
            tr[8] * dirVelo[0] + tr[9] * dirVelo[1] + tr[10] * dirVelo[2],
        ];
        const camDir = [
            r0[0] * trDir[0] + r0[1] * trDir[1] + r0[2] * trDir[2],
            r0[3] * trDir[0] + r0[4] * trDir[1] + r0[5] * trDir[2],
            r0[6] * trDir[0] + r0[7] * trDir[1] + r0[8] * trDir[2],
        ];
        const ry = Math.atan2(-camDir[2], camDir[0]);

        refs.push({
            id: `GT${idx + 1}`,
            box: proj.box,
            center: camCenter,
            length: Math.abs(l),
            width: Math.abs(w),
            height: Math.abs(h),
            ry,
            truncated: 0,
            occluded: 0,
        });
    });

    return {
        ...baseScene,
        name: sceneName || 'GT',
        refs,
    };
}

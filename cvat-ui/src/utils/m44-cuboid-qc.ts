// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

/* eslint-disable no-bitwise */

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type BBox2D = [number, number, number, number];
export type LineSegment2D = [Vec2, Vec2];

export interface M44CalibMatrices {
    P2: number[];
    R0_rect: number[];
    Tr_velo_to_cam: number[];
}

export interface M44KittiRef {
    id: string;
    box: BBox2D;
    center: Vec3;
    length: number;
    width?: number;
    height?: number;
    ry?: number;
    truncated?: number;
    occluded?: number;
}

export interface M44ImageLike {
    width: number;
    height: number;
}

export interface M44Scene extends M44CalibMatrices {
    name: string;
    w: number;
    h: number;
    refs: M44KittiRef[];
    img?: CanvasImageSource & M44ImageLike;
}

export interface M44FramePack {
    name: string;
    cal: string;
    labels: string;
    url?: string;
}

export interface M44Projection {
    center: Vec3;
    lines: LineSegment2D[];
    box: BBox2D;
}

export interface M44ProjectedCuboid extends M44Projection {
    id: string;
    clientID?: number;
    serverID?: number | null;
    labelName?: string;
    color?: string;
    rawPoints?: number[];
}

export interface M44Metric {
    r: M44KittiRef;
    iou: number;
    px: number;
    norm: number;
    m: number;
    gate: number;
    valid: boolean;
    rank: number;
}

export type M44Status = 'Ngoài ảnh' | 'Chưa xác định xe' |
    'Mơ hồ · cần duyệt' | 'Đạt' | 'Cảnh báo lệch' | 'Chưa có cặp xác nhận';

export interface M44AssessRow {
    o?: M44ProjectedCuboid;
    r?: M44KittiRef;
    candidate?: M44KittiRef;
    iou?: number;
    px?: number;
    norm?: number;
    m?: number;
    gate?: number;
    valid?: boolean;
    rank?: number;
    score?: number;
    pass?: boolean;
    status: M44Status;
}

export interface M44CVATStateLike {
    clientID: number | null;
    serverID?: number | null;
    objectType?: string;
    shapeType?: string;
    outside?: boolean;
    hidden?: boolean;
    color?: string;
    points?: number[] | null;
    label?: {
        id?: number;
        name?: string;
        color?: string;
    };
}

export const DEFAULT_KITTI_CALIB_TEXT = [
    'P2: 7.215377000000e+02 0.000000000000e+00 6.095593000000e+02 4.485728000000e+01 ' +
        '0.000000000000e+00 7.215377000000e+02 1.728540000000e+02 2.163791000000e-01 ' +
        '0.000000000000e+00 0.000000000000e+00 1.000000000000e+00 2.745884000000e-03',
    'R0_rect: 9.999239000000e-01 9.837760000000e-03 -7.445048000000e-03 ' +
        '-9.869795000000e-03 9.999421000000e-01 -4.278459000000e-03 ' +
        '7.402527000000e-03 4.351614000000e-03 9.999631000000e-01',
    'Tr_velo_to_cam: 7.533745000000e-03 -9.999714000000e-01 -6.166020000000e-04 -4.069766000000e-03 ' +
        '1.480249000000e-02 7.280733000000e-04 -9.998902000000e-01 -7.631618000000e-02 ' +
        '9.998621000000e-01 7.523790000000e-03 1.480755000000e-02 -2.717806000000e-01',
].join('\n');

export function mul(m: number[], p: number[]): Vec3 {
    const n = m.length / 3;
    return [0, 1, 2].map(
        (i) => m[n * i] * p[0] + m[n * i + 1] * p[1] + m[n * i + 2] * p[2] + (n === 4 ? m[n * i + 3] : 0),
    ) as Vec3;
}

export function camera(
    scene: Pick<M44CalibMatrices, 'R0_rect' | 'Tr_velo_to_cam'>,
    p: number[],
): Vec3 {
    return mul(scene.R0_rect, mul(scene.Tr_velo_to_cam, p));
}

export function clip(scene: Pick<M44Scene, 'w' | 'h'>, b: number[]): BBox2D {
    return b.map((x, i) => Math.max(0, Math.min(x, i % 2 ? scene.h : scene.w))) as BBox2D;
}

export function area(b: number[]): number {
    return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

export function project(
    scene: Pick<M44Scene, 'P2' | 'R0_rect' | 'Tr_velo_to_cam' | 'w' | 'h'>,
    p: number[],
): M44Projection {
    const [x, y, z, rx, ry, rz, l, w, h] = p;
    const [a, b, c] = [rx, ry, rz].map(Math.cos);
    const [s, t, u] = [rx, ry, rz].map(Math.sin);
    const R = [
        b * c,
        -b * u,
        t,
        a * u + s * t * c,
        a * c - s * t * u,
        -s * b,
        s * u - a * t * c,
        s * c + a * t * u,
        a * b,
    ];
    const pts = Array.from({ length: 8 }, (_, i) => {
        const off = mul(R, [
            (i & 4 ? 1 : -1) * (l / 2),
            (i & 2 ? 1 : -1) * (w / 2),
            (i & 1 ? 1 : -1) * (h / 2),
        ]);
        return mul(
            scene.P2,
            camera(
                scene,
                off.map((v, j) => v + p[j]),
            ),
        );
    });
    const lines: LineSegment2D[] = [];
    for (let i = 0; i < 8; i++) {
        for (const bit of [1, 2, 4]) {
            const j = i ^ bit;
            if (j < i) continue;
            let A = pts[i];
            let B = pts[j];
            if (Math.max(A[2], B[2]) < 0.1) continue;
            if (Math.min(A[2], B[2]) < 0.1) {
                const f = (0.1 - A[2]) / (B[2] - A[2]);
                const q = A.map((v, k) => v + f * (B[k] - v)) as Vec3;
                if (A[2] < 0.1) A = q;
                else B = q;
            }
            lines.push([A, B].map(([pxU, pxV, d]) => [pxU / d, pxV / d] as Vec2) as LineSegment2D);
        }
    }
    const xy = lines.flat();
    const xs = xy.map((v) => v[0]);
    const ys = xy.map((v) => v[1]);
    return {
        center: camera(scene, [x, y, z]),
        lines,
        box: xy.length ?
            clip(scene, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]) :
            [0, 0, 0, 0],
    };
}

export function metric(o: M44ProjectedCuboid, r: M44KittiRef): M44Metric {
    const a = o.box;
    const b = r.box;
    const I = area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
    const iou = I / (area(a) + area(b) - I);
    const px = Math.hypot(a[0] + a[2] - b[0] - b[2], a[1] + a[3] - b[1] - b[3]) / 2;
    const norm = px / Math.hypot(b[2] - b[0], b[3] - b[1]);
    const m = Math.hypot(...o.center.map((v, i) => v - r.center[i]));
    const gate = Math.max(1.5, 0.65 * r.length);
    return {
        r,
        iou,
        px,
        norm,
        m,
        gate,
        valid: m <= gate,
        rank: 0.75 * Math.max(0, 1 - m / gate) + 0.25 * iou,
    };
}

export function assess(scene: Pick<M44Scene, 'refs'>, objects: M44ProjectedCuboid[]): M44AssessRow[] {
    const maps = objects.map((o) => (area(o.box) ? scene.refs.map((r) => metric(o, r)) : []));
    const matched = new Set<M44KittiRef>();
    const rows: M44AssessRow[] = objects.map((o, i) => {
        const all = maps[i];
        const opts = all.filter((a) => a.valid).sort((a, b) => b.rank - a.rank);
        const best = opts[0];
        const row: M44AssessRow = { o, status: 'Ngoài ảnh', pass: false };
        if (!area(o.box)) return row;
        if (!best) return { ...row, status: 'Chưa xác định xe' };
        const competitor = maps.flatMap((ms, j) => (
            j === i ? [] : ms.filter((x) => x.r === best.r && x.valid)
        ));
        const other2d = all.some((v) => v.r !== best.r && v.iou > 0.25 && v.iou > best.iou + 0.15);
        if (
            other2d ||
            opts.slice(1).some((v) => best.rank - v.rank < 0.12) ||
            competitor.some((v) => best.rank - v.rank < 0.12)
        ) {
            return { ...row, status: 'Mơ hồ · cần duyệt', candidate: best.r };
        }
        matched.add(best.r);
        const pass = best.iou >= 0.6 && best.norm <= 0.2;
        return {
            ...row,
            ...best,
            score: 100 * best.iou,
            pass,
            status: pass ? 'Đạt' : 'Cảnh báo lệch',
        };
    });
    return rows.concat(
        scene.refs
            .filter((r) => !matched.has(r))
            .map((r): M44AssessRow => ({ r, status: 'Chưa có cặp xác nhận' })),
    );
}

export function numbers(s: string): number[] {
    return s.trim().split(/\s+/).map(Number);
}

export function parseCalibMatrices(calText: string): M44CalibMatrices {
    const matrices: Record<string, number[]> = {};
    for (const line of calText.split(/\r?\n/)) {
        const [key, v] = line.trim().split(':');
        if (v) matrices[key] = numbers(v);
    }
    const required: [keyof M44CalibMatrices, number][] = [
        ['P2', 12],
        ['R0_rect', 9],
        ['Tr_velo_to_cam', 12],
    ];
    for (const [key, n] of required) {
        if (matrices[key]?.length !== n || !matrices[key].every(Number.isFinite)) {
            throw new Error(`Calibration không hợp lệ: ${key}`);
        }
    }
    return {
        P2: matrices.P2,
        R0_rect: matrices.R0_rect,
        Tr_velo_to_cam: matrices.Tr_velo_to_cam,
    };
}

export function parseKittiLabels(labelsText: string, width: number, height: number): M44KittiRef[] {
    const refs: M44KittiRef[] = [];
    labelsText.split(/\r?\n/).forEach((line, i) => {
        const f = line.trim().split(/\s+/);
        if (f[0] !== 'Car') return;
        const n = f.slice(1, 15).map(Number);
        if (n.length !== 14 || !n.every(Number.isFinite) || n.slice(7, 10).some((x) => x <= 0)) {
            throw new Error(`Nhãn Car không hợp lệ ở dòng ${i + 1}`);
        }
        const box = n.slice(3, 7).map((v, k) => (
            Math.max(0, Math.min(v, k % 2 ? height : width))
        )) as BBox2D;
        if (area(box)) {
            refs.push({
                id: `K${i + 1}`,
                box,
                center: [n[10], n[11] - n[7] / 2, n[12]],
                length: n[9],
                width: n[8],
                height: n[7],
                ry: n[13],
                truncated: n[0],
                occluded: n[1],
            });
        }
    });
    return refs;
}

export function realScene(
    pack: M44FramePack,
    img: M44ImageLike & Partial<CanvasImageSource>,
): M44Scene {
    const matrices = parseCalibMatrices(pack.cal);
    const refs = parseKittiLabels(pack.labels, img.width, img.height);
    return {
        ...matrices,
        refs,
        img: 'width' in img ? (img as CanvasImageSource & M44ImageLike) : undefined,
        w: img.width,
        h: img.height,
        name: `KITTI · ${pack.name}`,
    };
}

export function values(row: M44AssessRow): [string, string, string, string, string, string, string] {
    return [
        row.o?.id ?? '—',
        row.r?.id ?? (row.candidate ? `? ${row.candidate.id}` : '—'),
        row.score?.toFixed(1) ?? '—',
        row.iou?.toFixed(3) ?? '—',
        row.px?.toFixed(1) ?? '—',
        row.m?.toFixed(2) ?? '—',
        row.status,
    ];
}

export function formatSummary(results: M44AssessRow[], refsCount: number): string {
    if (!results.length) return '';
    const paired = results.filter((r) => r.score != null);
    const cuboidCount = results.filter((r) => r.o).length;
    const warnCount = paired.filter((r) => !r.pass).length;
    const unmatchedRefs = refsCount - paired.length;
    return (
        `${cuboidCount} cuboid · ${paired.length} cặp đã chấm · ` +
        `${warnCount} cặp cảnh báo lệch · ${unmatchedRefs} xe tham chiếu chưa ghép`
    );
}

export function formatScoresCsv(sceneName: string, results: M44AssessRow[]): string {
    const header = ['frame', 'cuboid', 'KITTI_car', 'score_100', 'IoU', 'center_px', 'center_3d_m', 'status'];
    const records = results.map((r) => [sceneName, ...values(r)]);
    return [header, ...records]
        .map((a) => a.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(','))
        .join('\r\n');
}

export function extractKittiFrameStem(filename: string): string {
    if (!filename) return '';
    const normalized = filename.trim().replace(/\\/g, '/');
    const base = normalized.split('/').pop() || '';
    return base.replace(/\.[^.]+$/, '');
}

const CAR_LABEL_REGEX = /^(car|cars|ô\s*tô|o\s*to|xe\s*ô\s*tô|xe\s*hơi|automobile)$/i;
const NON_CAR_KITTI_REGEX = /^(pedestrian|person|person_sitting|cyclist|bicycle|tram|train|misc|dontcare)$/i;

export function isCarLabelName(name: string | undefined | null): boolean {
    if (!name) return false;
    return CAR_LABEL_REGEX.test(name.trim());
}

export function getDefaultCarLabelIds(labels: { id?: number; name?: string }[]): number[] {
    const valid = labels.filter((l): l is { id: number; name: string } => typeof l.id === 'number' && !!l.name);
    const exactCars = valid.filter((l) => isCarLabelName(l.name)).map((l) => l.id);
    if (exactCars.length > 0) {
        return exactCars;
    }
    return valid.filter((l) => !NON_CAR_KITTI_REGEX.test(l.name.trim())).map((l) => l.id);
}

export function buildProjectedCuboidsFromCVAT(
    states: M44CVATStateLike[],
    scene: Pick<M44Scene, 'P2' | 'R0_rect' | 'Tr_velo_to_cam' | 'w' | 'h'>,
    options?: {
        allowedLabelIds?: Set<number> | null;
        livePointsOverride?: { clientID: number; points: number[] } | null;
        excludeHidden?: boolean;
    },
): M44ProjectedCuboid[] {
    const allowedLabelIds = options?.allowedLabelIds;
    const liveOverride = options?.livePointsOverride;
    const excludeHidden = options?.excludeHidden ?? false;
    const cuboids = states.filter((st) => {
        if (st.shapeType !== 'cuboid' || st.outside) return false;
        if (excludeHidden && st.hidden) return false;
        if (allowedLabelIds !== null && allowedLabelIds !== undefined) {
            return st.label?.id !== undefined && allowedLabelIds.has(st.label.id);
        }
        return true;
    });

    const ids = new Set<string>();
    return cuboids.map((st, idx) => {
        const rawPoints = (
            liveOverride && st.clientID !== null && liveOverride.clientID === st.clientID
        ) ? liveOverride.points : st.points;

        if (
            !Array.isArray(rawPoints) ||
            ![9, 16].includes(rawPoints.length) ||
            !rawPoints.every(Number.isFinite) ||
            rawPoints.slice(6, 9).some((x) => x <= 0)
        ) {
            throw new Error(
                `Cuboid ${st.clientID ?? idx + 1} cần 9 hoặc 16 số hữu hạn và kích thước dương.`,
            );
        }

        const baseId = st.clientID !== null && st.clientID !== undefined ?
            `#${st.clientID}` :
            `${st.objectType || 'cuboid'}-${st.serverID ?? idx + 1}`;
        if (ids.has(baseId)) {
            throw new Error(`ID trùng: ${baseId}`);
        }
        ids.add(baseId);

        return {
            id: baseId,
            clientID: st.clientID ?? undefined,
            serverID: st.serverID ?? null,
            labelName: st.label?.name,
            color: st.color || st.label?.color,
            rawPoints: rawPoints.slice(0, 9),
            ...project(scene, rawPoints),
        };
    });
}

export function drawM44Overlay(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    params: {
        refs?: M44KittiRef[];
        cuboids: M44ProjectedCuboid[];
        activeRow?: M44AssessRow | null;
        activeClientID?: number | null;
        useObjectColors?: boolean;
        showLabelNames?: boolean;
    },
): void {
    const {
        refs = [],
        cuboids,
        activeRow = null,
        activeClientID = null,
        useObjectColors = false,
        showLabelNames = false,
    } = params;

    ctx.save();
    ctx.font = 'bold 14px sans-serif';
    ctx.lineWidth = 2;

    for (const r of refs) {
        const highlightRef = !activeRow || activeRow.r === r || activeRow.candidate === r;
        ctx.globalAlpha = highlightRef ? 1 : 0.45;
        ctx.strokeStyle = '#6cf3a2';
        ctx.fillStyle = '#6cf3a2';
        ctx.setLineDash([6, 3]);
        ctx.strokeRect(r.box[0], r.box[1], r.box[2] - r.box[0], r.box[3] - r.box[1]);
        ctx.fillText(r.id, r.box[0], Math.max(15, r.box[1] - 4));
    }

    ctx.setLineDash([]);
    for (const o of cuboids) {
        let highlightCuboid = true;
        const isDirectlyActive = activeClientID !== null && activeClientID !== undefined &&
            o.clientID === activeClientID;
        if (activeRow) {
            highlightCuboid = activeRow.o?.id === o.id;
        } else if (activeClientID !== null && activeClientID !== undefined) {
            highlightCuboid = isDirectlyActive;
        }
        const strokeColor = useObjectColors && o.color ? o.color : '#ffae5b';
        ctx.globalAlpha = highlightCuboid ? 1 : 0.45;
        ctx.lineWidth = isDirectlyActive ? 3 : 2;
        ctx.strokeStyle = strokeColor;
        ctx.fillStyle = strokeColor;
        for (const [a, b] of o.lines) {
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            ctx.lineTo(b[0], b[1]);
            ctx.stroke();
        }
        if (area(o.box)) {
            const tag = showLabelNames && o.labelName ? `${o.id} ${o.labelName}` : o.id;
            ctx.fillText(tag, o.box[0], Math.min(height - 3, o.box[1] + 16));
        }
    }

    ctx.restore();
}

export interface M44DistributionStats {
    count: number;
    mean: number | null;
    median: number | null;
    p90: number | null;
    min: number | null;
    max: number | null;
}

export type M44ErrorCategory =
    | 'missing_3d'
    | 'extra_3d'
    | 'outside_fov'
    | 'oversized_2d'
    | 'undersized_2d'
    | 'shifted_2d'
    | 'ambiguous'
    | 'flipped_180';

export const M44_ERROR_CATEGORY_LABELS: Record<M44ErrorCategory, string> = {
    missing_3d: 'Có label mẫu · Chưa có label tay',
    extra_3d: 'Có label tay · Chưa có label mẫu',
    outside_fov: 'Ngoài FOV 2D',
    oversized_2d: 'Cuboid quá rộng',
    undersized_2d: 'Cuboid quá xiết',
    shifted_2d: 'Lệch tâm / vị trí',
    ambiguous: 'Tranh chấp cặp',
    flipped_180: 'Ngược hướng 180°',
};

export interface M44EnrichedRow {
    frameNumber: number;
    frameStem: string;
    frameFilename: string;
    rowIndexInFrame: number;
    row: M44AssessRow;
    needsFix: boolean;
    hasWarningNote: boolean;
    errorCategories: M44ErrorCategory[];
    primaryErrorLabel: string | null;
    fixReasons: string[];
    consistencyScore: number | null;
    edgeErrorPx: number | null;
    reprojError8PtsPx: number | null;
    reprojMaxCornerPx: number | null;
    areaRatio2d: number | null;
    widthRatio2d: number | null;
    heightRatio2d: number | null;
    refCoverage2d: number | null;
    projFill2d: number | null;
    bevIou3d: number | null;
    iou3d: number | null;
    yawErrorDeg: number | null;
    isFlipped180: boolean;
    dimDiffM: Vec3 | null;
    isTrue3DMismatch: boolean;
}

export interface M44FrameReport {
    frameNumber: number;
    frameStem: string;
    frameFilename: string;
    hasReference: boolean;
    sceneName: string;
    cuboidCount: number;
    refCarCount: number;
    pairedCount: number;
    passCount: number;
    needsFixCount: number;
    meanConsistencyScore: number | null;
    meanReprojErrorPx: number | null;
    rows: M44EnrichedRow[];
    rawResults: M44AssessRow[];
    scene: M44Scene | null;
    cuboids: M44ProjectedCuboid[];
    error: string | null;
}

export interface M44FullTaskReport {
    generatedAt: string;
    framesTotal: number;
    framesEvaluated: number;
    framesMissingRef: number;
    framesNeedingFix: number;
    totalCuboids: number;
    totalRefCars: number;
    pairedCount: number;
    passCount: number;
    needsFixBoxCount: number;
    flaggedMisalignedCount: number;
    ambiguousReviewCount: number;
    unmatchedCuboidCount: number;
    missingRefCarCount: number;
    flipped180Count: number;
    errorCategoryCounts: Record<M44ErrorCategory, number>;
    consistencyScoreStats: M44DistributionStats;
    iou2dStats: M44DistributionStats;
    reproj8PtsStats: M44DistributionStats;
    edge4SidesStats: M44DistributionStats;
    center2dPxStats: M44DistributionStats;
    center3dMStats: M44DistributionStats;
    bevIou3dStats: M44DistributionStats;
    mismatchEval: {
        tp: number;
        fp: number;
        fn: number;
        tn: number;
        liveMismatchRecallPct: number | null;
        livePrecisionPct: number | null;
        liveF1Pct: number | null;
        reviewRatePct: number | null;
        baselineRandom10Pct: number;
        baselineNaiveIou50Pct: number | null;
        pilotControlledRecallPct: number | null;
        controlledSampleCount: number;
    };
    frames: M44FrameReport[];
    allRows: M44EnrichedRow[];
    actionRows: M44EnrichedRow[];
}

export function computeDistributionStats(nums: number[]): M44DistributionStats {
    const clean = nums.filter(Number.isFinite).slice().sort((a, b) => a - b);
    if (!clean.length) {
        return {
            count: 0,
            mean: null,
            median: null,
            p90: null,
            min: null,
            max: null,
        };
    }
    const sum = clean.reduce((acc, v) => acc + v, 0);
    const mid = Math.floor(clean.length / 2);
    const median = clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
    const p90Idx = Math.min(clean.length - 1, Math.max(0, Math.ceil(0.9 * clean.length) - 1));
    return {
        count: clean.length,
        mean: sum / clean.length,
        median,
        p90: clean[p90Idx],
        min: clean[0],
        max: clean[clean.length - 1],
    };
}

function sortXZCounterClockwise(pts: Vec3[]): Vec3[] {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cz = pts.reduce((s, p) => s + p[2], 0) / pts.length;
    return pts
        .slice()
        .sort((a, b) => Math.atan2(a[2] - cz, a[0] - cx) - Math.atan2(b[2] - cz, b[0] - cx));
}

function polygonAreaXZ(poly: Vec2[]): number {
    if (poly.length < 3) return 0;
    let acc = 0;
    for (let i = 0; i < poly.length; i++) {
        const j = (i + 1) % poly.length;
        acc += poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
    }
    return 0.5 * Math.abs(acc);
}

function intersectConvexPolygonsXZ(subject: Vec2[], clipper: Vec2[]): Vec2[] {
    let output = subject.slice();
    for (let i = 0; i < clipper.length; i++) {
        if (!output.length) break;
        const e0 = clipper[i];
        const e1 = clipper[(i + 1) % clipper.length];
        const ex = e1[0] - e0[0];
        const ez = e1[1] - e0[1];
        const inside = (pt: Vec2): boolean => ex * (pt[1] - e0[1]) - ez * (pt[0] - e0[0]) >= -1e-12;
        const intersectSeg = (p1: Vec2, p2: Vec2): Vec2 => {
            const dx = p2[0] - p1[0];
            const dz = p2[1] - p1[1];
            const denom = ex * dz - ez * dx;
            if (Math.abs(denom) < 1e-12) return p1;
            const t = (ex * (e0[1] - p1[1]) - ez * (e0[0] - p1[0])) / denom;
            return [p1[0] + t * dx, p1[1] + t * dz];
        };

        const input = output;
        output = [];
        for (let k = 0; k < input.length; k++) {
            const cur = input[k];
            const prev = input[(k + input.length - 1) % input.length];
            const curIn = inside(cur);
            const prevIn = inside(prev);
            if (curIn) {
                if (!prevIn) output.push(intersectSeg(prev, cur));
                output.push(cur);
            } else if (prevIn) {
                output.push(intersectSeg(prev, cur));
            }
        }
    }
    return output;
}

function buildCvatCameraCorners(
    scene: Pick<M44Scene, 'R0_rect' | 'Tr_velo_to_cam'>,
    p: number[],
): { top: Vec3[]; bottom: Vec3[]; forwardCam: Vec3 } {
    const [x, y, z, rx, ry, rz, l, w, h] = p;
    const [a, b, c] = [rx, ry, rz].map(Math.cos);
    const [s, t, u] = [rx, ry, rz].map(Math.sin);
    const R = [
        b * c,
        -b * u,
        t,
        a * u + s * t * c,
        a * c - s * t * u,
        -s * b,
        s * u - a * t * c,
        s * c + a * t * u,
        a * b,
    ];
    const camCorners = Array.from({ length: 8 }, (_, i) => {
        const off = mul(R, [
            (i & 4 ? 1 : -1) * (l / 2),
            (i & 2 ? 1 : -1) * (w / 2),
            (i & 1 ? 1 : -1) * (h / 2),
        ]);
        return camera(scene, [off[0] + x, off[1] + y, off[2] + z]);
    });
    const sortedByY = camCorners.slice().sort((p1, p2) => p1[1] - p2[1]);
    const top = sortXZCounterClockwise(sortedByY.slice(0, 4));
    const bottom = sortXZCounterClockwise(sortedByY.slice(4, 8));

    const fwdOff = mul(R, [1, 0, 0]);
    const c0 = camera(scene, [x, y, z]);
    const c1 = camera(scene, [x + fwdOff[0], y + fwdOff[1], z + fwdOff[2]]);
    const forwardCam: Vec3 = [c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]];
    return { top, bottom, forwardCam };
}

function buildRefCameraCorners(ref: M44KittiRef): { top: Vec3[]; bottom: Vec3[] } | null {
    if (
        ref.width === undefined ||
        ref.height === undefined ||
        ref.ry === undefined
    ) {
        return null;
    }
    const [cx, cy, cz] = ref.center;
    const hl = ref.length / 2;
    const hw = ref.width / 2;
    const hh = ref.height / 2;
    const cosR = Math.cos(ref.ry);
    const sinR = Math.sin(ref.ry);
    const localXZ: Vec2[] = [
        [-hl, -hw],
        [hl, -hw],
        [hl, hw],
        [-hl, hw],
    ];
    const makeRing = (dy: number): Vec3[] => sortXZCounterClockwise(
        localXZ.map(([dx, dz]): Vec3 => [
            cx + cosR * dx + sinR * dz,
            cy + dy,
            cz - sinR * dx + cosR * dz,
        ]),
    );
    return {
        top: makeRing(-hh),
        bottom: makeRing(hh),
    };
}

export function computePairDiagnostics(
    scene: Pick<M44Scene, 'P2' | 'R0_rect' | 'Tr_velo_to_cam'>,
    cuboid: M44ProjectedCuboid,
    ref: M44KittiRef,
): {
    edgeErrorPx: number;
    reprojError8PtsPx: number | null;
    reprojMaxCornerPx: number | null;
    bevIou3d: number | null;
    iou3d: number | null;
    yawErrorDeg: number | null;
    isFlipped180: boolean;
    dimDiffM: Vec3 | null;
} {
    const a = cuboid.box;
    const b = ref.box;
    const edgeErrorPx = (
        Math.abs(a[0] - b[0]) +
        Math.abs(a[1] - b[1]) +
        Math.abs(a[2] - b[2]) +
        Math.abs(a[3] - b[3])
    ) / 4;

    if (!cuboid.rawPoints || cuboid.rawPoints.length < 9) {
        return {
            edgeErrorPx,
            reprojError8PtsPx: null,
            reprojMaxCornerPx: null,
            bevIou3d: null,
            iou3d: null,
            yawErrorDeg: null,
            isFlipped180: false,
            dimDiffM: null,
        };
    }

    const refCorners = buildRefCameraCorners(ref);
    if (!refCorners || ref.width === undefined || ref.height === undefined || ref.ry === undefined) {
        return {
            edgeErrorPx,
            reprojError8PtsPx: null,
            reprojMaxCornerPx: null,
            bevIou3d: null,
            iou3d: null,
            yawErrorDeg: null,
            isFlipped180: false,
            dimDiffM: null,
        };
    }

    const cvatCorners = buildCvatCameraCorners(scene, cuboid.rawPoints);

    // Find optimal cyclic corner correspondence in 3D camera space
    let bestShift = 0;
    let bestDist3D = Infinity;
    for (let shift = 0; shift < 4; shift++) {
        let sumDist = 0;
        for (let k = 0; k < 4; k++) {
            const rk = (k + shift) % 4;
            const ct = cvatCorners.top[k];
            const rt = refCorners.top[rk];
            const cb = cvatCorners.bottom[k];
            const rb = refCorners.bottom[rk];
            sumDist += Math.hypot(ct[0] - rt[0], ct[1] - rt[1], ct[2] - rt[2]);
            sumDist += Math.hypot(cb[0] - rb[0], cb[1] - rb[1], cb[2] - rb[2]);
        }
        if (sumDist < bestDist3D) {
            bestDist3D = sumDist;
            bestShift = shift;
        }
    }

    const cornerPixelErrors: number[] = [];
    for (let k = 0; k < 4; k++) {
        const rk = (k + bestShift) % 4;
        const pairs: [Vec3, Vec3][] = [
            [cvatCorners.top[k], refCorners.top[rk]],
            [cvatCorners.bottom[k], refCorners.bottom[rk]],
        ];
        for (const [pCvat, pRef] of pairs) {
            const hCvat = mul(scene.P2, pCvat);
            const hRef = mul(scene.P2, pRef);
            if (hCvat[2] >= 0.1 && hRef[2] >= 0.1) {
                cornerPixelErrors.push(
                    Math.hypot(
                        hCvat[0] / hCvat[2] - hRef[0] / hRef[2],
                        hCvat[1] / hCvat[2] - hRef[1] / hRef[2],
                    ),
                );
            }
        }
    }

    const reprojError8PtsPx = cornerPixelErrors.length ?
        cornerPixelErrors.reduce((acc, v) => acc + v, 0) / cornerPixelErrors.length :
        null;
    const reprojMaxCornerPx = cornerPixelErrors.length ? Math.max(...cornerPixelErrors) : null;

    // Oriented 3D BEV IoU and 3D Volumetric IoU in camera ground plane (X_cam, Z_cam)
    const polyCvat: Vec2[] = cvatCorners.bottom.map((pt) => [pt[0], pt[2]]);
    const polyRef: Vec2[] = refCorners.bottom.map((pt) => [pt[0], pt[2]]);
    const interPoly = intersectConvexPolygonsXZ(polyCvat, polyRef);
    const areaCvat = polygonAreaXZ(polyCvat);
    const areaRef = polygonAreaXZ(polyRef);
    const areaInter = polygonAreaXZ(interPoly);
    const union2d = areaCvat + areaRef - areaInter;
    const bevIou3d = union2d > 0 ? areaInter / union2d : 0;

    const yMinCvat = cvatCorners.top.reduce((s, p) => s + p[1], 0) / 4;
    const yMaxCvat = cvatCorners.bottom.reduce((s, p) => s + p[1], 0) / 4;
    const yMinRef = ref.center[1] - ref.height / 2;
    const yMaxRef = ref.center[1] + ref.height / 2;
    const interH = Math.max(0, Math.min(yMaxCvat, yMaxRef) - Math.max(yMinCvat, yMinRef));
    const volCvat = areaCvat * Math.max(0, yMaxCvat - yMinCvat);
    const volRef = areaRef * ref.height;
    const volInter = areaInter * interH;
    const volUnion = volCvat + volRef - volInter;
    const iou3d = volUnion > 0 ? volInter / volUnion : 0;

    const yawCvatCam = Math.atan2(-cvatCorners.forwardCam[2], cvatCorners.forwardCam[0]);
    const diffRad = Math.abs(Math.atan2(Math.sin(yawCvatCam - ref.ry), Math.cos(yawCvatCam - ref.ry)));
    const yawErrorDeg = (diffRad * 180) / Math.PI;
    const isFlipped180 = yawErrorDeg > 135;

    const [, , , , , , lCvat, wCvat, hCvat] = cuboid.rawPoints;
    const dimDiffM: Vec3 = [lCvat - ref.length, wCvat - ref.width, hCvat - ref.height];

    return {
        edgeErrorPx,
        reprojError8PtsPx,
        reprojMaxCornerPx,
        bevIou3d,
        iou3d,
        yawErrorDeg,
        isFlipped180,
        dimDiffM,
    };
}

export function invertCameraToVelodyne(
    scene: Pick<M44Scene, 'R0_rect' | 'Tr_velo_to_cam'>,
    camPt: Vec3,
    ryCam: number,
): { pos: Vec3; rz: number } {
    const R0 = scene.R0_rect;
    const Tr = scene.Tr_velo_to_cam;
    // unrect = R0^T * camPt
    const unrect: Vec3 = [
        R0[0] * camPt[0] + R0[3] * camPt[1] + R0[6] * camPt[2],
        R0[1] * camPt[0] + R0[4] * camPt[1] + R0[7] * camPt[2],
        R0[2] * camPt[0] + R0[5] * camPt[1] + R0[8] * camPt[2],
    ];
    const shifted: Vec3 = [unrect[0] - Tr[3], unrect[1] - Tr[7], unrect[2] - Tr[11]];
    const pos: Vec3 = [
        Tr[0] * shifted[0] + Tr[4] * shifted[1] + Tr[8] * shifted[2],
        Tr[1] * shifted[0] + Tr[5] * shifted[1] + Tr[9] * shifted[2],
        Tr[2] * shifted[0] + Tr[6] * shifted[1] + Tr[10] * shifted[2],
    ];
    const dirCam: Vec3 = [Math.cos(ryCam), 0, -Math.sin(ryCam)];
    const dirUnrect: Vec3 = [
        R0[0] * dirCam[0] + R0[3] * dirCam[1] + R0[6] * dirCam[2],
        R0[1] * dirCam[0] + R0[4] * dirCam[1] + R0[7] * dirCam[2],
        R0[2] * dirCam[0] + R0[5] * dirCam[1] + R0[8] * dirCam[2],
    ];
    const dirVelo: Vec3 = [
        Tr[0] * dirUnrect[0] + Tr[4] * dirUnrect[1] + Tr[8] * dirUnrect[2],
        Tr[1] * dirUnrect[0] + Tr[5] * dirUnrect[1] + Tr[9] * dirUnrect[2],
        Tr[2] * dirUnrect[0] + Tr[6] * dirUnrect[1] + Tr[10] * dirUnrect[2],
    ];
    return { pos, rz: Math.atan2(dirVelo[1], dirVelo[0]) };
}

function runControlledPerturbationBenchmark(frames: M44FrameReport[]): {
    sampleCount: number;
    naiveIou50RecallPct: number | null;
    pilotM44RecallPct: number | null;
} {
    let totalMismatches = 0;
    let caughtNaive50 = 0;
    let caughtPilotM44 = 0;

    const perturbations: { dy: number; scale: number }[] = [
        { dy: 0.65, scale: 1.0 },
        { dy: -0.65, scale: 1.0 },
        { dy: 1.1, scale: 1.0 },
        { dy: -1.1, scale: 1.0 },
        { dy: 0.0, scale: 0.68 },
        { dy: 0.0, scale: 1.35 },
    ];

    for (const fr of frames) {
        if (!fr.scene) continue;
        for (const r of fr.scene.refs) {
            if (r.width === undefined || r.height === undefined || r.ry === undefined) continue;
            // Skip heavily truncated border cars where 2D reference box is already cut
            if ((r.truncated ?? 0) > 0.5) continue;
            const gtVelo = invertCameraToVelodyne(fr.scene, r.center, r.ry);
            for (const pert of perturbations) {
                const pts = [
                    gtVelo.pos[0],
                    gtVelo.pos[1] + pert.dy,
                    gtVelo.pos[2],
                    0,
                    0,
                    gtVelo.rz,
                    r.length * pert.scale,
                    r.width * pert.scale,
                    r.height * pert.scale,
                ];
                const proj = project(fr.scene, pts);
                if (!area(proj.box)) continue;
                const m = metric({ id: 'sim', ...proj }, r);
                totalMismatches++;
                if (m.iou < 0.5) caughtNaive50++;
                if (!m.valid || m.iou < 0.6 || m.norm > 0.2) caughtPilotM44++;
            }
        }
    }

    if (!totalMismatches) {
        return { sampleCount: 0, naiveIou50RecallPct: null, pilotM44RecallPct: null };
    }
    return {
        sampleCount: totalMismatches,
        naiveIou50RecallPct: (caughtNaive50 / totalMismatches) * 100,
        pilotM44RecallPct: (caughtPilotM44 / totalMismatches) * 100,
    };
}

export function evaluateSingleFrameReport(params: {
    frameNumber: number;
    frameStem: string;
    frameFilename: string;
    scene: M44Scene | null;
    cuboids: M44ProjectedCuboid[];
    error?: string | null;
}): M44FrameReport {
    const {
        frameNumber, frameStem, frameFilename, scene, cuboids, error = null,
    } = params;

    if (!scene || error) {
        return {
            frameNumber,
            frameStem,
            frameFilename,
            hasReference: false,
            sceneName: frameStem || `Frame #${frameNumber}`,
            cuboidCount: cuboids.length,
            refCarCount: 0,
            pairedCount: 0,
            passCount: 0,
            needsFixCount: 0,
            meanConsistencyScore: null,
            meanReprojErrorPx: null,
            rows: [],
            rawResults: [],
            scene: null,
            cuboids,
            error,
        };
    }

    const rawResults = assess(scene, cuboids);
    const rows: M44EnrichedRow[] = rawResults.map((row, idx) => {
        const targetRef = row.r || row.candidate || null;
        const diag = row.o && targetRef ? computePairDiagnostics(scene, row.o, targetRef) : null;
        const fixReasons: string[] = [];
        const errorCategories: M44ErrorCategory[] = [];

        let areaRatio2d: number | null = null;
        let widthRatio2d: number | null = null;
        let heightRatio2d: number | null = null;
        let refCoverage2d: number | null = null;
        let projFill2d: number | null = null;

        if (row.o && targetRef) {
            const a = row.o.box;
            const b = targetRef.box;
            const wProj = Math.max(0, a[2] - a[0]);
            const hProj = Math.max(0, a[3] - a[1]);
            const wRef = Math.max(1e-6, b[2] - b[0]);
            const hRef = Math.max(1e-6, b[3] - b[1]);
            const aProj = wProj * hProj;
            const aRef = wRef * hRef;
            const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
            const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
            const aInter = ix * iy;

            areaRatio2d = aProj / aRef;
            widthRatio2d = wProj / wRef;
            heightRatio2d = hProj / hRef;
            refCoverage2d = aInter / aRef;
            projFill2d = aProj > 0 ? aInter / aProj : 0;
        }

        if (row.status === 'Cảnh báo lệch') {
            const isOversized = (
                areaRatio2d !== null &&
                widthRatio2d !== null &&
                heightRatio2d !== null &&
                refCoverage2d !== null &&
                (
                    areaRatio2d > 1.22 ||
                    (widthRatio2d > 1.18 && refCoverage2d >= 0.78) ||
                    (heightRatio2d > 1.18 && refCoverage2d >= 0.78)
                )
            );
            const isUndersized = (
                !isOversized &&
                areaRatio2d !== null &&
                widthRatio2d !== null &&
                heightRatio2d !== null &&
                projFill2d !== null &&
                (
                    areaRatio2d < 0.80 ||
                    (widthRatio2d < 0.84 && projFill2d >= 0.78) ||
                    (heightRatio2d < 0.84 && projFill2d >= 0.78)
                )
            );

            if (isOversized && areaRatio2d !== null && widthRatio2d !== null && heightRatio2d !== null) {
                errorCategories.push('oversized_2d');
                fixReasons.push(
                    `Cuboid quá rộng so với Bbox 2D (DT ${(areaRatio2d * 100).toFixed(0)}%, ` +
                    `Ngang ${(widthRatio2d * 100).toFixed(0)}%, Cao ${(heightRatio2d * 100).toFixed(0)}% mẫu)`,
                );
            } else if (isUndersized && areaRatio2d !== null && widthRatio2d !== null && heightRatio2d !== null) {
                errorCategories.push('undersized_2d');
                fixReasons.push(
                    `Cuboid quá xiết/hẹp so với Bbox 2D (DT ${(areaRatio2d * 100).toFixed(0)}%, ` +
                    `Ngang ${(widthRatio2d * 100).toFixed(0)}%, Cao ${(heightRatio2d * 100).toFixed(0)}% mẫu)`,
                );
            }

            if ((row.norm !== undefined && row.norm > 0.2) || (!isOversized && !isUndersized)) {
                errorCategories.push('shifted_2d');
                if (row.o && targetRef) {
                    const dx = (row.o.box[0] + row.o.box[2]) / 2 - (targetRef.box[0] + targetRef.box[2]) / 2;
                    const dy = (row.o.box[1] + row.o.box[3]) / 2 - (targetRef.box[1] + targetRef.box[3]) / 2;
                    const dirHint = Math.abs(dx) >= Math.abs(dy) ?
                        (dx >= 0 ? 'lệch phải' : 'lệch trái') :
                        (dy >= 0 ? 'lệch xuống' : 'lệch lên');
                    const normTxt = row.norm !== undefined ? `${(row.norm * 100).toFixed(1)}%` : '—';
                    fixReasons.push(`Lệch vị trí (${dirHint} ${row.px?.toFixed(0) ?? '—'}px · ${normTxt} chéo)`);
                } else if (row.norm !== undefined && row.norm > 0.2) {
                    fixReasons.push(`Lệch tâm 2D (${(row.norm * 100).toFixed(1)}% > 20% đường chéo)`);
                }
            }

            if (row.iou !== undefined && row.iou < 0.6) {
                fixReasons.push(`IoU 2D thấp (${row.iou.toFixed(3)} < 0.600)`);
            }
            if (diag?.dimDiffM) {
                const [dl, dw, dh] = diag.dimDiffM;
                if (Math.max(Math.abs(dl), Math.abs(dw), Math.abs(dh)) > 0.45) {
                    fixReasons.push(
                        `Chênh kích thước 3D (ΔL=${dl >= 0 ? '+' : ''}${dl.toFixed(2)}m, ` +
                        `ΔW=${dw >= 0 ? '+' : ''}${dw.toFixed(2)}m)`,
                    );
                }
            }
        } else if (row.status === 'Mơ hồ · cần duyệt') {
            errorCategories.push('ambiguous');
            fixReasons.push(
                `Tranh chấp cặp ghép với ${row.candidate?.id ?? 'xe kế bên'} (cần tách rõ vị trí 3D)`,
            );
        } else if (row.status === 'Chưa xác định xe') {
            errorCategories.push('extra_3d');
            fixReasons.push('Có label tay (cuboid) nhưng chưa có label mẫu khớp trong bán kính Gate (label dư hoặc đặt sai chỗ)');
        } else if (row.status === 'Ngoài ảnh') {
            errorCategories.push('outside_fov');
            fixReasons.push('Cuboid 3D nằm ngoài vùng nhìn (FOV) của Camera 2D');
        } else if (row.status === 'Chưa có cặp xác nhận') {
            errorCategories.push('missing_3d');
            fixReasons.push(`Có label mẫu ${row.r?.id ?? ''} nhưng chưa có label tay (cuboid) trên LiDAR`);
        }

        if (diag?.isFlipped180) {
            errorCategories.push('flipped_180');
            fixReasons.push(`Ngược hướng đầu–đuôi xe (~180°, ΔYaw=${diag.yawErrorDeg?.toFixed(0)}°)`);
        }

        const primaryErrorLabel = errorCategories.length > 0 ?
            errorCategories.map((c) => M44_ERROR_CATEGORY_LABELS[c]).join(' + ') :
            null;

        const needsFix = !row.pass;
        const isTrue3DMismatch = !row.o || !row.r || (diag?.iou3d !== null && diag?.iou3d !== undefined ?
            diag.iou3d < 0.5 :
            !row.pass);

        return {
            frameNumber,
            frameStem,
            frameFilename,
            rowIndexInFrame: idx,
            row,
            needsFix,
            hasWarningNote: Boolean(diag?.isFlipped180),
            errorCategories,
            primaryErrorLabel,
            fixReasons,
            consistencyScore: row.score ?? null,
            edgeErrorPx: diag?.edgeErrorPx ?? null,
            reprojError8PtsPx: diag?.reprojError8PtsPx ?? null,
            reprojMaxCornerPx: diag?.reprojMaxCornerPx ?? null,
            areaRatio2d,
            widthRatio2d,
            heightRatio2d,
            refCoverage2d,
            projFill2d,
            bevIou3d: diag?.bevIou3d ?? null,
            iou3d: diag?.iou3d ?? null,
            yawErrorDeg: diag?.yawErrorDeg ?? null,
            isFlipped180: diag?.isFlipped180 ?? false,
            dimDiffM: diag?.dimDiffM ?? null,
            isTrue3DMismatch,
        };
    });

    const pairedRows = rows.filter((r) => r.consistencyScore !== null);
    const passCount = rows.filter((r) => r.row.pass).length;
    const needsFixCount = rows.filter((r) => r.needsFix).length;
    const scoreStats = computeDistributionStats(
        pairedRows.map((r) => r.consistencyScore as number),
    );
    const reprojStats = computeDistributionStats(
        pairedRows
            .map((r) => r.reprojError8PtsPx)
            .filter((v): v is number => v !== null),
    );

    return {
        frameNumber,
        frameStem,
        frameFilename,
        hasReference: true,
        sceneName: scene.name,
        cuboidCount: cuboids.length,
        refCarCount: scene.refs.length,
        pairedCount: pairedRows.length,
        passCount,
        needsFixCount,
        meanConsistencyScore: scoreStats.mean,
        meanReprojErrorPx: reprojStats.mean,
        rows,
        rawResults,
        scene,
        cuboids,
        error: null,
    };
}

export function buildFullTaskReport(frames: M44FrameReport[]): M44FullTaskReport {
    const evalFrames = frames.filter((f) => f.hasReference);
    const allRows = evalFrames.flatMap((f) => f.rows);
    const actionRows = allRows
        .filter((r) => r.needsFix || r.hasWarningNote)
        .slice()
        .sort((a, b) => {
            if (a.needsFix !== b.needsFix) return a.needsFix ? -1 : 1;
            const sa = a.consistencyScore ?? -1;
            const sb = b.consistencyScore ?? -1;
            if (sa !== sb) return sa - sb;
            return a.frameNumber - b.frameNumber;
        });

    const pairedRows = allRows.filter((r) => r.row.score !== undefined);
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let tn = 0;

    for (const item of allRows) {
        const flaggedByM44 = !item.row.pass;
        if (item.isTrue3DMismatch && flaggedByM44) tp++;
        else if (!item.isTrue3DMismatch && flaggedByM44) fp++;
        else if (item.isTrue3DMismatch && !flaggedByM44) fn++;
        else tn++;
    }

    const liveMismatchRecallPct = tp + fn > 0 ? (tp / (tp + fn)) * 100 : null;
    const livePrecisionPct = tp + fp > 0 ? (tp / (tp + fp)) * 100 : null;
    const liveF1Pct = (
        liveMismatchRecallPct !== null &&
        livePrecisionPct !== null &&
        liveMismatchRecallPct + livePrecisionPct > 0
    ) ? (2 * liveMismatchRecallPct * livePrecisionPct) / (liveMismatchRecallPct + livePrecisionPct) : null;

    const ambiguousReviewCount = allRows.filter((r) => r.row.status === 'Mơ hồ · cần duyệt').length;
    const cuboidEvaluatedCount = allRows.filter((r) => r.row.o).length;
    const reviewRatePct = cuboidEvaluatedCount > 0 ?
        (ambiguousReviewCount / cuboidEvaluatedCount) * 100 :
        null;

    const bench = runControlledPerturbationBenchmark(evalFrames);
    const errorCategoryCounts: Record<M44ErrorCategory, number> = {
        missing_3d: 0,
        extra_3d: 0,
        outside_fov: 0,
        oversized_2d: 0,
        undersized_2d: 0,
        shifted_2d: 0,
        ambiguous: 0,
        flipped_180: 0,
    };
    for (const item of allRows) {
        for (const cat of item.errorCategories) {
            errorCategoryCounts[cat]++;
        }
    }

    return {
        generatedAt: new Date().toISOString(),
        framesTotal: frames.length,
        framesEvaluated: evalFrames.length,
        framesMissingRef: frames.length - evalFrames.length,
        framesNeedingFix: evalFrames.filter((f) => f.needsFixCount > 0).length,
        totalCuboids: evalFrames.reduce((s, f) => s + f.cuboidCount, 0),
        totalRefCars: evalFrames.reduce((s, f) => s + f.refCarCount, 0),
        pairedCount: pairedRows.length,
        passCount: allRows.filter((r) => r.row.pass).length,
        needsFixBoxCount: allRows.filter((r) => r.needsFix).length,
        flaggedMisalignedCount: allRows.filter((r) => r.row.status === 'Cảnh báo lệch').length,
        ambiguousReviewCount,
        unmatchedCuboidCount: allRows.filter(
            (r) => r.row.status === 'Chưa xác định xe' || r.row.status === 'Ngoài ảnh',
        ).length,
        missingRefCarCount: allRows.filter((r) => r.row.status === 'Chưa có cặp xác nhận').length,
        flipped180Count: allRows.filter((r) => r.isFlipped180).length,
        errorCategoryCounts,
        consistencyScoreStats: computeDistributionStats(
            pairedRows.map((r) => r.consistencyScore as number),
        ),
        iou2dStats: computeDistributionStats(
            pairedRows.map((r) => r.row.iou as number),
        ),
        reproj8PtsStats: computeDistributionStats(
            pairedRows.map((r) => r.reprojError8PtsPx).filter((v): v is number => v !== null),
        ),
        edge4SidesStats: computeDistributionStats(
            pairedRows.map((r) => r.edgeErrorPx).filter((v): v is number => v !== null),
        ),
        center2dPxStats: computeDistributionStats(
            pairedRows.map((r) => r.row.px as number),
        ),
        center3dMStats: computeDistributionStats(
            pairedRows.map((r) => r.row.m as number),
        ),
        bevIou3dStats: computeDistributionStats(
            pairedRows.map((r) => r.bevIou3d).filter((v): v is number => v !== null),
        ),
        mismatchEval: {
            tp,
            fp,
            fn,
            tn,
            liveMismatchRecallPct,
            livePrecisionPct,
            liveF1Pct,
            reviewRatePct,
            baselineRandom10Pct: 10.0,
            baselineNaiveIou50Pct: bench.naiveIou50RecallPct,
            pilotControlledRecallPct: bench.pilotM44RecallPct,
            controlledSampleCount: bench.sampleCount,
        },
        frames,
        allRows,
        actionRows,
    };
}

export function formatFullTaskCsv(report: M44FullTaskReport): string {
    const header = [
        'cvat_frame',
        'kitti_frame',
        'cuboid_id',
        'kitti_ref',
        'consistency_score_100',
        'iou_2d',
        'reproj_err_8pts_px',
        'edge_err_4sides_px',
        'center_2d_px',
        'center_2d_norm_pct',
        'center_3d_m',
        'bev_iou_3d',
        'iou_3d',
        'yaw_err_deg',
        'area_ratio_2d_pct',
        'error_type',
        'status',
        'needs_fix',
        'fix_reasons',
    ];
    const rows = report.allRows.map((item) => {
        const base = values(item.row);
        return [
            String(item.frameNumber),
            item.frameStem,
            base[0],
            base[1],
            base[2],
            base[3],
            item.reprojError8PtsPx !== null ? item.reprojError8PtsPx.toFixed(2) : '—',
            item.edgeErrorPx !== null ? item.edgeErrorPx.toFixed(2) : '—',
            base[4],
            item.row.norm !== undefined ? (item.row.norm * 100).toFixed(1) : '—',
            base[5],
            item.bevIou3d !== null ? item.bevIou3d.toFixed(3) : '—',
            item.iou3d !== null ? item.iou3d.toFixed(3) : '—',
            item.yawErrorDeg !== null ? item.yawErrorDeg.toFixed(1) : '—',
            item.areaRatio2d !== null ? (item.areaRatio2d * 100).toFixed(1) : '—',
            item.primaryErrorLabel || 'Đạt chuẩn',
            base[6],
            item.needsFix ? 'CẦN SỬA' : 'OK',
            item.fixReasons.join('; ') || '—',
        ];
    });
    return [header, ...rows]
        .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(','))
        .join('\r\n');
}

export function formatFullTaskMarkdownReport(taskTitle: string, report: M44FullTaskReport): string {
    const fmt = (v: number | null, d = 1): string => (v !== null ? v.toFixed(d) : 'N/A');
    const me = report.mismatchEval;
    const lines: string[] = [
        `# Báo cáo Kiểm tra Chất lượng Nhãn 2D–3D M44 — ${taskTitle}`,
        '',
        '## 1. Tổng quan toàn Task & Đầu ra Consistency Score',
        `- **Số frame đã kiểm tra:** ${report.framesEvaluated} / ${report.framesTotal} frame` +
            ` (${report.framesNeedingFix} frame có lỗi cần sửa)`,
        `- **Tổng đối tượng:** ${report.totalCuboids} cuboid CVAT · ${report.totalRefCars} xe Car mẫu` +
            ` · ${report.pairedCount} cặp xác nhận · ${report.passCount} cặp Đạt`,
        '- **Phân loại lỗi chi tiết:** ' +
            `Có mẫu·Chưa có label tay = **${report.errorCategoryCounts.missing_3d}** · ` +
            `Có label tay·Chưa có mẫu = **${report.errorCategoryCounts.extra_3d}** · ` +
            `Quá rộng = **${report.errorCategoryCounts.oversized_2d}** · ` +
            `Quá xiết = **${report.errorCategoryCounts.undersized_2d}** · ` +
            `Lệch tâm/vị trí = **${report.errorCategoryCounts.shifted_2d}** · ` +
            `Tranh chấp = **${report.errorCategoryCounts.ambiguous}** · ` +
            `Ngoài FOV = **${report.errorCategoryCounts.outside_fov}** · ` +
            `Ngược 180° = **${report.errorCategoryCounts.flipped_180}**`,
        '- **Consistency Score (100 × IoU):** ' +
            `Mean = **${fmt(report.consistencyScoreStats.mean, 1)}/100** · ` +
            `Median = **${fmt(report.consistencyScoreStats.median, 1)}/100** · ` +
            `Min = **${fmt(report.consistencyScoreStats.min, 1)}/100**`,
        `- **IoU 2D:** Mean = ${fmt(report.iou2dStats.mean, 3)} · ` +
            `Median = ${fmt(report.iou2dStats.median, 3)}`,
        `- **BEV IoU 3D:** Mean = ${fmt(report.bevIou3dStats.mean, 3)} · ` +
            `Median = ${fmt(report.bevIou3dStats.median, 3)}`,
        '',
        '## 2. Chỉ số đo (Baseline → Pilot): Reprojection Error & Mismatch Recall',
        '- **Reprojection Error 8 đỉnh (px):** ' +
            `Mean = **${fmt(report.reproj8PtsStats.mean, 2)} px** · ` +
            `Median = **${fmt(report.reproj8PtsStats.median, 2)} px** · ` +
            `P90 = **${fmt(report.reproj8PtsStats.p90, 2)} px**`,
        '- **Sai lệch 4 biên BBox (`mean_edge_error_px`):** ' +
            `Mean = ${fmt(report.edge4SidesStats.mean, 2)} px · ` +
            `Median = ${fmt(report.edge4SidesStats.median, 2)} px · ` +
            `P90 = ${fmt(report.edge4SidesStats.p90, 2)} px`,
        '- **Lệch tâm 2D / 3D:** ' +
            `Tâm 2D Mean = ${fmt(report.center2dPxStats.mean, 1)} px (P90 = ${fmt(report.center2dPxStats.p90, 1)} px)` +
            ` · Tâm 3D Mean = ${fmt(report.center3dMStats.mean, 2)} m`,
        '- **Mismatch Recall trên nhãn hiện tại của Task:** ' +
            `**${me.liveMismatchRecallPct !== null ? `${me.liveMismatchRecallPct.toFixed(1)}%` : 'N/A (0 lỗi 3D)'}**` +
            ` (TP=${me.tp}, FN=${me.fn}, FP=${me.fp}, TN=${me.tn}` +
            ` · Precision=${fmt(me.livePrecisionPct, 1)}% · F1=${fmt(me.liveF1Pct, 1)}%` +
            ` · Review Rate=${fmt(me.reviewRatePct, 1)}%)`,
        '- **Đối chiếu Baseline → Pilot (trên tập nhiễu có kiểm soát ±0.65m / ±1.1m / scale 0.68–1.35):** ' +
            `Baseline chọn ngẫu nhiên 10% = **${me.baselineRandom10Pct.toFixed(1)}%** → ` +
            `Baseline IoU<0.50 = **${fmt(me.baselineNaiveIou50Pct, 1)}%** → ` +
            `Pilot M44 = **${fmt(me.pilotControlledRecallPct, 1)}%** (n=${me.controlledSampleCount} biến thể)`,
        '',
        `## 3. Danh sách các Frame & Box cần phải sửa (${report.actionRows.length} mục)`,
    ];

    if (!report.actionRows.length) {
        lines.push('- Tất cả các frame đã kiểm tra đều khớp đạt yêu cầu.');
    } else {
        lines.push(
            '| Frame CVAT | Mã KITTI | Cuboid | Xe mẫu | Điểm /100 | ' +
            'Reproj 8 đỉnh (px) | Loại lỗi | Trạng thái | Lý do / Gợi ý sửa |',
        );
        lines.push('|---|---|---|---|---|---|---|---|---|');
        for (const item of report.actionRows) {
            const base = values(item.row);
            lines.push(
                `| #${item.frameNumber} | ${item.frameStem} | ${base[0]} | ${base[1]} | ${base[2]} | ` +
                `${fmt(item.reprojError8PtsPx, 1)} | ${item.primaryErrorLabel || '—'} | ${base[6]} | ` +
                `${item.fixReasons.join('; ') || '—'} |`,
            );
        }
    }

    return lines.join('\r\n');
}

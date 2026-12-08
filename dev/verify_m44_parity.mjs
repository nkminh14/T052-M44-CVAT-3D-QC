// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

/**
 * Cross-verification script comparing the original M44-Cuboid-QC-Batch.html
 * implementation directly against cvat-ui/src/utils/m44-cuboid-qc.ts.
 *
 * Run with Node.js >= 22.6 / 24+:
 *   node dev/verify_m44_parity.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import * as tsM44 from '../cvat-ui/src/utils/m44-cuboid-qc.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const htmlPath = path.join(repoRoot, 'M44-Cuboid-QC-Batch.html');

function loadHtmlEngine() {
    const html = fs.readFileSync(htmlPath, 'utf8');
    const scripts = [...html.matchAll(/<script(?![^>]*type=["']application\/json["'])[^>]*>([\s\S]*?)<\/script>/gi)];
    assert.equal(scripts.length, 1, 'Expected exactly 1 executable <script> block in M44-Cuboid-QC-Batch.html');
    const jsCode = scripts[0][1];

    const elements = new Map();
    const makeEl = (id) => ({
        id,
        value: '',
        valueAsNumber: 0,
        textContent: id === 'session' ? 'null' : '',
        disabled: false,
        open: false,
        files: [],
        width: 960,
        height: 360,
        classList: { toggle() {} },
        replaceChildren() {},
        insertRow: () => ({
            classList: { toggle() {} },
            insertCell: () => ({ append() {}, textContent: '', className: '' }),
        }),
        getContext: () => ({
            fillStyle: '',
            strokeStyle: '',
            font: '',
            lineWidth: 1,
            globalAlpha: 1,
            fillRect() {},
            strokeRect() {},
            drawImage() {},
            setLineDash() {},
            fillText() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            stroke() {},
        }),
    });

    const getEl = (id) => {
        if (!elements.has(id)) elements.set(id, makeEl(id));
        return elements.get(id);
    };

    const sandbox = {
        console,
        Math,
        Number,
        String,
        Array,
        Object,
        Set,
        Error,
        JSON,
        Promise,
        Blob,
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
        setTimeout,
        localStorage: {
            getItem: () => null,
            setItem() {},
            removeItem() {},
        },
        document: {
            documentElement: { outerHTML: '<html><script type="application/json" id="session">null</script></html>' },
            getElementById: getEl,
            createElement: (tag) => makeEl(tag),
        },
    };

    vm.createContext(sandbox);
    vm.runInContext(
        `${jsCode}\n;globalThis.__m44Exports = {` +
        ' demo, sample, mul, camera, clip, area, project, metric, assess, values, realScene,' +
        ' setSceneObj: (s) => { scene = s; }, getSceneObj: () => scene };',
        sandbox,
    );
    return sandbox.__m44Exports;
}

function assertNumbersExact(actual, expected, label) {
    assert.equal(actual.length, expected.length, `${label}: length mismatch`);
    for (let i = 0; i < expected.length; i++) {
        assert.equal(actual[i], expected[i], `${label}[${i}]: mismatch (${actual[i]} vs ${expected[i]})`);
    }
}

function assertProjectionEqual(htmlProj, tsProj, label) {
    assertNumbersExact(tsProj.center, htmlProj.center, `${label}: center`);
    assertNumbersExact(tsProj.box, htmlProj.box, `${label}: box`);
    assert.equal(tsProj.lines.length, htmlProj.lines.length, `${label}: lines count mismatch`);
    for (let i = 0; i < htmlProj.lines.length; i++) {
        assertNumbersExact(tsProj.lines[i][0], htmlProj.lines[i][0], `${label}: line[${i}][0]`);
        assertNumbersExact(tsProj.lines[i][1], htmlProj.lines[i][1], `${label}: line[${i}][1]`);
    }
}

function assertAssessEqual(htmlRows, tsRows, htmlValuesFn, label) {
    assert.equal(tsRows.length, htmlRows.length, `${label}: row count mismatch`);
    for (let i = 0; i < htmlRows.length; i++) {
        const hr = htmlRows[i];
        const tr = tsRows[i];
        assert.equal(tr.o?.id, hr.o?.id, `${label}[${i}]: cuboid id mismatch`);
        assert.equal(tr.r?.id, hr.r?.id, `${label}[${i}]: matched ref id mismatch`);
        assert.equal(tr.candidate?.id, hr.candidate?.id, `${label}[${i}]: candidate ref id mismatch`);
        assert.equal(tr.status, hr.status, `${label}[${i}]: status mismatch`);
        assert.equal(Boolean(tr.pass), Boolean(hr.pass), `${label}[${i}]: pass flag mismatch`);
        assert.equal(tr.iou, hr.iou, `${label}[${i}]: raw IoU mismatch`);
        assert.equal(tr.px, hr.px, `${label}[${i}]: raw 2D center px mismatch`);
        assert.equal(tr.norm, hr.norm, `${label}[${i}]: raw norm mismatch`);
        assert.equal(tr.m, hr.m, `${label}[${i}]: raw 3D distance m mismatch`);
        assert.equal(tr.rank, hr.rank, `${label}[${i}]: raw rank mismatch`);
        assert.equal(tr.score, hr.score, `${label}[${i}]: raw score mismatch`);
        assertNumbersExact(tsM44.values(tr), htmlValuesFn(hr), `${label}[${i}]: display rounded values()`);
    }
}

const htmlEngine = loadHtmlEngine();
let totalChecks = 0;

// ---------------------------------------------------------------------------
// 1. Parity on original HTML demo scene & shifted example
// ---------------------------------------------------------------------------
{
    htmlEngine.setSceneObj(htmlEngine.demo);
    const demoCuboids = htmlEngine.sample;

    const htmlObjs = demoCuboids.map((p, i) => ({ id: `C${i + 1}`, ...htmlEngine.project(p) }));
    const tsObjs = demoCuboids.map((p, i) => ({ id: `C${i + 1}`, ...tsM44.project(htmlEngine.demo, p) }));
    htmlObjs.forEach((ho, idx) => assertProjectionEqual(ho, tsObjs[idx], `Demo cuboid ${idx}`));

    const htmlRes = htmlEngine.assess(htmlObjs);
    const tsRes = tsM44.assess(htmlEngine.demo, tsObjs);
    assertAssessEqual(htmlRes, tsRes, htmlEngine.values, 'Demo sample');
    totalChecks++;

    // Shifted example from HTML button ("Thử cuboid lệch": arr[0][1] += 1.35)
    const shifted = demoCuboids.map((p) => p.slice());
    shifted[0][1] += 1.35;
    const htmlShiftedObjs = shifted.map((p, i) => ({ id: `C${i + 1}`, ...htmlEngine.project(p) }));
    const tsShiftedObjs = shifted.map((p, i) => ({ id: `C${i + 1}`, ...tsM44.project(htmlEngine.demo, p) }));
    assertAssessEqual(
        htmlEngine.assess(htmlShiftedObjs),
        tsM44.assess(htmlEngine.demo, tsShiftedObjs),
        htmlEngine.values,
        'Demo shifted example',
    );
    totalChecks++;
}

// ---------------------------------------------------------------------------
// 2. Parity on realistic KITTI calib + label_2 + 1242x375 camera frame
// ---------------------------------------------------------------------------
{
    const kittiCalib = [
        'P0: 7.215377e+02 0.000000e+00 6.095593e+02 0.000000e+00 0.000000e+00 7.215377e+02 1.728540e+02 0.000000e+00 0.000000e+00 0.000000e+00 1.000000e+00 0.000000e+00',
        'P1: 7.215377e+02 0.000000e+00 6.095593e+02 -3.875744e+02 0.000000e+00 7.215377e+02 1.728540e+02 0.000000e+00 0.000000e+00 0.000000e+00 1.000000e+00 0.000000e+00',
        'P2: 7.215377e+02 0.000000e+00 6.095593e+02 4.485728e+01 0.000000e+00 7.215377e+02 1.728540e+02 2.163791e-01 0.000000e+00 0.000000e+00 1.000000e+00 2.745884e-03',
        'P3: 7.215377e+02 0.000000e+00 6.095593e+02 -3.395242e+02 0.000000e+00 7.215377e+02 1.728540e+02 2.199936e+00 0.000000e+00 0.000000e+00 1.000000e+00 2.729905e-03',
        'R0_rect: 9.999239e-01 9.837760e-03 -7.445048e-03 -9.869795e-03 9.999421e-01 -4.278459e-03 7.402527e-03 4.351614e-03 9.999631e-01',
        'Tr_velo_to_cam: 7.533745e-03 -9.999714e-01 -6.166020e-04 -4.069766e-03 1.480249e-02 7.280733e-04 -9.998902e-01 -7.631618e-02 9.998621e-01 7.523790e-03 1.480755e-02 -2.717806e-01',
        'Tr_imu_to_velo: 9.999976e-01 7.553071e-04 -2.035826e-03 -8.086759e-01 -7.854027e-04 9.998898e-01 -1.482298e-02 3.195559e-01 2.024406e-03 1.482454e-02 9.998881e-01 -7.997231e-01',
    ].join('\n');

    // Includes Pedestrian and DontCare lines to verify line-index K1/K3/K5 preservation & bbox clipping
    const kittiLabel2 = [
        'Car 0.00 0 -1.57 547.10 175.20 655.40 256.80 1.48 1.60 3.89 -0.15 1.65 16.40 -1.58',
        'Pedestrian 0.00 0 -0.20 712.40 143.00 810.73 307.92 1.89 0.48 1.20 1.84 1.47 8.41 0.01',
        'Car 0.25 1 -1.82 0.00 185.00 285.50 378.00 1.52 1.68 4.20 -4.85 1.72 11.20 -1.90',
        'DontCare -1 -1 -10 503.89 169.71 590.61 190.13 -1 -1 -1 -1000 -1000 -1000 -10',
        'Car 0.00 0 1.52 780.00 172.00 920.00 232.00 1.55 1.72 4.45 4.20 1.62 21.50 1.48',
    ].join('\n');

    const mockImg = { width: 1242, height: 375 };
    const pack = { name: '000008', cal: kittiCalib, labels: kittiLabel2 };

    const htmlScene = htmlEngine.realScene(pack, mockImg);
    const tsScene = tsM44.realScene(pack, mockImg);

    assert.equal(tsScene.name, htmlScene.name);
    assertNumbersExact(tsScene.P2, htmlScene.P2, 'KITTI P2');
    assertNumbersExact(tsScene.R0_rect, htmlScene.R0_rect, 'KITTI R0_rect');
    assertNumbersExact(tsScene.Tr_velo_to_cam, htmlScene.Tr_velo_to_cam, 'KITTI Tr_velo_to_cam');
    assert.equal(tsScene.refs.length, htmlScene.refs.length);
    tsScene.refs.forEach((r, idx) => {
        assert.equal(r.id, htmlScene.refs[idx].id);
        assert.equal(r.length, htmlScene.refs[idx].length);
        assertNumbersExact(r.box, htmlScene.refs[idx].box, `KITTI ref[${idx}].box`);
        assertNumbersExact(r.center, htmlScene.refs[idx].center, `KITTI ref[${idx}].center`);
    });
    assert.deepEqual(tsScene.refs.map((r) => r.id), ['K1', 'K3', 'K5']);

    htmlEngine.setSceneObj(htmlScene);

    const kittiCuboids = [
        // Matches K1 closely -> Đạt
        [16.65, 0.03, -0.97, 0.01, -0.01, 0.01, 3.89, 1.60, 1.48, 0, 0, 0, 0, 0, 0, 0],
        // Matches K3 but shifted -> Cảnh báo lệch
        [11.50, 4.40, -1.02, 0, 0, 0.33, 4.20, 1.68, 1.52, 0, 0, 0, 0, 0, 0, 0],
        // Far from any ref -> Chưa xác định xe
        [14.0, -3.5, -0.9, 0, 0, 0, 3.8, 1.6, 1.5, 0, 0, 0, 0, 0, 0, 0],
        // Behind camera -> Ngoài ảnh
        [-5.0, 0.0, 0.0, 0, 0, 0, 4.0, 1.8, 1.5, 0, 0, 0, 0, 0, 0, 0],
        // Crossing z=0.1 plane near camera -> tests near-plane clipping
        [0.4, 0.1, -0.5, 0.05, -0.03, 0.2, 4.2, 1.8, 1.5, 0, 0, 0, 0, 0, 0, 0],
        // Note: K5 is left unmatched -> Chưa có cặp xác nhận
    ];

    const htmlKittiObjs = kittiCuboids.map((p, i) => ({ id: `#${i + 1}`, ...htmlEngine.project(p) }));
    const tsKittiObjs = kittiCuboids.map((p, i) => ({ id: `#${i + 1}`, ...tsM44.project(tsScene, p) }));
    htmlKittiObjs.forEach((ho, idx) => assertProjectionEqual(ho, tsKittiObjs[idx], `KITTI cuboid #${idx + 1}`));

    const htmlKittiRes = htmlEngine.assess(htmlKittiObjs);
    const tsKittiRes = tsM44.assess(tsScene, tsKittiObjs);
    assertAssessEqual(htmlKittiRes, tsKittiRes, htmlEngine.values, 'KITTI 000008 full scene');
    console.log('\n[KITTI 000008 Side-by-Side Parity]');
    tsKittiRes.forEach((row, idx) => {
        console.log(
            `  Row ${idx + 1}: HTML=${JSON.stringify(htmlEngine.values(htmlKittiRes[idx]))}` +
            ` | TS=${JSON.stringify(tsM44.values(row))}` +
            (row.o ? ` | box=[${row.o.box.map((v) => v.toFixed(2)).join(', ')}]` : ''),
        );
    });
    totalChecks++;
}

// ---------------------------------------------------------------------------
// 3. Exact boundary / threshold operator tests (>= vs >, <= vs <, < vs <=)
// ---------------------------------------------------------------------------
function runSyntheticAssessBoth(sceneRefs, synthObjs, w = 1000, h = 1000) {
    const customScene = {
        name: 'BoundaryTest',
        w,
        h,
        P2: [500, 0, 500, 0, 0, 500, 500, 0, 0, 0, 1, 0],
        R0_rect: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        Tr_velo_to_cam: [0, -1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0],
        refs: sceneRefs,
    };
    htmlEngine.setSceneObj(customScene);
    const hRes = htmlEngine.assess(synthObjs);
    const tRes = tsM44.assess(customScene, synthObjs);
    assertAssessEqual(hRes, tRes, htmlEngine.values, 'Synthetic boundary');
    return tRes;
}

// 3a. Depth clipping exact threshold d = 0.1
{
    const identityCamScene = {
        name: 'ClipDepth',
        w: 1000,
        h: 1000,
        P2: [100, 0, 500, 0, 0, 100, 500, 0, 0, 0, 1, 0],
        R0_rect: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        Tr_velo_to_cam: [0, -1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0],
        refs: [],
    };
    htmlEngine.setSceneObj(identityCamScene);

    // Use l = 0.25 (l/2 = 0.125 = 2^-3) and x = 0.1 - 0.125 = -0.025 so x + l/2 === 0.1 in IEEE-754 float64!
    assert.equal(-0.025 + 0.125, 0.1, 'Sanity check exact IEEE-754 0.1');
    const exactAtPointOne = [-0.025, 0, 0, 0, 0, 0, 0.25, 0.25, 0.25];
    const hProjEq = htmlEngine.project(exactAtPointOne);
    const tProjEq = tsM44.project(identityCamScene, exactAtPointOne);
    assertProjectionEqual(hProjEq, tProjEq, 'Depth exact d = 0.1');
    assert.ok(tProjEq.lines.length > 0, 'Edges at exact d = 0.1 must NOT be discarded');

    // Just below 0.1: max z_cam = 0.1 - 1e-12 => all edges discarded => box [0,0,0,0]
    const belowPointOne = [-0.025 - 1e-12, 0, 0, 0, 0, 0, 0.25, 0.25, 0.25];
    const hProjLt = htmlEngine.project(belowPointOne);
    const tProjLt = tsM44.project(identityCamScene, belowPointOne);
    assertProjectionEqual(hProjLt, tProjLt, 'Depth d < 0.1');
    assert.equal(tProjLt.lines.length, 0);
    assert.deepEqual(tProjLt.box, [0, 0, 0, 0]);
    totalChecks++;
}

// 3b. 3D Gate exact boundary: gate = max(1.5, 0.65 * length), valid: m <= gate
{
    const refShort = [{ id: 'K1', box: [100, 100, 200, 200], center: [0, 0, 10], length: 2.0 }]; // gate = 1.5
    const objExactGate = [{ id: '#1', box: [100, 100, 200, 200], center: [1.5, 0, 10], lines: [] }];
    const resExact = runSyntheticAssessBoth(refShort, objExactGate);
    assert.equal(resExact[0].status, 'Đạt', 'm === gate (1.5) must be accepted (<=)');

    const objOverGate = [{ id: '#1', box: [100, 100, 200, 200], center: [1.5 + 1e-9, 0, 10], lines: [] }];
    const resOver = runSyntheticAssessBoth(refShort, objOverGate);
    assert.equal(resOver[0].status, 'Chưa xác định xe', 'm > gate must be rejected');

    const refLong = [{ id: 'K1', box: [100, 100, 200, 200], center: [0, 0, 10], length: 4.0 }]; // gate = 2.6
    const objExactLongGate = [{ id: '#1', box: [100, 100, 200, 200], center: [0, 2.6, 10], lines: [] }];
    const resExactLong = runSyntheticAssessBoth(refLong, objExactLongGate);
    assert.equal(resExactLong[0].status, 'Đạt', 'm === 0.65*length (2.6) must be accepted (<=)');
    totalChecks++;
}

// 3c. Pass exact boundary: iou >= 0.6 && norm <= 0.2, plus rounding-only-at-display check
{
    // Reference box 100x100 at [100, 100, 200, 200] (area = 10000, diag = 100*sqrt(2))
    // Cuboid box [100, 100, 200, 160] => intersection = 6000, union = 10000 => exact IoU = 0.6!
    // Centers: ref (150, 150), cuboid (150, 130) => px = 20, norm = 20 / 141.421356 = 0.1414 <= 0.2!
    const ref = [{ id: 'K1', box: [100, 100, 200, 200], center: [0, 0, 10], length: 4.0 }];
    const objIouExact = [{ id: '#1', box: [100, 100, 200, 160], center: [0, 0, 10], lines: [] }];
    const resIouExact = runSyntheticAssessBoth(ref, objIouExact);
    assert.equal(resIouExact[0].iou, 0.6);
    assert.equal(resIouExact[0].status, 'Đạt', 'Exact IoU === 0.6 must pass (>= 0.6)');

    // Raw IoU = 0.5999 -> displays IoU "0.600" and score "60.0", MUST STILL BE "Cảnh báo lệch"!
    const objIou5999 = [{ id: '#1', box: [100, 100, 200, 159.99], center: [0, 0, 10], lines: [] }];
    const resIou5999 = runSyntheticAssessBoth(ref, objIou5999);
    assert.equal(resIou5999[0].status, 'Cảnh báo lệch', 'IoU = 0.5999 must NOT be rounded before comparison');
    assert.equal(tsM44.values(resIou5999[0])[2], '60.0');
    assert.equal(tsM44.values(resIou5999[0])[3], '0.600');

    // Exact norm === 0.2: Reference box 60x80 => diag = 100!
    // Ref: [100, 100, 160, 180] (center 130, 140, area = 4800, diag = 100).
    // Shift cuboid by dx = 20, dy = 0 with wider/same box? Let's shift [120, 100, 180, 180]:
    // Wait: [120, 100, 180, 180] has I = 40*80 = 3200, U = 6400 => IoU = 0.5 < 0.6.
    // Instead make cuboid larger centered at (150, 140) so px = 20 => norm = 20 / 100 === 0.2 AND IoU >= 0.6!
    // Cuboid [115, 100, 185, 180]: center = (150, 140) -> dx = 20, dy = 0 -> px = 20 -> norm === 0.2!
    // Intersection with [100, 100, 160, 180] is [115, 100, 160, 180] -> 45*80 = 3600;
    // Area(cuboid) = 70*80 = 5600; Union = 4800 + 5600 - 3600 = 6800; IoU = 3600/6800 = 0.529...
    // Make ref [100, 100, 260, 220]: width=160, height=120 => diag = 200! Center = (180, 160), area = 19200.
    // Cuboid centered at (220, 160) => dx = 40 => px = 40 => norm = 40 / 200 === 0.2!
    // Cuboid [130, 100, 310, 220]: center = (220, 160), area = 180*120 = 21600.
    // Intersection = [130, 100, 260, 220] = 130*120 = 15600; Union = 19200 + 21600 - 15600 = 25200;
    // IoU = 15600 / 25200 = 0.6190476 >= 0.6, norm === 0.2!
    const refDiag200 = [{ id: 'K1', box: [100, 100, 260, 220], center: [0, 0, 10], length: 4.0 }];
    const objNormExact = [{ id: '#1', box: [130, 100, 310, 220], center: [0, 0, 10], lines: [] }];
    const resNormExact = runSyntheticAssessBoth(refDiag200, objNormExact);
    assert.equal(resNormExact[0].norm, 0.2);
    assert.equal(resNormExact[0].status, 'Đạt', 'Exact norm === 0.2 must pass (<= 0.2)');

    const objNormOver = [{ id: '#1', box: [130 + 1e-7, 100, 310 + 1e-7, 220], center: [0, 0, 10], lines: [] }];
    const resNormOver = runSyntheticAssessBoth(refDiag200, objNormOver);
    assert.equal(resNormOver[0].status, 'Cảnh báo lệch', 'norm > 0.2 must warn');
    totalChecks++;
}

// 3d. Ambiguity boundaries: other2d (> 0.25 && > best.iou + 0.15), second option (< 0.12), competitor (< 0.12)
{
    // other2d boundary: K1 at 3D distance 0 (best), K2 outside 3D gate (m=10) with IoU === 0.25 vs 0.25 + eps
    // Cuboid [100, 100, 200, 200] (area 10000).
    // K1 box [300, 300, 400, 400] => best.iou = 0.
    // K2 box [100, 100, 200, 125] => I = 2500, U = 10000 => K2.iou === 0.25!
    const refsOther2d = [
        { id: 'K1', box: [300, 300, 400, 400], center: [0, 0, 10], length: 4.0 },
        { id: 'K2', box: [100, 100, 200, 125], center: [10, 0, 10], length: 4.0 },
    ];
    const objOther2dEq = [{ id: '#1', box: [100, 100, 200, 200], center: [0, 0, 10], lines: [] }];
    const resOtherEq = runSyntheticAssessBoth(refsOther2d, objOther2dEq);
    assert.notEqual(resOtherEq[0].status, 'Mơ hồ · cần duyệt', 'other2d IoU === 0.25 must NOT be ambiguous (strict >)');

    const refsOther2dGt = [
        { id: 'K1', box: [300, 300, 400, 400], center: [0, 0, 10], length: 4.0 },
        { id: 'K2', box: [100, 100, 200, 125.001], center: [10, 0, 10], length: 4.0 },
    ];
    const resOtherGt = runSyntheticAssessBoth(refsOther2dGt, objOther2dEq);
    assert.equal(resOtherGt[0].status, 'Mơ hồ · cần duyệt', 'other2d IoU > 0.25 && > best.iou + 0.15 must be ambiguous');

    // Rank gap exact 0.12 between opts[0] and opts[1]:
    // With IoU = 1.0 for both, rank = 0.75*(1 - m/gate) + 0.25.
    // For gate = 2.0 (length = 2.0 -> gate = max(1.5, 1.3) = 1.5):
    // Let's use length = 4.0 -> gate = 2.6, or length = 2.0 -> gate = 1.5!
    // With gate = 1.5: 0.75 * (m2 - m1) / 1.5 = 0.5 * (m2 - m1).
    // Set m1 = 0 (rank1 = 1.0), m2 = 0.24 => rank2 = 1.0 - 0.5 * 0.24 = 0.88 => rank1 - rank2 === 0.12!
    const refsRankGapEq = [
        { id: 'K1', box: [100, 100, 200, 200], center: [0, 0, 10], length: 2.0 },
        { id: 'K2', box: [100, 100, 200, 200], center: [0.24, 0, 10], length: 2.0 },
    ];
    const objRankGap = [{ id: '#1', box: [100, 100, 200, 200], center: [0, 0, 10], lines: [] }];
    const resGapEq = runSyntheticAssessBoth(refsRankGapEq, objRankGap);
    assert.equal(resGapEq[0].status, 'Đạt', 'Exact rank gap === 0.12 must NOT be ambiguous (< 0.12 is false)');

    const refsRankGapLt = [
        { id: 'K1', box: [100, 100, 200, 200], center: [0, 0, 10], length: 2.0 },
        { id: 'K2', box: [100, 100, 200, 200], center: [0.24 - 1e-9, 0, 10], length: 2.0 },
    ];
    const resGapLt = runSyntheticAssessBoth(refsRankGapLt, objRankGap);
    assert.equal(resGapLt[0].status, 'Mơ hồ · cần duyệt', 'Rank gap < 0.12 must be ambiguous');
    assert.equal(resGapLt[0].candidate?.id, 'K1');

    // Competitor cuboid rank gap === 0.12 vs < 0.12:
    const refSingle = [{ id: 'K1', box: [100, 100, 200, 200], center: [0, 0, 10], length: 2.0 }];
    const compObjsEq = [
        { id: '#1', box: [100, 100, 200, 200], center: [0, 0, 10], lines: [] }, // rank = 1.0
        { id: '#2', box: [100, 100, 200, 200], center: [0.24, 0, 10], lines: [] }, // rank = 0.88 (gap === 0.12)
    ];
    const resCompEq = runSyntheticAssessBoth(refSingle, compObjsEq);
    assert.equal(resCompEq[0].status, 'Đạt', 'Winner with competitor gap === 0.12 must be confirmed');
    assert.equal(resCompEq[1].status, 'Mơ hồ · cần duyệt', 'Loser competitor must be marked ambiguous');

    const compObjsLt = [
        { id: '#1', box: [100, 100, 200, 200], center: [0, 0, 10], lines: [] },
        { id: '#2', box: [100, 100, 200, 200], center: [0.24 - 1e-9, 0, 10], lines: [] },
    ];
    const resCompLt = runSyntheticAssessBoth(refSingle, compObjsLt);
    assert.equal(resCompLt[0].status, 'Mơ hồ · cần duyệt');
    assert.equal(resCompLt[1].status, 'Mơ hồ · cần duyệt');
    assert.equal(resCompLt[2].status, 'Chưa có cặp xác nhận');
    totalChecks++;
}

// ---------------------------------------------------------------------------
// 4. CVAT live state extraction & KITTI frame stem matching checks
// ---------------------------------------------------------------------------
{
    assert.equal(tsM44.extractKittiFrameStem('velodyne/000008.bin'), '000008');
    assert.equal(tsM44.extractKittiFrameStem('pointcloud\\007481.pcd'), '007481');
    assert.equal(tsM44.extractKittiFrameStem('000001.pcd'), '000001');

    const labels = [
        { id: 10, name: 'Pedestrian' },
        { id: 11, name: 'Car' },
        { id: 12, name: 'Cyclist' },
    ];
    assert.deepEqual(tsM44.getDefaultCarLabelIds(labels), [11]);

    const mockStates = [
        {
            clientID: 1,
            shapeType: 'cuboid',
            outside: false,
            label: { id: 11, name: 'Car' },
            points: [12, 2, -0.75, 0, 0, 0.05, 4, 1.8, 1.5, 0, 0, 0, 0, 0, 0, 0],
        },
        {
            clientID: 2,
            shapeType: 'cuboid',
            outside: false,
            label: { id: 10, name: 'Pedestrian' },
            points: [10, 0, -0.5, 0, 0, 0, 0.8, 0.6, 1.7, 0, 0, 0, 0, 0, 0, 0],
        },
        {
            clientID: 3,
            shapeType: 'cuboid',
            outside: true,
            label: { id: 11, name: 'Car' },
            points: [18, -2, -0.75, 0, 0, -0.1, 4.3, 1.9, 1.5, 0, 0, 0, 0, 0, 0, 0],
        },
    ];

    const projected = tsM44.buildProjectedCuboidsFromCVAT(mockStates, htmlEngine.demo, {
        allowedLabelIds: new Set([11]),
        livePointsOverride: {
            clientID: 1,
            points: [12, 3.35, -0.75, 0, 0, 0.05, 4, 1.8, 1.5, 0, 0, 0, 0, 0, 0, 0],
        },
    });
    assert.equal(projected.length, 1, 'Should include only active Car cuboid (excluding Pedestrian & outside)');
    assert.equal(projected[0].id, '#1');
    assert.equal(projected[0].clientID, 1);
    totalChecks++;
}

// ---------------------------------------------------------------------------
// 5. Real Team KITTI Dataset (000008 + job43.json) if present in m44_data/
// ---------------------------------------------------------------------------
{
    const realImgPath = path.join(repoRoot, 'm44_data', 'kitti', 'image_2', '000008.png');
    const realCalPath = path.join(repoRoot, 'm44_data', 'kitti', 'calib', '000008.txt');
    const realLblPath = path.join(repoRoot, 'm44_data', 'kitti', 'label_2', '000008.txt');
    const realJobPath = path.join(repoRoot, 'm44_data', 'job43.json');
    if (
        fs.existsSync(realImgPath) &&
        fs.existsSync(realCalPath) &&
        fs.existsSync(realLblPath) &&
        fs.existsSync(realJobPath)
    ) {
        const pngBuf = fs.readFileSync(realImgPath);
        const dims = { width: pngBuf.readUInt32BE(16), height: pngBuf.readUInt32BE(20) };
        const pack = {
            name: '000008',
            cal: fs.readFileSync(realCalPath, 'utf8'),
            labels: fs.readFileSync(realLblPath, 'utf8'),
        };
        const job43 = JSON.parse(fs.readFileSync(realJobPath, 'utf8'));
        const records = job43.tracks.map((t) => ({ id: `track-${t.id}`, points: t.shapes[0].points }));

        const hRealScene = htmlEngine.realScene(pack, dims);
        const tRealScene = tsM44.realScene(pack, dims);
        htmlEngine.setSceneObj(hRealScene);

        const hRealObjs = records.map((c) => ({ id: c.id, ...htmlEngine.project(c.points) }));
        const tRealObjs = records.map((c) => ({ id: c.id, ...tsM44.project(tRealScene, c.points) }));
        hRealObjs.forEach((ho, idx) => assertProjectionEqual(ho, tRealObjs[idx], `Real 000008 ${ho.id}`));

        const hRealRes = htmlEngine.assess(hRealObjs);
        const tRealRes = tsM44.assess(tRealScene, tRealObjs);
        assertAssessEqual(hRealRes, tRealRes, htmlEngine.values, 'Real KITTI 000008 + job43.json');
        console.log(`\n[Real Team Data: KITTI 000008 (${dims.width}x${dims.height}) + job43.json]`);
        tRealRes.forEach((row, idx) => {
            console.log(
                `  Row ${idx + 1}: HTML=${JSON.stringify(htmlEngine.values(hRealRes[idx]))}` +
                ` | TS=${JSON.stringify(tsM44.values(row))}`,
            );
        });
        totalChecks++;
    }
}

console.log(`PASS: All ${totalChecks} verification suites matched M44-Cuboid-QC-Batch.html bit-for-bit!`);

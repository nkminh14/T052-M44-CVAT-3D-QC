// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { extractTxtEntriesFromZipBuffer } from '../cvat-ui/src/utils/m44-zip.ts';
import { checkPairs, indexSources } from '../cvat-ui/src/utils/m44-kitti-task-qc.ts';

const [fixture, pythonPath, outputPath] = process.argv.slice(2);
if (!fixture || !pythonPath || !outputPath) {
    throw new Error('Usage: node verify_m44_python_ts_parity.mjs FIXTURE PYTHON_JSON REPORT_JSON');
}
const manifest = JSON.parse(readFileSync(`${fixture}/fixture-manifest.json`, 'utf8'));
const python = JSON.parse(readFileSync(pythonPath, 'utf8'));
const bytes = readFileSync(`${fixture}/kitti-source.zip`);
const sources = indexSources(await extractTxtEntriesFromZipBuffer(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
));

const tolerance = 1e-8;
const differences = [];
const measured = [];
const close = (a, b, key) => {
    if (a === null || b === null) {
        if (a !== b) differences.push({ key, expected: a, actual: b });
    } else if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) > tolerance) {
        differences.push({ key, expected: a, actual: b, absolute_difference: Math.abs(a - b) });
    }
};
for (const frame of manifest.frames) {
    const source = sources.get(frame.frame_id);
    assert.ok(source?.labels !== undefined && source?.calibration !== undefined, frame.frame_id);
    const [width, height] = frame.image_size;
    const pairs = checkPairs(source.labels, source.calibration, width, height, python.threshold);
    const expected = python.rows.filter((row) => row.frame_id === frame.frame_id);
    assert.equal(pairs.length, expected.length, `Car count in ${frame.frame_id}`);
    for (const pair of pairs) {
        const reference = expected.find((row) => row.object_id === pair.objectId);
        assert.ok(reference, `Missing Python object ${frame.frame_id}/K${pair.objectId}`);
        const prefix = `${frame.frame_id}/K${pair.objectId}`;
        if (pair.status !== reference.status) {
            differences.push({ key: `${prefix}.status`, expected: reference.status, actual: pair.status });
        }
        close(reference.iou, pair.iou, `${prefix}.iou`);
        close(reference.mean_edge_error_px, pair.meanEdgeErrorPx, `${prefix}.mean_edge_error_px`);
        assert.equal(pair.corners.length, reference.corners.length, `${prefix}.corner_count`);
        pair.corners.forEach((uv, i) => uv.forEach((value, j) =>
            close(reference.corners[i][j], value, `${prefix}.corner_${i}_${j}`)));
        if (pair.corners.length === 8) {
            const xs = pair.corners.map((p) => p[0]);
            const ys = pair.corners.map((p) => p[1]);
            const projected = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
            projected.forEach((value, i) => close(reference.projected_box[i], value, `${prefix}.projected_${i}`));
            const clipped = projected.map((value, i) =>
                Math.max(0, Math.min(value, (i % 2 ? height : width) - 1)));
            clipped.forEach((value, i) =>
                close(reference.clipped_projected_box[i], value, `${prefix}.clipped_projected_${i}`));
        }
        measured.push({ frame_id: frame.frame_id, object_id: pair.objectId, status: pair.status,
            iou: pair.iou, mean_edge_error_px: pair.meanEdgeErrorPx });
    }
}
const report = { fixture_frames: manifest.frames.length, objects: measured.length,
    tolerance_absolute: tolerance, differences, status: differences.length ? 'FAIL' : 'PASS', rows: measured };
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
assert.equal(differences.length, 0, 'Python/TypeScript parity differences');
console.log(`PASS: ${measured.length} objects in ${manifest.frames.length} real KITTI frames; ` +
    `8 corners, envelope, clipped box, IoU, edge error and status agree within ${tolerance}`);

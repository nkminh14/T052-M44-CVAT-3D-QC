// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractTxtEntriesFromZipBuffer } from '../cvat-ui/src/utils/m44-zip.ts';
import {
    checkPairs, indexSources, kittiContextId, kittiFrameId, rankedFlags,
} from '../cvat-ui/src/utils/m44-kitti-task-qc.ts';

const id = '000008';
const text = (folder) => readFileSync(new URL(`../m44_data/kitti/${folder}/${id}.txt`, import.meta.url), 'utf-8');
const labels = text('label_2');
const calibration = text('calib');
const results = checkPairs(labels, calibration, 1242, 375, 0.85);
assert.equal(results.length, 6);
assert.equal(results[0].status, 'REVIEW');
const clean = results.find((row) => row.objectId === 6);
assert.equal(clean.status, 'PASS');
assert.ok(Math.abs(clean.iou - 0.9711096331637186) < 1e-10);
assert.equal(clean.corners.length, 8);

function shifted(delta) {
    const copy = labels.split(/\r?\n/);
    const fields = copy[5].trim().split(/\s+/);
    fields[11] = String(Number(fields[11]) + delta);
    copy[5] = fields.join(' ');
    return checkPairs(copy.join('\n'), calibration, 1242, 375, 0.85).find((row) => row.objectId === 6);
}

const slight = shifted(1);
const severe = shifted(2);
assert.ok(Math.abs(slight.iou - 0.33436150200786013) < 1e-10);
assert.ok(Math.abs(severe.iou - 0.023617099233950698) < 1e-10);
assert.deepEqual(rankedFlags([
    { frame: 0, kittiId: id, jobId: 10, pair: slight },
    { frame: 1, kittiId: id, jobId: 11, pair: severe },
    { frame: 2, kittiId: id, jobId: 11, pair: clean },
]).map((row) => row.frame), [1, 0]);
assert.equal(kittiFrameId('velodyne_points/data/000008.pcd'), id);
assert.equal(kittiFrameId('some_other_media.jpg'), null);
assert.equal(kittiContextId('IMAGE_02/data/000008'), id);
assert.equal(kittiContextId('000008'), id);
const entries = [
    { path: 'training/label_2/000008.txt', text: labels },
    { path: 'training/calib/000008.txt', text: calibration },
    { path: 'testing/calib/000008.txt', text: 'wrong split' },
];
assert.deepEqual(indexSources(entries).get(id), { labels, calibration });
assert.throws(() => indexSources([...entries, entries[0]]), /Trùng/);
assert.throws(() => checkPairs(labels, '', 1242, 375, 0.85), /P2/);
assert.throws(() => checkPairs(labels, calibration, 1242, 375, 1.01), /IoU/);
console.log('M44 paired KITTI QC: Python parity for K6 (original + two shifts), priority, frame matching and source validation passed');

if (process.argv[2]) {
    const sourceZip = Uint8Array.from(readFileSync(process.argv[2])).buffer;
    const byFrame = indexSources(await extractTxtEntriesFromZipBuffer(sourceZip));
    const rows = ['000008', '900008', '910008'].flatMap((kittiId, frame) => {
        const source = byFrame.get(kittiId);
        return checkPairs(source.labels, source.calibration, 1242, 375, 0.85)
            .map((pair) => ({ frame, kittiId, jobId: 1, pair }));
    });
    const flagged = rankedFlags(rows);
    assert.deepEqual(flagged.map((row) => row.kittiId), ['910008', '900008']);
    assert.equal(flagged[0].pair.objectId, flagged[1].pair.objectId);
    assert.equal(rankedFlags(rows.filter((row) => row.kittiId === '000008')).length, 0);
    console.log('M44 fixture ZIP: selected labels and calibration decoded; expected two alerts in priority order');
}

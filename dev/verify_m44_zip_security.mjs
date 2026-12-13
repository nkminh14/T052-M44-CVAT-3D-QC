// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractTxtEntriesFromZipBuffer } from '../cvat-ui/src/utils/m44-zip.ts';
import { indexSources } from '../cvat-ui/src/utils/m44-kitti-task-qc.ts';

const directory = process.argv[2];
if (!directory) throw new Error('Usage: node verify_m44_zip_security.mjs FIXTURE_DIR');
const read = (name) => {
    const bytes = readFileSync(`${directory}/${name}`);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};
for (const name of ['traversal.zip', 'absolute.zip', 'duplicate.zip',
    'oversized-entry.zip', 'damaged.zip']) {
    await assert.rejects(() => extractTxtEntriesFromZipBuffer(read(name)),
        undefined, `Expected ${name} to be rejected`);
}
for (const name of ['unsupported-only.zip', 'missing-label.zip', 'missing-calibration.zip',
    'bad-filename.zip']) {
    const indexed = indexSources(await extractTxtEntriesFromZipBuffer(read(name)));
    assert.ok(![...indexed.values()].some((x) => x.labels !== undefined && x.calibration !== undefined), name);
}
const wrong = indexSources(await extractTxtEntriesFromZipBuffer(read('wrong-frame-id.zip')));
assert.deepEqual([...wrong.keys()], ['999999']);
const empty = indexSources(await extractTxtEntriesFromZipBuffer(read('empty-label.zip')));
assert.equal(empty.get('000008').labels, '');
assert.equal(empty.get('000008').calibration.startsWith('P2:'), true);
assert.throws(() => indexSources([{ path: '../label_2/000008.txt', text: '' }]), /không hợp lệ/);
console.log('PASS: ZIP traversal, absolute path, duplicate, oversize, damage, missing source and unsupported entry gates');

if (process.argv[3] && process.argv[4]) {
    const source = new Map();
    for (const path of process.argv.slice(3, 5)) {
        const bytes = readFileSync(path);
        const entries = await extractTxtEntriesFromZipBuffer(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        );
        for (const [id, item] of indexSources(entries)) {
            source.set(id, { ...source.get(id), ...item });
        }
    }
    assert.ok(source.size >= 7000);
    assert.ok(source.get('000008')?.labels && source.get('000008')?.calibration);
    console.log(`PASS: ${source.size} real KITTI source frame IDs indexed from official archives`);
}

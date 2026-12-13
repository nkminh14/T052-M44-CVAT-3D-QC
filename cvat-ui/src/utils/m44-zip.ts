// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

/* eslint-disable no-bitwise */

export interface ExtractedZipTextEntry {
    path: string;
    name: string;
    text: string;
}

const MAX_ZIP_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const MAX_TEXT_ENTRY_BYTES = 1024 * 1024;
const MAX_TOTAL_TEXT_BYTES = 64 * 1024 * 1024;

async function inflateRawBytes(compressed: Uint8Array, path: string): Promise<Uint8Array> {
    if (typeof DecompressionStream === 'undefined') {
        throw new Error('Trình duyệt không hỗ trợ giải nén ZIP trực tiếp; hãy giải nén rồi chọn các tệp .txt.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    void writer.write(new Uint8Array(compressed)).catch(() => {});
    void writer.close().catch(() => {});

    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
            chunks.push(value);
            totalLen += value.byteLength;
            if (totalLen > MAX_TEXT_ENTRY_BYTES) {
                await reader.cancel();
                throw new Error(`Mục ZIP quá lớn: ${path}`);
            }
        }
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}

export async function extractTxtEntriesFromZipBuffer(buffer: ArrayBuffer): Promise<ExtractedZipTextEntry[]> {
    if (buffer.byteLength > MAX_ZIP_BYTES) throw new Error('ZIP vượt giới hạn 64 MiB.');
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const decoder = new TextDecoder('utf-8');

    // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end
    const minEocdOffset = Math.max(0, bytes.length - 65557);
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= minEocdOffset; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset < 0) {
        throw new Error('Tệp .zip không hợp lệ (không tìm thấy Central Directory).');
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    if (totalEntries > MAX_ENTRIES) throw new Error('ZIP có quá nhiều mục.');
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    if (cdOffset + cdSize > bytes.length) {
        throw new Error('Tệp .zip bị hỏng hoặc thiếu dữ liệu.');
    }

    const results: ExtractedZipTextEntry[] = [];
    const seen = new Set<string>();
    let totalTextBytes = 0;
    let ptr = cdOffset;
    let processed = 0;
    for (let idx = 0; idx < totalEntries && ptr + 46 <= cdOffset + cdSize; idx++) {
        const sig = view.getUint32(ptr, true);
        if (sig !== 0x02014b50) throw new Error('ZIP có Central Directory không hợp lệ.');
        processed += 1;

        const compressionMethod = view.getUint16(ptr + 10, true);
        const compressedSize = view.getUint32(ptr + 20, true);
        const uncompressedSize = view.getUint32(ptr + 24, true);
        const fileNameLen = view.getUint16(ptr + 28, true);
        const extraLen = view.getUint16(ptr + 30, true);
        const commentLen = view.getUint16(ptr + 32, true);
        const localHeaderOffset = view.getUint32(ptr + 42, true);

        const entryEnd = ptr + 46 + fileNameLen + extraLen + commentLen;
        if (entryEnd > cdOffset + cdSize) throw new Error('ZIP có Central Directory không hợp lệ.');
        const rawPath = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen)).replace(/\\/g, '/');
        ptr += 46 + fileNameLen + extraLen + commentLen;

        if (!rawPath || rawPath.startsWith('/') || rawPath.includes('//') || rawPath.split('/').some((segment) =>
            segment === '..' || segment === '.' || segment.includes(':') || segment.includes('\0'))) {
            throw new Error(`Đường dẫn ZIP không hợp lệ: ${rawPath}`);
        }
        const normalized = rawPath.toLowerCase();
        if (seen.has(normalized)) throw new Error(`Mục ZIP trùng: ${rawPath}`);
        seen.add(normalized);

        if (rawPath.endsWith('/') || rawPath.includes('__MACOSX/') || !/\.txt$/i.test(rawPath)) {
            continue;
        }
        const baseName = rawPath.split('/').pop() || '';
        if (baseName.startsWith('._')) {
            continue;
        }

        if (uncompressedSize > MAX_TEXT_ENTRY_BYTES || compressedSize > MAX_ZIP_BYTES) {
            throw new Error(`Mục ZIP quá lớn: ${rawPath}`);
        }

        if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
            throw new Error(`Không đọc được mục "${rawPath}" trong tệp .zip.`);
        }

        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > bytes.length) {
            throw new Error(`Dữ liệu nén của "${rawPath}" vượt quá kích thước tệp .zip.`);
        }

        const rawSlice = bytes.subarray(dataStart, dataEnd);
        let plainBytes: Uint8Array;
        if (compressionMethod === 0) {
            plainBytes = rawSlice;
        } else if (compressionMethod === 8) {
            plainBytes = await inflateRawBytes(rawSlice, rawPath);
        } else {
            throw new Error(`Phương thức nén (${compressionMethod}) của "${rawPath}" không được hỗ trợ.`);
        }

        if (plainBytes.byteLength !== uncompressedSize) {
            throw new Error(`Kích thước mục ZIP không khớp: ${rawPath}`);
        }
        totalTextBytes += plainBytes.byteLength;
        if (totalTextBytes > MAX_TOTAL_TEXT_BYTES) {
            throw new Error('Tổng dữ liệu text trong ZIP vượt giới hạn 64 MiB.');
        }

        const text = decoder.decode(plainBytes).replace(/^\uFEFF/, '');
        results.push({
            path: rawPath,
            name: baseName,
            text,
        });
    }

    if (processed !== totalEntries) throw new Error('ZIP thiếu mục trong Central Directory.');

    return results;
}

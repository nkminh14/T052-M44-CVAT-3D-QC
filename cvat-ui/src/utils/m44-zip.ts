// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

/* eslint-disable no-bitwise */

export interface ExtractedZipTextEntry {
    path: string;
    name: string;
    text: string;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
    if (typeof DecompressionStream === 'undefined') {
        throw new Error('Trình duyệt không hỗ trợ giải nén ZIP trực tiếp; hãy giải nén rồi chọn các tệp .txt.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(compressed);
    writer.close();

    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
            chunks.push(value);
            totalLen += value.byteLength;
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
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    if (cdOffset + cdSize > bytes.length) {
        throw new Error('Tệp .zip bị hỏng hoặc thiếu dữ liệu.');
    }

    const results: ExtractedZipTextEntry[] = [];
    let ptr = cdOffset;
    for (let idx = 0; idx < totalEntries && ptr + 46 <= cdOffset + cdSize; idx++) {
        const sig = view.getUint32(ptr, true);
        if (sig !== 0x02014b50) break;

        const compressionMethod = view.getUint16(ptr + 10, true);
        const compressedSize = view.getUint32(ptr + 20, true);
        const fileNameLen = view.getUint16(ptr + 28, true);
        const extraLen = view.getUint16(ptr + 30, true);
        const commentLen = view.getUint16(ptr + 32, true);
        const localHeaderOffset = view.getUint32(ptr + 42, true);

        const rawPath = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen)).replace(/\\/g, '/');
        ptr += 46 + fileNameLen + extraLen + commentLen;

        if (rawPath.endsWith('/') || rawPath.includes('__MACOSX/') || !/\.txt$/i.test(rawPath)) {
            continue;
        }
        const baseName = rawPath.split('/').pop() || '';
        if (baseName.startsWith('._')) {
            continue;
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
            plainBytes = await inflateRawBytes(rawSlice);
        } else {
            throw new Error(`Phương thức nén (${compressionMethod}) của "${rawPath}" không được hỗ trợ.`);
        }

        const text = decoder.decode(plainBytes).replace(/^\uFEFF/, '');
        results.push({
            path: rawPath,
            name: baseName,
            text,
        });
    }

    return results;
}

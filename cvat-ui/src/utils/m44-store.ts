// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import {
    DEFAULT_KITTI_CALIB_TEXT,
    extractKittiFrameStem,
    M44AssessRow,
    M44CalibMatrices,
    M44ImageLike,
    M44ProjectedCuboid,
    M44Scene,
    parseCalibMatrices,
    parseKittiLabels,
    realScene,
} from './m44-cuboid-qc';
import { extractTxtEntriesFromZipBuffer } from './m44-zip';

export interface M44StoredTextEntry {
    cal?: string;
    labels?: string;
    labelFileName?: string;
}

export interface M44ResolvedFrameData {
    stem: string;
    scene: M44Scene | null;
    calibOnly: M44CalibMatrices;
    usingDefaultCalib: boolean;
    hasReferenceLabels: boolean;
    referenceFileName: string | null;
    imageSource: (CanvasImageSource & M44ImageLike) | null;
    imageWidth: number;
    imageHeight: number;
    missingParts: string[];
    error: string | null;
}

export interface M44VeloTargetHint {
    x: number;
    y: number;
    z: number;
    l: number;
    w: number;
    h: number;
    rz: number;
}

interface M44StoreSnapshot {
    panelOpen: boolean;
    reportModalOpen: boolean;
    hasRunCheck: boolean;
    showProjectionOn2D: boolean;
    checkTrigger: number;
    selectedRowIndex: number;
    selectedClientID: number | null;
    customLabelIds: number[] | null;
    livePointsOverride: { clientID: number; points: number[] } | null;
    drawPreviewPoints: number[] | null;
    pendingFocusTarget: {
        frameNumber: number;
        clientID: number | null;
        rowIndexInFrame: number;
        veloTarget?: M44VeloTargetHint | null;
    } | null;
    summaryBadge: {
        evaluatedFrames: number;
        needsFixCount: number;
    } | null;
    datasetRevision: number;
    notice: string;
    hasCustomGlobalCalib: boolean;
    indexedFrameCount: {
        images: number;
        calibs: number;
        labels: number;
    };
}

const TEXT_CACHE_KEY = 'cvat-m44-kitti-text-cache-v1';
const GLOBAL_CALIB_CACHE_KEY = 'cvat-m44-global-calib-v1';
const LEGACY_HTML_CACHE_KEY = 'm44-cuboid-qc-frame-v1';
const DEFAULT_CALIB_MATRICES = parseCalibMatrices(DEFAULT_KITTI_CALIB_TEXT);

class M44Store {
    private listeners = new Set<() => void>();
    private overlayListeners = new Set<() => void>();

    private imageFilesPrimary = new Map<string, File>();
    private imageFilesFallback = new Map<string, File>();
    private imageDataUrls = new Map<string, string>();
    private loadedImagesCache = new Map<string, HTMLImageElement>();

    private calibFiles = new Map<string, File>();
    private labelFiles = new Map<string, File>();
    private textByStem = new Map<string, M44StoredTextEntry>();
    private globalCalibText: string | null = null;
    private globalCalibMatrices: M44CalibMatrices | null = null;

    private contextBitmapsByFrame = new Map<string, ImageBitmap>();

    private activeOverlayState: {
        frameNumber: number | null;
        stem: string;
        scene: M44Scene | null;
        calibOnly: M44CalibMatrices | null;
        cuboids: M44ProjectedCuboid[];
        results: M44AssessRow[];
    } = {
        frameNumber: null,
        stem: '',
        scene: null,
        calibOnly: DEFAULT_CALIB_MATRICES,
        cuboids: [],
        results: [],
    };

    private snapshot: M44StoreSnapshot = {
        panelOpen: false,
        reportModalOpen: false,
        hasRunCheck: false,
        showProjectionOn2D: true,
        checkTrigger: 0,
        selectedRowIndex: -1,
        selectedClientID: null,
        customLabelIds: null,
        livePointsOverride: null,
        drawPreviewPoints: null,
        pendingFocusTarget: null,
        summaryBadge: null,
        datasetRevision: 0,
        notice: '',
        hasCustomGlobalCalib: false,
        indexedFrameCount: {
            images: 0,
            calibs: 0,
            labels: 0,
        },
    };

    public constructor() {
        this.restoreCachedText();
    }

    public subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    public subscribeOverlay = (listener: () => void): (() => void) => {
        this.overlayListeners.add(listener);
        return () => {
            this.overlayListeners.delete(listener);
        };
    };

    public getSnapshot = (): M44StoreSnapshot => this.snapshot;

    public getOverlayState = (): typeof this.activeOverlayState => this.activeOverlayState;

    public getSyncCalibForFrame(stem: string): {
        matrices: M44CalibMatrices;
        isCustom: boolean;
    } {
        const stemCalText = stem ? this.textByStem.get(stem)?.cal : undefined;
        if (stemCalText) {
            try {
                return { matrices: parseCalibMatrices(stemCalText), isCustom: true };
            } catch {
                // Fall back below
            }
        }
        if (this.globalCalibMatrices) {
            return { matrices: this.globalCalibMatrices, isCustom: true };
        }
        return { matrices: DEFAULT_CALIB_MATRICES, isCustom: false };
    }

    private emit(): void {
        this.snapshot = {
            ...this.snapshot,
            hasCustomGlobalCalib: this.globalCalibMatrices !== null,
            indexedFrameCount: this.computeCounts(),
        };
        this.listeners.forEach((listener) => listener());
    }

    private computeCounts(): { images: number; calibs: number; labels: number } {
        const imageStems = new Set<string>([
            ...this.imageFilesPrimary.keys(),
            ...this.imageFilesFallback.keys(),
            ...this.imageDataUrls.keys(),
        ]);
        const calibStems = new Set<string>([...this.calibFiles.keys()]);
        const labelStems = new Set<string>([...this.labelFiles.keys()]);
        for (const [stem, entry] of this.textByStem.entries()) {
            if (entry.cal) calibStems.add(stem);
            if (entry.labels !== undefined) labelStems.add(stem);
        }
        return {
            images: imageStems.size,
            calibs: calibStems.size,
            labels: labelStems.size,
        };
    }

    private restoreCachedText(): void {
        try {
            const globalCal = localStorage.getItem(GLOBAL_CALIB_CACHE_KEY);
            if (globalCal) {
                this.globalCalibMatrices = parseCalibMatrices(globalCal);
                this.globalCalibText = globalCal;
            }
            const raw = localStorage.getItem(TEXT_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw) as Record<string, M44StoredTextEntry>;
                if (parsed && typeof parsed === 'object') {
                    Object.entries(parsed).forEach(([stem, val]) => {
                        if (val && typeof val === 'object') {
                            this.textByStem.set(stem, {
                                cal: typeof val.cal === 'string' ? val.cal : undefined,
                                labels: typeof val.labels === 'string' ? val.labels : undefined,
                                labelFileName: typeof val.labelFileName === 'string' ? val.labelFileName : undefined,
                            });
                        }
                    });
                }
            }
            const legacyRaw = localStorage.getItem(LEGACY_HTML_CACHE_KEY);
            if (legacyRaw) {
                const pack = JSON.parse(legacyRaw) as {
                    name?: string;
                    url?: string;
                    cal?: string;
                    labels?: string;
                } | null;
                if (pack?.name && pack.cal && pack.labels !== undefined) {
                    const existing = this.textByStem.get(pack.name) || {};
                    this.textByStem.set(pack.name, {
                        cal: existing.cal ?? pack.cal,
                        labels: existing.labels ?? pack.labels,
                    });
                    if (pack.url) {
                        this.imageDataUrls.set(pack.name, pack.url);
                    }
                }
            }
            this.snapshot.hasCustomGlobalCalib = this.globalCalibMatrices !== null;
            this.snapshot.indexedFrameCount = this.computeCounts();
            if (this.snapshot.indexedFrameCount.labels > 0) {
                this.snapshot.hasRunCheck = true;
            }
        } catch {
            // Ignore storage errors
        }
    }

    private persistCachedText(): void {
        try {
            const entries = Array.from(this.textByStem.entries()).slice(-150);
            const obj: Record<string, M44StoredTextEntry> = {};
            entries.forEach(([stem, val]) => {
                obj[stem] = val;
            });
            localStorage.setItem(TEXT_CACHE_KEY, JSON.stringify(obj));
            if (this.globalCalibText) {
                localStorage.setItem(GLOBAL_CALIB_CACHE_KEY, this.globalCalibText);
            } else {
                localStorage.removeItem(GLOBAL_CALIB_CACHE_KEY);
            }
        } catch {
            // Ignore storage quota errors
        }
    }

    public setPanelOpen(open: boolean): void {
        if (this.snapshot.panelOpen !== open) {
            this.snapshot = { ...this.snapshot, panelOpen: open };
            this.emit();
        }
    }

    public setReportModalOpen(open: boolean): void {
        if (this.snapshot.reportModalOpen !== open) {
            this.snapshot = { ...this.snapshot, reportModalOpen: open };
            this.emit();
        }
    }

    public setSummaryBadge(badge: { evaluatedFrames: number; needsFixCount: number } | null): void {
        const prev = this.snapshot.summaryBadge;
        if (
            prev?.evaluatedFrames === badge?.evaluatedFrames &&
            prev?.needsFixCount === badge?.needsFixCount
        ) {
            return;
        }
        this.snapshot = { ...this.snapshot, summaryBadge: badge };
        this.emit();
    }

    public setShowProjectionOn2D(show: boolean): void {
        if (this.snapshot.showProjectionOn2D !== show) {
            this.snapshot = { ...this.snapshot, showProjectionOn2D: show };
            this.emit();
        }
    }

    public triggerCheck(): void {
        this.snapshot = {
            ...this.snapshot,
            panelOpen: true,
            hasRunCheck: true,
            checkTrigger: this.snapshot.checkTrigger + 1,
        };
        this.emit();
    }

    public setSelectedRow(rowIndex: number, clientID: number | null): void {
        this.snapshot = {
            ...this.snapshot,
            selectedRowIndex: rowIndex,
            selectedClientID: clientID,
        };
        this.emit();
    }

    public setCustomLabelIds(labelIds: number[] | null): void {
        this.snapshot = {
            ...this.snapshot,
            customLabelIds: labelIds,
        };
        this.emit();
    }

    public setLivePointsOverride(override: { clientID: number; points: number[] } | null): void {
        const prev = this.snapshot.livePointsOverride;
        if (prev === null && override === null) return;
        this.snapshot = {
            ...this.snapshot,
            livePointsOverride: override,
        };
        this.emit();
    }

    public setDrawPreviewPoints(points: number[] | null): void {
        const prev = this.snapshot.drawPreviewPoints;
        if (prev === null && points === null) return;
        this.snapshot = {
            ...this.snapshot,
            drawPreviewPoints: points,
        };
        this.emit();
    }

    public setPendingFocusTarget(target: {
        frameNumber: number;
        clientID: number | null;
        rowIndexInFrame: number;
        veloTarget?: M44VeloTargetHint | null;
    } | null): void {
        this.snapshot = {
            ...this.snapshot,
            pendingFocusTarget: target,
        };
        this.emit();
    }

    public getLoadedLabelStems(): string[] {
        const stems = new Set<string>([...this.labelFiles.keys()]);
        for (const [stem, entry] of this.textByStem.entries()) {
            if (entry.labels !== undefined) stems.add(stem);
        }
        return Array.from(stems).sort();
    }

    public setNotice(notice: string): void {
        this.snapshot = {
            ...this.snapshot,
            notice,
        };
        this.emit();
    }

    public setOverlayState(next: typeof this.activeOverlayState): void {
        this.activeOverlayState = next;
        this.overlayListeners.forEach((listener) => listener());
    }

    public registerContextBitmaps(
        frameStem: string,
        contextImages: Record<string, ImageBitmap>,
    ): void {
        const keys = Object.keys(contextImages);
        if (!keys.length) return;
        const normalizedStem = frameStem.toLowerCase();
        const exactKey = keys.find((k) => extractKittiFrameStem(k).toLowerCase() === normalizedStem);
        const image2Key = keys.find((k) => {
            const lower = k.toLowerCase();
            return (lower.includes('image_2') || lower.includes('image_02')) &&
                (!normalizedStem || extractKittiFrameStem(k).toLowerCase() === normalizedStem);
        });
        const fallbackImage2 = keys.find((k) => {
            const lower = k.toLowerCase();
            return lower.includes('image_2') || lower.includes('image_02');
        });
        const chosenKey = image2Key || exactKey || fallbackImage2 || keys.sort()[0];
        const bitmap = contextImages[chosenKey];
        if (bitmap && frameStem) {
            const prev = this.contextBitmapsByFrame.get(frameStem);
            if (prev !== bitmap) {
                this.contextBitmapsByFrame.set(frameStem, bitmap);
                this.snapshot = {
                    ...this.snapshot,
                    datasetRevision: this.snapshot.datasetRevision + 1,
                };
                this.emit();
            }
        }
    }

    public async ingestReferenceLabelFiles(
        fileList: FileList | File[],
        currentStem: string,
    ): Promise<void> {
        const files = Array.from(fileList);
        if (!files.length) {
            throw new Error('Hãy chọn tệp .zip hoặc các tệp nhãn mẫu (.txt).');
        }

        const extractedEntries: { name: string; path: string; text: string; rawFile?: File }[] = [];
        for (const file of files) {
            if (/\.zip$/i.test(file.name)) {
                const buf = await file.arrayBuffer();
                const zipItems = await extractTxtEntriesFromZipBuffer(buf);
                zipItems.forEach((item) => {
                    extractedEntries.push({
                        name: item.name,
                        path: item.path,
                        text: item.text,
                    });
                });
            } else if (/\.txt$/i.test(file.name)) {
                const text = (await file.text()).replace(/^\uFEFF/, '');
                extractedEntries.push({
                    name: file.name,
                    path: file.name,
                    text,
                    rawFile: file,
                });
            }
        }

        if (!extractedEntries.length) {
            throw new Error('Không tìm thấy tệp .txt nào trong lựa chọn vừa tải lên.');
        }

        if (extractedEntries.length === 1 && files.length === 1 && !/\.zip$/i.test(files[0].name)) {
            const single = extractedEntries[0];
            if (single.text.includes('P2:') && single.text.includes('Tr_velo_to_cam:')) {
                throw new Error(
                    `Tệp "${single.name}" là tệp hiệu chuẩn calib, không phải tệp nhãn mẫu label_2.`,
                );
            }
            parseKittiLabels(single.text, 1242, 375);

            const fileStem = extractKittiFrameStem(single.name);
            const isDistinctNumericFrame = /^\d{4,}$/.test(fileStem) &&
                Boolean(currentStem) &&
                fileStem !== currentStem;

            const targetStem = isDistinctNumericFrame ? fileStem : (currentStem || fileStem);
            const cur = this.textByStem.get(targetStem) || {};
            this.textByStem.set(targetStem, {
                ...cur,
                labels: single.text,
                labelFileName: single.name,
            });
            if (single.rawFile) this.labelFiles.set(targetStem, single.rawFile);
            this.persistCachedText();
            this.snapshot = {
                ...this.snapshot,
                hasRunCheck: true,
                selectedRowIndex: -1,
                datasetRevision: this.snapshot.datasetRevision + 1,
                notice: isDistinctNumericFrame ? (
                    `Đã nạp nhãn mẫu "${single.name}" cho frame ${fileStem} (đang quét toàn bộ task).`
                ) : (
                    `Đã nạp nhãn mẫu "${single.name}" cho frame "${targetStem}" và kiểm tra toàn task.`
                ),
            };
            this.emit();
            return;
        }

        let loadedLabels = 0;
        let loadedCalibs = 0;
        for (const item of extractedEntries) {
            const stem = extractKittiFrameStem(item.name);
            if (!stem) continue;
            const lowerPath = item.path.toLowerCase();
            if (
                lowerPath.includes('calib/') ||
                (item.text.includes('P2:') && item.text.includes('Tr_velo_to_cam:'))
            ) {
                parseCalibMatrices(item.text);
                const cur = this.textByStem.get(stem) || {};
                this.textByStem.set(stem, { ...cur, cal: item.text });
                if (item.rawFile) this.calibFiles.set(stem, item.rawFile);
                loadedCalibs++;
            } else {
                parseKittiLabels(item.text, 1242, 375);
                const cur = this.textByStem.get(stem) || {};
                this.textByStem.set(stem, {
                    ...cur,
                    labels: item.text,
                    labelFileName: item.name,
                });
                if (item.rawFile) this.labelFiles.set(stem, item.rawFile);
                loadedLabels++;
            }
        }

        if (!loadedLabels && !loadedCalibs) {
            throw new Error('Không tìm thấy tệp nhãn mẫu (.txt) hợp lệ.');
        }

        this.persistCachedText();
        const extraCalibNote = loadedCalibs > 0 ? ` và ${loadedCalibs} tệp calib` : '';
        this.snapshot = {
            ...this.snapshot,
            hasRunCheck: true,
            selectedRowIndex: -1,
            datasetRevision: this.snapshot.datasetRevision + 1,
            notice: `Đã nạp ${loadedLabels} tệp nhãn mẫu${extraCalibNote}` +
                ' — tự động kiểm tra toàn bộ các frame của task.',
        };
        this.emit();
    }

    public async ingestCalibFiles(
        fileList: FileList | File[],
        currentStem: string,
    ): Promise<void> {
        const files = Array.from(fileList);
        if (!files.length) return;

        const entries: { name: string; text: string; rawFile?: File }[] = [];
        for (const file of files) {
            if (/\.zip$/i.test(file.name)) {
                const zipItems = await extractTxtEntriesFromZipBuffer(await file.arrayBuffer());
                zipItems.forEach((item) => entries.push({ name: item.name, text: item.text }));
            } else if (/\.txt$/i.test(file.name)) {
                entries.push({
                    name: file.name,
                    text: (await file.text()).replace(/^\uFEFF/, ''),
                    rawFile: file,
                });
            }
        }
        if (!entries.length) return;

        if (entries.length === 1 && files.length === 1 && !/\.zip$/i.test(files[0].name)) {
            const single = entries[0];
            const matrices = parseCalibMatrices(single.text);
            const fileStem = extractKittiFrameStem(single.name);

            if (/^\d{4,}$/.test(fileStem)) {
                if (single.rawFile) this.calibFiles.set(fileStem, single.rawFile);
                const cur = this.textByStem.get(fileStem) || {};
                this.textByStem.set(fileStem, { ...cur, cal: single.text });
            } else {
                this.globalCalibText = single.text;
                this.globalCalibMatrices = matrices;
                if (currentStem) {
                    const cur = this.textByStem.get(currentStem) || {};
                    this.textByStem.set(currentStem, { ...cur, cal: single.text });
                }
            }
            this.persistCachedText();
            this.snapshot = {
                ...this.snapshot,
                datasetRevision: this.snapshot.datasetRevision + 1,
                notice: `Đã nạp tệp hiệu chuẩn "${single.name}".`,
            };
            this.emit();
            return;
        }

        let count = 0;
        for (const entry of entries) {
            parseCalibMatrices(entry.text);
            const stem = extractKittiFrameStem(entry.name);
            if (!stem) continue;
            if (entry.rawFile) this.calibFiles.set(stem, entry.rawFile);
            const cur = this.textByStem.get(stem) || {};
            this.textByStem.set(stem, { ...cur, cal: entry.text });
            count++;
        }

        this.persistCachedText();
        this.snapshot = {
            ...this.snapshot,
            datasetRevision: this.snapshot.datasetRevision + 1,
            notice: `Đã nạp ${count} tệp hiệu chuẩn calib theo mã frame.`,
        };
        this.emit();
    }

    public async ingestKittiDirectoryFiles(fileList: FileList | File[]): Promise<void> {
        const files = Array.from(fileList);
        if (!files.length) {
            throw new Error('Không tìm thấy tệp nào trong thư mục đã chọn.');
        }

        const unclassifiedTxt: { stem: string; file: File }[] = [];

        for (const file of files) {
            const relPath = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name)
                .replace(/\\/g, '/');
            const lowerPath = relPath.toLowerCase();
            const segments = lowerPath.split('/');
            const stem = extractKittiFrameStem(file.name);
            if (!stem) continue;

            if (/\.(png|jpe?g)$/i.test(file.name)) {
                const isImage2 = segments.some((seg) => seg === 'image_2' || seg === 'image_02');
                const isOtherCam = segments.some((seg) => /^image_0?[013]$/.test(seg));
                if (isImage2) {
                    this.imageFilesPrimary.set(stem, file);
                    this.loadedImagesCache.delete(stem);
                } else if (!isOtherCam) {
                    this.imageFilesFallback.set(stem, file);
                    if (!this.imageFilesPrimary.has(stem)) {
                        this.loadedImagesCache.delete(stem);
                    }
                }
            } else if (/\.txt$/i.test(file.name)) {
                const isCalibDir = segments.some((seg) => seg === 'calib' || seg.startsWith('calib'));
                const isLabel2Dir = segments.some((seg) => (
                    seg === 'label_2' || seg === 'label_02' || seg === 'labels'
                ));
                if (isCalibDir) {
                    this.calibFiles.set(stem, file);
                } else if (isLabel2Dir) {
                    this.labelFiles.set(stem, file);
                } else {
                    unclassifiedTxt.push({ stem, file });
                }
            }
        }

        for (const { stem, file } of unclassifiedTxt) {
            const text = (await file.text()).replace(/^\uFEFF/, '');
            if (text.includes('P2:') && text.includes('Tr_velo_to_cam:')) {
                this.calibFiles.set(stem, file);
                const cur = this.textByStem.get(stem) || {};
                this.textByStem.set(stem, { ...cur, cal: text });
            } else if (!this.labelFiles.has(stem) && !(this.textByStem.get(stem)?.labels !== undefined)) {
                this.labelFiles.set(stem, file);
                const cur = this.textByStem.get(stem) || {};
                this.textByStem.set(stem, { ...cur, labels: text, labelFileName: file.name });
            }
        }

        this.persistCachedText();
        const counts = this.computeCounts();
        this.snapshot = {
            ...this.snapshot,
            hasRunCheck: counts.labels > 0 ? true : this.snapshot.hasRunCheck,
            datasetRevision: this.snapshot.datasetRevision + 1,
            notice: (
                `Đã nạp thư mục KITTI: ${counts.labels} tệp label_2 · ` +
                `${counts.calibs} tệp calib · ${counts.images} ảnh image_2.`
            ),
        };
        this.emit();
    }

    public clearReferenceLabels(): void {
        this.labelFiles.clear();
        for (const [stem, entry] of this.textByStem.entries()) {
            if (entry.cal) {
                this.textByStem.set(stem, { cal: entry.cal });
            } else {
                this.textByStem.delete(stem);
            }
        }
        this.persistCachedText();
        this.snapshot = {
            ...this.snapshot,
            hasRunCheck: false,
            selectedRowIndex: -1,
            datasetRevision: this.snapshot.datasetRevision + 1,
            notice: 'Đã xóa tệp nhãn mẫu đối chiếu (khung chiếu 3D trực tiếp trên camera 2D vẫn giữ nguyên).',
        };
        this.emit();
    }

    public resetCustomCalib(): void {
        this.calibFiles.clear();
        this.globalCalibText = null;
        this.globalCalibMatrices = null;
        for (const [stem, entry] of this.textByStem.entries()) {
            if (entry.labels !== undefined) {
                this.textByStem.set(stem, { labels: entry.labels, labelFileName: entry.labelFileName });
            } else {
                this.textByStem.delete(stem);
            }
        }
        this.persistCachedText();
        this.snapshot = {
            ...this.snapshot,
            datasetRevision: this.snapshot.datasetRevision + 1,
            notice: 'Đã quay về ma trận hiệu chuẩn KITTI mặc định.',
        };
        this.emit();
    }

    private async loadHtmlImage(stem: string): Promise<HTMLImageElement | null> {
        const cached = this.loadedImagesCache.get(stem);
        if (cached) return cached;

        const file = this.imageFilesPrimary.get(stem) || this.imageFilesFallback.get(stem);
        let url = this.imageDataUrls.get(stem);
        let revokeAfterLoad = false;

        if (file) {
            url = URL.createObjectURL(file);
            revokeAfterLoad = true;
        }
        if (!url) return null;

        return new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                if (revokeAfterLoad && url) URL.revokeObjectURL(url);
                this.loadedImagesCache.set(stem, img);
                resolve(img);
            };
            img.onerror = () => {
                if (revokeAfterLoad && url) URL.revokeObjectURL(url);
                reject(new Error(`Ảnh không đọc được cho frame ${stem}`));
            };
            img.src = url;
        });
    }

    private async getCalibText(stem: string): Promise<{ text: string; isDefault: boolean }> {
        const cached = this.textByStem.get(stem)?.cal;
        if (cached !== undefined) return { text: cached, isDefault: false };
        const file = this.calibFiles.get(stem);
        if (file) {
            const text = (await file.text()).replace(/^\uFEFF/, '');
            const cur = this.textByStem.get(stem) || {};
            this.textByStem.set(stem, { ...cur, cal: text });
            return { text, isDefault: false };
        }
        if (this.globalCalibText) {
            return { text: this.globalCalibText, isDefault: false };
        }
        return { text: DEFAULT_KITTI_CALIB_TEXT, isDefault: true };
    }

    private async getLabelText(stem: string): Promise<{ text?: string; fileName: string | null }> {
        const entry = this.textByStem.get(stem);
        if (entry?.labels !== undefined) {
            return { text: entry.labels, fileName: entry.labelFileName ?? `${stem}.txt` };
        }
        const file = this.labelFiles.get(stem);
        if (!file) return { text: undefined, fileName: null };
        const text = (await file.text()).replace(/^\uFEFF/, '');
        const cur = this.textByStem.get(stem) || {};
        this.textByStem.set(stem, { ...cur, labels: text, labelFileName: file.name });
        return { text, fileName: file.name };
    }

    public async resolveFrame(stem: string): Promise<M44ResolvedFrameData> {
        if (!stem) {
            return {
                stem: '',
                scene: null,
                calibOnly: DEFAULT_CALIB_MATRICES,
                usingDefaultCalib: true,
                hasReferenceLabels: false,
                referenceFileName: null,
                imageSource: null,
                imageWidth: 0,
                imageHeight: 0,
                missingParts: ['tên frame CVAT'],
                error: null,
            };
        }

        try {
            const [htmlImg, calInfo, labelInfo] = await Promise.all([
                this.loadHtmlImage(stem),
                this.getCalibText(stem),
                this.getLabelText(stem),
            ]);

            const contextBitmap = this.contextBitmapsByFrame.get(stem) || null;
            const imageSource: (CanvasImageSource & M44ImageLike) | null = htmlImg || contextBitmap;
            // Default to standard KITTI 1242x375 if job has no context image and no image_2 was uploaded
            const imageWidth = imageSource ? imageSource.width : 1242;
            const imageHeight = imageSource ? imageSource.height : 375;

            const calibOnly = parseCalibMatrices(calInfo.text);
            const hasReferenceLabels = labelInfo.text !== undefined;
            const missingParts: string[] = [];
            if (!hasReferenceLabels) missingParts.push(`label_2/${stem}.txt`);

            if (hasReferenceLabels && labelInfo.text !== undefined) {
                const scene = realScene(
                    { name: stem, cal: calInfo.text, labels: labelInfo.text },
                    imageSource || { width: imageWidth, height: imageHeight },
                );
                return {
                    stem,
                    scene,
                    calibOnly,
                    usingDefaultCalib: calInfo.isDefault,
                    hasReferenceLabels: true,
                    referenceFileName: labelInfo.fileName,
                    imageSource,
                    imageWidth,
                    imageHeight,
                    missingParts: [],
                    error: null,
                };
            }

            return {
                stem,
                scene: null,
                calibOnly,
                usingDefaultCalib: calInfo.isDefault,
                hasReferenceLabels: false,
                referenceFileName: null,
                imageSource,
                imageWidth,
                imageHeight,
                missingParts,
                error: null,
            };
        } catch (err: unknown) {
            return {
                stem,
                scene: null,
                calibOnly: DEFAULT_CALIB_MATRICES,
                usingDefaultCalib: true,
                hasReferenceLabels: false,
                referenceFileName: null,
                imageSource: null,
                imageWidth: 0,
                imageHeight: 0,
                missingParts: [],
                error: err instanceof Error ? err.message : String(err),
            };
        }
    }

    public async loadBundledDemoDataset(frameStems: string[], currentStem: string): Promise<number> {
        const mod = await import(/* webpackChunkName: "m44-demo-preset" */ './m44-demo-preset.json');
        const preset = (mod.default || mod) as {
            labels: Record<string, string>;
            calibs: Record<string, string>;
        };
        const labelMap = preset.labels || {};
        const calibMap = preset.calibs || {};

        const wantedStems = Array.from(new Set(
            frameStems.map((s) => s.trim()).filter(Boolean),
        ));
        const availableStems = Object.keys(labelMap);
        const matchedStems = wantedStems.filter((s) => Object.prototype.hasOwnProperty.call(labelMap, s));
        const targetStems = matchedStems.length > 0 ? matchedStems : availableStems;

        if (!targetStems.length) {
            throw new Error('Không tìm thấy dữ liệu mẫu KITTI đóng gói sẵn.');
        }

        const labelFiles: File[] = [];
        const calibFiles: File[] = [];
        for (const stem of targetStems) {
            if (labelMap[stem]) {
                labelFiles.push(new File([labelMap[stem]], `${stem}.txt`, { type: 'text/plain' }));
            }
            if (calibMap[stem]) {
                calibFiles.push(new File([calibMap[stem]], `${stem}.txt`, { type: 'text/plain' }));
            }
        }

        if (calibFiles.length > 0) {
            await this.ingestCalibFiles(calibFiles, currentStem);
        }
        await this.ingestReferenceLabelFiles(labelFiles, currentStem);

        this.snapshot = {
            ...this.snapshot,
            notice: `Đã nạp bộ nhãn mẫu KITTI có sẵn (${labelFiles.length} frame, kèm calib chuẩn).`,
        };
        this.emit();
        return labelFiles.length;
    }
}

export const m44Store = new M44Store();

export function useM44StoreSnapshot(): M44StoreSnapshot {
    const [snap, setSnap] = useState<M44StoreSnapshot>(() => m44Store.getSnapshot());
    useEffect(() => m44Store.subscribe(() => setSnap(m44Store.getSnapshot())), []);
    return snap;
}

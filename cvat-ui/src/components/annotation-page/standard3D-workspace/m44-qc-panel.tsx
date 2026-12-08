// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import React, {
    useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { useDispatch, useSelector } from 'react-redux';
import Button from 'antd/lib/button';
import Select from 'antd/lib/select';
import Spin from 'antd/lib/spin';
import {
    AimOutlined,
    CloseOutlined,
    DeleteOutlined,
    DownloadOutlined,
    EyeInvisibleOutlined,
    EyeOutlined,
    FileMarkdownOutlined,
    FileZipOutlined,
    FolderOpenOutlined,
    MinusOutlined,
    PlusOutlined,
    SyncOutlined,
    UploadOutlined,
} from '@ant-design/icons';

import {
    activateObject,
    changeFrameAsync,
    collapseObjectItems,
} from 'actions/annotation-actions';
import { Canvas3d } from 'cvat-canvas3d-wrapper';
import {
    FramesMetaData,
    Job,
    Label,
    LabelType,
    ObjectState,
} from 'cvat-core-wrapper';
import { CombinedState } from 'reducers';
import { filterApplicableForType } from 'utils/filter-applicable-labels';
import {
    buildFullTaskReport,
    buildProjectedCuboidsFromCVAT,
    DEFAULT_KITTI_CALIB_TEXT,
    drawM44Overlay,
    evaluateSingleFrameReport,
    extractKittiFrameStem,
    formatFullTaskCsv,
    formatFullTaskMarkdownReport,
    getDefaultCarLabelIds,
    M44EnrichedRow,
    M44FrameReport,
    M44FullTaskReport,
    parseCalibMatrices,
    values,
} from 'utils/m44-cuboid-qc';
import {
    M44ResolvedFrameData,
    m44Store,
    useM44StoreSnapshot,
} from 'utils/m44-store';
import { scrollAndExpandState } from 'utils/objects-sidebar';
import { shallowEqual } from 'utils/redux';
import './m44-qc-panel.scss';

const FALLBACK_CALIB = parseCalibMatrices(DEFAULT_KITTI_CALIB_TEXT);

type ReportTabMode = 'needs_fix' | 'all_task' | 'current_frame';

interface FrameDescriptor {
    frameNumber: number;
    filename: string;
    stem: string;
    relatedFiles: number;
}

function fmtMetric(val: number | null | undefined, digits = 1): string {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    return val.toFixed(digits);
}

export default function M44QCPanel(): JSX.Element | null {
    const dispatch = useDispatch();
    const snap = useM44StoreSnapshot();

    const {
        jobInstance,
        jobMeta,
        jobFrameNumbers,
        frameNumber,
        frameFilename,
        frameFetching,
        relatedFiles,
        annotations,
        activatedStateID,
        canvasInstance,
        canvasReady,
        labels,
        sidebarCollapsed,
    } = useSelector((state: CombinedState) => ({
        jobInstance: state.annotation.job.instance as Job | null,
        jobMeta: state.annotation.job.meta as FramesMetaData | null,
        jobFrameNumbers: state.annotation.job.frameNumbers,
        frameNumber: state.annotation.player.frame.number,
        frameFilename: state.annotation.player.frame.filename,
        frameFetching: state.annotation.player.frame.fetching,
        relatedFiles: state.annotation.player.frame.relatedFiles,
        annotations: state.annotation.annotations.states as ObjectState[],
        activatedStateID: state.annotation.annotations.activatedStateID,
        canvasInstance: state.annotation.canvas.instance as Canvas3d | null,
        canvasReady: state.annotation.canvas.ready,
        labels: state.annotation.job.labels as Label[],
        sidebarCollapsed: state.annotation.sidebarCollapsed,
    }), shallowEqual);

    const [minimized, setMinimized] = useState<boolean>(false);
    const [showCameraPreview, setShowCameraPreview] = useState<boolean>(relatedFiles === 0);
    const [tabMode, setTabMode] = useState<ReportTabMode>('needs_fix');
    const [scanningProgress, setScanningProgress] = useState<{ done: number; total: number } | null>(null);
    const [otherFrameReports, setOtherFrameReports] = useState<Record<number, M44FrameReport>>({});
    const [manualScanSeq, setManualScanSeq] = useState<number>(0);

    const [resolvedFrame, setResolvedFrame] = useState<M44ResolvedFrameData>({
        stem: '',
        scene: null,
        calibOnly: FALLBACK_CALIB,
        usingDefaultCalib: true,
        hasReferenceLabels: false,
        referenceFileName: null,
        imageSource: null,
        imageWidth: 1242,
        imageHeight: 375,
        missingParts: [],
        error: null,
    });

    const refLabelInputRef = useRef<HTMLInputElement>(null);
    const calibInputRef = useRef<HTMLInputElement>(null);
    const dirInputRef = useRef<HTMLInputElement>(null);
    const previewCanvasRef = useRef<HTMLCanvasElement>(null);
    const fetchedContextStemsRef = useRef<Set<string>>(new Set());

    const frameStem = useMemo(() => (
        frameFilename ? extractKittiFrameStem(frameFilename) : ''
    ), [frameFilename]);

    const cuboidLabels = useMemo(
        () => filterApplicableForType(LabelType.CUBOID, labels),
        [labels],
    );

    const effectiveLabelIds = useMemo(() => {
        if (snap.customLabelIds !== null) {
            return snap.customLabelIds;
        }
        return getDefaultCarLabelIds(cuboidLabels);
    }, [snap.customLabelIds, cuboidLabels]);

    const allFrameDescriptors = useMemo((): FrameDescriptor[] => {
        if (!jobInstance) return [];
        if (jobMeta) {
            const rawNums = jobFrameNumbers.length ?
                jobFrameNumbers :
                jobMeta.getSegmentFrameNumbers(jobInstance.startFrame);
            return rawNums
                .filter((f) => !jobMeta.deletedFrames[f])
                .map((f) => {
                    try {
                        const dataFrame = jobMeta.getDataFrameNumber(f - jobInstance.startFrame);
                        const idx = jobMeta.getFrameIndex(dataFrame);
                        const info = jobMeta.frames[idx];
                        const fname = info?.name ?? '';
                        return {
                            frameNumber: f,
                            filename: fname,
                            stem: extractKittiFrameStem(fname),
                            relatedFiles: info?.related_files ?? 0,
                        };
                    } catch {
                        return {
                            frameNumber: f,
                            filename: f === frameNumber ? frameFilename : '',
                            stem: f === frameNumber ? frameStem : '',
                            relatedFiles: f === frameNumber ? relatedFiles : 0,
                        };
                    }
                });
        }
        return [{
            frameNumber,
            filename: frameFilename,
            stem: frameStem,
            relatedFiles,
        }];
    }, [jobInstance, jobMeta, jobFrameNumbers, frameNumber, frameFilename, frameStem, relatedFiles]);

    useEffect(() => {
        if (dirInputRef.current) {
            dirInputRef.current.setAttribute('webkitdirectory', '');
            dirInputRef.current.setAttribute('directory', '');
        }
    }, [snap.panelOpen, minimized]);

    useEffect(() => {
        if (relatedFiles === 0) {
            setShowCameraPreview(true);
        }
    }, [relatedFiles]);

    // Always capture live 3D cuboid drag/resize/rotate & draw preview events on Canvas3d
    useEffect(() => {
        if (!canvasInstance || !canvasReady) return undefined;
        const dom = canvasInstance.html();
        const perspectiveEl = dom?.perspective;
        if (!perspectiveEl) return undefined;

        const onLiveUpdate = (evt: Event): void => {
            const customEvt = evt as CustomEvent<{ clientID: number; points: number[] } | null>;
            if (customEvt.detail && Array.isArray(customEvt.detail.points)) {
                m44Store.setLivePointsOverride({
                    clientID: customEvt.detail.clientID,
                    points: customEvt.detail.points,
                });
            } else {
                m44Store.setLivePointsOverride(null);
            }
        };

        const onDrawPreview = (evt: Event): void => {
            const customEvt = evt as CustomEvent<{ points: number[] } | null>;
            if (customEvt.detail && Array.isArray(customEvt.detail.points)) {
                m44Store.setDrawPreviewPoints(customEvt.detail.points);
            } else {
                m44Store.setDrawPreviewPoints(null);
            }
        };

        const onCanceled = (): void => {
            m44Store.setLivePointsOverride(null);
            m44Store.setDrawPreviewPoints(null);
        };

        perspectiveEl.addEventListener('canvas.liveupdate', onLiveUpdate);
        perspectiveEl.addEventListener('canvas.drawpreview', onDrawPreview);
        perspectiveEl.addEventListener('canvas.canceled', onCanceled);
        return () => {
            perspectiveEl.removeEventListener('canvas.liveupdate', onLiveUpdate);
            perspectiveEl.removeEventListener('canvas.drawpreview', onDrawPreview);
            perspectiveEl.removeEventListener('canvas.canceled', onCanceled);
        };
    }, [canvasInstance, canvasReady]);

    useEffect(() => {
        m44Store.setLivePointsOverride(null);
        m44Store.setDrawPreviewPoints(null);
    }, [annotations, frameNumber]);

    // Complete cross-frame jump & auto-focus once target frame finishes loading
    useEffect(() => {
        const target = snap.pendingFocusTarget;
        if (!target) return;
        if (target.frameNumber !== frameNumber || frameFetching || !canvasReady) return;

        m44Store.setPendingFocusTarget(null);
        m44Store.setSelectedRow(target.rowIndexInFrame, target.clientID);

        if (target.clientID !== null) {
            dispatch(activateObject(target.clientID, null, null));
            if (canvasInstance) {
                canvasInstance.activate(target.clientID);
                canvasInstance.focus(target.clientID);
            }
            const targetState = annotations.find((st) => st.clientID === target.clientID);
            if (targetState) {
                scrollAndExpandState(targetState, (state) => {
                    dispatch(collapseObjectItems([state], false));
                });
            }
        }
    }, [snap.pendingFocusTarget, frameNumber, frameFetching, canvasReady, canvasInstance, annotations, dispatch]);

    useEffect(() => {
        if (!snap.pendingFocusTarget) {
            m44Store.setSelectedRow(-1, null);
        }
    }, [frameNumber]);

    useEffect(() => {
        let cancelled = false;
        if (jobInstance && relatedFiles > 0 && frameStem) {
            jobInstance.frames.contextImage(frameNumber)
                .then((bitmaps: Record<string, ImageBitmap>) => {
                    if (!cancelled && bitmaps && Object.keys(bitmaps).length > 0) {
                        fetchedContextStemsRef.current.add(frameStem);
                        m44Store.registerContextBitmaps(frameStem, bitmaps);
                    }
                })
                .catch(() => {
                    // Handled by ContextImage component
                });
        }
        return () => {
            cancelled = true;
        };
    }, [jobInstance, frameNumber, relatedFiles, frameStem]);

    // Resolve current frame data for live 60fps overlay
    useEffect(() => {
        let cancelled = false;
        m44Store.resolveFrame(frameStem).then((res) => {
            if (!cancelled) {
                setResolvedFrame(res);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [frameStem, snap.datasetRevision, snap.checkTrigger]);

    useEffect(() => {
        if (snap.checkTrigger > 0) {
            setMinimized(false);
        }
    }, [snap.checkTrigger]);

    // Live evaluation of the currently open frame (updates at 60fps while dragging!)
    const currentFrameReport = useMemo((): M44FrameReport => {
        if (resolvedFrame.error) {
            return evaluateSingleFrameReport({
                frameNumber,
                frameStem,
                frameFilename,
                scene: null,
                cuboids: [],
                error: resolvedFrame.error,
            });
        }

        const w = resolvedFrame.imageWidth || 1242;
        const h = resolvedFrame.imageHeight || 375;
        const projectionTarget = resolvedFrame.scene || {
            ...resolvedFrame.calibOnly,
            w,
            h,
        };

        try {
            const allowedSet = new Set<number>(effectiveLabelIds);
            const cuboids = buildProjectedCuboidsFromCVAT(annotations, projectionTarget, {
                allowedLabelIds: cuboidLabels.length > 0 ? allowedSet : null,
                livePointsOverride: snap.livePointsOverride,
            });
            const activeScene = snap.hasRunCheck ? resolvedFrame.scene : null;
            return evaluateSingleFrameReport({
                frameNumber,
                frameStem,
                frameFilename,
                scene: activeScene,
                cuboids,
            });
        } catch (err: unknown) {
            return evaluateSingleFrameReport({
                frameNumber,
                frameStem,
                frameFilename,
                scene: null,
                cuboids: [],
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }, [
        resolvedFrame,
        frameNumber,
        frameStem,
        frameFilename,
        annotations,
        effectiveLabelIds,
        cuboidLabels.length,
        snap.livePointsOverride,
        snap.hasRunCheck,
    ]);

    // Automatic Full-Task Multi-Frame Scanner across all other frames in the job
    useEffect(() => {
        if (!jobInstance || !snap.hasRunCheck || snap.indexedFrameCount.labels === 0) {
            setOtherFrameReports({});
            setScanningProgress(null);
            return undefined;
        }

        let cancelled = false;
        const scanOtherFrames = async (): Promise<void> => {
            const others = allFrameDescriptors.filter((fd) => fd.frameNumber !== frameNumber);
            if (!others.length) {
                setOtherFrameReports({});
                setScanningProgress(null);
                return;
            }

            setScanningProgress({ done: 0, total: allFrameDescriptors.length });
            const nextMap: Record<number, M44FrameReport> = {};
            const allowedSet = cuboidLabels.length > 0 ? new Set<number>(effectiveLabelIds) : null;

            for (let idx = 0; idx < others.length; idx++) {
                if (cancelled) return;
                const desc = others[idx];

                // Sequentially fetch contextImage dimensions once per frame stem if needed
                if (
                    desc.relatedFiles > 0 &&
                    desc.stem &&
                    !fetchedContextStemsRef.current.has(desc.stem)
                ) {
                    try {
                        const bitmaps = await jobInstance.frames.contextImage(desc.frameNumber);
                        if (cancelled) return;
                        if (bitmaps && Object.keys(bitmaps).length > 0) {
                            fetchedContextStemsRef.current.add(desc.stem);
                            m44Store.registerContextBitmaps(desc.stem, bitmaps);
                        }
                    } catch {
                        // Fall back to default KITTI 1242x375 dimensions if context image unavailable
                    }
                }

                const resolved = await m44Store.resolveFrame(desc.stem);
                if (cancelled) return;

                if (resolved.error) {
                    nextMap[desc.frameNumber] = evaluateSingleFrameReport({
                        frameNumber: desc.frameNumber,
                        frameStem: desc.stem,
                        frameFilename: desc.filename,
                        scene: null,
                        cuboids: [],
                        error: resolved.error,
                    });
                } else {
                    try {
                        const frameStates = await jobInstance.annotations.get(desc.frameNumber, true, []);
                        if (cancelled) return;
                        const w = resolved.imageWidth || 1242;
                        const h = resolved.imageHeight || 375;
                        const target = resolved.scene || { ...resolved.calibOnly, w, h };
                        const cuboids = buildProjectedCuboidsFromCVAT(frameStates, target, {
                            allowedLabelIds: allowedSet,
                        });
                        nextMap[desc.frameNumber] = evaluateSingleFrameReport({
                            frameNumber: desc.frameNumber,
                            frameStem: desc.stem,
                            frameFilename: desc.filename,
                            scene: resolved.scene,
                            cuboids,
                        });
                    } catch (err: unknown) {
                        nextMap[desc.frameNumber] = evaluateSingleFrameReport({
                            frameNumber: desc.frameNumber,
                            frameStem: desc.stem,
                            frameFilename: desc.filename,
                            scene: null,
                            cuboids: [],
                            error: err instanceof Error ? err.message : String(err),
                        });
                    }
                }

                setScanningProgress({ done: idx + 1, total: allFrameDescriptors.length });
            }

            if (!cancelled) {
                setOtherFrameReports(nextMap);
                setScanningProgress(null);
            }
        };

        scanOtherFrames();
        return () => {
            cancelled = true;
        };
    }, [
        jobInstance,
        allFrameDescriptors,
        frameNumber,
        annotations,
        effectiveLabelIds,
        cuboidLabels.length,
        snap.hasRunCheck,
        snap.datasetRevision,
        snap.indexedFrameCount.labels,
        manualScanSeq,
    ]);

    // Merge live current frame + scanned other frames into unified Full-Task Report
    const fullTaskReport = useMemo((): M44FullTaskReport => {
        const orderedFrames: M44FrameReport[] = allFrameDescriptors.map((desc) => {
            if (desc.frameNumber === frameNumber) {
                return currentFrameReport;
            }
            return otherFrameReports[desc.frameNumber] || evaluateSingleFrameReport({
                frameNumber: desc.frameNumber,
                frameStem: desc.stem,
                frameFilename: desc.filename,
                scene: null,
                cuboids: [],
            });
        });
        return buildFullTaskReport(orderedFrames);
    }, [allFrameDescriptors, frameNumber, currentFrameReport, otherFrameReports]);

    // Publish live overlay state for CVAT's 2D ContextImage panel
    useEffect(() => {
        m44Store.setOverlayState({
            frameNumber,
            stem: frameStem,
            scene: resolvedFrame.scene,
            calibOnly: resolvedFrame.calibOnly,
            cuboids: currentFrameReport.cuboids,
            results: currentFrameReport.rawResults,
        });
    }, [
        frameNumber,
        frameStem,
        resolvedFrame.scene,
        resolvedFrame.calibOnly,
        currentFrameReport.cuboids,
        currentFrameReport.rawResults,
    ]);

    const activeRow = snap.selectedRowIndex >= 0 && snap.selectedRowIndex < currentFrameReport.rawResults.length ?
        currentFrameReport.rawResults[snap.selectedRowIndex] :
        null;

    useEffect(() => {
        const cv = previewCanvasRef.current;
        if (!cv || !snap.panelOpen || minimized || !showCameraPreview) return;
        const ctx = cv.getContext('2d');
        if (!ctx) return;

        const w = resolvedFrame.imageWidth || 1242;
        const h = resolvedFrame.imageHeight || 375;
        cv.width = w;
        cv.height = h;

        if (resolvedFrame.imageSource) {
            ctx.drawImage(resolvedFrame.imageSource, 0, 0);
        } else {
            ctx.fillStyle = '#263a3e';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#374943';
            ctx.fillRect(0, Math.round(h * 0.43), w, Math.round(h * 0.57));
        }

        drawM44Overlay(ctx, w, h, {
            refs: resolvedFrame.scene?.refs ?? [],
            cuboids: currentFrameReport.cuboids,
            activeRow,
            activeClientID: activatedStateID,
        });
    }, [
        snap.panelOpen,
        minimized,
        showCameraPreview,
        resolvedFrame,
        currentFrameReport.cuboids,
        activeRow,
        activatedStateID,
    ]);

    const handleReferenceUpload = useCallback(async (
        e: React.ChangeEvent<HTMLInputElement>,
    ): Promise<void> => {
        const { files } = e.target;
        if (!files || !files.length) return;
        try {
            await m44Store.ingestReferenceLabelFiles(files, frameStem);
            setTabMode('needs_fix');
        } catch (err: unknown) {
            m44Store.setNotice(err instanceof Error ? err.message : String(err));
        } finally {
            e.target.value = '';
        }
    }, [frameStem]);

    const handleCalibSelect = useCallback(async (
        e: React.ChangeEvent<HTMLInputElement>,
    ): Promise<void> => {
        const { files } = e.target;
        if (!files || !files.length) return;
        try {
            await m44Store.ingestCalibFiles(files, frameStem);
        } catch (err: unknown) {
            m44Store.setNotice(err instanceof Error ? err.message : String(err));
        } finally {
            e.target.value = '';
        }
    }, [frameStem]);

    const handleDirectorySelect = useCallback(async (
        e: React.ChangeEvent<HTMLInputElement>,
    ): Promise<void> => {
        const { files } = e.target;
        if (!files || !files.length) return;
        try {
            await m44Store.ingestKittiDirectoryFiles(files);
            setTabMode('needs_fix');
        } catch (err: unknown) {
            m44Store.setNotice(err instanceof Error ? err.message : String(err));
        } finally {
            e.target.value = '';
        }
    }, []);

    const handleJumpToEnrichedRow = useCallback((item: M44EnrichedRow): void => {
        const clientID = item.row.o?.clientID ?? null;
        if (item.frameNumber !== frameNumber) {
            m44Store.setPendingFocusTarget({
                frameNumber: item.frameNumber,
                clientID,
                rowIndexInFrame: item.rowIndexInFrame,
            });
            dispatch(changeFrameAsync(item.frameNumber) as any);
            return;
        }

        const nextIndex = snap.selectedRowIndex === item.rowIndexInFrame ? -1 : item.rowIndexInFrame;
        m44Store.setSelectedRow(nextIndex, nextIndex === -1 ? null : clientID);

        if (clientID !== null) {
            dispatch(activateObject(clientID, null, null));
            if (canvasInstance) {
                canvasInstance.activate(clientID);
                canvasInstance.focus(clientID);
            }
            const targetState = annotations.find((st) => st.clientID === clientID);
            if (targetState) {
                scrollAndExpandState(targetState, (state) => {
                    dispatch(collapseObjectItems([state], false));
                });
            }
        }
    }, [frameNumber, snap.selectedRowIndex, dispatch, canvasInstance, annotations]);

    const handleDownloadFullCsv = useCallback((): void => {
        if (!fullTaskReport.allRows.length) return;
        const csvText = formatFullTaskCsv(fullTaskReport);
        const blob = new Blob([`\ufeff${csvText}`], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `M44-task-${jobInstance?.taskId ?? 'report'}-full-scores.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, [fullTaskReport, jobInstance]);

    const handleDownloadMarkdownReport = useCallback((): void => {
        if (!fullTaskReport.framesEvaluated) return;
        const title = `Task #${jobInstance?.taskId ?? ''} / Job #${jobInstance?.id ?? ''}`;
        const md = formatFullTaskMarkdownReport(title, fullTaskReport);
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `M44-task-${jobInstance?.taskId ?? 'report'}-baseline-pilot.md`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, [fullTaskReport, jobInstance]);

    if (!snap.panelOpen) {
        return null;
    }

    const panelClassNames = [
        'cvat-m44-qc-panel',
        sidebarCollapsed ? 'cvat-m44-qc-panel-sidebar-collapsed' : '',
        minimized ? 'cvat-m44-qc-panel-minimized' : '',
    ].filter(Boolean).join(' ');

    const displayedRows: M44EnrichedRow[] = (() => {
        if (tabMode === 'needs_fix') return fullTaskReport.actionRows;
        if (tabMode === 'all_task') return fullTaskReport.allRows;
        return currentFrameReport.rows;
    })();

    const me = fullTaskReport.mismatchEval;
    const activeDetailText = activeRow ?
        `Đang chọn ở Frame #${frameNumber}: ${activeRow.o?.id || activeRow.r?.id || ''} · ${activeRow.status}` :
        'Bấm vào bất kỳ dòng nào bên dưới để tự động chuyển tới đúng Frame và hội tụ đúng Box cần sửa trên LiDAR.';

    return (
        <div className={panelClassNames}>
            <div className='cvat-m44-qc-header'>
                <div className='cvat-m44-qc-header-title'>
                    <span>M44 · Kiểm tra & Báo cáo toàn Task</span>
                    <span className='cvat-m44-qc-badge'>
                        {`Frame #${frameNumber} (${frameStem || '—'}) · ` +
                            `Đã đối chiếu ${fullTaskReport.framesEvaluated}/${fullTaskReport.framesTotal} frame`}
                    </span>
                </div>
                <div className='cvat-m44-qc-header-actions'>
                    {!minimized && (
                        <Button
                            size='small'
                            type='text'
                            style={{ color: '#fff' }}
                            icon={showCameraPreview ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                            onClick={() => setShowCameraPreview((prev) => !prev)}
                            title='Ẩn/hiện khung ảnh phóng to trong bảng M44'
                        />
                    )}
                    <Button
                        size='small'
                        type='text'
                        style={{ color: '#fff' }}
                        icon={minimized ? <PlusOutlined /> : <MinusOutlined />}
                        onClick={() => setMinimized((prev) => !prev)}
                        title={minimized ? 'Mở rộng bảng M44' : 'Thu gọn bảng M44'}
                    />
                    <Button
                        size='small'
                        type='text'
                        style={{ color: '#fff' }}
                        icon={<CloseOutlined />}
                        onClick={() => m44Store.setPanelOpen(false)}
                        title='Đóng bảng M44'
                    />
                </div>
            </div>

            {!minimized && (
                <div className='cvat-m44-qc-body'>
                    <div className='cvat-m44-qc-config'>
                        <div className='cvat-m44-qc-toolbar'>
                            <div className='cvat-m44-qc-toolbar-group'>
                                <input
                                    ref={refLabelInputRef}
                                    type='file'
                                    accept='.zip,.txt'
                                    multiple
                                    style={{ display: 'none' }}
                                    onChange={handleReferenceUpload}
                                />
                                <Button
                                    size='small'
                                    type='primary'
                                    icon={<FileZipOutlined />}
                                    onClick={() => refLabelInputRef.current?.click()}
                                >
                                    Tải mẫu label toàn Task (.zip / nhiều .txt)
                                </Button>
                                <input
                                    ref={dirInputRef}
                                    type='file'
                                    multiple
                                    style={{ display: 'none' }}
                                    onChange={handleDirectorySelect}
                                />
                                <Button
                                    size='small'
                                    icon={<FolderOpenOutlined />}
                                    onClick={() => dirInputRef.current?.click()}
                                >
                                    Chọn thư mục mẫu
                                </Button>
                                {snap.indexedFrameCount.labels > 0 && (
                                    <Button
                                        size='small'
                                        icon={<DeleteOutlined />}
                                        onClick={() => m44Store.clearReferenceLabels()}
                                    >
                                        Xóa mẫu
                                    </Button>
                                )}
                            </div>

                            {cuboidLabels.length > 0 && (
                                <div className='cvat-m44-qc-toolbar-group'>
                                    <span className='cvat-m44-qc-muted'>Nhãn ô tô:</span>
                                    <Select
                                        mode='multiple'
                                        size='small'
                                        style={{ minWidth: 125 }}
                                        placeholder='Chọn nhãn ô tô'
                                        value={effectiveLabelIds}
                                        onChange={(vals: number[]) => m44Store.setCustomLabelIds(vals)}
                                        options={cuboidLabels.map((l) => ({
                                            value: l.id as number,
                                            label: l.name,
                                        }))}
                                    />
                                </div>
                            )}
                        </div>

                        <details style={{ marginTop: 6 }}>
                            <summary className='cvat-m44-qc-muted'>
                                {`Đã nạp ${snap.indexedFrameCount.labels} frame mẫu · ` +
                                    'Hiệu chuẩn calib đang dùng: ' +
                                    `${resolvedFrame.usingDefaultCalib ? 'KITTI chuẩn mặc định' : 'calib riêng'}`}
                            </summary>
                            <div className='cvat-m44-qc-toolbar' style={{ marginTop: 6 }}>
                                <div className='cvat-m44-qc-toolbar-group'>
                                    <input
                                        ref={calibInputRef}
                                        type='file'
                                        accept='.zip,.txt'
                                        multiple
                                        style={{ display: 'none' }}
                                        onChange={handleCalibSelect}
                                    />
                                    <Button
                                        size='small'
                                        icon={<UploadOutlined />}
                                        onClick={() => calibInputRef.current?.click()}
                                    >
                                        Nạp calib (.zip / .txt) riêng
                                    </Button>
                                    {!resolvedFrame.usingDefaultCalib && (
                                        <Button
                                            size='small'
                                            onClick={() => m44Store.resetCustomCalib()}
                                        >
                                            Về calib KITTI mặc định
                                        </Button>
                                    )}
                                </div>
                            </div>
                        </details>

                        {snap.notice && (
                            <div className='cvat-m44-qc-muted' style={{ marginTop: 5 }} role='status'>
                                {snap.notice}
                            </div>
                        )}
                    </div>

                    {scanningProgress && (
                        <div className='cvat-m44-qc-muted'>
                            <Spin size='small' style={{ marginRight: 8 }} />
                            {`Đang tự động quét toàn bộ ảnh của task: ${scanningProgress.done} / ` +
                                `${scanningProgress.total} frame...`}
                        </div>
                    )}

                    {currentFrameReport.error && (
                        <div className='cvat-m44-qc-error' role='alert'>
                            {currentFrameReport.error}
                        </div>
                    )}

                    {fullTaskReport.framesEvaluated > 0 ? (
                        <>
                            <div className='cvat-m44-qc-kpi-grid'>
                                <div className='cvat-m44-qc-kpi-card'>
                                    <span className='cvat-m44-qc-kpi-label'>
                                        Đầu ra · Consistency Score
                                    </span>
                                    <span className='cvat-m44-qc-kpi-main'>
                                        {`${fmtMetric(fullTaskReport.consistencyScoreStats.mean, 1)} / 100`}
                                    </span>
                                    <span className='cvat-m44-qc-kpi-sub'>
                                        {`Median: ${fmtMetric(fullTaskReport.consistencyScoreStats.median, 1)} · ` +
                                            `Min: ${fmtMetric(fullTaskReport.consistencyScoreStats.min, 1)}`}
                                        <br />
                                        {`IoU 2D TB: ${fmtMetric(fullTaskReport.iou2dStats.mean, 3)} · ` +
                                            `BEV 3D TB: ${fmtMetric(fullTaskReport.bevIou3dStats.mean, 3)}`}
                                    </span>
                                </div>

                                <div className='cvat-m44-qc-kpi-card'>
                                    <span className='cvat-m44-qc-kpi-label'>
                                        Chỉ số đo · Reprojection Error
                                    </span>
                                    <span className='cvat-m44-qc-kpi-main'>
                                        {`${fmtMetric(fullTaskReport.reproj8PtsStats.mean, 1)} px`}
                                    </span>
                                    <span className='cvat-m44-qc-kpi-sub'>
                                        {'8 đỉnh — Median: ' +
                                            `${fmtMetric(fullTaskReport.reproj8PtsStats.median, 1)} px · ` +
                                            `P90: ${fmtMetric(fullTaskReport.reproj8PtsStats.p90, 1)} px`}
                                        <br />
                                        {'4 biên TB: ' +
                                            `${fmtMetric(fullTaskReport.edge4SidesStats.mean, 1)} px · ` +
                                            `Lệch tâm 2D: ${fmtMetric(fullTaskReport.center2dPxStats.mean, 1)} px`}
                                    </span>
                                </div>

                                <div className='cvat-m44-qc-kpi-card'>
                                    <span className='cvat-m44-qc-kpi-label'>
                                        Baseline → Pilot · Mismatch Recall
                                    </span>
                                    <span className='cvat-m44-qc-kpi-main'>
                                        {me.liveMismatchRecallPct !== null ?
                                            `${me.liveMismatchRecallPct.toFixed(1)}% (Task)` :
                                            `${fmtMetric(me.pilotControlledRecallPct, 1)}% (Pilot)`}
                                    </span>
                                    <span className='cvat-m44-qc-kpi-sub'>
                                        {`Task TP=${me.tp} · FN=${me.fn} · FP=${me.fp} · ` +
                                            `F1=${fmtMetric(me.liveF1Pct, 1)}%`}
                                        <br />
                                        {`Baseline 10% / IoU<0.5 (${fmtMetric(me.baselineNaiveIou50Pct, 1)}%) → ` +
                                            `Pilot ${fmtMetric(me.pilotControlledRecallPct, 1)}%`}
                                    </span>
                                </div>

                                <div
                                    className={
                                        `cvat-m44-qc-kpi-card ${fullTaskReport.needsFixBoxCount > 0 ?
                                            'cvat-m44-qc-kpi-card-warn' : ''}`
                                    }
                                >
                                    <span className='cvat-m44-qc-kpi-label'>
                                        Frame & Box Cần Sửa Toàn Task
                                    </span>
                                    <span
                                        className={
                                            `cvat-m44-qc-kpi-main ${fullTaskReport.needsFixBoxCount > 0 ?
                                                'is-warn' : ''}`
                                        }
                                    >
                                        {`${fullTaskReport.framesNeedingFix}/${fullTaskReport.framesEvaluated} ` +
                                            `frame · ${fullTaskReport.needsFixBoxCount} lỗi`}
                                    </span>
                                    <span className='cvat-m44-qc-kpi-sub'>
                                        {`Lệch: ${fullTaskReport.flaggedMisalignedCount} · ` +
                                            `Thiếu box: ${fullTaskReport.missingRefCarCount} · ` +
                                            `Thừa/Mơ hồ: ${fullTaskReport.unmatchedCuboidCount +
                                                fullTaskReport.ambiguousReviewCount}`}
                                        <br />
                                        {`Đạt chuẩn: ${fullTaskReport.passCount}/${fullTaskReport.totalRefCars}` +
                                            (fullTaskReport.flipped180Count > 0 ?
                                                ` · Ngược 180°: ${fullTaskReport.flipped180Count}` :
                                                '')}
                                    </span>
                                </div>
                            </div>

                            <div className='cvat-m44-qc-frames-strip'>
                                {fullTaskReport.frames.map((fr) => {
                                    let statusCls = '';
                                    let statusLabel = 'chưa có mẫu';
                                    if (fr.hasReference) {
                                        if (fr.needsFixCount > 0) {
                                            statusCls = 'is-fix';
                                            statusLabel = `${fr.needsFixCount} cần sửa`;
                                        } else {
                                            statusCls = 'is-pass';
                                            statusLabel = `Đạt ${fr.passCount}/${fr.refCarCount}`;
                                        }
                                    }
                                    const currentCls = fr.frameNumber === frameNumber ? 'is-current' : '';
                                    return (
                                        <button
                                            key={fr.frameNumber}
                                            type='button'
                                            className={`cvat-m44-qc-frame-pill ${statusCls} ${currentCls}`.trim()}
                                            onClick={() => {
                                                if (fr.frameNumber !== frameNumber) {
                                                    dispatch(changeFrameAsync(fr.frameNumber) as any);
                                                }
                                            }}
                                            title={`Chuyển tới Frame #${fr.frameNumber} (${fr.frameStem})`}
                                        >
                                            {`#${fr.frameNumber} · ${fr.frameStem || '—'} (${statusLabel})`}
                                        </button>
                                    );
                                })}
                            </div>

                            {showCameraPreview && (
                                <div className='cvat-m44-qc-camera-box'>
                                    <canvas ref={previewCanvasRef} />
                                    <div className='cvat-m44-qc-legend'>
                                        <div>
                                            <span className='cvat-m44-qc-legend-cuboid'>━ Cuboid CVAT</span>
                                            <span className='cvat-m44-qc-legend-ref'>┄ Bbox Car mẫu</span>
                                        </div>
                                        <span className='cvat-m44-qc-muted'>
                                            {`Visualization Frame #${frameNumber} (${frameStem}) · ` +
                                                `${resolvedFrame.imageWidth} × ${resolvedFrame.imageHeight} px`}
                                        </span>
                                    </div>
                                </div>
                            )}

                            <div className='cvat-m44-qc-toolbar'>
                                <div className='cvat-m44-qc-tabs'>
                                    <button
                                        type='button'
                                        className={tabMode === 'needs_fix' ? 'is-active' : ''}
                                        onClick={() => setTabMode('needs_fix')}
                                    >
                                        {`Box cần sửa toàn Task (${fullTaskReport.actionRows.length})`}
                                    </button>
                                    <button
                                        type='button'
                                        className={tabMode === 'all_task' ? 'is-active' : ''}
                                        onClick={() => setTabMode('all_task')}
                                    >
                                        {`Toàn bộ Task (${fullTaskReport.allRows.length})`}
                                    </button>
                                    <button
                                        type='button'
                                        className={tabMode === 'current_frame' ? 'is-active' : ''}
                                        onClick={() => setTabMode('current_frame')}
                                    >
                                        {`Frame đang mở #${frameNumber} (${currentFrameReport.rows.length})`}
                                    </button>
                                </div>

                                <div className='cvat-m44-qc-toolbar-group'>
                                    <Button
                                        size='small'
                                        icon={<SyncOutlined />}
                                        onClick={() => setManualScanSeq((v) => v + 1)}
                                    >
                                        Quét lại Task
                                    </Button>
                                    <Button
                                        size='small'
                                        icon={<DownloadOutlined />}
                                        disabled={!fullTaskReport.allRows.length}
                                        onClick={handleDownloadFullCsv}
                                    >
                                        Tải CSV toàn Task
                                    </Button>
                                    <Button
                                        size='small'
                                        icon={<FileMarkdownOutlined />}
                                        onClick={handleDownloadMarkdownReport}
                                    >
                                        Tải Báo cáo (.md)
                                    </Button>
                                </div>
                            </div>

                            <div className='cvat-m44-qc-table-wrap'>
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Frame</th>
                                            <th>Cuboid</th>
                                            <th>Xe mẫu</th>
                                            <th>Consistency</th>
                                            <th>IoU 2D</th>
                                            <th>Reproj 8đ (px)</th>
                                            <th>4 biên (px)</th>
                                            <th>Tâm 2D / 3D</th>
                                            <th>BEV 3D</th>
                                            <th>Kết luận</th>
                                            <th>Chỉ dẫn sửa</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {displayedRows.length === 0 ? (
                                            <tr>
                                                <td colSpan={11} className='cvat-m44-qc-muted'>
                                                    {tabMode === 'needs_fix' ? (
                                                        'Tuyệt vời — không còn box nào bị sai hoặc thiếu ' +
                                                        'trên các frame đã kiểm tra!'
                                                    ) : (
                                                        'Không có đối tượng nào trong mục lọc này.'
                                                    )}
                                                </td>
                                            </tr>
                                        ) : (
                                            displayedRows.map((item, idx) => {
                                                const rowVals = values(item.row);
                                                const isCurrentFrame = item.frameNumber === frameNumber;
                                                const isSelected = isCurrentFrame && (
                                                    snap.selectedRowIndex === item.rowIndexInFrame || (
                                                        snap.selectedRowIndex === -1 &&
                                                        item.row.o?.clientID !== undefined &&
                                                        item.row.o.clientID === activatedStateID
                                                    )
                                                );
                                                const rowKey = `${item.frameNumber}-${item.row.o?.id ?? 'ref'}-` +
                                                    `${item.row.r?.id ?? item.row.candidate?.id ?? idx}`;
                                                const centerCombo = rowVals[4] !== '—' || rowVals[5] !== '—' ?
                                                    `${rowVals[4]}px / ${rowVals[5]}m` :
                                                    '—';
                                                return (
                                                    <tr
                                                        key={rowKey}
                                                        className={isSelected ? 'cvat-m44-qc-row-selected' : ''}
                                                        onClick={() => handleJumpToEnrichedRow(item)}
                                                    >
                                                        <td>
                                                            <button
                                                                type='button'
                                                                className='cvat-m44-qc-link-btn'
                                                                onClick={(evt) => {
                                                                    evt.stopPropagation();
                                                                    handleJumpToEnrichedRow(item);
                                                                }}
                                                            >
                                                                <AimOutlined style={{ marginRight: 4 }} />
                                                                {`#${item.frameNumber} (${item.frameStem})`}
                                                            </button>
                                                        </td>
                                                        <td>
                                                            <strong>{rowVals[0]}</strong>
                                                        </td>
                                                        <td>{rowVals[1]}</td>
                                                        <td>{rowVals[2]}</td>
                                                        <td>{rowVals[3]}</td>
                                                        <td>{fmtMetric(item.reprojError8PtsPx, 1)}</td>
                                                        <td>{fmtMetric(item.edgeErrorPx, 1)}</td>
                                                        <td>{centerCombo}</td>
                                                        <td>{fmtMetric(item.bevIou3d, 2)}</td>
                                                        <td
                                                            className={
                                                                item.row.pass ?
                                                                    'cvat-m44-qc-status-ok' :
                                                                    'cvat-m44-qc-status-warn'
                                                            }
                                                        >
                                                            {rowVals[6]}
                                                        </td>
                                                        <td className='cvat-m44-qc-reason-cell'>
                                                            {item.fixReasons.join('; ') || 'Khớp đạt chuẩn'}
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            <div className='cvat-m44-qc-muted'>{activeDetailText}</div>
                        </>
                    ) : (
                        <div className='cvat-m44-qc-muted'>
                            Hãy bấm <b>“Tải mẫu label toàn Task (.zip / nhiều .txt)”</b> hoặc{' '}
                            <b>“Chọn thư mục mẫu”</b>{' '}
                            để tải toàn bộ nhãn mẫu của các frame lên — hệ thống sẽ tự động quét toàn bộ ảnh của task,
                            liệt kê mọi frame & box đang sai cần sửa, kèm báo cáo{' '}
                            <b>Consistency Score, Reprojection Error và Mismatch Recall (Baseline → Pilot)</b>.
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

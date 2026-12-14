// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import React, {
    useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { useDispatch, useSelector } from 'react-redux';
import Button from 'antd/lib/button';
import Radio from 'antd/lib/radio';
import Select from 'antd/lib/select';
import Spin from 'antd/lib/spin';
import Tag from 'antd/lib/tag';
import Text from 'antd/lib/typography/Text';
import {
    AimOutlined,
    BarChartOutlined,
    CloseOutlined,
    DeleteOutlined,
    DownOutlined,
    DownloadOutlined,
    EyeInvisibleOutlined,
    EyeOutlined,
    FileMarkdownOutlined,
    FolderOpenOutlined,
    LeftOutlined,
    MinusOutlined,
    PlusOutlined,
    RightOutlined,
    SyncOutlined,
    ThunderboltOutlined,
    ToolOutlined,
    UpOutlined,
    UploadOutlined,
} from '@ant-design/icons';

import {
    activateObject,
    changeFrameAsync,
    collapseObjectItems,
} from 'actions/annotation-actions';
import CVATTooltip from 'components/common/cvat-tooltip';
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
    invertCameraToVelodyne,
    M44_ERROR_CATEGORY_LABELS,
    M44DistributionStats,
    M44EnrichedRow,
    M44ErrorCategory,
    M44FrameReport,
    M44FullTaskReport,
    parseCalibMatrices,
    values,
} from 'utils/m44-cuboid-qc';
import {
    M44ResolvedFrameData,
    m44Store,
    M44VeloTargetHint,
    useM44StoreSnapshot,
} from 'utils/m44-store';
import { buildM44SceneFromGroundTruthStates } from 'utils/live-gt-compare';
import { scrollAndExpandState } from 'utils/objects-sidebar';
import { shallowEqual } from 'utils/redux';
import './m44-qc-panel.scss';

const FALLBACK_CALIB = parseCalibMatrices(DEFAULT_KITTI_CALIB_TEXT);

const ERROR_CATEGORY_ORDER: M44ErrorCategory[] = [
    'missing_3d',
    'extra_3d',
    'oversized_2d',
    'undersized_2d',
    'shifted_2d',
    'ambiguous',
    'outside_fov',
    'flipped_180',
];

type ConsoleViewMode = 'fix' | 'report';
type ReportTabMode = 'needs_fix' | 'all_task' | 'current_frame';

interface FrameDescriptor {
    frameNumber: number;
    filename: string;
    stem: string;
    relatedFiles: number;
}

function fmt(val: number | null | undefined, digits = 1): string {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    return val.toFixed(digits);
}

function fmtRange(stats: M44DistributionStats, digits = 1): string {
    if (!stats.count || stats.min === null || stats.max === null) return '—';
    return `${stats.min.toFixed(digits)} – ${stats.max.toFixed(digits)}`;
}

function computeSimpleStats(nums: number[]): { mean: number | null; median: number | null; p90: number | null } {
    if (!nums.length) return { mean: null, median: null, p90: null };
    const sorted = nums.slice().sort((a, b) => a - b);
    const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    const p90Idx = Math.min(sorted.length - 1, Math.floor(0.9 * (sorted.length - 1)));
    return { mean, median, p90: sorted[p90Idx] };
}

function getRowSeverity(row: M44EnrichedRow['row']): 'ok' | 'error' | 'warn' {
    if (row.pass) return 'ok';
    if (row.status === 'Cảnh báo lệch' || row.status === 'Chưa có cặp xác nhận') {
        return 'error';
    }
    return 'warn';
}

function getTagColor(severity: 'ok' | 'error' | 'warn'): string {
    if (severity === 'ok') return 'success';
    if (severity === 'error') return 'error';
    return 'warning';
}

function formatDimsComparison(item: M44EnrichedRow): string {
    const oPts = item.row.o?.rawPoints;
    const ref = item.row.r || item.row.candidate;
    const cStr = oPts ? `${oPts[6].toFixed(2)}×${oPts[7].toFixed(2)}×${oPts[8].toFixed(2)}` : '—';
    const rStr = (ref && ref.width !== undefined && ref.height !== undefined) ?
        `${ref.length.toFixed(2)}×${ref.width.toFixed(2)}×${ref.height.toFixed(2)}` :
        '—';
    if (cStr === '—' && rStr === '—') return '—';
    if (rStr === '—') return `${cStr} m`;
    if (cStr === '—') return `Mẫu ${rStr} m`;
    return `${cStr} / ${rStr}`;
}

export default function M44QCPanel(): JSX.Element | null {
    const dispatch = useDispatch();
    const snap = useM44StoreSnapshot();

    const {
        jobInstance,
        groundTruthInstance,
        jobMeta,
        jobFrameNumbers,
        frameNumber,
        frameFilename,
        frameFetching,
        relatedFiles,
        annotations,
        groundTruthStates,
        activatedStateID,
        canvasInstance,
        canvasReady,
        labels,
        sidebarCollapsed,
    } = useSelector((state: CombinedState) => ({
        jobInstance: state.annotation.job.instance as Job | null,
        groundTruthInstance: state.annotation.job.groundTruthInfo.groundTruthInstance as Job | null,
        jobMeta: state.annotation.job.meta as FramesMetaData | null,
        jobFrameNumbers: state.annotation.job.frameNumbers,
        frameNumber: state.annotation.player.frame.number,
        frameFilename: state.annotation.player.frame.filename,
        frameFetching: state.annotation.player.frame.fetching,
        relatedFiles: state.annotation.player.frame.relatedFiles,
        annotations: state.annotation.annotations.states as ObjectState[],
        groundTruthStates: (state.annotation.annotations.groundTruthStates || []) as ObjectState[],
        activatedStateID: state.annotation.annotations.activatedStateID,
        canvasInstance: state.annotation.canvas.instance as Canvas3d | null,
        canvasReady: state.annotation.canvas.ready,
        labels: state.annotation.job.labels as Label[],
        sidebarCollapsed: state.annotation.sidebarCollapsed,
    }), shallowEqual);

    const [viewMode, setViewMode] = useState<ConsoleViewMode>('fix');
    const [minimized, setMinimized] = useState<boolean>(false);
    const [summaryOpen, setSummaryOpen] = useState<boolean>(true);
    const [showCameraPreview, setShowCameraPreview] = useState<boolean>(false);
    const [tabMode, setTabMode] = useState<ReportTabMode>('needs_fix');
    const [categoryFilter, setCategoryFilter] = useState<M44ErrorCategory | null>(null);
    const [scanningProgress, setScanningProgress] = useState<{ done: number; total: number } | null>(null);
    const [otherFrameReports, setOtherFrameReports] = useState<Record<number, M44FrameReport>>({});
    const [manualScanSeq, setManualScanSeq] = useState<number>(0);
    const [loadingDemo, setLoadingDemo] = useState<boolean>(false);
    const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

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
    const dragStartRef = useRef<{ startX: number; startY: number; origDx: number; origDy: number } | null>(null);
    const lastNavAnchorRef = useRef<{ frameNumber: number; rowIndexInFrame: number }>({
        frameNumber: -1,
        rowIndexInFrame: -1,
    });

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

    useEffect(() => {
        if (snap.checkTrigger > 0) {
            setMinimized(false);
        }
    }, [snap.checkTrigger]);

    // Window header drag support
    const handleHeaderMouseDown = useCallback((evt: React.MouseEvent<HTMLDivElement>): void => {
        const target = evt.target as HTMLElement;
        if (target.closest('button') || target.closest('.cvat-m44-stepper')) return;
        dragStartRef.current = {
            startX: evt.clientX,
            startY: evt.clientY,
            origDx: dragOffset.dx,
            origDy: dragOffset.dy,
        };

        const onMove = (moveEvt: MouseEvent): void => {
            if (!dragStartRef.current) return;
            const nextDx = dragStartRef.current.origDx + (moveEvt.clientX - dragStartRef.current.startX);
            const nextDy = dragStartRef.current.origDy + (moveEvt.clientY - dragStartRef.current.startY);
            setDragOffset({ dx: nextDx, dy: nextDy });
        };

        const onUp = (): void => {
            dragStartRef.current = null;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    }, [dragOffset.dx, dragOffset.dy]);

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

    // Clear live overrides & 3D missing-car target hint whenever annotations change (e.g. new cuboid drawn)
    useEffect(() => {
        m44Store.setLivePointsOverride(null);
        m44Store.setDrawPreviewPoints(null);
        if (!snap.pendingFocusTarget) {
            canvasInstance?.clearTargetHint();
        }
    }, [annotations, frameNumber]);

    // Complete cross-frame jump & auto-focus (both existing cuboid AND missing reference car 3D cluster!)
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
        } else if (target.veloTarget && canvasInstance) {
            dispatch(activateObject(null, null, null));
            canvasInstance.activate(null);
            const vt = target.veloTarget;
            canvasInstance.focusPosition(vt.x, vt.y, vt.z, {
                l: vt.l,
                w: vt.w,
                h: vt.h,
                rz: vt.rz,
            });
        }
    }, [snap.pendingFocusTarget, frameNumber, frameFetching, canvasReady, canvasInstance, annotations, dispatch]);

    useEffect(() => {
        if (!snap.pendingFocusTarget) {
            m44Store.setSelectedRow(-1, null);
        }
    }, [frameNumber]);

    useEffect(() => {
        let cancelled = false;
        let timerId: number | null = null;
        if (jobInstance && relatedFiles > 0 && frameStem && !fetchedContextStemsRef.current.has(frameStem)) {
            // Defer slightly so the primary ContextImage view completes first without
            // racing cvat-core's shared latestContextImagesRequest slot.
            timerId = window.setTimeout(() => {
                if (cancelled) return;
                jobInstance.frames.contextImage(frameNumber)
                    .then((bitmaps: Record<string, ImageBitmap>) => {
                        if (!cancelled && bitmaps && Object.keys(bitmaps).length > 0) {
                            fetchedContextStemsRef.current.add(frameStem);
                            m44Store.registerContextBitmaps(frameStem, bitmaps);
                        }
                    })
                    .catch(() => {
                        // Handled by ContextImage
                    });
            }, 600);
        }
        return () => {
            cancelled = true;
            if (timerId !== null) {
                window.clearTimeout(timerId);
            }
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

    // Live evaluation of the currently open frame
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
        const serverGtScene = !resolvedFrame.scene && groundTruthStates.length > 0 ?
            buildM44SceneFromGroundTruthStates(
                groundTruthStates,
                resolvedFrame.calibOnly,
                w,
                h,
                frameStem || `Frame #${frameNumber}`,
            ) :
            null;
        const effectiveScene = resolvedFrame.scene || serverGtScene;
        const projectionTarget = effectiveScene || {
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
            const hasLocalOrServerRefs = snap.hasRunCheck ||
                snap.indexedFrameCount.labels > 0 ||
                Boolean(serverGtScene);
            const activeScene = hasLocalOrServerRefs ? effectiveScene : null;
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
        snap.indexedFrameCount.labels,
        groundTruthStates,
    ]);

    // Automatic Full-Task Multi-Frame Scanner
    useEffect(() => {
        const hasServerGt = Boolean(groundTruthInstance);
        const shouldEvaluate = snap.hasRunCheck || snap.indexedFrameCount.labels > 0 || hasServerGt;
        if (!jobInstance || !shouldEvaluate || (snap.indexedFrameCount.labels === 0 && !hasServerGt)) {
            setOtherFrameReports({});
            setScanningProgress(null);
            return undefined;
        }

        let cancelled = false;
        const scanOtherFrames = async (): Promise<void> => {
            // Allow the active frame's ContextImage view to finish loading before
            // background scanning calls jobInstance.frames.contextImage on other frames.
            await new Promise((resolve) => window.setTimeout(resolve, 700));
            if (cancelled) return;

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
                        // Fallback to default KITTI 1242x375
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
                        let frameScene = resolved.scene;
                        if (!frameScene && groundTruthInstance) {
                            try {
                                const gtFrameStates = await groundTruthInstance.annotations.get(
                                    desc.frameNumber,
                                    true,
                                    [],
                                );
                                frameScene = buildM44SceneFromGroundTruthStates(
                                    gtFrameStates,
                                    resolved.calibOnly,
                                    w,
                                    h,
                                    desc.stem || `Frame #${desc.frameNumber}`,
                                );
                            } catch {
                                frameScene = null;
                            }
                        }
                        const target = frameScene || { ...resolved.calibOnly, w, h };
                        const cuboids = buildProjectedCuboidsFromCVAT(frameStates, target, {
                            allowedLabelIds: allowedSet,
                        });
                        nextMap[desc.frameNumber] = evaluateSingleFrameReport({
                            frameNumber: desc.frameNumber,
                            frameStem: desc.stem,
                            frameFilename: desc.filename,
                            scene: frameScene,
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
        groundTruthInstance,
    ]);

    // Merge live current frame + scanned other frames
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

    const extendedStats = useMemo(() => {
        const paired = fullTaskReport.allRows.filter((r) => r.row.score !== undefined);
        const vol3d = computeSimpleStats(
            paired.map((r) => r.iou3d).filter((v): v is number => v !== null),
        );
        const norm2dPct = computeSimpleStats(
            paired
                .map((r) => (r.row.norm !== undefined ? r.row.norm * 100 : null))
                .filter((v): v is number => v !== null),
        );
        const yawDeg = computeSimpleStats(
            paired.map((r) => r.yawErrorDeg).filter((v): v is number => v !== null),
        );
        return { vol3d, norm2dPct, yawDeg };
    }, [fullTaskReport.allRows]);

    // Publish live overlay state for CVAT's 2D ContextImage panel & Live HUD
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

    const activeEnrichedRow = useMemo((): M44EnrichedRow | null => {
        if (snap.selectedRowIndex >= 0 && snap.selectedRowIndex < currentFrameReport.rows.length) {
            return currentFrameReport.rows[snap.selectedRowIndex];
        }
        if (activatedStateID !== null) {
            return currentFrameReport.rows.find((r) => r.row.o?.clientID === activatedStateID) || null;
        }
        return null;
    }, [snap.selectedRowIndex, currentFrameReport.rows, activatedStateID]);

    useEffect(() => {
        const cv = previewCanvasRef.current;
        if (!cv || !snap.panelOpen || minimized || viewMode !== 'report' || !showCameraPreview) return;
        const ctx = cv.getContext('2d');
        if (!ctx) return;

        const w = resolvedFrame.imageWidth || 1242;
        const h = resolvedFrame.imageHeight || 375;
        cv.width = w;
        cv.height = h;

        if (resolvedFrame.imageSource) {
            ctx.drawImage(resolvedFrame.imageSource, 0, 0);
        } else {
            ctx.fillStyle = '#1f1f1f';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#2d2d2d';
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
        viewMode,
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

    // Compute 3D Velodyne coordinates for missing reference car (`Chưa có cặp xác nhận`)
    const computeMissingCarVeloHint = useCallback((item: M44EnrichedRow): M44VeloTargetHint | null => {
        if (item.row.o || !item.row.r) return null;
        const frameScene = item.frameNumber === frameNumber ?
            resolvedFrame.scene :
            otherFrameReports[item.frameNumber]?.scene || null;
        const calib = frameScene || resolvedFrame.calibOnly;
        const ref = item.row.r;
        const { pos, rz } = invertCameraToVelodyne(calib, ref.center, ref.ry ?? 0);
        return {
            x: pos[0],
            y: pos[1],
            z: pos[2],
            l: ref.length || 4.2,
            w: ref.width ?? 1.8,
            h: ref.height ?? 1.55,
            rz,
        };
    }, [frameNumber, resolvedFrame.scene, resolvedFrame.calibOnly, otherFrameReports]);

    const focusEnrichedRow = useCallback((item: M44EnrichedRow, forceSelect = false): void => {
        lastNavAnchorRef.current = {
            frameNumber: item.frameNumber,
            rowIndexInFrame: item.rowIndexInFrame,
        };
        const clientID = item.row.o?.clientID ?? null;
        const veloTarget = clientID === null ? computeMissingCarVeloHint(item) : null;

        if (item.frameNumber !== frameNumber) {
            m44Store.setPendingFocusTarget({
                frameNumber: item.frameNumber,
                clientID,
                rowIndexInFrame: item.rowIndexInFrame,
                veloTarget,
            });
            dispatch(changeFrameAsync(item.frameNumber) as any);
            return;
        }

        const nextIndex = (!forceSelect && snap.selectedRowIndex === item.rowIndexInFrame) ?
            -1 :
            item.rowIndexInFrame;
        m44Store.setSelectedRow(nextIndex, nextIndex === -1 ? null : clientID);

        if (nextIndex === -1) {
            canvasInstance?.clearTargetHint();
            return;
        }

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
        } else if (veloTarget && canvasInstance) {
            dispatch(activateObject(null, null, null));
            canvasInstance.activate(null);
            canvasInstance.focusPosition(veloTarget.x, veloTarget.y, veloTarget.z, {
                l: veloTarget.l,
                w: veloTarget.w,
                h: veloTarget.h,
                rz: veloTarget.rz,
            });
        }
    }, [frameNumber, snap.selectedRowIndex, dispatch, canvasInstance, annotations, computeMissingCarVeloHint]);

    const activeErrorIndex = useMemo((): number => (
        fullTaskReport.actionRows.findIndex((item) => (
            item.frameNumber === frameNumber && (
                snap.selectedRowIndex === item.rowIndexInFrame || (
                    snap.selectedRowIndex === -1 &&
                    item.row.o?.clientID !== undefined &&
                    item.row.o.clientID === activatedStateID
                )
            )
        ))
    ), [fullTaskReport.actionRows, frameNumber, snap.selectedRowIndex, activatedStateID]);

    const handleStepError = useCallback((direction: -1 | 1): void => {
        const queue = fullTaskReport.actionRows;
        if (!queue.length) return;

        let targetIdx = 0;
        if (activeErrorIndex >= 0) {
            targetIdx = (activeErrorIndex + direction + queue.length) % queue.length;
        } else {
            const anchor = lastNavAnchorRef.current.frameNumber >= 0 ?
                lastNavAnchorRef.current :
                { frameNumber, rowIndexInFrame: snap.selectedRowIndex };

            if (direction > 0) {
                const afterIdx = queue.findIndex((it) => (
                    it.frameNumber > anchor.frameNumber ||
                    (it.frameNumber === anchor.frameNumber && it.rowIndexInFrame > anchor.rowIndexInFrame)
                ));
                targetIdx = afterIdx >= 0 ? afterIdx : 0;
            } else {
                let beforeIdx = -1;
                for (let i = queue.length - 1; i >= 0; i--) {
                    const it = queue[i];
                    if (
                        it.frameNumber < anchor.frameNumber ||
                        (it.frameNumber === anchor.frameNumber && it.rowIndexInFrame < anchor.rowIndexInFrame)
                    ) {
                        beforeIdx = i;
                        break;
                    }
                }
                targetIdx = beforeIdx >= 0 ? beforeIdx : queue.length - 1;
            }
        }

        const targetItem = queue[targetIdx];
        if (!targetItem) return;

        setTabMode('needs_fix');
        focusEnrichedRow(targetItem, true);

        requestAnimationFrame(() => {
            const el = document.getElementById(
                `cvat-m44-row-${targetItem.frameNumber}-${targetItem.rowIndexInFrame}`,
            );
            el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
    }, [fullTaskReport.actionRows, activeErrorIndex, frameNumber, snap.selectedRowIndex, focusEnrichedRow]);

    useEffect(() => {
        const onKeyDown = (evt: KeyboardEvent): void => {
            if (!evt.altKey || evt.ctrlKey || evt.metaKey || evt.shiftKey) return;
            const target = evt.target as HTMLElement | null;
            if (target) {
                const tag = target.tagName;
                if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
                    return;
                }
            }
            if (evt.code === 'BracketLeft' && fullTaskReport.actionRows.length > 0) {
                evt.preventDefault();
                handleStepError(-1);
            } else if (evt.code === 'BracketRight' && fullTaskReport.actionRows.length > 0) {
                evt.preventDefault();
                handleStepError(1);
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [fullTaskReport.actionRows.length, handleStepError]);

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

    const handleLoadBundledDemo = useCallback(async (): Promise<void> => {
        if (loadingDemo) return;
        setLoadingDemo(true);
        try {
            const stems = allFrameDescriptors.map((fd) => fd.stem).filter(Boolean);
            await m44Store.loadBundledDemoDataset(stems, frameStem);
            setManualScanSeq((v) => v + 1);
        } catch (err: unknown) {
            m44Store.setNotice(
                err instanceof Error ? err.message : 'Không thể nạp bộ mẫu KITTI đóng gói sẵn.',
            );
        } finally {
            setLoadingDemo(false);
        }
    }, [loadingDemo, allFrameDescriptors, frameStem]);

    if (!snap.panelOpen) {
        return null;
    }

    const consoleCls = [
        'cvat-m44-console',
        viewMode === 'report' ? 'is-report-mode' : '',
        sidebarCollapsed ? 'is-sidebar-collapsed' : '',
        minimized ? 'is-minimized' : '',
    ].filter(Boolean).join(' ');

    const displayedRows: M44EnrichedRow[] = (() => {
        let baseList: M44EnrichedRow[];
        if (tabMode === 'needs_fix') baseList = fullTaskReport.actionRows;
        else if (tabMode === 'all_task') baseList = fullTaskReport.allRows;
        else baseList = currentFrameReport.rows;

        if (!categoryFilter) return baseList;
        return baseList.filter((it) => it.errorCategories.includes(categoryFilter));
    })();

    const catCounts = fullTaskReport.errorCategoryCounts;
    const categoryBarNode = (
        <div className='cvat-m44-cat-bar'>
            <button
                type='button'
                className={`cvat-m44-cat-chip ${categoryFilter === null ? 'is-active' : ''}`}
                onClick={() => setCategoryFilter(null)}
            >
                <span>Tất cả loại</span>
            </button>
            {ERROR_CATEGORY_ORDER.map((cat) => {
                const cnt = catCounts[cat] ?? 0;
                const active = categoryFilter === cat;
                const stateCls = active ? 'is-active' : (cnt > 0 ? 'has-items' : 'is-zero');
                return (
                    <button
                        key={cat}
                        type='button'
                        className={`cvat-m44-cat-chip ${stateCls}`}
                        onClick={() => setCategoryFilter((prev) => (prev === cat ? null : cat))}
                    >
                        <span>{M44_ERROR_CATEGORY_LABELS[cat]}</span>
                        <span className='cnt'>{cnt}</span>
                    </button>
                );
            })}
        </div>
    );

    const me = fullTaskReport.mismatchEval;
    const pilotDelta = (me.pilotControlledRecallPct !== null && me.baselineNaiveIou50Pct !== null) ?
        me.pilotControlledRecallPct - me.baselineNaiveIou50Pct :
        null;

    const consoleStyle: React.CSSProperties = (dragOffset.dx !== 0 || dragOffset.dy !== 0) ?
        { transform: `translate(${dragOffset.dx}px, ${dragOffset.dy}px)` } :
        {};

    return (
        <div className={consoleCls} style={consoleStyle}>
            <input
                ref={refLabelInputRef}
                type='file'
                accept='.zip,.txt'
                multiple
                style={{ display: 'none' }}
                onChange={handleReferenceUpload}
            />
            <input
                ref={dirInputRef}
                type='file'
                multiple
                style={{ display: 'none' }}
                onChange={handleDirectorySelect}
            />
            <input
                ref={calibInputRef}
                type='file'
                accept='.zip,.txt'
                multiple
                style={{ display: 'none' }}
                onChange={handleCalibSelect}
            />

            {/* Window Title Bar */}
            <div
                className='cvat-m44-console-header'
                onMouseDown={handleHeaderMouseDown}
                onDoubleClick={() => setDragOffset({ dx: 0, dy: 0 })}
                title='Kéo thanh tiêu đề để di chuyển cửa sổ (Nhấp đúp để đặt lại vị trí)'
            >
                <div className='cvat-m44-console-title'>
                    <span>Kiểm định M44 (2D–3D)</span>
                    <span className='cvat-m44-header-meta'>
                        {`#${frameNumber} (${frameStem || '—'}) · Quét ${fullTaskReport.framesEvaluated}/${fullTaskReport.framesTotal}`}
                    </span>
                </div>

                <div className='cvat-m44-console-header-right'>
                    {fullTaskReport.framesEvaluated > 0 && (
                        <div className='cvat-m44-stepper'>
                            <CVATTooltip title='Lỗi trước (Alt + [)'>
                                <Button
                                    size='small'
                                    type='text'
                                    style={{ height: 20, padding: '0 4px' }}
                                    icon={<LeftOutlined />}
                                    disabled={fullTaskReport.actionRows.length === 0}
                                    onClick={() => handleStepError(-1)}
                                />
                            </CVATTooltip>
                            <span
                                className={
                                    `cvat-m44-stepper-count ${fullTaskReport.actionRows.length > 0 ?
                                        'is-error' :
                                        'is-ok'}`
                                }
                            >
                                {fullTaskReport.actionRows.length > 0 ? (
                                    activeErrorIndex >= 0 ?
                                        `${activeErrorIndex + 1}/${fullTaskReport.actionRows.length} lỗi` :
                                        `${fullTaskReport.actionRows.length} lỗi`
                                ) : (
                                    `0 lỗi (${fullTaskReport.passCount}/${fullTaskReport.totalRefCars})`
                                )}
                            </span>
                            <CVATTooltip title='Lỗi tiếp theo (Alt + ])'>
                                <Button
                                    size='small'
                                    type='text'
                                    style={{ height: 20, padding: '0 4px' }}
                                    icon={<RightOutlined />}
                                    disabled={fullTaskReport.actionRows.length === 0}
                                    onClick={() => handleStepError(1)}
                                />
                            </CVATTooltip>
                        </div>
                    )}

                    {!minimized && viewMode === 'report' && fullTaskReport.framesEvaluated > 0 && (
                        <CVATTooltip title={summaryOpen ? 'Thu gọn 2 bảng phân phối' : 'Mở rộng 2 bảng phân phối'}>
                            <button
                                type='button'
                                className={`cvat-m44-win-btn ${summaryOpen ? 'is-active' : ''}`}
                                onClick={() => setSummaryOpen((v) => !v)}
                            >
                                {summaryOpen ? <UpOutlined /> : <DownOutlined />}
                            </button>
                        </CVATTooltip>
                    )}

                    {!minimized && viewMode === 'report' && (
                        <CVATTooltip title='Ẩn / Hiện khung ảnh đối chiếu 2D'>
                            <button
                                type='button'
                                className={`cvat-m44-win-btn ${showCameraPreview ? 'is-active' : ''}`}
                                onClick={() => setShowCameraPreview((v) => !v)}
                            >
                                {showCameraPreview ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                            </button>
                        </CVATTooltip>
                    )}

                    <CVATTooltip title={minimized ? 'Mở rộng cửa sổ' : 'Thu gọn cửa sổ'}>
                        <button
                            type='button'
                            className='cvat-m44-win-btn'
                            onClick={() => setMinimized((v) => !v)}
                        >
                            {minimized ? <PlusOutlined /> : <MinusOutlined />}
                        </button>
                    </CVATTooltip>

                    <CVATTooltip title='Đóng'>
                        <button
                            type='button'
                            className='cvat-m44-win-btn'
                            onClick={() => m44Store.setPanelOpen(false)}
                        >
                            <CloseOutlined />
                        </button>
                    </CVATTooltip>
                </div>
            </div>

            {!minimized && (
                <>
                    {/* 2-Tab Mode Bar: Compact Fix Mode vs Full Report & Parameters Mode */}
                    <div className='cvat-m44-mode-bar'>
                        <div className='cvat-m44-mode-tabs'>
                            <button
                                type='button'
                                className={`cvat-m44-mode-tab ${viewMode === 'fix' ? 'is-active' : ''}`}
                                onClick={() => setViewMode('fix')}
                            >
                                <ToolOutlined />
                                <span>Rà soát & Sửa lỗi</span>
                                {fullTaskReport.framesEvaluated > 0 && (
                                    <span
                                        className={
                                            `cvat-m44-mode-badge ${fullTaskReport.actionRows.length > 0 ?
                                                'is-err' :
                                                'is-ok'}`
                                        }
                                    >
                                        {fullTaskReport.actionRows.length}
                                    </span>
                                )}
                            </button>

                            <button
                                type='button'
                                className={`cvat-m44-mode-tab ${viewMode === 'report' ? 'is-active' : ''}`}
                                onClick={() => setViewMode('report')}
                            >
                                <BarChartOutlined />
                                <span>Báo cáo & Thông số đối chiếu</span>
                            </button>
                        </div>

                        <div className='cvat-m44-toolbar-group'>
                            <Button
                                size='small'
                                type='text'
                                icon={<DownloadOutlined />}
                                disabled={!fullTaskReport.allRows.length}
                                onClick={handleDownloadFullCsv}
                                title='Xuất bảng điểm CSV toàn Task'
                            >
                                CSV
                            </Button>
                            <Button
                                size='small'
                                type='text'
                                icon={<FileMarkdownOutlined />}
                                disabled={fullTaskReport.framesEvaluated === 0}
                                onClick={handleDownloadMarkdownReport}
                                title='Xuất báo cáo tổng hợp Baseline → Pilot (.md)'
                            >
                                .MD
                            </Button>
                        </div>
                    </div>

                    {/* Data Source & Filter Toolbar */}
                    <div className='cvat-m44-toolbar-bar'>
                        <div className='cvat-m44-toolbar-group'>
                            <span className='cvat-m44-toolbar-label'>Mẫu:</span>
                            <Button
                                size='small'
                                type={snap.indexedFrameCount.labels === 0 ? 'default' : 'default'}
                                icon={<UploadOutlined />}
                                onClick={() => refLabelInputRef.current?.click()}
                            >
                                .zip / .txt
                            </Button>
                            <Button
                                size='small'
                                icon={<FolderOpenOutlined />}
                                onClick={() => dirInputRef.current?.click()}
                            >
                                Thư mục
                            </Button>
                            <CVATTooltip title='Nạp nhanh bộ nhãn mẫu KITTI & calib có sẵn để test ngay'>
                                <Button
                                    size='small'
                                    type={snap.indexedFrameCount.labels === 0 ? 'primary' : 'default'}
                                    icon={<ThunderboltOutlined />}
                                    loading={loadingDemo}
                                    onClick={handleLoadBundledDemo}
                                >
                                    Mẫu có sẵn
                                </Button>
                            </CVATTooltip>
                            <span className='cvat-m44-toolbar-status'>
                                {`${snap.indexedFrameCount.labels}f`}
                            </span>
                            {snap.indexedFrameCount.labels > 0 && (
                                <CVATTooltip title='Xóa nhãn mẫu đã nạp'>
                                    <Button
                                        size='small'
                                        icon={<DeleteOutlined />}
                                        onClick={() => m44Store.clearReferenceLabels()}
                                    />
                                </CVATTooltip>
                            )}

                            <span className='cvat-m44-toolbar-sep' />

                            <CVATTooltip title='Đổi tệp hiệu chuẩn Calib (.txt / .zip)'>
                                <Button size='small' onClick={() => calibInputRef.current?.click()}>
                                    {resolvedFrame.usingDefaultCalib ? 'Calib: Mặc định' : 'Calib: Riêng'}
                                </Button>
                            </CVATTooltip>
                            {!resolvedFrame.usingDefaultCalib && (
                                <Button size='small' onClick={() => m44Store.resetCustomCalib()}>
                                    Đặt lại
                                </Button>
                            )}

                            {viewMode === 'report' && cuboidLabels.length > 0 && (
                                <>
                                    <span className='cvat-m44-toolbar-sep' />
                                    <Select
                                        mode='multiple'
                                        size='small'
                                        style={{ minWidth: 105 }}
                                        placeholder='Lớp Cuboid'
                                        value={effectiveLabelIds}
                                        onChange={(vals: number[]) => m44Store.setCustomLabelIds(vals)}
                                        options={cuboidLabels.map((l) => ({
                                            value: l.id as number,
                                            label: l.name,
                                        }))}
                                    />
                                </>
                            )}
                        </div>

                        <div className='cvat-m44-toolbar-group'>
                            <Button
                                size='small'
                                icon={<SyncOutlined spin={scanningProgress !== null} />}
                                disabled={snap.indexedFrameCount.labels === 0}
                                onClick={() => setManualScanSeq((v) => v + 1)}
                            >
                                Quét lại
                            </Button>
                        </div>
                    </div>

                    <div className='cvat-m44-console-body cvat-scrollbar'>
                        {(snap.notice || scanningProgress) && (
                            <div className='cvat-m44-notice-bar' role='status'>
                                <span>{snap.notice}</span>
                                {scanningProgress && (
                                    <span>
                                        <Spin size='small' style={{ marginRight: 6 }} />
                                        {`Đang quét ${scanningProgress.done}/${scanningProgress.total} frame...`}
                                    </span>
                                )}
                            </div>
                        )}

                        {currentFrameReport.error && (
                            <div className='cvat-m44-error-bar' role='alert'>
                                {currentFrameReport.error}
                            </div>
                        )}

                        {fullTaskReport.framesEvaluated > 0 ? (
                            <>
                                {/* TAB 1 (COMPACT FIX MODE): 1-Line Summary + Zero-Horizontal-Scroll Fix Queue */}
                                {viewMode === 'fix' ? (
                                    <>
                                        <div className='cvat-m44-compact-strip'>
                                            <div className='cvat-m44-compact-metric'>
                                                <span className='k'>Đạt chuẩn</span>
                                                <span
                                                    className={
                                                        `v ${fullTaskReport.needsFixBoxCount === 0 ?
                                                            'is-ok' :
                                                            'is-err'}`
                                                    }
                                                >
                                                    {`${fullTaskReport.passCount}/${fullTaskReport.totalRefCars}`}
                                                </span>
                                            </div>
                                            <div className='cvat-m44-compact-metric'>
                                                <span className='k'>Consistency TB</span>
                                                <span className='v'>
                                                    {fmt(fullTaskReport.consistencyScoreStats.mean, 1)}
                                                </span>
                                            </div>
                                            <div className='cvat-m44-compact-metric'>
                                                <span className='k'>Sai số 8 đỉnh</span>
                                                <span className='v'>
                                                    {`${fmt(fullTaskReport.reproj8PtsStats.mean, 1)} px`}
                                                </span>
                                            </div>
                                            <div className='cvat-m44-compact-metric'>
                                                <span className='k'>Mismatch Recall</span>
                                                <span className='v'>
                                                    {me.liveMismatchRecallPct !== null ?
                                                        `${me.liveMismatchRecallPct.toFixed(1)}%` :
                                                        `${fmt(me.pilotControlledRecallPct, 1)}%`}
                                                </span>
                                            </div>
                                            <Button
                                                size='small'
                                                type='link'
                                                style={{ padding: 0 }}
                                                onClick={() => setViewMode('report')}
                                            >
                                                Chi tiết →
                                            </Button>
                                        </div>

                                        <div className='cvat-m44-frames-bar'>
                                            {fullTaskReport.frames.map((fr) => {
                                                let stateCls = '';
                                                let summaryTxt = '—';
                                                if (fr.hasReference) {
                                                    if (fr.needsFixCount > 0) {
                                                        stateCls = 'is-fix';
                                                        summaryTxt = `${fr.needsFixCount} lỗi`;
                                                    } else {
                                                        stateCls = 'is-pass';
                                                        summaryTxt = `${fr.passCount}/${fr.refCarCount}`;
                                                    }
                                                }
                                                const currCls = fr.frameNumber === frameNumber ? 'is-current' : '';
                                                return (
                                                    <button
                                                        key={fr.frameNumber}
                                                        type='button'
                                                        className={`cvat-m44-frame-tab ${stateCls} ${currCls}`.trim()}
                                                        onClick={() => {
                                                            if (fr.frameNumber !== frameNumber) {
                                                                dispatch(changeFrameAsync(fr.frameNumber) as any);
                                                            }
                                                        }}
                                                    >
                                                        {`#${fr.frameNumber}·${fr.frameStem || '—'} [${summaryTxt}]`}
                                                    </button>
                                                );
                                            })}
                                        </div>

                                        <div className='cvat-m44-filter-row'>
                                            <Radio.Group
                                                size='small'
                                                value={tabMode}
                                                onChange={(e) => setTabMode(e.target.value as ReportTabMode)}
                                            >
                                                <Radio.Button value='needs_fix'>
                                                    {`Cần sửa (${fullTaskReport.actionRows.length})`}
                                                </Radio.Button>
                                                <Radio.Button value='current_frame'>
                                                    {`Frame #${frameNumber} (${currentFrameReport.rows.length})`}
                                                </Radio.Button>
                                                <Radio.Button value='all_task'>
                                                    {`Tất cả (${fullTaskReport.allRows.length})`}
                                                </Radio.Button>
                                            </Radio.Group>
                                        </div>

                                        {categoryBarNode}

                                        <div className='cvat-m44-data-table-wrap cvat-scrollbar'>
                                            <table>
                                                <thead>
                                                    <tr>
                                                        <th>Frame</th>
                                                        <th>Cặp đối tượng</th>
                                                        <th className='is-num'>Điểm / IoU</th>
                                                        <th>Trạng thái</th>
                                                        <th>Nguyên nhân & Định vị LiDAR</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {displayedRows.length === 0 ? (
                                                        <tr>
                                                            <td colSpan={5} style={{ textAlign: 'center', padding: 14 }}>
                                                                <Text type='secondary'>
                                                                    {tabMode === 'needs_fix' ?
                                                                        'Không còn lỗi trên các frame đã đối chiếu' :
                                                                        'Không có dữ liệu trong bộ lọc'}
                                                                </Text>
                                                            </td>
                                                        </tr>
                                                    ) : (
                                                        displayedRows.map((item, idx) => {
                                                            const rowVals = values(item.row);
                                                            const r = item.row;
                                                            const severity = getRowSeverity(r);
                                                            const isCurrentFrame = item.frameNumber === frameNumber;
                                                            const isSelected = isCurrentFrame && (
                                                                snap.selectedRowIndex === item.rowIndexInFrame || (
                                                                    snap.selectedRowIndex === -1 &&
                                                                    r.o?.clientID !== undefined &&
                                                                    r.o.clientID === activatedStateID
                                                                )
                                                            );
                                                            const rowDomId = `cvat-m44-row-${item.frameNumber}-${item.rowIndexInFrame}`;
                                                            const rowKey = `fix-${item.frameNumber}-${r.o?.id ?? 'ref'}-` +
                                                                `${r.r?.id ?? r.candidate?.id ?? idx}`;
                                                            const pairTxt = rowVals[1] !== '—' ?
                                                                `${rowVals[0]} ↔ ${rowVals[1]}` :
                                                                rowVals[0];
                                                            const scoreIouTxt = rowVals[2] !== '—' ?
                                                                `${rowVals[2]} (${rowVals[3]})` :
                                                                '—';

                                                            return (
                                                                <tr
                                                                    id={rowDomId}
                                                                    key={rowKey}
                                                                    className={isSelected ? 'is-selected' : ''}
                                                                    onClick={() => focusEnrichedRow(item)}
                                                                >
                                                                    <td className='is-mono'>
                                                                        <AimOutlined style={{ marginRight: 4, color: '#1890ff' }} />
                                                                        {`#${item.frameNumber}·${item.frameStem || '—'}`}
                                                                    </td>
                                                                    <td className='is-mono'>
                                                                        <strong>{pairTxt}</strong>
                                                                    </td>
                                                                    <td className='is-num'>{scoreIouTxt}</td>
                                                                    <td>
                                                                        <Tag
                                                                            color={getTagColor(severity)}
                                                                            className='cvat-m44-status-tag'
                                                                        >
                                                                            {rowVals[6]}
                                                                        </Tag>
                                                                    </td>
                                                                    <td className='cvat-m44-diag-cell'>
                                                                        {item.primaryErrorLabel && (
                                                                            <span className='cvat-m44-err-type-tag'>
                                                                                {item.primaryErrorLabel}
                                                                            </span>
                                                                        )}
                                                                        {item.fixReasons.join('; ') || 'Khớp ngưỡng chuẩn'}
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>
                                ) : (
                                    /* TAB 2 (FULL REPORT & COMPARISON PARAMETERS MODE) */
                                    <>
                                        {summaryOpen && (
                                            <div className='cvat-m44-report-grid'>
                                                <div className='cvat-m44-spec-box'>
                                                    <div className='cvat-m44-spec-box-header'>
                                                        <span>Bảng 1 · Phân phối Chỉ số Đo Hình học & Nhất quán</span>
                                                        <Text type='secondary' style={{ fontSize: 11, fontWeight: 400 }}>
                                                            {`${fullTaskReport.pairedCount} cặp ghép xác nhận`}
                                                        </Text>
                                                    </div>
                                                    <table className='cvat-m44-spec-table'>
                                                        <thead>
                                                            <tr>
                                                                <th>Chỉ số so sánh</th>
                                                                <th className='is-num'>Mean</th>
                                                                <th className='is-num'>Median</th>
                                                                <th className='is-num'>P90</th>
                                                                <th className='is-num'>Min – Max</th>
                                                                <th>Chuẩn nghiệm thu</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            <tr>
                                                                <td><strong>Consistency Score</strong> (0–100)</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.consistencyScoreStats.mean, 1)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.consistencyScoreStats.median, 1)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.consistencyScoreStats.p90, 1)}</td>
                                                                <td className='is-num'>{fmtRange(fullTaskReport.consistencyScoreStats, 1)}</td>
                                                                <td className='is-mono'>100×IoU ≥ 60.0</td>
                                                            </tr>
                                                            <tr>
                                                                <td><strong>IoU 2D</strong> (Chiếu 3D ↔ Mẫu 2D)</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.iou2dStats.mean, 3)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.iou2dStats.median, 3)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.iou2dStats.p90, 3)}</td>
                                                                <td className='is-num'>{fmtRange(fullTaskReport.iou2dStats, 3)}</td>
                                                                <td className='is-mono'>IoU ≥ 0.600</td>
                                                            </tr>
                                                            <tr>
                                                                <td><strong>BEV IoU 3D / Vol IoU 3D</strong></td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.bevIou3dStats.mean, 3)} / ${fmt(extendedStats.vol3d.mean, 3)}`}
                                                                </td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.bevIou3dStats.median, 3)} / ${fmt(extendedStats.vol3d.median, 3)}`}
                                                                </td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.bevIou3dStats.p90, 3)} / ${fmt(extendedStats.vol3d.p90, 3)}`}
                                                                </td>
                                                                <td className='is-num'>{fmtRange(fullTaskReport.bevIou3dStats, 3)}</td>
                                                                <td className='is-mono'>Mặt bằng / Thể tích</td>
                                                            </tr>
                                                            <tr>
                                                                <td><strong>Reprojection Error 8 đỉnh</strong> (px)</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.reproj8PtsStats.mean, 1)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.reproj8PtsStats.median, 1)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.reproj8PtsStats.p90, 1)}</td>
                                                                <td className='is-num'>{fmtRange(fullTaskReport.reproj8PtsStats, 1)}</td>
                                                                <td className='is-mono'>Sai số 8 góc chiếu</td>
                                                            </tr>
                                                            <tr>
                                                                <td><strong>Sai lệch 4 cạnh Bbox</strong> (px)</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.edge4SidesStats.mean, 1)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.edge4SidesStats.median, 1)}</td>
                                                                <td className='is-num'>{fmt(fullTaskReport.edge4SidesStats.p90, 1)}</td>
                                                                <td className='is-num'>{fmtRange(fullTaskReport.edge4SidesStats, 1)}</td>
                                                                <td className='is-mono'>TB |Δx1,y1,x2,y2|</td>
                                                            </tr>
                                                            <tr>
                                                                <td><strong>Độ lệch tâm 2D</strong> (px / % chéo)</td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.center2dPxStats.mean, 1)} / ${fmt(extendedStats.norm2dPct.mean, 1)}%`}
                                                                </td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.center2dPxStats.median, 1)} / ${fmt(extendedStats.norm2dPct.median, 1)}%`}
                                                                </td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.center2dPxStats.p90, 1)} / ${fmt(extendedStats.norm2dPct.p90, 1)}%`}
                                                                </td>
                                                                <td className='is-num'>{fmtRange(fullTaskReport.center2dPxStats, 1)}</td>
                                                                <td className='is-mono'>Norm ≤ 20.0%</td>
                                                            </tr>
                                                            <tr>
                                                                <td><strong>Lệch tâm 3D (m) / Góc Yaw (°)</strong></td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.center3dMStats.mean, 2)}m / ${fmt(extendedStats.yawDeg.mean, 1)}°`}
                                                                </td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.center3dMStats.median, 2)}m / ${fmt(extendedStats.yawDeg.median, 1)}°`}
                                                                </td>
                                                                <td className='is-num'>
                                                                    {`${fmt(fullTaskReport.center3dMStats.p90, 2)}m / ${fmt(extendedStats.yawDeg.p90, 1)}°`}
                                                                </td>
                                                                <td className='is-num'>{fmtRange(fullTaskReport.center3dMStats, 2)}</td>
                                                                <td className='is-mono'>Δ3D ≤ Gate</td>
                                                            </tr>
                                                        </tbody>
                                                    </table>
                                                </div>

                                                <div className='cvat-m44-spec-box'>
                                                    <div className='cvat-m44-spec-box-header'>
                                                        <span>Bảng 2 · Tổng hợp Kiểm định & So sánh Baseline → Pilot</span>
                                                        <Text type='secondary' style={{ fontSize: 11, fontWeight: 400 }}>
                                                            {`Frame lỗi: ${fullTaskReport.framesNeedingFix}/${fullTaskReport.framesEvaluated}`}
                                                        </Text>
                                                    </div>

                                                    <div className='cvat-m44-counts-strip'>
                                                        <div>
                                                            <span className='cvat-m44-count-k'>Cuboid / Xe mẫu</span>
                                                            <span className='cvat-m44-count-v'>
                                                                {`${fullTaskReport.totalCuboids} / ${fullTaskReport.totalRefCars}`}
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <span className='cvat-m44-count-k'>Đạt chuẩn</span>
                                                            <span className='cvat-m44-count-v is-ok'>
                                                                {`${fullTaskReport.passCount}/${fullTaskReport.totalRefCars}`}
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <span className='cvat-m44-count-k'>Lệch / Thiếu box</span>
                                                            <span
                                                                className={
                                                                    `cvat-m44-count-v ${(fullTaskReport.flaggedMisalignedCount +
                                                                        fullTaskReport.missingRefCarCount) > 0 ? 'is-err' : ''}`
                                                                }
                                                            >
                                                                {`${fullTaskReport.flaggedMisalignedCount} / ${fullTaskReport.missingRefCarCount}`}
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <span className='cvat-m44-count-k'>Mơ hồ / Dư / 180°</span>
                                                            <span className='cvat-m44-count-v'>
                                                                {`${fullTaskReport.ambiguousReviewCount} / ` +
                                                                    `${fullTaskReport.unmatchedCuboidCount} / ` +
                                                                    `${fullTaskReport.flipped180Count}`}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <table className='cvat-m44-spec-table'>
                                                        <thead>
                                                            <tr>
                                                                <th>Phương pháp đối chứng</th>
                                                                <th className='is-num'>Mismatch Recall</th>
                                                                <th className='is-num'>Precision / F1</th>
                                                                <th>Thông số đối chiếu</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            <tr>
                                                                <td>Baseline 1 · Duyệt ngẫu nhiên 10%</td>
                                                                <td className='is-num'>{`${fmt(me.baselineRandom10Pct, 1)}%`}</td>
                                                                <td className='is-num'>—</td>
                                                                <td>Kiểm mẫu thủ công 10%</td>
                                                            </tr>
                                                            <tr>
                                                                <td>Baseline 2 · Ngưỡng đơn IoU &lt; 0.50</td>
                                                                <td className='is-num'>{`${fmt(me.baselineNaiveIou50Pct, 1)}%`}</td>
                                                                <td className='is-num'>—</td>
                                                                <td>Bỏ sót lệch tâm & kích thước</td>
                                                            </tr>
                                                            <tr className='is-highlight'>
                                                                <td><strong>Pilot M44</strong> (Tập nhiễu đối chứng)</td>
                                                                <td className='is-num'>
                                                                    <strong>{`${fmt(me.pilotControlledRecallPct, 1)}%`}</strong>
                                                                </td>
                                                                <td className='is-num'>
                                                                    {pilotDelta !== null ?
                                                                        `${pilotDelta >= 0 ? '+' : ''}${pilotDelta.toFixed(1)}% vs B2` :
                                                                        '—'}
                                                                </td>
                                                                <td className='is-mono'>
                                                                    {`N=${me.controlledSampleCount} mẫu biến thể`}
                                                                </td>
                                                            </tr>
                                                            <tr className='is-active-task'>
                                                                <td><strong>Thực tế trên Task hiện tại</strong></td>
                                                                <td className='is-num'>
                                                                    <strong>
                                                                        {me.liveMismatchRecallPct !== null ?
                                                                            `${me.liveMismatchRecallPct.toFixed(1)}%` :
                                                                            '100.0% (0 lỗi 3D)'}
                                                                    </strong>
                                                                </td>
                                                                <td className='is-num'>
                                                                    {`${fmt(me.livePrecisionPct, 1)}% / ${fmt(me.liveF1Pct, 1)}%`}
                                                                </td>
                                                                <td className='is-mono'>
                                                                    {`TP=${me.tp} FP=${me.fp} FN=${me.fn} TN=${me.tn}`}
                                                                </td>
                                                            </tr>
                                                        </tbody>
                                                    </table>
                                                </div>
                                            </div>
                                        )}

                                        <div className='cvat-m44-frames-bar'>
                                            {fullTaskReport.frames.map((fr) => {
                                                let stateCls = '';
                                                let summaryTxt = 'chưa có mẫu';
                                                if (fr.hasReference) {
                                                    if (fr.needsFixCount > 0) {
                                                        stateCls = 'is-fix';
                                                        summaryTxt = `${fr.needsFixCount} lỗi`;
                                                    } else {
                                                        stateCls = 'is-pass';
                                                        summaryTxt = `${fr.passCount}/${fr.refCarCount} đạt`;
                                                    }
                                                }
                                                const currCls = fr.frameNumber === frameNumber ? 'is-current' : '';
                                                return (
                                                    <button
                                                        key={fr.frameNumber}
                                                        type='button'
                                                        className={`cvat-m44-frame-tab ${stateCls} ${currCls}`.trim()}
                                                        onClick={() => {
                                                            if (fr.frameNumber !== frameNumber) {
                                                                dispatch(changeFrameAsync(fr.frameNumber) as any);
                                                            }
                                                        }}
                                                    >
                                                        {`#${fr.frameNumber}·${fr.frameStem || '—'} [${summaryTxt}]`}
                                                    </button>
                                                );
                                            })}
                                        </div>

                                        {showCameraPreview && (
                                            <div className='cvat-m44-camera-box'>
                                                <canvas ref={previewCanvasRef} />
                                                <div className='cvat-m44-camera-caption'>
                                                    <span>
                                                        <strong style={{ color: '#d46b08', marginRight: 12 }}>
                                                            ━ Cuboid CVAT chiếu 2D
                                                        </strong>
                                                        <strong style={{ color: '#389e0d' }}>
                                                            ┄ Bbox Car mẫu (label_2)
                                                        </strong>
                                                    </span>
                                                    <span style={{ fontFamily: 'Consolas, monospace' }}>
                                                        {`Frame #${frameNumber} (${frameStem || '—'}) · ` +
                                                            `${resolvedFrame.imageWidth}×${resolvedFrame.imageHeight} px`}
                                                    </span>
                                                </div>
                                            </div>
                                        )}

                                        {activeEnrichedRow && (() => {
                                            const r = activeEnrichedRow.row;
                                            const o = r.o;
                                            const ref = r.r || r.candidate;
                                            const cBox = o ?
                                                `[${o.box.map((v) => v.toFixed(1)).join(', ')}]` :
                                                '—';
                                            const rBox = ref ?
                                                `[${ref.box.map((v) => v.toFixed(1)).join(', ')}]` :
                                                '—';
                                            const cDims = o ?
                                                `${o.rawPoints[6].toFixed(2)}×${o.rawPoints[7].toFixed(2)}×${o.rawPoints[8].toFixed(2)}m` :
                                                '—';
                                            const rDims = (ref && ref.width !== undefined && ref.height !== undefined) ?
                                                `${ref.length.toFixed(2)}×${ref.width.toFixed(2)}×${ref.height.toFixed(2)}m` :
                                                '—';
                                            const dDims = activeEnrichedRow.dimDiffM ?
                                                `Δ(${activeEnrichedRow.dimDiffM.map((d) => (d >= 0 ? `+${d.toFixed(2)}` : d.toFixed(2))).join(', ')}m)` :
                                                '';
                                            return (
                                                <div className='cvat-m44-pair-inspector'>
                                                    <div className='cvat-m44-pair-col'>
                                                        <span className='cvat-m44-pair-col-title'>
                                                            Đối chiếu Cặp Đang Chọn & Xếp hạng Ghép
                                                        </span>
                                                        <span className='cvat-m44-pair-col-line'>
                                                            {`CVAT: ${o?.id ?? '—'} (${o?.labelName ?? '—'}) ↔ Mẫu: ${ref?.id ?? '—'}`}
                                                        </span>
                                                        <span className='cvat-m44-pair-col-line'>
                                                            {`Rank ghép: ${fmt(r.rank, 3)} · Consistency: ${fmt(r.score, 1)}/100 · ${r.status}`}
                                                        </span>
                                                    </div>

                                                    <div className='cvat-m44-pair-col'>
                                                        <span className='cvat-m44-pair-col-title'>
                                                            So sánh Hình chiếu 2D (CVAT vs Mẫu label_2)
                                                        </span>
                                                        <span className='cvat-m44-pair-col-line'>
                                                            {`Bbox: ${cBox} vs ${rBox}` +
                                                                (activeEnrichedRow.areaRatio2d !== null ?
                                                                    ` (DT ${(activeEnrichedRow.areaRatio2d * 100).toFixed(0)}% mẫu)` :
                                                                    '')}
                                                        </span>
                                                        <span className='cvat-m44-pair-col-line'>
                                                            {`IoU=${fmt(r.iou, 3)} · 8đ TB/Max=${fmt(activeEnrichedRow.reprojError8PtsPx, 1)}/` +
                                                                `${fmt(activeEnrichedRow.reprojMaxCornerPx, 1)}px · ` +
                                                                `4cạnh=${fmt(activeEnrichedRow.edgeErrorPx, 1)}px · ` +
                                                                `ΔTâm=${fmt(r.px, 1)}px (${r.norm !== undefined ? `${(r.norm * 100).toFixed(1)}%` : '—'})`}
                                                        </span>
                                                    </div>

                                                    <div className='cvat-m44-pair-col'>
                                                        <span className='cvat-m44-pair-col-title'>
                                                            So sánh Hình học 3D (Kích thước, Tâm, Hướng)
                                                        </span>
                                                        <span className='cvat-m44-pair-col-line'>
                                                            {`L×W×H: ${cDims} vs ${rDims} ${dDims}`}
                                                        </span>
                                                        <span className='cvat-m44-pair-col-line'>
                                                            {`Δ3D=${fmt(r.m, 2)}m / Gate ${fmt(r.gate, 2)}m · ` +
                                                                `BEV=${fmt(activeEnrichedRow.bevIou3d, 3)} · ` +
                                                                `Vol3D=${fmt(activeEnrichedRow.iou3d, 3)} · ` +
                                                                `ΔYaw=${fmt(activeEnrichedRow.yawErrorDeg, 1)}°`}
                                                        </span>
                                                    </div>
                                                </div>
                                            );
                                        })()}

                                        <div className='cvat-m44-filter-row'>
                                            <Radio.Group
                                                size='small'
                                                value={tabMode}
                                                onChange={(e) => setTabMode(e.target.value as ReportTabMode)}
                                            >
                                                <Radio.Button value='needs_fix'>
                                                    {`Cần sửa (${fullTaskReport.actionRows.length})`}
                                                </Radio.Button>
                                                <Radio.Button value='all_task'>
                                                    {`Toàn bộ Task (${fullTaskReport.allRows.length})`}
                                                </Radio.Button>
                                                <Radio.Button value='current_frame'>
                                                    {`Frame #${frameNumber} (${currentFrameReport.rows.length})`}
                                                </Radio.Button>
                                            </Radio.Group>

                                            <Text type='secondary' style={{ fontSize: 11.5 }}>
                                                Nhấp vào dòng bất kỳ (kể cả xe thiếu cuboid) để định vị trực tiếp trên LiDAR 3D
                                            </Text>
                                        </div>

                                        {categoryBarNode}

                                        <div className='cvat-m44-data-table-wrap cvat-scrollbar'>
                                            <table>
                                                <thead>
                                                    <tr>
                                                        <th>Frame</th>
                                                        <th>Cuboid</th>
                                                        <th>Mẫu</th>
                                                        <th className='is-num' title='Điểm xếp hạng ghép cặp = 0.75×max(0, 1 - m/gate) + 0.25×IoU'>
                                                            Rank
                                                        </th>
                                                        <th className='is-num' title='Consistency Score = 100 × IoU 2D'>
                                                            Điểm
                                                        </th>
                                                        <th className='is-num' title='IoU 2D giữa Bbox chiếu 3D và Bbox mẫu (Ngưỡng ≥ 0.600)'>
                                                            IoU 2D
                                                        </th>
                                                        <th className='is-num' title='IoU mặt bằng 3D có hướng (BEV) / IoU thể tích 3D'>
                                                            BEV / 3D IoU
                                                        </th>
                                                        <th className='is-num' title='Sai số chiếu lại 8 đỉnh: Trung bình / Đỉnh lệch lớn nhất (px)'>
                                                            8 đỉnh TB/Max
                                                        </th>
                                                        <th className='is-num' title='Sai lệch trung bình 4 biên Bbox 2D (px)'>
                                                            4 cạnh
                                                        </th>
                                                        <th className='is-num' title='Độ lệch tâm 2D (px) và tỷ lệ % so với đường chéo Bbox mẫu (Ngưỡng ≤ 20.0%)'>
                                                            ΔTâm 2D (px / %)
                                                        </th>
                                                        <th className='is-num' title='Khoảng cách tâm 3D (m) so với bán kính cổng ghép Gate = max(1.5, 0.65×L)'>
                                                            Δ3D / Gate (m)
                                                        </th>
                                                        <th className='is-num' title='So sánh kích thước L×W×H (m): Cuboid CVAT / Xe mẫu KITTI'>
                                                            L×W×H (CVAT / Mẫu)
                                                        </th>
                                                        <th className='is-num' title='Tỷ lệ diện tích Bbox chiếu 3D / Bbox 2D mẫu (>122%: Quá rộng, <80%: Quá xiết)'>
                                                            DT 2D (%)
                                                        </th>
                                                        <th className='is-num' title='Độ lệch góc hướng đầu xe Yaw (°)'>
                                                            ΔYaw
                                                        </th>
                                                        <th>Trạng thái</th>
                                                        <th>Phân loại & Chẩn đoán kỹ thuật</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {displayedRows.length === 0 ? (
                                                        <tr>
                                                            <td colSpan={16} style={{ textAlign: 'center', padding: 14 }}>
                                                                <Text type='secondary'>
                                                                    {tabMode === 'needs_fix' ?
                                                                        'Không có đối tượng vi phạm ngưỡng kiểm định trên các frame đã quét' :
                                                                        'Không có dữ liệu trong bộ lọc hiện tại'}
                                                                </Text>
                                                            </td>
                                                        </tr>
                                                    ) : (
                                                        displayedRows.map((item, idx) => {
                                                            const rowVals = values(item.row);
                                                            const r = item.row;
                                                            const severity = getRowSeverity(r);
                                                            const isCurrentFrame = item.frameNumber === frameNumber;
                                                            const isSelected = isCurrentFrame && (
                                                                snap.selectedRowIndex === item.rowIndexInFrame || (
                                                                    snap.selectedRowIndex === -1 &&
                                                                    r.o?.clientID !== undefined &&
                                                                    r.o.clientID === activatedStateID
                                                                )
                                                            );
                                                            const rowDomId = `cvat-m44-row-${item.frameNumber}-${item.rowIndexInFrame}`;
                                                            const rowKey = `rep-${item.frameNumber}-${r.o?.id ?? 'ref'}-` +
                                                                `${r.r?.id ?? r.candidate?.id ?? idx}`;

                                                            const bevVolTxt = (item.bevIou3d !== null || item.iou3d !== null) ?
                                                                `${fmt(item.bevIou3d, 2)} / ${fmt(item.iou3d, 2)}` :
                                                                '—';
                                                            const reprojTxt = item.reprojError8PtsPx !== null ?
                                                                `${fmt(item.reprojError8PtsPx, 1)} / ${fmt(item.reprojMaxCornerPx, 1)}` :
                                                                '—';
                                                            const center2dTxt = r.px !== undefined ?
                                                                `${r.px.toFixed(1)} (${r.norm !== undefined ? `${(r.norm * 100).toFixed(1)}%` : '—'})` :
                                                                '—';
                                                            const center3dTxt = r.m !== undefined ?
                                                                `${r.m.toFixed(2)} / ${r.gate !== undefined ? r.gate.toFixed(2) : '—'}` :
                                                                '—';

                                                            return (
                                                                <tr
                                                                    id={rowDomId}
                                                                    key={rowKey}
                                                                    className={isSelected ? 'is-selected' : ''}
                                                                    onClick={() => focusEnrichedRow(item)}
                                                                >
                                                                    <td className='is-mono'>
                                                                        <AimOutlined style={{ marginRight: 4, color: '#1890ff' }} />
                                                                        {`#${item.frameNumber}·${item.frameStem || '—'}`}
                                                                    </td>
                                                                    <td><strong>{rowVals[0]}</strong></td>
                                                                    <td className='is-mono'>{rowVals[1]}</td>
                                                                    <td className='is-num'>{fmt(r.rank, 3)}</td>
                                                                    <td className='is-num'><strong>{rowVals[2]}</strong></td>
                                                                    <td className='is-num'>{rowVals[3]}</td>
                                                                    <td className='is-num'>{bevVolTxt}</td>
                                                                    <td className='is-num'>{reprojTxt}</td>
                                                                    <td className='is-num'>{fmt(item.edgeErrorPx, 1)}</td>
                                                                    <td className='is-num'>{center2dTxt}</td>
                                                                    <td className='is-num'>{center3dTxt}</td>
                                                                    <td className='is-num'>{formatDimsComparison(item)}</td>
                                                                    <td className='is-num'>
                                                                        {item.areaRatio2d !== null ?
                                                                            `${(item.areaRatio2d * 100).toFixed(0)}%` :
                                                                            '—'}
                                                                    </td>
                                                                    <td className='is-num'>
                                                                        {item.yawErrorDeg !== null ? `${item.yawErrorDeg.toFixed(1)}°` : '—'}
                                                                    </td>
                                                                    <td>
                                                                        <Tag
                                                                            color={getTagColor(severity)}
                                                                            className='cvat-m44-status-tag'
                                                                        >
                                                                            {rowVals[6]}
                                                                        </Tag>
                                                                    </td>
                                                                    <td className='cvat-m44-diag-cell'>
                                                                        {item.primaryErrorLabel && (
                                                                            <span className='cvat-m44-err-type-tag'>
                                                                                {item.primaryErrorLabel}
                                                                            </span>
                                                                        )}
                                                                        {item.fixReasons.join('; ') || '—'}
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>
                                )}
                            </>
                        ) : (
                            <div className='cvat-m44-empty-state'>
                                <div className='cvat-m44-quickstart-card'>
                                    <div className='cvat-m44-quickstart-title'>
                                        Kiểm tra nhanh nhất quán 2D–3D với M44 (T052)
                                    </div>
                                    <ol className='cvat-m44-quickstart-steps'>
                                        <li>
                                            Bấm <strong>Nạp mẫu KITTI có sẵn</strong> bên dưới (hoặc tự chọn tệp <code>.zip / .txt</code> / <code>Thư mục</code>).
                                        </li>
                                        <li>
                                            Hệ thống tự đối chiếu toàn bộ frame, đánh dấu hộp lệch &amp; vẽ khung đối chiếu trực tiếp lên ảnh Camera 2D.
                                        </li>
                                        <li>
                                            Nhấp vào dòng cảnh báo bất kỳ để nhảy thẳng tới hộp lỗi trên LiDAR, kéo chỉnh xem <strong>Live HUD</strong> đổi từ Đỏ → Xanh lá.
                                        </li>
                                    </ol>
                                    <div className='cvat-m44-quickstart-actions'>
                                        <Button
                                            type='primary'
                                            icon={<ThunderboltOutlined />}
                                            loading={loadingDemo}
                                            onClick={handleLoadBundledDemo}
                                        >
                                            Nạp mẫu KITTI có sẵn (1 chạm)
                                        </Button>
                                        <Button
                                            icon={<UploadOutlined />}
                                            onClick={() => refLabelInputRef.current?.click()}
                                        >
                                            Tải lên .zip / .txt riêng
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}

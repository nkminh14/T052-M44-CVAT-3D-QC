// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import './live-gt-overlay.scss';
import React, {
    useCallback, useEffect, useMemo, useState,
} from 'react';
import { useSelector } from 'react-redux';
import {
    BgColorsOutlined,
    EyeInvisibleOutlined,
    EyeOutlined,
} from '@ant-design/icons';

import CVATTooltip from 'components/common/cvat-tooltip';
import { Canvas } from 'cvat-canvas-wrapper';
import { Canvas3d } from 'cvat-canvas3d-wrapper';
import {
    DimensionType,
    Job,
    JobType,
    Label,
    ObjectState,
} from 'cvat-core-wrapper';
import { CombinedState } from 'reducers';
import {
    evaluateLiveGTFrame,
    LIVE_GT_COLORS,
    LiveGTDrawPreview,
    LiveGTOverride,
} from 'utils/live-gt-compare';
import { m44Store, useM44StoreSnapshot } from 'utils/m44-store';
import { shallowEqual } from 'utils/redux';

const SVG_NS = 'http://www.w3.org/2000/svg';
const REF_GROUP_ID = 'cvat_live_gt_ref_group';

export default function LiveGTOverlay(): JSX.Element | null {
    const m44Snap = useM44StoreSnapshot();

    const {
        jobInstance,
        groundTruthInstance,
        annotations,
        groundTruthStates,
        activatedStateID,
        canvasInstance,
        canvasReady,
        frameNumber,
        activeLabelID,
        activeShapeType,
        labels,
    } = useSelector((state: CombinedState) => ({
        jobInstance: state.annotation.job.instance as Job | null,
        groundTruthInstance: state.annotation.job.groundTruthInfo.groundTruthInstance as Job | null,
        annotations: state.annotation.annotations.states as ObjectState[],
        groundTruthStates: (state.annotation.annotations.groundTruthStates || []) as ObjectState[],
        activatedStateID: state.annotation.annotations.activatedStateID,
        canvasInstance: state.annotation.canvas.instance as Canvas | Canvas3d | null,
        canvasReady: state.annotation.canvas.ready,
        frameNumber: state.annotation.player.frame.number,
        activeLabelID: state.annotation.drawing.activeLabelID,
        activeShapeType: state.annotation.drawing.activeShapeType,
        labels: state.annotation.job.labels as Label[],
    }), shallowEqual);

    const is3D = jobInstance?.dimension === DimensionType.DIMENSION_3D;
    const is2D = jobInstance?.dimension === DimensionType.DIMENSION_2D;
    const isGtJobItself = jobInstance?.type === JobType.GROUND_TRUTH;

    const [colorBordersEnabled, setColorBordersEnabled] = useState<boolean>(true);
    const [showRefOutlines, setShowRefOutlines] = useState<boolean>(true);
    const [threshold2D, setThreshold2D] = useState<number>(0.70);
    const [threshold3D, setThreshold3D] = useState<number>(0.50);

    const [live2DOverride, setLive2DOverride] = useState<LiveGTOverride | null>(null);
    const [draw2DPreview, setDraw2DPreview] = useState<LiveGTDrawPreview | null>(null);
    const [viewportTick, setViewportTick] = useState<number>(0);

    const activeLabelName = useMemo(() => {
        if (activeLabelID === null) return '';
        return labels.find((l) => l.id === activeLabelID)?.name || '';
    }, [labels, activeLabelID]);

    // Reset live drag/draw overrides on frame change
    useEffect(() => {
        setLive2DOverride(null);
        setDraw2DPreview(null);
    }, [frameNumber, annotations]);

    // Subscribe to 2D Canvas live drag/resize/draw & pan/zoom events
    useEffect(() => {
        if (!is2D || !canvasInstance || !canvasReady || isGtJobItself) return undefined;
        const wrapper = (canvasInstance as Canvas).html();
        if (!wrapper) return undefined;

        const onLiveUpdate = (evt: Event): void => {
            const custom = evt as CustomEvent<LiveGTOverride | null>;
            if (custom.detail && Array.isArray(custom.detail.points)) {
                setLive2DOverride(custom.detail);
            } else {
                setLive2DOverride(null);
            }
        };

        const onDrawPreview = (evt: Event): void => {
            const custom = evt as CustomEvent<{
                shapeType: string;
                points: number[];
                redraw?: number | null;
            } | null>;
            if (custom.detail && Array.isArray(custom.detail.points)) {
                setDraw2DPreview({
                    shapeType: custom.detail.shapeType,
                    points: custom.detail.points,
                    redraw: custom.detail.redraw ?? null,
                    labelID: activeLabelID,
                    labelName: activeLabelName,
                });
            } else {
                setDraw2DPreview(null);
            }
        };

        const onCanceled = (): void => {
            setLive2DOverride(null);
            setDraw2DPreview(null);
        };

        const bumpViewport = (): void => {
            setViewportTick((v) => (v + 1) % 100000);
        };

        wrapper.addEventListener('canvas.liveupdate', onLiveUpdate);
        wrapper.addEventListener('canvas.drawpreview', onDrawPreview);
        wrapper.addEventListener('canvas.canceled', onCanceled);
        wrapper.addEventListener('canvas.zoom', bumpViewport);
        wrapper.addEventListener('canvas.moved', bumpViewport);
        wrapper.addEventListener('wheel', bumpViewport, { passive: true });

        return () => {
            wrapper.removeEventListener('canvas.liveupdate', onLiveUpdate);
            wrapper.removeEventListener('canvas.drawpreview', onDrawPreview);
            wrapper.removeEventListener('canvas.canceled', onCanceled);
            wrapper.removeEventListener('canvas.zoom', bumpViewport);
            wrapper.removeEventListener('canvas.moved', bumpViewport);
            wrapper.removeEventListener('wheel', bumpViewport);
        };
    }, [is2D, canvasInstance, canvasReady, isGtJobItself, activeLabelID, activeLabelName]);

    const effectiveLiveOverride = useMemo((): LiveGTOverride | null => {
        if (is3D) {
            return m44Snap.livePointsOverride ? {
                clientID: m44Snap.livePointsOverride.clientID,
                shapeType: 'cuboid',
                points: m44Snap.livePointsOverride.points,
            } : null;
        }
        return live2DOverride;
    }, [is3D, m44Snap.livePointsOverride, live2DOverride]);

    const effectiveDrawPreview = useMemo((): LiveGTDrawPreview | null => {
        if (is3D) {
            return m44Snap.drawPreviewPoints ? {
                shapeType: activeShapeType || 'cuboid',
                points: m44Snap.drawPreviewPoints,
                labelID: activeLabelID,
                labelName: activeLabelName,
            } : null;
        }
        return draw2DPreview;
    }, [is3D, m44Snap.drawPreviewPoints, activeShapeType, activeLabelID, activeLabelName, draw2DPreview]);

    const passThreshold = is3D ? threshold3D : threshold2D;

    const comparison = useMemo(() => {
        if (!jobInstance || isGtJobItself || (!is2D && !is3D)) {
            return null;
        }
        return evaluateLiveGTFrame({
            dimension: is3D ? '3d' : '2d',
            userStates: annotations,
            gtStates: groundTruthStates,
            liveOverride: effectiveLiveOverride,
            drawPreview: effectiveDrawPreview,
            passThreshold,
        });
    }, [
        jobInstance,
        isGtJobItself,
        is2D,
        is3D,
        annotations,
        groundTruthStates,
        effectiveLiveOverride,
        effectiveDrawPreview,
        passThreshold,
    ]);

    // Apply direct 2D SVG shape border coloring (`data-gt-status`) & dashed GT reference shapes
    useEffect(() => {
        if (!is2D || !canvasInstance || !canvasReady || isGtJobItself) return undefined;
        const wrapper = (canvasInstance as Canvas).html();
        const contentSvg = wrapper?.querySelector('#cvat_canvas_content') as SVGSVGElement | null;
        const textSvg = wrapper?.querySelector('#cvat_canvas_text_content') as SVGSVGElement | null;
        if (!contentSvg) return undefined;

        const prevTagged = contentSvg.querySelectorAll('[data-gt-status]');
        prevTagged.forEach((el) => el.removeAttribute('data-gt-status'));

        if (colorBordersEnabled && comparison?.hasGroundTruth) {
            Object.entries(comparison.byClientID).forEach(([idStr, ev]) => {
                const shapeEl = contentSvg.querySelector(`#cvat_canvas_shape_${idStr}`);
                if (shapeEl) {
                    shapeEl.setAttribute('data-gt-status', ev.status);
                }
            });

            if (comparison.previewEvaluation) {
                const drawingEl = contentSvg.querySelector('.cvat_canvas_shape_drawing');
                if (drawingEl) {
                    drawingEl.setAttribute('data-gt-status', comparison.previewEvaluation.status);
                }
            }
        }

        // Render dashed Ground Truth reference outlines in #cvat_canvas_text_content
        if (textSvg) {
            const oldGroup = textSvg.querySelector(`#${REF_GROUP_ID}`);
            if (oldGroup) oldGroup.remove();

            if (showRefOutlines && groundTruthStates.length > 0) {
                const geom = (canvasInstance as Canvas).geometry;
                const offset = geom?.offset ?? 0;
                const scale = Math.max(0.05, geom?.scale ?? 1);
                const strokeW = 1.8 / scale;
                const dash = `${6 / scale} ${4 / scale}`;
                const missingIds = new Set<number>(comparison?.missingRefs.map((m) => m.gtClientID) || []);

                const group = document.createElementNS(SVG_NS, 'g');
                group.setAttribute('id', REF_GROUP_ID);
                group.style.pointerEvents = 'none';

                groundTruthStates.forEach((gt) => {
                    if (gt.outside || !Array.isArray(gt.points) || gt.points.length < 2) return;
                    const isMissing = gt.clientID !== null && missingIds.has(gt.clientID);
                    const strokeColor = isMissing ? '#ff7875' : '#00e5ff';
                    const sType = gt.shapeType;
                    const pts = gt.points;

                    let el: SVGElement | null = null;
                    if (sType === 'rectangle' && pts.length >= 4) {
                        const x = Math.min(pts[0], pts[2]) + offset;
                        const y = Math.min(pts[1], pts[3]) + offset;
                        const w = Math.abs(pts[2] - pts[0]);
                        const h = Math.abs(pts[3] - pts[1]);
                        const rect = document.createElementNS(SVG_NS, 'rect');
                        rect.setAttribute('x', `${x}`);
                        rect.setAttribute('y', `${y}`);
                        rect.setAttribute('width', `${w}`);
                        rect.setAttribute('height', `${h}`);
                        if (gt.rotation) {
                            rect.setAttribute(
                                'transform',
                                `rotate(${gt.rotation} ${x + w / 2} ${y + h / 2})`,
                            );
                        }
                        el = rect;
                    } else if (sType === 'ellipse' && pts.length >= 4) {
                        const [cx, cy, rightX, topY] = pts;
                        const ellipse = document.createElementNS(SVG_NS, 'ellipse');
                        ellipse.setAttribute('cx', `${cx + offset}`);
                        ellipse.setAttribute('cy', `${cy + offset}`);
                        ellipse.setAttribute('rx', `${Math.abs(rightX - cx)}`);
                        ellipse.setAttribute('ry', `${Math.abs(cy - topY)}`);
                        if (gt.rotation) {
                            ellipse.setAttribute(
                                'transform',
                                `rotate(${gt.rotation} ${cx + offset} ${cy + offset})`,
                            );
                        }
                        el = ellipse;
                    } else if ((sType === 'polygon' || sType === 'polyline' || sType === 'cuboid') && pts.length >= 4) {
                        const tag = sType === 'polyline' ? 'polyline' : 'polygon';
                        const poly = document.createElementNS(SVG_NS, tag);
                        const pairs: string[] = [];
                        for (let i = 0; i + 1 < pts.length; i += 2) {
                            pairs.push(`${pts[i] + offset},${pts[i + 1] + offset}`);
                        }
                        poly.setAttribute('points', pairs.join(' '));
                        el = poly;
                    } else if (sType === 'points') {
                        const ptGroup = document.createElementNS(SVG_NS, 'g');
                        for (let i = 0; i + 1 < pts.length; i += 2) {
                            const c = document.createElementNS(SVG_NS, 'circle');
                            c.setAttribute('cx', `${pts[i] + offset}`);
                            c.setAttribute('cy', `${pts[i + 1] + offset}`);
                            c.setAttribute('r', `${4.5 / scale}`);
                            c.setAttribute('fill', 'none');
                            c.setAttribute('stroke', strokeColor);
                            c.setAttribute('stroke-width', `${strokeW}`);
                            ptGroup.appendChild(c);
                        }
                        group.appendChild(ptGroup);
                    }

                    if (el) {
                        el.setAttribute('fill', 'none');
                        el.setAttribute('stroke', strokeColor);
                        el.setAttribute('stroke-width', `${strokeW}`);
                        el.setAttribute('stroke-dasharray', dash);
                        el.setAttribute('opacity', isMissing ? '0.95' : '0.78');
                        group.appendChild(el);
                    }
                });

                textSvg.appendChild(group);
            }
        }

        return () => {
            contentSvg.querySelectorAll('[data-gt-status]').forEach((el) => el.removeAttribute('data-gt-status'));
            textSvg?.querySelector(`#${REF_GROUP_ID}`)?.remove();
        };
    }, [
        is2D,
        canvasInstance,
        canvasReady,
        isGtJobItself,
        comparison,
        colorBordersEnabled,
        showRefOutlines,
        groundTruthStates,
        viewportTick,
    ]);

    // Apply direct 3D Cuboid wireframe/border status coloring & 3D dashed GT reference cuboids
    useEffect(() => {
        if (!is3D || !canvasInstance || !canvasReady || isGtJobItself) return undefined;
        const c3d = canvasInstance as Canvas3d;

        if (!colorBordersEnabled) {
            c3d.setObjectsStatusColors({}, null);
        } else if (comparison?.hasGroundTruth) {
            c3d.setObjectsStatusColors(
                comparison.statusColorsByClientID,
                comparison.previewEvaluation?.color ?? null,
            );
        } else if (m44Snap.hasRunCheck || m44Snap.indexedFrameCount.labels > 0) {
            const overlay = m44Store.getOverlayState();
            const m44Colors: Record<number, string> = {};
            if (overlay.frameNumber === frameNumber) {
                overlay.results.forEach((r) => {
                    const cid = r.o?.clientID;
                    if (cid !== undefined) {
                        if (r.pass) {
                            m44Colors[cid] = LIVE_GT_COLORS.pass;
                        } else if (r.status === 'Cảnh báo lệch') {
                            m44Colors[cid] = LIVE_GT_COLORS.fail;
                        } else {
                            m44Colors[cid] = LIVE_GT_COLORS.warn;
                        }
                    }
                });
            }
            c3d.setObjectsStatusColors(m44Colors, null);
        } else {
            c3d.setObjectsStatusColors({}, null);
        }

        if (showRefOutlines && groundTruthStates.length > 0) {
            const missingSet = new Set<number>(comparison?.missingRefs.map((m) => m.gtClientID) || []);
            const refBoxes = groundTruthStates
                .filter((s) => !s.outside && s.shapeType === 'cuboid' && Array.isArray(s.points) && s.points.length >= 9)
                .map((s, idx) => ({
                    id: `GT_${s.clientID ?? idx}`,
                    points: s.points as number[],
                    color: s.clientID !== null && missingSet.has(s.clientID) ? '#ff7875' : '#00e5ff',
                }));
            c3d.setReferenceCuboids(refBoxes);
        } else {
            c3d.setReferenceCuboids([]);
        }

        return () => {
            c3d.setObjectsStatusColors({}, null);
            c3d.setReferenceCuboids([]);
        };
    }, [
        is3D,
        canvasInstance,
        canvasReady,
        isGtJobItself,
        comparison,
        colorBordersEnabled,
        showRefOutlines,
        groundTruthStates,
        frameNumber,
        m44Snap.hasRunCheck,
        m44Snap.indexedFrameCount.labels,
        m44Snap.datasetRevision,
    ]);

    const compute2DFloatingAnchor = useCallback((): {
        left: number;
        top: number;
        status: 'pass' | 'warn' | 'fail';
        text: string;
    } | null => {
        if (!is2D || !canvasInstance || !canvasReady || !comparison?.hasGroundTruth) return null;
        const wrapper = (canvasInstance as Canvas).html();
        const contentSvg = wrapper?.querySelector('#cvat_canvas_content');
        if (!contentSvg) return null;

        if (comparison.previewEvaluation) {
            const drawEl = contentSvg.querySelector('.cvat_canvas_shape_drawing');
            const rect = drawEl?.getBoundingClientRect();
            if (rect && (rect.width > 1 || rect.height > 1)) {
                return {
                    left: Math.min(window.innerWidth - 280, Math.max(12, rect.left)),
                    top: Math.max(88, rect.top - 30),
                    status: comparison.previewEvaluation.status,
                    text: comparison.previewEvaluation.badgeText,
                };
            }
        }

        const targetClientID = live2DOverride?.clientID ?? activatedStateID;
        if (targetClientID === null || targetClientID === undefined) return null;
        const ev = comparison.byClientID[targetClientID];
        if (!ev) return null;

        const shapeEl = contentSvg.querySelector(`#cvat_canvas_shape_${targetClientID}`);
        const rect = shapeEl?.getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) return null;

        return {
            left: Math.min(window.innerWidth - 280, Math.max(12, rect.left)),
            top: Math.max(88, rect.top - 30),
            status: ev.status,
            text: `#${targetClientID} · ${ev.badgeText}`,
        };
    }, [
        is2D,
        canvasInstance,
        canvasReady,
        comparison,
        live2DOverride,
        activatedStateID,
        viewportTick,
    ]);

    if (!jobInstance || isGtJobItself || (!groundTruthInstance && !groundTruthStates.length)) {
        return null;
    }

    const floating2D = compute2DFloatingAnchor();

    const active3DBanner = ((): { status: 'pass' | 'warn' | 'fail'; text: string } | null => {
        if (!is3D || !comparison?.hasGroundTruth) return null;
        if (comparison.previewEvaluation) {
            return {
                status: comparison.previewEvaluation.status,
                text: `Đang đặt hộp (${activeLabelName || 'Cuboid'}) · ${comparison.previewEvaluation.badgeText}`,
            };
        }
        const targetId = m44Snap.livePointsOverride?.clientID ?? activatedStateID;
        if (targetId === null || targetId === undefined) return null;
        const ev = comparison.byClientID[targetId];
        if (!ev) return null;
        return {
            status: ev.status,
            text: `#${targetId} (${ev.labelName}) · ${ev.badgeText}`,
        };
    })();

    const totalGt = comparison?.totalGtCount ?? 0;
    const passCount = comparison?.passCount ?? 0;
    const warnCount = comparison?.warnCount ?? 0;
    const failCount = comparison?.failCount ?? 0;
    const missingCount = comparison?.missingCount ?? 0;
    const meanScore = comparison?.meanScore100 ?? null;

    return (
        <>
            <div className='cvat-live-gt-bar'>
                <span className='cvat-live-gt-bar-title'>Label mẫu:</span>
                {totalGt > 0 ? (
                    <>
                        <span className={`cvat-live-gt-chip ${passCount === totalGt && failCount === 0 ? 'is-pass' : 'is-score'}`}>
                            Đạt {passCount}/{totalGt}
                        </span>
                        {warnCount > 0 && (
                            <span className='cvat-live-gt-chip is-warn'>
                                Chỉnh {warnCount}
                            </span>
                        )}
                        {(failCount > 0 || missingCount > 0) && (
                            <span className='cvat-live-gt-chip is-fail'>
                                {failCount > 0 ? `Lệch ${failCount}` : ''}
                                {failCount > 0 && missingCount > 0 ? ' · ' : ''}
                                {missingCount > 0 ? `Thiếu ${missingCount}` : ''}
                            </span>
                        )}
                        {meanScore !== null && (
                            <span className='cvat-live-gt-chip is-score'>
                                {is3D ? '3D IoU TB' : 'IoU TB'} {meanScore.toFixed(1)}%
                            </span>
                        )}
                    </>
                ) : (
                    <span className='cvat-live-gt-chip is-score'>
                        Frame này không có đối tượng mẫu
                    </span>
                )}

                <CVATTooltip title='Tô màu trực tiếp viền hộp Đạt (Xanh) / Cần chỉnh (Vàng) / Lệch (Đỏ) ngay khi thao tác'>
                    <button
                        type='button'
                        className={`cvat-live-gt-toggle ${colorBordersEnabled ? 'is-active' : ''}`}
                        onClick={() => setColorBordersEnabled((v) => !v)}
                    >
                        <BgColorsOutlined />
                        <span>Viền Đạt/Lệch</span>
                    </button>
                </CVATTooltip>

                <CVATTooltip title='Hiện/ẩn khung dây nét đứt của bộ Label mẫu trên màn hình gán nhãn'>
                    <button
                        type='button'
                        className={`cvat-live-gt-toggle ${showRefOutlines ? 'is-active' : ''}`}
                        onClick={() => setShowRefOutlines((v) => !v)}
                    >
                        {showRefOutlines ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                        <span>Khung mẫu</span>
                    </button>
                </CVATTooltip>

                <CVATTooltip title='Ngưỡng IoU tối thiểu để tính là Đạt (Xanh lá)'>
                    <select
                        className='cvat-live-gt-threshold-select'
                        value={passThreshold}
                        onChange={(e) => {
                            const val = Number(e.target.value);
                            if (is3D) setThreshold3D(val);
                            else setThreshold2D(val);
                        }}
                    >
                        {is3D ? (
                            <>
                                <option value={0.35}>Ngưỡng 35%</option>
                                <option value={0.50}>Ngưỡng 50%</option>
                                <option value={0.60}>Ngưỡng 60%</option>
                                <option value={0.70}>Ngưỡng 70%</option>
                            </>
                        ) : (
                            <>
                                <option value={0.50}>Ngưỡng 50%</option>
                                <option value={0.60}>Ngưỡng 60%</option>
                                <option value={0.70}>Ngưỡng 70%</option>
                                <option value={0.80}>Ngưỡng 80%</option>
                                <option value={0.85}>Ngưỡng 85%</option>
                            </>
                        )}
                    </select>
                </CVATTooltip>
            </div>

            {floating2D && (
                <div
                    className={`cvat-live-gt-floating-tag is-${floating2D.status}`}
                    style={{ left: `${floating2D.left}px`, top: `${floating2D.top}px` }}
                >
                    {floating2D.text}
                </div>
            )}

            {active3DBanner && (
                <div className={`cvat-live-gt-floating-tag is-3d-banner is-${active3DBanner.status}`}>
                    {active3DBanner.text}
                </div>
            )}
        </>
    );
}

// Copyright (C) CVAT.ai Corporation
//
// SPDX-License-Identifier: MIT

import './styles.scss';
import React, {
    useCallback, useEffect, useRef, useState,
} from 'react';
import { useDispatch, useSelector } from 'react-redux';
import PropTypes from 'prop-types';
import notification from 'antd/lib/notification';
import Spin from 'antd/lib/spin';
import Text from 'antd/lib/typography/Text';
import {
    EyeInvisibleOutlined,
    EyeOutlined,
    SettingOutlined,
    UploadOutlined,
} from '@ant-design/icons';

import { activateObject, collapseObjectItems } from 'actions/annotation-actions';
import CVATTooltop from 'components/common/cvat-tooltip';
import { Canvas3d } from 'cvat-canvas3d-wrapper';
import { DimensionType, ObjectState } from 'cvat-core-wrapper';
import { CombinedState } from 'reducers';
import {
    area,
    buildProjectedCuboidsFromCVAT,
    drawM44Overlay,
    extractKittiFrameStem,
    M44ProjectedCuboid,
    project,
} from 'utils/m44-cuboid-qc';
import { m44Store, useM44StoreSnapshot } from 'utils/m44-store';
import { scrollAndExpandState } from 'utils/objects-sidebar';
import { shallowEqual } from 'utils/redux';
import ContextImageSelector from './context-image-selector';

interface Props {
    offset: number[];
}

function ContextImage(props: Props): JSX.Element {
    const { offset } = props;
    const defaultFrameOffset = (offset[0] || 0);
    const defaultContextImageOffset = (offset[1] || 0);

    const dispatch = useDispatch();
    const m44Snap = useM44StoreSnapshot();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const calibInputRef = useRef<HTMLInputElement>(null);
    const projectedCuboidsRef = useRef<M44ProjectedCuboid[]>([]);
    const frameStemRef = useRef<string>('');

    const {
        job,
        frame,
        frameFilename,
        relatedFiles,
        annotations,
        activatedStateID,
        canvasInstance,
    } = useSelector((state: CombinedState) => ({
        job: state.annotation.job.instance!,
        frame: state.annotation.player.frame.number,
        frameFilename: state.annotation.player.frame.filename,
        relatedFiles: state.annotation.player.frame.relatedFiles,
        annotations: state.annotation.annotations.states as ObjectState[],
        activatedStateID: state.annotation.annotations.activatedStateID,
        canvasInstance: state.annotation.canvas.instance as Canvas3d | null,
    }), shallowEqual);
    const frameIndex = frame + defaultFrameOffset;
    const is3D = job.dimension === DimensionType.DIMENSION_3D;
    const frameStem = extractKittiFrameStem(frameFilename);
    frameStemRef.current = frameStem;

    const [contextImageData, setContextImageData] = useState<Record<string, ImageBitmap>>({});
    const [fetching, setFetching] = useState<boolean>(false);
    const [contextImageOffset, setContextImageOffset] = useState<number>(
        Math.min(defaultContextImageOffset, relatedFiles),
    );
    const [overlayTick, setOverlayTick] = useState<number>(0);

    const [hasError, setHasError] = useState<boolean>(false);
    const [showSelector, setShowSelector] = useState<boolean>(false);

    useEffect(() => {
        if (!is3D) return undefined;
        const bump = (): void => setOverlayTick((v) => v + 1);
        return m44Store.subscribeOverlay(bump);
    }, [is3D]);

    useEffect(() => {
        let unmounted = false;
        let retryTimer: number | null = null;
        let attempt = 0;

        const loadContextImages = (): void => {
            if (unmounted) return;
            setHasError(false);
            setFetching(true);
            job.frames.contextImage(frameIndex).then((imageBitmaps: Record<string, ImageBitmap>) => {
                if (!unmounted) {
                    setHasError(false);
                    setContextImageData(imageBitmaps);
                    setFetching(false);
                    const stem = frameStemRef.current;
                    if (is3D && defaultFrameOffset === 0 && stem) {
                        m44Store.registerContextBitmaps(stem, imageBitmaps);
                    }
                }
            }).catch((error: any) => {
                if (unmounted) return;
                // cvat-core rejects with the numeric frame ID when another caller
                // supersedes latestContextImagesRequest (e.g. background task scan).
                // Retry instead of permanently locking ContextImage on "No data".
                if (typeof error === 'number' && attempt < 5) {
                    attempt += 1;
                    retryTimer = window.setTimeout(loadContextImages, 150 * attempt);
                    return;
                }
                setHasError(true);
                setFetching(false);
                notification.error({
                    message: `Could not fetch context images. Frame: ${frameIndex}`,
                    description: error?.toString?.() ?? String(error),
                });
            });
        };

        loadContextImages();

        return () => {
            unmounted = true;
            if (retryTimer !== null) {
                window.clearTimeout(retryTimer);
            }
            setContextImageData({});
        };
    }, [frameIndex, defaultFrameOffset, is3D, job]);

    useEffect(() => {
        if (is3D && defaultFrameOffset === 0 && frameStem && Object.keys(contextImageData).length > 0) {
            m44Store.registerContextBitmaps(frameStem, contextImageData);
        }
    }, [is3D, defaultFrameOffset, frameStem, contextImageData]);

    useEffect(() => {
        projectedCuboidsRef.current = [];
        if (!canvasRef.current) return;

        const sortedKeys = Object.keys(contextImageData).sort();
        const key = sortedKeys[contextImageOffset];
        const image = contextImageData[key];
        const context = canvasRef.current.getContext('2d');
        if (!context || !image) return;

        canvasRef.current.width = image.width;
        canvasRef.current.height = image.height;
        context.drawImage(image, 0, 0);

        if (!is3D || defaultFrameOffset !== 0 || !m44Snap.showProjectionOn2D) {
            return;
        }

        const { matrices, isCustom } = m44Store.getSyncCalibForFrame(frameStem);
        const hasExplicitImage2 = sortedKeys.some((k) => /image_0?2/i.test(k));
        const isKittiLikeView = (
            sortedKeys.length === 1 ||
            /image_0?2/i.test(key) ||
            image.width / Math.max(1, image.height) >= 2.4
        );
        const shouldDrawProjection = isCustom ?
            (!hasExplicitImage2 || /image_0?2/i.test(key)) :
            isKittiLikeView;

        if (!shouldDrawProjection) {
            return;
        }

        try {
            const liveCuboids = buildProjectedCuboidsFromCVAT(
                annotations,
                { ...matrices, w: image.width, h: image.height },
                {
                    allowedLabelIds: null,
                    livePointsOverride: m44Snap.livePointsOverride,
                    excludeHidden: true,
                },
            );
            projectedCuboidsRef.current = liveCuboids;

            const overlay = m44Store.getOverlayState();
            const showRefs = Boolean(
                overlay.frameNumber === frameIndex &&
                overlay.scene?.refs?.length,
            );
            const activeRow = (
                showRefs &&
                m44Snap.selectedRowIndex >= 0 &&
                m44Snap.selectedRowIndex < overlay.results.length
            ) ? overlay.results[m44Snap.selectedRowIndex] : null;

            drawM44Overlay(context, image.width, image.height, {
                refs: showRefs ? overlay.scene?.refs : [],
                cuboids: liveCuboids,
                activeRow,
                activeClientID: activatedStateID,
                useObjectColors: !showRefs,
                showLabelNames: !showRefs,
            });

            if (m44Snap.drawPreviewPoints) {
                const previewProj = project(
                    { ...matrices, w: image.width, h: image.height },
                    m44Snap.drawPreviewPoints,
                );
                if (previewProj.lines.length) {
                    context.save();
                    context.strokeStyle = '#00e5ff';
                    context.lineWidth = 2;
                    context.setLineDash([5, 4]);
                    for (const [a, b] of previewProj.lines) {
                        context.beginPath();
                        context.moveTo(a[0], a[1]);
                        context.lineTo(b[0], b[1]);
                        context.stroke();
                    }
                    context.restore();
                }
            }
        } catch {
            // Skip overlay if an incomplete cuboid state is mid-initialization
        }
    }, [
        contextImageData,
        contextImageOffset,
        annotations,
        activatedStateID,
        frameIndex,
        frameStem,
        defaultFrameOffset,
        is3D,
        m44Snap.showProjectionOn2D,
        m44Snap.livePointsOverride,
        m44Snap.drawPreviewPoints,
        m44Snap.datasetRevision,
        m44Snap.hasRunCheck,
        m44Snap.selectedRowIndex,
        overlayTick,
    ]);

    const handleCanvasClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>): void => {
        if (!is3D || !canvasRef.current || !projectedCuboidsRef.current.length) return;
        const cv = canvasRef.current;
        const rect = cv.getBoundingClientRect();
        if (!rect.width || !rect.height || !cv.width || !cv.height) return;

        const imgAspect = cv.width / cv.height;
        const elAspect = rect.width / rect.height;
        let drawW = rect.width;
        let drawH = rect.height;
        let offsetX = 0;
        let offsetY = 0;
        if (elAspect > imgAspect) {
            drawH = rect.height;
            drawW = drawH * imgAspect;
            offsetX = (rect.width - drawW) / 2;
        } else {
            drawW = rect.width;
            drawH = drawW / imgAspect;
            offsetY = (rect.height - drawH) / 2;
        }

        const imgX = ((e.clientX - rect.left - offsetX) / drawW) * cv.width;
        const imgY = ((e.clientY - rect.top - offsetY) / drawH) * cv.height;

        const hits = projectedCuboidsRef.current
            .filter((o) => (
                o.clientID !== undefined &&
                area(o.box) > 0 &&
                imgX >= o.box[0] &&
                imgX <= o.box[2] &&
                imgY >= o.box[1] &&
                imgY <= o.box[3]
            ))
            .sort((a, b) => area(a.box) - area(b.box));

        const target = hits[0];
        if (target && target.clientID !== undefined) {
            const { clientID } = target;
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
    }, [is3D, dispatch, canvasInstance, annotations]);

    const handleCalibUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
        const { files } = e.target;
        if (!files || !files.length) return;
        try {
            await m44Store.ingestCalibFiles(files, frameStem);
        } catch (err: unknown) {
            notification.error({
                message: 'Không đọc được tệp hiệu chuẩn calib',
                description: err instanceof Error ? err.message : String(err),
            });
        } finally {
            e.target.value = '';
        }
    }, [frameStem]);

    const contextImageName = Object.keys(contextImageData).sort()[contextImageOffset];

    const liveHudInfo = ((): { cls: string; text: string; badge: string } | null => {
        if (!is3D || defaultFrameOffset !== 0 || !m44Snap.showProjectionOn2D) return null;
        const overlay = m44Store.getOverlayState();
        const hasRefs = Boolean(
            overlay.frameNumber === frameIndex &&
            overlay.scene?.refs?.length &&
            overlay.results.length > 0,
        );

        if (hasRefs) {
            const selectedByRow = (
                m44Snap.selectedRowIndex >= 0 &&
                m44Snap.selectedRowIndex < overlay.results.length
            ) ? overlay.results[m44Snap.selectedRowIndex] : null;
            const targetRow = selectedByRow || (
                activatedStateID !== null ?
                    overlay.results.find((r) => r.o?.clientID === activatedStateID) || null :
                    null
            );

            if (targetRow) {
                if (targetRow.o && targetRow.r) {
                    const a = targetRow.o.box;
                    const b = targetRow.r.box;
                    const aProj = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
                    const aRef = Math.max(1e-6, b[2] - b[0]) * Math.max(1e-6, b[3] - b[1]);
                    const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
                    const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
                    const ratio = aProj / aRef;
                    const refCov = (ix * iy) / aRef;
                    const projFill = aProj > 0 ? (ix * iy) / aProj : 0;
                    const wRatio = Math.max(0, a[2] - a[0]) / Math.max(1e-6, b[2] - b[0]);
                    const hRatio = Math.max(0, a[3] - a[1]) / Math.max(1e-6, b[3] - b[1]);

                    let sizeHint = `DT ${(ratio * 100).toFixed(0)}%`;
                    if (!targetRow.pass) {
                        if (ratio > 1.22 || ((wRatio > 1.18 || hRatio > 1.18) && refCov >= 0.78)) {
                            sizeHint = `Quá rộng (${(ratio * 100).toFixed(0)}%)`;
                        } else if (ratio < 0.80 || ((wRatio < 0.84 || hRatio < 0.84) && projFill >= 0.78)) {
                            sizeHint = `Quá xiết (${(ratio * 100).toFixed(0)}%)`;
                        }
                    }

                    const iouTxt = targetRow.iou !== undefined ? targetRow.iou.toFixed(3) : '—';
                    const scoreTxt = targetRow.score !== undefined ? targetRow.score.toFixed(1) : '—';
                    const normTxt = targetRow.norm !== undefined ? `${(targetRow.norm * 100).toFixed(1)}%` : '—';
                    return {
                        cls: targetRow.pass ? 'is-ok' : 'is-err',
                        text: `${targetRow.o.id} ↔ ${targetRow.r.id} · Điểm ${scoreTxt} · IoU ${iouTxt} · ${sizeHint} · ΔTâm ${normTxt}`,
                        badge: targetRow.status,
                    };
                }
                if (!targetRow.o && targetRow.r) {
                    return {
                        cls: 'is-err',
                        text: `Có label mẫu ${targetRow.r.id} · Chưa có label tay (Nhấn N vẽ tại khung dẫn LiDAR)`,
                        badge: targetRow.status,
                    };
                }
                if (targetRow.o) {
                    const extraHint = targetRow.status === 'Chưa xác định xe' ?
                        'Có label tay · Chưa có label mẫu khớp' :
                        targetRow.status === 'Ngoài ảnh' ?
                            'Cuboid ngoài vùng nhìn Camera 2D' :
                            'Tranh chấp cặp ghép 2D–3D';
                    return {
                        cls: 'is-warn',
                        text: `${targetRow.o.id}${targetRow.candidate ? ` ↔ ${targetRow.candidate.id}` : ''} · ${extraHint}`,
                        badge: targetRow.status,
                    };
                }
            }
        }

        if (m44Snap.livePointsOverride) {
            const pts = m44Snap.livePointsOverride.points;
            if (pts.length >= 9) {
                return {
                    cls: 'is-neutral',
                    text: `#${m44Snap.livePointsOverride.clientID} · L×W×H: ${pts[6].toFixed(2)}×${pts[7].toFixed(2)}×${pts[8].toFixed(2)}m`,
                    badge: '3D Live',
                };
            }
        }
        return null;
    })();

    return (
        <div className='cvat-context-image-wrapper'>
            <div className='cvat-context-image-header'>
                { is3D && defaultFrameOffset === 0 && (
                    <div className='cvat-context-image-3d-controls'>
                        <CVATTooltop title='Ẩn/hiện khung Label 3D trên ảnh camera 2D'>
                            <button
                                type='button'
                                onClick={() => m44Store.setShowProjectionOn2D(!m44Snap.showProjectionOn2D)}
                            >
                                {m44Snap.showProjectionOn2D ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                                <span>3D</span>
                            </button>
                        </CVATTooltop>
                        <input
                            ref={calibInputRef}
                            type='file'
                            accept='.txt'
                            multiple
                            style={{ display: 'none' }}
                            onChange={handleCalibUpload}
                        />
                        <CVATTooltop title='Nạp tệp calib (.txt) nếu camera dùng ma trận hiệu chuẩn riêng'>
                            <button
                                type='button'
                                onClick={() => calibInputRef.current?.click()}
                            >
                                <UploadOutlined />
                                <span>Calib</span>
                            </button>
                        </CVATTooltop>
                    </div>
                )}
                { relatedFiles > 1 && (
                    <SettingOutlined
                        className='cvat-context-image-setup-button'
                        onClick={() => {
                            setShowSelector(true);
                        }}
                    />
                )}
                <div className='cvat-context-image-title'>
                    <CVATTooltop title={contextImageName}>
                        <Text>{contextImageName}</Text>
                    </CVATTooltop>
                </div>
            </div>
            { (hasError ||
                (!fetching && contextImageOffset >= Object.keys(contextImageData).length)) && <Text> No data </Text>}
            { fetching && <Spin size='small' /> }
            {
                contextImageOffset < Object.keys(contextImageData).length &&
                <canvas ref={canvasRef} onClick={handleCanvasClick} />
            }
            { liveHudInfo && contextImageOffset < Object.keys(contextImageData).length && (
                <div className={`cvat-context-image-m44-hud ${liveHudInfo.cls}`}>
                    <span className='cvat-context-image-m44-hud-text'>{liveHudInfo.text}</span>
                    <span className='cvat-context-image-m44-hud-badge'>{liveHudInfo.badge}</span>
                </div>
            )}
            { showSelector && (
                <ContextImageSelector
                    images={contextImageData}
                    offset={contextImageOffset}
                    onChangeOffset={(newContextImageOffset: number) => {
                        setContextImageOffset(newContextImageOffset);
                    }}
                    onClose={() => {
                        setShowSelector(false);
                    }}
                />
            )}
        </div>
    );
}

ContextImage.PropType = {
    offset: PropTypes.arrayOf(PropTypes.number),
};

export default React.memo(ContextImage);

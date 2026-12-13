// SPDX-License-Identifier: MIT

import React, { useEffect, useRef, useState } from 'react';
import {
    Alert, Button, Input, Modal, Progress, Space, Table, Typography,
} from 'antd';
import {
    DimensionType, FramesMetaData, JobType, Task,
} from 'cvat-core-wrapper';
import { extractTxtEntriesFromZipBuffer } from 'utils/m44-zip';
import {
    EDGES, checkPairs, indexSources, kittiContextId, kittiFrameId, rankedFlags,
    type Candidate, type Sources,
} from 'utils/m44-kitti-task-qc';

interface Props { task: Task; meta: FramesMetaData }
interface FrameIssue { frame: number; reason: string }
interface Result { rows: Candidate[]; issues: FrameIssue[]; total: number }

async function cameraImage(task: Task, frame: number, kittiId: string, jobId: number): Promise<ImageBitmap | Blob> {
    const job = task.jobs.find((item) => item.id === jobId);
    if (!job) throw new Error('Không tìm thấy job của frame.');
    const cvatFrame = await job.frames.get(frame);
    if (task.dimension !== DimensionType.DIMENSION_3D) return (await cvatFrame.data()).imageData;
    const matching = Object.entries(await job.frames.contextImage(frame))
        .filter(([name]) => kittiContextId(name) === kittiId && !/(?:^|[/\\])image_0?[013](?:[/\\]|$)/i.test(name));
    const left = matching.filter(([name]) => /(?:^|[/\\])image_0?2(?:[/\\]|$)/i.test(name));
    const candidates = left.length ? left : matching;
    if (candidates.length !== 1) throw new Error('Không xác định duy nhất ảnh camera trái của frame.');
    return candidates[0][1];
}

function Preview({ task, selected }: { task: Task; selected: Candidate }): JSX.Element {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    useEffect(() => {
        let active = true;
        setError('');
        setLoading(true);
        (async () => {
            const { frame, kittiId, jobId, pair } = selected;
            const payload = await cameraImage(task, frame, kittiId, jobId);
            const closeBitmap = payload instanceof Blob;
            const bitmap = payload instanceof Blob ? await createImageBitmap(payload) : payload;
            try {
                if (!active || !canvas.current) return;
                const drawing = canvas.current.getContext('2d');
                if (!drawing) throw new Error('Không mở được canvas.');
                canvas.current.width = bitmap.width;
                canvas.current.height = bitmap.height;
                drawing.drawImage(bitmap, 0, 0);
                drawing.lineWidth = 2;
                if (pair.bbox.every(Number.isFinite)) {
                    const [l, t, r, b] = pair.bbox;
                    drawing.strokeStyle = '#00d46a';
                    drawing.strokeRect(l, t, r - l, b - t);
                }
                if (pair.corners.length === 8) {
                    drawing.strokeStyle = '#35b6ff';
                    drawing.beginPath();
                    for (const [start, end] of EDGES) {
                        drawing.moveTo(...pair.corners[start]);
                        drawing.lineTo(...pair.corners[end]);
                    }
                    drawing.stroke();
                }
                if (pair.clippedProjectedBox) {
                    const [l, t, r, b] = pair.clippedProjectedBox;
                    drawing.strokeStyle = '#ff9f1a';
                    drawing.lineWidth = 2;
                    drawing.setLineDash([6, 4]);
                    drawing.strokeRect(l, t, r - l, b - t);
                    drawing.setLineDash([]);
                }
            } finally {
                if (closeBitmap) bitmap.close();
            }
        })().catch((err: unknown) => {
            if (active) setError(String(err));
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => { active = false; };
    }, [task, selected]);
    return (
        <Space direction='vertical' style={{ width: '100%' }}>
            <Typography.Text>
                {`KITTI ${selected.kittiId} / K${selected.pair.objectId} — xanh lá: bbox gốc; xanh dương: 12 cạnh 3D; cam nét đứt: bao hình chiếu`}
            </Typography.Text>
            <Typography.Text strong>
                {`Consistency score (IoU): ${selected.pair.iou?.toFixed(3) ?? 'N/A'} · Lệch biên TB: ${selected.pair.meanEdgeErrorPx?.toFixed(1) ?? 'N/A'} px · ${selected.pair.status}`}
            </Typography.Text>
            {selected.pair.dimensionsHwl && selected.pair.locationCamera && (
                <Typography.Text>
                    {`H×W×L: ${selected.pair.dimensionsHwl.map((v) => v.toFixed(2)).join('×')} m · ` +
                        `vị trí đáy camera: ${selected.pair.locationCamera.map((v) => v.toFixed(2)).join(', ')} m · ` +
                        `rotation_y: ${selected.pair.rotationY?.toFixed(3)} rad`}
                </Typography.Text>
            )}
            <Typography.Text type='secondary'>
                Sai số tái chiếu theo điểm vật lý độc lập: N/A (chưa có điểm đối ứng được xác nhận).
            </Typography.Text>
            {loading && <Typography.Text>Đang tải ảnh…</Typography.Text>}
            {error && <Alert type='error' message={error} />}
            <canvas ref={canvas} aria-label='Ảnh camera với bbox và cuboid chiếu'
                style={{ maxWidth: '100%', display: loading || error ? 'none' : 'block' }}
            />
            <a href={`/tasks/${task.id}/jobs/${selected.jobId}?frame=${selected.frame}`}
                target='_blank' rel='noreferrer'
            >
                Mở frame trong job
            </a>
        </Space>
    );
}

export default function M44KittiTaskQC({ task, meta }: Props): JSX.Element {
    const [open, setOpen] = useState(false);
    const [sources, setSources] = useState<Map<string, Sources>>(new Map());
    const [threshold, setThreshold] = useState('');
    const [frameFilter, setFrameFilter] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [selected, setSelected] = useState<Candidate | null>(null);
    const [view, setView] = useState<'flag' | 'review' | 'pass'>('flag');
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState('');
    const stop = useRef(false);
    useEffect(() => () => { stop.current = true; }, []);

    async function loadSources(files: File[]): Promise<void> {
        setBusy(true);
        setError('');
        setProgress(0);
        try {
            const selectedFiles = files.filter((file) => /\.zip$/i.test(file.name) ||
                /(?:^|[/\\])(?:label_2|calib)[/\\]\d{6}\.txt$/i.test(file.webkitRelativePath));
            const entries = (await Promise.all(selectedFiles.map(async (file) => {
                if (/\.zip$/i.test(file.name)) return extractTxtEntriesFromZipBuffer(await file.arrayBuffer());
                return [{ path: file.webkitRelativePath, text: await file.text() }];
            }))).flat();
            const next = indexSources(entries);
            if (![...next.values()].some((entry) => entry.labels !== undefined && entry.calibration !== undefined)) {
                throw new Error('Chọn cả hai ZIP KITTI label_2 và calib, hoặc thư mục chứa chúng.');
            }
            setSelected(null);
            setResult(null);
            setSources(next);
        } catch (err: unknown) {
            setError(String(err));
        } finally {
            setBusy(false);
        }
    }

    async function run(): Promise<void> {
        setError('');
        setSelected(null);
        setResult(null);
        setView('flag');
        const value = Number(threshold);
        if (!threshold.trim() || !Number.isFinite(value) || value < 0 || value > 1) {
            setError('Nhập ngưỡng IoU từ 0 đến 1.');
            return;
        }
        const ids = new Set(frameFilter.split(/[\s,]+/).filter(Boolean));
        if ([...ids].some((id) => !/^\d{6}$/.test(id))) {
            setError('Mỗi mã frame KITTI phải có 6 chữ số.');
            return;
        }
        const frames = meta.frames.map((f, frame) => ({ ...f, frame, id: kittiFrameId(f.name) }))
            .filter(({ frame, id }) => !meta.deletedFrames[frame] && (!ids.size || (id && ids.has(id))));
        const found = new Set(frames.map(({ id }) => id));
        if (!frames.length || [...ids].some((id) => !found.has(id))) {
            setError('Một hoặc nhiều mã frame không có trong task.');
            return;
        }
        const occurrences = new Map<string, number>();
        meta.frames.forEach(({ name }, frame) => {
            const id = kittiFrameId(name);
            if (id && !meta.deletedFrames[frame]) occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
        });
        setBusy(true);
        stop.current = false;
        setProgress(0);
        const rows: Candidate[] = [];
        const issues: FrameIssue[] = [];
        let done = 0;
        try {
            for (const descriptor of frames) {
                if (stop.current) return;
                const { frame, id } = descriptor;
                try {
                    if (!id || occurrences.get(id) !== 1) throw new Error('Mã KITTI không hợp lệ hoặc trùng trong task.');
                    const input = sources.get(id);
                    if (input?.labels === undefined || input.calibration === undefined) {
                        throw new Error(`Thiếu label_2 hoặc calib cho ${id}.`);
                    }
                    const job = task.jobs.find((item) => item.type === JobType.ANNOTATION &&
                        item.startFrame <= frame && frame <= item.stopFrame);
                    if (!job) throw new Error('Không tìm thấy annotation job cho frame.');
                    let { width, height } = descriptor;
                    if (task.dimension === DimensionType.DIMENSION_3D) {
                        const camera = await cameraImage(task, frame, id, job.id);
                        if (camera instanceof Blob) throw new Error('Ảnh camera 3D không hợp lệ.');
                        ({ width, height } = camera);
                    }
                    if (stop.current) return;
                    const pairs = checkPairs(input.labels, input.calibration, width, height, value);
                    pairs.forEach((pair) => rows.push({ pair, frame, kittiId: id, jobId: job.id }));
                } catch (err: unknown) {
                    issues.push({ frame, reason: String(err) });
                }
                done += 1;
                if (done % 25 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
                setProgress(Math.floor(100 * done / frames.length));
            }
            if (!stop.current) setResult({ rows, issues, total: frames.length });
        } finally {
            setBusy(false);
        }
    }

    const flags = result ? rankedFlags(result.rows) : [];
    const reviews = result?.rows.filter(({ pair }) => pair.status === 'REVIEW') ?? [];
    const passes = result?.rows.filter(({ pair }) => pair.status === 'PASS') ?? [];
    return (
        <>
            <Button onClick={() => setOpen(true)}>M44 · QC KITTI Object</Button>
            <Modal open={open} title='M44 · QC KITTI Object' width={1050} footer={null}
                onCancel={() => { stop.current = true; setOpen(false); }}
            >
                <Space direction='vertical' style={{ width: '100%' }}>
                    <Typography.Text>
                        Chọn nguồn KITTI label_2 và calib. Cặp bbox–cuboid được đọc từ cùng một dòng Car;
                        đây không phải kiểm tra cuboid đang sửa trong CVAT. Kết quả QC không thay đổi annotation của task.
                    </Typography.Text>
                    <Typography.Text type='secondary'>
                        Chưa có ngưỡng triển khai được phê duyệt. Nhập ngưỡng IoU cho lần kiểm tra này;
                        FLAG là ca cần duyệt, không phải lỗi đã xác nhận.
                    </Typography.Text>
                    <Space wrap>
                        <label>
                            ZIP nguồn KITTI
                            <input type='file' multiple accept='.zip' disabled={busy}
                                onChange={(event) => {
                                    const files = Array.from(event.currentTarget.files ?? []);
                                    event.currentTarget.value = '';
                                    if (files.length) void loadSources(files);
                                }}
                            />
                        </label>
                        <label>
                            Thư mục KITTI
                            <input type='file' multiple disabled={busy}
                                ref={(element) => element?.setAttribute('webkitdirectory', '')}
                                onChange={(event) => {
                                    const files = Array.from(event.currentTarget.files ?? []);
                                    event.currentTarget.value = '';
                                    if (files.length) void loadSources(files);
                                }}
                            />
                        </label>
                    </Space>
                    <Typography.Text>{`Đã nạp ${sources.size} mã frame KITTI · ${[...sources.values()].filter((s) => s.labels !== undefined).length} label_2 · ${[...sources.values()].filter((s) => s.calibration !== undefined).length} calib`}</Typography.Text>
                    <Space wrap>
                        <Input value={frameFilter} onChange={(event) => setFrameFilter(event.target.value)}
                            aria-label='Mã frame KITTI' placeholder='Mã frame, để trống nếu quét cả task' disabled={busy}
                            style={{ width: 280 }}
                        />
                        <Input value={threshold} onChange={(event) => setThreshold(event.target.value)}
                            addonBefore='Ngưỡng IoU' aria-label='Ngưỡng IoU' disabled={busy} style={{ width: 185 }}
                        />
                        <Button type='primary' disabled={!sources.size || busy} loading={busy} onClick={run}>
                            Quét lô ảnh
                        </Button>
                    </Space>
                    {busy && <Progress percent={progress} />}
                    {error && <Alert type='error' message={error} />}
                    {result && (
                        <>
                            <Typography.Text>
                                {`${result.total - result.issues.length}/${result.total} frame đã đo · ${flags.length} FLAG · ${reviews.length} REVIEW · ${passes.length} PASS`}
                            </Typography.Text>
                            <Typography.Text type='secondary'>
                                Consistency score = IoU giữa bbox 2D và bao hình chiếu 3D; lệch biên TB là trung bình sai khác bốn biên (px). REVIEW chỉ nói cần xem thêm, không khẳng định nhãn sai.
                            </Typography.Text>
                            {result.issues.length > 0 && (
                                <SectionIssues issues={result.issues} />
                            )}
                            <Space>
                                <Button type={view === 'flag' ? 'primary' : 'default'} onClick={() => { setView('flag'); setSelected(null); }}>
                                    Cảnh báo theo ưu tiên
                                </Button>
                                <Button type={view === 'review' ? 'primary' : 'default'}
                                    onClick={() => { setView('review'); setSelected(null); }}
                                >
                                    Chưa đủ căn cứ
                                </Button>
                                <Button type={view === 'pass' ? 'primary' : 'default'} onClick={() => { setView('pass'); setSelected(null); }}>
                                    Đạt ngưỡng
                                </Button>
                            </Space>
                            <Table<Candidate> rowKey={(row) => `${row.frame}:${row.pair.objectId}`}
                                size='small' dataSource={view === 'flag' ? flags : view === 'review' ? reviews : passes}
                                pagination={{ pageSize: 8 }}
                                columns={[
                                    { title: 'Hạng', render: (_, row) => (view === 'flag' ? flags.indexOf(row) + 1 : '—') },
                                    { title: 'Frame KITTI', dataIndex: 'kittiId' },
                                    { title: 'Xe', render: (_, row) => `K${row.pair.objectId}` },
                                    { title: 'Consistency score · IoU', render: (_, row) => row.pair.iou?.toFixed(3) ?? '—' },
                                    { title: 'Lệch biên TB (px)', render: (_, row) => row.pair.meanEdgeErrorPx?.toFixed(1) ?? '—' },
                                    { title: 'Lý do', render: (_, row) => row.pair.reason },
                                    {
                                        title: 'Ảnh', render: (_, row) => (
                                            <Button type='link' onClick={() => setSelected(row)}>Xem cặp</Button>
                                        ),
                                    },
                                ]}
                            />
                            {selected && <Preview task={task} selected={selected} />}
                        </>
                    )}
                </Space>
            </Modal>
        </>
    );
}

function SectionIssues({ issues }: { issues: FrameIssue[] }): JSX.Element {
    return (
        <details>
            <summary>{`${issues.length} frame chưa kiểm tra được`}</summary>
            <ul>{issues.map((issue) => <li key={issue.frame}>{`Frame CVAT ${issue.frame}: ${issue.reason}`}</li>)}</ul>
        </details>
    );
}

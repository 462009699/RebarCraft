import { useEffect, useRef } from 'react';
import { useAppStore } from '../store';
import type { CapBeamEntity, PlacementMode } from '../capbeamModel';

/** 用 rAF 合并高频更新：每帧最多提交一次最新值，积压的中间帧直接丢弃。 */
function useRafThrottled<T>(apply: (value: T) => void) {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const pending = useRef<{ value: T } | null>(null);
  const frame = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    },
    [],
  );

  return (value: T) => {
    pending.current = { value };
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const next = pending.current;
      pending.current = null;
      if (next) applyRef.current(next.value);
    });
  };
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

const MODE_LABELS: Record<PlacementMode, string> = {
  uniformCount: '按数量均布',
  uniformSpacing: '按间距布置',
  segmented: '分段间距',
  explicit: '指定坐标',
};

export function CapBeamInspector() {
  const capBeam = useAppStore((s) => s.capBeam);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const selected = useAppStore((s) => s.capBeamSelected);
  const updateParams = useAppStore((s) => s.updateCapBeamParams);
  const updateMeta = useAppStore((s) => s.updateCapBeamMeta);
  const setSectionX = useAppStore((s) => s.setCapBeamSectionX);
  const updateEntityMeta = useAppStore((s) => s.updateCapBeamEntityMeta);
  const updatePlacement = useAppStore((s) => s.updateCapBeamEntityPlacement);
  const enterEdit = useAppStore((s) => s.enterCapBeamEntityEdit);
  const openTemplates = useAppStore((s) => s.openTemplates);
  const updateColor = useRafThrottled<{
    kind: CapBeamEntity['kind'];
    id: string;
    color: string;
  }>(({ kind, id, color }) => updateEntityMeta(kind, id, { color }));

  if (selected.kind === 'outline') {
    const p = capBeam.params;
    const stats = evaluated.stats;
    return (
      <aside className="inspector-panel">
        <div className="inspector">
          <div className="inspector-head">
            <div>
              <div className="inspector-eyebrow">盖梁构件外形</div>
              <input
                className="title-input"
                value={capBeam.name}
                onChange={(e) => updateMeta({ name: e.target.value })}
              />
            </div>
          </div>

          {evaluated.paramsError ? (
            <div className="issue-row error" style={{ marginBottom: 10 }}>
              <span className="issue-code">参数</span>
              <span>{evaluated.paramsError}</span>
            </div>
          ) : null}

          <div className="section">
            <div className="section-title">盖梁尺寸参数 (mm)</div>
            <div className="param-row">
              <div className="param-label">
                <span>盖梁长度</span>
                <code>X 方向总长</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={100}
                  step={50}
                  value={p.length}
                  onChange={(e) => updateParams({ length: Number(e.target.value) })}
                />
                <span>mm</span>
              </div>
            </div>

            <div className="param-row">
              <div className="param-label">
                <span>盖梁高度</span>
                <code>Y 方向全高</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={100}
                  step={50}
                  value={p.height}
                  onChange={(e) => updateParams({ height: Number(e.target.value) })}
                />
                <span>mm</span>
              </div>
            </div>

            <div className="param-row">
              <div className="param-label">
                <span>倒角宽度</span>
                <code>悬臂底斜坡水平宽</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={p.chamferWidth}
                  onChange={(e) => updateParams({ chamferWidth: Number(e.target.value) })}
                />
                <span>mm</span>
              </div>
            </div>

            <div className="param-row">
              <div className="param-label">
                <span>倒角高度</span>
                <code>端部底面抬高</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={p.chamferHeight}
                  onChange={(e) => updateParams({ chamferHeight: Number(e.target.value) })}
                />
                <span>mm</span>
              </div>
            </div>

            <div className="param-row">
              <div className="param-label">
                <span>盖梁宽度</span>
                <code>Z 方向横截面宽</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={100}
                  step={50}
                  value={p.width}
                  onChange={(e) => updateParams({ width: Number(e.target.value) })}
                />
                <span>mm</span>
              </div>
            </div>

            <div className="param-row">
              <div className="param-label">
                <span>保护层厚度</span>
                <code>外轮廓净保护层</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={0}
                  max={300}
                  step={5}
                  value={p.cover ?? 40}
                  onChange={(e) => updateParams({ cover: Math.max(0, Number(e.target.value) || 0) })}
                />
                <span>mm</span>
              </div>
            </div>
            <div className="muted" style={{ marginTop: 6 }}>
              倒角宽度与倒角高度均为 0 时按矩形截面处理；修改尺寸后骨架、箍筋与三维预览同步联动。
            </div>
          </div>

          <div className="section">
            <div className="section-title">侧面剖切位置 (I-I)</div>
            <div className="param-row">
              <div className="param-label">
                <span>当前截面 X</span>
                <code>当前高 {Math.round(evaluated.sectionHeight)} mm</code>
              </div>
              <div className="param-value">
                <input
                  type="number"
                  min={0}
                  max={p.length}
                  step={10}
                  value={Math.round(capBeam.sectionX)}
                  onChange={(e) => setSectionX(Number(e.target.value))}
                />
                <span>mm</span>
              </div>
            </div>
            <div className="quick-chip-row">
              {p.chamferWidth > 0 ? (
                <button
                  type="button"
                  className="ghost-button compact-button"
                  onClick={() => setSectionX(Math.round(p.chamferWidth * 0.5))}
                >
                  左斜底
                </button>
              ) : null}
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() => setSectionX(Math.round(p.length * 0.5))}
              >
                跨中
              </button>
              {p.chamferWidth > 0 ? (
                <button
                  type="button"
                  className="ghost-button compact-button"
                  onClick={() => setSectionX(Math.round(p.length - p.chamferWidth * 0.5))}
                >
                  右斜底
                </button>
              ) : null}
            </div>
          </div>

          <div className="section">
            <div className="section-title">汇总统计</div>
            <div className="stat-grid">
              <Stat label="骨架片数" value={`${stats.skeletonSlices} 片 (${stats.skeletonCount} 种)`} />
              <Stat label="箍筋道数" value={`${stats.stirrupSlices} 道 (${stats.stirrupCount} 种)`} />
              <Stat label="总钢筋数" value={`${stats.totalRebarCount} 根`} />
              <Stat label="总长估算" value={`${(stats.totalLengthMm / 1000).toFixed(1)} m`} />
            </div>
          </div>
        </div>
      </aside>
    );
  }

  const entity: CapBeamEntity | undefined =
    selected.kind === 'skeleton'
      ? capBeam.skeletons.find((s) => s.id === selected.id)
      : capBeam.stirrups.find((s) => s.id === selected.id);

  if (!entity) {
    return (
      <aside className="inspector-panel">
        <div className="inspector">
          <div className="muted">请在左侧选择一个骨架、箍筋或盖梁外形。</div>
        </div>
      </aside>
    );
  }

  const isSkeleton = entity.kind === 'skeleton';
  const span = isSkeleton ? capBeam.params.width : capBeam.params.length;
  const evalSk = isSkeleton
    ? evaluated.skeletons.find((s) => s.entity.id === entity.id)
    : undefined;
  const evalSt = !isSkeleton
    ? evaluated.stirrups.find((s) => s.entity.id === entity.id)
    : undefined;
  const placementRes = isSkeleton ? evalSk?.placement : evalSt?.placement;
  const issues = (isSkeleton ? evalSk?.issues : evalSt?.issues) ?? [];
  const positions = placementRes?.positions ?? [];
  const axisLabel = isSkeleton ? 'Z（宽度方向）' : 'X（长度方向）';
  const axisVar = isSkeleton ? 'Z' : 'X';
  const unitLabel = isSkeleton ? '片' : '道';

  return (
    <aside className="inspector-panel">
      <div className="inspector">
        <div className="inspector-head">
          <div>
            <div className="inspector-eyebrow">
              {isSkeleton ? '骨架（立面）' : '箍筋（侧面）'}
            </div>
            <input
              className="title-input"
              value={entity.name}
              onChange={(e) =>
                updateEntityMeta(entity.kind, entity.id, { name: e.target.value })
              }
            />
          </div>
          <button
            type="button"
            className="primary-cta-btn"
            onClick={() => enterEdit(entity.kind, entity.id)}
          >
            编辑钢筋
          </button>
        </div>

        <div className="section">
          <div className="section-title">基本信息</div>
          <div className="field row">
            <label>可见</label>
            <input
              type="checkbox"
              checked={entity.visible}
              onChange={(e) =>
                updateEntityMeta(entity.kind, entity.id, { visible: e.target.checked })
              }
            />
          </div>
          <div className="field row">
            <label>颜色</label>
            <input
              type="color"
              value={entity.color}
              onChange={(e) =>
                updateColor({ kind: entity.kind, id: entity.id, color: e.target.value })
              }
            />
          </div>
          <div className="stat-grid">
            <Stat label={`布置${unitLabel}数`} value={`${positions.length} ${unitLabel}`} />
            <Stat
              label="单处钢筋"
              value={
                isSkeleton
                  ? `${evalSk?.rebars.length ?? 0} 根`
                  : `${evalSt?.previewRebars.length ?? 0} 根`
              }
            />
          </div>
        </div>

        <div className="section">
          <div className="section-title">空间位置布置 · 沿 {axisLabel}</div>
          <div className="field">
            <label>布置方式（总跨度 {span} mm）</label>
            <select
              value={entity.placement.mode}
              onChange={(e) =>
                updatePlacement(entity.kind, entity.id, {
                  mode: e.target.value as PlacementMode,
                })
              }
            >
              {Object.entries(MODE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {entity.placement.mode === 'uniformCount' ? (
            <>
              <div className="field-pair">
                <div className="field">
                  <label>布置数量 ({unitLabel})</label>
                  <input
                    type="number"
                    min={1}
                    max={300}
                    step={1}
                    value={entity.placement.count}
                    onChange={(e) =>
                      updatePlacement(entity.kind, entity.id, {
                        count: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label>起端边距 (mm)</label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={entity.placement.startMargin}
                    onChange={(e) =>
                      updatePlacement(entity.kind, entity.id, {
                        startMargin: Number(e.target.value),
                      })
                    }
                  />
                </div>
              </div>
              <div className="field">
                <label>终端边距 (mm)</label>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={entity.placement.endMargin}
                  onChange={(e) =>
                    updatePlacement(entity.kind, entity.id, {
                      endMargin: Number(e.target.value),
                    })
                  }
                />
              </div>
            </>
          ) : null}

          {entity.placement.mode === 'uniformSpacing' ? (
            <>
              <div className="field-pair">
                <div className="field">
                  <label>间距 (mm)</label>
                  <input
                    type="number"
                    min={10}
                    step={10}
                    value={entity.placement.spacing}
                    onChange={(e) =>
                      updatePlacement(entity.kind, entity.id, {
                        spacing: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label>起端边距 (mm)</label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={entity.placement.startMargin}
                    onChange={(e) =>
                      updatePlacement(entity.kind, entity.id, {
                        startMargin: Number(e.target.value),
                      })
                    }
                  />
                </div>
              </div>
              <div className="field-pair">
                <div className="field">
                  <label>终端边距 (mm)</label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={entity.placement.endMargin}
                    onChange={(e) =>
                      updatePlacement(entity.kind, entity.id, {
                        endMargin: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="field row" style={{ alignSelf: 'end', paddingBottom: 6 }}>
                  <label>余数居中</label>
                  <input
                    type="checkbox"
                    checked={entity.placement.centerRemainder}
                    onChange={(e) =>
                      updatePlacement(entity.kind, entity.id, {
                        centerRemainder: e.target.checked,
                      })
                    }
                  />
                </div>
              </div>
            </>
          ) : null}

          {entity.placement.mode === 'segmented' ? (
            <>
              <div className="field">
                <label>起始端距 (mm)</label>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={entity.placement.startOffset}
                  onChange={(e) =>
                    updatePlacement(entity.kind, entity.id, {
                      startOffset: Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="field">
                <label>分段规格（如 21*150 + 28*200 + 21*150）</label>
                <input
                  type="text"
                  value={entity.placement.spec}
                  onChange={(e) =>
                    updatePlacement(entity.kind, entity.id, { spec: e.target.value })
                  }
                />
              </div>
              <div className="field row">
                <label>自动对称镜像后半段</label>
                <input
                  type="checkbox"
                  checked={entity.placement.symmetric}
                  onChange={(e) =>
                    updatePlacement(entity.kind, entity.id, {
                      symmetric: e.target.checked,
                    })
                  }
                />
              </div>
            </>
          ) : null}

          {entity.placement.mode === 'explicit' ? (
            <>
              <div className="field">
                <label>{axisVar} 坐标列表（逗号或空格分隔，mm）</label>
                <textarea
                  className="coord-textarea"
                  rows={3}
                  value={entity.placement.explicitText}
                  onChange={(e) =>
                    updatePlacement(entity.kind, entity.id, {
                      explicitText: e.target.value,
                    })
                  }
                />
              </div>
              <div className="field row">
                <label>关于跨中对称镜像</label>
                <input
                  type="checkbox"
                  checked={entity.placement.mirrorExplicit}
                  onChange={(e) =>
                    updatePlacement(entity.kind, entity.id, {
                      mirrorExplicit: e.target.checked,
                    })
                  }
                />
              </div>
            </>
          ) : null}

          <div className="placement-summary">
            <span>
              共 <strong>{positions.length}</strong> {unitLabel}
              {placementRes?.actualSpacing !== undefined
                ? ` · 实际间距 ${placementRes.actualSpacing} mm`
                : ''}
              {placementRes?.actualEndMargin !== undefined
                ? ` · 末端余 ${placementRes.actualEndMargin} mm`
                : ''}
            </span>
            {entity.placement.mode !== 'explicit' && positions.length > 0 ? (
              <button
                type="button"
                className="ghost-button compact-button"
                onClick={() =>
                  updatePlacement(entity.kind, entity.id, {
                    mode: 'explicit',
                    explicitText: positions.join(', '),
                    mirrorExplicit: false,
                  })
                }
                title="将当前算出的坐标转为指定坐标，便于逐个微调"
              >
                转为指定坐标
              </button>
            ) : null}
          </div>

          {positions.length ? (
            <div className="pos-chip-list">
              {positions.slice(0, 48).map((pos, idx) => {
                const out = pos < -1e-3 || pos > span + 1e-3;
                const activeCut = !isSkeleton && Math.abs(pos - capBeam.sectionX) <= 15;
                return (
                  <button
                    key={idx}
                    type="button"
                    className={`pos-chip ${out ? 'is-out' : ''} ${activeCut ? 'is-active' : ''}`}
                    onClick={() => {
                      if (!isSkeleton) setSectionX(pos);
                    }}
                    title={
                      isSkeleton
                        ? `第 ${idx + 1} 片骨架位于 Z = ${pos} mm`
                        : `点击在侧面图查看 X = ${pos} mm 处的箍筋`
                    }
                  >
                    {axisVar}={pos}
                  </button>
                );
              })}
              {positions.length > 48 ? (
                <span className="muted" style={{ padding: '2px 4px' }}>
                  …共 {positions.length} 个位置
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="section">
          <div className="section-title">
            内部钢筋组 ({entity.rebarGroups.filter((g) => g.kind === 'rebar').length})
          </div>
          <div className="subgroups-list">
            {entity.rebarGroups.map((g) => {
              const gRes = isSkeleton
                ? evalSk?.results[g.id]
                : evalSt?.previewResults[g.id];
              const cnt = gRes?.rebars?.length ?? 0;
              const hasErr = (gRes?.issues ?? []).some((i) => i.severity === 'error');
              return (
                <div
                  key={g.id}
                  className="subgroup-row"
                  onClick={() => enterEdit(entity.kind, entity.id, g.id)}
                >
                  <span
                    className="subgroup-dot"
                    style={{
                      background: g.color ?? (g.kind === 'guide' ? '#c084fc' : entity.color),
                    }}
                  />
                  <span className="subgroup-name">{g.name}</span>
                  <span className="subgroup-count">
                    {g.kind === 'guide' ? '辅助线' : `${cnt} 根`}
                  </span>
                  {hasErr ? <span className="badge error">!</span> : null}
                </div>
              );
            })}
          </div>
          <div className="capbeam-subgroup-actions">
            <button
              type="button"
              className="import-group-button"
              style={{ width: '100%' }}
              onClick={() => {
                enterEdit(entity.kind, entity.id);
                openTemplates();
              }}
            >
              + 从大样库导入钢筋
            </button>
            <button
              type="button"
              className="add-group-button"
              style={{ width: '100%' }}
              onClick={() => enterEdit(entity.kind, entity.id)}
            >
              进入{isSkeleton ? '骨架' : '箍筋'}配筋画布
            </button>
          </div>
        </div>

        <div className="section">
          <div className="section-title">检查 {issues.length ? `(${issues.length})` : ''}</div>
          {issues.length ? (
            issues.map((iss) => (
              <div key={iss.id} className={`issue-row ${iss.severity}`}>
                <span className="issue-code">{iss.code}</span>
                <span>{iss.message}</span>
              </div>
            ))
          ) : (
            <div className="muted">没有发现问题。</div>
          )}
        </div>
      </div>
    </aside>
  );
}

import { useEffect, useRef, useState } from 'react';
import type { GraphNode, Item, SegmentStep } from '../model';
import { bboxOfLoop, bboxOfRebars, chainLength } from '../geometry';
import { exposedParamNodesFor, exprInputCount, getNodeDef, getNodeInputs } from '../nodes';
import { segmentLabel } from '../simpleSegments';
import { useAppStore } from '../store';
import { saveItemToLibrary } from '../templates';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function MultiSelect({
  options,
  value,
  onChange,
  placeholder,
}: {
  options: Array<{ id: string; label: string }>;
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selected = options.filter((o) => value.includes(o.id));
  const summary =
    selected.length === 0
      ? placeholder
      : selected.length === 1
        ? selected[0].label
        : `${selected.length} 个：${selected.map((o) => o.label).join('、')}`;

  return (
    <div className="multi-select" ref={rootRef}>
      <button
        type="button"
        className={`multi-select-trigger ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={selected.length ? 'multi-select-value' : 'multi-select-placeholder'}>
          {summary}
        </span>
        <span className="multi-select-caret">▾</span>
      </button>
      {open ? (
        <div className="multi-select-popover">
          {options.length ? (
            options.map((o) => (
              <label className="multi-select-option" key={o.id}>
                <input
                  type="checkbox"
                  checked={value.includes(o.id)}
                  onChange={() =>
                    onChange(
                      value.includes(o.id)
                        ? value.filter((id) => id !== o.id)
                        : [...value, o.id],
                    )
                  }
                />
                <span>{o.label}</span>
              </label>
            ))
          ) : (
            <div className="multi-select-empty">没有可引用的前序钢筋组</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ItemInspector({ item }: { item: Item }) {
  const results = useAppStore((s) => s.results);
  const items = useAppStore((s) => s.items);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const selectNode = useAppStore((s) => s.selectNode);
  const evaluationMode = useAppStore((s) => s.evaluationMode);
  const dirty = useAppStore((s) => s.dirty);
  const showToast = useAppStore((s) => s.showToast);
  const [savingTemplate, setSavingTemplate] = useState(false);

  const result = results[item.id];
  const params = item.graph.nodes
    .filter(
      (n) =>
        (n.data.kind === 'param.number' || n.data.kind === 'param.point') &&
        n.data.props.exposed !== false,
    )
    .sort((a, b) => String(a.data.props.label).localeCompare(String(b.data.props.label)));
  const refs = item.graph.nodes.filter((n) => n.data.kind.startsWith('ref.'));
  const currentIndex = items.findIndex((i) => i.id === item.id);
  const earlier = items.slice(0, Math.max(0, currentIndex));
  const rebarTargets = earlier.filter((i) => i.kind === 'rebar');
  const paramTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'number').length > 0,
  );
  const pointTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'point').length > 0,
  );
  const issues = result?.issues ?? [];
  const construction = item.kind === 'construction' ? result?.construction : undefined;
  const rebars = item.kind === 'rebar' ? result?.rebars ?? [] : [];
  const totalLength = rebars.reduce((s, r) => s + chainLength(r.chain), 0);
  const bbox = construction
    ? bboxOfLoop(construction.outer)
    : rebars.length
      ? bboxOfRebars(rebars)
      : null;
  const pending = Boolean(dirty[item.id]);

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">
            {item.kind === 'construction' ? '构造线' : '钢筋组'}
            {pending ? <span className="badge pending">待运行</span> : null}
          </div>
          <input
            className="title-input"
            value={item.name}
            onChange={(e) => updateItemMeta(item.id, { name: e.target.value })}
          />
        </div>
        {item.kind === 'rebar' ? (
          <button
            className="ghost-button compact-button"
            disabled={savingTemplate}
            onClick={async () => {
              setSavingTemplate(true);
              try {
                const meta = await saveItemToLibrary(item.id);
                showToast(`已保存到模板库：${meta.name}`);
              } catch (e) {
                showToast(`保存模板失败：${e instanceof Error ? e.message : String(e)}`);
              } finally {
                setSavingTemplate(false);
              }
            }}
            title="保存到钢筋模板库，方便复用"
          >
            {savingTemplate ? '保存中…' : '保存模板'}
          </button>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">对象信息</div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        {item.kind === 'rebar' ? (
          <div className="field row">
            <label>颜色</label>
            <input
              type="color"
              value={item.color ?? '#f97316'}
              onChange={(e) => updateItemMeta(item.id, { color: e.target.value })}
            />
          </div>
        ) : null}
        <div className="stat-grid">
          {item.kind === 'construction' ? (
            <>
              <Stat label="曲线段" value={`${construction?.outer.curves.length ?? 0}`} />
              <Stat
                label="圆弧段"
                value={`${construction?.outer.curves.filter((c) => c.kind === 'arc').length ?? 0}`}
              />
            </>
          ) : (
            <>
              <Stat label="钢筋数量" value={`${rebars.length}`} />
              <Stat label="总长度" value={`${totalLength.toFixed(0)} mm`} />
            </>
          )}
          <Stat label="状态" value={result?.valid ? '有效' : '有错误'} />
        </div>
        {bbox ? (
          <div className="bbox">
            包围盒 {bbox.minX.toFixed(1)}, {bbox.minY.toFixed(1)} → {bbox.maxX.toFixed(1)},{' '}
            {bbox.maxY.toFixed(1)} mm
          </div>
        ) : null}
        {evaluationMode === 'manual' && pending ? (
          <div className="muted">手动模式：修改已记录，点击顶栏「运行」更新结果。</div>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">参数 {params.length ? `(${params.length})` : ''}</div>
        {params.length ? (
          params.map((node) =>
            node.data.kind === 'param.point' ? (
              <div className="param-point-row" key={node.id}>
                <div className="param-point-head">
                  <div className="param-label">
                    <span>{String(node.data.props.label ?? '控制点')}</span>
                    <code>{String(node.data.props.key ?? '')}</code>
                  </div>
                  <span className="param-unit">{String(node.data.props.unit ?? 'mm')}</span>
                </div>
                <div className="param-point-inputs">
                  <label className="xy-field">
                    <span>X</span>
                    <input
                      type="number"
                      value={Number(node.data.props.x ?? 0)}
                      step={node.data.props.step ?? 1}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { x: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label className="xy-field">
                    <span>Y</span>
                    <input
                      type="number"
                      value={Number(node.data.props.y ?? 0)}
                      step={node.data.props.step ?? 1}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { y: Number(e.target.value) })
                      }
                    />
                  </label>
                </div>
              </div>
            ) : (
              <div className="param-row" key={node.id}>
                <div className="param-label">
                  <span>{String(node.data.props.label ?? '参数')}</span>
                  <code>{String(node.data.props.key ?? '')}</code>
                </div>
                <div className="param-value">
                  <input
                    type="number"
                    value={Number(node.data.props.value ?? 0)}
                    min={node.data.props.min}
                    max={node.data.props.max}
                    step={node.data.props.step ?? 1}
                    onChange={(e) =>
                      updateNodeProps(item.id, node.id, { value: Number(e.target.value) })
                    }
                  />
                  <span>{String(node.data.props.unit ?? '')}</span>
                </div>
              </div>
            ),
          )
        ) : (
          <div className="muted">该对象没有暴露参数。可在节点图中添加「数值参数」或「控制点参数」节点。</div>
        )}
        {params.length ? (
          <div className="muted">参数来自节点图；控制点可在图形中直接拖动，修改后{ evaluationMode === 'auto' ? '立即重算。' : '等待运行。'}</div>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">引用 {refs.length ? `(${refs.length})` : ''}</div>
        {refs.length ? (
          refs.map((node) => {
            const customLabel = String(node.data.props.label ?? '').trim();
            const displayLabel = customLabel || getNodeDef(node.data.kind)?.label || node.data.kind;
            if (node.data.kind === 'ref.construction') {
              return (
                <div className="ref-card" key={node.id}>
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <button
                      className="icon-button"
                      onClick={() => selectNode(node.id)}
                      title="定位到节点图"
                    >
                      ↗
                    </button>
                  </div>
                  <div className="ref-card-fixed">构造线（固定）</div>
                </div>
              );
            }

            if (node.data.kind === 'ref.rebarGroup') {
              const targetId = String(node.data.props.targetItemId ?? '');
              const validTarget = rebarTargets.some((t) => t.id === targetId);
              return (
                <div className={`ref-card ${!validTarget ? 'is-unbound' : ''}`} key={node.id}>
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <button
                      className="icon-button"
                      onClick={() => selectNode(node.id)}
                      title="定位到节点图（可改显示名）"
                    >
                      ↗
                    </button>
                  </div>
                  <select
                    className="ref-select"
                    value={validTarget ? targetId : ''}
                    onChange={(e) =>
                      updateNodeProps(item.id, node.id, { targetItemId: e.target.value })
                    }
                  >
                    <option value="">未选择钢筋组</option>
                    {rebarTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            }

            if (node.data.kind === 'ref.rebarGroups') {
              const ids = Array.isArray(node.data.props.targetItemIds)
                ? node.data.props.targetItemIds.map((id: unknown) => String(id))
                : [];
              const validIds = ids.filter((id: string) =>
                rebarTargets.some((t) => t.id === id),
              );
              return (
                <div
                  className={`ref-card ${!validIds.length ? 'is-unbound' : ''}`}
                  key={node.id}
                >
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <button
                      className="icon-button"
                      onClick={() => selectNode(node.id)}
                      title="定位到节点图（可多选前序钢筋组）"
                    >
                      ↗
                    </button>
                  </div>
                  <MultiSelect
                    options={rebarTargets.map((t) => ({ id: t.id, label: t.name }))}
                    value={validIds}
                    onChange={(next) =>
                      updateNodeProps(item.id, node.id, { targetItemIds: next })
                    }
                    placeholder="未选择钢筋组"
                  />
                </div>
              );
            }

            if (node.data.kind === 'ref.param') {
              const targetId = String(node.data.props.targetItemId ?? '');
              const targetItem = paramTargets.find((t) => t.id === targetId);
              const targetParams = targetItem
                ? exposedParamNodesFor(targetItem.graph.nodes, 'number')
                : [];
              const paramKey = String(node.data.props.paramKey ?? '');
              const validParam = targetParams.some((p) => String(p.data.props.key ?? '') === paramKey);
              return (
                <div
                  className={`ref-card ${!targetItem || !validParam ? 'is-unbound' : ''}`}
                  key={node.id}
                >
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <button
                      className="icon-button"
                      onClick={() => selectNode(node.id)}
                      title="定位到节点图（可改显示名）"
                    >
                      ↗
                    </button>
                  </div>
                  <div className="ref-select-pair">
                    <select
                      className="ref-select"
                      value={targetItem ? targetId : ''}
                      onChange={(e) => {
                        const nextTarget = paramTargets.find((t) => t.id === e.target.value);
                        const firstParam = nextTarget
                          ? exposedParamNodesFor(nextTarget.graph.nodes, 'number')[0]
                          : undefined;
                        updateNodeProps(item.id, node.id, {
                          targetItemId: e.target.value,
                          paramKey: String(firstParam?.data.props.key ?? ''),
                        });
                      }}
                    >
                      <option value="">对象…</option>
                      {paramTargets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ref-select"
                      value={validParam ? paramKey : ''}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { paramKey: e.target.value })
                      }
                    >
                      <option value="">参数…</option>
                      {targetParams.map((p) => (
                        <option key={p.id} value={String(p.data.props.key)}>
                          {String(p.data.props.label ?? p.data.props.key)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            }

            if (node.data.kind === 'ref.point') {
              const targetId = String(node.data.props.targetItemId ?? '');
              const targetItem = pointTargets.find((t) => t.id === targetId);
              const targetPoints = targetItem
                ? exposedParamNodesFor(targetItem.graph.nodes, 'point')
                : [];
              const paramKey = String(node.data.props.paramKey ?? '');
              const validParam = targetPoints.some((p) => String(p.data.props.key ?? '') === paramKey);
              return (
                <div
                  className={`ref-card ${!targetItem || !validParam ? 'is-unbound' : ''}`}
                  key={node.id}
                >
                  <div className="ref-card-head">
                    <span className="ref-card-label">{displayLabel}</span>
                    <button
                      className="icon-button"
                      onClick={() => selectNode(node.id)}
                      title="定位到节点图（可改显示名）"
                    >
                      ↗
                    </button>
                  </div>
                  <div className="ref-select-pair">
                    <select
                      className="ref-select"
                      value={targetItem ? targetId : ''}
                      onChange={(e) => {
                        const nextTarget = pointTargets.find((t) => t.id === e.target.value);
                        const firstPoint = nextTarget
                          ? exposedParamNodesFor(nextTarget.graph.nodes, 'point')[0]
                          : undefined;
                        updateNodeProps(item.id, node.id, {
                          targetItemId: e.target.value,
                          paramKey: String(firstPoint?.data.props.key ?? ''),
                        });
                      }}
                    >
                      <option value="">对象…</option>
                      {pointTargets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ref-select"
                      value={validParam ? paramKey : ''}
                      onChange={(e) =>
                        updateNodeProps(item.id, node.id, { paramKey: e.target.value })
                      }
                    >
                      <option value="">控制点…</option>
                      {targetPoints.map((p) => (
                        <option key={p.id} value={String(p.data.props.key)}>
                          {String(p.data.props.label ?? p.data.props.key)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            }

            return null;
          })
        ) : (
          <div className="muted">该对象没有引用其他对象。</div>
        )}
      </div>

      <div className="section">
        <div className="section-title">检查 {issues.length ? `(${issues.length})` : ''}</div>
        {issues.length ? (
          issues.map((issue) => (
            <button
              key={issue.id}
              className={`issue-row ${issue.severity}`}
              onClick={() => issue.nodeId && selectNode(issue.nodeId)}
              disabled={!issue.nodeId}
            >
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </button>
          ))
        ) : (
          <div className="muted">没有发现问题。</div>
        )}
      </div>
    </div>
  );
}

function NodeInspector({ item, node }: { item: Item; node: GraphNode }) {
  const items = useAppStore((s) => s.items);
  const edges = item.graph.edges;
  const results = useAppStore((s) => s.results);
  const updateNodeProps = useAppStore((s) => s.updateNodeProps);
  const updateNodeValues = useAppStore((s) => s.updateNodeValues);
  const deleteNode = useAppStore((s) => s.deleteNode);
  const selectNode = useAppStore((s) => s.selectNode);

  const def = getNodeDef(node.data.kind);
  if (!def) return <div className="inspector">未知节点类型</div>;
  const inputPorts = getNodeInputs(def, node);

  const currentIndex = items.findIndex((i) => i.id === item.id);
  const earlier = items.slice(0, Math.max(0, currentIndex));
  const paramTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'number').length > 0,
  );
  const pointTargets = earlier.filter(
    (i) => exposedParamNodesFor(i.graph.nodes, 'point').length > 0,
  );
  const rebarTargets = earlier.filter((i) => i.kind === 'rebar');
  const targetItem = items.find((i) => i.id === node.data.props.targetItemId);
  const targetParams = targetItem
    ? exposedParamNodesFor(targetItem.graph.nodes, 'number')
    : [];
  const targetPoints = targetItem
    ? exposedParamNodesFor(targetItem.graph.nodes, 'point')
    : [];
  const nodeIssues = (results[item.id]?.issues ?? []).filter((i) => i.nodeId === node.id);

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">
            {def.category} · 节点 <code>{node.id}</code>
          </div>
          <div className="inspector-title">{def.label}</div>
        </div>
        <button className="icon-button" onClick={() => selectNode(null)} title="返回对象属性">
          ×
        </button>
      </div>

      {node.data.kind === 'param.number' ? (
        <div className="section">
          <div className="section-title">参数设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>参数键</label>
            <input value={String(node.data.props.key ?? '')} readOnly />
          </div>
          <div className="field">
            <label>数值</label>
            <input
              type="number"
              value={Number(node.data.props.value ?? 0)}
              onChange={(e) => updateNodeProps(item.id, node.id, { value: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>单位</label>
            <input
              value={String(node.data.props.unit ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { unit: e.target.value })}
            />
          </div>
          <div className="field row">
            <label>暴露到属性面板</label>
            <input
              type="checkbox"
              checked={node.data.props.exposed !== false}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { exposed: e.target.checked })
              }
            />
          </div>
        </div>
      ) : null}

      {node.data.kind === 'param.point' ? (
        <div className="section">
          <div className="section-title">控制点设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>参数键</label>
            <input value={String(node.data.props.key ?? '')} readOnly />
          </div>
          <div className="field-pair">
            <div className="field">
              <label>X</label>
              <input
                type="number"
                value={Number(node.data.props.x ?? 0)}
                step={node.data.props.step ?? 1}
                onChange={(e) => updateNodeProps(item.id, node.id, { x: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Y</label>
              <input
                type="number"
                value={Number(node.data.props.y ?? 0)}
                step={node.data.props.step ?? 1}
                onChange={(e) => updateNodeProps(item.id, node.id, { y: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="field-pair">
            <div className="field">
              <label>拖拽步进</label>
              <input
                type="number"
                min={0.1}
                step={1}
                value={Number(node.data.props.step ?? 1)}
                onChange={(e) =>
                  updateNodeProps(item.id, node.id, { step: Math.max(0.1, Number(e.target.value)) })
                }
              />
            </div>
            <div className="field">
              <label>单位</label>
              <input
                value={String(node.data.props.unit ?? 'mm')}
                onChange={(e) => updateNodeProps(item.id, node.id, { unit: e.target.value })}
              />
            </div>
          </div>
          <div className="field row">
            <label>暴露到图形与属性面板</label>
            <input
              type="checkbox"
              checked={node.data.props.exposed !== false}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { exposed: e.target.checked })
              }
            />
          </div>
        </div>
      ) : null}

      {node.data.kind === 'param.pass' ? (
        <div className="section">
          <div className="section-title">传递参数设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶筋起弯点、箍筋间距"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>参数键</label>
            <input value={String(node.data.props.key ?? '')} readOnly />
          </div>
          <div className="muted">
            把上游节点的计算结果以该参数键暴露，后续钢筋组可用「参数引用」节点引用；该节点无需连到输出。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'ref.param' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：盖梁宽、保护层"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>前序对象</label>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => {
                const nextTarget = items.find((i) => i.id === e.target.value);
                const firstParam = nextTarget
                  ? exposedParamNodesFor(nextTarget.graph.nodes, 'number')[0]
                  : undefined;
                updateNodeProps(item.id, node.id, {
                  targetItemId: e.target.value,
                  paramKey: String(firstParam?.data.props.key ?? ''),
                });
              }}
            >
              <option value="">未选择</option>
              {paramTargets.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>参数</label>
            <select
              value={String(node.data.props.paramKey ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { paramKey: e.target.value })}
            >
              <option value="">未选择</option>
              {targetParams.map((n) => (
                <option key={n.id} value={String(n.data.props.key)}>
                  {String(n.data.props.label ?? n.data.props.key)}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">可选前序对象的数值参数或「传递参数」节点；自定义显示名后，在图形视图的属性栏即可直接识别并下拉切换。</div>
        </div>
      ) : null}

      {node.data.kind === 'ref.point' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶部控制点、左侧控制点"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>前序对象</label>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => {
                const nextTarget = items.find((i) => i.id === e.target.value);
                const firstPoint = nextTarget
                  ? exposedParamNodesFor(nextTarget.graph.nodes, 'point')[0]
                  : undefined;
                updateNodeProps(item.id, node.id, {
                  targetItemId: e.target.value,
                  paramKey: String(firstPoint?.data.props.key ?? ''),
                });
              }}
            >
              <option value="">未选择</option>
              {pointTargets.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>控制点</label>
            <select
              value={String(node.data.props.paramKey ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { paramKey: e.target.value })}
            >
              <option value="">未选择</option>
              {targetPoints.map((n) => (
                <option key={n.id} value={String(n.data.props.key)}>
                  {String(n.data.props.label ?? n.data.props.key)}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">引用前序对象中暴露的「控制点参数」，输出可直接接入几何节点。</div>
        </div>
      ) : null}

      {node.data.kind === 'ref.rebarGroup' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶筋、底筋、箍筋"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>前序钢筋组</label>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { targetItemId: e.target.value })}
            >
              <option value="">未选择</option>
              {rebarTargets.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="muted">自定义显示名后，保存为模板复用时在属性栏即可一键下拉重新绑定。</div>
        </div>
      ) : null}

      {node.data.kind === 'ref.rebarGroups' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>显示名</label>
            <input
              placeholder="例如：顶筋 + 底筋"
              value={String(node.data.props.label ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { label: e.target.value })}
            />
          </div>
          <div className="field">
            <label>前序钢筋组（可多选）</label>
            <MultiSelect
              options={rebarTargets.map((i) => ({ id: i.id, label: i.name }))}
              value={
                Array.isArray(node.data.props.targetItemIds)
                  ? node.data.props.targetItemIds.map((id: unknown) => String(id))
                  : []
              }
              onChange={(ids) => updateNodeProps(item.id, node.id, { targetItemIds: ids })}
              placeholder="未选择"
            />
          </div>
          <div className="muted">按勾选顺序合并各钢筋组的钢筋列表，仅可选择列表中更靠前的钢筋组。</div>
        </div>
      ) : null}

      {node.data.kind === 'geom.rayFirstHit' ? (
        <div className="section">
          <div className="section-title">投影设置</div>
          <div className="field">
            <label>退距方式</label>
            <select
              value={String(node.data.props.clearanceMode ?? 'normal')}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { clearanceMode: e.target.value })
              }
            >
              <option value="normal">垂直净距（点到目标垂距 = 退距）</option>
              <option value="alongRay">沿射线回退（沿反方向退固定距离）</option>
            </select>
          </div>
          <div className="field">
            <label>切向朝向</label>
            <select
              value={String(node.data.props.tangentSide ?? 'right')}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { tangentSide: e.target.value })
              }
            >
              <option value="right">右转（沿射线面向目标向右）</option>
              <option value="left">左转（沿射线面向目标向左）</option>
              <option value="alongRay">顺射线滑移（与射线呈锐角）</option>
            </select>
          </div>
          <div className="muted">
            几何体端口支持多连，按退距后最近落点取首个命中；若不同目标净距不同，可先经过「净距目标」节点。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'geom.clearanceTarget' ? (
        <div className="section">
          <div className="section-title">说明</div>
          <div className="muted">
            为单个几何体指定独立净距后接入「沿向量投影」。勾选「含钢筋半径」时，命中钢筋会自动额外叠加被交钢筋半径（d/2）。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.start' ? (
        <div className="section">
          <div className="section-title">路径起点设置</div>
          <div className="field">
            <label>初始定向方式</label>
            <select
              value={String(node.data.props.dirMode ?? 'angle')}
              onChange={(e) => updateNodeProps(item.id, node.id, { dirMode: e.target.value })}
            >
              <option value="angle">按角度 (°)：0°向右，90°向上</option>
              <option value="vector">按方向向量</option>
            </select>
          </div>
          <div className="muted">
            开启一条可连续拼接的钢筋路径；弯弧半径大于 0 时，后续直线折角会自动按半径倒圆，填 0 保留尖角。路径输出可直接连入「钢筋组」或「钢筋组输出」。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.straight' ? (
        <div className="section">
          <div className="section-title">直线段设置</div>
          <div className="field">
            <label>止点模式</label>
            <select
              value={String(node.data.props.mode ?? 'length')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              <option value="length">定长延伸（转角 + 长度）</option>
              <option value="toPoint">连到目标点</option>
              <option value="hit">撞停投影（遇构造线/钢筋按退距截停）</option>
              <option value="alignX">对齐到指定 X 坐标</option>
              <option value="alignY">对齐到指定 Y 坐标</option>
            </select>
          </div>
          {node.data.props.mode === 'hit' ? (
            <>
              <div className="field">
                <label>退距方式</label>
                <select
                  value={String(node.data.props.clearanceMode ?? 'normal')}
                  onChange={(e) =>
                    updateNodeProps(item.id, node.id, { clearanceMode: e.target.value })
                  }
                >
                  <option value="normal">垂直净距（点到目标垂距 = 退距）</option>
                  <option value="alongRay">沿射线回退</option>
                </select>
              </div>
              <div className="field">
                <label>撞后切向（游标转向）</label>
                <select
                  value={String(node.data.props.afterHitTangent ?? 'keep')}
                  onChange={(e) =>
                    updateNodeProps(item.id, node.id, { afterHitTangent: e.target.value })
                  }
                >
                  <option value="keep">保持原前进方向</option>
                  <option value="right">转为目标切向 · 右转（面向目标向右）</option>
                  <option value="left">转为目标切向 · 左转（面向目标向左）</option>
                  <option value="alongRay">转为目标切向 · 顺来向滑移</option>
                </select>
              </div>
            </>
          ) : null}
          <div className="muted">
            转角为相对当前前进方向的偏转角：正值左转（逆时针），负值右转（顺时针），0 为直行。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.crank' ? (
        <div className="section">
          <div className="section-title">弯起段设置</div>
          <div className="field">
            <label>弯起形式</label>
            <select
              value={String(node.data.props.pattern ?? 'hat')}
              onChange={(e) => updateNodeProps(item.id, node.id, { pattern: e.target.value })}
            >
              <option value="hat">对称帽形弯起（斜上 + 顶平 + 斜下）</option>
              <option value="single">单侧斜弯抬升（斜上 + 顶平）</option>
            </select>
          </div>
          <div className="field">
            <label>弯起朝向</label>
            <select
              value={String(node.data.props.side ?? 'left')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="left">左侧 / 向上抬升</option>
              <option value="right">右侧 / 向下弯起</option>
            </select>
          </div>
          <div className="muted">
            顶平段长填 0 可生成倒 V 形弯起（配合弯弧半径自动形成圆弧顶）。帽形弯起结束后自动恢复原前进方向。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.arc' ? (
        <div className="section">
          <div className="section-title">圆弧段设置</div>
          <div className="field">
            <label>圆弧模式</label>
            <select
              value={String(node.data.props.mode ?? 'tangent')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              <option value="tangent">相切圆弧（半径 + 圆心角）</option>
              <option value="chordSagitta">弦长 + 矢高（大半径缓曲线）</option>
              <option value="threePoint">续接三点圆弧（自动接当前末端）</option>
            </select>
          </div>
          {node.data.props.mode !== 'threePoint' ? (
            <div className="field">
              <label>弯曲方向</label>
              <select
                value={String(node.data.props.side ?? 'left')}
                onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
              >
                <option value="left">左转 / 向上凸</option>
                <option value="right">右转 / 向下凸</option>
              </select>
            </div>
          ) : null}
          <div className="muted">
            相切模式自动与前一段平滑相切；弦长+矢高模式适合桥梁竖曲线、拱筋等大半径圆弧。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.hook' ? (
        <div className="section">
          <div className="section-title">标准弯钩设置</div>
          <div className="field">
            <label>弯钩样式</label>
            <select
              value={String(node.data.props.hookType ?? '180')}
              onChange={(e) => updateNodeProps(item.id, node.id, { hookType: e.target.value })}
            >
              <option value="90">90° 直钩</option>
              <option value="135">135° 抗震钩</option>
              <option value="180">180° 半圆回弯钩</option>
            </select>
          </div>
          <div className="field">
            <label>应用位置</label>
            <select
              value={String(node.data.props.position ?? 'both')}
              onChange={(e) => updateNodeProps(item.id, node.id, { position: e.target.value })}
            >
              <option value="both">首尾双端</option>
              <option value="end">仅尾端</option>
              <option value="start">仅首端</option>
            </select>
          </div>
          <div className="field">
            <label>弯折朝向</label>
            <select
              value={String(node.data.props.side ?? 'left')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="left">左侧 / 同向内弯</option>
              <option value="right">右侧 / 同向外弯</option>
            </select>
          </div>
          <div className="muted">
            平直段填 0 时按规范默认取值（90°取 5d、135°取 10d、180°取 3d）；弯弧半径填 0 时继承路径弯弧半径或取 2.5d。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.mirrorComplete' ? (
        <div className="section">
          <div className="section-title">对称补全设置</div>
          <div className="field">
            <label>对称轴方式</label>
            <select
              value={String(node.data.props.axisMode ?? 'vertical')}
              onChange={(e) => updateNodeProps(item.id, node.id, { axisMode: e.target.value })}
            >
              <option value="vertical">竖直轴 (X = 常数)</option>
              <option value="horizontal">水平轴 (Y = 常数)</option>
              <option value="twoPoints">两点定轴</option>
            </select>
          </div>
          <div className="field">
            <label>对称连接端</label>
            <select
              value={String(node.data.props.joinAt ?? 'start')}
              onChange={(e) => updateNodeProps(item.id, node.id, { joinAt: e.target.value })}
            >
              <option value="start">从起点侧镜像连接（适合从对称轴起笔）</option>
              <option value="end">从末端侧镜像连接（适合画到对称轴结束）</option>
            </select>
          </div>
          <div className="muted">
            只需拼出半根钢筋即可自动镜像并焊成一根连续钢筋；若端腿越过对称轴再镜像，可直接形成 X 形交叉八字脚。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.close' ? (
        <div className="section">
          <div className="section-title">闭合收口设置</div>
          <div className="field">
            <label>收口样式</label>
            <select
              value={String(node.data.props.closeType ?? 'direct')}
              onChange={(e) => updateNodeProps(item.id, node.id, { closeType: e.target.value })}
            >
              <option value="direct">直接封闭（连回起点）</option>
              <option value="hook135">135° 双弯钩闭合（标准箍筋接头）</option>
              <option value="crossOverlap">交叉出头闭合（护栏/瓶形箍接头）</option>
              <option value="arc">圆弧封闭（跑道形/圆弧封口）</option>
            </select>
          </div>
          {node.data.props.closeType === 'hook135' ? (
            <div className="field">
              <label>弯钩方向</label>
              <select
                value={String(node.data.props.hookSide ?? 'inward')}
                onChange={(e) => updateNodeProps(item.id, node.id, { hookSide: e.target.value })}
              >
                <option value="inward">向内</option>
                <option value="outward">向外</option>
              </select>
            </div>
          ) : null}
          <div className="muted">
            将开放路径收口闭合，支持普通闭合、135° 双弯钩、角点交叉出头及相切圆弧封闭。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.stirrup' ? (
        <div className="section">
          <div className="section-title">轮廓箍筋设置</div>
          <div className="field">
            <label>接头 / 开口样式</label>
            <select
              value={String(node.data.props.jointType ?? 'hook135')}
              onChange={(e) => updateNodeProps(item.id, node.id, { jointType: e.target.value })}
            >
              <option value="hook135">135° 双弯钩闭合箍</option>
              <option value="closed">纯闭合箍筋</option>
              <option value="crossOverlap">角点交叉出头箍</option>
              <option value="openTopOut">顶部开口外撇脚</option>
              <option value="openBottomIn">底部开口内折留缝</option>
            </select>
          </div>
          <div className="muted">
            直接基于构造线或任意闭合轮廓按保护层内偏移生成箍筋；修改「接头索引」可切换弯钩/开口所在的角点或边。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.startOnEdge' ? (
        <div className="section">
          <div className="section-title">贴边起笔设置</div>
          <div className="field">
            <label>沿边前进方向</label>
            <select
              value={String(node.data.props.direction ?? 'ccw')}
              onChange={(e) => updateNodeProps(item.id, node.id, { direction: e.target.value })}
            >
              <option value="ccw">逆时针（默认轮廓方向）</option>
              <option value="cw">顺时针（反向沿该边）</option>
            </select>
          </div>
          <div className="field">
            <label>起笔定位方式</label>
            <select
              value={String(node.data.props.offsetMode ?? 'distance')}
              onChange={(e) => updateNodeProps(item.id, node.id, { offsetMode: e.target.value })}
            >
              <option value="distance">距起端固定距离 (mm)</option>
              <option value="ratio">沿边比例 (0 ~ 1)</option>
            </select>
          </div>
          <div className="muted">
            自动在构造线（或其保护层内偏移轮廓）的指定边上取起笔点和沿边切向，适合与构造线联动的底筋、顶筋和斜底托筋。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.followEdge' ? (
        <div className="section">
          <div className="section-title">沿轮廓贴边设置</div>
          <div className="field">
            <label>沿轮廓绕向</label>
            <select
              value={String(node.data.props.direction ?? 'ccw')}
              onChange={(e) => updateNodeProps(item.id, node.id, { direction: e.target.value })}
            >
              <option value="ccw">逆时针</option>
              <option value="cw">顺时针</option>
            </select>
          </div>
          <div className="field">
            <label>终止条件</label>
            <select
              value={String(node.data.props.stopMode ?? 'edges')}
              onChange={(e) => updateNodeProps(item.id, node.id, { stopMode: e.target.value })}
            >
              <option value="edges">走过指定边数（支持末边退距）</option>
              <option value="distance">沿边走过指定总长度 (mm)</option>
              <option value="toPoint">沿边走到目标点最近投影处</option>
            </select>
          </div>
          <div className="muted">
            从当前路径末端吸附到轮廓（或内偏移轮廓）并沿边界连续行走，支持直线与圆弧边，转角自动按路径弯弧半径倒圆。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.detour' ? (
        <div className="section">
          <div className="section-title">避让凹槽设置</div>
          <div className="field">
            <label>凹槽形状</label>
            <select
              value={String(node.data.props.shape ?? 'trapezoid')}
              onChange={(e) => updateNodeProps(item.id, node.id, { shape: e.target.value })}
            >
              <option value="trapezoid">折线梯形凹槽（带自动弯折倒圆）</option>
              <option value="arc">平滑 S 形双切圆弧槽（波浪让位）</option>
            </select>
          </div>
          <div className="field">
            <label>避让偏移方向</label>
            <select
              value={String(node.data.props.side ?? 'right')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="right">右侧 / 向下凹</option>
              <option value="left">左侧 / 向上凸</option>
            </select>
          </div>
          <div className="muted">
            用于绕过预应力波纹管、预留孔洞或交叉钢筋；凹槽结束后自动回到原轴线并保持原前进方向。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.nestedArray' ? (
        <div className="section">
          <div className="section-title">偏移嵌套阵列设置</div>
          <div className="field">
            <label>嵌套偏移方向</label>
            <select
              value={String(node.data.props.side ?? 'right')}
              onChange={(e) => updateNodeProps(item.id, node.id, { side: e.target.value })}
            >
              <option value="right">右侧（常见向下 / 向内侧嵌套）</option>
              <option value="left">左侧（常见向上 / 向外侧嵌套）</option>
            </select>
          </div>
          <div className="muted">
            按法向层间距生成多层同心/平行嵌套钢筋（适合多层弯起筋、多层 U 形筋）；小弯弧向内收缩时自动转为直线斜接，并支持设置「逐层端缩」使内层两端逐级收短。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.segmentedArray' ? (
        <div className="section">
          <div className="section-title">分段间距阵列设置</div>
          <div className="field">
            <label>分段规格</label>
            <input
              placeholder="例如：5*100 + 10*150 + 5*100"
              value={String(node.data.props.spec ?? '')}
              onChange={(e) => updateNodeProps(item.id, node.id, { spec: e.target.value })}
            />
          </div>
          <div className="field row">
            <label>自动对称镜像后半段</label>
            <input
              type="checkbox"
              checked={Boolean(node.data.props.symmetric)}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { symmetric: e.target.checked })
              }
            />
          </div>
          <div className="field">
            <label>排布定向方式</label>
            <select
              value={String(node.data.props.dirMode ?? 'angle')}
              onChange={(e) => updateNodeProps(item.id, node.id, { dirMode: e.target.value })}
            >
              <option value="angle">按角度 (°)</option>
              <option value="vector">按方向向量</option>
            </select>
          </div>
          <div className="muted">
            格式支持 <code>数量*间距</code>（也支持 <code>×</code> 或 <code>x</code>），多段用 <code>+</code>、逗号或空格分隔；相邻分区自动共用分界钢筋不重复生成，同时输出总道数与总跨度。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.tangentBend' ? (
        <div className="section">
          <div className="section-title">贴靠弯弧段设置</div>
          <div className="field">
            <label>贴靠后出射方式</label>
            <select
              value={String(node.data.props.exitMode ?? 'symmetric')}
              onChange={(e) => updateNodeProps(item.id, node.id, { exitMode: e.target.value })}
            >
              <option value="symmetric">对称折离（按相同折角折回）</option>
              <option value="angle">指定折离角（自由控制出射角度）</option>
              <option value="follow">贴靠后沿目标直行（不再折离）</option>
            </select>
          </div>
          <div className="field">
            <label>贴靠切向朝向</label>
            <select
              value={String(node.data.props.tangentSide ?? 'alongRay')}
              onChange={(e) => updateNodeProps(item.id, node.id, { tangentSide: e.target.value })}
            >
              <option value="alongRay">顺来向滑移（自动选钝角平顺方向）</option>
              <option value="right">贴目标右转（面向目标向右）</option>
              <option value="left">贴目标左转（面向目标向左）</option>
            </select>
          </div>
          <div className="muted">
            保证弯弧外缘顶点严格相切于目标钢筋或构造线（不会出现尖角撞停倒圆后的悬空问题）。贴靠平段填 0 为单圆弧贴顶（如 N4），填正数则先贴顶走平段再折离（如 N3/N5）。配合「净距目标」勾选「含钢筋半径」并勾选本节点「含本筋半径」，额外净距填 0 即可严格外缘相贴。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'seg.joinPaths' ? (
        <div className="section">
          <div className="section-title">路径合并设置</div>
          <div className="field">
            <label>端点拼接方式</label>
            <select
              value={String(node.data.props.mode ?? 'auto')}
              onChange={(e) => updateNodeProps(item.id, node.id, { mode: e.target.value })}
            >
              <option value="auto">自动匹配最近端点</option>
              <option value="startToStart">同起点双向合并（自动反转路径 A）</option>
              <option value="endToStart">A 尾接 B 头（顺序连接）</option>
              <option value="endToEnd">A 尾接 B 尾（自动反转路径 B）</option>
            </select>
          </div>
          <div className="muted">
            适合从墩中心线/顶部切点分别向左、向右画出左右不对称的两支路径后焊成一根连续钢筋；接缝处若为同心同半径相切圆弧，会自动合并为整段圆弧。
          </div>
        </div>
      ) : null}

      {node.data.kind === 'math.expr' ? (
        <div className="section">
          <div className="section-title">表达式设置</div>
          <div className="field">
            <label>表达式</label>
            <input
              placeholder="例如：(a + b) / 2 或 hypot(a, b)"
              value={String(node.data.props.expression ?? '')}
              onChange={(e) =>
                updateNodeProps(item.id, node.id, { expression: e.target.value })
              }
            />
          </div>
          <div className="field row">
            <label>输入变量数（a ~ i）</label>
            <div className="node-stepper">
              <button
                type="button"
                className="stepper-btn"
                disabled={exprInputCount(node) <= 1}
                onClick={() =>
                  updateNodeProps(item.id, node.id, {
                    inputCount: Math.max(1, exprInputCount(node) - 1),
                  })
                }
              >
                -
              </button>
              <span className="stepper-count">{exprInputCount(node)}</span>
              <button
                type="button"
                className="stepper-btn"
                disabled={exprInputCount(node) >= 9}
                onClick={() =>
                  updateNodeProps(item.id, node.id, {
                    inputCount: Math.min(9, exprInputCount(node) + 1),
                  })
                }
              >
                +
              </button>
            </div>
          </div>
          <div className="muted">
            支持 + - * / % ^ ()、变量 a~i（不区分大小写）、常量 pi，以及 abs、sqrt、min、max、hypot、pow、round、floor、ceil、sin/cos/tan、sind/cosd/tand（角度制）等函数。
          </div>
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">输入</div>
        {inputPorts.length ? (
          inputPorts.map((port) => {
            const incoming = edges.filter(
              (e) => e.target === node.id && e.targetHandle === port.name,
            );
            const connected = incoming.length > 0;
            const literal = node.data.values?.[port.name];
            return (
              <div className="field" key={port.name}>
                <label>
                  {port.label}
                  {port.variadic ? <span className="tiny">（多连）</span> : null}
                </label>
                {connected ? (
                  <div className="connected">
                    已连接 {port.variadic ? `${incoming.length} 条` : ''}
                  </div>
                ) : port.type === 'number' ? (
                  <input
                    type="number"
                    value={Number(literal ?? port.default ?? 0)}
                    onChange={(e) =>
                      updateNodeValues(item.id, node.id, {
                        [port.name]: Number(e.target.value),
                      })
                    }
                  />
                ) : port.type === 'boolean' ? (
                  <input
                    type="checkbox"
                    checked={Boolean(literal ?? port.default)}
                    onChange={(e) =>
                      updateNodeValues(item.id, node.id, {
                        [port.name]: e.target.checked,
                      })
                    }
                  />
                ) : (
                  <div className="connected">未连接</div>
                )}
              </div>
            );
          })
        ) : (
          <div className="muted">该节点没有输入。</div>
        )}
      </div>

      <div className="section">
        <div className="section-title">检查 {nodeIssues.length ? `(${nodeIssues.length})` : ''}</div>
        {nodeIssues.length ? (
          nodeIssues.map((issue) => (
            <div key={issue.id} className={`issue-row ${issue.severity}`}>
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </div>
          ))
        ) : (
          <div className="muted">该节点没有发现问题。</div>
        )}
      </div>

      <button className="danger-button" onClick={() => deleteNode(item.id, node.id)}>
        删除节点
      </button>
    </div>
  );
}

function CapBeamVirtualConstructionInspector({ item }: { item: Item }) {
  const capBeam = useAppStore((s) => s.capBeam);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const results = useAppStore((s) => s.results);
  const updateCapBeamParams = useAppStore((s) => s.updateCapBeamParams);
  const setCapBeamSectionX = useAppStore((s) => s.setCapBeamSectionX);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const p = capBeam.params;
  const construction = results[item.id]?.construction;

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">
            {capBeamEditing?.kind === 'stirrup' ? '盖梁截面轮廓' : '盖梁立面轮廓'}
          </div>
          <div className="inspector-title">{item.name}</div>
        </div>
      </div>

      <div className="section">
        <div className="section-title">轮廓显示</div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        <div className="stat-grid">
          <Stat label="轮廓边数" value={`${construction?.outer.curves.length ?? 0}`} />
          <Stat
            label={capBeamEditing?.kind === 'stirrup' ? '当前截面高' : '盖梁全高'}
            value={`${Math.round(
              capBeamEditing?.kind === 'stirrup' ? evaluated.sectionHeight : p.height,
            )} mm`}
          />
        </div>
      </div>

      {capBeamEditing?.kind === 'stirrup' ? (
        <div className="section">
          <div className="section-title">预览截面位置 (X)</div>
          <div className="param-row">
            <div className="param-label">
              <span>截面位置 X</span>
              <code>{evaluated.sectionYBottom > 0.5 ? '斜底段' : '平底段'}</code>
            </div>
            <div className="param-value">
              <input
                type="number"
                min={0}
                max={p.length}
                step={10}
                value={Math.round(capBeam.sectionX)}
                onChange={(e) => setCapBeamSectionX(Number(e.target.value))}
              />
              <span>mm</span>
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(1, p.length)}
            step={10}
            value={capBeam.sectionX}
            onChange={(e) => setCapBeamSectionX(Number(e.target.value))}
            style={{ width: '100%', marginTop: 6 }}
          />
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">盖梁外形参数 (联动)</div>
        {(
          [
            ['length', '盖梁长度', p.length],
            ['height', '盖梁高度', p.height],
            ['chamferWidth', '倒角宽度', p.chamferWidth],
            ['chamferHeight', '倒角高度', p.chamferHeight],
            ['width', '盖梁宽度', p.width],
          ] as const
        ).map(([key, label, val]) => (
          <div className="param-row" key={key}>
            <div className="param-label">
              <span>{label}</span>
              <code>{key}</code>
            </div>
            <div className="param-value">
              <input
                type="number"
                min={key.startsWith('chamfer') ? 0 : 100}
                step={50}
                value={val}
                onChange={(e) => updateCapBeamParams({ [key]: Number(e.target.value) })}
              />
              <span>mm</span>
            </div>
          </div>
        ))}
        <div className="muted" style={{ marginTop: 6 }}>
          钢筋组节点图中可通过「参数引用」节点直接引用盖梁长度、高度、倒角与当前截面高度。
        </div>
      </div>
    </div>
  );
}

function SegmentInspector({ item, segment }: { item: Item; segment: SegmentStep }) {
  const results = useAppStore((s) => s.results);
  const items = useAppStore((s) => s.items);
  const updateSegment = useAppStore((s) => s.updateSegment);
  const deleteSegment = useAppStore((s) => s.deleteSegment);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const selectSegment = useAppStore((s) => s.selectSegment);
  const evaluationMode = useAppStore((s) => s.evaluationMode);
  const dirty = useAppStore((s) => s.dirty);

  const result = results[item.id];
  const rebars = result?.rebars ?? [];
  const totalLength = rebars.reduce((sum, r) => sum + chainLength(r.chain), 0);
  const bbox = rebars.length ? bboxOfRebars(rebars) : null;
  const issues = result?.issues ?? [];
  const pending = Boolean(dirty[item.id]);
  const deletable = segment.kind !== 'start' && segment.kind !== 'close';
  const currentIndex = items.findIndex((i) => i.id === item.id);
  const geometryTargets = items
    .slice(0, Math.max(0, currentIndex))
    .filter((i) => i.kind === 'rebar');
  const update = (patch: Record<string, unknown>) =>
    updateSegment(item.id, segment.id, patch);

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-eyebrow">
            钢筋组 · {segmentLabel(segment.kind)}
            {pending ? <span className="badge pending">待运行</span> : null}
          </div>
          <input
            className="title-input"
            value={item.name}
            onChange={(e) => updateItemMeta(item.id, { name: e.target.value })}
          />
        </div>
        {deletable ? (
          <button
            className="icon-button danger"
            title="删除该段落"
            onClick={() => deleteSegment(item.id, segment.id)}
          >
            ×
          </button>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">段落参数</div>
        {segment.kind !== 'start' && segment.kind !== 'close' ? (
          <>
            <div className="field row">
              <label>辅助线（不计入钢筋）</label>
              <input
                type="checkbox"
                checked={segment.auxiliary === true}
                onChange={(e) => update({ auxiliary: e.target.checked })}
              />
            </div>
            {segment.auxiliary ? (
              <div className="muted">
                该段只用于确定后续段落的位置/方向，不写入钢筋曲线，也不参与倒圆。
              </div>
            ) : null}
          </>
        ) : null}
        {segment.kind === 'start' ? (
          <>
            <div className="field-pair">
              <div className="field">
                <label>X</label>
                <input
                  type="number"
                  value={segment.origin.x}
                  step={1}
                  onChange={(e) =>
                    update({ origin: { x: Number(e.target.value), y: segment.origin.y } })
                  }
                />
              </div>
              <div className="field">
                <label>Y</label>
                <input
                  type="number"
                  value={segment.origin.y}
                  step={1}
                  onChange={(e) =>
                    update({ origin: { x: segment.origin.x, y: Number(e.target.value) } })
                  }
                />
              </div>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>初始角度 (°)</label>
                <input
                  type="number"
                  value={segment.angleDeg}
                  step={1}
                  onChange={(e) => update({ angleDeg: Number(e.target.value) })}
                />
              </div>
              <div className="field">
                <label>钢筋直径</label>
                <input
                  type="number"
                  value={segment.diameter}
                  min={1}
                  step={1}
                  onChange={(e) => update({ diameter: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="field">
              <label>弯弧半径（0 = 尖角）</label>
              <input
                type="number"
                value={segment.bendRadius}
                min={0}
                step={1}
                onChange={(e) => update({ bendRadius: Number(e.target.value) })}
              />
            </div>
            <div className="muted">起点可在画布上直接拖拽，Shift 以 10mm 步进吸附。</div>
          </>
        ) : null}

        {segment.kind === 'straight' ? (
          <>
            <div className="field">
              <label>直线方式</label>
              <select value={segment.mode} onChange={(e) => update({ mode: e.target.value })}>
                <option value="length">按长度</option>
                <option value="toPoint">到目标点</option>
                <option value="hit">撞停目标几何</option>
                <option value="alignX">对齐目标 X</option>
                <option value="alignY">对齐目标 Y</option>
              </select>
            </div>
            {segment.mode === 'length' ? (
              <div className="field">
                <label>长度</label>
                <input
                  type="number"
                  value={segment.length}
                  min={1}
                  step={10}
                  onChange={(e) => update({ length: Number(e.target.value) })}
                />
              </div>
            ) : null}
            {segment.mode === 'toPoint' ? (
              <div className="field-pair">
                <div className="field">
                  <label>目标点 X</label>
                  <input
                    type="number"
                    value={segment.target.x}
                    step={1}
                    onChange={(e) =>
                      update({ target: { x: Number(e.target.value), y: segment.target.y } })
                    }
                  />
                </div>
                <div className="field">
                  <label>目标点 Y</label>
                  <input
                    type="number"
                    value={segment.target.y}
                    step={1}
                    onChange={(e) =>
                      update({ target: { x: segment.target.x, y: Number(e.target.value) } })
                    }
                  />
                </div>
              </div>
            ) : null}
            {segment.mode === 'hit' ? (
              <>
                <div className="field">
                  <label>目标几何</label>
                  <select
                    value={segment.targetItemId}
                    onChange={(e) => update({ targetItemId: e.target.value })}
                  >
                    <option value="">构造线</option>
                    {geometryTargets.map((target) => (
                      <option key={target.id} value={target.id}>
                        {target.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-pair">
                  <div className="field">
                    <label>来向转角 (°)</label>
                    <input
                      type="number"
                      value={segment.turnAngle}
                      step={5}
                      onChange={(e) => update({ turnAngle: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>退距</label>
                    <input
                      type="number"
                      value={segment.clearance}
                      min={0}
                      step={5}
                      onChange={(e) => update({ clearance: Number(e.target.value) })}
                    />
                  </div>
                </div>
                <div className="field row">
                  <label>含本筋半径</label>
                  <input
                    type="checkbox"
                    checked={segment.includeSelfRadius}
                    onChange={(e) => update({ includeSelfRadius: e.target.checked })}
                  />
                </div>
                <div className="field">
                  <label>命中后切向</label>
                  <select
                    value={segment.afterHitTangent}
                    onChange={(e) => update({ afterHitTangent: e.target.value })}
                  >
                    <option value="keep">保持原方向</option>
                    <option value="alongRay">顺射线滑移</option>
                    <option value="right">右转</option>
                    <option value="left">左转</option>
                  </select>
                </div>
              </>
            ) : null}
            {segment.mode === 'alignX' ? (
              <div className="field-pair">
                <div className="field">
                  <label>目标 X</label>
                  <input
                    type="number"
                    value={segment.targetX}
                    step={1}
                    onChange={(e) => update({ targetX: Number(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label>来向转角 (°)</label>
                  <input
                    type="number"
                    value={segment.turnAngle}
                    step={5}
                    onChange={(e) => update({ turnAngle: Number(e.target.value) })}
                  />
                </div>
              </div>
            ) : null}
            {segment.mode === 'alignY' ? (
              <div className="field-pair">
                <div className="field">
                  <label>目标 Y</label>
                  <input
                    type="number"
                    value={segment.targetY}
                    step={1}
                    onChange={(e) => update({ targetY: Number(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label>来向转角 (°)</label>
                  <input
                    type="number"
                    value={segment.turnAngle}
                    step={5}
                    onChange={(e) => update({ turnAngle: Number(e.target.value) })}
                  />
                </div>
              </div>
            ) : null}
            {segment.mode === 'length' ? (
              <div className="field">
                <label>转向角 (°)</label>
                <input
                  type="number"
                  value={segment.turnAngle}
                  step={5}
                  onChange={(e) => update({ turnAngle: Number(e.target.value) })}
                />
              </div>
            ) : null}
            <div className="muted">正值左转、负值右转；撞停模式会沿当前方向延伸到目标几何退距处。</div>
          </>
        ) : null}

        {segment.kind === 'arc' ? (
          <>
            <div className="field">
              <label>圆弧方式</label>
              <select value={segment.mode} onChange={(e) => update({ mode: e.target.value })}>
                <option value="tangent">相切圆弧</option>
                <option value="chordSagitta">弦长 + 矢高</option>
                <option value="threePoint">三点圆弧</option>
              </select>
            </div>
            {segment.mode === 'tangent' ? (
              <>
                <div className="field">
                  <label>圆弧半径</label>
                  <input
                    type="number"
                    value={segment.radius}
                    min={1}
                    step={10}
                    onChange={(e) => update({ radius: Number(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label>圆心角 (°)</label>
                  <input
                    type="number"
                    value={segment.sweepAngle}
                    min={1}
                    max={359}
                    step={5}
                    onChange={(e) => update({ sweepAngle: Number(e.target.value) })}
                  />
                </div>
              </>
            ) : null}
            {segment.mode === 'chordSagitta' ? (
              <div className="field-pair">
                <div className="field">
                  <label>弦长</label>
                  <input
                    type="number"
                    value={segment.chord}
                    min={1}
                    step={10}
                    onChange={(e) => update({ chord: Number(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label>矢高</label>
                  <input
                    type="number"
                    value={segment.sagitta}
                    step={5}
                    onChange={(e) => update({ sagitta: Number(e.target.value) })}
                  />
                </div>
              </div>
            ) : null}
            {segment.mode === 'threePoint' ? (
              <>
                <div className="field-pair">
                  <div className="field">
                    <label>弧上点 X</label>
                    <input
                      type="number"
                      value={segment.midPoint.x}
                      step={1}
                      onChange={(e) =>
                        update({ midPoint: { x: Number(e.target.value), y: segment.midPoint.y } })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>弧上点 Y</label>
                    <input
                      type="number"
                      value={segment.midPoint.y}
                      step={1}
                      onChange={(e) =>
                        update({ midPoint: { x: segment.midPoint.x, y: Number(e.target.value) } })
                      }
                    />
                  </div>
                </div>
                <div className="field-pair">
                  <div className="field">
                    <label>终点 X</label>
                    <input
                      type="number"
                      value={segment.endPoint.x}
                      step={1}
                      onChange={(e) =>
                        update({ endPoint: { x: Number(e.target.value), y: segment.endPoint.y } })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>终点 Y</label>
                    <input
                      type="number"
                      value={segment.endPoint.y}
                      step={1}
                      onChange={(e) =>
                        update({ endPoint: { x: segment.endPoint.x, y: Number(e.target.value) } })
                      }
                    />
                  </div>
                </div>
              </>
            ) : null}
            {segment.mode !== 'threePoint' ? (
              <div className="field">
                <label>转向</label>
                <select value={segment.side} onChange={(e) => update({ side: e.target.value })}>
                  <option value="left">左转</option>
                  <option value="right">右转</option>
                </select>
              </div>
            ) : null}
            <div className="muted">圆弧与上一段末端自动相切。</div>
          </>
        ) : null}

        {segment.kind === 'tangentBend' ? (
          <>
            <div className="field">
              <label>目标几何</label>
              <select
                value={segment.targetItemId}
                onChange={(e) => update({ targetItemId: e.target.value })}
              >
                <option value="">构造线</option>
                {geometryTargets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>来向转角 (°)</label>
                <input
                  type="number"
                  value={segment.turnAngle}
                  step={5}
                  onChange={(e) => update({ turnAngle: Number(e.target.value) })}
                />
              </div>
              <div className="field">
                <label>额外净距</label>
                <input
                  type="number"
                  value={segment.clearance}
                  min={0}
                  step={5}
                  onChange={(e) => update({ clearance: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="field row">
              <label>含本筋半径</label>
              <input
                type="checkbox"
                checked={segment.includeSelfRadius}
                onChange={(e) => update({ includeSelfRadius: e.target.checked })}
              />
            </div>
            <div className="field-pair">
              <div className="field">
                <label>弯弧半径（0=继承）</label>
                <input
                  type="number"
                  value={segment.bendRadius}
                  min={0}
                  step={5}
                  onChange={(e) => update({ bendRadius: Number(e.target.value) })}
                />
              </div>
              <div className="field">
                <label>贴靠平段长</label>
                <input
                  type="number"
                  value={segment.contactLength}
                  min={0}
                  step={10}
                  onChange={(e) => update({ contactLength: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="field">
              <label>折离方式</label>
              <select
                value={segment.exitMode}
                onChange={(e) => update({ exitMode: e.target.value })}
              >
                <option value="symmetric">对称</option>
                <option value="angle">按角度</option>
                <option value="follow">顺目标切向</option>
              </select>
            </div>
            {segment.exitMode === 'angle' ? (
              <div className="field">
                <label>折离角 (°)</label>
                <input
                  type="number"
                  value={segment.exitAngle}
                  step={5}
                  onChange={(e) => update({ exitAngle: Number(e.target.value) })}
                />
              </div>
            ) : null}
            <div className="field">
              <label>切向朝向</label>
              <select
                value={segment.tangentSide}
                onChange={(e) => update({ tangentSide: e.target.value })}
              >
                <option value="alongRay">顺来向滑移</option>
                <option value="right">右转</option>
                <option value="left">左转</option>
              </select>
            </div>
            <div className="muted">
              圆弧外缘会精确相切于目标几何退距线；目标可选构造线或前序钢筋组。
            </div>
          </>
        ) : null}

        {segment.kind === 'close' ? (
          <>
            <div className="field">
              <label>结束方式</label>
              <select
                value={segment.mode}
                onChange={(e) => update({ mode: e.target.value })}
              >
                <option value="direct">直接闭合</option>
                <option value="open">开放（不闭合）</option>
              </select>
            </div>
            <div className="muted">直接闭合会自动补线，并按弯弧半径倒圆。</div>
          </>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">对象信息</div>
        <div className="field row">
          <label>可见</label>
          <input
            type="checkbox"
            checked={item.visible}
            onChange={(e) => updateItemMeta(item.id, { visible: e.target.checked })}
          />
        </div>
        <div className="field row">
          <label>颜色</label>
          <input
            type="color"
            value={item.color ?? '#f97316'}
            onChange={(e) => updateItemMeta(item.id, { color: e.target.value })}
          />
        </div>
        <div className="stat-grid">
          <Stat label="钢筋数量" value={`${rebars.length}`} />
          <Stat label="总长度" value={`${totalLength.toFixed(0)} mm`} />
          <Stat label="状态" value={result?.valid ? '有效' : '有错误'} />
        </div>
        {bbox ? (
          <div className="bbox">
            包围盒 {bbox.minX.toFixed(1)}, {bbox.minY.toFixed(1)} → {bbox.maxX.toFixed(1)},{' '}
            {bbox.maxY.toFixed(1)} mm
          </div>
        ) : null}
        {evaluationMode === 'manual' && pending ? (
          <div className="muted">手动模式：修改已记录，点击顶栏「运行」更新结果。</div>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">检查 {issues.length ? `(${issues.length})` : ''}</div>
        {issues.length ? (
          issues.map((issue) => (
            <button
              key={issue.id}
              className={`issue-row ${issue.severity}`}
              onClick={() => {
                if (issue.segmentId) selectSegment(item.id, issue.segmentId);
              }}
              disabled={!issue.segmentId}
            >
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </button>
          ))
        ) : (
          <div className="muted">没有发现问题。</div>
        )}
      </div>
    </div>
  );
}

export function Inspector() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const items = useAppStore((s) => s.items);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const selectedNodeId = useAppStore((s) => s.selectedNodeId);
  const selectedSegmentId = useAppStore((s) => s.selectedSegmentId);
  const item = items.find((i) => i.id === selectedItemId);
  const node = item && selectedNodeId
    ? item.graph.nodes.find((n) => n.id === selectedNodeId)
    : undefined;
  const segment = item?.segments && selectedSegmentId
    ? item.segments.find((s) => s.id === selectedSegmentId)
    : undefined;

  return (
    <aside className="inspector-panel">
      <div className="panel-head">
        <span>属性</span>
      </div>
      {item ? (
        appMode === 'capbeam' && capBeamEditing && item.kind === 'construction' ? (
          <CapBeamVirtualConstructionInspector item={item} />
        ) : appMode === 'test' && item.segments ? (
          segment ? (
            <SegmentInspector item={item} segment={segment} />
          ) : (
            <ItemInspector item={item} />
          )
        ) : node ? (
          <NodeInspector item={item} node={node} />
        ) : (
          <ItemInspector item={item} />
        )
      ) : (
        <div className="empty-hint">选择一个对象</div>
      )}
    </aside>
  );
}

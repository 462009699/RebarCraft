import type { GraphNode, Item } from '../model';
import { bboxOfLoop, bboxOfRebars, chainLength } from '../geometry';
import { getNodeDef } from '../nodes';
import { useAppStore } from '../store';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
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

  const result = results[item.id];
  const params = item.graph.nodes
    .filter((n) => n.data.kind === 'param.number' && n.data.props.exposed !== false)
    .sort((a, b) => String(a.data.props.label).localeCompare(String(b.data.props.label)));
  const refs = item.graph.nodes.filter((n) => n.data.kind.startsWith('ref.'));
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
          params.map((node) => (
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
          ))
        ) : (
          <div className="muted">该对象没有暴露参数。可在节点图中添加「数值参数」节点。</div>
        )}
        {params.length ? (
          <div className="muted">参数来自节点图；修改后{ evaluationMode === 'auto' ? '立即重算。' : '等待运行。'}</div>
        ) : null}
      </div>

      <div className="section">
        <div className="section-title">引用</div>
        {refs.length ? (
          refs.map((node) => {
            const target = items.find((i) => i.id === node.data.props.targetItemId);
            return (
              <button
                className="ref-row"
                key={node.id}
                onClick={() => selectNode(node.id)}
                title="定位到引用节点"
              >
                <span>{getNodeDef(node.data.kind)?.label ?? node.data.kind}</span>
                <strong>
                  {target?.name ?? '未选择'}
                  {node.data.kind === 'ref.param' && node.data.props.paramKey
                    ? ` / ${String(node.data.props.paramKey)}`
                    : ''}
                </strong>
              </button>
            );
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

  const currentIndex = items.findIndex((i) => i.id === item.id);
  const earlier = items.slice(0, Math.max(0, currentIndex));
  const paramTargets = earlier.filter((i) =>
    i.graph.nodes.some((n) => n.data.kind === 'param.number'),
  );
  const rebarTargets = earlier.filter((i) => i.kind === 'rebar');
  const targetItem = items.find((i) => i.id === node.data.props.targetItemId);
  const targetParams = targetItem
    ? targetItem.graph.nodes.filter((n) => n.data.kind === 'param.number')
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

      {node.data.kind === 'ref.param' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
          <div className="field">
            <label>前序对象</label>
            <select
              value={String(node.data.props.targetItemId ?? '')}
              onChange={(e) => {
                const nextTarget = items.find((i) => i.id === e.target.value);
                const firstParam = nextTarget?.graph.nodes.find(
                  (n) => n.data.kind === 'param.number',
                );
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
          <div className="muted">只能引用列表中更靠前的对象参数。</div>
        </div>
      ) : null}

      {node.data.kind === 'ref.rebarGroup' ? (
        <div className="section">
          <div className="section-title">引用设置</div>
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
          <div className="muted">可用于复用几何，或接到「求交」节点。</div>
        </div>
      ) : null}

      <div className="section">
        <div className="section-title">输入</div>
        {def.inputs.length ? (
          def.inputs.map((port) => {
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

export function Inspector() {
  const items = useAppStore((s) => s.items);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const selectedNodeId = useAppStore((s) => s.selectedNodeId);
  const item = items.find((i) => i.id === selectedItemId);
  const node = item && selectedNodeId
    ? item.graph.nodes.find((n) => n.id === selectedNodeId)
    : undefined;

  return (
    <aside className="inspector-panel">
      <div className="panel-head">
        <span>属性</span>
      </div>
      {item ? (
        node ? (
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

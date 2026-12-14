import { useAppStore } from '../store';

export function LibrarySidebar() {
  const detailDirty = useAppStore((s) => s.libraryDetailDirty);
  const detailGroup = useAppStore((s) => s.libraryDetailGroup);

  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const view = useAppStore((s) => s.view);
  const canvasTool = useAppStore((s) => s.canvasTool);
  const selectItem = useAppStore((s) => s.selectItem);
  const openGraph = useAppStore((s) => s.openGraph);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const setCanvasTool = useAppStore((s) => s.setCanvasTool);
  const setView = useAppStore((s) => s.setView);

  const construction = items.find((i) => i.kind === 'construction');
  const testRebars = items.filter((i) => i.kind === 'rebar' && Boolean(i.simpleRebar));
  const activeDetail = items.find((i) => i.kind === 'rebar' && !i.simpleRebar);

  return (
    <aside className="object-panel">
      <div className="panel-head">
        <span>大样调试</span>
        <span className="panel-count">{items.length}</span>
      </div>

      <div className="object-list">
        <div className="list-divider">
          <span>当前编辑大样</span>
          <span>{detailGroup || '未分组'}</span>
        </div>

        {activeDetail ? (
          (() => {
            const res = results[activeDetail.id];
            const errors = res?.issues.filter((i) => i.severity === 'error').length ?? 0;
            const warnings = res?.issues.filter((i) => i.severity === 'warning').length ?? 0;
            const count = res?.rebars?.length ?? 0;
            const isGraphActive = view === 'graph' && selectedItemId === activeDetail.id;
            return (
              <div
                className={`object-row lib-active-detail ${
                  selectedItemId === activeDetail.id ? 'active' : ''
                }`}
                onClick={() => selectItem(activeDetail.id)}
                onDoubleClick={() => openGraph(activeDetail.id)}
                title="当前编辑大样 · 单击查看属性，双击打开节点图"
              >
                <span
                  className="object-color"
                  style={{ background: activeDetail.color ?? '#f97316' }}
                />
                <span className="object-main">
                  <span className="object-name">
                    {activeDetail.name}
                    {detailDirty ? ' *' : ''}
                  </span>
                  <span className="object-meta">
                    {count} 根钢筋 · {activeDetail.graph.nodes.length} 节点
                  </span>
                </span>
                <span className="object-badges">
                  {errors ? <span className="badge error">{errors}</span> : null}
                  {!errors && warnings ? <span className="badge warning">{warnings}</span> : null}
                </span>
                <button
                  type="button"
                  className="ghost-button compact-button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isGraphActive) {
                      setView('canvas');
                    } else {
                      openGraph(activeDetail.id);
                    }
                  }}
                >
                  {isGraphActive ? '图形' : '节点图'}
                </button>
              </div>
            );
          })()
        ) : (
          <div className="empty-hint">未加载大样</div>
        )}

        <div className="list-divider">
          <span>测试参考场景</span>
          <span>{(construction ? 1 : 0) + testRebars.length}</span>
        </div>

        {construction ? (
          <div
            className={`object-row ${selectedItemId === construction.id ? 'active' : ''}`}
            onClick={() => selectItem(construction.id)}
            title="选中后可在图形中拖拽顶点或增删顶点"
          >
            <span className="object-color" style={{ background: '#60a5fa' }} />
            <span className="object-main">
              <span className="object-name">{construction.name}</span>
              <span className="object-meta">
                {construction.simpleContour?.vertices.length ?? 0} 个顶点 · 拖拽顶点调整
              </span>
            </span>
          </div>
        ) : null}

        {testRebars.map((rb) => (
          <div
            key={rb.id}
            className={`object-row ${selectedItemId === rb.id ? 'active' : ''} ${
              rb.visible ? '' : 'is-hidden'
            }`}
            onClick={() => selectItem(rb.id)}
            title="测试参考钢筋 · 选中后在图形中拖拽顶点"
          >
            <span className="object-color" style={{ background: rb.color ?? '#38bdf8' }} />
            <span className="object-main">
              <span className="object-name">{rb.name}</span>
              <span className="object-meta">
                {rb.simpleRebar?.vertices.length ?? 0} 顶点 · Ø{rb.simpleRebar?.diameter ?? 16}
              </span>
            </span>
            <button
              type="button"
              className="icon-button"
              title={rb.visible ? '隐藏' : '显示'}
              onClick={(e) => {
                e.stopPropagation();
                updateItemMeta(rb.id, { visible: !rb.visible });
              }}
            >
              {rb.visible ? '◉' : '○'}
            </button>
            <button
              type="button"
              className="icon-button danger"
              title="删除测试钢筋"
              onClick={(e) => {
                e.stopPropagation();
                deleteItem(rb.id);
              }}
            >
              ×
            </button>
          </div>
        ))}

        {!testRebars.length ? (
          <div className="empty-hint">
            可在下方点击「+ 拖绘测试筋」添加参考钢筋，用于调试引用类节点。
          </div>
        ) : null}
      </div>

      <div className="object-footer">
        <button
          type="button"
          className={`add-group-button single-import-cta ${
            canvasTool === 'drawRebar' ? 'is-active' : ''
          }`}
          onClick={() => {
            setView('canvas');
            setCanvasTool(canvasTool === 'drawRebar' ? 'select' : 'drawRebar');
          }}
          title="在画布上拖出一条测试参考钢筋"
        >
          {canvasTool === 'drawRebar' ? '正在拖绘测试筋（Esc 取消）' : '+ 拖绘测试筋'}
        </button>
      </div>
    </aside>
  );
}

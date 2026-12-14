import { useEffect, useRef, useState } from 'react';
import { resolveItemDiameter } from '../engine';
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
  const addAxisGuideLine = useAppStore((s) => s.addAxisGuideLine);
  const setView = useAppStore((s) => s.setView);

  const [guideMenuOpen, setGuideMenuOpen] = useState(false);
  const guideMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!guideMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (guideMenuRef.current && !guideMenuRef.current.contains(e.target as Node)) {
        setGuideMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGuideMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [guideMenuOpen]);

  const construction = items.find((i) => i.kind === 'construction');
  const guideLines = items.filter((i) => i.kind === 'guide');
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
                    Ø{resolveItemDiameter(activeDetail)} · {count} 根钢筋 ·{' '}
                    {activeDetail.graph.nodes.length} 节点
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
          <span>{(construction ? 1 : 0) + guideLines.length + testRebars.length}</span>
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
                {construction.simpleContour?.vertices.length ?? 0} 顶点 · 保护层{' '}
                {Math.round(construction.simpleContour?.cover ?? 40)}mm
              </span>
            </span>
          </div>
        ) : null}

        {guideLines.map((gl) => {
          const mode = gl.guideLine?.mode ?? 'segment';
          const metaText = !gl.guideLine
            ? '辅助线'
            : mode === 'horizontal'
              ? `水平 · Y = ${Math.round(gl.guideLine.value ?? gl.guideLine.p0.y)} mm`
              : mode === 'vertical'
                ? `竖直 · X = ${Math.round(gl.guideLine.value ?? gl.guideLine.p0.x)} mm`
                : `直线 · 长 ${Math.round(
                    Math.hypot(
                      gl.guideLine.p1.x - gl.guideLine.p0.x,
                      gl.guideLine.p1.y - gl.guideLine.p0.y,
                    ),
                  )} mm`;
          return (
            <div
              key={gl.id}
              className={`object-row ${selectedItemId === gl.id ? 'active' : ''} ${
                gl.visible ? '' : 'is-hidden'
              }`}
              onClick={() => selectItem(gl.id)}
              title="辅助线 · 选中后可在图形中拖拽调整或在右侧改类型/坐标"
            >
              <span className="object-color" style={{ background: gl.color ?? '#c084fc' }} />
              <span className="object-main">
                <span className="object-name">{gl.name}</span>
                <span className="object-meta">{metaText}</span>
              </span>
              <button
                type="button"
                className="icon-button"
                title={gl.visible ? '隐藏' : '显示'}
                onClick={(e) => {
                  e.stopPropagation();
                  updateItemMeta(gl.id, { visible: !gl.visible });
                }}
              >
                {gl.visible ? '◉' : '○'}
              </button>
              <button
                type="button"
                className="icon-button danger"
                title="删除辅助线"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteItem(gl.id);
                }}
              >
                ×
              </button>
            </div>
          );
        })}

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

        {!testRebars.length && !guideLines.length ? (
          <div className="empty-hint">
            可在下方拖绘辅助线或测试参考钢筋，用于调试引用类节点。
          </div>
        ) : null}
      </div>

      <div className="object-footer capbeam-object-footer">
        <div className="guide-add-wrap guide-add-full" ref={guideMenuRef}>
          <button
            type="button"
            className={`add-group-button ${
              canvasTool === 'drawGuide' || guideMenuOpen ? 'is-active' : ''
            }`}
            style={{ width: '100%' }}
            onClick={() => {
              if (canvasTool === 'drawGuide') {
                setCanvasTool('select');
                return;
              }
              setGuideMenuOpen((v) => !v);
            }}
            title="添加水平、竖直或两点直线辅助线"
          >
            {canvasTool === 'drawGuide' ? '取消拖绘' : '+ 辅助线 ▾'}
          </button>
          {guideMenuOpen ? (
            <div className="guide-add-menu open-up">
              <button
                type="button"
                className="guide-add-option"
                onClick={() => {
                  setGuideMenuOpen(false);
                  addAxisGuideLine('horizontal');
                }}
              >
                <span>水平辅助线</span>
                <span className="muted">Y 固定</span>
              </button>
              <button
                type="button"
                className="guide-add-option"
                onClick={() => {
                  setGuideMenuOpen(false);
                  addAxisGuideLine('vertical');
                }}
              >
                <span>竖直辅助线</span>
                <span className="muted">X 固定</span>
              </button>
              <button
                type="button"
                className="guide-add-option"
                onClick={() => {
                  setGuideMenuOpen(false);
                  setView('canvas');
                  setCanvasTool('drawGuide');
                }}
              >
                <span>拖绘两点直线</span>
                <span className="muted">任意倾角</span>
              </button>
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className={`add-group-button ${canvasTool === 'drawRebar' ? 'is-active' : ''}`}
          onClick={() => {
            setView('canvas');
            setCanvasTool(canvasTool === 'drawRebar' ? 'select' : 'drawRebar');
          }}
          title="在画布上拖出一条测试参考钢筋"
        >
          {canvasTool === 'drawRebar' ? '取消拖绘' : '+ 测试筋'}
        </button>
      </div>
    </aside>
  );
}

import { useEffect, useRef, useState } from 'react';
import { resolveItemDiameter } from '../engine';
import { getAllDirectTargetItemIds } from '../directTargets';
import { useAppStore } from '../store';
import type { Item } from '../model';

export function ObjectList() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const dirty = useAppStore((s) => s.dirty);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const selectItem = useAppStore((s) => s.selectItem);
  const duplicateItem = useAppStore((s) => s.duplicateItem);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const reorderItems = useAppStore((s) => s.reorderItems);
  const openTemplates = useAppStore((s) => s.openTemplates);
  const canvasTool = useAppStore((s) => s.canvasTool);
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

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    place: 'before' | 'after';
  } | null>(null);

  const construction = items.find((i) => i.kind === 'construction');
  const guides = items.filter((i) => i.kind === 'guide');
  const groups = items.filter((i) => i.kind === 'rebar');

  const refCount = (item: Item) =>
    items.filter(
      (other) =>
        (other.mirror &&
          other.mirror.mode !== 'off' &&
          ((other.mirror.axisKind === 'guide' && other.mirror.guideItemId === item.id) ||
            ((other.mirror.axisKind === 'contourCenterX' ||
              other.mirror.axisKind === 'contourCenterY') &&
              item.kind === 'construction'))) ||
        other.graph.nodes.some((n) => {
          if (n.data.kind.startsWith('ref.')) {
            if (n.data.kind === 'ref.construction') return item.kind === 'construction';
            if (n.data.props.targetItemId === item.id) return true;
            const ids = n.data.props.targetItemIds;
            if (Array.isArray(ids) && ids.includes(item.id)) return true;
          }
          return getAllDirectTargetItemIds(n, other.graph.edges).includes(item.id);
        }),
    ).length;

  const renderItem = (item: Item) => {
    const result = results[item.id];
    const errors = result?.issues.filter((i) => i.severity === 'error').length ?? 0;
    const warnings = result?.issues.filter((i) => i.severity === 'warning').length ?? 0;
    const count = item.kind === 'rebar' ? result?.rebars?.length ?? 0 : undefined;
    const guideMeta =
      item.kind === 'guide' && item.guideLine
        ? (item.guideLine.mode ?? 'segment') === 'horizontal'
          ? `水平 · Y = ${Math.round(item.guideLine.value ?? item.guideLine.p0.y)} mm`
          : (item.guideLine.mode ?? 'segment') === 'vertical'
            ? `竖直 · X = ${Math.round(item.guideLine.value ?? item.guideLine.p0.x)} mm`
            : `直线 · 长 ${Math.round(
                Math.hypot(
                  item.guideLine.p1.x - item.guideLine.p0.x,
                  item.guideLine.p1.y - item.guideLine.p0.y,
                ),
              )} mm`
        : undefined;
    const pending = Boolean(dirty[item.id]);
    const referenced = refCount(item);
    const isRebar = item.kind === 'rebar';
    const isGuide = item.kind === 'guide';
    return (
      <div
        key={item.id}
        className={`object-row ${selectedItemId === item.id ? 'active' : ''} ${
          item.visible ? '' : 'is-hidden'
        } ${dragId === item.id ? 'is-dragging' : ''} ${
          dropTarget?.id === item.id ? `drop-${dropTarget.place}` : ''
        }`}
        draggable={isRebar}
        onDragStart={
          isRebar
            ? (e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', item.id);
                setDragId(item.id);
              }
            : undefined
        }
        onDragEnd={
          isRebar
            ? () => {
                setDragId(null);
                setDropTarget(null);
              }
            : undefined
        }
        onDragOver={(e) => {
          if (!dragId || dragId === item.id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = e.currentTarget.getBoundingClientRect();
          const place: 'before' | 'after' =
            e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          if (!dropTarget || dropTarget.id !== item.id || dropTarget.place !== place) {
            setDropTarget({ id: item.id, place });
          }
        }}
        onDrop={(e) => {
          if (!dragId || dragId === item.id) return;
          e.preventDefault();
          const place = dropTarget?.id === item.id ? dropTarget.place : 'after';
          reorderItems(dragId, item.id, place);
          setDragId(null);
          setDropTarget(null);
        }}
        onClick={() => selectItem(item.id)}
        title={
          item.kind === 'construction'
            ? appMode === 'capbeam' && capBeamEditing
              ? '盖梁参数化轮廓（在右侧修改尺寸）'
              : '选中后可在画布拖动顶点或增删顶点'
            : isGuide
              ? '直线辅助线 · 选中后可在画布拖动两端点或右侧改坐标'
              : '选中后在右侧调整参数 · 拖动调整先后顺序'
        }
      >
        <span
          className="object-color"
          style={{
            background:
              item.kind === 'construction'
                ? '#60a5fa'
                : isGuide
                  ? item.color ?? '#c084fc'
                  : item.color ?? '#f97316',
          }}
        />
        <span className="object-main">
          <span className="object-name">{item.name}</span>
          <span className="object-meta">
            {item.kind === 'construction'
              ? appMode === 'capbeam' && capBeamEditing
                ? capBeamEditing.kind === 'skeleton'
                  ? '参数化立面轮廓'
                  : '参数化截面轮廓'
                : item.simpleContour
                  ? `${item.simpleContour.vertices.length} 顶点 · 保护层 ${Math.round(
                      item.simpleContour.cover ?? 40,
                    )}mm`
                  : '闭合外轮廓'
              : isGuide
                ? guideMeta
                : `Ø${resolveItemDiameter(item)} · ${count ?? 0} 根钢筋${
                    item.mirror?.mode === 'pair'
                      ? ' · 对称'
                      : item.mirror?.mode === 'only'
                        ? ' · 镜像'
                        : ''
                  }`}
            {referenced ? ` · 被引用 ${referenced}` : ''}
          </span>
        </span>
        <span className="object-badges">
          {pending ? <span className="badge pending">待运行</span> : null}
          {errors ? <span className="badge error">{errors}</span> : null}
          {!errors && warnings ? <span className="badge warning">{warnings}</span> : null}
        </span>
        <button
          className="icon-button"
          title={item.visible ? '隐藏' : '显示'}
          onClick={(e) => {
            e.stopPropagation();
            updateItemMeta(item.id, { visible: !item.visible });
          }}
        >
          {item.visible ? '◉' : '○'}
        </button>
        {isRebar || isGuide ? (
          <button
            type="button"
            className="icon-button"
            title={isGuide ? '复制辅助线 (Ctrl+D)' : '复制钢筋组 (Ctrl+D)'}
            onClick={(e) => {
              e.stopPropagation();
              duplicateItem(item.id);
            }}
          >
            ⧉
          </button>
        ) : null}
        {isRebar || isGuide ? (
          <button
            className="icon-button danger"
            title={isGuide ? '删除辅助线' : '删除钢筋组'}
            onClick={(e) => {
              e.stopPropagation();
              deleteItem(item.id);
            }}
          >
            ×
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <aside className="object-panel">
      <div className="panel-head">
        <span>对象</span>
        <span className="panel-count">{items.length}</span>
      </div>
      <div className="object-list">
        {construction ? renderItem(construction) : null}
        <div className="list-divider">
          <span>辅助线 ({guides.length})</span>
          <div className="guide-add-wrap" ref={guideMenuRef}>
            <button
              type="button"
              className={`ghost-button compact-button ${
                canvasTool === 'drawGuide' || guideMenuOpen ? 'is-active' : ''
              }`}
              onClick={() => {
                if (canvasTool === 'drawGuide') {
                  setCanvasTool('select');
                  return;
                }
                setGuideMenuOpen((v) => !v);
              }}
              title="添加水平、竖直或两点直线辅助线"
            >
              {canvasTool === 'drawGuide' ? '取消拖绘' : '+ 添加 ▾'}
            </button>
            {guideMenuOpen ? (
              <div className="guide-add-menu">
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
        </div>
        {guides.map(renderItem)}
        {!guides.length ? <div className="empty-hint">暂无辅助线，可点击「+ 添加」新建</div> : null}
        <div className="list-divider">
          <span>钢筋组</span>
          <span>{groups.length}</span>
        </div>
        {groups.map(renderItem)}
        {!groups.length ? <div className="empty-hint">还没有钢筋组，请从大样库导入</div> : null}
      </div>
      <div className="object-footer">
        <button
          className="import-group-button single-import-cta"
          onClick={openTemplates}
          title="从钢筋大样库选择并导入钢筋"
        >
          + 从大样库导入钢筋
        </button>
      </div>
    </aside>
  );
}

import { useState } from 'react';
import { useAppStore } from '../store';
import { saveItemToLibrary } from '../templates';
import type { Item } from '../model';

export function ObjectList() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const dirty = useAppStore((s) => s.dirty);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const selectItem = useAppStore((s) => s.selectItem);
  const openGraph = useAppStore((s) => s.openGraph);
  const addRebarGroup = useAppStore((s) => s.addRebarGroup);
  const addTestRebarGroup = useAppStore((s) => s.addTestRebarGroup);
  const showToast = useAppStore((s) => s.showToast);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const reorderItems = useAppStore((s) => s.reorderItems);
  const openTemplates = useAppStore((s) => s.openTemplates);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    place: 'before' | 'after';
  } | null>(null);

  const construction = items.find((i) => i.kind === 'construction');
  const groups = items.filter((i) => i.kind === 'rebar');
  const isTest = appMode === 'test';

  const refCount = (item: Item) =>
    items.filter((other) =>
      other.graph.nodes.some((n) => {
        if (!n.data.kind.startsWith('ref.')) return false;
        if (n.data.kind === 'ref.construction') return item.kind === 'construction';
        if (n.data.props.targetItemId === item.id) return true;
        const ids = n.data.props.targetItemIds;
        return Array.isArray(ids) && ids.includes(item.id);
      }),
    ).length;

  const saveToLibrary = async (item: Item) => {
    try {
      const meta = await saveItemToLibrary(item.id);
      showToast(`已保存到模板库：${meta.name}`);
    } catch (e) {
      showToast(`保存模板失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const renderItem = (item: Item) => {
    const result = results[item.id];
    const errors = result?.issues.filter((i) => i.severity === 'error').length ?? 0;
    const warnings = result?.issues.filter((i) => i.severity === 'warning').length ?? 0;
    const count = item.kind === 'rebar' ? result?.rebars?.length ?? 0 : undefined;
    const pending = Boolean(dirty[item.id]);
    const referenced = refCount(item);
    const isRebar = item.kind === 'rebar';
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
        onDoubleClick={() => {
          if (item.kind === 'construction' && appMode === 'capbeam' && capBeamEditing) return;
          if (item.segments) {
            selectItem(item.id);
            return;
          }
          openGraph(item.id);
        }}
        title={
          item.kind === 'construction'
            ? appMode === 'capbeam' && capBeamEditing
              ? '盖梁参数化轮廓（在右侧修改尺寸）'
              : '构造线（固定第一项）'
            : item.segments
              ? '双击编辑段落 · 拖动调整顺序'
              : '双击编辑节点图 · 拖动调整顺序'
        }
      >
        <span
          className="object-color"
          style={{ background: item.kind === 'construction' ? '#60a5fa' : item.color ?? '#f97316' }}
        />
        <span className="object-main">
          <span className="object-name">{item.name}</span>
          <span className="object-meta">
            {item.kind === 'construction'
              ? appMode === 'capbeam' && capBeamEditing
                ? capBeamEditing.kind === 'skeleton'
                  ? '参数化立面轮廓'
                  : '参数化截面轮廓'
                : '闭合外轮廓'
              : `${item.segments ? `${item.segments.length} 段 · ` : ''}${count ?? 0} 根钢筋`}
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
        {item.kind === 'rebar' ? (
          <>
            {item.segments ? null : (
              <button
                className="icon-button"
                title="保存到钢筋模板库"
                onClick={(e) => {
                  e.stopPropagation();
                  void saveToLibrary(item);
                }}
              >
                ↓
              </button>
            )}
            <button
              className="icon-button danger"
              title="删除钢筋组"
              onClick={(e) => {
                e.stopPropagation();
                deleteItem(item.id);
              }}
            >
              ×
            </button>
          </>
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
          <span>钢筋组</span>
          <span>{groups.length}</span>
        </div>
        {groups.map(renderItem)}
        {!groups.length ? (
          <div className="empty-hint">{isTest ? '还没有段落组' : '还没有钢筋组'}</div>
        ) : null}
      </div>
      <div className="object-footer">
        <button
          className="add-group-button"
          onClick={isTest ? addTestRebarGroup : addRebarGroup}
        >
          {isTest ? '+ 新建段落组' : '+ 新建钢筋组'}
        </button>
        {isTest ? null : (
          <button
            className="import-group-button"
            onClick={openTemplates}
            title="打开钢筋模板库（导入 / 上传 / 下载 / 删除）"
          >
            导入模板
          </button>
        )}
      </div>
    </aside>
  );
}

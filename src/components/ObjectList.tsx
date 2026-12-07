import { useRef } from 'react';
import { downloadRebarGroup, useAppStore } from '../store';
import type { Item } from '../model';

export function ObjectList() {
  const items = useAppStore((s) => s.items);
  const results = useAppStore((s) => s.results);
  const dirty = useAppStore((s) => s.dirty);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const selectItem = useAppStore((s) => s.selectItem);
  const openGraph = useAppStore((s) => s.openGraph);
  const addRebarGroup = useAppStore((s) => s.addRebarGroup);
  const importRebarGroup = useAppStore((s) => s.importRebarGroup);
  const setNotice = useAppStore((s) => s.setNotice);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const updateItemMeta = useAppStore((s) => s.updateItemMeta);
  const fileRef = useRef<HTMLInputElement>(null);

  const construction = items.find((i) => i.kind === 'construction');
  const groups = items.filter((i) => i.kind === 'rebar');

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

  const renderItem = (item: Item) => {
    const result = results[item.id];
    const errors = result?.issues.filter((i) => i.severity === 'error').length ?? 0;
    const warnings = result?.issues.filter((i) => i.severity === 'warning').length ?? 0;
    const count = item.kind === 'rebar' ? result?.rebars?.length ?? 0 : undefined;
    const pending = Boolean(dirty[item.id]);
    const referenced = refCount(item);
    return (
      <div
        key={item.id}
        className={`object-row ${selectedItemId === item.id ? 'active' : ''} ${item.visible ? '' : 'is-hidden'}`}
        onClick={() => selectItem(item.id)}
        onDoubleClick={() => openGraph(item.id)}
        title={item.kind === 'construction' ? '构造线（固定第一项）' : '双击编辑节点图'}
      >
        <span
          className="object-color"
          style={{ background: item.kind === 'construction' ? '#60a5fa' : item.color ?? '#f97316' }}
        />
        <span className="object-main">
          <span className="object-name">{item.name}</span>
          <span className="object-meta">
            {item.kind === 'construction'
              ? '闭合外轮廓'
              : `${count ?? 0} 根钢筋`}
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
            <button
              className="icon-button"
              title="保存钢筋组模板"
              onClick={(e) => {
                e.stopPropagation();
                downloadRebarGroup(item.id);
              }}
            >
              ↓
            </button>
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
        {!groups.length ? <div className="empty-hint">还没有钢筋组</div> : null}
      </div>
      <div className="object-footer">
        <button className="add-group-button" onClick={addRebarGroup}>
          + 新建钢筋组
        </button>
        <button
          className="import-group-button"
          onClick={() => fileRef.current?.click()}
          title="从已保存的钢筋组模板文件导入复用"
        >
          导入模板
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden-file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              const text = await file.text();
              importRebarGroup(JSON.parse(text));
            } catch {
              setNotice('导入钢筋组失败：JSON 解析错误');
            }
            e.target.value = '';
          }}
        />
      </div>
    </aside>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../store';
import {
  deleteTemplate,
  downloadTemplateFile,
  fetchTemplate,
  listTemplates,
  readTemplateFile,
  renameTemplate,
  reorderTemplates,
  saveTemplate,
  type TemplateMeta,
} from '../templates';

function formatTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function TemplateLibrary() {
  const open = useAppStore((s) => s.templatesOpen);
  const close = useAppStore((s) => s.closeTemplates);
  const importRebarGroup = useAppStore((s) => s.importRebarGroup);
  const showToast = useAppStore((s) => s.showToast);
  const [list, setList] = useState<TemplateMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    place: 'before' | 'after';
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      setList(await listTemplates());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setQuery('');
      setRenamingId(null);
      void refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (renamingId) setRenamingId(null);
        else close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close, renamingId]);

  if (!open) return null;

  const visible = list.filter((meta) =>
    !query.trim() ? true : meta.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const doImport = async (meta: TemplateMeta) => {
    setBusyId(meta.id);
    try {
      const template = await fetchTemplate(meta.id);
      if (importRebarGroup(template)) close();
    } catch (e) {
      showToast(`导入模板失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyId(null);
    }
  };

  const doDownload = async (meta: TemplateMeta) => {
    setBusyId(meta.id);
    try {
      const template = await fetchTemplate(meta.id);
      downloadTemplateFile(template);
      showToast(`已下载模板「${meta.name}」`);
    } catch (e) {
      showToast(`下载模板失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyId(null);
    }
  };

  const doDelete = async (meta: TemplateMeta) => {
    if (!window.confirm(`确定从模板库删除「${meta.name}」吗？`)) return;
    setBusyId(meta.id);
    try {
      await deleteTemplate(meta.id);
      showToast(`已删除模板「${meta.name}」`);
      await refresh();
    } catch (e) {
      showToast(`删除模板失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyId(null);
    }
  };

  const doUpload = async (file: File) => {
    try {
      const payload = await readTemplateFile(file);
      const meta = await saveTemplate(payload);
      showToast(`已上传模板「${meta.name}」`);
      await refresh();
    } catch (e) {
      showToast(`上传模板失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const commitRename = async () => {
    const id = renamingId;
    if (!id) return;
    const name = renameValue.trim();
    const current = list.find((item) => item.id === id);
    setRenamingId(null);
    if (!name || (current && current.name === name)) return;
    try {
      await renameTemplate(id, name);
      showToast(`模板已重命名为「${name}」`);
      await refresh();
    } catch (e) {
      showToast(`重命名失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDrop = async (targetId: string, place: 'before' | 'after') => {
    if (!dragId || dragId === targetId) return;
    const ids = list.map((meta) => meta.id);
    const rest = ids.filter((id) => id !== dragId);
    const targetIndex = rest.indexOf(targetId);
    if (targetIndex < 0) return;
    const insertIndex = targetIndex + (place === 'after' ? 1 : 0);
    const nextIds = [...rest.slice(0, insertIndex), dragId, ...rest.slice(insertIndex)];
    const byId = new Map(list.map((meta) => [meta.id, meta]));
    setList(
      nextIds
        .map((id) => byId.get(id))
        .filter((meta): meta is TemplateMeta => Boolean(meta)),
    );
    setDragId(null);
    setDropTarget(null);
    try {
      await reorderTemplates(nextIds);
    } catch (e) {
      showToast(`调整顺序失败：${e instanceof Error ? e.message : String(e)}`);
      await refresh();
    }
  };

  return (
    <div
      className="modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="template-dialog">
        <div className="template-dialog-head">
          <div>
            <div className="template-dialog-title">钢筋模板库</div>
            <div className="template-dialog-sub">
              保存在服务端，可导入、上传、下载、重命名、拖动排序或删除模板
            </div>
          </div>
          <button className="icon-button" onClick={close} title="关闭">
            ×
          </button>
        </div>

        <div className="template-toolbar">
          <input
            className="template-search"
            placeholder="搜索模板名称…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="muted">
            {loading
              ? '加载中…'
              : query.trim()
                ? `${visible.length} / ${list.length} 个模板`
                : `共 ${list.length} 个模板`}
          </span>
          <button className="ghost-button" onClick={() => fileRef.current?.click()}>
            上传模板
          </button>
          <button className="ghost-button" onClick={() => void refresh()} disabled={loading}>
            刷新
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden-file"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) await doUpload(file);
              e.target.value = '';
            }}
          />
        </div>

        <div className="template-list">
          {error ? <div className="template-error">模板库加载失败：{error}</div> : null}
          {!error && !loading && !list.length ? (
            <div className="empty-hint">
              模板库为空。可在钢筋组属性栏点击「保存模板」，或上传本地模板文件。
            </div>
          ) : null}
          {!error && list.length > 0 && !visible.length ? (
            <div className="empty-hint">没有匹配的模板</div>
          ) : null}
          {visible.map((meta) => (
            <div
              className={`template-row ${dragId === meta.id ? 'is-dragging' : ''} ${
                dropTarget?.id === meta.id ? `drop-${dropTarget.place}` : ''
              }`}
              key={meta.id}
              draggable={renamingId !== meta.id}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', meta.id);
                setDragId(meta.id);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDropTarget(null);
              }}
              onDragOver={(e) => {
                if (!dragId || dragId === meta.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                const place: 'before' | 'after' =
                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                if (!dropTarget || dropTarget.id !== meta.id || dropTarget.place !== place) {
                  setDropTarget({ id: meta.id, place });
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                void handleDrop(meta.id, dropTarget?.id === meta.id ? dropTarget.place : 'after');
              }}
            >
              <span className="template-drag" title="拖动调整顺序">
                ⠿
              </span>
              <span
                className="template-color"
                style={{ background: meta.color ?? '#f97316' }}
              />
              <div className="template-main">
                {renamingId === meta.id ? (
                  <input
                    className="template-rename-input"
                    value={renameValue}
                    autoFocus
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => void commitRename()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void commitRename();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setRenamingId(null);
                      }
                    }}
                  />
                ) : (
                  <div className="template-name">{meta.name}</div>
                )}
                <div className="template-meta">
                  {meta.nodeCount} 个节点
                  {meta.updatedAt ? ` · ${formatTime(meta.updatedAt)}` : ''}
                </div>
              </div>
              <div className="template-actions">
                <button
                  className="ghost-button"
                  disabled={busyId === meta.id}
                  onClick={() => void doImport(meta)}
                >
                  导入
                </button>
                <button
                  className="ghost-button"
                  disabled={busyId === meta.id}
                  onClick={() => void doDownload(meta)}
                >
                  下载
                </button>
                <button
                  className="ghost-button"
                  disabled={busyId === meta.id}
                  onClick={() => {
                    setRenamingId(meta.id);
                    setRenameValue(meta.name);
                  }}
                >
                  重命名
                </button>
                <button
                  className="ghost-button danger"
                  disabled={busyId === meta.id}
                  onClick={() => void doDelete(meta)}
                >
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="template-dialog-foot">
          <button className="ghost-button" onClick={close}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../store';
import {
  downloadTemplateFile,
  fetchTemplate,
  readTemplateFile,
  reorderTemplates,
  saveTemplate,
  type TemplateMeta,
  type TemplatePreview,
} from '../templates';
import { getOrComputePreview } from '../templatePreview';
import { RebarPreviewSvg } from './RebarPreviewSvg';

export function LibraryBrowser() {
  const templates = useAppStore((s) => s.libraryTemplates);
  const groups = useAppStore((s) => s.libraryGroups);
  const loading = useAppStore((s) => s.libraryLoading);
  const loadLibraryDetail = useAppStore((s) => s.loadLibraryDetail);
  const newLibraryDetail = useAppStore((s) => s.newLibraryDetail);
  const deleteLibraryDetail = useAppStore((s) => s.deleteLibraryDetail);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);
  const updateLibraryGroups = useAppStore((s) => s.updateLibraryGroups);
  const showToast = useAppStore((s) => s.showToast);

  const [groupFilter, setGroupFilter] = useState<string>('__all__');
  const [query, setQuery] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [renameGroupVal, setRenameGroupVal] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, TemplatePreview | null>>({});
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    place: 'before' | 'after';
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!templates.length) return;
    let cancelled = false;

    const initial: Record<string, TemplatePreview | null> = {};
    for (const meta of templates) {
      if (meta.preview?.rebars?.length) {
        initial[meta.id] = meta.preview;
      }
    }
    if (Object.keys(initial).length) {
      setPreviews((prev) => ({ ...prev, ...initial }));
    }

    (async () => {
      for (const meta of templates) {
        if (cancelled) break;
        if (meta.preview?.rebars?.length) continue;
        const computed = await getOrComputePreview(meta);
        if (!cancelled) {
          setPreviews((prev) =>
            prev[meta.id] === undefined ? { ...prev, [meta.id]: computed } : prev,
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [templates]);

  const filteredTemplates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter((t) => {
      const g = (t.group ?? '').trim();
      if (groupFilter === '__ungrouped__') {
        if (g !== '') return false;
      } else if (groupFilter !== '__all__') {
        if (g !== groupFilter) return false;
      }
      if (!q) return true;
      const paramHit = (t.exposedParams ?? []).some((p) =>
        p.label.toLowerCase().includes(q),
      );
      return (
        t.name.toLowerCase().includes(q) ||
        g.toLowerCase().includes(q) ||
        (t.description ?? '').toLowerCase().includes(q) ||
        paramHit
      );
    });
  }, [templates, groupFilter, query]);

  const ungroupedCount = templates.filter((t) => !(t.group ?? '').trim()).length;

  const activeGroupLabel =
    groupFilter === '__all__'
      ? '全部大样'
      : groupFilter === '__ungrouped__'
        ? '未分组'
        : groupFilter;

  const handleOpen = async (id: string, openGraphView = false) => {
    if (openingId) return;
    setOpeningId(id);
    try {
      await loadLibraryDetail(id, openGraphView);
    } finally {
      setOpeningId(null);
    }
  };

  const handleUpload = async (file: File) => {
    try {
      const payload = await readTemplateFile(file);
      const meta = await saveTemplate(payload);
      showToast(`已上传大样「${meta.name}」`);
      await refreshLibrary();
    } catch (e) {
      showToast(`上传大样失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDownload = async (meta: TemplateMeta) => {
    try {
      const detail = await fetchTemplate(meta.id);
      downloadTemplateFile(detail);
      showToast(`已下载大样「${meta.name}」`);
    } catch (e) {
      showToast(`下载大样失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDropTemplate = async (targetId: string, place: 'before' | 'after') => {
    if (!dragId || dragId === targetId) return;
    const ids = templates.map((t) => t.id);
    const rest = ids.filter((id) => id !== dragId);
    const targetIndex = rest.indexOf(targetId);
    if (targetIndex < 0) return;
    const insertIndex = targetIndex + (place === 'after' ? 1 : 0);
    const nextIds = [...rest.slice(0, insertIndex), dragId, ...rest.slice(insertIndex)];
    setDragId(null);
    setDropTarget(null);
    try {
      await reorderTemplates(nextIds);
      await refreshLibrary();
    } catch (e) {
      showToast(`调整顺序失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleAddGroup = async () => {
    const g = newGroupName.trim();
    if (!g) return;
    if (groups.includes(g)) {
      showToast(`分组「${g}」已存在`);
      return;
    }
    setNewGroupName('');
    await updateLibraryGroups({ groups: [...groups, g] });
  };

  const handleCommitRenameGroup = async (oldName: string) => {
    const nextName = renameGroupVal.trim();
    setRenamingGroup(null);
    if (!nextName || nextName === oldName) return;
    const nextGroups = groups.map((g) => (g === oldName ? nextName : g));
    await updateLibraryGroups({
      groups: nextGroups,
      rename: { from: oldName, to: nextName },
    });
    if (groupFilter === oldName) setGroupFilter(nextName);
  };

  const handleDeleteGroup = async (groupName: string) => {
    if (!window.confirm(`确定删除分组「${groupName}」吗？该分组下的大样将移至“未分组”。`)) {
      return;
    }
    await updateLibraryGroups({
      groups: groups.filter((g) => g !== groupName),
      deleteGroup: groupName,
    });
    if (groupFilter === groupName) setGroupFilter('__all__');
  };

  return (
    <div className="workspace library-browser">
      <aside className="lib-groups-panel">
        <div className="panel-head">
          <span>大样分组</span>
          <span className="panel-count">{groups.length}</span>
        </div>

        <div className="lib-group-nav">
          <button
            type="button"
            className={`lib-group-nav-item ${groupFilter === '__all__' ? 'is-active' : ''}`}
            onClick={() => setGroupFilter('__all__')}
          >
            <span className="lib-group-nav-label">全部大样</span>
            <span className="panel-count">{templates.length}</span>
          </button>

          {groups.length ? (
            <div className="list-divider">
              <span>自定义分组</span>
              <span>{groups.length}</span>
            </div>
          ) : null}

          {groups.map((g) => {
            const cnt = templates.filter((t) => (t.group ?? '').trim() === g).length;
            const isActive = groupFilter === g;
            return (
              <div
                key={g}
                className={`lib-group-nav-row ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  if (renamingGroup !== g) setGroupFilter(g);
                }}
              >
                {renamingGroup === g ? (
                  <input
                    className="lib-group-rename"
                    value={renameGroupVal}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameGroupVal(e.target.value)}
                    onBlur={() => void handleCommitRenameGroup(g)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleCommitRenameGroup(g);
                      } else if (e.key === 'Escape') {
                        setRenamingGroup(null);
                      }
                    }}
                  />
                ) : (
                  <>
                    <span className="lib-group-nav-label" title={g}>
                      {g}
                    </span>
                    <span className="panel-count">{cnt}</span>
                    <button
                      type="button"
                      className="icon-button lib-group-action"
                      title="重命名分组"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenamingGroup(g);
                        setRenameGroupVal(g);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="icon-button danger lib-group-action"
                      title="删除分组"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteGroup(g);
                      }}
                    >
                      ×
                    </button>
                  </>
                )}
              </div>
            );
          })}

          {ungroupedCount > 0 ? (
            <button
              type="button"
              className={`lib-group-nav-item ${groupFilter === '__ungrouped__' ? 'is-active' : ''}`}
              onClick={() => setGroupFilter('__ungrouped__')}
            >
              <span className="lib-group-nav-label">未分组</span>
              <span className="panel-count">{ungroupedCount}</span>
            </button>
          ) : null}
        </div>

        <div className="lib-groups-footer">
          <div className="lib-group-add">
            <input
              placeholder="新增分组名…"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddGroup();
                }
              }}
            />
            <button
              type="button"
              className="ghost-button compact-button"
              onClick={() => void handleAddGroup()}
            >
              添加
            </button>
          </div>
        </div>
      </aside>

      <main className="lib-browser-main">
        <div className="lib-browser-toolbar">
          <div className="lib-browser-heading">
            <h2>{activeGroupLabel}</h2>
            <span className="panel-count">
              {filteredTemplates.length !== templates.length
                ? `${filteredTemplates.length} / ${templates.length}`
                : `${templates.length} 个大样`}
            </span>
          </div>

          <div className="lib-browser-controls">
            <input
              className="lib-browser-search"
              placeholder="搜索大样名称、分组、说明或参数…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className="ghost-button"
              onClick={() => fileRef.current?.click()}
            >
              上传大样
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={loading}
              onClick={() => void refreshLibrary()}
            >
              刷新
            </button>
            <button
              type="button"
              className="primary-cta-btn"
              onClick={() => newLibraryDetail()}
            >
              + 新建大样
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden-file"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) await handleUpload(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="lib-browser-scroll">
          {loading && !templates.length ? (
            <div className="lib-browser-empty">
              <div className="empty-hint">正在加载钢筋大样库…</div>
            </div>
          ) : !filteredTemplates.length ? (
            <div className="lib-browser-empty">
              <div className="empty-hint">
                {templates.length ? '当前筛选条件下没有匹配的大样' : '大样库还没有钢筋大样'}
              </div>
              {!templates.length ? (
                <button
                  type="button"
                  className="primary-cta-btn"
                  onClick={() => newLibraryDetail()}
                >
                  + 新建第一个大样
                </button>
              ) : null}
            </div>
          ) : (
            <div className="lib-card-grid">
              {filteredTemplates.map((meta) => {
                const preview = meta.preview?.rebars?.length
                  ? meta.preview
                  : previews[meta.id] ?? null;
                const paramCount = meta.exposedParams?.length ?? 0;
                const isOpening = openingId === meta.id;
                return (
                  <article
                    key={meta.id}
                    className={`lib-card ${dragId === meta.id ? 'is-dragging' : ''} ${
                      dropTarget?.id === meta.id ? `card-drop-${dropTarget.place}` : ''
                    } ${isOpening ? 'is-opening' : ''}`}
                    draggable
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
                      const rect = e.currentTarget.getBoundingClientRect();
                      const place: 'before' | 'after' =
                        e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
                      if (
                        !dropTarget ||
                        dropTarget.id !== meta.id ||
                        dropTarget.place !== place
                      ) {
                        setDropTarget({ id: meta.id, place });
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      void handleDropTemplate(
                        meta.id,
                        dropTarget?.id === meta.id ? dropTarget.place : 'after',
                      );
                    }}
                    onClick={() => void handleOpen(meta.id, false)}
                    title="点击进入该钢筋大样的编辑工作区 · 拖拽可调整排序"
                  >
                    <div className="lib-card-preview">
                      <RebarPreviewSvg
                        preview={preview}
                        color={meta.color ?? '#f97316'}
                        emptyText={
                          previews[meta.id] === undefined ? '生成预览…' : '进入编辑预览形状'
                        }
                      />
                    </div>

                    <div className="lib-card-body">
                      <div className="lib-card-title-row">
                        <span
                          className="template-card-dot"
                          style={{ background: meta.color ?? '#f97316' }}
                        />
                        <span className="lib-card-name" title={meta.name}>
                          {meta.name}
                        </span>
                        <span className="template-group-badge">
                          {meta.group ? meta.group : '未分组'}
                        </span>
                      </div>

                      <div className={`lib-card-desc ${meta.description ? '' : 'is-empty'}`}>
                        {meta.description || '暂无大样说明'}
                      </div>

                      <div className="lib-card-stats">
                        <span>Ø{meta.diameter ?? 16}</span>
                        <span>·</span>
                        <span>{paramCount} 个可调参数</span>
                        <span>·</span>
                        <span>{meta.nodeCount} 个节点</span>
                      </div>
                    </div>

                    <div className="lib-card-foot">
                      <button
                        type="button"
                        className="lib-card-edit-btn"
                        disabled={isOpening}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpen(meta.id, false);
                        }}
                      >
                        {isOpening ? '打开中…' : '编辑大样'}
                      </button>
                      <button
                        type="button"
                        className="ghost-button compact-button"
                        disabled={isOpening}
                        title="直接打开节点图编辑"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpen(meta.id, true);
                        }}
                      >
                        节点图
                      </button>
                      <span className="lib-card-foot-spacer" />
                      <button
                        type="button"
                        className="icon-button"
                        title="下载大样 JSON"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownload(meta);
                        }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="icon-button danger"
                        title="删除大样"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`确定从大样库删除「${meta.name}」吗？`)) {
                            void deleteLibraryDetail(meta.id);
                          }
                        }}
                      >
                        ×
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

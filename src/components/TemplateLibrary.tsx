import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../store';
import {
  fetchTemplate,
  listTemplateGroups,
  listTemplates,
  type TemplateMeta,
  type TemplatePreview,
} from '../templates';
import { getOrComputePreview } from '../templatePreview';
import { RebarPreviewSvg } from './RebarPreviewSvg';

export function TemplateLibrary() {
  const open = useAppStore((s) => s.templatesOpen);
  const close = useAppStore((s) => s.closeTemplates);
  const importRebarGroup = useAppStore((s) => s.importRebarGroup);
  const showToast = useAppStore((s) => s.showToast);

  const [list, setList] = useState<TemplateMeta[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('__all__');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, TemplatePreview | null>>({});

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const [templates, groupList] = await Promise.all([
        listTemplates(),
        listTemplateGroups(),
      ]);
      setList(templates);
      setGroups(groupList);
      setSelectedId((cur) =>
        cur && templates.some((t) => t.id === cur) ? cur : templates[0]?.id ?? null,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setQuery('');
      setGroupFilter('__all__');
      void refresh();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !list.length) return;
    let cancelled = false;
    const initial: Record<string, TemplatePreview | null> = {};
    for (const meta of list) {
      if (meta.preview?.rebars?.length) {
        initial[meta.id] = meta.preview;
      }
    }
    if (Object.keys(initial).length) {
      setPreviews((prev) => ({ ...initial, ...prev }));
    }

    (async () => {
      for (const meta of list) {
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
  }, [open, list]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((meta) => {
      const g = (meta.group ?? '').trim();
      if (groupFilter === '__ungrouped__') {
        if (g !== '') return false;
      } else if (groupFilter !== '__all__') {
        if (g !== groupFilter) return false;
      }
      if (!q) return true;
      const paramHit = (meta.exposedParams ?? []).some((p) =>
        p.label.toLowerCase().includes(q),
      );
      return (
        meta.name.toLowerCase().includes(q) ||
        g.toLowerCase().includes(q) ||
        (meta.description ?? '').toLowerCase().includes(q) ||
        paramHit
      );
    });
  }, [list, groupFilter, query]);

  useEffect(() => {
    if (!visible.length) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !visible.some((v) => v.id === selectedId)) {
      setSelectedId(visible[0].id);
    }
  }, [visible, selectedId]);

  if (!open) return null;

  const selectedMeta = visible.find((m) => m.id === selectedId) ?? null;
  const selectedPreview = selectedMeta
    ? selectedMeta.preview?.rebars?.length
      ? selectedMeta.preview
      : previews[selectedMeta.id] ?? null
    : null;
  const ungroupedCount = list.filter((t) => !(t.group ?? '').trim()).length;

  const doImport = async (meta: TemplateMeta) => {
    setBusyId(meta.id);
    try {
      const template = await fetchTemplate(meta.id);
      if (importRebarGroup(template)) close();
    } catch (e) {
      showToast(`导入大样失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="template-dialog template-picker-dialog">
        <div className="template-dialog-head">
          <div>
            <div className="template-dialog-title">从钢筋大样库导入</div>
            <div className="template-dialog-sub">
              选择标准钢筋大样，预览大致形状与可调参数后直接导入到当前工程（如需新建或修改大样结构，请到入口「钢筋大样库」）
            </div>
          </div>
          <button className="icon-button" onClick={close} title="关闭">
            ×
          </button>
        </div>

        <div className="template-picker-filters">
          <div className="template-toolbar">
            <input
              className="template-search"
              placeholder="搜索大样名称、分组、说明或参数…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span className="muted">
              {loading
                ? '加载中…'
                : visible.length !== list.length
                  ? `${visible.length} / ${list.length} 个大样`
                  : `共 ${list.length} 个大样`}
            </span>
            <button className="ghost-button" onClick={() => void refresh()} disabled={loading}>
              刷新
            </button>
          </div>

          <div className="group-chip-strip picker-chips">
            <button
              type="button"
              className={`group-chip ${groupFilter === '__all__' ? 'is-active' : ''}`}
              onClick={() => setGroupFilter('__all__')}
            >
              全部 ({list.length})
            </button>
            {groups.map((g) => {
              const cnt = list.filter((t) => (t.group ?? '').trim() === g).length;
              return (
                <button
                  key={g}
                  type="button"
                  className={`group-chip ${groupFilter === g ? 'is-active' : ''}`}
                  onClick={() => setGroupFilter(g)}
                >
                  {g} ({cnt})
                </button>
              );
            })}
            {ungroupedCount > 0 ? (
              <button
                type="button"
                className={`group-chip ${groupFilter === '__ungrouped__' ? 'is-active' : ''}`}
                onClick={() => setGroupFilter('__ungrouped__')}
              >
                未分组 ({ungroupedCount})
              </button>
            ) : null}
          </div>
        </div>

        <div className="template-picker-body">
          <div className="template-grid-pane">
            {error ? <div className="template-error">大样库加载失败：{error}</div> : null}
            {!error && !loading && !list.length ? (
              <div className="empty-hint">大样库为空，请先在入口「钢筋大样库」中添加大样。</div>
            ) : null}
            {!error && list.length > 0 && !visible.length ? (
              <div className="empty-hint">没有匹配的大样</div>
            ) : null}

            <div className="template-card-grid">
              {visible.map((meta) => {
                const isSelected = meta.id === selectedId;
                const preview = meta.preview?.rebars?.length
                  ? meta.preview
                  : previews[meta.id] ?? null;
                const paramCount = meta.exposedParams?.length ?? 0;
                return (
                  <button
                    key={meta.id}
                    type="button"
                    className={`template-card ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedId(meta.id)}
                    onDoubleClick={() => void doImport(meta)}
                  >
                    <div className="template-card-thumb">
                      <RebarPreviewSvg
                        preview={preview}
                        color={meta.color ?? '#f97316'}
                        emptyText={previews[meta.id] === undefined ? '生成预览…' : '需绑定引用'}
                      />
                    </div>
                    <div className="template-card-info">
                      <div className="template-card-title-row">
                        <span
                          className="template-card-dot"
                          style={{ background: meta.color ?? '#f97316' }}
                        />
                        <span className="template-card-name">{meta.name}</span>
                      </div>
                      <div className="template-card-meta">
                        <span className="template-group-badge">
                          {meta.group ? meta.group : '未分组'}
                        </span>
                        <span>
                          Ø{meta.diameter ?? 16} · {paramCount} 参数
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="template-detail-pane">
            {selectedMeta ? (
              <>
                <div className="template-detail-preview">
                  <RebarPreviewSvg
                    preview={selectedPreview}
                    color={selectedMeta.color ?? '#f97316'}
                    emptyText="该大样需在导入后绑定工程对象生成形状"
                  />
                </div>

                <div className="template-detail-header">
                  <span
                    className="template-card-dot"
                    style={{ background: selectedMeta.color ?? '#f97316' }}
                  />
                  <h3>{selectedMeta.name}</h3>
                  <span className="template-group-badge">Ø{selectedMeta.diameter ?? 16}</span>
                  <span className="template-group-badge">
                    {selectedMeta.group ? selectedMeta.group : '未分组'}
                  </span>
                </div>

                {selectedMeta.description ? (
                  <p className="template-detail-desc">{selectedMeta.description}</p>
                ) : null}

                <div className="template-detail-section">
                  <div className="template-detail-label">
                    可调整参数 ({selectedMeta.exposedParams?.length ?? 0})
                  </div>
                  {selectedMeta.exposedParams?.length ? (
                    <div className="template-param-list">
                      {selectedMeta.exposedParams.map((p, idx) => (
                        <div className="template-param-item" key={`${p.key}_${idx}`}>
                          <span className="template-param-name">{p.label}</span>
                          <span className="template-param-val">
                            {p.kind === 'point'
                              ? `可画布拖拽 (${Math.round(p.x)}, ${Math.round(p.y)})`
                              : p.kind === 'boolean'
                                ? p.value
                                  ? '开关：默认开'
                                  : '开关：默认关'
                                : `${p.value} ${p.unit}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="muted">无需额外手动参数</div>
                  )}
                </div>

                <div className="template-detail-section">
                  <div className="template-detail-label">
                    依赖与引用 ({selectedMeta.refSummary?.length ?? 0})
                  </div>
                  {selectedMeta.refSummary?.length ? (
                    <div className="template-ref-list">
                      {selectedMeta.refSummary.map((r, idx) => (
                        <span className="template-ref-pill" key={`${r.kind}_${idx}`}>
                          {r.label}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="muted">无外部依赖</div>
                  )}
                </div>

                <div className="template-detail-cta">
                  <button
                    type="button"
                    className="primary-cta-btn"
                    style={{ width: '100%' }}
                    disabled={busyId === selectedMeta.id}
                    onClick={() => void doImport(selectedMeta)}
                  >
                    {busyId === selectedMeta.id ? '导入中…' : '导入到当前工程'}
                  </button>
                </div>
              </>
            ) : (
              <div className="empty-hint">请从左侧选择一个钢筋大样查看详情</div>
            )}
          </div>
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

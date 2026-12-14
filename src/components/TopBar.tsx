import { useRef } from 'react';
import { buildCapBeamExport, buildExport, useAppStore, type ThemeMode } from '../store';

const THEME_CYCLE: ThemeMode[] = ['dark', 'light', 'system'];
const THEME_LABEL: Record<ThemeMode, string> = {
  dark: '深色',
  light: '浅色',
  system: '跟随系统',
};

function ThemeIcon({ mode }: { mode: ThemeMode }) {
  if (mode === 'dark') {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M20.5 14.8A8.6 8.6 0 1 1 9.2 3.5a7 7 0 0 0 11.3 11.3z"
          fill="currentColor"
        />
      </svg>
    );
  }
  if (mode === 'light') {
    return (
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="4.2" />
        <path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7" />
      </svg>
    );
  }
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </svg>
  );
}

export function TopBar() {
  const appMode = useAppStore((s) => s.appMode);
  const setAppMode = useAppStore((s) => s.setAppMode);
  const capBeam = useAppStore((s) => s.capBeam);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const capBeamDirty = useAppStore((s) => s.capBeamDirty);
  const exitCapBeamEntityEdit = useAppStore((s) => s.exitCapBeamEntityEdit);
  const requestCapBeamFit = useAppStore((s) => s.requestCapBeamFit);
  const resetCapBeamSample = useAppStore((s) => s.resetCapBeamSample);
  const importCapBeamState = useAppStore((s) => s.importCapBeamState);

  const items = useAppStore((s) => s.items);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const mode = useAppStore((s) => s.evaluationMode);
  const setMode = useAppStore((s) => s.setMode);
  const themeMode = useAppStore((s) => s.themeMode);
  const setThemeMode = useAppStore((s) => s.setThemeMode);
  const runAll = useAppStore((s) => s.runAll);
  const dirty = useAppStore((s) => s.dirty);
  const requestFit = useAppStore((s) => s.requestFit);
  const resetSample = useAppStore((s) => s.resetSample);
  const importState = useAppStore((s) => s.importState);
  const setNotice = useAppStore((s) => s.setNotice);

  const libraryEditing = useAppStore((s) => s.libraryEditing);
  const libraryTemplates = useAppStore((s) => s.libraryTemplates);
  const libraryGroups = useAppStore((s) => s.libraryGroups);
  const libraryDetailGroup = useAppStore((s) => s.libraryDetailGroup);
  const libraryDetailDirty = useAppStore((s) => s.libraryDetailDirty);
  const exitLibraryDetail = useAppStore((s) => s.exitLibraryDetail);

  const fileRef = useRef<HTMLInputElement>(null);

  const isCapBeamOverview = appMode === 'capbeam' && !capBeamEditing;
  const isCapBeamEdit = appMode === 'capbeam' && Boolean(capBeamEditing);
  const isLibraryOverview = appMode === 'library' && !libraryEditing;
  const isLibraryEdit = appMode === 'library' && libraryEditing;
  const editingEntity = capBeamEditing
    ? (capBeamEditing.kind === 'skeleton' ? capBeam.skeletons : capBeam.stirrups).find(
        (e) => e.id === capBeamEditing.id,
      )
    : null;

  const activeLibraryDetail = isLibraryEdit
    ? items.find((i) => i.kind === 'rebar' && !i.simpleRebar)
    : undefined;
  const selectedObj = items.find((i) => i.id === selectedItemId);
  const canOpenGraph =
    isLibraryEdit &&
    Boolean(selectedObj && selectedObj.kind === 'rebar' && !selectedObj.simpleRebar);

  const dirtyCount = Object.keys(dirty).length;
  const nextTheme =
    THEME_CYCLE[(THEME_CYCLE.indexOf(themeMode) + 1) % THEME_CYCLE.length];

  const doExport = () => {
    const payload = isCapBeamOverview ? buildCapBeamExport() : buildExport();
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isCapBeamOverview ? 'cap-beam-layout.json' : 'rebar-layout.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <header className="top-bar">
      <div className="brand">
        {isCapBeamEdit ? (
          <button
            type="button"
            className="back-pill-btn"
            onClick={exitCapBeamEntityEdit}
            title="返回盖梁四视图总览"
          >
            ← 返回盖梁总览
          </button>
        ) : isLibraryEdit ? (
          <button
            type="button"
            className="back-pill-btn"
            onClick={() => {
              if (
                libraryDetailDirty &&
                !window.confirm('当前大样有未保存的修改，返回大样列表会丢失未保存改动，确定继续吗？')
              ) {
                return;
              }
              exitLibraryDetail();
            }}
            title="返回钢筋大样库列表"
          >
            ← 返回大样库
          </button>
        ) : (
          <button
            type="button"
            className="back-pill-btn"
            onClick={() => setAppMode('home')}
            title="返回场景选择入口"
          >
            ← 入口
          </button>
        )}
        <span className="brand-mark" />
        <span className="brand-text">
          {isLibraryEdit
            ? `钢筋大样库 · ${activeLibraryDetail?.name ?? '新建大样'}`
            : isLibraryOverview
              ? '钢筋大样库'
              : appMode === 'free'
                ? '自由布筋'
                : isCapBeamEdit
                  ? `盖梁布筋 · ${editingEntity?.name ?? ''}`
                  : '盖梁布筋'}
        </span>
        <span className="brand-sub">
          {isLibraryEdit
            ? `${libraryDetailGroup ? `[${libraryDetailGroup}]` : '未分组'}${
                libraryDetailDirty ? ' · 未保存' : ''
              }`
            : isLibraryOverview
              ? `共 ${libraryTemplates.length} 个大样 · ${libraryGroups.length} 个分组`
              : appMode === 'free'
                ? '外轮廓与大样布筋'
                : isCapBeamEdit
                  ? capBeamEditing?.kind === 'skeleton'
                    ? '立面骨架配筋'
                    : '侧面箍筋配筋'
                  : capBeam.name}
        </span>
      </div>

      <div className="top-actions">
        {!isLibraryOverview ? (
          <>
            <div className="segmented" title="求值模式">
              <button
                className={mode === 'auto' ? 'active' : ''}
                onClick={() => setMode('auto')}
              >
                自动
              </button>
              <button
                className={mode === 'manual' ? 'active' : ''}
                onClick={() => setMode('manual')}
              >
                手动
              </button>
            </div>

            {mode === 'manual' ? (
              <button
                className={`run-button ${dirtyCount || capBeamDirty ? 'hot' : ''}`}
                onClick={runAll}
                title="Ctrl+Enter"
              >
                运行{dirtyCount ? ` (${dirtyCount})` : ''}
              </button>
            ) : null}

            {isLibraryEdit ? (
              <div className="segmented" title="视图">
                <button
                  className={view === 'canvas' ? 'active' : ''}
                  onClick={() => setView('canvas')}
                >
                  图形
                </button>
                <button
                  className={view === 'graph' ? 'active' : ''}
                  onClick={() => canOpenGraph && setView('graph')}
                  disabled={!canOpenGraph}
                  title={!canOpenGraph ? '请先在左侧选中「当前编辑大样」后再打开节点图' : undefined}
                >
                  节点图
                </button>
              </div>
            ) : null}

            {isCapBeamOverview ? (
              <button className="ghost-button" onClick={requestCapBeamFit}>
                适应四视图
              </button>
            ) : view === 'canvas' ? (
              <button className="ghost-button" onClick={requestFit}>
                适应
              </button>
            ) : null}

            {!isLibraryEdit && !isCapBeamEdit ? (
              <>
                <span className="top-divider" />
                <button className="ghost-button" onClick={doExport}>
                  导出
                </button>
                <button className="ghost-button" onClick={() => fileRef.current?.click()}>
                  导入
                </button>
                <button
                  className="ghost-button"
                  onClick={() => {
                    if (
                      window.confirm(
                        isCapBeamOverview
                          ? '恢复默认盖梁工程会覆盖当前盖梁配置，继续吗？'
                          : '恢复默认工程会覆盖当前工程，继续吗？',
                      )
                    ) {
                      if (isCapBeamOverview) resetCapBeamSample();
                      else resetSample();
                    }
                  }}
                >
                  恢复默认
                </button>
              </>
            ) : null}
          </>
        ) : null}

        <button
          className="theme-toggle"
          onClick={() => setThemeMode(nextTheme)}
          title={`颜色模式：${THEME_LABEL[themeMode]}（点击切换为${THEME_LABEL[nextTheme]}）`}
          aria-label={`颜色模式：${THEME_LABEL[themeMode]}，点击切换`}
        >
          <ThemeIcon mode={themeMode} />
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
              const parsed = JSON.parse(text);
              if (isCapBeamOverview) importCapBeamState(parsed);
              else importState(parsed);
            } catch {
              setNotice('导入失败：JSON 解析错误');
            }
            e.target.value = '';
          }}
        />
      </div>
    </header>
  );
}

import { useRef } from 'react';
import { buildExport, useAppStore, type ThemeMode } from '../store';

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
  const fileRef = useRef<HTMLInputElement>(null);

  const hasSelection = items.some((i) => i.id === selectedItemId);
  const dirtyCount = Object.keys(dirty).length;
  const nextTheme =
    THEME_CYCLE[(THEME_CYCLE.indexOf(themeMode) + 1) % THEME_CYCLE.length];

  const doExport = () => {
    const payload = buildExport();
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rebar-layout.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <header className="top-bar">
      <div className="brand">
        <span className="brand-mark" />
        <span className="brand-text">钢筋节点布置</span>
        <span className="brand-sub">技术验证 v0.1</span>
      </div>

      <div className="top-actions">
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
            className={`run-button ${dirtyCount ? 'hot' : ''}`}
            onClick={runAll}
            title="Ctrl+Enter"
          >
            运行{dirtyCount ? ` (${dirtyCount})` : ''}
          </button>
        ) : null}

        <div className="segmented" title="视图">
          <button
            className={view === 'canvas' ? 'active' : ''}
            onClick={() => setView('canvas')}
          >
            图形
          </button>
          <button
            className={view === 'graph' ? 'active' : ''}
            onClick={() => hasSelection && setView('graph')}
            disabled={!hasSelection}
          >
            节点图
          </button>
        </div>

        {view === 'canvas' ? (
          <button className="ghost-button" onClick={requestFit}>
            适应
          </button>
        ) : null}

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
            if (window.confirm('恢复默认工程会覆盖当前工程，继续吗？')) resetSample();
          }}
        >
          恢复默认
        </button>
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
              importState(JSON.parse(text));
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

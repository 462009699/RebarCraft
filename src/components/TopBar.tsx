import { useRef } from 'react';
import { buildExport, useAppStore } from '../store';

export function TopBar() {
  const items = useAppStore((s) => s.items);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const mode = useAppStore((s) => s.evaluationMode);
  const setMode = useAppStore((s) => s.setMode);
  const runAll = useAppStore((s) => s.runAll);
  const dirty = useAppStore((s) => s.dirty);
  const requestFit = useAppStore((s) => s.requestFit);
  const resetSample = useAppStore((s) => s.resetSample);
  const importState = useAppStore((s) => s.importState);
  const setNotice = useAppStore((s) => s.setNotice);
  const fileRef = useRef<HTMLInputElement>(null);

  const hasSelection = items.some((i) => i.id === selectedItemId);
  const dirtyCount = Object.keys(dirty).length;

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

import { useEffect } from 'react';
import { CanvasView } from './components/CanvasView';
import { CapBeamInspector } from './components/CapBeamInspector';
import { CapBeamObjectList } from './components/CapBeamObjectList';
import { CapBeamQuadView } from './components/CapBeamQuadView';
import { GraphEditor } from './components/GraphEditor';
import { HomePortal } from './components/HomePortal';
import { Inspector } from './components/Inspector';
import { ObjectList } from './components/ObjectList';
import { SegmentList } from './components/SegmentList';
import { StatusBar } from './components/StatusBar';
import { TemplateLibrary } from './components/TemplateLibrary';
import { TopBar } from './components/TopBar';
import { saveCapBeamState, saveState, saveTestState, useAppStore } from './store';

export default function App() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const items = useAppStore((s) => s.items);
  const selectedItemId = useAppStore((s) => s.selectedItemId);
  const view = useAppStore((s) => s.view);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const toast = useAppStore((s) => s.toast);
  const selectedItem = items.find((i) => i.id === selectedItemId);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => useAppStore.getState().syncSystemTheme();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (
        state.appMode === 'free' &&
        (state.items !== previous.items || state.evaluationMode !== previous.evaluationMode)
      ) {
        saveState(state.items, state.evaluationMode);
      }
      if (
        state.appMode === 'test' &&
        (state.items !== previous.items || state.evaluationMode !== previous.evaluationMode)
      ) {
        saveTestState(state.items, state.evaluationMode);
      }
      if (state.capBeam !== previous.capBeam) {
        saveCapBeamState(state.capBeam);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        const state = useAppStore.getState();
        if (state.evaluationMode === 'manual') {
          e.preventDefault();
          state.runAll();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (appMode === 'home') {
    return (
      <>
        <HomePortal />
        {toast ? (
          <div className="toast-bar" role="status">
            {toast}
          </div>
        ) : null}
      </>
    );
  }

  if (appMode === 'capbeam' && !capBeamEditing) {
    return (
      <div className="app">
        <TopBar />
        <div className="workspace">
          <CapBeamObjectList />
          <main className="center-panel">
            <CapBeamQuadView />
          </main>
          <CapBeamInspector />
        </div>
        <StatusBar />
        {toast ? (
          <div className="toast-bar" role="status">
            {toast}
          </div>
        ) : null}
      </div>
    );
  }

  const canvasKey = capBeamEditing
    ? `${capBeamEditing.kind}:${capBeamEditing.id}`
    : appMode === 'test'
      ? 'test'
      : 'free';

  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        {appMode === 'test' && selectedItem?.segments ? (
          <SegmentList item={selectedItem} />
        ) : (
          <ObjectList />
        )}
        <main className="center-panel">
          {view === 'graph' && selectedItem && !selectedItem.segments ? (
            <GraphEditor item={selectedItem} />
          ) : (
            <CanvasView key={canvasKey} />
          )}
        </main>
        <Inspector />
      </div>
      <StatusBar />
      <TemplateLibrary />
      {toast ? (
        <div className="toast-bar" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

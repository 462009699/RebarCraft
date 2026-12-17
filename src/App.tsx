import { useEffect } from 'react';
import { CanvasView } from './components/CanvasView';
import { CapBeamInspector } from './components/CapBeamInspector';
import { CapBeamObjectList } from './components/CapBeamObjectList';
import { CapBeamQuadView } from './components/CapBeamQuadView';
import { GraphEditor } from './components/GraphEditor';
import { HomePortal } from './components/HomePortal';
import { Inspector } from './components/Inspector';
import { LibraryBrowser } from './components/LibraryBrowser';
import { LibrarySidebar } from './components/LibrarySidebar';
import { ObjectList } from './components/ObjectList';
import { StatusBar } from './components/StatusBar';
import { TemplateLibrary } from './components/TemplateLibrary';
import { TopBar } from './components/TopBar';
import { saveCapBeamState, saveLibraryScene, saveState, useAppStore } from './store';

export default function App() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const libraryEditing = useAppStore((s) => s.libraryEditing);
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
      if (state.appMode === 'library' && state.items !== previous.items) {
        saveLibraryScene(state.items);
      }
      if (state.capBeam !== previous.capBeam) {
        saveCapBeamState(state.capBeam);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const isEditableTarget = (el: Element | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      return (
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.isContentEditable
      );
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        const state = useAppStore.getState();
        if (
          state.evaluationMode === 'manual' &&
          !(state.appMode === 'library' && !state.libraryEditing)
        ) {
          e.preventDefault();
          state.runAll();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
        if (isEditableTarget(document.activeElement)) return;
        const state = useAppStore.getState();
        const inLayoutEditor =
          state.appMode === 'free' || (state.appMode === 'capbeam' && Boolean(state.capBeamEditing));
        if (!inLayoutEditor || state.geometryPickSession || state.templatesOpen) return;
        const active = state.items.find((i) => i.id === state.selectedItemId);
        if (active && (active.kind === 'rebar' || active.kind === 'guide')) {
          e.preventDefault();
          state.duplicateItem(active.id);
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

  if (appMode === 'library' && !libraryEditing) {
    return (
      <div className="app">
        <TopBar />
        <LibraryBrowser />
        <StatusBar />
        {toast ? (
          <div className="toast-bar" role="status">
            {toast}
          </div>
        ) : null}
      </div>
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
        <TemplateLibrary />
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
    : appMode === 'library'
      ? 'library'
      : 'free';

  const canShowGraph =
    appMode === 'library' &&
    view === 'graph' &&
    Boolean(selectedItem && selectedItem.kind === 'rebar' && !selectedItem.simpleRebar);

  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        {appMode === 'library' ? <LibrarySidebar /> : <ObjectList />}
        <main className="center-panel">
          {canShowGraph && selectedItem ? (
            <GraphEditor item={selectedItem} />
          ) : (
            <CanvasView key={canvasKey} />
          )}
        </main>
        <Inspector />
      </div>
      <StatusBar />
      {appMode !== 'library' ? <TemplateLibrary /> : null}
      {toast ? (
        <div className="toast-bar" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

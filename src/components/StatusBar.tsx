import { totalIssueCounts } from '../engine';
import { useAppStore } from '../store';

export function StatusBar() {
  const results = useAppStore((s) => s.results);
  const items = useAppStore((s) => s.items);
  const mode = useAppStore((s) => s.evaluationMode);
  const dirty = useAppStore((s) => s.dirty);
  const notice = useAppStore((s) => s.notice);
  const counts = totalIssueCounts(results);
  const dirtyCount = Object.keys(dirty).length;

  return (
    <footer className="status-bar">
      <span>{mode === 'auto' ? '自动重算' : '手动运行'}</span>
      <span>待运行 {dirtyCount}</span>
      <span className={counts.errors ? 'status-error' : ''}>错误 {counts.errors}</span>
      <span className={counts.warnings ? 'status-warning' : ''}>警告 {counts.warnings}</span>
      <span>{items.length} 个对象</span>
      <span className="status-spacer" />
      {notice ? <span className="status-notice">{notice}</span> : null}
      <span className="status-hint">mm · Y 向上</span>
    </footer>
  );
}

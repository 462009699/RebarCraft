import { totalIssueCounts } from '../engine';
import { useAppStore } from '../store';

export function StatusBar() {
  const appMode = useAppStore((s) => s.appMode);
  const capBeam = useAppStore((s) => s.capBeam);
  const capBeamEvaluated = useAppStore((s) => s.capBeamEvaluated);
  const capBeamEditing = useAppStore((s) => s.capBeamEditing);
  const capBeamDirty = useAppStore((s) => s.capBeamDirty);
  const results = useAppStore((s) => s.results);
  const items = useAppStore((s) => s.items);
  const mode = useAppStore((s) => s.evaluationMode);
  const dirty = useAppStore((s) => s.dirty);
  const notice = useAppStore((s) => s.notice);

  if (appMode === 'capbeam' && !capBeamEditing) {
    const stats = capBeamEvaluated.stats;
    return (
      <footer className="status-bar">
        <span>{capBeam.evaluationMode === 'auto' ? '自动重算' : '手动运行'}</span>
        <span>{capBeamDirty ? '待运行' : '已同步'}</span>
        <span className={stats.errors ? 'status-error' : ''}>错误 {stats.errors}</span>
        <span className={stats.warnings ? 'status-warning' : ''}>警告 {stats.warnings}</span>
        <span>
          {stats.skeletonSlices} 片骨架 · {stats.stirrupSlices} 道箍筋 · {stats.totalRebarCount} 根钢筋
        </span>
        <span className="status-spacer" />
        {notice ? <span className="status-notice">{notice}</span> : null}
        <span className="status-hint">mm · X 长度 / Y 高度 / Z 宽度</span>
      </footer>
    );
  }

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

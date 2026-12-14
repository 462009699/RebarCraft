import { useAppStore } from '../store';
import type { CapBeamEntity } from '../capbeamModel';

export function CapBeamObjectList() {
  const capBeam = useAppStore((s) => s.capBeam);
  const evaluated = useAppStore((s) => s.capBeamEvaluated);
  const selected = useAppStore((s) => s.capBeamSelected);
  const dirty = useAppStore((s) => s.capBeamDirty);
  const selectTarget = useAppStore((s) => s.selectCapBeamTarget);
  const addSkeleton = useAppStore((s) => s.addCapBeamSkeleton);
  const addStirrup = useAppStore((s) => s.addCapBeamStirrup);
  const duplicateEntity = useAppStore((s) => s.duplicateCapBeamEntity);
  const deleteEntity = useAppStore((s) => s.deleteCapBeamEntity);
  const updateMeta = useAppStore((s) => s.updateCapBeamEntityMeta);
  const enterEdit = useAppStore((s) => s.enterCapBeamEntityEdit);

  const evalSkMap = new Map(evaluated.skeletons.map((s) => [s.entity.id, s]));
  const evalStMap = new Map(evaluated.stirrups.map((s) => [s.entity.id, s]));

  const renderEntityRow = (entity: CapBeamEntity) => {
    const isSelected = selected.kind === entity.kind && selected.id === entity.id;
    const evalData =
      entity.kind === 'skeleton' ? evalSkMap.get(entity.id) : evalStMap.get(entity.id);
    const errors = evalData?.issues.filter((i) => i.severity === 'error').length ?? 0;
    const warnings = evalData?.issues.filter((i) => i.severity === 'warning').length ?? 0;
    const count = evalData?.placement.positions.length ?? 0;
    const unit = entity.kind === 'skeleton' ? '片' : '道';

    return (
      <div
        key={entity.id}
        className={`object-row ${isSelected ? 'active' : ''} ${entity.visible ? '' : 'is-hidden'}`}
        onClick={() => selectTarget({ kind: entity.kind, id: entity.id })}
        onDoubleClick={() => enterEdit(entity.kind, entity.id)}
        title="单击选中并配置布置位置 · 双击进入编辑内部钢筋"
      >
        <span className="object-color" style={{ background: entity.color }} />
        <span className="object-main">
          <span className="object-name">{entity.name}</span>
          <span className="object-meta">
            {entity.rebarGroups.filter((g) => g.kind === 'rebar').length} 组钢筋 · {count} {unit}
          </span>
        </span>
        <span className="object-badges">
          {dirty ? <span className="badge pending">待运行</span> : null}
          {errors ? <span className="badge error">{errors}</span> : null}
          {!errors && warnings ? <span className="badge warning">{warnings}</span> : null}
        </span>
        <button
          type="button"
          className="icon-button"
          title="编辑配筋"
          onClick={(e) => {
            e.stopPropagation();
            enterEdit(entity.kind, entity.id);
          }}
        >
          ✎
        </button>
        <button
          type="button"
          className="icon-button"
          title={entity.visible ? '隐藏' : '显示'}
          onClick={(e) => {
            e.stopPropagation();
            updateMeta(entity.kind, entity.id, { visible: !entity.visible });
          }}
        >
          {entity.visible ? '◉' : '○'}
        </button>
        <button
          type="button"
          className="icon-button"
          title="复制"
          onClick={(e) => {
            e.stopPropagation();
            duplicateEntity(entity.kind, entity.id);
          }}
        >
          ⧉
        </button>
        <button
          type="button"
          className="icon-button danger"
          title="删除"
          onClick={(e) => {
            e.stopPropagation();
            if (window.confirm(`确定删除「${entity.name}」吗？`)) {
              deleteEntity(entity.kind, entity.id);
            }
          }}
        >
          ×
        </button>
      </div>
    );
  };

  const p = capBeam.params;
  const totalCount = 1 + capBeam.skeletons.length + capBeam.stirrups.length;

  return (
    <aside className="object-panel">
      <div className="panel-head">
        <span>盖梁构件</span>
        <span className="panel-count">{totalCount}</span>
      </div>

      <div className="object-list">
        <div
          className={`object-row ${selected.kind === 'outline' ? 'active' : ''}`}
          onClick={() => selectTarget({ kind: 'outline' })}
          title="点击在右侧修改盖梁尺寸参数"
        >
          <span className="object-color" style={{ background: '#60a5fa' }} />
          <span className="object-main">
            <span className="object-name">盖梁外形</span>
            <span className="object-meta">
              {p.length} × {p.height} × {p.width}
              {p.chamferWidth > 0 && p.chamferHeight > 0
                ? ` · 倒角 ${p.chamferWidth}×${p.chamferHeight}`
                : ' · 矩形'}
            </span>
          </span>
          {evaluated.paramsError ? <span className="badge error">!</span> : null}
        </div>

        <div className="list-divider">
          <span>骨架（立面）</span>
          <span>{capBeam.skeletons.length}</span>
        </div>
        {capBeam.skeletons.map(renderEntityRow)}
        {!capBeam.skeletons.length ? <div className="empty-hint">还没有定义骨架</div> : null}

        <div className="list-divider">
          <span>箍筋（侧面）</span>
          <span>{capBeam.stirrups.length}</span>
        </div>
        {capBeam.stirrups.map(renderEntityRow)}
        {!capBeam.stirrups.length ? <div className="empty-hint">还没有定义箍筋</div> : null}
      </div>

      <div className="object-footer capbeam-object-footer">
        <button type="button" className="add-group-button" onClick={addSkeleton}>
          + 新建骨架
        </button>
        <button type="button" className="add-group-button" onClick={addStirrup}>
          + 新建箍筋
        </button>
      </div>
    </aside>
  );
}

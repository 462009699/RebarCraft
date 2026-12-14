import { useEffect, useState } from 'react';
import { useAppStore, type ThemeMode } from '../store';
import { listTemplateGroups, listTemplates } from '../templates';

const THEME_CYCLE: ThemeMode[] = ['dark', 'light', 'system'];
const THEME_LABEL: Record<ThemeMode, string> = {
  dark: '深色',
  light: '浅色',
  system: '跟随系统',
};

export function HomePortal() {
  const setAppMode = useAppStore((s) => s.setAppMode);
  const freeSnapshot = useAppStore((s) => s.freeSnapshot);
  const capBeam = useAppStore((s) => s.capBeam);
  const themeMode = useAppStore((s) => s.themeMode);
  const setThemeMode = useAppStore((s) => s.setThemeMode);

  const [libStats, setLibStats] = useState<{ count: number; groups: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listTemplates(), listTemplateGroups()])
      .then(([templates, groups]) => {
        if (!cancelled) setLibStats({ count: templates.length, groups: groups.length });
      })
      .catch(() => {
        // 离线或接口不可用时保持 null
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const nextTheme =
    THEME_CYCLE[(THEME_CYCLE.indexOf(themeMode) + 1) % THEME_CYCLE.length];
  const freeGroupCount = freeSnapshot.items.filter((i) => i.kind === 'rebar').length;

  return (
    <div className="portal-page">
      <header className="portal-header">
        <div className="brand">
          <span className="brand-mark" />
          <span className="brand-text">参数化钢筋布置系统</span>
          <span className="brand-sub">大样库驱动 · 设计布置联动</span>
        </div>
        <button
          className="theme-toggle"
          onClick={() => setThemeMode(nextTheme)}
          title={`颜色模式：${THEME_LABEL[themeMode]}（点击切换为${THEME_LABEL[nextTheme]}）`}
        >
          {themeMode === 'dark' ? '☾' : themeMode === 'light' ? '☀' : '◐'}
        </button>
      </header>

      <main className="portal-main">
        <div className="portal-hero">
          <h1>选择工作场景</h1>
          <p>
            设计人员可在「自由布筋」与「盖梁布筋」中直接从钢筋大样库导入钢筋并调整参数；如需编写、分组管理或调试大样节点图，请进入「钢筋大样库」。
          </p>
        </div>

        <div className="portal-cards">
          <section className="portal-card" onClick={() => setAppMode('free')}>
            <div className="portal-card-visual">
              <svg viewBox="0 0 280 140" className="portal-svg">
                <rect x="24" y="24" width="232" height="92" rx="6" fill="rgba(96,165,250,0.08)" stroke="#60a5fa" strokeWidth="2" />
                <path d="M 38 40 L 242 40 M 38 100 L 242 100" stroke="#f97316" strokeWidth="3" strokeLinecap="round" />
                <path d="M 55 100 L 95 40 L 140 40 L 185 100 L 225 40" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinejoin="round" />
                <circle cx="24" cy="24" r="4" fill="#60a5fa" />
                <circle cx="256" cy="24" r="4" fill="#60a5fa" />
                <circle cx="256" cy="116" r="4" fill="#60a5fa" />
                <circle cx="24" cy="116" r="4" fill="#60a5fa" />
              </svg>
            </div>
            <div className="portal-card-body">
              <div className="portal-card-tag">设计工作台</div>
              <h2>自由布筋</h2>
              <p>
                通过拖拽或增减顶点快速定义任意闭合外轮廓，直接从钢筋大样库导入标准钢筋并调整参数完成二维布筋。
              </p>
              <div className="portal-card-meta">
                当前本地工程：外轮廓 + {freeGroupCount} 个钢筋组
              </div>
              <button
                type="button"
                className="portal-enter-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setAppMode('free');
                }}
              >
                进入自由布筋 →
              </button>
            </div>
          </section>

          <section className="portal-card is-featured" onClick={() => setAppMode('capbeam')}>
            <div className="portal-card-visual">
              <svg viewBox="0 0 280 140" className="portal-svg">
                <rect x="16" y="14" width="118" height="52" rx="4" fill="rgba(56,189,248,0.06)" stroke="rgba(148,163,184,0.35)" />
                <polygon points="24,44 42,58 108,58 126,44 126,24 24,24" fill="rgba(96,165,250,0.12)" stroke="#60a5fa" strokeWidth="1.5" />
                <path d="M 28 28 L 122 28 M 28 43 L 44 54 L 106 54 L 122 43" fill="none" stroke="#22c55e" strokeWidth="1.8" />
                <line x1="75" y1="18" x2="75" y2="62" stroke="#14b8a6" strokeWidth="1.4" strokeDasharray="3 2" />

                <rect x="146" y="14" width="118" height="52" rx="4" fill="rgba(56,189,248,0.06)" stroke="rgba(148,163,184,0.35)" />
                <rect x="180" y="22" width="50" height="36" fill="rgba(96,165,250,0.12)" stroke="#60a5fa" strokeWidth="1.5" />
                <rect x="184" y="26" width="42" height="28" rx="3" fill="none" stroke="#f97316" strokeWidth="1.8" />

                <rect x="16" y="74" width="118" height="52" rx="4" fill="rgba(56,189,248,0.06)" stroke="rgba(148,163,184,0.35)" />
                <rect x="24" y="84" width="102" height="32" fill="rgba(96,165,250,0.1)" stroke="#60a5fa" strokeWidth="1.4" />
                <line x1="24" y1="92" x2="126" y2="92" stroke="#22c55e" strokeWidth="1.3" />
                <line x1="24" y1="108" x2="126" y2="108" stroke="#22c55e" strokeWidth="1.3" />
                <line x1="45" y1="84" x2="45" y2="116" stroke="#f97316" strokeWidth="1.2" />
                <line x1="65" y1="84" x2="65" y2="116" stroke="#f97316" strokeWidth="1.2" />
                <line x1="85" y1="84" x2="85" y2="116" stroke="#f97316" strokeWidth="1.2" />
                <line x1="105" y1="84" x2="105" y2="116" stroke="#f97316" strokeWidth="1.2" />

                <rect x="146" y="74" width="118" height="52" rx="4" fill="rgba(56,189,248,0.06)" stroke="rgba(148,163,184,0.35)" />
                <path d="M 164 96 L 180 112 L 222 112 L 236 96 L 236 86 L 164 86 Z" fill="rgba(96,165,250,0.14)" stroke="#60a5fa" strokeWidth="1.3" />
                <path d="M 176 82 L 246 82 L 236 86 L 164 86 Z" fill="rgba(96,165,250,0.09)" stroke="#60a5fa" strokeWidth="1.1" />
                <path d="M 168 89 L 232 89" stroke="#22c55e" strokeWidth="1.6" />
                <path d="M 176 85 L 240 85" stroke="#22c55e" strokeWidth="1.6" />
              </svg>
            </div>
            <div className="portal-card-body">
              <div className="portal-card-tag">桥梁专项场景</div>
              <h2>盖梁布筋</h2>
              <p>
                用长、高、宽及倒角尺寸驱动盖梁轮廓；立面、侧面（任意位置剖切）、平面与三维实时联动，从大样库导入骨架与箍筋并配置空间位置。
              </p>
              <div className="portal-card-meta">
                {capBeam.params.length}×{capBeam.params.height}×{capBeam.params.width} mm ·{' '}
                {capBeam.skeletons.length} 套骨架 · {capBeam.stirrups.length} 套箍筋
              </div>
              <button
                type="button"
                className="portal-enter-btn primary"
                onClick={(e) => {
                  e.stopPropagation();
                  setAppMode('capbeam');
                }}
              >
                进入盖梁布筋 →
              </button>
            </div>
          </section>

          <section className="portal-card" onClick={() => setAppMode('library')}>
            <div className="portal-card-visual">
              <svg viewBox="0 0 280 140" className="portal-svg">
                <rect x="18" y="24" width="66" height="36" rx="5" fill="rgba(56,189,248,0.1)" stroke="#38bdf8" strokeWidth="1.5" />
                <rect x="108" y="18" width="70" height="38" rx="5" fill="rgba(167,139,250,0.12)" stroke="#a78bfa" strokeWidth="1.5" />
                <rect x="108" y="80" width="70" height="38" rx="5" fill="rgba(250,204,21,0.12)" stroke="#eab308" strokeWidth="1.5" />
                <rect x="200" y="50" width="62" height="38" rx="5" fill="rgba(34,197,94,0.12)" stroke="#22c55e" strokeWidth="1.5" />
                <path d="M 84 42 C 96 42 96 37 108 37" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
                <path d="M 84 46 C 96 46 96 99 108 99" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
                <path d="M 178 37 C 189 37 189 65 200 65" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
                <path d="M 178 99 C 189 99 189 74 200 74" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
                <text x="51" y="46" textAnchor="middle" fill="#cbd5e1" fontSize="10">参数</text>
                <text x="143" y="41" textAnchor="middle" fill="#cbd5e1" fontSize="10">几何</text>
                <text x="143" y="103" textAnchor="middle" fill="#cbd5e1" fontSize="10">段落</text>
                <text x="231" y="73" textAnchor="middle" fill="#cbd5e1" fontSize="10">输出</text>
              </svg>
            </div>
            <div className="portal-card-body">
              <div className="portal-card-tag">高级 · 节点图工作台</div>
              <h2>钢筋大样库</h2>
              <p>
                集中分组管理、调试与编辑钢筋大样节点图，支持拖拽生成测试外轮廓与测试参考钢筋进行实时验证。
              </p>
              <div className="portal-card-meta">
                {libStats
                  ? `大样库：${libStats.count} 个大样 · ${libStats.groups} 个分组`
                  : '大样库：连接本地服务中…'}
              </div>
              <button
                type="button"
                className="portal-enter-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setAppMode('library');
                }}
              >
                进入钢筋大样库 →
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

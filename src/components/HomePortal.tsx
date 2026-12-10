import { useAppStore, type ThemeMode } from '../store';

const THEME_CYCLE: ThemeMode[] = ['dark', 'light', 'system'];
const THEME_LABEL: Record<ThemeMode, string> = {
  dark: '深色',
  light: '浅色',
  system: '跟随系统',
};

export function HomePortal() {
  const setAppMode = useAppStore((s) => s.setAppMode);
  const freeSnapshot = useAppStore((s) => s.freeSnapshot);
  const testSnapshot = useAppStore((s) => s.testSnapshot);
  const capBeam = useAppStore((s) => s.capBeam);
  const themeMode = useAppStore((s) => s.themeMode);
  const setThemeMode = useAppStore((s) => s.setThemeMode);

  const nextTheme =
    THEME_CYCLE[(THEME_CYCLE.indexOf(themeMode) + 1) % THEME_CYCLE.length];
  const freeGroupCount = freeSnapshot.items.filter((i) => i.kind === 'rebar').length;
  const testGroupCount = testSnapshot.items.filter((i) => i.segments).length;

  return (
    <div className="portal-page">
      <header className="portal-header">
        <div className="brand">
          <span className="brand-mark" />
          <span className="brand-text">参数化钢筋布置系统</span>
          <span className="brand-sub">节点化参数设计 · 多视图联动</span>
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
          <h1>选择布筋工作场景</h1>
          <p>
            可进入通用的二维自由参数化布筋环境，或选择桥梁盖梁专项场景进行立面、侧面、平面与三维一体化布筋。
          </p>
        </div>

        <div className="portal-cards">
          <section className="portal-card" onClick={() => setAppMode('free')}>
            <div className="portal-card-visual">
              <svg viewBox="0 0 280 140" className="portal-svg">
                <rect x="24" y="24" width="232" height="92" rx="6" fill="rgba(96,165,250,0.08)" stroke="#60a5fa" strokeWidth="2" />
                <path d="M 38 40 L 242 40 M 38 100 L 242 100" stroke="#f97316" strokeWidth="3" strokeLinecap="round" />
                <path d="M 55 100 L 95 40 L 140 40 L 185 100 L 225 40" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinejoin="round" />
                <circle cx="95" cy="40" r="4" fill="#38bdf8" />
                <circle cx="185" cy="100" r="4" fill="#38bdf8" />
              </svg>
            </div>
            <div className="portal-card-body">
              <div className="portal-card-tag">通用工作台</div>
              <h2>自由布筋</h2>
              <p>
                通过节点图自由构造任意闭合截面轮廓（含圆弧），使用路径段落、线性阵列、求交与跨对象引用完成通用二维参数化布筋。
              </p>
              <div className="portal-card-meta">
                当前本地工程：构造线 + {freeGroupCount} 个钢筋组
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
                {/* 四视图缩略示意 */}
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
                直接用长、高、宽及倒角尺寸驱动盖梁轮廓；立面图、侧面图（任意位置剖切）、平面图与三维实时联动，独立定义多套骨架与箍筋并配置空间位置。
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

          <section className="portal-card" onClick={() => setAppMode('test')}>
            <div className="portal-card-visual">
              <svg viewBox="0 0 280 140" className="portal-svg">
                <rect x="24" y="24" width="232" height="92" rx="6" fill="rgba(96,165,250,0.08)" stroke="#60a5fa" strokeWidth="2" />
                <path
                  d="M 52 96 L 128 96 A 34 34 0 0 1 162 62 L 228 62"
                  fill="none"
                  stroke="#22c55e"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
                <path d="M 228 62 L 52 96" fill="none" stroke="#22c55e" strokeWidth="1.6" strokeDasharray="5 4" opacity="0.7" />
                <circle cx="52" cy="96" r="5" fill="#38bdf8" />
                <circle cx="128" cy="96" r="4" fill="#f97316" />
                <circle cx="162" cy="62" r="4" fill="#f97316" />
                <circle cx="228" cy="62" r="4" fill="#f97316" />
              </svg>
            </div>
            <div className="portal-card-body">
              <div className="portal-card-tag">试验工作台</div>
              <h2>测试布筋</h2>
              <p>
                用简化段落快速拼接钢筋路径：左侧增删起点、直线段、圆弧段与结束，右侧调参数，图形视图实时联动。
              </p>
              <div className="portal-card-meta">
                构造线沿用节点图 · 当前 {testGroupCount} 个段落组
              </div>
              <button
                type="button"
                className="portal-enter-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setAppMode('test');
                }}
              >
                进入测试布筋 →
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

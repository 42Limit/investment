import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtNum } from '../lib.js';
import { LineChart, ScatterChart, Notes, ErrState } from '../components.jsx';
import { useApp } from '../context.js';

const QUAD = {
  '复苏': { color: '#10b981', cond: '增长扩张 · 通胀偏低' },
  '过热': { color: '#ef4444', cond: '增长扩张 · 通胀偏高' },
  '滞胀': { color: '#f59e0b', cond: '增长放缓 · 通胀偏高' },
  '衰退压力': { color: '#3b82f6', cond: '增长放缓 · 通胀偏低' }
};

export default function CycleView() {
  const app = useApp();
  const [c, setC] = useState(null);
  const [err, setErr] = useState(null);

  const load = useCallback(() => {
    app.setStatus('busy', '计算象限…');
    api('/api/macro/cycle')
      .then((d) => { setC(d); setErr(null); app.setStatus('ok', '已连接'); })
      .catch((e) => { setErr(e); app.setStatus('err', '读取失败'); });
  }, [app]);

  useEffect(() => { load(); }, [load]);

  const scatterCfg = useMemo(() => c ? {
    height: 460, xMid: c.cpi_threshold, yMid: c.gdp_threshold, recent: c.recent_window || 12
  } : null, [c]);
  const gdpCfg = useMemo(() => ({
    height: 220, unit: '%', zeroLine: true, color: '#10b981',
    tipLabel: 'GDP 增速', yFmt: (v) => fmtNum(v, 0) + '%'
  }), []);
  const cpiCfg = useMemo(() => ({
    height: 220, unit: '%', color: '#ef4444',
    tipLabel: 'CPI 同比', yFmt: (v) => fmtNum(v, 0) + '%'
  }), []);

  if (err && !c) {
    return (
      <section className="view" id="view-cycle">
        <div className="page-head"><div><h1>增长 × 通胀 周期定位</h1></div><div className="page-meta" id="cyMeta" /></div>
        <div className="panel"><div className="panel-body"><ErrState error={err} /></div></div>
      </section>
    );
  }
  if (!c) {
    return (
      <section className="view" id="view-cycle">
        <div className="page-head">
          <div>
            <h1>增长 × 通胀 周期定位</h1>
            <p>以实际 GDP 环比折年率衡量增长方向、以 CPI 同比衡量通胀水平，把当前经济状态放进四象限。这是描述性定位，不是预测，也不构成投资建议。</p>
          </div>
          <div className="page-meta" id="cyMeta" />
        </div>
        <div className="cycle-grid">
          <div className="panel"><div className="panel-body"><div className="state"><div className="skeleton" style={{ width: '100%', height: 420 }} /></div></div></div>
        </div>
      </section>
    );
  }

  const qc = { '过热': 'q-overheat', '复苏': 'q-recovery', '滞胀': 'q-stagflation', '衰退压力': 'q-slowdown' }[c.quadrant] || '';
  const total = Object.keys(c.quadrant_counts).reduce((a, k) => a + c.quadrant_counts[k], 0);

  return (
    <section className="view" id="view-cycle">
      <div className="page-head">
        <div>
          <h1>增长 × 通胀 周期定位</h1>
          <p>以实际 GDP 环比折年率衡量增长方向、以 CPI 同比衡量通胀水平，把当前经济状态放进四象限。这是描述性定位，不是预测，也不构成投资建议。</p>
        </div>
        <div className="page-meta" id="cyMeta">
          轨迹 <b>{c.trajectory_span ? c.trajectory_span[0] + ' ~ ' + c.trajectory_span[1] : '—'}</b><br />
          观测 <b>{c.trajectory.length}</b> 个季度<br />定位 <b>{c.quadrant}</b>
        </div>
      </div>

      <div className="cycle-grid">
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-head">
            <div>
              <h2>历史轨迹</h2>
              <div className="sub">每个点代表一个季度：GDP 取该季增速，CPI 取该季末月同比。深色折线为近 12 个季度路径。GDP 初值约在季末后 1 个月发布，图上按季度标注，不可用于实时择时。</div>
            </div>
          </div>
          <div className="panel-body">
            <ScatterChart id="cyScatter" traj={c.trajectory} cfg={scatterCfg} style={{ minHeight: 460 }} />
          </div>
        </div>

        <div>
          <div className="panel">
            <div className="panel-head"><h2>当前定位</h2></div>
            <div className="panel-body">
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
                <div id="cyQuadrant" style={{ fontSize: 27, fontWeight: 600, letterSpacing: '-.01em' }}>{c.quadrant}</div>
                <span className={'chip ' + (c.quadrant === '过热' ? 'warn' : c.quadrant === '复苏' ? 'ok' : 'accent')} id="cyChip">
                  {c.growth + ' · ' + c.inflation}
                </span>
              </div>
              <div style={{ marginTop: 14, fontSize: 12.5, color: 'var(--ink2)', lineHeight: 2 }} id="cyDetail">
                <div>增长方向 <b>{c.growth}</b>：GDP 增速 <b>{fmtNum(c.gdp_growth, 2)}%</b>，历史中位 <b>{fmtNum(c.gdp_threshold, 2)}%</b></div>
                <div>通胀水平 <b>{c.inflation}</b>：CPI 同比 <b>{fmtNum(c.cpi_yoy, 2)}%</b>，历史中位 <b>{fmtNum(c.cpi_threshold, 2)}%</b></div>
                <div style={{ color: 'var(--muted)', fontSize: 11.5 }}>GDP 观测 {c.date}；CPI 观测 {c.cpi_yoy_date}</div>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <div>
                <h2>四象限历史停留</h2>
                <div className="sub">1948 年至今，按季度计数</div>
              </div>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              <div className="q-legend" id="cyLegend" style={{ border: 0 }}>
                {Object.keys(QUAD).map((k) => {
                  const n = c.quadrant_counts[k] || 0;
                  const pct = total ? (n / total * 100) : 0;
                  return (
                    <div className={'q-row' + (k === c.quadrant ? ' now' : '')} key={k}>
                      <span className="q-swatch" style={{ background: QUAD[k].color }} />
                      <span className="q-name">{k}</span>
                      <span className="q-cond">{QUAD[k].cond}</span>
                      <span className="q-count">{n} 季 · {pct.toFixed(0)}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head"><h2>判读方法</h2></div>
            <div className="panel-body">
              <Notes id="cyNotes" items={c.notes || []} style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }} />
            </div>
          </div>
        </div>
      </div>

      <div className="chart-stack" style={{ marginTop: 18 }}>
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-head"><h2>实际 GDP 环比折年率</h2><span className="sub">%</span></div>
          <div className="panel-body"><LineChart id="cyGdp" points={c.gdp_history} cfg={gdpCfg} style={{ minHeight: 300 }} /></div>
        </div>
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-head"><h2>CPI 同比</h2><span className="sub">%</span></div>
          <div className="panel-body"><LineChart id="cyCpi" points={c.cpi_yoy_history} cfg={cpiCfg} style={{ minHeight: 300 }} /></div>
        </div>
      </div>
    </section>
  );
}

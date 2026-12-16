import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtNum, fmtSigned } from '../lib.js';
import { Notes, ErrState } from '../components.jsx';
import { useApp } from '../context.js';

const AL_COLORS = { '股票': '#d93025', '长期国债': '#1a73e8', '黄金': '#9334e6', '现金': '#4285f4' };
const AL_QUADS = ['复苏', '过热', '滞胀', '衰退压力'];
const QUAD_CLS = { '过热': 'q-overheat', '复苏': 'q-recovery', '滞胀': 'q-stagflation', '衰退压力': 'q-slowdown' };

export default function AllocationView() {
  const app = useApp();
  const [d, setD] = useState(null);
  const [quad, setQuad] = useState('复苏');
  const [err, setErr] = useState(null);

  const load = useCallback(() => {
    app.setStatus('busy', '计算周期配置…');
    api('/api/macro/asset-quadrant')
      .then((res) => { setD(res); setQuad(res.current.quadrant); setErr(null); app.setStatus('ok', '已连接'); })
      .catch((e) => { setErr(e); app.setStatus('err', '读取失败'); });
  }, [app]);

  useEffect(() => { load(); }, [load]);

  const rankRows = useMemo(() => (d ? (d.by_quadrant[quad] || []) : []), [d, quad]);
  const bestByQuad = useMemo(() => {
    const out = {};
    if (d) AL_QUADS.forEach((q) => {
      const rows = d.by_quadrant[q] || [];
      out[q] = rows.length ? rows[0].asset : null;
    });
    return out;
  }, [d]);

  if (err && !d) {
    return (
      <section className="view" id="view-allocation">
        <div className="page-head"><div><h1>经济周期与资产表现</h1></div><div className="page-meta" id="alMeta" /></div>
        <div className="panel"><div className="panel-body"><ErrState error={err} /></div></div>
      </section>
    );
  }
  if (!d || !d.ok) {
    return (
      <section className="view" id="view-allocation">
        <div className="page-head">
          <div>
            <h1>经济周期与资产表现</h1>
            <p>回答一个具体的问题：在当前增长×通胀象限里，历史上哪类资产表现更好。结论是历史统计归因，不预测未来，也不构成投资建议。</p>
          </div>
          <div className="page-meta" id="alMeta" />
        </div>
        <div className="status-strip" id="alCards" />
      </section>
    );
  }

  const c = d.current;
  const best = (d.by_quadrant[c.quadrant] || [])[0];

  return (
    <section className="view" id="view-allocation">
      <div className="page-head">
        <div>
          <h1>经济周期与资产表现</h1>
          <p>回答一个具体的问题：在当前增长×通胀象限里，历史上哪类资产表现更好。结论是历史统计归因，不预测未来，也不构成投资建议。</p>
        </div>
        <div className="page-meta" id="alMeta">
          象限 <b>{c.quadrant}</b><br />归因区间 <b>{d.span}</b><br />资产 <b>{d.assets.length}</b> 类
        </div>
      </div>

      <div className="panel" style={{ borderLeft: '3px solid var(--down)' }}>
        <div className="panel-body" style={{ padding: '13px 18px' }}>
          <p style={{ fontSize: 12.5, color: 'var(--ink2)', lineHeight: 1.85 }}>
            <b>这不是资产推荐。</b>下表只是在回答「历史上这个象限里，四类资产的实际收益排序如何」。
            样本跨越近百年、各象限年代分布不均，历史排序不等于未来规律。任何实际配置都要结合你自己的期限、现金流与风险承受能力。
          </p>
        </div>
      </div>

      <div className="status-strip" id="alCards">
        <div className={'stat-card ' + (QUAD_CLS[c.quadrant] || '')}>
          <div className="k"><span>当前象限</span><span className="chip">{c.date}</span></div>
          <div className="v">{c.quadrant}</div>
          <div className="s">{c.growth} · {c.inflation}</div>
        </div>
        <div className="stat-card">
          <div className="k"><span>增长 · GDP 环比折年率</span><span className="chip">季度</span></div>
          <div className="v">{fmtNum(c.gdp_growth, 2)}<small>%</small></div>
          <div className="s">历史中位比较判定方向</div>
        </div>
        <div className="stat-card">
          <div className="k"><span>通胀 · CPI 同比</span><span className="chip">月度</span></div>
          <div className="v">{fmtNum(c.cpi_yoy, 2)}<small>%</small></div>
          <div className="s">历史中位比较判定水平</div>
        </div>
        <div className="stat-card">
          <div className="k"><span>该象限历史领先资产</span><span className="chip accent">年化收益</span></div>
          <div className="v">{best ? best.asset : '—'}</div>
          <div className="s">{best ? fmtSigned(best.annualized, 2, '%') + ' · n=' + best.n : '样本不足'}</div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 id="alRankTitle">{quad} · 资产历史排序</h2>
            <div className="sub" id="alRankSub">{d.span} · 按年化收益降序 · 收益按上一季度象限归类</div>
          </div>
          <div className="seg" id="alQuad" role="group" aria-label="象限筛选">
            {AL_QUADS.map((q) => (
              <button type="button" key={q} className={quad === q ? 'on' : ''} aria-pressed={quad === q}
                data-q={q} onClick={() => setQuad(q)}>{q}</button>
            ))}
          </div>
        </div>
        <div className="panel-body tight">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="num" style={{ minWidth: 50 }}>#</th>
                  <th style={{ minWidth: 130 }}>资产</th>
                  <th className="num">样本季度</th>
                  <th className="num">年化收益</th>
                  <th className="num" title="2000 次自助抽样的 95% 置信区间；区间跨 0 说明优势不显著">95% 区间</th>
                  <th className="num">相对现金</th>
                  <th className="num">年化波动</th>
                  <th className="num">最差季度</th>
                  <th className="num">胜率</th>
                  <th className="num">夏普(现金基准)</th>
                </tr>
              </thead>
              <tbody id="alBody">
                {rankRows.length ? rankRows.map((r, i) => (
                  <tr key={r.asset}>
                    <td className="rank-num">{i + 1}</td>
                    <td><span className="q-swatch" style={{ display: 'inline-block', marginRight: 8, background: AL_COLORS[r.asset] || '#4285f4' }} /><span className="tname">{r.asset}</span></td>
                    <td className="num">{r.n}</td>
                    <td className={'num ' + (r.annualized > 0 ? 'pos' : 'neg')}>{fmtSigned(r.annualized, 2, '%')}</td>
                    <td className="num" style={{ fontSize: 11, color: 'var(--muted)' }}>
                      {r.annualized_ci95 && r.annualized_ci95[0] != null
                        ? '[' + fmtNum(r.annualized_ci95[0], 1) + ', ' + fmtNum(r.annualized_ci95[1], 1) + ']'
                        : '—'}
                    </td>
                    <td className={'num ' + (r.excess_annual > 0 ? 'pos' : 'neg')}>{fmtSigned(r.excess_annual, 2, '%')}</td>
                    <td className="num">{fmtNum(r.vol_annual, 2)}%</td>
                    <td className="num neg">{fmtNum(r.worst, 2)}%</td>
                    <td className="num">{fmtNum(r.win_rate, 1)}%</td>
                    <td className={'num ' + (r.sharpe > 0 ? 'pos' : r.sharpe < 0 ? 'neg' : 'flat')}>{fmtNum(r.sharpe, 2)}</td>
                  </tr>
                )) : <tr><td colSpan={10} className="state">该象限样本不足。</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>四象限完整对照</h2>
            <div className="sub">每格为该资产在该象限的年化收益 · 点击表头切换上方排名</div>
          </div>
        </div>
        <div className="panel-body tight">
          <div className="tbl-wrap">
            <table className="tbl" id="alMatrix">
              <thead>
                <tr>
                  <th style={{ minWidth: 130 }}>资产</th>
                  {AL_QUADS.map((q) => (
                    <th key={q} className={'num matrix-q' + (quad === q ? ' on' : '')} data-q={q} style={{ cursor: 'pointer' }}
                      onClick={() => setQuad(q)}>{q}</th>
                  ))}
                </tr>
              </thead>
              <tbody id="alMatrixBody">
                {d.assets.map((a) => (
                  <tr key={a}>
                    <td><span className="q-swatch" style={{ display: 'inline-block', marginRight: 8, background: AL_COLORS[a] || '#4285f4' }} /><span className="tname">{a}</span></td>
                    {AL_QUADS.map((q) => {
                      const row = (d.by_quadrant[q] || []).find((r) => r.asset === a);
                      const isBest = bestByQuad[q] === a;
                      return (
                        <td key={q} className={'num matrix-cell' + (isBest ? ' best' : '')} data-q={q}
                          style={{ color: row && row.annualized > 0 ? 'var(--up)' : 'var(--down)', cursor: 'pointer' }}
                          onClick={() => setQuad(q)}>
                          {row ? fmtSigned(row.annualized, 1, '%') : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>口径与限制</h2></div>
        <div className="panel-body">
          <Notes id="alNotes" items={d.notes || []} style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }} />
        </div>
      </div>
    </section>
  );
}

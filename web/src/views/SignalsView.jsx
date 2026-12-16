import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, settle, fmtNum, fmtSigned } from '../lib.js';
import { LineChart, MultiLineChart, Notes, ErrState } from '../components.jsx';
import { useApp } from '../context.js';

const QUAD_COLOR = { '复苏': '#1e8e5a', '过热': '#d93025', '滞胀': '#f29900', '衰退压力': '#4285f4' };

export default function SignalsView() {
  const app = useApp();
  const [sg, setSg] = useState(null);
  const [regime, setRegime] = useState(null);
  const [err, setErr] = useState(null);

  const load = useCallback(async () => {
    app.setStatus('busy', '计算研究信号…');
    const res = await Promise.all([settle(api('/api/macro/signals')), settle(api('/api/macro/regimes'))]);
    if (res[0].v) { setSg(res[0].v); setErr(null); } else setErr(res[0].e);
    if (res[1].v) setRegime(res[1].v);
    app.setStatus(res[1].v ? 'ok' : 'err', res[1].v ? '已连接' : '象限分析失败');
  }, [app]);

  useEffect(() => { load(); }, [load]);

  const realCfg = useMemo(() => ({
    height: 230, unit: '%', zeroLine: true, color: '#1a73e8',
    tipLabel: '实际利率', yFmt: (v) => fmtNum(v, 1) + '%'
  }), []);
  const curveCfg = useMemo(() => ({
    height: 230, zeroLine: true,
    yFmt: (v) => fmtNum(v, 1),
    tipFmt: (v) => fmtNum(v, 2) + ' pp'
  }), []);
  const sahmCfg = useMemo(() => ({
    height: 230, unit: 'pp', color: '#f29900', yMax: 3,
    refLine: 0.5, refLabel: '触发线 0.50',
    tipLabel: 'Sahm', yFmt: (v) => v.toFixed(2)
  }), []);

  const sgParts = (sg && sg.parts) || {};
  const sahmForNotes = sgParts.sahm;
  const cvForSeries = sgParts.curve;

  const sahmNotes = useMemo(() => {
    if (!sahmForNotes) return [];
    const sn = (sahmForNotes.notes || []).slice();
    const peak = sahmForNotes.points.reduce((a, b) => (b[1] > a[1] ? b : a), sahmForNotes.points[0]);
    if (peak && peak[1] > 3) {
      sn.push('历史峰值 ' + fmtNum(peak[1], 2) + '（' + peak[0] + '）超出图上 3.00 的显示上限，未绘制。保留该上限是为了让 0.50 触发线和常态波动可读。');
    }
    return sn;
  }, [sahmForNotes]);

  const curveSeries = useMemo(() => cvForSeries ? [
    { label: '10Y−3M', color: '#1a73e8', points: cvForSeries.points.map((x) => [x[0], x[1]]) },
    { label: '10Y−2Y', color: '#d93025', points: cvForSeries.points.map((x) => [x[0], x[2]]) }
  ] : [], [cvForSeries]);

  if (err && !sg) {
    return (
      <section className="view" id="view-signals">
        <div className="page-head"><div><h1>研究信号</h1></div><div className="page-meta" id="sgMeta" /></div>
        <div className="panel"><div className="panel-body"><ErrState error={err} /></div></div>
      </section>
    );
  }
  if (!sg) {
    return (
      <section className="view" id="view-signals">
        <div className="page-head">
          <div>
            <h1>研究信号</h1>
            <p>四个有明确金融含义、且由公开序列直接计算的信号：实际利率、Sahm 衰退指标、收益率曲线形态、数据新鲜度。信号是状态描述，不是交易指令。</p>
          </div>
          <div className="page-meta" id="sgMeta" />
        </div>
        <div className="status-strip" id="sgCards" />
      </section>
    );
  }

  const p = sg.parts || {};
  const rr = p.real_rate, sahm = p.sahm, cv = p.curve, fr = p.freshness;
  const staleN = fr ? fr.rows.filter((r) => r.stale).length : 0;
  const inv = cv && cv.inverted;
  const errs = sg.errors || [];
  const rg = regime;
  const policy = p.policy, credit = p.credit, labor = p.labor, score = p.recession_score;
  const policyCfg = {
    height: 250, unit: '%', zeroLine: true, color: '#9334e6',
    tipLabel: '实际政策利率', yFmt: (v) => fmtNum(v, 2) + '%'
  };
  const creditCfg = {
    height: 250, unit: '%', color: '#d93025',
    tipLabel: '高收益债 OAS', yFmt: (v) => fmtNum(v, 2) + '%'
  };

  return (
    <section className="view" id="view-signals">
      <div className="page-head">
        <div>
          <h1>研究信号</h1>
          <p>四个有明确金融含义、且由公开序列直接计算的信号：实际利率、Sahm 衰退指标、收益率曲线形态、数据新鲜度。信号是状态描述，不是交易指令。</p>
        </div>
        <div className="page-meta" id="sgMeta">
          信号 <b>{Object.keys(p).length}</b><br />
          序列 <b>{fr ? fr.rows.length : '—'}</b><br />
          异常 <b>{errs.length}</b>
          {errs.length ? <><br /><span style={{ color: 'var(--down)' }}>{errs[0]}</span></> : null}
        </div>
      </div>

      <div className="status-strip" id="sgCards">
        <div className="stat-card">
          <div className="k"><span>10 年期实际利率</span><span className="chip">{rr ? rr.date : ''}</span></div>
          <div className="v">{rr ? fmtNum(rr.real, 2) : '—'}<small>%</small></div>
          <div className="s">名义 <b>{rr ? fmtNum(rr.nominal, 2) : '—'}%</b> · 通胀预期 <b>{rr ? fmtNum(rr.breakeven, 2) : '—'}%</b></div>
        </div>

        <div className={'stat-card' + (sahm && sahm.triggered ? ' q-overheat' : '')}>
          <div className="k">
            <span>Sahm 衰退指标</span>
            <span className={'chip ' + (sahm && sahm.triggered ? 'warn' : 'ok')}>{sahm && sahm.triggered ? '已触发' : '未触发'}</span>
          </div>
          <div className="v">{sahm ? fmtNum(sahm.value, 2) : '—'}<small>pp</small></div>
          <div className="s">触发线 <b>0.50</b> · {sahm ? sahm.date : '—'}</div>
        </div>

        <div className={'stat-card' + (inv ? ' q-stagflation' : '')}>
          <div className="k">
            <span>期限利差 10Y−3M</span>
            <span className={'chip ' + (inv ? 'warn' : 'ok')}>{inv ? '倒挂' : '正常'}</span>
          </div>
          <div className="v">{cv ? fmtSigned(cv.spread_10y3m, 2) : '—'}<small>pp</small></div>
          <div className="s">10Y <b>{cv ? fmtNum(cv.y10, 2) : '—'}%</b> · 3M <b>{cv ? fmtNum(cv.m3, 2) : '—'}%</b></div>
        </div>

        <div className="stat-card">
          <div className="k">
            <span>数据新鲜度</span>
            <span className={'chip ' + (staleN ? 'warn' : 'ok')}>{staleN ? staleN + ' 项滞后' : '全部及时'}</span>
          </div>
          <div className="v">{fr ? fr.rows.length : '—'}<small>条序列</small></div>
          <div className="s">基准日 <b>{fr ? fr.asof : '—'}</b></div>
        </div>
      </div>

      {/* 综合衰退信号计分板 */}
      <div className="panel" id="sgScorePanel">
        <div className="panel-head">
          <div><h2>衰退信号计分板</h2><div className="sub">四个成熟信号并列 · 亮灯数不是衰退概率</div></div>
          <span className={'chip ' + (score && score.fired >= 2 ? 'warn' : 'ok')}>
            {score ? score.fired + ' / ' + score.total + ' 亮灯 · ' + score.level : '—'}
          </span>
        </div>
        <div className="panel-body">
          {score ? (
            <div className="bench-grid" style={{ gridTemplateColumns: 'repeat(4,1fr)', marginBottom: 0 }}>
              {score.indicators.map((it) => (
                <div className="bench-card" key={it.key} style={it.fired ? { borderLeftColor: 'var(--q-overheat)' } : { borderLeftColor: 'var(--q-recovery)' }}>
                  <div className="k">
                    <span>{it.name}</span>
                    <span className={'chip ' + (it.fired ? 'warn' : 'ok')}>{it.fired ? '亮灯' : '未亮'}</span>
                  </div>
                  <div className="v">{it.value != null ? fmtNum(it.value, 2) : '—'}</div>
                  <div className="d">{it.detail}</div>
                </div>
              ))}
            </div>
          ) : <div className="state"><h3>暂无信号</h3></div>}
          <Notes items={(score && score.notes) || []} />
        </div>
      </div>

      {/* 货币政策立场 */}
      <div className="chart-stack">
        <div className="panel">
          <div className="panel-head">
            <div><h2>货币政策立场</h2><div className="sub">实际政策利率 = 联邦基金 − 核心 PCE 同比 · 泰勒规则参照</div></div>
            {policy && policy.stance_pp != null ? (
              <span className={'chip ' + (policy.stance_pp < 0 ? 'accent' : 'warn')}>
                较泰勒规则 {fmtSigned(policy.stance_pp, 2, ' pp')}（{policy.stance_pp < 0 ? '偏松' : '偏紧'}）
              </span>
            ) : null}
          </div>
          <div className="panel-body">
            {policy ? (
              <>
                <div className="stat-row" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
                  <div className="stat-cell"><div className="k">联邦基金利率</div><div className="v">{fmtNum(policy.fed_funds, 2)}%</div></div>
                  <div className="stat-cell"><div className="k">核心 PCE 同比</div><div className="v">{fmtNum(policy.core_pce_yoy, 2)}%</div></div>
                  <div className="stat-cell"><div className="k">实际政策利率</div><div className="v">{fmtNum(policy.real_policy_rate, 2)}%</div></div>
                  <div className="stat-cell"><div className="k">泰勒规则建议</div><div className="v">{policy.taylor_rate != null ? fmtNum(policy.taylor_rate, 2) + '%' : '—'}</div></div>
                </div>
                <LineChart id="sgPolicy" points={policy.points} cfg={policyCfg} style={{ minHeight: 300 }} />
                <Notes items={(policy && policy.notes) || []} />
              </>
            ) : <div className="state"><h3>暂无政策立场数据</h3></div>}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div><h2>信用利差（高收益债 OAS）</h2><div className="sub">信用压力常先于股市反映衰退风险 · 压力线 = 全样本 90% 分位</div></div>
            {credit ? <span className={'chip ' + (credit.stressed ? 'warn' : 'ok')}>{credit.stressed ? '压力区' : '正常'} · 压力线 {fmtNum(credit.stress_line, 2)}%</span> : null}
          </div>
          <div className="panel-body">
            {credit ? (
              <>
                <LineChart id="sgCredit" points={credit.points} cfg={creditCfg} style={{ minHeight: 280 }} />
                <Notes items={(credit && credit.notes) || []} />
              </>
            ) : <div className="state"><h3>暂无信用利差数据</h3></div>}
          </div>
        </div>
      </div>

      <div className="chart-stack">
        <div className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-head">
            <div>
              <h2>10 年期实际利率</h2>
              <div className="sub">名义收益率 − 盈亏平衡通胀率 · 近 15 年</div>
            </div>
          </div>
          <div className="panel-body">
            {rr ? <LineChart id="sgReal" points={rr.points} cfg={realCfg} style={{ minHeight: 300 }} /> : null}
            <Notes id="sgRealNotes" items={(rr && rr.notes) || []} />
          </div>
        </div>

        <div className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-head">
            <div>
              <h2>收益率曲线利差</h2>
              <div className="sub">10Y−3M 与 10Y−2Y · 近 15 年 · 负值即倒挂</div>
            </div>
          </div>
          <div className="panel-body">
            {cv ? <MultiLineChart id="sgCurve" series={curveSeries} cfg={curveCfg} style={{ minHeight: 300 }} /> : null}
            <Notes id="sgCurveNotes" items={(cv && cv.notes) || []} />
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>Sahm 衰退指标</h2>
            <div className="sub">失业率三个月均值相对过去 12 个月低点的上升幅度 · 触发线 0.50</div>
          </div>
          <span className={'chip ' + (sahm && sahm.triggered ? 'warn' : 'ok')} id="sgSahmChip">
            {sahm ? (sahm.triggered ? '触发' : '未触发') + ' · 阈值 ' + sahm.threshold : '—'}
          </span>
        </div>
        <div className="panel-body">
          {sahm ? <LineChart id="sgSahm" points={sahm.points} cfg={sahmCfg} style={{ minHeight: 230 }} /> : null}
          <Notes id="sgSahmNotes" items={sahmNotes} />
        </div>
      </div>

      <div className="two-col">
        <div className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-head">
            <div>
              <h2>历史倒挂区间</h2>
              <div className="sub">10Y−3M 连续为负的时段 · 最近 8 次</div>
            </div>
          </div>
          <div className="panel-body tight">
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>起始</th><th>结束</th><th className="num">持续月数</th></tr></thead>
                <tbody id="sgInvBody">
                  {cv && cv.inversions.length ? cv.inversions.slice().reverse().map((e) => (
                    <tr key={e.start}><td>{e.start}</td><td>{e.end}</td><td className="num">{e.months}</td></tr>
                  )) : <tr><td colSpan={3} className="state">没有记录到倒挂区间。</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-head">
            <div>
              <h2>数据新鲜度</h2>
              <div className="sub" id="sgFreshSub">
                {fr ? '基准日 ' + fr.asof + ' · 阈值 日度>' + fr.thresholds['日度'] + ' / 月度>' + fr.thresholds['月度'] + ' / 季度>' + fr.thresholds['季度'] + ' 天' : '相对本表最新观测日'}
              </div>
            </div>
          </div>
          <div className="panel-body tight">
            <div className="tbl-wrap" style={{ maxHeight: 330, overflowY: 'auto' }}>
              <table className="tbl">
                <thead><tr><th>指标</th><th>频率</th><th className="num">观测日</th><th className="num">滞后</th></tr></thead>
                <tbody id="sgFreshBody">
                  {fr ? fr.rows.map((r) => (
                    <tr key={r.id} style={r.stale ? { background: '#fdf5e7' } : undefined}>
                      <td className="tname">{r.name}<span className="tid">{r.id}</span></td>
                      <td>{r.freq}</td>
                      <td className="num" style={{ color: 'var(--muted)' }}>{r.date || '—'}</td>
                      <td className="num">{r.lag_days == null ? '—' : r.lag_days + ' 天'}</td>
                    </tr>
                  )) : <tr><td colSpan={4} style={{ padding: 22 }}><div className="skeleton" style={{ width: '70%' }} /></td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>宏观象限 × 组合表现</h2>
            <div className="sub" id="sgRegimeSub">
              {rg && rg.ok && rg.rows && rg.rows.length ? rg.portfolio + ' · ' + rg.span : '永久组合在四种宏观环境下的历史季度表现 · 收益按上一季度象限归类'}
            </div>
          </div>
        </div>
        <div className="panel-body tight">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>象限</th><th className="num">样本季度</th><th className="num">年化收益</th>
                  <th className="num">季均收益</th><th className="num">季度波动</th>
                  <th className="num">胜率</th><th className="num">最差季度</th>
                </tr>
              </thead>
              <tbody id="sgRegimeBody">
                {rg && rg.ok && rg.rows && rg.rows.length ? rg.rows.map((r) => (
                  <tr key={r.quadrant}>
                    <td><span className="q-swatch" style={{ display: 'inline-block', marginRight: 8, background: QUAD_COLOR[r.quadrant] || '#3c4043' }} /><span className="tname">{r.quadrant}</span></td>
                    <td className="num">{r.n}</td>
                    <td className={'num ' + (r.annualized > 0 ? 'pos' : 'neg')}>{fmtSigned(r.annualized, 2, '%')}</td>
                    <td className={'num ' + (r.avg_quarter > 0 ? 'pos' : 'neg')}>{fmtSigned(r.avg_quarter, 2, '%')}</td>
                    <td className="num">{fmtNum(r.vol, 2)}%</td>
                    <td className="num">{fmtNum(r.win_rate, 1)}%</td>
                    <td className="num neg">{fmtNum(r.worst, 2)}%</td>
                  </tr>
                )) : (rg && !rg.ok)
                  ? <tr><td colSpan={7} className="state">{rg.error}</td></tr>
                  : <tr><td colSpan={7} style={{ padding: 22 }}><div className="skeleton" style={{ width: '70%' }} /></td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="panel-body"><Notes id="sgRegimeNotes" items={(rg && rg.notes) || []} /></div>
      </div>
    </section>
  );
}

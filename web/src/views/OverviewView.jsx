import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, settle, fmtNum, fmtSigned, fmtChg, quarterLabel, signCls } from '../lib.js';
import { MultiLineChart, Notes } from '../components.jsx';
import { useApp } from '../context.js';

const DASH_COLORS = ['#1a73e8', '#e8710a', '#1e8e5a', '#9334e6', '#d81b60', '#00acc1', '#f9ab00'];
const QUAD_CLS = { '过热': 'q-overheat', '复苏': 'q-recovery', '滞胀': 'q-stagflation', '衰退压力': 'q-slowdown' };
const GROUPS = ['', '产出', '通胀', '就业', '利率与货币', '房地产与市场'];

function Pbar({ v }) {
  if (v == null || !isFinite(v)) return <span className="pbar-txt">—</span>;
  const cls = v >= 80 ? 'hi' : (v <= 20 ? 'lo' : '');
  return (
    <div className="pbar">
      <div className="pbar-track">
        <div className={'pbar-fill ' + cls} style={{ width: Math.max(2, Math.min(100, v)).toFixed(0) + '%' }} />
      </div>
      <span className="pbar-txt">{v.toFixed(0)}</span>
    </div>
  );
}

function OverviewTable({ rows }) {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (group && r.group !== group) return false;
      if (q && (r.name + ' ' + r.id + ' ' + r.desc).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }, [rows, search, group]);

  const out = [];
  let lastGroup = null;
  filtered.forEach((r) => {
    if (r.group !== lastGroup) {
      out.push(<tr className="grp-row" key={'g-' + r.group}><td colSpan={7}>{r.group}</td></tr>);
      lastGroup = r.group;
    }
    const isRate = r.kind === 'rate';
    const yoySuffix = isRate ? ' pp' : '%';
    out.push(
      <tr key={r.id}>
        <td><span className="tname">{r.name}</span><span className="tid">{r.id}</span></td>
        <td className="num">{fmtNum(r.value)}</td>
        <td className="tunit">{r.unit}</td>
        <td className={'num ' + signCls(r.yoy, 0.005)}>{fmtChg(r.yoy, 2, yoySuffix)}</td>
        <td className={'num ' + signCls(r.mom, 0.005)}>{fmtChg(r.mom, 2, yoySuffix)}</td>
        <td className="num"><Pbar v={r.percentile} /></td>
        <td className="num" style={{ color: 'var(--muted)' }}>{r.date}</td>
      </tr>
    );
  });

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h2>指标读数快照</h2>
          <div className="sub">最新观测值、变动方向与历史分位</div>
        </div>
        <div className="toolbar">
          <input
            className="inp" id="ovSearch" type="search" aria-label="筛选指标"
            placeholder="筛选指标…" style={{ width: 150 }}
            value={search} onChange={(e) => setSearch(e.target.value)}
          />
          <div className="seg" id="ovFilter" role="group" aria-label="指标分组筛选">
            {GROUPS.map((g) => (
              <button key={g} type="button" className={group === g ? 'on' : ''} aria-pressed={group === g}
                data-g={g} onClick={() => setGroup(g)}>{g || '全部'}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="panel-body tight">
        <div className="tbl-wrap">
          <table className="tbl" id="ovTable">
            <thead>
              <tr>
                <th style={{ minWidth: 230 }}>指标</th>
                <th className="num">最新值</th>
                <th>单位</th>
                <th className="num">同比 / 变动</th>
                <th className="num">环比 / 变动</th>
                <th className="num" style={{ minWidth: 120 }}>历史分位</th>
                <th className="num">观测日</th>
              </tr>
            </thead>
            <tbody id="ovBody">
              {out.length ? out : <tr><td colSpan={7} className="state">没有匹配的指标。</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function OverviewView() {
  const app = useApp();
  const [overview, setOverview] = useState(null);
  const [cycle, setCycle] = useState(null);
  const [dash, setDash] = useState(null);
  const [err, setErr] = useState(null);
  const startRef = useRef(null);
  const endRef = useRef(null);

  const dashUrl = useCallback((r) => {
    if (r && r.start && r.end) {
      return '/api/macro/dashboard?start=' + encodeURIComponent(r.start) + '&end=' + encodeURIComponent(r.end);
    }
    return '/api/macro/dashboard';
  }, []);

  const loadAll = useCallback(async () => {
    app.setStatus('busy', '读取指标…');
    const res = await Promise.all([
      settle(api('/api/macro/overview')),
      settle(api('/api/macro/cycle')),
      settle(api('/api/macro/dashboard'))
    ]);
    const failed = [];
    if (res[0].v) setOverview(res[0].v); else failed.push('指标快照');
    if (res[1].v) setCycle(res[1].v); else failed.push('周期定位');
    if (res[2].v) setDash(res[2].v); else failed.push('走势图');
    if (failed.length) {
      app.setStatus('err', '部分失败：' + failed.join('/'));
      setErr(res[0].e || res[1].e || res[2].e);
    } else {
      setErr(null);
      app.setStatus('ok', '已连接');
    }
  }, [app]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const applyRange = useCallback(async () => {
    const sy = parseInt(startRef.current && startRef.current.value, 10);
    const ey = parseInt(endRef.current && endRef.current.value, 10);
    if (!sy || !ey) { app.setStatus('err', '请填写起始年和结束年'); app.toast('请填写起始年和结束年', 'err'); return; }
    if (sy > ey) { app.setStatus('err', '起始年不能晚于结束年'); app.toast('起始年不能晚于结束年', 'err'); return; }
    const r = { start: sy + '-01-01', end: ey + '-12-31' };
    app.setStatus('busy', '更新走势图…');
    try {
      const d = await api(dashUrl(r));
      setDash(d);
      app.setStatus('ok', '已连接');
      app.toast('已应用时间窗口：' + sy + '–' + ey);
    } catch (e) {
      app.setStatus('err', '走势图读取失败');
      app.toast('走势图读取失败', 'err');
    }
  }, [app, dashUrl]);

  const resetRange = useCallback(async () => {
    if (startRef.current) startRef.current.value = '';
    if (endRef.current) endRef.current.value = '';
    app.setStatus('busy', '更新走势图…');
    try {
      const d = await api('/api/macro/dashboard');
      setDash(d);
      app.setStatus('ok', '已连接');
      app.toast('已恢复最近 15 年时间窗口');
    } catch (e) {
      app.setStatus('err', '走势图读取失败');
      app.toast('走势图读取失败', 'err');
    }
  }, [app]);

  app.actions.current.applyDashRange = applyRange;
  app.actions.current.resetDashRange = resetRange;
  app.actions.current.reloadOverview = loadAll;

  const rows = (overview && overview.rows) || [];
  const q = cycle ? cycle.quadrant : '—';
  const cpi = rows.find((r) => r.id === 'CPIAUCSL');
  const core = rows.find((r) => r.id === 'CPILFESL');
  const ff = rows.find((r) => r.id === 'FEDFUNDS');
  const sp = rows.find((r) => r.id === 'T10Y2Y');
  const d10 = rows.find((r) => r.id === 'DGS10');
  const d2 = rows.find((r) => r.id === 'DGS2');
  const inv = sp && sp.value < 0;
  const endDates = rows.map((r) => r.date).sort();

  const yieldSeries = useMemo(() => {
    if (!dash) return [];
    return Object.keys(dash.yields.series).map((k, i) => ({
      label: k, points: dash.yields.series[k], color: DASH_COLORS[i % DASH_COLORS.length]
    }));
  }, [dash]);
  const inflSeries = useMemo(() => {
    if (!dash) return [];
    return Object.keys(dash.inflation.series).map((k, i) => ({
      label: k, points: dash.inflation.series[k], color: DASH_COLORS[i % DASH_COLORS.length]
    }));
  }, [dash]);
  const yieldCfg = useMemo(() => ({
    height: 330,
    yFmt: (v) => v.toFixed(1) + '%',
    tipFmt: (v) => v.toFixed(2) + '%'
  }), []);
  const inflCfg = useMemo(() => ({
    height: 330,
    yFmt: (v) => v.toFixed(0) + '%',
    tipFmt: (v) => v.toFixed(2) + '%'
  }), []);

  const notes = useMemo(() => {
    const base = ((overview && overview.notes) || []).slice();
    base.push('「最晚观测日」取全部指标里最晚的一个日期（日频序列最新）；各指标观测日不同——月度指标滞后约 1 个月、季度指标滞后约 1 个季度，具体见下表「观测日」列。');
    base.push('期限利差 = 10 年期国债收益率 − 2 年期国债收益率；为负表示倒挂（长期利率低于短期利率）。');
    base.push('变动列以蓝色表示上行、橙色表示下行，仅表示方向，不代表好坏——失业率下降和 GDP 上升的符号含义并不对等。');
    base.push('历史分位条越靠右，表示当前值在该指标的滚动窗口内越靠高位：比率型指标（利率、失业率等）按原值算，水平型指标（CPI、GDP 等）按同比算；月度 120 期（10 年）、季度 40 期（10 年）、日度 750 期（约 3 年）。窗口长度随频率不同，颜色加深仅提示极端位置。');
    return base;
  }, [overview]);

  return (
    <section className="view" id="view-overview">
      <div className="page-head">
        <div>
          <h1>经济状态概览</h1>
          <p>美国宏观核心指标的当前读数与历史位置。全部数值取自 FRED 公开序列，未作插补或外推；不同指标的频率、单位与季调口径不同，横向比较前须先对齐。</p>
        </div>
        <div className="page-meta" id="ovMeta">
          指标数 <b>{overview ? overview.count : '—'}</b><br />
          最晚观测日 <b>{endDates.length ? endDates[endDates.length - 1] : '—'}</b><br />
          数据源 <b>FRED</b>
        </div>
      </div>

      <div className="status-strip" id="ovCards">
        <div className={'stat-card ' + (QUAD_CLS[q] || '')}>
          <div className="k"><span>经济象限</span><span className="chip">增长 × 通胀</span></div>
          <div className="v">{q}</div>
          <div className="s">
            增长 <b>{cycle ? fmtNum(cycle.gdp_growth, 2) : '—'}%</b>
            {cycle && cycle.date ? '（' + quarterLabel(cycle.date) + '）' : ''} · 通胀 <b>
            {cycle ? fmtNum(cycle.cpi_yoy, 2) : '—'}%</b>
            {cycle && cycle.cpi_yoy_date ? '（' + cycle.cpi_yoy_date.slice(0, 7) + '）' : ''}
          </div>
        </div>

        <div className="stat-card">
          <div className="k">
            <span>CPI 同比</span>
            <span className="chip" title={cpi ? '月度指标，观测日 ' + cpi.date : ''}>{cpi ? cpi.date.slice(0, 7) : ''}</span>
          </div>
          <div className="v">{cpi ? fmtNum(cpi.yoy, 2) : '—'}<small>%</small></div>
          <div className="s">
            同比分位 <b>{cpi && cpi.percentile != null ? cpi.percentile.toFixed(0) : '—'}</b> · 核心 {core ? fmtNum(core.yoy, 2) + '%' : '—'}
          </div>
        </div>

        <div className="stat-card">
          <div className="k"><span>联邦基金利率</span><span className="chip">政策利率</span></div>
          <div className="v">{ff ? fmtNum(ff.value, 2) : '—'}<small>%</small></div>
          <div className="s">
            同比 <b className={signCls(ff && ff.yoy, 0.01)}>{ff ? fmtChg(ff.yoy, 2, ' pp') : '—'}</b> · 环比 <b className={signCls(ff && ff.mom, 0.01)}>{ff ? fmtChg(ff.mom, 2, ' pp') : '—'}</b>
          </div>
        </div>

        <div className="stat-card">
          <div className="k">
            <span title="10 年期国债收益率 − 2 年期国债收益率；负值表示倒挂（长债利率低于短债）">期限利差（10年−2年）</span>
            <span className={'chip ' + (inv ? 'warn' : 'ok')}>{inv ? '倒挂' : '正常'}</span>
          </div>
          <div className="v">{sp ? fmtSigned(sp.value, 2) : '—'}<small>pp</small></div>
          <div className="s">
            10Y <b>{d10 ? fmtNum(d10.value, 2) + '%' : '—'}</b> − 2Y <b>{d2 ? fmtNum(d2.value, 2) + '%' : '—'}</b>
          </div>
        </div>
      </div>

      <div className="toolbar" style={{ marginBottom: 12, justifyContent: 'flex-end' }}>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>时间窗口</span>
        <input className="inp" id="ovStartYear" ref={startRef} aria-label="时间窗口起始年份" type="number" min="1970" max="2030" placeholder="起始年 如 2015" style={{ width: 128 }} />
        <span style={{ color: 'var(--muted)' }}>—</span>
        <input className="inp" id="ovEndYear" ref={endRef} aria-label="时间窗口结束年份" type="number" min="1970" max="2030" placeholder="结束年 如 2025" style={{ width: 128 }} />
        <button className="btn" id="ovApplyRange" type="button" onClick={applyRange}>应用</button>
        <button className="btn" id="ovResetRange" type="button" onClick={resetRange}>最近 15 年</button>
      </div>

      <div className="chart-stack">
        <div className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-head">
            <div>
              <h2>美国国债收益率（各期限）</h2>
              <div className="sub" id="ovYieldSub">
                {dash ? '月初观测 · 单位 % · ' + dash.yields.start + ' ~ ' + dash.yields.end : '月初观测 · 单位 %'}
              </div>
            </div>
          </div>
          <div className="panel-body">
            {dash
              ? <MultiLineChart id="ovYield" series={yieldSeries} cfg={yieldCfg} style={{ minHeight: 380 }} />
              : <div className="chart-box" style={{ minHeight: 380 }}><div className="skeleton" style={{ width: '100%', height: 350 }} /></div>}
          </div>
        </div>

        <div className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-head">
            <div>
              <h2>通胀走势</h2>
              <div className="sub" id="ovInflSub">
                {dash ? '月初观测 · 单位 % · ' + dash.inflation.start + ' ~ ' + dash.inflation.end : 'CPI 同比 · 月初观测 · 单位 %'}
              </div>
            </div>
          </div>
          <div className="panel-body">
            {dash
              ? <MultiLineChart id="ovInfl" series={inflSeries} cfg={inflCfg} style={{ minHeight: 380 }} />
              : <div className="chart-box" style={{ minHeight: 380 }}><div className="skeleton" style={{ width: '100%', height: 350 }} /></div>}
          </div>
        </div>
      </div>

      {err && !overview ? (
        <div className="panel"><div className="panel-body"><div className="state"><h3>无法读取数据</h3><p>{err.message || String(err)}</p></div></div></div>
      ) : (
        <OverviewTable rows={rows} />
      )}

      <div className="panel">
        <div className="panel-head"><h2>口径与限制</h2></div>
        <div className="panel-body">
          <Notes id="ovNotes" items={notes} style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }} />
        </div>
      </div>
    </section>
  );
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtNum, fmtSigned } from '../lib.js';
import { MultiLineChart, Notes, ErrState } from '../components.jsx';
import { useApp } from '../context.js';

const IX_COLORS = {
  'sh000001': '#ef4444', 'sh000300': '#f59e0b', 'sh000905': '#8b5cf6',
  'sh000016': '#f59e0b', 'sz399001': '#ec4899', 'sz399006': '#f43f5e',
  '.IXIC': '#2563eb', '.NDX': '#10b981', '.INX': '#3b82f6', '.DJI': '#64748b'
};
const RANGES = [['0.25', '3 月'], ['0.5', '6 月'], ['1', '1 年'], ['3', '3 年'], ['5', '5 年']];

export default function IndexView() {
  const app = useApp();
  const [cat, setCat] = useState(null);
  const [ids, setIds] = useState([]);
  const [years, setYears] = useState(1);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  const loadData = useCallback((idList, yrs, force) => {
    if (!idList || idList.length < 2) return;
    app.setStatus('busy', '取指数行情…');
    const q = '/api/index/compare?ids=' + encodeURIComponent(idList.join(',')) +
      '&years=' + yrs + (force ? '&refresh=1' : '');
    api(q)
      .then((d) => { setData(d); setErr(null); app.setStatus('ok', '已连接'); })
      .catch((e) => { setErr(e); app.setStatus('err', '行情失败'); });
  }, [app]);

  useEffect(() => {
    app.setStatus('busy', '读取指数目录…');
    api('/api/index/catalog')
      .then((d) => {
        setCat(d);
        const def = (d.default_ids || []).slice();
        setIds(def);
        app.setStatus('ok', '已连接');
        loadData(def, 1, false);
      })
      .catch((e) => { setErr(e); app.setStatus('err', '读取失败'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (id) => {
    let next;
    if (ids.indexOf(id) >= 0) {
      if (ids.length <= 2) { app.toast('至少保留两个指数才能对比', 'err'); return; }
      next = ids.filter((x) => x !== id);
    } else {
      if (ids.length >= 10) { app.toast('最多同时对比 10 个指数', 'err'); return; }
      next = ids.concat([id]);
    }
    setIds(next);
    loadData(next, years, true);
  };

  const changeYears = (y) => {
    setYears(y);
    loadData(ids, y, true);
  };

  const refresh = () => loadData(ids, years, true);
  app.actions.current.refreshIndex = refresh;

  const seriesList = useMemo(() => {
    if (!data) return [];
    return data.rows.slice().reverse().map((r) => ({
      label: r.name, color: IX_COLORS[r.id] || '#3b82f6', points: data.points[r.id] || []
    }));
  }, [data]);
  const chartCfg = useMemo(() => ({
    height: 390,
    refLine: 100, refLabel: '起点 100',
    yFmt: (v) => fmtNum(v, 0),
    legendFmt: (v) => fmtNum(v, 1),
    tipFmt: (v) => fmtNum(v, 2) + ' (' + fmtSigned(v - 100, 1, '%') + ')'
  }), []);

  if (err && !cat) {
    return (
      <section className="view" id="view-index">
        <div className="page-head"><div><h1>A 股与纳斯达克 · 指数对标</h1></div><div className="page-meta" id="ixMeta" /></div>
        <div className="panel"><div className="panel-body"><ErrState error={err} /></div></div>
      </section>
    );
  }

  return (
    <section className="view" id="view-index">
      <div className="page-head">
        <div>
          <h1>A 股与纳斯达克 · 指数对标</h1>
          <p>把多个指数在同一区间归一化到 100 后叠加，直接看相对表现与排名。价格为各自本币计价的价格指数，不含股息、未换算汇率。</p>
        </div>
        <div className="page-meta" id="ixMeta">
          {data ? (
            <>
              共同交易日 <b>{data.range.days}</b><br />
              区间 <b>{data.range.start}</b><br />至 <b>{data.range.end}</b>
            </>
          ) : null}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>对标设置</h2>
            <div className="sub">勾选指数 · 选择区间 · 图与排名表同步更新</div>
          </div>
          <div className="toolbar">
            <div className="seg" id="ixRange" role="group" aria-label="指数时间范围">
              {RANGES.map(([y, label]) => (
                <button type="button" key={y} className={years === Number(y) ? 'on' : ''} aria-pressed={years === Number(y)}
                  data-y={y} onClick={() => changeYears(Number(y))}>{label}</button>
              ))}
            </div>
            <button className="btn" id="ixRefresh" type="button" onClick={refresh}>刷新行情</button>
          </div>
        </div>
        <div className="panel-body">
          <div id="ixPicker">
            {cat && (
              <div className="ix-groups">
                {cat.groups.map((g) => (
                  <div className="ix-group" key={g.market}>
                    <h4>{g.market}</h4>
                    <div className="ix-chips">
                      {g.items.map((it) => {
                        const on = ids.indexOf(it.id) >= 0;
                        return (
                          <button type="button" key={it.id} className={'ix-chip' + (on ? ' on' : '')}
                            aria-pressed={on} data-id={it.id} onClick={() => toggle(it.id)}>
                            <span className="sq" style={{ background: IX_COLORS[it.id] || '#3b82f6' }} />
                            {it.name}<small>{it.symbol}</small>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>归一化走势</h2>
            <div className="sub" id="ixChartSub">
              {data ? '起点 = 100 · ' + data.range.start + ' 至 ' + data.range.end + ' · ' + data.range.days + ' 个共同交易日' : '起点 = 100 · 悬停查看当日各指数水平与相对涨跌'}
            </div>
          </div>
        </div>
        <div className="panel-body">
          {data
            ? <MultiLineChart id="ixChart" series={seriesList} cfg={chartCfg} style={{ minHeight: 390 }} />
            : <div className="chart-box" id="ixChart" style={{ minHeight: 390 }}><div className="skeleton" style={{ width: '100%', height: 360 }} /></div>}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>表现排名</h2>
            <div className="sub" id="ixRankSub">按区间累计收益降序 · 年化按真实日历跨度 · 起点归一化为 100</div>
          </div>
        </div>
        <div className="panel-body tight">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="num" style={{ minWidth: 50 }}>#</th>
                  <th style={{ minWidth: 170 }}>指数</th>
                  <th>市场</th>
                  <th className="num">期末收盘</th>
                  <th className="num">区间累计</th>
                  <th className="num">年化</th>
                  <th className="num">年化波动</th>
                  <th className="num">最大回撤</th>
                  <th className="num">夏普(rf=0)</th>
                </tr>
              </thead>
              <tbody id="ixBody">
                {data ? data.rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className="rank-num">{i + 1}</td>
                    <td>
                      <span className="q-swatch" style={{ display: 'inline-block', marginRight: 8, background: IX_COLORS[r.id] || '#3b82f6' }} />
                      <span className="tname">{r.name}</span><span className="tid">{r.id}</span>
                    </td>
                    <td><span className="chip">{r.market}</span></td>
                    <td className="num">{fmtNum(r.last, 2)}</td>
                    <td className={'num ' + (r.total > 0 ? 'pos' : 'neg')}>{fmtSigned(r.total, 2, '%')}</td>
                    <td className={'num ' + (r.annual > 0 ? 'pos' : 'neg')}>{fmtSigned(r.annual, 2, '%')}</td>
                    <td className="num">{fmtNum(r.vol, 2)}%</td>
                    <td className="num neg">{fmtNum(r.max_dd, 2)}%</td>
                    <td className={'num ' + (r.sharpe > 0 ? 'pos' : 'neg')}>{r.sharpe == null ? '—' : fmtNum(r.sharpe, 2)}</td>
                  </tr>
                )) : (
                  <tr><td colSpan={9} style={{ padding: 26 }}><div className="skeleton" style={{ width: '60%' }} /></td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>口径限制</h2></div>
        <div className="panel-body">
          <Notes id="ixNotes" items={(data && data.notes) || []} style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }} />
        </div>
      </div>
    </section>
  );
}

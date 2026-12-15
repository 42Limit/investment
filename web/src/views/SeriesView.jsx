import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtNum, fmtSigned, parseDate, csvDownload } from '../lib.js';
import { LineChart, Notes, ErrState } from '../components.jsx';
import { useApp } from '../context.js';

const METRICS = [['value', '原值'], ['yoy', '同比 / 变动'], ['mom', '环比 / 变动'], ['percentile', '历史分位']];
const RANGES = [['5', '5 年'], ['10', '10 年'], ['20', '20 年'], ['0', '全部']];

export default function SeriesView() {
  const app = useApp();
  const [catalog, setCatalog] = useState(null);
  const [selId, setSelId] = useState(null);
  const [series, setSeries] = useState(null);
  const [metric, setMetric] = useState('value');
  const [years, setYears] = useState(10);
  const [custom, setCustom] = useState(null); // { sy, ey }
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(false);
  const startRef = useRef(null);
  const endRef = useRef(null);

  const selectSeries = useCallback((id) => {
    setSelId(id);
    setLoading(true);
    app.setStatus('busy', '读取 ' + id + '…');
    api('/api/macro/series?id=' + encodeURIComponent(id))
      .then((d) => {
        setSeries(d);
        setErr(null);
        setLoading(false);
        app.setStatus('ok', '已连接');
      })
      .catch((e) => {
        setErr(e);
        setLoading(false);
        app.setStatus('err', '读取失败');
      });
  }, [app]);

  useEffect(() => {
    api('/api/macro/catalog')
      .then((cat) => {
        setCatalog(cat);
        const first = cat.groups && cat.groups[0] && cat.groups[0].items[0];
        if (first) selectSeries(first.id);
      })
      .catch((e) => setErr(e));
  }, [selectSeries]);

  const points = useMemo(() => {
    if (!series) return [];
    const key = { value: 'points', yoy: 'yoy', mom: 'mom', percentile: 'percentile' }[metric];
    const arr = series[key] || [];
    if (custom && custom.sy && custom.ey) {
      const a = custom.sy + '-01-01', b = custom.ey + '-12-31';
      return arr.filter((p) => p[0] >= a && p[0] <= b);
    }
    if (!years) return arr;
    const last = arr.length ? parseDate(arr[arr.length - 1][0]) : Date.now();
    const cut = last - years * 365.25 * 86400000;
    return arr.filter((p) => parseDate(p[0]) >= cut);
  }, [series, metric, years, custom]);

  const cfg = useMemo(() => {
    if (!series) return null;
    const isRate = series.kind === 'rate';
    const c = { height: 340, unit: '' };
    if (metric === 'value') {
      c.unit = series.meta.unit;
      c.tipLabel = '原值';
      c.zeroLine = isRate;
      c.color = '#2563eb';
    } else if (metric === 'percentile') {
      c.unit = '分位';
      c.tipLabel = '分位';
      c.refLine = 50;
      c.refLabel = '中位';
      c.yFmt = (v) => v.toFixed(0);
      c.color = '#3b82f6';
    } else {
      c.unit = isRate ? 'pp' : '%';
      c.tipLabel = metric === 'yoy' ? '同比' : '环比';
      c.zeroLine = true;
      c.color = '#2563eb';
      c.yFmt = (v) => fmtNum(v, 1) + (isRate ? '' : '%');
    }
    c.tipLabel = c.tipLabel || '数值';
    return c;
  }, [series, metric]);

  const exportCsv = useCallback(() => {
    const d = series;
    if (!d) { app.toast('请先选择一个指标', 'err'); return; }
    const map = {};
    const put = (arr, key) => {
      (arr || []).forEach((p) => {
        const k = p[0];
        if (!map[k]) map[k] = { date: k, value: '', yoy: '', mom: '', percentile: '' };
        map[k][key] = p[1];
      });
    };
    put(d.points, 'value'); put(d.yoy, 'yoy'); put(d.mom, 'mom'); put(d.percentile, 'percentile');
    const keys = Object.keys(map).sort();
    const lines = ['date,value,yoy,mom,percentile'];
    keys.forEach((k) => {
      const r = map[k];
      lines.push([r.date, r.value, r.yoy, r.mom, r.percentile].map((x) => {
        return x === '' ? '' : (typeof x === 'number' ? +x.toFixed(6) : x);
      }).join(','));
    });
    const filename = d.meta.id + '_' + d.range.end + '.csv';
    csvDownload(filename, lines.join('\n'));
    app.toast('已导出 CSV：' + filename);
  }, [series, app]);

  const refresh = useCallback(() => {
    if (!selId) return;
    app.setStatus('busy', '刷新 ' + selId + '…');
    api('/api/macro/series?id=' + encodeURIComponent(selId) + '&refresh=1')
      .then((d) => {
        setSeries(d);
        setErr(null);
        app.setStatus('ok', '已刷新');
        app.toast('已刷新 ' + selId + ' 数据');
      })
      .catch((e) => {
        app.setStatus('err', '刷新失败');
        app.toast('刷新失败：' + e.message, 'err');
      });
  }, [selId, app]);

  app.actions.current.exportCsv = exportCsv;
  app.actions.current.refreshSeries = refresh;

  const info = useMemo(() => {
    if (!catalog || !selId) return null;
    let hit = null;
    catalog.groups.forEach((g) => g.items.forEach((i) => { if (i.id === selId) hit = i; }));
    return hit;
  }, [catalog, selId]);

  const applyRange = () => {
    const sy = parseInt(startRef.current && startRef.current.value, 10);
    const ey = parseInt(endRef.current && endRef.current.value, 10);
    if (!sy || !ey || sy > ey) { app.setStatus('err', '请填写有效的起止年份'); app.toast('请填写有效的起止年份', 'err'); return; }
    setCustom({ sy, ey });
    app.toast('已应用时间范围：' + sy + '–' + ey);
  };

  const d = series;
  const isRate = d && d.kind === 'rate';
  const ys = isRate ? ' pp' : '%';
  const stats = d ? [
    ['最新值', fmtNum(d.latest.value), d.meta.unit],
    ['同比 / 变动', fmtSigned(d.latest.yoy, 2, ys), isRate ? '百分点差' : '百分比变化'],
    ['环比 / 变动', fmtSigned(d.latest.mom, 2, ys), isRate ? '百分点差' : '百分比变化'],
    ['历史分位', d.latest.percentile == null ? '—' : d.latest.percentile.toFixed(0), '0 = 最低，100 = 最高'],
    ['观测数', String(d.range.n), '区间内'],
    ['样本区间', d.range.start.slice(0, 7) + ' ~ ' + d.range.end.slice(0, 7), '共 ' + d.range.n + ' 期']
  ] : [];

  return (
    <section className="view" id="view-series">
      <div className="page-head">
        <div>
          <h1>指标库</h1>
          <p>逐条查看单个序列的原始观测、派生变动与历史分位。图上的每一次鼠标移动都会给出该期真实观测值。</p>
        </div>
        <div className="page-meta" id="srMeta">
          {info ? (
            <>
              单位 <b>{info.unit}</b><br />来源 <b>FRED</b><br />
              <a href={info.url} target="_blank" rel="noopener">查看原始页面 ↗</a>
            </>
          ) : null}
        </div>
      </div>

      <div className="explorer">
        <aside className="rail">
          <div className="rail-head">指标目录</div>
          <div id="railBody">
            {catalog && catalog.groups.map((g) => (
              <div className="rail-grp" key={g.group}>
                <h4>{g.group}</h4>
                {g.items.map((it) => (
                  <button type="button" key={it.id} className={'rail-item' + (it.id === selId ? ' on' : '')}
                    aria-pressed={it.id === selId} data-id={it.id} onClick={() => selectSeries(it.id)}>
                    <span>{it.name}</span><em>{it.freq}</em>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </aside>

        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-body">
            <div className="detail-head">
              <div>
                <h2 id="srTitle">
                  {info ? info.name : '请选择指标'}{' '}
                  {info && <span className="chip">{info.id}</span>}{' '}
                  {info && <span className="chip accent">{info.freq}</span>}
                </h2>
                <p id="srDesc">{info ? info.desc : ''}</p>
              </div>
              <div className="toolbar">
                <button className="btn" id="srCsv" type="button" onClick={exportCsv}>导出 CSV</button>
                <button className="btn" id="srRefresh" type="button" onClick={refresh}>刷新数据</button>
              </div>
            </div>

            <div className="stat-row" id="srStats">
              {stats.map((s) => (
                <div className="stat-cell" key={s[0]}>
                  <div className="k">{s[0]}</div>
                  <div className="v">{s[1]}</div>
                  <div className="u">{s[2]}</div>
                </div>
              ))}
            </div>

            <div className="toolbar" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
              <div className="seg" id="srMetric" role="group" aria-label="指标口径">
                {METRICS.map(([k, label]) => (
                  <button type="button" key={k} className={metric === k ? 'on' : ''} aria-pressed={metric === k}
                    data-m={k} onClick={() => setMetric(k)}>{label}</button>
                ))}
              </div>
              <div className="toolbar" style={{ gap: 8 }}>
                <div className="seg" id="srRange" role="group" aria-label="指标时间范围">
                  {RANGES.map(([y, label]) => (
                    <button type="button" key={y} className={!custom && years === Number(y) ? 'on' : ''}
                      aria-pressed={!custom && years === Number(y)} data-y={y}
                      onClick={() => {
                        setYears(Number(y));
                        setCustom(null);
                        if (startRef.current) startRef.current.value = '';
                        if (endRef.current) endRef.current.value = '';
                      }}>{label}</button>
                  ))}
                </div>
                <input className="inp" id="srStartYear" ref={startRef} aria-label="指标图起始年份" type="number" min="1900" max="2100" placeholder="起始年" style={{ width: 88 }} />
                <span style={{ color: 'var(--muted)' }}>—</span>
                <input className="inp" id="srEndYear" ref={endRef} aria-label="指标图结束年份" type="number" min="1900" max="2100" placeholder="结束年" style={{ width: 88 }} />
                <button className="btn" id="srApplyRange" type="button" onClick={applyRange}>应用</button>
              </div>
            </div>

            {err && !d ? (
              <div className="chart-box" id="srChart" style={{ minHeight: 340 }}><ErrState error={err} /></div>
            ) : (loading && !d) ? (
              <div className="chart-box" id="srChart" style={{ minHeight: 340 }}>
                <div className="state"><div className="skeleton" style={{ width: '100%', height: 300 }} /></div>
              </div>
            ) : (d && cfg) ? (
              <LineChart id="srChart" points={points} cfg={cfg} style={{ minHeight: 340 }} />
            ) : (
              <div className="chart-box" id="srChart" style={{ minHeight: 340 }}>
                <div className="state"><div className="skeleton" style={{ width: '100%', height: 300 }} /></div>
              </div>
            )}

            <Notes id="srNotes" items={(d && d.notes) || []} />
          </div>
        </div>
      </div>
    </section>
  );
}

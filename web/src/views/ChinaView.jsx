import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../lib.js';
import { LineChart, MultiLineChart, ErrState, Notes } from '../components.jsx';
import { useApp } from '../context.js';

const MAIN = ['cn10y', 'cn2y', 'cn5y', 'cn30y'];
const COLORS = ['#1a73e8', '#d93025', '#1e8e5a', '#9334e6'];

export default function ChinaView() {
  const app = useApp();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  const load = (force) => {
    api('/api/macro/china' + (force ? '?force=true' : ''))
      .then((d) => { setData(d); setErr(null); app.setStatus('ok', '已连接'); })
      .catch((e) => { setErr(e); app.setStatus('err', '读取失败'); });
  };
  useEffect(() => { load(false); app.actions.current.refreshChina = () => load(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const s = (data && data.series) || {};
  const curveSeries = useMemo(() => MAIN.filter((k) => s[k]).map((k, i) => ({
    label: s[k].name.replace('中国 ', '').replace('国债收益率', ''),
    color: COLORS[i], points: s[k].points,
  })), [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const yieldSub = useMemo(() => {
    const keys = MAIN.filter((k) => s[k]);
    if (!keys.length) return '';
    const dates = keys.map((k) => s[k].date).sort();
    return '单位 % · 末端 ' + dates[dates.length - 1];
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const pmiPoints = s.cn_pmi ? s.cn_pmi.points : [];
  const fxPoints = s.cny_usd ? s.cny_usd.points : [];

  return (
    <section className="view" id="view-china">
      <div className="page-head">
        <div>
          <h1>中国宏观</h1>
          <p>中国国债收益率、人民币汇率与制造业 PMI。数据源与口径与美国序列不同，不可直接横向比较绝对值。</p>
        </div>
        <div className="page-meta">
          {data ? (
            <>
              序列 <b>{Object.keys(s).length}</b><br />
              国债末端 <b>{s.cn10y ? s.cn10y.date : '—'}</b><br />
              来源 <b>akshare · FRED</b>
            </>
          ) : null}
        </div>
      </div>

      {err ? <div className="panel"><div className="panel-body"><ErrState error={err} /></div></div> : null}

      <div className="status-strip" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
        <div className="stat-card q-recovery">
          <div className="k"><span>中国 10 年期国债</span><span className="chip">{s.cn10y ? s.cn10y.date : ''}</span></div>
          <div className="v">{s.cn10y ? s.cn10y.value.toFixed(4) : '—'}<small>%</small></div>
          <div className="s">7–10 年国开债的直接参照</div>
        </div>
        <div className="stat-card q-slowdown">
          <div className="k"><span>中国 10Y−2Y 利差</span><span className="chip">{s.cn_curve && s.cn_curve.value < 0 ? '倒挂' : '正常'}</span></div>
          <div className="v">{s.cn_curve ? s.cn_curve.value.toFixed(3) : '—'}<small>pp</small></div>
          <div className="s">长端 {s.cn10y ? s.cn10y.value.toFixed(2) + '%' : '—'} · 短端 {s.cn2y ? s.cn2y.value.toFixed(2) + '%' : '—'}</div>
        </div>
        <div className="stat-card q-stagflation">
          <div className="k"><span>人民币兑美元</span><span className="chip">{s.cny_usd ? s.cny_usd.date : ''}</span></div>
          <div className="v">{s.cny_usd ? s.cny_usd.value.toFixed(4) : '—'}</div>
          <div className="s">数值上升 = 人民币贬值</div>
        </div>
        <div className="stat-card q-overheat">
          <div className="k"><span>官方制造业 PMI</span><span className="chip">{s.cn_pmi ? s.cn_pmi.date : ''}</span></div>
          <div className="v">{s.cn_pmi ? s.cn_pmi.value.toFixed(1) : '—'}</div>
          <div className="s">50 为荣枯线 · 数据有滞后</div>
        </div>
      </div>

      <div className="chart-stack">
        <div className="panel">
          <div className="panel-head">
            <div><h2>中国国债收益率曲线</h2><div className="sub" id="cnYieldSub">{yieldSub}</div></div>
          </div>
          <div className="panel-body">
            {curveSeries.length ? (
              <MultiLineChart id="cnYield" series={curveSeries} cfg={{ height: 330, yFmt: (v) => v.toFixed(2) + '%', tipFmt: (v) => v.toFixed(4) + '%' }} />
            ) : <div className="state"><h3>暂无收益率数据</h3></div>}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div><h2>人民币兑美元</h2><div className="sub">{s.cny_usd ? '末端 ' + s.cny_usd.date : 'FRED DEXCHUS'}</div></div>
          </div>
          <div className="panel-body">
            {fxPoints.length ? (
              <LineChart id="cnFx" points={fxPoints} cfg={{ height: 280, yFmt: (v) => v.toFixed(2), tipFmt: (v) => v.toFixed(4) }} />
            ) : <div className="state"><h3>暂无汇率数据</h3></div>}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div><h2>官方制造业 PMI</h2><div className="sub">{s.cn_pmi ? '末端 ' + s.cn_pmi.date + '（更新有滞后）' : ''}</div></div>
          </div>
          <div className="panel-body">
            {pmiPoints.length ? (
              <LineChart id="cnPmi" points={pmiPoints} cfg={{ height: 260, yFmt: (v) => v.toFixed(0), tipFmt: (v) => v.toFixed(1), refLine: 50, refLabel: '荣枯线 50' }} />
            ) : <div className="state"><h3>暂无 PMI 数据</h3></div>}
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>口径说明</h2></div>
        <div className="panel-body"><Notes items={(data && data.notes) || []} /></div>
      </div>
    </section>
  );
}

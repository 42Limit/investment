import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtNum } from '../lib.js';
import { LineChart, Notes, ErrState } from '../components.jsx';
import { useApp } from '../context.js';

function CorrCell({ c }) {
  if (!c) return <span className="flat">—</span>;
  return (
    <div className="corr-cell">
      <b className={c.r > 0 ? 'pos' : 'neg'}>{(c.r > 0 ? '+' : '') + c.r.toFixed(3)}</b>
      <small>n={c.n}</small>
    </div>
  );
}

function Stability({ l, r }) {
  if (!l || !r) return <span className="chip">单一基准</span>;
  if (l.r * r.r < 0) return <span className="chip bad">符号相反</span>;
  if (Math.abs(l.r - r.r) >= 0.15) return <span className="chip warn">样本敏感</span>;
  return <span className="chip ok">方向一致</span>;
}

export default function CrossView() {
  const app = useApp();
  const [d, setD] = useState(null);
  const [sel, setSel] = useState(0);
  const [bench, setBench] = useState('recent');
  const [err, setErr] = useState(null);

  const load = useCallback(() => {
    app.setStatus('busy', '计算相关性…');
    api('/api/macro/compare')
      .then((res) => { setD(res); setErr(null); app.setStatus('ok', '已连接'); })
      .catch((e) => { setErr(e); app.setStatus('err', '读取失败'); });
  }, [app]);

  useEffect(() => { load(); }, [load]);

  const items = (d && d.items) || [];
  const benches = (d && d.benches) || {};
  const it = items[sel];

  const rollCfg = useMemo(() => ({
    height: 250, unit: '相关系数', zeroLine: true, color: '#1a73e8',
    tipLabel: '相关系数', yFmt: (v) => v.toFixed(2)
  }), []);

  const rollPts = useMemo(() => {
    if (!it) return [];
    const rb = (it.rolling || {})[bench] || [];
    return rb;
  }, [it, bench]);

  const notes = useMemo(() => {
    if (!d) return [];
    const arr = (d.notes || []).slice();
    if (items.length) {
      const maxRecent = items.reduce((m, x) => Math.max(m, x.corr.recent ? Math.abs(x.corr.recent.r) : 0), 0);
      const divergent = items.filter((x) => {
        const l = x.corr.long, r = x.corr.recent;
        return l && r && (l.r * r.r < 0 || Math.abs(l.r - r.r) >= 0.15);
      });
      arr.unshift(
        <React.Fragment key="sum">
          <b>本次结果：</b>近样本（FRED SP500）中绝对值最大为 {maxRecent.toFixed(3)}。
          {divergent.length} 项在两个基准间出现符号相反或明显量级差异，
          {divergent.length ? '这些结论对样本期敏感，不宜据此下判断。' : '其余项方向大体一致。'}
        </React.Fragment>
      );
    }
    return arr;
  }, [d, items]);

  if (err && !d) {
    return (
      <section className="view" id="view-cross">
        <div className="page-head"><div><h1>宏观序列与权益资产的同期相关性</h1></div><div className="page-meta" id="crMeta" /></div>
        <div className="panel"><div className="panel-body"><ErrState error={err} /></div></div>
      </section>
    );
  }
  if (!d) {
    return (
      <section className="view" id="view-cross">
        <div className="page-head">
          <div>
            <h1>宏观序列与权益资产的同期相关性</h1>
            <p>并列使用两个口径不同的权益基准：Shiller 含股息总回报（1871–2023，样本长但不新鲜）与 FRED 标普 500（2016 至今，不含股息但更新到最新）。两者不拼接——系数若差异明显，本身就是结论。</p>
          </div>
          <div className="page-meta" id="crMeta" />
        </div>
        <div className="bench-grid" id="crBenches" />
      </section>
    );
  }

  const b = benches[bench];

  return (
    <section className="view" id="view-cross">
      <div className="page-head">
        <div>
          <h1>宏观序列与权益资产的同期相关性</h1>
          <p>并列使用两个口径不同的权益基准：Shiller 含股息总回报（1871–2023，样本长但不新鲜）与 FRED 标普 500（2016 至今，不含股息但更新到最新）。两者不拼接——系数若差异明显，本身就是结论。</p>
        </div>
        <div className="page-meta" id="crMeta">
          对照项 <b>{items.length}</b><br />基准 <b>2 个</b><br />窗口 <b>5 年滚动</b>
        </div>
      </div>

      <div className="bench-grid" id="crBenches">
        {Object.keys(benches).map((k) => {
          const bb = benches[k];
          return (
            <div className={'bench-card' + (bb.stale ? ' stale' : '')} key={k}>
              <div className="k">
                <span>{bb.label}</span>
                {bb.stale
                  ? <span className="chip warn">数据止于 {bb.end}</span>
                  : <span className="chip ok">已更新至 {bb.end}</span>}
              </div>
              <div className="v">{bb.span}</div>
              <div className="d">{bb.detail} · {bb.basis}</div>
            </div>
          );
        })}
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>相关系数表</h2>
            <div className="sub">点击任意一行，查看该指标的 5 年滚动相关性</div>
          </div>
          <div className="sub">按两基准中较大的绝对系数降序</div>
        </div>
        <div className="panel-body tight">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th style={{ minWidth: 190 }}>宏观指标</th>
                  <th style={{ minWidth: 80 }}>取值方式</th>
                  <th className="num" style={{ minWidth: 140 }}>长样本 · Shiller</th>
                  <th className="num" style={{ minWidth: 140 }}>近样本 · SP500</th>
                  <th className="num" style={{ minWidth: 130 }} title="宏观领先权益的期数（月/季）；正数=宏观先动">最佳领先期</th>
                  <th style={{ minWidth: 96 }}>稳定性</th>
                  <th className="num" style={{ minWidth: 170 }}>近样本区间</th>
                </tr>
              </thead>
              <tbody id="crBody">
                {items.length ? items.map((x, i) => {
                  const l = x.corr.long, r = x.corr.recent;
                  return (
                    <tr className={'cr-row' + (i === sel ? ' sel' : '')} key={x.id} data-i={i}
                      style={{ cursor: 'pointer' }} onClick={() => setSel(i)}>
                      <td className="tname">{x.macro}<span className="tid">{x.id}</span></td>
                      <td><span className="chip">{x.transform === 'yoy' ? '同比' : '原值'}</span></td>
                      <td className="num"><CorrCell c={l} /></td>
                      <td className="num"><CorrCell c={r} /></td>
                      <td className="num" style={{ fontSize: 11.5 }}>
                        {(() => {
                          const ll = (x.lead_lag || {}).recent || (x.lead_lag || {}).long;
                          if (!ll || ll.best_lag == null) return '—';
                          const k = ll.best_lag;
                          return (k > 0 ? '领先 ' + k + ' 期' : k < 0 ? '滞后 ' + (0 - k) + ' 期' : '同期') +
                            ' (' + (ll.best_r >= 0 ? '+' : '') + fmtNum(ll.best_r, 2) + ')';
                        })()}
                      </td>
                      <td><Stability l={l} r={r} /></td>
                      <td className="num" style={{ color: 'var(--muted)' }}>{r ? r.start + ' ~ ' + r.end : '—'}</td>
                    </tr>
                  );
                }) : <tr><td colSpan={7} className="state">样本不足，无法计算。</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 id="crRollTitle">{it ? it.macro + ' · 滚动相关性' : '滚动相关性'}</h2>
            <div className="sub" id="crRollSub">
              {b ? (b.label + ' · 5 年窗口 · ' + b.span) : '5 年窗口滚动 · Pearson 相关系数 · 选中表格行后显示'}
            </div>
          </div>
          <div className="seg" id="crRollBench" role="group" aria-label="权益基准">
            <button type="button" className={bench === 'recent' ? 'on' : ''} aria-pressed={bench === 'recent'}
              data-b="recent" onClick={() => setBench('recent')}>近样本 SP500</button>
            <button type="button" className={bench === 'long' ? 'on' : ''} aria-pressed={bench === 'long'}
              data-b="long" onClick={() => setBench('long')}>长样本 Shiller</button>
          </div>
        </div>
        <div className="panel-body">
          {rollPts.length > 1
            ? <LineChart id="crRollChart" points={rollPts} cfg={rollCfg} style={{ minHeight: 250 }} />
            : <div className="chart-box" id="crRollChart" style={{ minHeight: 250 }}><div className="state"><h3>没有可绘制的观测</h3></div></div>}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>读这张表时要注意</h2></div>
        <div className="panel-body">
          <Notes id="crNotes" items={notes} style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }} />
        </div>
      </div>
    </section>
  );
}

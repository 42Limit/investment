import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtNum, fmtSigned } from '../lib.js';
import { LineChart, Notes, ErrState } from '../components.jsx';
import { useApp } from '../context.js';

const W = 860, H = 520, CX = 430, CY = 260;

// 红=正向影响，绿=负向影响（中国习惯：涨红跌绿）
function dirColor(d) { return d > 0 ? '#d93025' : d < 0 ? '#1e8e5a' : '#9aa0a6'; }

function FactorGraph({ factors, selected, onSelect }) {
  const valid = (factors || []).filter((f) => !f.error);
  const n = valid.length || 1;
  const R = 190;

  const nodes = valid.map((f, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI / n);
    return { f, x: CX + Math.cos(a) * R, y: CY + Math.sin(a) * R, a };
  });

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%"
         role="img" aria-label="黄金驱动因子放射图：红色连线为正向影响，绿色为负向，线宽表示影响强度">
      <title>黄金驱动因子放射图</title>
      <desc>中心是黄金，周围是各宏观因子，连线颜色和粗细表示影响方向与强度。因子节点可用 Tab 聚焦、回车查看详情。</desc>

      {nodes.map(({ f, x, y }) => {
        const d = f.direction || 0;
        const strength = f.strength || 0;
        const width = 1.5 + strength * 14;
        const color = dirColor(d);
        const isSel = selected === f.id;
        const labelX = x < CX - 40 ? x - 14 : x > CX + 40 ? x + 14 : x;
        const anchor = x < CX - 40 ? 'end' : x > CX + 40 ? 'start' : 'middle';
        return (
          <g key={f.id}>
            <line x1={x} y1={y} x2={CX} y2={CY} stroke={color}
                  strokeWidth={width} opacity={isSel ? 1 : 0.72}
                  strokeDasharray={f.short_sample ? '5 4' : undefined} />
            <polygon points={`${CX + (x - CX) * 0.12},${CY + (y - CY) * 0.12} ${CX + (x - CX) * 0.04 + 6},${CY + (y - CY) * 0.04 - 5} ${CX + (x - CX) * 0.04 - 6},${CY + (y - CY) * 0.04 - 5}`}
                     fill={color} opacity={isSel ? 1 : 0.8} />
            <g role="button" tabIndex={0} aria-pressed={isSel}
               aria-label={`${f.name}，${d > 0 ? '正向' : d < 0 ? '负向' : '方向不明'}影响，强度 ${(strength * 100).toFixed(0)}%，回车查看详情`}
               onClick={() => onSelect(f.id)}
               onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(f.id); } }}
               style={{ cursor: 'pointer', outline: 'none' }}>
              <circle cx={x} cy={y} r={isSel ? 30 : 26}
                      fill={color} opacity={isSel ? 0.18 : 0.10}
                      stroke={isSel ? color : 'transparent'} strokeWidth="2" />
              <circle cx={x} cy={y} r="9" fill={color} stroke="#fff" strokeWidth="2" />
              <text x={labelX} y={y - 16} textAnchor={anchor}
                    fill="var(--ink)" fontSize="13" fontWeight="600">{f.name}</text>
              <text x={labelX} y={y + 26} textAnchor={anchor}
                    fill={color} fontSize="12" fontFamily="var(--mono)">
                {(strength * 100).toFixed(0)}% · {d > 0 ? '正向' : d < 0 ? '负向' : '不明'}
              </text>
              <text x={labelX} y={y + 42} textAnchor={anchor}
                    fill="var(--muted)" fontSize="11" fontFamily="var(--mono)">
                β {f.beta_per_unit != null ? fmtNum(f.beta_per_unit, 2) : '—'}
              </text>
            </g>
          </g>
        );
      })}

      <circle cx={CX} cy={CY} r="58" fill="var(--panel)" stroke="var(--line)" strokeWidth="1.5" />
      <circle cx={CX} cy={CY} r="58" fill="none" stroke="#f29900" strokeWidth="3" strokeDasharray="6 5" opacity=".85" />
      <text x={CX} y={CY - 8} textAnchor="middle" fill="var(--ink)" fontSize="17" fontWeight="700">黄金</text>
      <text x={CX} y={CY + 14} textAnchor="middle" fill="var(--muted)" fontSize="11" fontFamily="var(--mono)">上海金 · 元/克</text>
    </svg>
  );
}

export default function FactorView() {
  const app = useApp();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [selected, setSelected] = useState(null);
  const svgRef = useRef(null);

  useEffect(() => {
    api('/api/gold/factors')
      .then((d) => { setData(d); setErr(null); app.setStatus('ok', '已连接'); })
      .catch((e) => { setErr(e); app.setStatus('err', '读取失败'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const factors = (data && data.factors) || [];
  const sel = factors.find((f) => f.id === selected) || null;
  const price = data && data.price;

  const priceCfg = useMemo(() => ({
    height: 240, color: '#f29900', yFmt: (v) => fmtNum(v, 0),
    tipFmt: (v) => fmtNum(v, 2) + ' 元/克', title: '上海金基准价（月度）'
  }), []);

  const detail = sel ? [
    '理论方向：' + (sel.theory_sign > 0 ? '正向' : sel.theory_sign < 0 ? '负向' : '不确定（方向由实证决定）'),
    '实证方向：' + (sel.direction > 0 ? '正向' : sel.direction < 0 ? '负向' : '方向不明（|r| ≤ 0.05）'),
    sel.aligned_with_theory === 1 ? '实证与理论一致' : sel.aligned_with_theory === 0 ? '实证与理论相反——可能是机制变化或样本噪声，不要把理论当结论' : '理论方向不确定，仅看实证',
    '全样本相关系数 r = ' + (sel.r != null ? fmtNum(sel.r, 3) : '—') + '，样本 ' + sel.n + ' 个月',
    sel.latest_r != null ? '最近 60 个月滚动 r = ' + fmtNum(sel.latest_r, 3) : '滚动样本不足，只有全样本 r',
    sel.beta_per_unit != null ? '敏感度 β = ' + fmtNum(sel.beta_per_unit, 2) + '：该因子月度变化 1 个单位，黄金月收益平均变化 ' + fmtNum(sel.beta_per_unit, 2) + ' 个百分点' : '无法估计 β',
    sel.value != null ? '因子当前值：' + fmtNum(sel.value, 3) + '（' + (sel.value_date || '—') + '）' : '',
    sel.desc,
    sel.short_sample ? '该因子只有约 3 年样本，结论不稳，图上以虚线表示。' : '',
    '相关不等于因果：黄金同时受多个因子驱动，单因子解释力有限。',
  ].filter(Boolean) : [];

  return (
    <section className="view" id="view-factor">
      <div className="page-head">
        <div>
          <h1>黄金 · 驱动因子图谱</h1>
          <p>点选任一因子查看它对黄金的实证影响。<b style={{ color: '#d93025' }}>红色为正向</b>、<b style={{ color: '#1e8e5a' }}>绿色为负向</b>，连线越粗影响越强，虚线表示样本不足。方向和强度全部由历史数据算出来，不是预设权重。</p>
        </div>
        <div className="page-meta" id="factorMeta">
          {price ? (
            <>
              上海金 <b>{fmtNum(price.value, 2)}</b> 元/克<br />
              日期 <b>{price.date}</b><br />
              近5年分位 <b>{price.percentile_5y != null ? fmtNum(price.percentile_5y, 0) + '%' : '—'}</b><br />
              同比 <b>{price.yoy != null ? fmtSigned(price.yoy, 1, '%') : '—'}</b>
            </>
          ) : null}
        </div>
      </div>

      {err ? <div className="panel"><div className="panel-body"><ErrState error={err} /></div></div> : null}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>因子影响图谱</h2>
            <div className="sub">中心为黄金 · 连线方向表示该因子当前对黄金的影响方向 · 粗细表示强度 |r|</div>
          </div>
          <div className="sub" style={{ fontSize: 11.5 }}>
            <span style={{ color: '#d93025' }}>● 正向</span> &nbsp;
            <span style={{ color: '#1e8e5a' }}>● 负向</span> &nbsp;
            <span style={{ color: 'var(--muted)' }}>┄ 样本不足</span>
          </div>
        </div>
        <div className="panel-body" style={{ padding: '8px 14px 18px' }}>
          <div ref={svgRef} style={{ width: '100%', maxWidth: W, margin: '0 auto', aspectRatio: `${W} / ${H}` }}>
            {factors.length ? <FactorGraph factors={factors} selected={selected} onSelect={(id) => setSelected(id === selected ? null : id)} /> : (
              <div className="state"><h3>暂无因子数据</h3></div>
            )}
          </div>
        </div>
      </div>

      {sel ? (
        <div className="panel" id="factorDetail">
          <div className="panel-head">
            <div>
              <h2>{sel.name} · 影响详情</h2>
              <div className="sub">序列 {sel.series_id} · {sel.start || '—'} 至 {sel.end || '—'}</div>
            </div>
            <span className="chip" style={{ color: dirColor(sel.direction) }}>
              {sel.direction > 0 ? '正向影响' : sel.direction < 0 ? '负向影响' : '方向不明'} · 强度 {((sel.strength || 0) * 100).toFixed(0)}%
            </span>
          </div>
          <div className="panel-body">
            {sel.rolling && sel.rolling.length ? (
              <LineChart id="factorRoll" points={sel.rolling}
                cfg={{ height: 220, zeroLine: true, yFmt: (v) => fmtNum(v, 2), tipFmt: (v) => fmtNum(v, 3), refLine: 0 }}
                style={{ minHeight: 240 }} />
            ) : <div className="state" style={{ padding: 18 }}>样本不足，无法绘制滚动相关。</div>}
            <Notes items={detail} />
          </div>
        </div>
      ) : null}

      <div className="panel">
        <div className="panel-head"><div><h2>上海金基准价</h2><div className="sub">上海黄金交易所 · 人民币计价 · 月度末值</div></div></div>
        <div className="panel-body">
          {price ? <LineChart id="goldPrice" points={price.points} cfg={priceCfg} style={{ minHeight: 260 }} /> : null}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>方法与限制</h2></div>
        <div className="panel-body"><Notes items={(data && data.notes) || []} /></div>
      </div>
    </section>
  );
}

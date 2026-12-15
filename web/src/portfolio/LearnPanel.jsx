import React, { useEffect, useMemo, useState } from 'react';
import { PP_DATA } from './backtest-data.js';
import {
  CHECKPOINTS, COMBOS, STRATEGIES, CATEGORIES, CAT_COLOR, ASSET_COLOR, DATA_LABEL, MODE_LABEL,
  num, pct, cls, money, simulate, computeMetrics
} from './data.js';

const CATS = CATEGORIES;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function colorFor(name) { return ASSET_COLOR[name] || '#7d8fa8'; }

function comboBar(weights) {
  const total = sumWeights(weights);
  if (!total) return null;
  const segs = [];
  const legend = [];
  CATS.forEach((c) => {
    const w = num(weights[c]);
    if (w <= 0) return;
    const p = w / total * 100;
    segs.push(<div className="combo-seg" key={c} style={{ width: p.toFixed(2) + '%', background: CAT_COLOR[c] }} title={c + ' ' + p.toFixed(1) + '%'} />);
    legend.push(c + ' ' + p.toFixed(0) + '%');
  });
  return (
    <>
      <div className="combo-bar">{segs}</div>
      <div className="combo-legend">{legend.join(' · ')}</div>
    </>
  );
}
function sumWeights(weights) {
  let t = 0;
  CATS.forEach((c) => { t += num(weights[c]); });
  return t;
}

function LabChart({ values, capital }) {
  const html = useMemo(() => {
    if (!values || values.length < 2) return '<div class="empty">区间太短，无法绘图</div>';
    const W = 760, H = 240, L = 62, R = 18, T = 18, B = 32;
    const vals = values.map((p) => p.value);
    let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    const pad = ((hi - lo) || Math.max(hi * 0.02, 1)) * 0.15;
    lo -= pad; hi += pad;
    const span = hi - lo;
    const x = (i) => L + (W - L - R) * (i / (values.length - 1));
    const y = (v) => T + (H - T - B) * (1 - (v - lo) / span);
    let grid = '';
    for (let g = 0; g <= 4; g++) {
      const gv = lo + span * g / 4, gy = y(gv);
      grid += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="#e9edf3"/>' +
        '<text x="' + (L - 9) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="#8a96a6">' +
        (gv / 10000).toFixed(1) + '万</text>';
    }
    const pts = values.map((p, i) => x(i).toFixed(1) + ',' + y(p.value).toFixed(1));
    const line = 'M' + pts.join(' L');
    const area = line + ' L' + x(values.length - 1).toFixed(1) + ',' + (H - B) + ' L' + L + ',' + (H - B) + ' Z';
    const step = Math.max(1, Math.ceil((values.length - 1) / 4));
    const labels = [];
    for (let i = 0; i < values.length; i += step) labels.push(i);
    if (labels[labels.length - 1] !== values.length - 1) labels.push(values.length - 1);
    const xaxis = labels.map((idx) =>
      '<text x="' + x(idx).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="10.5" fill="#8a96a6">' +
      esc(values[idx].date) + '</text>').join('');
    let baseline = '';
    if (capital >= lo && capital <= hi) {
      baseline = '<line x1="' + L + '" y1="' + y(capital).toFixed(1) + '" x2="' + (W - R) + '" y2="' + y(capital).toFixed(1) +
        '" stroke="#b7c2d0" stroke-width="1" stroke-dasharray="4 4"/>';
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="回测净值曲线">' +
      '<defs><linearGradient id="labGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#2b6ca8" stop-opacity="0.20"/>' +
      '<stop offset="100%" stop-color="#2b6ca8" stop-opacity="0.01"/></linearGradient></defs>' +
      grid + baseline + '<path d="' + area + '" fill="url(#labGrad)"/>' +
      '<path d="' + line + '" fill="none" stroke="#1c4e80" stroke-width="2.2" stroke-linejoin="round"/>' +
      xaxis + '</svg>';
  }, [values, capital]);
  return <div className="chart-box lab-chart" id="lab-chart" dangerouslySetInnerHTML={{ __html: html }} />;
}

export default function LearnPanel({ state, update, toast, go }) {
  const learn = state.learn || { progress: [], experiments: [] };
  const progress = learn.progress || [];
  const experiments = learn.experiments || [];

  const [dataset, setDataset] = useState('four');
  const [rebalance, setRebalance] = useState('annual');
  const [band, setBand] = useState('0.10');
  const [fee, setFee] = useState('0.001');
  const [startYear, setStartYear] = useState('1926');
  const [endYear, setEndYear] = useState('2023');
  const [weights, setWeights] = useState([25, 25, 25, 25]);

  const ds = PP_DATA[dataset];

  const years = useMemo(() => {
    const ys = [];
    ds.rows.forEach((r) => { const y = parseInt(r[0].slice(0, 4), 10); if (ys.indexOf(y) < 0) ys.push(y); });
    return ys;
  }, [ds]);

  useEffect(() => {
    if (!years.length) return;
    setStartYear(String(Math.min.apply(null, years)));
    setEndYear(String(Math.max.apply(null, years)));
    setWeights(ds.cols.map(() => 25));
  }, [dataset, ds, years]);

  const simResult = useMemo(() => {
    const s = parseInt(startYear, 10), e = parseInt(endYear, 10);
    if (!isFinite(s) || !isFinite(e)) return { error: '区间太短，至少需要 3 个月的数据' };
    const lo = Math.min(s, e), hi = Math.max(s, e);
    const rows = ds.rows.filter((r) => {
      const y = parseInt(r[0].slice(0, 4), 10);
      return y >= lo && y <= hi;
    });
    if (rows.length < 3) return { error: '区间太短，至少需要 3 个月的数据' };
    const w = weights.map((x) => Math.max(0, num(x)));
    let total = w.reduce((a, b) => a + b, 0);
    let norm;
    if (!w.length) norm = [1, 1, 1, 1];
    else if (total <= 0) { const ones = w.map(() => 1); total = ones.length; norm = ones.map((x) => x / total); }
    else norm = w.map((x) => x / total);
    const mode = rebalance, bandV = num(band), feeV = num(fee);
    const sim = simulate(rows, norm, mode, bandV, feeV);
    if (!sim) return { error: '这组参数无法完成计算' };
    const m = computeMetrics(sim);
    return { cfg: { dataset, mode, fee: feeV, band: bandV, start: lo, end: hi, weights: norm }, values: sim.values, capital: sim.capital, metrics: m };
  }, [dataset, ds, startYear, endYear, rebalance, band, fee, weights]);

  const toggleCheckpoint = (id) => {
    update((s) => {
      s.learn = s.learn || { progress: [], experiments: [] };
      const list = s.learn.progress || [];
      const at = list.indexOf(id);
      if (at >= 0) list.splice(at, 1); else list.push(id);
      s.learn.progress = list;
    });
  };

  const applyCombo = (combo) => {
    if (!combo.weights) return;
    if (!window.confirm('把「' + combo.name + '」的比例写入目标配置？只会覆盖目标，不会改动持仓。')) return;
    update((s) => {
      CATS.forEach((c) => { s.targets[c] = num(combo.weights[c]); });
    });
    toast('目标配置已套用');
    go('allocation');
  };

  const saveExperiment = () => {
    if (!simResult || !simResult.metrics) { toast('先运行一次实验'); return; }
    const r = simResult;
    const rec = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at: new Date().toISOString(),
      dataset: r.cfg.dataset, mode: r.cfg.mode, fee: r.cfg.fee, band: r.cfg.band,
      start: r.cfg.start, end: r.cfg.end, weights: r.cfg.weights.slice(),
      cagr: r.metrics.cagr, vol: r.metrics.vol, mdd: r.metrics.mdd,
      sharpe: r.metrics.sharpe, nreb: r.metrics.nreb, costRatio: r.metrics.costRatio
    };
    update((s) => {
      s.learn = s.learn || { progress: [], experiments: [] };
      const list = s.learn.experiments || [];
      list.unshift(rec);
      if (list.length > 20) list.length = 20;
      s.learn.experiments = list;
    });
    toast('实验已保存');
  };

  const deleteExperiment = (id) => {
    if (!window.confirm('删除这条保存的实验记录？')) return;
    const prev = JSON.parse(JSON.stringify(experiments));
    update((s) => {
      s.learn.experiments = (s.learn.experiments || []).filter((x) => x.id !== id);
    });
    toast('实验已删除', null, {
      label: '撤销',
      fn: () => { update((s) => { s.learn.experiments = prev; }); toast('已撤销删除'); }
    });
  };

  const scrollToLab = () => {
    const el = document.getElementById('lab-run');
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const m = simResult && simResult.metrics;

  const metricCards = m ? [
    { label: '年化收益率', value: pct(m.cagr), hint: m.start + ' 至 ' + m.end, c: cls(m.cagr) },
    { label: '年化波动率', value: pct(m.vol, 1), hint: '月频数据按根号 12 年化' },
    { label: '最大回撤', value: pct(m.mdd, 1), hint: m.ddStart + ' 至 ' + m.ddEnd, c: 'neg' },
    { label: '夏普比率', value: m.sharpe.toFixed(2), hint: '无风险利率按 0 计算' },
    { label: '调仓次数', value: String(m.nreb), hint: MODE_LABEL[rebalance] },
    { label: '累计调仓成本', value: pct(m.costRatio, 2), hint: '占初始资金，不含管理费与税' }
  ] : [];

  const notes = m ? [
    '本次区间 ' + m.start + ' 至 ' + m.end + '，共 ' + m.monthly + ' 个月，约 ' + m.years.toFixed(1) + ' 年。',
    '累计涨幅 ' + pct(m.totalReturn, 1) + '；期末净值 ' + money(m.finalValue, 0) + '（起始资金 ' + money(simResult.capital, 0) + '，只用于展示）。',
    '最大回撤发生在 ' + m.ddStart + ' 到 ' + m.ddEnd + '，这是路径里最难熬的一段，不是亏损概率。',
    '调仓 ' + m.nreb + ' 次，累计成本为初始资金的 ' + pct(m.costRatio, 2) + '；长区间里资产规模变大，成本会跟着累积，这不是每年扣掉的百分点。费率设为 0 时得到的是理论上限。',
    '数据末端为 ' + m.end + '，之后没有数据，也不做外推；历史结果不代表未来收益。'
  ] : [];

  const yearly = m ? m.yearly : [];
  const maxAbs = yearly.length ? Math.max.apply(null, yearly.map((y) => Math.abs(y.ret)).concat([0.01])) : 0.01;

  return (
    <div id="pd-learn">
      <div className="notice">
        <strong>这里教的是判断框架，不是买什么。</strong>
        <span>每个知识点都配一个能自己动手验证的实验：改参数、看数字、写下结论。指标来自本地历史数据，不是预测，也不是收益承诺。</span>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>学习记分牌</h2>
            <p className="card-sub">只记录你自己验证过的结论，没有打卡天数压力，也不需要任何人看</p>
          </div>
          <span className="badge badge-live" id="learn-score">{progress.length} / {CHECKPOINTS.length} 已验证</span>
        </div>
        <div className="progress-track"><div className="progress-fill" id="learn-progress" style={{ width: (progress.length / CHECKPOINTS.length * 100).toFixed(1) + '%' }} /></div>
        <div id="learn-checkpoints" className="checkpoint-grid">
          {CHECKPOINTS.map((c, i) => {
            const isDone = progress.indexOf(c.id) >= 0;
            return (
              <div className={'checkpoint' + (isDone ? ' done' : '')} key={c.id}>
                <div className="checkpoint-top">
                  <span className="checkpoint-no">关卡 {String(i + 1).padStart(2, '0')}</span>
                  <span className="checkpoint-flag">{isDone ? '已验证' : '未验证'}</span>
                </div>
                <div className="checkpoint-title">{c.title}</div>
                <div className="checkpoint-question">{c.question}</div>
                <div className="checkpoint-criteria">{c.criteria}</div>
                <div className="checkpoint-foot">
                  <button className="btn btn-ghost btn-sm" type="button" data-cp={c.id} onClick={() => toggleCheckpoint(c.id)}>
                    {isDone ? '取消标记' : '标记已验证'}
                  </button>
                  {c.lab ? <button className="link-btn" type="button" onClick={scrollToLab}>去实验室</button> : null}
                  {c.goto ? <button className="link-btn" type="button" onClick={() => go(c.goto)}>去对照</button> : null}
                </div>
              </div>
            );
          })}
        </div>
        <p className="card-sub" style={{ marginTop: 14 }}>判据是「能说出 / 能指出 / 能解释」，不是「读完了」。做不到就先去做对应实验，做到了再勾。</p>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <div>
              <h2>永久投资组合：四种环境，各留一条腿</h2>
              <p className="card-sub">Harry Browne《Fail-Safe Investing》提出，标准定义为四类资产各 25%</p>
            </div>
          </div>
          <div className="state-grid">
            <div className="state-card state-prosperity"><div className="state-head">繁荣</div><div className="state-asset">股票</div><div className="state-body">企业盈利上行时权益受益。</div><div className="state-cost">代价：泡沫破裂时回撤大。</div></div>
            <div className="state-card state-recession"><div className="state-head">衰退</div><div className="state-asset">长期国债</div><div className="state-body">增长放缓、利率下行时长久期债券受益。</div><div className="state-cost">代价：快速加息时价格会跌。</div></div>
            <div className="state-card state-inflation"><div className="state-head">通胀</div><div className="state-asset">黄金</div><div className="state-body">购买力下降时，非信用资产受到关注。</div><div className="state-cost">代价：没有现金流，回报依赖价格变化。</div></div>
            <div className="state-card state-deflation"><div className="state-head">通缩</div><div className="state-asset">现金</div><div className="state-body">价格下行、名义购买力上升时相对占优。</div><div className="state-cost">代价：长期被通胀侵蚀。</div></div>
          </div>
          <div className="inline-note">
            <strong>关键不在四腿，在再平衡。</strong>
            <p>哪条腿涨得多，权重就超过目标；再平衡把它压回去，把钱挪到权重不足的腿。这一步是机械规则，不是对下一步行情的判断。常见做法：每年至少一次，或任一腿偏离目标超过 10 个百分点（25% 目标即越出 15%～35% 区间）就调。</p>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <div>
              <h2>它凭什么能工作，又在哪里会失效</h2>
              <p className="card-sub">先讲代价，再讲好处，否则只是宣传</p>
            </div>
          </div>
          <div className="point-list">
            <div className="point"><strong>不依赖预测</strong><p>四类环境各有一腿，你不需要判断下一次是哪一种。代价是任何单一环境里，总有三条腿在拖后腿。</p></div>
            <div className="point"><strong>资金等权不等于风险等权</strong><p>25% 资金放在股票上的风险贡献，远大于 25% 放在现金上。这是永久组合最常被误解的地方。</p></div>
            <div className="point"><strong>长期可能跑输纯股票</strong><p>在股票长牛里，四分之一现金和黄金会明显拖累。它的卖点是控制回撤和路径，不是每个阶段都赢。</p></div>
            <div className="point"><strong>再平衡有摩擦</strong><p>现实中有申赎费、价差、税费和到账时间。回测里把费率设成 0，得到的是理论上限。</p></div>
            <div className="point"><strong>四种环境不是严格互斥</strong><p>滞胀、滞退这类混合状态会让映射变模糊。它是一套思维框架，不是宏观定律。</p></div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>组合图鉴</h2>
            <p className="card-sub">比例是各方法论的定义值，不是本站测算结果；点「套用」会写入本工具的「资产配置」目标</p>
          </div>
        </div>
        <div id="portfolio-gallery" className="gallery">
          {COMBOS.map((c) => (
            <div className="combo-card" key={c.id}>
              <div className="combo-head"><span className="combo-title">{c.name}</span><span className="combo-sub">{c.sub}</span></div>
              {comboBar(c.weights || {})}
              <div className="combo-note">{c.note}</div>
              <div className="combo-cost">{c.cost}</div>
              <div className="combo-source">{c.source}</div>
              {c.weights
                ? <div className="combo-foot"><button className="btn btn-ghost btn-sm" type="button" onClick={() => applyCombo(c)}>套用到目标配置</button></div>
                : <div className="combo-foot"><span className="sub-cell">仅作说明，无固定比例</span></div>}
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>策略手册</h2>
            <p className="card-sub">一条策略写清四件事：规则、为什么、什么时候失效、怎么自己验证</p>
          </div>
        </div>
        <div id="strategy-gallery" className="gallery">
          {STRATEGIES.map((s) => (
            <div className="strategy-card" key={s.name}>
              <div className="combo-head"><span className="combo-title">{s.name}</span><span className="combo-sub">{s.kind}</span></div>
              <div className="strategy-row"><b>规则</b><span>{s.rule}</span></div>
              <div className="strategy-row"><b>为什么</b><span>{s.why}</span></div>
              <div className="strategy-row"><b>失效条件</b><span>{s.fail}</span></div>
              <div className="strategy-row"><b>怎么验证</b><span>{s.verify}</span></div>
              <div className="strategy-foot"><button className="link-btn" type="button" onClick={scrollToLab}>去实验室验证</button></div>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>回测实验室</h2>
            <p className="card-sub">改权重、换起点、开关再平衡，看指标怎么变。这是课堂里唯一会算出数字的地方</p>
          </div>
          <button className="btn btn-primary" id="lab-run" type="button" onClick={() => { /* 自动计算，按钮仅作锚点 */ }}>运行实验</button>
        </div>
        <div className="lab-controls">
          <div className="lab-field"><label htmlFor="lab-dataset">历史数据集</label>
            <select className="input" id="lab-dataset" aria-label="历史数据集" value={dataset} onChange={(e) => setDataset(e.target.value)}>
              <option value="four">1926-07 起 · 标准四资产</option>
              <option value="three">1871-01 起 · 三资产变体（无现金腿）</option>
            </select>
          </div>
          <div className="lab-field"><label htmlFor="lab-rebalance">再平衡</label>
            <select className="input" id="lab-rebalance" aria-label="再平衡规则" value={rebalance} onChange={(e) => setRebalance(e.target.value)}>
              <option value="annual">每年一次</option>
              <option value="quarterly">每季度一次</option>
              <option value="band">越界即调（阈值）</option>
              <option value="none">买入后不调</option>
            </select>
          </div>
          <div className="lab-field"><label htmlFor="lab-band">偏离阈值</label>
            <select className="input" id="lab-band" aria-label="偏离阈值" value={band} onChange={(e) => setBand(e.target.value)}>
              <option value="0.05">5 个百分点</option>
              <option value="0.10">10 个百分点</option>
              <option value="0.15">15 个百分点</option>
            </select>
          </div>
          <div className="lab-field"><label htmlFor="lab-fee">单边费率</label>
            <select className="input" id="lab-fee" aria-label="单边费率" value={fee} onChange={(e) => setFee(e.target.value)}>
              <option value="0">0（理论值）</option>
              <option value="0.001">0.1%</option>
              <option value="0.003">0.3%</option>
            </select>
          </div>
          <div className="lab-field"><label htmlFor="lab-start">起始年</label>
            <select className="input" id="lab-start" aria-label="起始年" value={startYear} onChange={(e) => setStartYear(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div className="lab-field"><label htmlFor="lab-end">截止年</label>
            <select className="input" id="lab-end" aria-label="截止年" value={endYear} onChange={(e) => setEndYear(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        </div>
        <div className="weight-head">目标权重 <span className="sub-cell">填相对数字即可，运行时按比例归一</span></div>
        <div className="weight-grid" id="lab-weights">
          {ds.cols.map((c, i) => (
            <div className="weight-item" key={c}>
              <label><span className="weight-dot" style={{ background: colorFor(c) }} />{c}</label>
              <input className="input" type="number" min="0" step="1" value={weights[i] == null ? 25 : weights[i]}
                aria-label={c + ' 目标权重'} data-weight={c}
                onChange={(e) => {
                  const v = e.target.value;
                  setWeights((prev) => {
                    const next = prev.slice();
                    next[i] = v;
                    return next;
                  });
                }} />
            </div>
          ))}
        </div>
        <div className="lab-actions">
          <button className="btn btn-ghost btn-sm" id="lab-equal" type="button" onClick={() => setWeights(ds.cols.map(() => 25))}>恢复等权</button>
          <button className="btn btn-ghost btn-sm" id="lab-save" type="button" onClick={saveExperiment}>保存这次实验</button>
        </div>

        <div id="lab-metrics" className="metric-grid">
          {m ? metricCards.map((c) => (
            <div className="metric" key={c.label}>
              <div className="metric-label">{c.label}</div>
              <div className={'metric-value ' + (c.c || '')}>{c.value}</div>
              <div className="metric-hint">{c.hint}</div>
            </div>
          )) : <div className="empty">{simResult && simResult.error ? simResult.error : '区间太短，至少需要 3 个月的数据'}</div>}
        </div>

        {m ? <LabChart values={simResult.values} capital={simResult.capital} /> : <div className="chart-box lab-chart" id="lab-chart" />}

        <div className="grid-2" style={{ marginTop: 16 }}>
          <div id="lab-yearly">
            {yearly.length ? (
              <>
                <div className="card-sub" style={{ marginBottom: 8 }}>年度收益 · 红涨绿跌</div>
                {yearly.map((y) => {
                  const w = Math.abs(y.ret) / maxAbs * 50;
                  const style = y.ret >= 0
                    ? { left: '50%', width: w.toFixed(2) + '%', background: 'var(--up)' }
                    : { right: '50%', width: w.toFixed(2) + '%', background: 'var(--down)' };
                  return (
                    <div className="year-row" key={y.year}>
                      <span className="year-label">{y.year}</span>
                      <span className="year-track"><span className="year-fill" style={style} /></span>
                      <span className={'year-value ' + cls(y.ret)}>{pct(y.ret, 1)}</span>
                    </div>
                  );
                })}
              </>
            ) : <div className="empty">区间不足两年，没有完整年度收益</div>}
          </div>
          <div id="lab-note">
            {m ? (
              <>
                <div className="card-sub" style={{ marginBottom: 8 }}>观察点 · 只描述算出来的事实</div>
                <div className="lab-note-list">{notes.map((t, i) => <div key={i}>{t}</div>)}</div>
              </>
            ) : null}
          </div>
        </div>
        <div className="inline-note">
          <strong>数据与口径</strong>
          <p>股票与长期国债来自 Shiller ie_data，黄金来自 LBMA 定盘价，现金来自 Kenneth French RF；月频、总回报口径、每条序列归一到 100。四资产数据区间 1926-07 至 2023-08，三资产 1871-01 至 2023-08，末端之后没有数据、不做外推。不含管理费、税负与滑点，也不是任何可交易基金的真实净值。前端为同口径简化实现，完整实现见工作目录里的 permanent_portfolio.py 与 long_history.py。</p>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>我的实验记录</h2>
            <p className="card-sub">每次点击保存，都会把参数和结果留在这里，只存在本机</p>
          </div>
        </div>
        <div id="lab-records">
          {experiments.length ? experiments.slice(0, 8).map((r) => {
            const w = (r.weights || []).map((x) => (x * 100).toFixed(0) + '%').join(' / ');
            return (
              <div className="lab-record" key={r.id}>
                <div className="lab-record-head">
                  <span><strong>{DATA_LABEL[r.dataset] || r.dataset}</strong> · {r.start}–{r.end} · {MODE_LABEL[r.mode] || r.mode}</span>
                  <span className="num">年化 <b className={cls(r.cagr)}>{pct(r.cagr)}</b></span>
                </div>
                <div className="lab-record-body">
                  权重 {w} · 波动 {pct(r.vol, 1)} · 最大回撤 {pct(r.mdd, 1)} · 夏普 {num(r.sharpe).toFixed(2)} · 调仓 {r.nreb} 次 · 成本 {pct(r.costRatio, 2)}
                  <br />保存于 {String(r.at || '').slice(0, 10)}　
                  <button className="link-btn danger" type="button" onClick={() => deleteExperiment(r.id)}>删除</button>
                </div>
              </div>
            );
          }) : <div className="empty"><strong>还没有保存过实验</strong>改一组参数、运行、点「保存这次实验」，差异就留下来了。</div>}
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head"><div><h2>回测最容易骗人的地方</h2><p className="card-sub">看到漂亮曲线时，先逐条对照</p></div></div>
          <div className="point-list">
            <div className="point"><strong>回测收益普遍偏乐观</strong><p>实盘还要扣费、税、滑点与执行偏差；历史回测的漂亮数字不等于可得收益。</p></div>
            <div className="point"><strong>起点换一下，结论就换一个</strong><p>1871、1926、1971 不是同一口径：前者是三资产变体，1971 前金价还是官方固定价。</p></div>
            <div className="point"><strong>数据末端不是今天</strong><p>本数据集到 2023-08 为止。晚于它的年份没有数据，也不能假装推算出来。</p></div>
            <div className="point"><strong>参数调得越多，越像在背答案</strong><p>样本内拟合度高不代表有效；需要留出没参与调参的时间段做检验。</p></div>
            <div className="point"><strong>相关性会变</strong><p>股债负相关是历史观察，不是物理定律。压力期里相关性可能一起上升。</p></div>
            <div className="point"><strong>高相关策略堆在一起不叫分散</strong><p>几条逻辑相同的策略叠加，只是把同一个风险放大了。</p></div>
          </div>
        </section>
        <section className="card">
          <div className="card-head"><div><h2>术语速查</h2><p className="card-sub">点开看定义，不展开时是一行一个</p></div></div>
          <div className="glossary">
            <details><summary>总回报口径</summary><p>把股息、利息再投资计入的价格序列，比只看价格指数更接近真实持有结果。本数据集四条腿都是总回报口径。</p></details>
            <details><summary>年化收益率 CAGR</summary><p>把整个区间的累计涨幅折算成每年的复合增长率。它依赖起点和终点，换个区间就变。</p></details>
            <details><summary>年化波动率</summary><p>收益序列标准差按每年期数缩放后的值。月频数据乘根号 12，日频乘根号 252。</p></details>
            <details><summary>最大回撤</summary><p>从历史最高点到之后最低点的跌幅。它描述最难受的一段路径，不是亏损概率。</p></details>
            <details><summary>夏普比率</summary><p>超出无风险利率的平均收益除以波动率。本实验室按无风险利率 0 计算，只作横向比较。</p></details>
            <details><summary>风险平价</summary><p>按风险贡献而不是资金比例分配权重。资金各 25% 的组合，风险贡献往往远不均衡。</p></details>
            <details><summary>久期</summary><p>债券价格对利率变化的敏感度。久期越长，利率变动带来的价格波动越大。</p></details>
            <details><summary>样本外测试</summary><p>用没参与调参的数据段检验策略。只在历史数据上把参数调漂亮，不叫验证。</p></details>
          </div>
        </section>
      </div>

      <section className="card doc-card">
        <h2>资料出处与说明</h2>
        <p><strong>永久组合定义</strong>：Harry Browne《Fail-Safe Investing》，四类资产各 25%；再平衡边界来自工作目录回测脚本的建模约定，不是书中的硬性数值。</p>
        <p><strong>股票 / 长期国债</strong>：Shiller ie_data（耶鲁），股票名义总回报由真实总回报乘以 CPI 还原。数据集末端 2023-09 的债券收益缺失，已剔除，实际末端为 2023-08。</p>
        <p><strong>黄金</strong>：LBMA 定盘价 USD/oz，datasets/gold-prices monthly。<strong>1971 年前为官方固定价</strong>（1934–1971 约 35 美元/盎司），不是自由市场价，该段会低估黄金的分散作用。</p>
        <p><strong>现金</strong>：Kenneth French 数据图书馆 RF 列，1 个月国库券，起点 1926-07；这解释了为什么标准四资产组合不能从 1871 年开始。</p>
        <p><strong>全天候配置比例</strong>：来自公开方法论的归纳，属非一手来源，需核实原文。其他组合的比例按各自通用定义填写，无统一定义的已明确标注。</p>
        <p className="disclaimer"><strong>免责声明</strong>：以上内容基于公开数据和量化分析，仅供参考，不构成投资建议。市场有风险，投资需谨慎。任何投资决策应结合个人风险承受能力、资金状况和投资目标独立判断，必要时咨询持牌专业机构。过往表现不预示未来收益。</p>
      </section>
    </div>
  );
}

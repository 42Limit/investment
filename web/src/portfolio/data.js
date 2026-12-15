/* 投资工作台：常量、状态、计算（从 app.js / learn.js 移植） */
export const STORE_KEY = 'portfolioDesk.v1';
export const CATEGORIES = ['权益', '固收', '商品', '现金', '其他'];
export const PALETTE = ['#1c4e80', '#2b8ca8', '#4aa88a', '#d6a34c', '#9a73ae', '#cf6f62', '#7d8fa8', '#8a9a5b'];

export const PAGE_META = {
  overview: ['总览', '一眼看清仓位、盈亏和配置偏差'],
  learn: ['投资课堂', '原理、组合、策略，以及一个能自己动手的回测实验台'],
  holdings: ['持仓明细', '价格由你手动维护，口径写清楚比数字好看重要'],
  allocation: ['资产配置', '实际占比与目标占比放在一起看'],
  records: ['记录与流水', '历史点只记录、不推算、不补齐'],
  settings: ['数据与设置', '数据只留在这台设备，随时可导出备份']
};

export const CAT_COLOR = { '权益': '#1c4e80', '固收': '#4aa88a', '商品': '#d6a34c', '现金': '#7d8fa8', '其他': '#9a73ae' };
export const ASSET_COLOR = { '股票': '#1c4e80', '长期国债': '#4aa88a', '黄金': '#d6a34c', '现金': '#7d8fa8' };
export const DATA_LABEL = { four: '1926 四资产', three: '1871 三资产变体' };
export const MODE_LABEL = { annual: '每年调仓', quarterly: '每季调仓', band: '越界即调', none: '不调仓' };

export const CHECKPOINTS = [
  { id: 'cp1', title: '四种环境，各一条腿', question: '不看上面的图，说出繁荣、衰退、通胀、通缩分别对应哪条腿，以及每条腿的代价。', criteria: '判据：能说出资产名和一句代价，不需要背比例以外的细节。' },
  { id: 'cp2', title: '再平衡到底做了什么', question: '在实验里把「每年一次」换成「不调仓」，看净值和波动怎么变。', criteria: '判据：能用「偏离目标就拉回」解释差异，而不是说「高抛低吸所以更赚」。', lab: true },
  { id: 'cp3', title: '起点决定结论', question: '用两个数据集各跑一次等权，比较年化收益和最大回撤。', criteria: '判据：能解释为什么 1871 和 1926 的结果不能直接比优劣。', lab: true },
  { id: 'cp4', title: '成本会吃掉差异', question: '固定一组参数，把单边费率从 0 调到 0.3%，观察不同再平衡方式掉多少。', criteria: '判据：能说明为什么调仓越频繁，回测与实盘的差距越要留意。', lab: true },
  { id: 'cp5', title: '资金权重不是风险权重', question: '把股票权重从 25% 逐步提到 60%，看波动率和最大回撤的变化。', criteria: '判据：能解释为什么四分之一股票资金贡献了远超四分之一的风险。', lab: true },
  { id: 'cp6', title: '对照自己的组合', question: '到「资产配置」找出实际占比与目标偏离最大的一项，说清它来自哪笔持仓。', criteria: '判据：能指出一个具体偏差及其来源，不泛泛说「我配置不太对」。', goto: 'allocation' }
];

export const COMBOS = [
  { id: 'permanent', name: '永久投资组合', sub: '25 / 25 / 25 / 25', weights: { '权益': 25, '固收': 25, '商品': 25, '现金': 25 }, note: '四种宏观环境各留一条腿，不预测下一次是哪一种。', cost: '代价：单一环境里总有三条腿拖后腿；股票长牛里明显落后纯权益；黄金没有现金流。', source: '定义来源：Harry Browne《Fail-Safe Investing》。再平衡边界来自工作目录回测脚本的建模约定，不是书中的硬性数值。' },
  { id: 'allweather', name: '全天候（风险平价思想）', sub: '30 / 40 / 15 / 15', weights: { '权益': 30, '固收': 40, '商品': 30 }, note: '典型定义为股票 30%、债券 40%、黄金 15%、商品 15%；追求风险贡献均衡，而不是资金均分。本工具只有五类资产，把黄金与商品合并进「商品」。', cost: '代价：债券久期与杠杆敏感，利率快速上行时压力集中；资金权重不等于风险权重。', source: '定义来源：公开方法论归纳，属非一手来源，需核实原文。合并口径为本工具的限制。' },
  { id: 'sixtyforty', name: '60 / 40', sub: '60 / 40', weights: { '权益': 60, '固收': 40 }, note: '股票与债券在历史上常常不同向，用两条腿获得最简分散。', cost: '代价：权益集中度仍然高；股债同向下跌的时期，分散效果失效。', source: '定义来源：行业通用惯例，无单一提出者；比例是惯例值，不是本工具测算结果。' },
  { id: 'threeasset', name: '三资产变体', sub: '1/3 × 3', weights: { '权益': 33, '固收': 33, '商品': 33, '现金': 0 }, note: '股票、长期国债、黄金各三分之一。这是现金序列缺失时的研究变体，不是标准的四腿永久组合。', cost: '代价：没有现金缓冲；1971 年前黄金为官方固定价，那段分散作用被低估。', source: '定义来源：工作目录 long_history.py 的数据口径说明（1871 起点自动切换）。' },
  { id: 'core', name: '核心—卫星', sub: '无固定比例', weights: null, note: '大部分放在低成本宽基核心，小部分留给自己判断的卫星仓位。', cost: '代价：卫星容易越做越重，最后变成用直觉押注；边界必须事先写死。', source: '通用方法，无统一比例定义，因此不提供一键套用。' },
  { id: 'glide', name: '生命周期滑降', sub: '无固定比例', weights: null, note: '随着期限缩短，逐步降低权益权重、提高稳定资产权重。', cost: '代价：需要长期纪律；中途按情绪改动，就把规则拆掉了。', source: '通用方法（目标日期基金思想），无统一比例定义，因此不提供一键套用。' }
];

export const STRATEGIES = [
  { name: '定投', kind: '执行', rule: '固定周期投入固定金额，不因涨跌改变金额。', why: '把「什么时候买」这个难题拆掉，用时间分散入场点。', fail: '长期单边上涨的行情里，通常落后于一次性投入；需要接受这点。', verify: '在实验室固定权重、换不同起始年运行，看起点对结果的改变有多大。' },
  { name: '定期再平衡', kind: '执行', rule: '每年或每季把各腿拉回目标权重，不看行情。', why: '维持最初设定的风险敞口，避免涨多的资产越涨越占主导。', fail: '交易费、申赎费和税费会累计；高换手的场外基金尤其明显。', verify: '切换「每年一次 / 每季一次 / 不调仓」，对比调仓次数与累计成本。' },
  { name: '阈值再平衡', kind: '执行', rule: '任一腿偏离目标超过设定阈值才调，没越界就不动。', why: '减少没有意义的交易，把操作留给真正偏离的时候。', fail: '震荡行情可能反复触发；阈值设得太窄等于变相高频调仓。', verify: '把偏离阈值从 15% 调到 5%，看调仓次数和成本怎么变。' },
  { name: '核心—卫星', kind: '结构', rule: '先定核心比例并写死，卫星仓位设上限，超过就收回。', why: '让大部分收益来自低成本、可重复的部分，把判断限制在可承受范围。', fail: '卫星赚钱后不断加码，边界失效，组合变成押注。', verify: '在「持仓明细」里把标的按核心/卫星分组，看实际占比是否越界。' },
  { name: '风险平价', kind: '结构', rule: '按风险贡献而非资金比例分配，目标通常是各腿风险贡献接近。', why: '资金各 25% 的组合，风险往往高度集中在股票一腿。', fail: '相关性、利率制度变化会让估算出来的风险贡献失真。', verify: '注意本实验室调的是资金权重，只能观察波动/回撤变化，不能直接验证风险平价。' },
  { name: '买入持有', kind: '执行', rule: '买完不再调仓。', why: '交易摩擦最低，规则最简单。', fail: '权重会随涨跌漂移，几年后的风险敞口可能和当初设想完全不同。', verify: '在实验室选「买入后不调」，观察长期终点权重与目标的差距。' }
];

/* ---------------- 工具 ---------------- */
export function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
export function money(v, d) {
  d = d == null ? 2 : d;
  return '¥' + num(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function signedMoney(v) {
  const n = num(v);
  return (n > 0 ? '+' : n < 0 ? '-' : '') + money(Math.abs(n));
}
export function pct(v, d) {
  d = d == null ? 2 : d;
  const n = num(v);
  return (n > 0 ? '+' : '') + n.toFixed(d) + '%';
}
export function shortMoney(v) {
  const n = num(v);
  if (Math.abs(n) >= 10000) return (n / 10000).toFixed(2) + '万';
  return n.toFixed(0);
}
export function cls(v) { return num(v) > 0 ? 'pos' : num(v) < 0 ? 'neg' : 'flat'; }
export function today() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
export function sum(arr, key) { return arr.reduce((a, b) => a + num(key ? b[key] : b), 0); }

/* ---------------- 状态 ---------------- */
export function emptyState() {
  return {
    demo: false, holdings: [], snapshots: [], trades: [],
    targets: { '权益': 55, '固收': 25, '商品': 10, '现金': 10, '其他': 0 },
    learn: { progress: [], experiments: [] }
  };
}

export function demoState() {
  const holdings = [
    { id: uid(), code: 'DEMO-01', name: '演示标的 A（宽基类）', category: '权益', qty: 1200, cost: 3.82, price: 4.16, note: '虚构样本' },
    { id: uid(), code: 'DEMO-02', name: '演示标的 B（红利类）', category: '权益', qty: 800, cost: 5.40, price: 5.12, note: '虚构样本' },
    { id: uid(), code: 'DEMO-03', name: '演示标的 C（债券类）', category: '固收', qty: 2000, cost: 1.98, price: 2.03, note: '虚构样本' },
    { id: uid(), code: 'DEMO-04', name: '演示标的 D（黄金类）', category: '商品', qty: 300, cost: 7.10, price: 8.05, note: '虚构样本' },
    { id: uid(), code: 'DEMO-05', name: '演示现金余额', category: '现金', qty: 1, cost: 12000, price: 12000, note: '虚构样本' }
  ];
  const total = holdings.reduce((a, h) => a + h.qty * h.price, 0);
  const cost = holdings.reduce((a, h) => a + h.qty * h.cost, 0);
  const dates = ['2026-08-23', '2026-08-30', '2026-09-06', '2026-09-13', '2026-09-20', '2026-09-27',
    '2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15'];
  const ratios = [0.912, 0.921, 0.909, 0.934, 0.948, 0.941, 0.956, 0.968, 0.961, 0.979, 0.987, 0.994, 1];
  const snapshots = dates.map((d, i) => ({
    id: uid(), date: d, value: Math.round(total * ratios[i] * 100) / 100, cost: Math.round(cost * 100) / 100
  }));
  const trades = [
    { id: uid(), date: '2026-09-13', type: '买入', name: '演示标的 A（宽基类）', qty: 300, price: 3.95, note: '虚构样本' },
    { id: uid(), date: '2026-10-11', type: '买入', name: '演示标的 D（黄金类）', qty: 100, price: 7.40, note: '虚构样本' },
    { id: uid(), date: '2026-11-01', type: '卖出', name: '演示标的 B（红利类）', qty: 200, price: 5.20, note: '虚构样本' }
  ];
  return {
    demo: true, holdings, snapshots, trades,
    targets: { '权益': 55, '固收': 25, '商品': 10, '现金': 10, '其他': 0 },
    learn: { progress: [], experiments: [] }
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || !Array.isArray(d.holdings)) return null;
    d.holdings = d.holdings || [];
    d.snapshots = Array.isArray(d.snapshots) ? d.snapshots : [];
    d.trades = Array.isArray(d.trades) ? d.trades : [];
    d.targets = d.targets || emptyState().targets;
    d.learn = d.learn || { progress: [], experiments: [] };
    d.learn.progress = Array.isArray(d.learn.progress) ? d.learn.progress : [];
    d.learn.experiments = Array.isArray(d.learn.experiments) ? d.learn.experiments : [];
    return d;
  } catch (e) { return null; }
}

export function saveState(state) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); return true; }
  catch (e) { return false; }
}

/* ---------------- 计算 ---------------- */
export function calc(state) {
  const holdings = state.holdings.map((h) => {
    const qty = num(h.qty), cost = num(h.cost), price = num(h.price);
    const value = qty * price, costVal = qty * cost, pnl = value - costVal;
    return {
      id: h.id, code: h.code || '', name: h.name || '未命名', category: h.category || '其他',
      qty, cost, price, note: h.note || '',
      value, costVal, pnl, rate: costVal ? pnl / costVal * 100 : 0
    };
  });
  const totalValue = sum(holdings, 'value');
  const totalCost = sum(holdings, 'costVal');
  const pnl = totalValue - totalCost;

  const catMap = {};
  CATEGORIES.forEach((c) => { catMap[c] = { name: c, value: 0, cost: 0, pnl: 0, count: 0 }; });
  holdings.forEach((h) => {
    const k = catMap[h.category] ? h.category : '其他';
    catMap[k].value += h.value;
    catMap[k].cost += h.costVal;
    catMap[k].pnl += h.pnl;
    catMap[k].count += 1;
  });
  const byCat = CATEGORIES.map((c) => catMap[c]);
  const tSum = sum(CATEGORIES.map((c) => num(state.targets[c])));
  byCat.forEach((c, i) => {
    c.color = PALETTE[i % PALETTE.length];
    c.actualPct = totalValue ? c.value / totalValue * 100 : 0;
    c.targetPct = tSum ? num(state.targets[c.name]) / tSum * 100 : 0;
    c.dev = c.actualPct - c.targetPct;
  });

  const snaps = state.snapshots.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  snaps.forEach((s, i) => {
    s.value = num(s.value);
    s.cost = num(s.cost);
    s.diff = i > 0 ? s.value - snaps[i - 1].value : null;
  });
  const last = snaps.length ? snaps[snaps.length - 1] : null;
  return {
    holdings, byCat, snaps, trades: state.trades.slice(),
    totalValue, totalCost, pnl,
    rate: totalCost ? pnl / totalCost * 100 : 0,
    lastSnap: last, lastDiff: last ? last.diff : null,
    targetSum: tSum
  };
}

/* ---------------- 课堂回测引擎 ---------------- */
export function simulate(rows, target, mode, band, fee) {
  const n = rows.length, k = target.length;
  const capital = 100000;
  let value = capital, w = target.slice();
  const values = [];
  let rebalances = 0, totalCost = 0, j;

  for (let t = 0; t < n; t++) {
    if (t > 0) {
      const rets = [];
      for (j = 0; j < k; j++) rets[j] = rows[t][j + 1] / rows[t - 1][j + 1] - 1;
      let gross = 0;
      for (j = 0; j < k; j++) gross += w[j] * rets[j];
      if (!(gross > -1)) return null;
      for (j = 0; j < k; j++) w[j] = w[j] * (1 + rets[j]) / (1 + gross);
      value *= (1 + gross);
    }
    values.push({ date: rows[t][0], value });

    let hit = false;
    const month = parseInt(rows[t][0].slice(5, 7), 10);
    if (t > 0 && mode === 'annual' && month === 1) hit = true;
    if (t > 0 && mode === 'quarterly' && (month === 1 || month === 4 || month === 7 || month === 10)) hit = true;
    if (t > 0 && mode === 'band') {
      for (j = 0; j < k; j++) {
        if (Math.abs(w[j] - target[j]) > band) { hit = true; break; }
      }
    }
    if (!hit) continue;

    let stepCost = 0;
    for (j = 0; j < k; j++) stepCost += value * Math.abs(target[j] - w[j]) * fee;
    value -= stepCost;
    totalCost += stepCost;
    values[values.length - 1].value = value;
    w = target.slice();
    rebalances++;
  }
  return { values, rebalances, cost: totalCost, capital };
}

export function computeMetrics(sim) {
  const values = sim.values, rets = [];
  let i;
  for (i = 1; i < values.length; i++) rets.push(values[i].value / values[i - 1].value - 1);
  const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  let variance = 0;
  for (i = 0; i < rets.length; i++) variance += (rets[i] - mean) * (rets[i] - mean);
  variance = rets.length > 1 ? variance / (rets.length - 1) : 0;
  const vol = Math.sqrt(variance) * Math.sqrt(12);
  const sharpe = vol > 0 ? mean * 12 / vol : 0;

  let peak = -Infinity, peakDate = '', mdd = 0, ddStart = '', ddEnd = '';
  values.forEach((p) => {
    if (p.value > peak) { peak = p.value; peakDate = p.date; }
    const dd = p.value / peak - 1;
    if (dd < mdd) { mdd = dd; ddStart = peakDate; ddEnd = p.date; }
  });

  const first = new Date(values[0].date + '-01').getTime();
  const last = new Date(values[values.length - 1].date + '-01').getTime();
  const years = (last - first) / 86400000 / 365.25;
  const totalReturn = sim.values[sim.values.length - 1].value / sim.capital - 1;
  const cagr = years > 0 ? Math.pow(1 + totalReturn, 1 / years) - 1 : 0;

  const byYear = [];
  values.forEach((p) => {
    const y = p.date.slice(0, 4);
    if (!byYear.length || byYear[byYear.length - 1].year !== y) byYear.push({ year: y, last: p.value });
    else byYear[byYear.length - 1].last = p.value;
  });
  const yearly = [];
  const prev = sim.capital;
  byYear.forEach((b, idx) => {
    const base = idx === 0 ? prev : byYear[idx - 1].last;
    yearly.push({ year: b.year, ret: b.last / base - 1, partial: idx === 0 });
  });

  return {
    cagr, vol, mdd, sharpe, totalReturn, years, monthly: rets.length, yearly,
    ddStart, ddEnd, nreb: sim.rebalances,
    cost: sim.cost, costRatio: sim.cost / sim.capital,
    start: values[0].date, end: values[values.length - 1].date,
    finalValue: values[values.length - 1].value
  };
}

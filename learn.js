/* 投资课堂 · 学习进度与回测实验台
 * 全部计算基于 backtest-data.js 内的历史月度序列，页面不硬编码任何收益数字。
 * 口径与 permanent_portfolio.py / long_history.py 对齐：月频、总回报、按权重漂移、调仓扣双边费用。
 */
(function () {
  'use strict';

  var PD = window.PD;
  var DATA = window.PP_DATA;
  if (!PD || !DATA) return;

  var CATS = ['权益', '固收', '商品', '现金', '其他'];
  var CAT_COLOR = { '权益': '#1c4e80', '固收': '#4aa88a', '商品': '#d6a34c', '现金': '#7d8fa8', '其他': '#9a73ae' };
  var ASSET_COLOR = { '股票': '#1c4e80', '长期国债': '#4aa88a', '黄金': '#d6a34c', '现金': '#7d8fa8' };
  var DATA_LABEL = { four: '1926 四资产', three: '1871 三资产变体' };
  var MODE_LABEL = { annual: '每年调仓', quarterly: '每季调仓', band: '越界即调', none: '不调仓' };

  var CHECKPOINTS = [
    {
      id: 'cp1', title: '四种环境，各一条腿',
      question: '不看上面的图，说出繁荣、衰退、通胀、通缩分别对应哪条腿，以及每条腿的代价。',
      criteria: '判据：能说出资产名和一句代价，不需要背比例以外的细节。'
    },
    {
      id: 'cp2', title: '再平衡到底做了什么',
      question: '在实验里把「每年一次」换成「不调仓」，看净值和波动怎么变。',
      criteria: '判据：能用「偏离目标就拉回」解释差异，而不是说「高抛低吸所以更赚」。', lab: true
    },
    {
      id: 'cp3', title: '起点决定结论',
      question: '用两个数据集各跑一次等权，比较年化收益和最大回撤。',
      criteria: '判据：能解释为什么 1871 和 1926 的结果不能直接比优劣。', lab: true
    },
    {
      id: 'cp4', title: '成本会吃掉差异',
      question: '固定一组参数，把单边费率从 0 调到 0.3%，观察不同再平衡方式掉多少。',
      criteria: '判据：能说明为什么调仓越频繁，回测与实盘的差距越要留意。', lab: true
    },
    {
      id: 'cp5', title: '资金权重不是风险权重',
      question: '把股票权重从 25% 逐步提到 60%，看波动率和最大回撤的变化。',
      criteria: '判据：能解释为什么四分之一股票资金贡献了远超四分之一的风险。', lab: true
    },
    {
      id: 'cp6', title: '对照自己的组合',
      question: '到「资产配置」找出实际占比与目标偏离最大的一项，说清它来自哪笔持仓。',
      criteria: '判据：能指出一个具体偏差及其来源，不泛泛说「我配置不太对」。', goto: 'allocation'
    }
  ];

  var COMBOS = [
    {
      id: 'permanent', name: '永久投资组合', sub: '25 / 25 / 25 / 25',
      weights: { '权益': 25, '固收': 25, '商品': 25, '现金': 25 },
      note: '四种宏观环境各留一条腿，不预测下一次是哪一种。',
      cost: '代价：单一环境里总有三条腿拖后腿；股票长牛里明显落后纯权益；黄金没有现金流。',
      source: '定义来源：Harry Browne《Fail-Safe Investing》。再平衡边界来自工作目录回测脚本的建模约定，不是书中的硬性数值。'
    },
    {
      id: 'allweather', name: '全天候（风险平价思想）', sub: '30 / 40 / 15 / 15',
      weights: { '权益': 30, '固收': 40, '商品': 30 },
      note: '典型定义为股票 30%、债券 40%、黄金 15%、商品 15%；追求风险贡献均衡，而不是资金均分。本工具只有五类资产，把黄金与商品合并进「商品」。',
      cost: '代价：债券久期与杠杆敏感，利率快速上行时压力集中；资金权重不等于风险权重。',
      source: '定义来源：公开方法论归纳，属非一手来源，需核实原文。合并口径为本工具的限制。'
    },
    {
      id: 'sixtyforty', name: '60 / 40', sub: '60 / 40',
      weights: { '权益': 60, '固收': 40 },
      note: '股票与债券在历史上常常不同向，用两条腿获得最简分散。',
      cost: '代价：权益集中度仍然高；股债同向下跌的时期，分散效果失效。',
      source: '定义来源：行业通用惯例，无单一提出者；比例是惯例值，不是本工具测算结果。'
    },
    {
      id: 'threeasset', name: '三资产变体', sub: '1/3 × 3',
      weights: { '权益': 33, '固收': 33, '商品': 33, '现金': 0 },
      note: '股票、长期国债、黄金各三分之一。这是现金序列缺失时的研究变体，不是标准的四腿永久组合。',
      cost: '代价：没有现金缓冲；1971 年前黄金为官方固定价，那段分散作用被低估。',
      source: '定义来源：工作目录 long_history.py 的数据口径说明（1871 起点自动切换）。'
    },
    {
      id: 'core', name: '核心—卫星', sub: '无固定比例',
      weights: null,
      note: '大部分放在低成本宽基核心，小部分留给自己判断的卫星仓位。',
      cost: '代价：卫星容易越做越重，最后变成用直觉押注；边界必须事先写死。',
      source: '通用方法，无统一比例定义，因此不提供一键套用。'
    },
    {
      id: 'glide', name: '生命周期滑降', sub: '无固定比例',
      weights: null,
      note: '随着期限缩短，逐步降低权益权重、提高稳定资产权重。',
      cost: '代价：需要长期纪律；中途按情绪改动，就把规则拆掉了。',
      source: '通用方法（目标日期基金思想），无统一比例定义，因此不提供一键套用。'
    }
  ];

  var STRATEGIES = [
    {
      name: '定投', kind: '执行',
      rule: '固定周期投入固定金额，不因涨跌改变金额。',
      why: '把「什么时候买」这个难题拆掉，用时间分散入场点。',
      fail: '长期单边上涨的行情里，通常落后于一次性投入；需要接受这点。',
      verify: '在实验室固定权重、换不同起始年运行，看起点对结果的改变有多大。'
    },
    {
      name: '定期再平衡', kind: '执行',
      rule: '每年或每季把各腿拉回目标权重，不看行情。',
      why: '维持最初设定的风险敞口，避免涨多的资产越涨越占主导。',
      fail: '交易费、申赎费和税费会累计；高换手的场外基金尤其明显。',
      verify: '切换「每年一次 / 每季一次 / 不调仓」，对比调仓次数与累计成本。'
    },
    {
      name: '阈值再平衡', kind: '执行',
      rule: '任一腿偏离目标超过设定阈值才调，没越界就不动。',
      why: '减少没有意义的交易，把操作留给真正偏离的时候。',
      fail: '震荡行情可能反复触发；阈值设得太窄等于变相高频调仓。',
      verify: '把偏离阈值从 15% 调到 5%，看调仓次数和成本怎么变。'
    },
    {
      name: '核心—卫星', kind: '结构',
      rule: '先定核心比例并写死，卫星仓位设上限，超过就收回。',
      why: '让大部分收益来自低成本、可重复的部分，把判断限制在可承受范围。',
      fail: '卫星赚钱后不断加码，边界失效，组合变成押注。',
      verify: '在「持仓明细」里把标的按核心/卫星分组，看实际占比是否越界。'
    },
    {
      name: '风险平价', kind: '结构',
      rule: '按风险贡献而非资金比例分配，目标通常是各腿风险贡献接近。',
      why: '资金各 25% 的组合，风险往往高度集中在股票一腿。',
      fail: '相关性、利率制度变化会让估算出来的风险贡献失真。',
      verify: '注意本实验室调的是资金权重，只能观察波动/回撤变化，不能直接验证风险平价。'
    },
    {
      name: '买入持有', kind: '执行',
      rule: '买完不再调仓。',
      why: '交易摩擦最低，规则最简单。',
      fail: '权重会随涨跌漂移，几年后的风险敞口可能和当初设想完全不同。',
      verify: '在实验室选「买入后不调」，观察长期终点权重与目标的差距。'
    }
  ];

  var lab = { last: null };

  function $(id) { return document.getElementById(id); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function esc(s) { return PD.esc(s); }
  function pct(v, d) {
    d = d == null ? 2 : d;
    var n = num(v);
    return (n > 0 ? '+' : '') + (n * 100).toFixed(d) + '%';
  }
  function learn() {
    var s = PD.getState();
    if (!s.learn) s.learn = { progress: [], experiments: [] };
    if (!Array.isArray(s.learn.progress)) s.learn.progress = [];
    if (!Array.isArray(s.learn.experiments)) s.learn.experiments = [];
    return s.learn;
  }
  function persist() { PD.save(); }
  function colorFor(name) { return ASSET_COLOR[name] || '#7d8fa8'; }

  /* ---------------- 记分牌 ---------------- */
  function renderCheckpoints() {
    var done = learn().progress;
    $('learn-score').textContent = done.length + ' / ' + CHECKPOINTS.length + ' 已验证';
    $('learn-progress').style.width = (done.length / CHECKPOINTS.length * 100).toFixed(1) + '%';
    $('learn-checkpoints').innerHTML = CHECKPOINTS.map(function (c, i) {
      var isDone = done.indexOf(c.id) >= 0;
      var extra = c.lab
        ? '<button class="link-btn" data-labfocus="1">去实验室</button>'
        : (c.goto ? '<button class="link-btn" data-goto="' + c.goto + '">去对照</button>' : '');
      return '<div class="checkpoint' + (isDone ? ' done' : '') + '">' +
        '<div class="checkpoint-top"><span class="checkpoint-no">关卡 ' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="checkpoint-flag">' + (isDone ? '已验证' : '未验证') + '</span></div>' +
        '<div class="checkpoint-title">' + esc(c.title) + '</div>' +
        '<div class="checkpoint-question">' + esc(c.question) + '</div>' +
        '<div class="checkpoint-criteria">' + esc(c.criteria) + '</div>' +
        '<div class="checkpoint-foot"><button class="btn btn-ghost btn-sm" data-cp="' + c.id + '">' +
        (isDone ? '取消标记' : '标记已验证') + '</button>' + extra + '</div></div>';
    }).join('');
  }

  /* ---------------- 组合图鉴 ---------------- */
  function comboBar(weights) {
    var total = 0;
    var i;
    for (i = 0; i < CATS.length; i++) total += num(weights[CATS[i]]);
    if (!total) return '';
    var segs = '', legend = [];
    for (i = 0; i < CATS.length; i++) {
      var c = CATS[i], w = num(weights[c]);
      if (w <= 0) continue;
      var p = w / total * 100;
      segs += '<div class="combo-seg" style="width:' + p.toFixed(2) + '%;background:' + CAT_COLOR[c] +
        '" title="' + esc(c) + ' ' + p.toFixed(1) + '%"></div>';
      legend.push(c + ' ' + p.toFixed(0) + '%');
    }
    return '<div class="combo-bar">' + segs + '</div><div class="combo-legend">' + esc(legend.join(' · ')) + '</div>';
  }

  function renderCombos() {
    $('portfolio-gallery').innerHTML = COMBOS.map(function (c) {
      var foot = c.weights
        ? '<div class="combo-foot"><button class="btn btn-ghost btn-sm" data-apply-combo="' + c.id + '">套用到目标配置</button></div>'
        : '<div class="combo-foot"><span class="sub-cell">仅作说明，无固定比例</span></div>';
      return '<div class="combo-card"><div class="combo-head"><span class="combo-title">' + esc(c.name) +
        '</span><span class="combo-sub">' + esc(c.sub) + '</span></div>' +
        comboBar(c.weights || {}) +
        '<div class="combo-note">' + esc(c.note) + '</div>' +
        '<div class="combo-cost">' + esc(c.cost) + '</div>' +
        '<div class="combo-source">' + esc(c.source) + '</div>' + foot + '</div>';
    }).join('');
  }

  function renderStrategies() {
    $('strategy-gallery').innerHTML = STRATEGIES.map(function (s) {
      return '<div class="strategy-card"><div class="combo-head"><span class="combo-title">' + esc(s.name) +
        '</span><span class="combo-sub">' + esc(s.kind) + '</span></div>' +
        '<div class="strategy-row"><b>规则</b><span>' + esc(s.rule) + '</span></div>' +
        '<div class="strategy-row"><b>为什么</b><span>' + esc(s.why) + '</span></div>' +
        '<div class="strategy-row"><b>失效条件</b><span>' + esc(s.fail) + '</span></div>' +
        '<div class="strategy-row"><b>怎么验证</b><span>' + esc(s.verify) + '</span></div>' +
        '<div class="strategy-foot"><button class="link-btn" data-labfocus="1">去实验室验证</button></div></div>';
    }).join('');
  }

  /* ---------------- 回测引擎 ---------------- */
  function fillSelect(id, values, selected) {
    $(id).innerHTML = values.map(function (v) {
      return '<option value="' + v + '"' + (String(v) === String(selected) ? ' selected' : '') + '>' + v + '</option>';
    }).join('');
  }

  function populateYears() {
    var ds = DATA[$('lab-dataset').value];
    var years = [];
    for (var i = 0; i < ds.rows.length; i++) {
      var y = parseInt(ds.rows[i][0].slice(0, 4), 10);
      if (years.indexOf(y) < 0) years.push(y);
    }
    var min = Math.min.apply(null, years), max = Math.max.apply(null, years);
    fillSelect('lab-start', years, min);
    fillSelect('lab-end', years, max);
  }

  function renderWeights() {
    var ds = DATA[$('lab-dataset').value];
    $('lab-weights').innerHTML = ds.cols.map(function (c) {
      return '<div class="weight-item"><label><span class="weight-dot" style="background:' + colorFor(c) + '"></span>' +
        esc(c) + '</label><input class="input" type="number" min="0" step="1" value="25" data-weight="' + esc(c) + '"></div>';
    }).join('');
  }

  function readWeights() {
    var inputs = $('lab-weights').querySelectorAll('input[data-weight]');
    var arr = [];
    for (var i = 0; i < inputs.length; i++) arr.push(Math.max(0, num(inputs[i].value)));
    if (!arr.length) arr = [1, 1, 1, 1];
    var total = arr.reduce(function (a, b) { return a + b; }, 0);
    if (total <= 0) arr = arr.map(function () { return 1; }), total = arr.length;
    return arr.map(function (x) { return x / total; });
  }

  function simulate(rows, target, mode, band, fee) {
    var n = rows.length, k = target.length;
    var capital = 100000, value = capital, w = target.slice();
    var values = [], rebalances = 0, totalCost = 0, j;

    for (var t = 0; t < n; t++) {
      if (t > 0) {
        var rets = [];
        for (j = 0; j < k; j++) rets[j] = rows[t][j + 1] / rows[t - 1][j + 1] - 1;
        var gross = 0;
        for (j = 0; j < k; j++) gross += w[j] * rets[j];
        if (!(gross > -1)) return null;
        for (j = 0; j < k; j++) w[j] = w[j] * (1 + rets[j]) / (1 + gross);
        value *= (1 + gross);
      }
      values.push({ date: rows[t][0], value: value });

      var hit = false;
      var month = parseInt(rows[t][0].slice(5, 7), 10);
      if (t > 0 && mode === 'annual' && month === 1) hit = true;
      if (t > 0 && mode === 'quarterly' && (month === 1 || month === 4 || month === 7 || month === 10)) hit = true;
      if (t > 0 && mode === 'band') {
        for (j = 0; j < k; j++) {
          if (Math.abs(w[j] - target[j]) > band) { hit = true; break; }
        }
      }
      if (!hit) continue;

      var stepCost = 0;
      for (j = 0; j < k; j++) stepCost += value * Math.abs(target[j] - w[j]) * fee;
      value -= stepCost;
      totalCost += stepCost;
      values[values.length - 1].value = value;
      w = target.slice();
      rebalances++;
    }
    return { values: values, rebalances: rebalances, cost: totalCost, capital: capital };
  }

  function computeMetrics(sim) {
    var values = sim.values, rets = [], i;
    for (i = 1; i < values.length; i++) rets.push(values[i].value / values[i - 1].value - 1);
    var mean = rets.length ? rets.reduce(function (a, b) { return a + b; }, 0) / rets.length : 0;
    var variance = 0;
    for (i = 0; i < rets.length; i++) variance += (rets[i] - mean) * (rets[i] - mean);
    variance = rets.length > 1 ? variance / (rets.length - 1) : 0;
    var vol = Math.sqrt(variance) * Math.sqrt(12);
    var sharpe = vol > 0 ? mean * 12 / vol : 0;

    var peak = -Infinity, peakDate = '', mdd = 0, ddStart = '', ddEnd = '';
    values.forEach(function (p) {
      if (p.value > peak) { peak = p.value; peakDate = p.date; }
      var dd = p.value / peak - 1;
      if (dd < mdd) { mdd = dd; ddStart = peakDate; ddEnd = p.date; }
    });

    var first = new Date(values[0].date + '-01').getTime();
    var last = new Date(values[values.length - 1].date + '-01').getTime();
    var years = (last - first) / 86400000 / 365.25;
    var totalReturn = sim.values[sim.values.length - 1].value / sim.capital - 1;
    var cagr = years > 0 ? Math.pow(1 + totalReturn, 1 / years) - 1 : 0;

    var byYear = [];
    values.forEach(function (p) {
      var y = p.date.slice(0, 4);
      if (!byYear.length || byYear[byYear.length - 1].year !== y) byYear.push({ year: y, last: p.value });
      else byYear[byYear.length - 1].last = p.value;
    });
    var yearly = [];
    var prev = sim.capital;
    byYear.forEach(function (b, idx) {
      // 首个年份用起始资金作基准，保留起始年的部分收益；
      // 若从 i=1 起会漏掉首年，导致分年收益连乘对不上总收益。
      var base = idx === 0 ? prev : byYear[idx - 1].last;
      yearly.push({ year: b.year, ret: b.last / base - 1, partial: idx === 0 });
    });

    return {
      cagr: cagr, vol: vol, mdd: mdd, sharpe: sharpe, totalReturn: totalReturn,
      years: years, monthly: rets.length, yearly: yearly,
      ddStart: ddStart, ddEnd: ddEnd, nreb: sim.rebalances,
      cost: sim.cost, costRatio: sim.cost / sim.capital,
      start: values[0].date, end: values[values.length - 1].date,
      finalValue: values[values.length - 1].value
    };
  }

  function drawLabChart(values, capital) {
    var W = 760, H = 240, L = 62, R = 18, T = 18, B = 32;
    var vals = values.map(function (p) { return p.value; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var pad = ((hi - lo) || Math.max(hi * 0.02, 1)) * 0.15;
    lo -= pad; hi += pad;
    var span = hi - lo;
    var x = function (i) { return L + (W - L - R) * (i / (values.length - 1)); };
    var y = function (v) { return T + (H - T - B) * (1 - (v - lo) / span); };
    var grid = '';
    for (var g = 0; g <= 4; g++) {
      var gv = lo + span * g / 4, gy = y(gv);
      grid += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="#e9edf3"/>' +
        '<text x="' + (L - 9) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="#8a96a6">' +
        (gv / 10000).toFixed(1) + '万</text>';
    }
    var pts = values.map(function (p, i) { return x(i).toFixed(1) + ',' + y(p.value).toFixed(1); });
    var line = 'M' + pts.join(' L');
    var area = line + ' L' + x(values.length - 1).toFixed(1) + ',' + (H - B) + ' L' + L + ',' + (H - B) + ' Z';
    var step = Math.max(1, Math.ceil((values.length - 1) / 4));
    var labels = [];
    for (var i = 0; i < values.length; i += step) labels.push(i);
    if (labels[labels.length - 1] !== values.length - 1) labels.push(values.length - 1);
    var xaxis = labels.map(function (idx) {
      return '<text x="' + x(idx).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="10.5" fill="#8a96a6">' +
        esc(values[idx].date) + '</text>';
    }).join('');
    var baseline = '';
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
  }

  function renderYearly(yearly) {
    if (!yearly.length) { $('lab-yearly').innerHTML = '<div class="empty">区间不足两年，没有完整年度收益</div>'; return; }
    var maxAbs = Math.max.apply(null, yearly.map(function (y) { return Math.abs(y.ret); }).concat([0.01]));
    var rows = yearly.map(function (y) {
      var w = Math.abs(y.ret) / maxAbs * 50;
      var style = y.ret >= 0
        ? 'left:50%;width:' + w.toFixed(2) + '%;background:var(--up)'
        : 'right:50%;width:' + w.toFixed(2) + '%;background:var(--down)';
      return '<div class="year-row"><span class="year-label">' + y.year + '</span>' +
        '<span class="year-track"><span class="year-fill" style="' + style + '"></span></span>' +
        '<span class="year-value ' + PD.cls(y.ret) + '">' + pct(y.ret, 1) + '</span></div>';
    }).join('');
    $('lab-yearly').innerHTML = '<div class="card-sub" style="margin-bottom:8px">年度收益 · 红涨绿跌</div>' + rows;
  }

  function renderResults(cfg, m) {
    var cards = [
      { label: '年化收益率', value: pct(m.cagr), hint: m.start + ' 至 ' + m.end, cls: PD.cls(m.cagr) },
      { label: '年化波动率', value: pct(m.vol, 1), hint: '月频数据按根号 12 年化' },
      { label: '最大回撤', value: pct(m.mdd, 1), hint: m.ddStart + ' 至 ' + m.ddEnd, cls: 'neg' },
      { label: '夏普比率', value: m.sharpe.toFixed(2), hint: '无风险利率按 0 计算' },
      { label: '调仓次数', value: String(m.nreb), hint: MODE_LABEL[cfg.mode] },
      { label: '累计调仓成本', value: pct(m.costRatio, 2), hint: '占初始资金，不含管理费与税' }
    ];
    $('lab-metrics').innerHTML = cards.map(function (c) {
      return '<div class="metric"><div class="metric-label">' + c.label + '</div>' +
        '<div class="metric-value ' + (c.cls || '') + '">' + c.value + '</div>' +
        '<div class="metric-hint">' + esc(c.hint) + '</div></div>';
    }).join('');

    $('lab-chart').innerHTML = drawLabChart(lab.last.values, lab.last.capital);
    renderYearly(m.yearly);

    var notes = [
      '本次区间 ' + m.start + ' 至 ' + m.end + '，共 ' + m.monthly + ' 个月，约 ' + m.years.toFixed(1) + ' 年。',
      '累计涨幅 ' + pct(m.totalReturn, 1) + '；期末净值 ' + PD.money(m.finalValue, 0) + '（起始资金 ' + PD.money(lab.last.capital, 0) + '，只用于展示）。',
      '最大回撤发生在 ' + m.ddStart + ' 到 ' + m.ddEnd + '，这是路径里最难熬的一段，不是亏损概率。',
      '调仓 ' + m.nreb + ' 次，累计成本为初始资金的 ' + pct(m.costRatio, 2) +
      '；长区间里资产规模变大，成本会跟着累积，这不是每年扣掉的百分点。费率设为 0 时得到的是理论上限。',
      '数据末端为 ' + m.end + '，之后没有数据，也不做外推；历史结果不代表未来收益。'
    ];
    $('lab-note').innerHTML = '<div class="card-sub" style="margin-bottom:8px">观察点 · 只描述算出来的事实</div>' +
      '<div class="lab-note-list">' + notes.map(function (t) { return '<div>' + esc(t) + '</div>'; }).join('') + '</div>';
  }

  function runLab() {
    var ds = DATA[$('lab-dataset').value];
    var start = parseInt($('lab-start').value, 10);
    var end = parseInt($('lab-end').value, 10);
    if (start > end) { var tmp = start; start = end; end = tmp; }
    var rows = ds.rows.filter(function (r) {
      var y = parseInt(r[0].slice(0, 4), 10);
      return y >= start && y <= end;
    });
    if (rows.length < 3) {
      $('lab-metrics').innerHTML = '<div class="empty">区间太短，至少需要 3 个月的数据</div>';
      return;
    }
    var cfg = {
      dataset: $('lab-dataset').value,
      mode: $('lab-rebalance').value,
      band: num($('lab-band').value),
      fee: num($('lab-fee').value),
      start: start, end: end,
      weights: readWeights()
    };
    var sim = simulate(rows, cfg.weights, cfg.mode, cfg.band, cfg.fee);
    if (!sim) { $('lab-metrics').innerHTML = '<div class="empty">这组参数无法完成计算</div>'; return; }
    var m = computeMetrics(sim);
    lab.last = { cfg: cfg, values: sim.values, capital: sim.capital, metrics: m };
    renderResults(cfg, m);
  }

  /* ---------------- 实验记录 ---------------- */
  function renderRecords() {
    var recs = learn().experiments;
    if (!recs.length) {
      $('lab-records').innerHTML = '<div class="empty"><strong>还没有保存过实验</strong>改一组参数、运行、点「保存这次实验」，差异就留下来了。</div>';
      return;
    }
    $('lab-records').innerHTML = recs.slice(0, 8).map(function (r) {
      var w = (r.weights || []).map(function (x) { return (x * 100).toFixed(0) + '%'; }).join(' / ');
      return '<div class="lab-record"><div class="lab-record-head">' +
        '<span><strong>' + esc(DATA_LABEL[r.dataset] || r.dataset) + '</strong> · ' + esc(r.start) + '–' + esc(r.end) +
        ' · ' + esc(MODE_LABEL[r.mode] || r.mode) + '</span>' +
        '<span class="num">年化 <b class="' + PD.cls(r.cagr) + '">' + pct(r.cagr) + '</b></span></div>' +
        '<div class="lab-record-body">权重 ' + esc(w) + ' · 波动 ' + pct(r.vol, 1) + ' · 最大回撤 ' + pct(r.mdd, 1) +
        ' · 夏普 ' + num(r.sharpe).toFixed(2) + ' · 调仓 ' + r.nreb + ' 次 · 成本 ' + pct(r.costRatio, 2) +
        '<br>保存于 ' + esc(String(r.at || '').slice(0, 10)) + '　<button class="link-btn danger" data-del-exp="' + esc(r.id) + '">删除</button></div></div>';
    }).join('');
  }

  function saveExperiment() {
    if (!lab.last) { PD.toast('先运行一次实验'); return; }
    var r = lab.last;
    var rec = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at: new Date().toISOString(),
      dataset: r.cfg.dataset, mode: r.cfg.mode, fee: r.cfg.fee, band: r.cfg.band,
      start: r.cfg.start, end: r.cfg.end, weights: r.cfg.weights.slice(),
      cagr: r.metrics.cagr, vol: r.metrics.vol, mdd: r.metrics.mdd,
      sharpe: r.metrics.sharpe, nreb: r.metrics.nreb, costRatio: r.metrics.costRatio
    };
    var list = learn().experiments;
    list.unshift(rec);
    if (list.length > 20) list.length = 20;
    persist(); renderRecords(); PD.toast('实验已保存');
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    document.addEventListener('click', function (e) {
      var cp = e.target.closest('[data-cp]');
      if (cp) {
        var id = cp.getAttribute('data-cp'), list = learn().progress, at = list.indexOf(id);
        if (at >= 0) list.splice(at, 1); else list.push(id);
        persist(); renderCheckpoints();
        return;
      }
      var ab = e.target.closest('[data-apply-combo]');
      if (ab) {
        var combo = null;
        for (var i = 0; i < COMBOS.length; i++) if (COMBOS[i].id === ab.getAttribute('data-apply-combo')) combo = COMBOS[i];
        if (!combo || !combo.weights) return;
        if (!window.confirm('把「' + combo.name + '」的比例写入目标配置？只会覆盖目标，不会改动持仓。')) return;
        var s = PD.getState();
        for (var j = 0; j < CATS.length; j++) s.targets[CATS[j]] = num(combo.weights[CATS[j]]);
        persist(); PD.renderAll(); PD.setView('allocation'); PD.toast('目标配置已套用');
        return;
      }
      var lf = e.target.closest('[data-labfocus]');
      if (lf) {
        var target = $('lab-run');
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      var de = e.target.closest('[data-del-exp]');
      if (de) {
        if (!window.confirm('删除这条保存的实验记录？')) return;
        var expId = de.getAttribute('data-del-exp');
        var prevExp = learn().experiments.slice();
        learn().experiments = learn().experiments.filter(function (x) { return x.id !== expId; });
        persist(); renderRecords();
        PD.toast('实验已删除', null, { label: '撤销', fn: function () { learn().experiments = prevExp; persist(); renderRecords(); PD.toast('已撤销删除'); } });
      }
    });

    $('lab-dataset').addEventListener('change', function () { populateYears(); renderWeights(); runLab(); });
    $('lab-start').addEventListener('change', runLab);
    $('lab-end').addEventListener('change', runLab);
    $('lab-rebalance').addEventListener('change', runLab);
    $('lab-band').addEventListener('change', runLab);
    $('lab-fee').addEventListener('change', runLab);
    $('lab-run').addEventListener('click', runLab);
    $('lab-save').addEventListener('click', saveExperiment);
    $('lab-equal').addEventListener('click', function () { renderWeights(); runLab(); });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    renderCheckpoints();
    renderCombos();
    renderStrategies();
    populateYears();
    renderWeights();
    renderRecords();
    bind();
    runLab();
    window.PD_Learn = {
      refresh: function () {
        renderCheckpoints(); renderCombos(); renderStrategies(); renderRecords();
      }
    };
  }
  init();
})();

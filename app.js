/* 投资工作台 Portfolio Desk
 * 纯本地静态工具：数据存于 localStorage，不接入任何行情接口。
 * 演示样本为明确标注的虚构数据，不代表真实证券或真实行情。
 */
(function () {
  'use strict';

  var STORE_KEY = 'portfolioDesk.v1';
  var CATEGORIES = ['权益', '固收', '商品', '现金', '其他'];
  var PALETTE = ['#1c4e80', '#2b8ca8', '#4aa88a', '#d6a34c', '#9a73ae', '#cf6f62', '#7d8fa8', '#8a9a5b'];

  var PAGE_META = {
    overview: ['总览', '一眼看清仓位、盈亏和配置偏差'],
    learn: ['投资课堂', '原理、组合、策略，以及一个能自己动手的回测实验台'],
    holdings: ['持仓明细', '价格由你手动维护，口径写清楚比数字好看重要'],
    allocation: ['资产配置', '实际占比与目标占比放在一起看'],
    records: ['记录与流水', '历史点只记录、不推算、不补齐'],
    settings: ['数据与设置', '数据只留在这台设备，随时可导出备份']
  };

  var state = null;
  var ui = { view: 'overview', equityMode: 'chart', search: '', sortKey: 'value', sortDir: 'desc' };

  /* ---------------- 工具 ---------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function money(v, d) {
    d = d == null ? 2 : d;
    var n = num(v);
    return '¥' + n.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function signedMoney(v) {
    var n = num(v);
    return (n > 0 ? '+' : n < 0 ? '-' : '') + money(Math.abs(n));
  }
  function pct(v, d) {
    d = d == null ? 2 : d;
    var n = num(v);
    return (n > 0 ? '+' : '') + n.toFixed(d) + '%';
  }
  function shortMoney(v) {
    var n = num(v);
    if (Math.abs(n) >= 10000) return (n / 10000).toFixed(2) + '万';
    return n.toFixed(0);
  }
  function cls(v) { return num(v) > 0 ? 'pos' : num(v) < 0 ? 'neg' : 'flat'; }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function sum(arr, key) { return arr.reduce(function (a, b) { return a + num(key ? b[key] : b); }, 0); }
  function emptyHtml(title, text) {
    return '<div class="empty"><strong>' + esc(title) + '</strong>' + esc(text) + '</div>';
  }
  function toast(msg, kind, action) {
    var t = $('toast');
    t.innerHTML = '';
    var sp = document.createElement('span');
    sp.textContent = msg;
    t.appendChild(sp);
    if (action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-act';
      b.textContent = action.label;
      b.addEventListener('click', function () { t.hidden = true; action.fn(); });
      t.appendChild(b);
    }
    t.className = 'toast' + (kind === 'err' ? ' err' : '');
    t.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { t.hidden = true; }, action ? 6500 : 2400);
  }

  /* ---------------- 状态 ---------------- */
  function emptyState() {
    return {
      demo: false, holdings: [], snapshots: [], trades: [],
      targets: { '权益': 55, '固收': 25, '商品': 10, '现金': 10, '其他': 0 },
      learn: { progress: [], experiments: [] }
    };
  }

  function demoState() {
    var holdings = [
      { id: uid(), code: 'DEMO-01', name: '演示标的 A（宽基类）', category: '权益', qty: 1200, cost: 3.82, price: 4.16, note: '虚构样本' },
      { id: uid(), code: 'DEMO-02', name: '演示标的 B（红利类）', category: '权益', qty: 800, cost: 5.40, price: 5.12, note: '虚构样本' },
      { id: uid(), code: 'DEMO-03', name: '演示标的 C（债券类）', category: '固收', qty: 2000, cost: 1.98, price: 2.03, note: '虚构样本' },
      { id: uid(), code: 'DEMO-04', name: '演示标的 D（黄金类）', category: '商品', qty: 300, cost: 7.10, price: 8.05, note: '虚构样本' },
      { id: uid(), code: 'DEMO-05', name: '演示现金余额', category: '现金', qty: 1, cost: 12000, price: 12000, note: '虚构样本' }
    ];
    var total = holdings.reduce(function (a, h) { return a + h.qty * h.price; }, 0);
    var cost = holdings.reduce(function (a, h) { return a + h.qty * h.cost; }, 0);
    var dates = ['2026-08-23', '2026-08-30', '2026-09-06', '2026-09-13', '2026-09-20', '2026-09-27',
      '2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15'];
    var ratios = [0.912, 0.921, 0.909, 0.934, 0.948, 0.941, 0.956, 0.968, 0.961, 0.979, 0.987, 0.994, 1];
    var snapshots = dates.map(function (d, i) {
      return { id: uid(), date: d, value: Math.round(total * ratios[i] * 100) / 100, cost: Math.round(cost * 100) / 100 };
    });
    var trades = [
      { id: uid(), date: '2026-09-13', type: '买入', name: '演示标的 A（宽基类）', qty: 300, price: 3.95, note: '虚构样本' },
      { id: uid(), date: '2026-10-11', type: '买入', name: '演示标的 D（黄金类）', qty: 100, price: 7.40, note: '虚构样本' },
      { id: uid(), date: '2026-11-01', type: '卖出', name: '演示标的 B（红利类）', qty: 200, price: 5.20, note: '虚构样本' }
    ];
    return {
      demo: true,
      holdings: holdings,
      snapshots: snapshots,
      trades: trades,
      targets: { '权益': 55, '固收': 25, '商品': 10, '现金': 10, '其他': 0 },
      learn: { progress: [], experiments: [] }
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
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
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch (e) { toast('本地存储不可用，本次修改不会保留'); }
  }

  /* ---------------- 计算 ---------------- */
  function calc() {
    var holdings = state.holdings.map(function (h) {
      var qty = num(h.qty), cost = num(h.cost), price = num(h.price);
      var value = qty * price, costVal = qty * cost, pnl = value - costVal;
      return {
        id: h.id, code: h.code || '', name: h.name || '未命名', category: h.category || '其他',
        qty: qty, cost: cost, price: price, note: h.note || '',
        value: value, costVal: costVal, pnl: pnl, rate: costVal ? pnl / costVal * 100 : 0
      };
    });
    var totalValue = sum(holdings, 'value');
    var totalCost = sum(holdings, 'costVal');
    var pnl = totalValue - totalCost;

    var catMap = {};
    CATEGORIES.forEach(function (c) { catMap[c] = { name: c, value: 0, cost: 0, pnl: 0, count: 0 }; });
    holdings.forEach(function (h) {
      var k = catMap[h.category] ? h.category : '其他';
      catMap[k].value += h.value;
      catMap[k].cost += h.costVal;
      catMap[k].pnl += h.pnl;
      catMap[k].count += 1;
    });
    var byCat = CATEGORIES.map(function (c) { return catMap[c]; });
    var tSum = sum(CATEGORIES.map(function (c) { return num(state.targets[c]); }));
    byCat.forEach(function (c, i) {
      c.color = PALETTE[i % PALETTE.length];
      c.actualPct = totalValue ? c.value / totalValue * 100 : 0;
      c.targetPct = tSum ? num(state.targets[c.name]) / tSum * 100 : 0;
      c.dev = c.actualPct - c.targetPct;
    });

    var snaps = state.snapshots.slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    snaps.forEach(function (s, i) {
      s.value = num(s.value);
      s.cost = num(s.cost);
      s.diff = i > 0 ? s.value - snaps[i - 1].value : null;
    });
    var last = snaps.length ? snaps[snaps.length - 1] : null;
    return {
      holdings: holdings, byCat: byCat, snaps: snaps, trades: state.trades.slice(),
      totalValue: totalValue, totalCost: totalCost, pnl: pnl,
      rate: totalCost ? pnl / totalCost * 100 : 0,
      lastSnap: last, lastDiff: last ? last.diff : null,
      targetSum: tSum
    };
  }

  /* ---------------- 图表 ---------------- */
  function drawEquity(el, snaps) {
    if (snaps.length < 2) {
      el.innerHTML = emptyHtml(snaps.length ? '只有一个记录点' : '还没有快照记录',
        snaps.length ? '再记一笔就能连成曲线，缺失日期不会被推算补齐。' : '到「记录与流水」记一笔总市值，曲线从这里开始。');
      return;
    }
    var W = 760, H = 250, L = 64, R = 18, T = 18, B = 34;
    var vals = snaps.map(function (s) { return s.value; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var pad = ((hi - lo) || Math.max(Math.abs(hi) * 0.02, 1)) * 0.2;
    lo -= pad; hi += pad;
    var span = hi - lo;
    var x = function (i) { return L + (W - L - R) * (i / (snaps.length - 1)); };
    var y = function (v) { return T + (H - T - B) * (1 - (v - lo) / span); };

    var grid = '';
    for (var g = 0; g <= 4; g++) {
      var gv = lo + span * g / 4, gy = y(gv);
      grid += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="#e9edf3" stroke-width="1"/>' +
        '<text x="' + (L - 9) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="#8a96a6">' + shortMoney(gv) + '</text>';
    }

    var pts = snaps.map(function (s, i) { return x(i).toFixed(1) + ',' + y(s.value).toFixed(1); });
    var line = 'M' + pts.join(' L');
    var area = line + ' L' + x(snaps.length - 1).toFixed(1) + ',' + (H - B) + ' L' + L + ',' + (H - B) + ' Z';

    var step = Math.max(1, Math.ceil((snaps.length - 1) / 4));
    var xlabels = [];
    for (var i = 0; i < snaps.length; i += step) xlabels.push(i);
    if (xlabels[xlabels.length - 1] !== snaps.length - 1) xlabels.push(snaps.length - 1);
    var xaxis = xlabels.map(function (i) {
      return '<text x="' + x(i).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="10.5" fill="#8a96a6">' + esc(snaps[i].date.slice(5)) + '</text>';
    }).join('');

    var dots = snaps.map(function (s, i) {
      return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(s.value).toFixed(1) + '" r="3.2" fill="#fff" stroke="#1c4e80" stroke-width="1.8">' +
        '<title>' + esc(s.date) + '　总市值 ' + money(s.value) + (s.diff == null ? '' : '　较上期 ' + signedMoney(s.diff)) + '</title></circle>';
    }).join('');

    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="资产曲线">' +
      '<defs><linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#2b6ca8" stop-opacity="0.20"/><stop offset="100%" stop-color="#2b6ca8" stop-opacity="0.01"/>' +
      '</linearGradient></defs>' + grid +
      '<path d="' + area + '" fill="url(#eqGrad)"/>' +
      '<path d="' + line + '" fill="none" stroke="#1c4e80" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>' +
      xaxis + dots + '</svg>';
  }

  function drawDonut(el, byCat, total) {
    var size = 190, cx = 95, cy = 95, r = 68, sw = 22, C = 2 * Math.PI * r;
    var used = byCat.filter(function (c) { return c.value > 0; });
    var offset = 0;
    var segs = used.map(function (c) {
      var frac = total ? c.value / total : 0;
      var dash = Math.max(0, frac * C - 1.5);
      var svg = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + c.color +
        '" stroke-width="' + sw + '" stroke-dasharray="' + dash.toFixed(2) + ' ' + (C - dash).toFixed(2) +
        '" stroke-dashoffset="' + (-offset * C).toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')">' +
        '<title>' + esc(c.name) + ' ' + money(c.value) + '（' + c.actualPct.toFixed(1) + '%）</title></circle>';
      offset += frac;
      return svg;
    }).join('');
    var center = total
      ? '<text x="95" y="90" text-anchor="middle" font-size="12" fill="#6d7a8c">总市值</text>' +
        '<text x="95" y="112" text-anchor="middle" font-size="17" font-weight="600" fill="#1b2430">' + shortMoney(total) + '</text>'
      : '<text x="95" y="100" text-anchor="middle" font-size="12" fill="#6d7a8c">暂无持仓</text>';
    el.innerHTML = '<svg viewBox="0 0 190 190" role="img" aria-label="资产配置环形图">' +
      '<circle cx="95" cy="95" r="68" fill="none" stroke="#eef1f6" stroke-width="22"/>' + segs + center + '</svg>';
  }

  function renderLegend(el, byCat) {
    var used = byCat.filter(function (c) { return c.value > 0; });
    if (!used.length) { el.innerHTML = '<div class="empty">录入持仓后显示配置</div>'; return; }
    el.innerHTML = used.map(function (c) {
      return '<div class="legend-item"><span class="legend-dot" style="background:' + c.color + '"></span>' +
        '<span class="legend-name">' + esc(c.name) + '</span>' +
        '<span class="legend-val num">' + shortMoney(c.value) + '</span>' +
        '<span class="legend-pct">' + c.actualPct.toFixed(1) + '%</span></div>';
    }).join('');
  }

  /* ---------------- 渲染 ---------------- */
  function renderStatus() {
    var demo = !!state.demo;
    var badge = $('data-badge');
    badge.textContent = demo ? '演示数据 · 非真实行情' : '自有数据 · 仅本地存储';
    badge.className = 'badge ' + (demo ? 'badge-demo' : 'badge-live');
    $('side-status').textContent = demo ? '演示数据' : '自有数据';
    $('demo-notice').style.display = demo ? '' : 'none';
  }

  function renderKPI(c) {
    var diff = c.lastDiff;
    var items = [
      { label: '总市值', value: money(c.totalValue), foot: c.holdings.length + ' 个持仓 · 按最新录入现价计算', accent: true },
      { label: '累计浮动盈亏', value: signedMoney(c.pnl), valueCls: cls(c.pnl), foot: '成本合计 ' + money(c.totalCost) },
      { label: '浮动收益率', value: pct(c.rate), valueCls: cls(c.rate), foot: '未实现口径，未计费用与税费' },
      {
        label: '最近一期快照变化', value: diff == null ? '—' : signedMoney(diff), valueCls: diff == null ? 'flat' : cls(diff),
        foot: c.lastSnap ? '记录于 ' + esc(c.lastSnap.date) + ' · 相邻两点差额' : '尚无快照记录'
      }
    ];
    $('kpi-grid').innerHTML = items.map(function (it) {
      return '<div class="kpi-card"><div class="kpi-label">' + (it.accent ? '<span class="kpi-accent"></span>' : '') + it.label + '</div>' +
        '<div class="kpi-value num ' + (it.valueCls || '') + '">' + it.value + '</div>' +
        '<div class="kpi-foot">' + it.foot + '</div></div>';
    }).join('');
  }

  function renderEquity(c) {
    var chartMode = ui.equityMode === 'chart';
    $('equity-chart').hidden = !chartMode;
    $('equity-table').hidden = chartMode;
    if (chartMode) { drawEquity($('equity-chart'), c.snaps); return; }
    if (!c.snaps.length) { $('equity-table').innerHTML = emptyHtml('还没有快照', '记一笔总市值后这里会列出精确数值。'); return; }
    var rows = c.snaps.slice().reverse().map(function (s) {
      return '<tr><td class="num">' + esc(s.date) + '</td><td class="r num">' + money(s.value) + '</td>' +
        '<td class="r num">' + money(s.cost) + '</td>' +
        '<td class="r num ' + cls(s.value - s.cost) + '">' + signedMoney(s.value - s.cost) + '</td>' +
        '<td class="r num ' + (s.diff == null ? 'flat' : cls(s.diff)) + '">' + (s.diff == null ? '—' : signedMoney(s.diff)) + '</td></tr>';
    }).join('');
    var source = state.demo ? '数据来源：虚构演示样本，不代表真实行情。' : '数据来源：使用者本地录入。';
    $('equity-table').innerHTML = '<div class="table-wrap"><table><thead><tr><th>日期</th><th class="r">总市值</th><th class="r">总成本</th><th class="r">浮动盈亏</th><th class="r">较上期</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="card-sub" style="margin-top:10px">较上期为相邻两个记录点的差额，含期间出入金，不等于当日盈亏。' + source + '</p>';
  }

  function renderAlloc(c) {
    drawDonut($('alloc-chart'), c.byCat, c.totalValue);
    renderLegend($('alloc-legend'), c.byCat);
    drawDonut($('alloc-chart-2'), c.byCat, c.totalValue);
    renderLegend($('alloc-legend-2'), c.byCat);
  }

  function renderDev(c) {
    var rows = c.byCat.map(function (k) {
      var actual = Math.max(0, Math.min(100, k.actualPct));
      var target = Math.max(0, Math.min(100, k.targetPct));
      return '<div class="dev-row"><div class="dev-top"><strong>' + esc(k.name) + '</strong>' +
        '<span class="num">实际 ' + k.actualPct.toFixed(1) + '% · 目标 ' + k.targetPct.toFixed(1) + '% · 偏离 <b class="' + (Math.abs(k.dev) < 0.05 ? 'flat' : 'pos') + '">' + (k.dev > 0 ? '+' : '') + k.dev.toFixed(1) + 'pp</b></span></div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + actual.toFixed(1) + '%;background:' + k.color + '"></div>' +
        '<div class="bar-target" style="left:' + target.toFixed(1) + '%"></div></div></div>';
    }).join('');
    $('rebalance-list').innerHTML = rows + '<p class="card-sub" style="margin-top:12px">色条为实际占比，竖线为目标占比。目标值按填写比例归一，仅呈现偏差数值，不构成调仓建议。</p>';
  }

  function holdingRows(list, opts) {
    opts = opts || {};
    return list.map(function (h) {
      var actions = opts.noActions ? '' :
        '<td class="r"><div class="row-actions"><button class="link-btn" data-act="edit-holding" data-id="' + esc(h.id) + '">编辑</button>' +
        '<button class="link-btn danger" data-act="del-holding" data-id="' + esc(h.id) + '">删除</button></div></td>';
      return '<tr><td><div class="name-cell">' + esc(h.name) + '</div><div class="code">' + esc(h.code || '—') + (h.note ? ' · ' + esc(h.note) : '') + '</div></td>' +
        '<td><span class="tag">' + esc(h.category) + '</span></td>' +
        '<td class="r num">' + h.qty.toLocaleString('zh-CN') + '</td>' +
        '<td class="r num">' + h.cost.toFixed(3) + '</td>' +
        '<td class="r num">' + h.price.toFixed(3) + '</td>' +
        '<td class="r num">' + money(h.value) + '</td>' +
        '<td class="r num ' + cls(h.pnl) + '">' + signedMoney(h.pnl) + '</td>' +
        '<td class="r num ' + cls(h.rate) + '">' + pct(h.rate) + '</td>' + actions + '</tr>';
    }).join('');
  }
  var HOLD_HEAD = '<tr><th>标的</th><th>类别</th><th class="r">数量</th><th class="r">成本价</th><th class="r">现价</th>' +
    '<th class="r">市值</th><th class="r"><span data-sort="pnl" class="sort-link" role="button" tabindex="0" aria-label="按浮动盈亏排序">浮动盈亏</span></th><th class="r"><span data-sort="rate" class="sort-link" role="button" tabindex="0" aria-label="按收益率排序">收益率</span></th><th class="r">操作</th></tr>';
  var HOLD_HEAD_SIMPLE = '<tr><th>标的</th><th>类别</th><th class="r">数量</th><th class="r">成本价</th><th class="r">现价</th>' +
    '<th class="r">市值</th><th class="r">浮动盈亏</th><th class="r">收益率</th></tr>';

  function renderHoldings(c) {
    var q = ui.search.trim().toLowerCase();
    var list = c.holdings.filter(function (h) {
      return !q || (h.name + ' ' + h.code).toLowerCase().indexOf(q) >= 0;
    });
    var key = ui.sortKey, dir = ui.sortDir === 'asc' ? 1 : -1;
    list.sort(function (a, b) { return (num(a[key]) - num(b[key])) * dir; });
    var box = $('holdings-table');
    if (!c.holdings.length) {
      box.innerHTML = emptyHtml('还没有持仓', '点右上角「新增持仓」录入第一笔，或在「数据与设置」载入演示样本。');
      return;
    }
    if (!list.length) { box.innerHTML = emptyHtml('没有匹配的标的', '换个关键词再试。'); return; }
    var foot = '<tr><td colspan="5">合计 · ' + list.length + ' 个标的</td><td class="r num">' + money(sum(list, 'value')) + '</td>' +
      '<td class="r num ' + cls(sum(list, 'pnl')) + '">' + signedMoney(sum(list, 'pnl')) + '</td><td colspan="2"></td></tr>';
    box.innerHTML = '<div class="table-wrap"><table><thead>' + HOLD_HEAD + '</thead><tbody>' + holdingRows(list) + '</tbody><tfoot>' + foot + '</tfoot></table></div>';
  }

  function renderOverviewHoldings(c) {
    var list = c.holdings.slice().sort(function (a, b) { return b.pnl - a.pnl; }).slice(0, 5);
    if (!list.length) { $('overview-holdings').innerHTML = emptyHtml('还没有持仓', '录入持仓后这里按浮动盈亏排出前五。'); return; }
    $('overview-holdings').innerHTML = '<div class="table-wrap"><table><thead>' + HOLD_HEAD_SIMPLE + '</thead><tbody>' + holdingRows(list, { noActions: true }) + '</tbody></table></div>';
  }

  function renderRecent(c) {
    var items = [];
    c.snaps.slice().reverse().slice(0, 3).forEach(function (s) {
      items.push({ date: s.date, main: '快照打卡 · 总市值 ' + money(s.value), val: s.diff == null ? '—' : signedMoney(s.diff), color: s.diff == null ? 'flat' : cls(s.diff) });
    });
    c.trades.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }).slice(0, 3).forEach(function (t) {
      items.push({ date: t.date, main: t.type + ' · ' + t.name, val: money(num(t.qty) * num(t.price)), color: '' });
    });
    items.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    items = items.slice(0, 6);
    if (!items.length) { $('recent-records').innerHTML = emptyHtml('还没有记录', '快照与流水都会出现在这里。'); return; }
    $('recent-records').innerHTML = items.map(function (it) {
      return '<div class="recent-item"><span class="r-date">' + esc(it.date) + '</span>' +
        '<span class="r-main" title="' + esc(it.main) + '">' + esc(it.main) + '</span><span class="r-val ' + it.color + '">' + it.val + '</span></div>';
    }).join('');
  }

  function renderAllocTable(c) {
    var rows = c.byCat.map(function (k) {
      return '<tr><td><span class="legend-dot" style="display:inline-block;background:' + k.color + ';margin-right:8px"></span><strong>' + esc(k.name) + '</strong></td>' +
        '<td class="r num">' + money(k.value) + '</td><td class="r num">' + k.actualPct.toFixed(1) + '%</td>' +
        '<td class="r num">' + k.targetPct.toFixed(1) + '%</td>' +
        '<td class="r num ' + (Math.abs(k.dev) < 0.05 ? 'flat' : 'pos') + '">' + (k.dev > 0 ? '+' : '') + k.dev.toFixed(1) + 'pp</td></tr>';
    }).join('');
    $('alloc-table').innerHTML = '<div class="table-wrap"><table><thead><tr><th>类别</th><th class="r">市值</th><th class="r">实际</th><th class="r">目标</th><th class="r">偏离</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="card-sub" style="margin-top:10px">目标合计填写值 ' + c.targetSum.toFixed(0) + '，页面按比例归一后展示。</p>';
  }

  function renderCategoryPnl(c) {
    var max = Math.max.apply(null, c.byCat.map(function (k) { return Math.abs(k.pnl); }).concat([1]));
    var used = c.byCat.filter(function (k) { return k.value > 0 || k.pnl !== 0; });
    if (!used.length) { $('category-pnl').innerHTML = emptyHtml('暂无数据', '录入持仓后按类别汇总盈亏。'); return; }
    $('category-pnl').innerHTML = used.map(function (k) {
      var w = Math.abs(k.pnl) / max * 100;
      return '<div class="dev-row"><div class="dev-top"><strong>' + esc(k.name) + ' <span class="sub-cell">' + k.count + ' 个标的</span></strong>' +
        '<span class="num ' + cls(k.pnl) + '">' + signedMoney(k.pnl) + '　(' + pct(k.cost ? k.pnl / k.cost * 100 : 0) + ')</span></div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + w.toFixed(1) + '%;background:' + (k.pnl >= 0 ? 'var(--up)' : 'var(--down)') + '"></div></div></div>';
    }).join('') + '<p class="card-sub" style="margin-top:12px">条长按盈亏绝对值缩放，红为浮盈、绿为浮亏（A 股习惯口径）。</p>';
  }

  function renderSnapshots(c) {
    var list = c.snaps.slice().reverse();
    if (!list.length) { $('snapshot-table').innerHTML = emptyHtml('还没有快照', '点「记一笔」把今天的总市值存下来。'); return; }
    var rows = list.map(function (s) {
      return '<tr><td class="num">' + esc(s.date) + '</td><td class="r num">' + money(s.value) + '</td>' +
        '<td class="r num ' + (s.diff == null ? 'flat' : cls(s.diff)) + '">' + (s.diff == null ? '—' : signedMoney(s.diff)) + '</td>' +
        '<td class="r"><button class="link-btn danger" data-act="del-snapshot" data-id="' + esc(s.id) + '">删除</button></td></tr>';
    }).join('');
    $('snapshot-table').innerHTML = '<div class="table-wrap"><table><thead><tr><th>日期</th><th class="r">总市值</th><th class="r">较上期</th><th class="r">操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="card-sub" style="margin-top:10px">同一天重复记录会覆盖当天数值。</p>';
  }

  function renderTrades(c) {
    var list = c.trades.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    if (!list.length) { $('trade-table').innerHTML = emptyHtml('还没有流水', '流水只作记录，不会自动改动持仓数量。'); return; }
    var rows = list.map(function (t) {
      return '<tr><td class="num">' + esc(t.date) + '</td><td><span class="tag">' + esc(t.type) + '</span></td>' +
        '<td>' + esc(t.name) + (t.note ? '<div class="sub-cell">' + esc(t.note) + '</div>' : '') + '</td>' +
        '<td class="r num">' + num(t.qty).toLocaleString('zh-CN') + '</td><td class="r num">' + num(t.price).toFixed(3) + '</td>' +
        '<td class="r num">' + money(num(t.qty) * num(t.price)) + '</td>' +
        '<td class="r"><button class="link-btn danger" data-act="del-trade" data-id="' + esc(t.id) + '">删除</button></td></tr>';
    }).join('');
    $('trade-table').innerHTML = '<div class="table-wrap"><table><thead><tr><th>日期</th><th>类型</th><th>标的</th><th class="r">数量</th><th class="r">单价</th><th class="r">金额</th><th class="r">操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function renderTargets() {
    $('target-summary').innerHTML = CATEGORIES.map(function (k) {
      return '<div class="target-row"><span>' + esc(k) + '</span><b>' + num(state.targets[k]).toFixed(0) + '%</b></div>';
    }).join('') + '<p class="card-sub" style="margin-top:10px">合计 ' + sum(CATEGORIES.map(function (k) { return num(state.targets[k]); })).toFixed(0) + '%，展示时按比例归一。</p>';
  }

  function renderAll() {
    var c = calc();
    renderStatus();
    renderKPI(c);
    renderEquity(c);
    renderAlloc(c);
    renderDev(c);
    renderOverviewHoldings(c);
    renderRecent(c);
    renderHoldings(c);
    renderAllocTable(c);
    renderCategoryPnl(c);
    renderSnapshots(c);
    renderTrades(c);
    renderTargets();
  }

  function setView(v) {
    if (!PAGE_META[v]) return;
    ui.view = v;
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      var on = b.getAttribute('data-view') === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (s) {
      s.classList.toggle('active', s.id === 'view-' + v);
    });
    $('page-title').textContent = PAGE_META[v][0];
    $('page-sub').textContent = PAGE_META[v][1];
    if (v === 'learn' && window.PD_Learn && window.PD_Learn.refresh) window.PD_Learn.refresh();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- 弹窗 ---------------- */
  function closeModal() { $('modal-root').innerHTML = ''; }
  function openModal(title, sub, body, onSubmit) {
    $('modal-root').innerHTML = '<div class="modal-mask" data-mask="1"><form class="modal" id="modal-form" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
      '<div class="modal-head"><h2 id="modal-title">' + esc(title) + '</h2><p>' + esc(sub) + '</p></div>' +
      '<div class="modal-body">' + body + '</div>' +
      '<div class="modal-foot"><button type="button" class="btn btn-ghost" data-close="1">取消</button>' +
      '<button type="submit" class="btn btn-primary">保存</button></div></form></div>';
    var form = $('modal-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      onSubmit(new FormData(form));
      closeModal();
    });
    form.addEventListener('click', function (e) {
      if (e.target.getAttribute('data-close')) closeModal();
    });
    $('modal-root').querySelector('.modal-mask').addEventListener('click', function (e) {
      if (e.target.getAttribute('data-mask')) closeModal();
    });
    var first = form.querySelector('input,select');
    if (first) first.focus();
  }
  function field(label, name, value, type, extra) {
    type = type || 'text';
    var fid = 'f_' + name + '_' + Math.random().toString(36).slice(2, 6);
    return '<div class="form-row"><label for="' + fid + '">' + esc(label) + '</label><input class="input" id="' + fid + '" name="' + name +
      '" type="' + type + '" value="' + esc(value == null ? '' : value) + '" ' + (extra || '') + '></div>';
  }
  function selectField(label, name, options, value) {
    var fid = 'f_' + name + '_' + Math.random().toString(36).slice(2, 6);
    return '<div class="form-row"><label for="' + fid + '">' + esc(label) + '</label><select class="input" id="' + fid + '" name="' + name + '">' +
      options.map(function (o) { return '<option value="' + esc(o) + '"' + (o === value ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') +
      '</select></div>';
  }

  function openHoldingModal(id) {
    var h = id ? state.holdings.find(function (x) { return x.id === id; }) : null;
    var body = field('标的名称', 'name', h ? h.name : '', 'text', 'required maxlength="60"') +
      field('代码（可留空）', 'code', h ? h.code : '', 'text', 'maxlength="30"') +
      selectField('类别', 'category', CATEGORIES, h ? h.category : '权益') +
      '<div class="form-grid">' +
      field('数量', 'qty', h ? h.qty : '', 'number', 'step="any" min="0" required') +
      field('成本价', 'cost', h ? h.cost : '', 'number', 'step="any" min="0" required') +
      '</div>' + field('现价', 'price', h ? h.price : '', 'number', 'step="any" min="0" required') +
      field('备注（可留空）', 'note', h ? h.note : '', 'text', 'maxlength="60"') +
      '<p class="hint">现价需手动维护；本站不会自动获取行情。</p>';
    openModal(h ? '编辑持仓' : '新增持仓', '数字按录入值原样计算，不做任何行情补全', body, function (fd) {
      var item = {
        id: h ? h.id : uid(),
        name: String(fd.get('name') || '').trim() || '未命名',
        code: String(fd.get('code') || '').trim(),
        category: String(fd.get('category') || '其他'),
        qty: num(fd.get('qty')), cost: num(fd.get('cost')), price: num(fd.get('price')),
        note: String(fd.get('note') || '').trim()
      };
      if (h) state.holdings = state.holdings.map(function (x) { return x.id === h.id ? item : x; });
      else state.holdings.push(item);
      save(); renderAll(); toast(h ? '持仓已更新' : '持仓已添加');
    });
  }

  function openSnapshotModal() {
    var c = calc();
    var body = field('日期', 'date', today(), 'date', 'required') +
      field('总市值', 'value', c.totalValue.toFixed(2), 'number', 'step="any" required') +
      field('总成本（可选）', 'cost', c.totalCost.toFixed(2), 'number', 'step="any"') +
      '<p class="hint">默认填入当前持仓合计，可按当日实际资产修改；同一天重复记录会覆盖。</p>';
    openModal('记一笔快照', '曲线只连接真实记录下来的点，不补齐缺失日期', body, function (fd) {
      var d = String(fd.get('date') || '').trim();
      if (!d) return;
      var item = { id: uid(), date: d, value: num(fd.get('value')), cost: num(fd.get('cost')) };
      state.snapshots = state.snapshots.filter(function (s) { return s.date !== d; });
      state.snapshots.push(item);
      save(); renderAll(); toast('快照已记录');
    });
  }

  function openTradeModal() {
    var body = field('日期', 'date', today(), 'date', 'required') +
      selectField('类型', 'type', ['买入', '卖出', '分红', '出入金'], '买入') +
      field('标的名称', 'name', '', 'text', 'required maxlength="60"') +
      '<div class="form-grid">' + field('数量', 'qty', '', 'number', 'step="any"') +
      field('单价', 'price', '', 'number', 'step="any"') + '</div>' +
      field('备注（可留空）', 'note', '', 'text', 'maxlength="60"') +
      '<p class="hint">流水仅作记录，不会自动改动持仓数量与成本。</p>';
    openModal('新增流水', '留一条可追溯的记录，方便日后核对', body, function (fd) {
      state.trades.push({
        id: uid(), date: String(fd.get('date') || '').trim() || today(),
        type: String(fd.get('type') || '买入'), name: String(fd.get('name') || '').trim() || '未命名',
        qty: num(fd.get('qty')), price: num(fd.get('price')), note: String(fd.get('note') || '').trim()
      });
      save(); renderAll(); toast('流水已记录');
    });
  }

  function openTargetModal() {
    var body = '<p class="hint" style="margin-bottom:12px">填写相对权重即可，页面会按比例归一。这里只定义结构，不产生任何交易指令。</p>' +
      CATEGORIES.map(function (k, i) { return field(k + ' 目标权重', 't' + i, num(state.targets[k]), 'number', 'step="any" min="0"'); }).join('');
    openModal('编辑目标配置', '用于计算偏离度，不给出买卖建议', body, function (fd) {
      CATEGORIES.forEach(function (k, i) { state.targets[k] = Math.max(0, num(fd.get('t' + i))); });
      save(); renderAll(); toast('目标配置已更新');
    });
  }

  /* ---------------- 导入导出 ---------------- */
  function exportJSON() {
    var payload = { app: 'Portfolio Desk', version: 1, exportedAt: new Date().toISOString(), demo: !!state.demo, data: state };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'portfolio-desk-' + today() + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('备份已导出');
  }
  function importJSON(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var p = JSON.parse(String(reader.result));
        var d = p && p.data ? p.data : p;
        if (!d || !Array.isArray(d.holdings)) throw new Error('格式不符');
        if (!window.confirm('导入会覆盖当前全部数据，确定继续？')) return;
        var prevState = JSON.parse(JSON.stringify(state));
        state = {
          demo: !!d.demo,
          holdings: d.holdings,
          snapshots: Array.isArray(d.snapshots) ? d.snapshots : [],
          trades: Array.isArray(d.trades) ? d.trades : [],
          targets: d.targets || emptyState().targets,
          learn: d.learn || { progress: [], experiments: [] }
        };
        save(); renderAll();
        toast('数据已导入', null, { label: '撤销', fn: function () { state = prevState; save(); renderAll(); toast('已撤销导入'); } });
      } catch (e) { toast('导入失败：文件不是有效的备份 JSON', 'err'); }
    };
    reader.readAsText(file);
  }

  /* ---------------- 命令面板 / 快捷键 ---------------- */
  var VIEW_KEYS = ['overview', 'learn', 'holdings', 'allocation', 'records', 'settings'];
  function closeOverlay() { var m = $('overlayMask'); if (m) m.remove(); }
  function openHelp() {
    closeOverlay();
    var rows = [
      ['打开命令面板', ['Ctrl / ⌘', '+', 'K']],
      ['切换视图（按顺序）', ['1', '…', '6']],
      ['显示快捷键说明', ['?']],
      ['关闭弹层', ['Esc']],
      ['选择 / 执行命令', ['↑', '↓', 'Enter']]
    ];
    var mask = document.createElement('div');
    mask.id = 'overlayMask'; mask.className = 'overlay-mask';
    mask.innerHTML = '<div class="palette" role="dialog" aria-modal="true" aria-label="键盘快捷键">' +
      '<div class="palette-head">键盘快捷键</div><ul class="shortcut-list">' +
      rows.map(function (r) {
        return '<li><span>' + esc(r[0]) + '</span><span>' + r[1].map(function (k) {
          return (k.length === 1 || k === 'Ctrl / ⌘' || k === 'Esc' || k === 'Enter') ? '<kbd>' + esc(k) + '</kbd>' : esc(k);
        }).join(' ') + '</span></li>';
      }).join('') + '</ul><div class="palette-foot"><span><kbd>Esc</kbd> 关闭</span></div></div>';
    mask.addEventListener('click', function (e) { if (e.target === mask) closeOverlay(); });
    document.body.appendChild(mask);
  }
  var pdActs = null, pdIdx = 0, pdFiltered = [];
  function paletteActions() {
    var acts = VIEW_KEYS.map(function (k) {
      return { label: '切换到「' + PAGE_META[k][0] + '」', hint: '视图', run: function () { setView(k); toast('已切换到「' + PAGE_META[k][0] + '」'); } };
    });
    acts.push({ label: '记一笔快照', hint: '操作', run: function () { openSnapshotModal(); } });
    acts.push({ label: '新增持仓', hint: '操作', run: function () { openHoldingModal(null); } });
    acts.push({ label: '新增流水', hint: '操作', run: function () { openTradeModal(); } });
    acts.push({ label: '调整目标配置', hint: '操作', run: function () { openTargetModal(); } });
    acts.push({ label: '导出备份 JSON', hint: '数据', run: function () { exportJSON(); } });
    acts.push({ label: '导入备份 JSON', hint: '数据', run: function () { $('file-input').click(); } });
    acts.push({ label: '载入演示样本', hint: '数据', run: function () { $('btn-load-demo').click(); } });
    acts.push({ label: '清空全部数据', hint: '危险', run: function () { $('btn-clear').click(); } });
    acts.push({ label: '运行课堂回测实验', hint: '投资课堂', run: function () { setView('learn'); var b = $('lab-run'); if (b) b.click(); } });
    acts.push({ label: '保存课堂实验', hint: '投资课堂', run: function () { setView('learn'); var b = $('lab-save'); if (b) b.click(); } });
    acts.push({ label: '打开宏观研究台', hint: '页面', run: function () { location.href = '/'; } });
    acts.push({ label: '查看键盘快捷键', hint: '帮助', run: function () { openHelp(); } });
    return acts;
  }
  function openPalette() {
    closeOverlay();
    pdActs = paletteActions(); pdIdx = 0;
    var mask = document.createElement('div');
    mask.id = 'overlayMask'; mask.className = 'overlay-mask';
    mask.innerHTML = '<div class="palette" role="dialog" aria-modal="true" aria-label="命令面板">' +
      '<input class="palette-input" id="paletteInput" type="text" placeholder="输入命令名称，例如 快照 / 持仓 / 导出…" aria-label="搜索命令" autocomplete="off">' +
      '<div class="palette-list" id="paletteList" role="listbox" aria-label="命令列表"></div>' +
      '<div class="palette-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 执行</span><span><kbd>Esc</kbd> 关闭</span></div></div>';
    mask.addEventListener('click', function (e) { if (e.target === mask) closeOverlay(); });
    document.body.appendChild(mask);
    var inp = $('paletteInput');
    inp.addEventListener('input', function () { pdIdx = 0; renderPalette(inp.value); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); pdIdx = Math.min(pdIdx + 1, pdFiltered.length - 1); renderPalette(inp.value); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); pdIdx = Math.max(pdIdx - 1, 0); renderPalette(inp.value); }
      else if (e.key === 'Enter') { e.preventDefault(); runPalette(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeOverlay(); }
    });
    renderPalette('');
    inp.focus();
  }
  function renderPalette(q) {
    q = String(q || '').trim().toLowerCase();
    pdFiltered = pdActs.filter(function (a) { return !q || a.label.toLowerCase().indexOf(q) >= 0 || a.hint.toLowerCase().indexOf(q) >= 0; });
    if (pdIdx >= pdFiltered.length) pdIdx = Math.max(0, pdFiltered.length - 1);
    var list = $('paletteList');
    if (!pdFiltered.length) { list.innerHTML = '<div class="palette-empty">没有匹配的命令</div>'; return; }
    list.innerHTML = pdFiltered.map(function (a, i) {
      return '<button type="button" class="palette-item' + (i === pdIdx ? ' active' : '') + '" data-i="' + i + '" role="option" aria-selected="' + (i === pdIdx) + '"><span>' + esc(a.label) + '</span><span class="palette-hint">' + esc(a.hint) + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#paletteList .palette-item'), function (b) {
      b.addEventListener('click', function () { pdIdx = parseInt(b.getAttribute('data-i'), 10); runPalette(); });
    });
    var act = document.querySelector('#paletteList .palette-item.active');
    if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  }
  function runPalette() { var a = pdFiltered[pdIdx]; closeOverlay(); if (a) a.run(); }
  function isTyping(e) {
    var t = e.target; if (!t) return false;
    var tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'Escape') { closeOverlay(); return; }
    if ($('overlayMask')) return;
    if (isTyping(e)) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('[data-sort]')) {
      e.preventDefault(); e.target.click(); return;
    }
    if (e.key === '?') { e.preventDefault(); openHelp(); return; }
    if (/^[1-6]$/.test(e.key)) {
      var k = VIEW_KEYS[parseInt(e.key, 10) - 1];
      if (k) { e.preventDefault(); setView(k); toast('已切换到「' + PAGE_META[k][0] + '」'); }
    }
  });

  /* ---------------- 事件 ---------------- */
  function bind() {
    $('nav').addEventListener('click', function (e) {
      var b = e.target.closest('.nav-item');
      if (b) setView(b.getAttribute('data-view'));
    });
    document.addEventListener('click', function (e) {
      var g = e.target.closest('[data-goto]');
      if (g) setView(g.getAttribute('data-goto'));
      var s = e.target.closest('[data-sort]');
      if (s) {
        var k = s.getAttribute('data-sort');
        if (ui.sortKey === k) ui.sortDir = ui.sortDir === 'desc' ? 'asc' : 'desc';
        else { ui.sortKey = k; ui.sortDir = 'desc'; }
        renderHoldings(calc());
        return;
      }
      var a = e.target.closest('[data-act]');
      if (!a) return;
      var id = a.getAttribute('data-id'), act = a.getAttribute('data-act');
      if (act === 'edit-holding') openHoldingModal(id);
      else if (act === 'del-holding') {
        if (window.confirm('删除这条持仓？')) {
          var prevH = state.holdings.slice();
          state.holdings = state.holdings.filter(function (x) { return x.id !== id; });
          save(); renderAll();
          toast('持仓已删除', null, { label: '撤销', fn: function () { state.holdings = prevH; save(); renderAll(); toast('已撤销删除'); } });
        }
      } else if (act === 'del-snapshot') {
        if (window.confirm('删除这条快照？')) {
          var prevS = state.snapshots.slice();
          state.snapshots = state.snapshots.filter(function (x) { return x.id !== id; });
          save(); renderAll();
          toast('快照已删除', null, { label: '撤销', fn: function () { state.snapshots = prevS; save(); renderAll(); toast('已撤销删除'); } });
        }
      } else if (act === 'del-trade') {
        if (window.confirm('删除这条流水？')) {
          var prevT = state.trades.slice();
          state.trades = state.trades.filter(function (x) { return x.id !== id; });
          save(); renderAll();
          toast('流水已删除', null, { label: '撤销', fn: function () { state.trades = prevT; save(); renderAll(); toast('已撤销删除'); } });
        }
      }
    });

    $('equity-toggle').addEventListener('click', function (e) {
      var b = e.target.closest('.seg');
      if (!b) return;
      ui.equityMode = b.getAttribute('data-mode');
      Array.prototype.forEach.call(this.querySelectorAll('.seg'), function (x) { x.classList.toggle('active', x === b); });
      renderEquity(calc());
    });
    $('holding-search').addEventListener('input', function () { ui.search = this.value; renderHoldings(calc()); });

    $('btn-snapshot').addEventListener('click', openSnapshotModal);
    $('btn-snapshot-2').addEventListener('click', openSnapshotModal);
    $('btn-add-holding').addEventListener('click', function () { openHoldingModal(null); });
    $('btn-add-trade').addEventListener('click', openTradeModal);
    ['btn-edit-target', 'btn-edit-target-2', 'btn-edit-target-3'].forEach(function (id) { $(id).addEventListener('click', openTargetModal); });
    $('btn-export').addEventListener('click', exportJSON);
    $('btn-export-2').addEventListener('click', exportJSON);
    $('btn-import').addEventListener('click', function () { $('file-input').click(); });
    $('btn-import-2').addEventListener('click', function () { $('file-input').click(); });
    $('file-input').addEventListener('change', function () {
      if (this.files && this.files[0]) importJSON(this.files[0]);
      this.value = '';
    });

    $('btn-load-demo').addEventListener('click', function () {
      if (!window.confirm('载入演示样本会覆盖当前数据，确定继续？')) return;
      var prev = JSON.parse(JSON.stringify(state));
      state = demoState(); save(); renderAll();
      toast('演示样本已载入', null, { label: '撤销', fn: function () { state = prev; save(); renderAll(); toast('已撤销载入'); } });
    });
    function clearAll() {
      if (!window.confirm('清空全部持仓、快照与流水？建议先导出备份。')) return;
      var prev = JSON.parse(JSON.stringify(state));
      state = emptyState(); save(); renderAll();
      toast('已清空，可以录入自己的数据了', null, { label: '撤销', fn: function () { state = prev; save(); renderAll(); toast('已撤销清空'); } });
    }
    $('btn-clear').addEventListener('click', clearAll);
    $('notice-clear').addEventListener('click', clearAll);

    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
    if ($('btn-palette')) $('btn-palette').addEventListener('click', openPalette);
    if ($('btn-help')) $('btn-help').addEventListener('click', openHelp);
  }

  /* ---------------- 启动 ---------------- */
  state = load();
  if (!state) { state = demoState(); save(); }
  bind();
  renderAll();
  window.PD = {
    getState: function () { return state; },
    save: save,
    renderAll: renderAll,
    calc: calc,
    setView: setView,
    toast: toast,
    money: money,
    pct: pct,
    cls: cls,
    esc: esc
  };
  setView('overview');
})();

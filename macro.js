/* ==========================================================================
   宏观经济研究工作台 · 前端逻辑
   数据全部来自本地服务的 /api/macro/*，页面内不做任何模拟或估算。
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------ 基础工具 */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function api(path) {
    return fetch(path, { headers: { 'Accept': 'application/json' } })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (d) {
        if (d && d.ok === false) throw new Error(d.error || '接口返回失败');
        return d;
      });
  }

  /* ------------------------------------------------------------ 数值格式 */

  function decimalsFor(v) {
    var a = Math.abs(v);
    if (a >= 10000) return 0;
    if (a >= 100) return 1;
    if (a >= 1) return 2;
    return 3;
  }
  function fmtNum(v, d) {
    if (v == null || !isFinite(v)) return '—';
    var dig = d == null ? decimalsFor(v) : d;
    return v.toLocaleString('en-US', { minimumFractionDigits: dig, maximumFractionDigits: dig });
  }
  function fmtSigned(v, d, suffix) {
    if (v == null || !isFinite(v)) return '—';
    var dig = d == null ? 2 : d;
    var s = (v > 0 ? '+' : v < 0 ? '−' : '') +
      Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dig, maximumFractionDigits: dig });
    return s + (suffix || '');
  }
  function fmtChg(v, d, suffix) {
    if (v == null || !isFinite(v)) return '—';
    var dig = d == null ? 2 : d;
    if (Math.abs(v) < 0.5 * Math.pow(10, -dig)) return '持平';
    return fmtSigned(v, d, suffix);
  }
  function quarterLabel(ds) {
    if (!ds) return '';
    var y = ds.slice(0, 4), m = parseInt(ds.slice(5, 7), 10);
    return y + 'Q' + Math.floor((m - 1) / 3 + 1);
  }
  function signCls(v, deadband) {
    if (v == null || !isFinite(v)) return 'flat';
    var db = deadband == null ? 1e-9 : deadband;
    if (v > db) return 'pos';
    if (v < -db) return 'neg';
    return 'flat';
  }
  function fmtDate(s) { return s ? s.slice(0, 10) : '—'; }
  function parseDate(s) {
    var p = String(s).slice(0, 10).split('-');
    return Date.UTC(+p[0], (+p[1]) - 1, +p[2] || 1);
  }
  function niceTicks(min, max, count) {
    if (!isFinite(min) || !isFinite(max)) return [0];
    if (min === max) { min -= 1; max += 1; }
    var span = max - min;
    var step = Math.pow(10, Math.floor(Math.log10(span / count)));
    var err = span / count / step;
    if (err >= 7.5) step *= 10;
    else if (err >= 3.5) step *= 5;
    else if (err >= 1.5) step *= 2;
    var out = [];
    var start = Math.ceil(min / step) * step;
    for (var v = start; v <= max + step * 1e-6; v += step) out.push(+v.toPrecision(12));
    return out;
  }
  function quantile(arr, q) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var i = (a.length - 1) * q;
    var lo = Math.floor(i), hi = Math.ceil(i);
    return a[lo] + (a[hi] - a[lo]) * (i - lo);
  }

  /* ------------------------------------------------------------ 图表引擎 */

  var NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    var n = document.createElementNS(NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  var CHART_COLORS = {
    line: '#2563eb',
    area: 'rgba(37,99,235,.14)',
    ref: '#94a3b8',
    grid: '#e5e7eb',
    axis: '#cbd5e1',
    text: '#64748b',
    up: '#2563eb',
    down: '#f97316'
  };

  /**
   * 折线图。points: [[dateStr, value], ...]
   * cfg: { height, unit, refLine, refLabel, color, yFmt, zeroLine, tipLabel }
   */
  function lineChart(host, points, cfg) {
    cfg = cfg || {};
    host.innerHTML = '';
    if (!points || points.length < 2) {
      host.appendChild(el('div', { class: 'state', html: '<h3>没有可绘制的观测</h3><p>该区间内没有数据点。</p>' }));
      return;
    }
    var W = Math.max(320, host.clientWidth || 640);
    var H = cfg.height || 320;
    var pad = { l: 58, r: 16, t: 16, b: 28 };
    var pw = W - pad.l - pad.r;
    var ph = H - pad.t - pad.b;

    var xs = points.map(function (p) { return parseDate(p[0]); });
    var ys = points.map(function (p) { return p[1]; });
    var t0 = xs[0], t1 = xs[xs.length - 1];
    if (t0 === t1) { t0 -= 86400000; t1 += 86400000; }

    var yMin = Math.min.apply(null, ys), yMax = Math.max.apply(null, ys);
    if (cfg.zeroLine) { yMin = Math.min(yMin, 0); yMax = Math.max(yMax, 0); }
    if (cfg.refLine != null) { yMin = Math.min(yMin, cfg.refLine); yMax = Math.max(yMax, cfg.refLine); }
    var padY = (yMax - yMin) * 0.12 || Math.abs(yMax || 1) * 0.1;
    yMin -= padY; yMax += padY;
    if (cfg.yMax != null) yMax = Math.min(yMax, cfg.yMax);
    if (cfg.yMin != null) yMin = Math.max(yMin, cfg.yMin);

    var sx = function (t) { return pad.l + (t - t0) / (t1 - t0) * pw; };
    var sy = function (v) { return pad.t + (yMax - v) / (yMax - yMin) * ph; };

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img' });
    svg.setAttribute('aria-label', '折线图：' + (cfg.tipLabel || cfg.unit || '数值') + '，共 ' + points.length + ' 个观测');

    // 统一裁剪绘图区：显式设置 yMax/yMin 后，超出范围的线不会画到图外。
    var defs = svgEl('defs');
    var clipId = 'clip' + Math.random().toString(36).slice(2, 9);
    var clip = svgEl('clipPath', { id: clipId });
    clip.appendChild(svgEl('rect', { x: pad.l, y: pad.t, width: pw, height: ph }));
    defs.appendChild(clip);
    svg.appendChild(defs);
    var plotG = svgEl('g', { 'clip-path': 'url(#' + clipId + ')' });
    svg.appendChild(plotG);

    // 网格与 Y 轴
    var yTicks = niceTicks(yMin, yMax, 5);
    yTicks.forEach(function (v) {
      var y = sy(v);
      if (y < pad.t - 1 || y > pad.t + ph + 1) return;
      svg.appendChild(svgEl('line', { x1: pad.l, x2: pad.l + pw, y1: y, y2: y, stroke: CHART_COLORS.grid, 'stroke-width': 1 }));
      var tx = svgEl('text', {
        x: pad.l - 9, y: y + 3.5, 'text-anchor': 'end',
        fill: CHART_COLORS.text, 'font-size': 10.5, 'font-family': 'var(--mono)'
      });
      tx.textContent = cfg.yFmt ? cfg.yFmt(v) : fmtNum(v);
      svg.appendChild(tx);
    });

    // X 轴
    var xTicks = dateTicks(t0, t1, 6);
    xTicks.forEach(function (tk) {
      var x = sx(tk[0]);
      if (x < pad.l - 2 || x > pad.l + pw + 2) return;
      svg.appendChild(svgEl('line', { x1: x, x2: x, y1: pad.t + ph, y2: pad.t + ph + 4, stroke: CHART_COLORS.axis, 'stroke-width': 1 }));
      var tx = svgEl('text', {
        x: x, y: pad.t + ph + 17, 'text-anchor': 'middle',
        fill: CHART_COLORS.text, 'font-size': 10.5, 'font-family': 'var(--mono)'
      });
      tx.textContent = tk[1];
      svg.appendChild(tx);
    });
    svg.appendChild(svgEl('line', { x1: pad.l, x2: pad.l + pw, y1: pad.t + ph, y2: pad.t + ph, stroke: CHART_COLORS.axis, 'stroke-width': 1 }));

    // 参考线（历史中位数 / 0）
    if (cfg.refLine != null && isFinite(cfg.refLine)) {
      var ry = sy(cfg.refLine);
      svg.appendChild(svgEl('line', {
        x1: pad.l, x2: pad.l + pw, y1: ry, y2: ry,
        stroke: CHART_COLORS.ref, 'stroke-width': 1, 'stroke-dasharray': '4 4'
      }));
      if (cfg.refLabel) {
        var rl = svgEl('text', {
          x: pad.l + pw - 2, y: ry - 5, 'text-anchor': 'end',
          fill: CHART_COLORS.ref, 'font-size': 10, 'font-family': 'var(--mono)'
        });
        rl.textContent = cfg.refLabel;
        svg.appendChild(rl);
      }
    }

    var color = cfg.color || CHART_COLORS.line;

    // 面积
    if (cfg.area !== false) {
      var gid = 'g' + Math.random().toString(36).slice(2, 8);
      var grad = svgEl('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
      grad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': .18 }));
      grad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': .01 }));
      defs.appendChild(grad);

      var baseY = cfg.zeroLine ? sy(Math.max(yMin, Math.min(0, yMax))) : pad.t + ph;
      var d = 'M' + sx(xs[0]) + ',' + baseY;
      for (var i = 0; i < xs.length; i++) d += 'L' + sx(xs[i]) + ',' + sy(ys[i]);
      d += 'L' + sx(xs[xs.length - 1]) + ',' + baseY + 'Z';
      plotG.appendChild(svgEl('path', { d: d, fill: 'url(#' + gid + ')', stroke: 'none' }));
    }

    // 线
    var path = '';
    for (var j = 0; j < xs.length; j++) path += (j ? 'L' : 'M') + sx(xs[j]) + ',' + sy(ys[j]);
    plotG.appendChild(svgEl('path', {
      d: path, fill: 'none', stroke: color, 'stroke-width': 1.6,
      'stroke-linejoin': 'round', 'stroke-linecap': 'round'
    }));

    // 末点：若被裁剪到视窗外则不画，避免误导
    var lx = sx(xs[xs.length - 1]), ly = sy(ys[ys.length - 1]);
    if (ys[ys.length - 1] >= yMin && ys[ys.length - 1] <= yMax) {
      svg.appendChild(svgEl('circle', { cx: lx, cy: ly, r: 2.8, fill: color }));
      svg.appendChild(svgEl('circle', { cx: lx, cy: ly, r: 6, fill: color, opacity: .14 }));
    }

    // 悬停层
    var hover = svgEl('g', { opacity: 0 });
    var vline = svgEl('line', { y1: pad.t, y2: pad.t + ph, stroke: '#94a3b8', 'stroke-width': 1, 'stroke-dasharray': '3 3' });
    var hdot = svgEl('circle', { r: 3.4, fill: '#fff', stroke: color, 'stroke-width': 2 });
    hover.appendChild(vline); hover.appendChild(hdot);
    plotG.appendChild(hover);

    var overlay = svgEl('rect', { x: pad.l, y: pad.t, width: pw, height: ph, fill: 'transparent' });
    svg.appendChild(overlay);

    var tip = el('div', { class: 'tip' });
    host.appendChild(svg);
    host.appendChild(tip);

    overlay.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      var scale = rect.width / W;
      var mx = (e.clientX - rect.left) / scale;
      var target = t0 + (mx - pad.l) / pw * (t1 - t0);
      var idx = 0, best = Infinity;
      for (var k = 0; k < xs.length; k++) {
        var dd = Math.abs(xs[k] - target);
        if (dd < best) { best = dd; idx = k; }
      }
      var px = sx(xs[idx]), py = sy(ys[idx]);
      vline.setAttribute('x1', px); vline.setAttribute('x2', px);
      hdot.setAttribute('cx', px); hdot.setAttribute('cy', py);
      hover.setAttribute('opacity', 1);

      tip.innerHTML = '<b>' + esc(fmtDate(points[idx][0])) + '</b><br>' +
        (cfg.tipLabel || '数值') + ' <b>' + esc(cfg.yFmt ? cfg.yFmt(ys[idx]) : fmtNum(ys[idx])) + '</b>' +
        (cfg.unit ? ' ' + esc(cfg.unit) : '');
      tip.style.left = (px * scale) + 'px';
      tip.style.top = (py * scale) + 'px';
      tip.classList.add('on');
    });
    overlay.addEventListener('mouseleave', function () {
      hover.setAttribute('opacity', 0);
      tip.classList.remove('on');
    });
  }

  /**
   * 多序列折线图。seriesList: [{ points:[[dateStr,val]], color, label }]
   * cfg: { height, unit, yFmt, tipFmt, legendFmt, zeroLine }
   * 图例可点击：点一下隐藏该曲线（Y 轴按可见曲线自动重算），再点恢复；图例同时显示最新值。
   */
  function multiLineChart(host, seriesList, cfg) {
    cfg = cfg || {};
    host.innerHTML = '';
    var live = (seriesList || []).filter(function (s) { return s.points && s.points.length > 1; });
    if (!live.length) {
      host.appendChild(el('div', { class: 'state', html: '<h3>没有可绘制的观测</h3>' }));
      return;
    }
    var hidden = host._hidden || (host._hidden = {});
    var names = {};
    live.forEach(function (s) {
      s._t = s.points.map(function (p) { return parseDate(p[0]); });
      names[s.label] = 1;
    });
    Object.keys(hidden).forEach(function (k) { if (!names[k]) delete hidden[k]; });

    var W = Math.max(320, host.clientWidth || 640);
    var H = cfg.height || 260;

    var legend = el('div', { class: 'chart-legend' });
    var canvas = el('div', { class: 'chart-canvas' });
    var tip = el('div', { class: 'tip' });
    host.appendChild(legend);
    canvas.appendChild(tip);
    host.appendChild(canvas);

    function legendText(s) {
      var v = s.points[s.points.length - 1][1];
      if (cfg.legendFmt) return cfg.legendFmt(v);
      if (cfg.tipFmt) return cfg.tipFmt(v);
      return fmtNum(v, 2);
    }

    function buildLegend() {
      legend.innerHTML = '';
      live.forEach(function (s) {
        var off = !!hidden[s.label];
        var b = el('button', { class: 'lg-item' + (off ? ' off' : ''), type: 'button', 'aria-pressed': off ? 'false' : 'true' });
        b.title = '点击' + (off ? '显示' : '隐藏') + '「' + s.label + '」';
        b.setAttribute('aria-label', (off ? '显示' : '隐藏') + '曲线「' + s.label + '」，最新值 ' + legendText(s));
        b.innerHTML = '<span class="lg-dot" style="background:' + s.color + '"></span>' +
          '<span class="lg-name">' + esc(s.label) + '</span>' +
          '<span class="lg-val">' + esc(legendText(s)) + '</span>';
        b.addEventListener('click', function () {
          if (hidden[s.label]) delete hidden[s.label];
          else hidden[s.label] = 1;
          draw();
        });
        legend.appendChild(b);
      });
    }

    function draw() {
      buildLegend();
      canvas.innerHTML = '';
      canvas.appendChild(tip);
      tip.classList.remove('on');
      var vis = live.filter(function (s) { return !hidden[s.label]; });
      if (!vis.length) {
        canvas.appendChild(el('div', {
          class: 'state', style: 'height:' + H + 'px',
          html: '<h3>所有曲线已隐藏</h3><p>点击上方图例恢复显示。</p>'
        }));
        return;
      }
      var pad = { l: 52, r: 16, t: 14, b: 26 };
      var pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;

      var all = [];
      vis.forEach(function (s) { all = all.concat(s.points.map(function (p) { return p[1]; })); });
      var t0 = Math.min.apply(null, vis.map(function (s) { return s._t[0]; }));
      var t1 = Math.max.apply(null, vis.map(function (s) { return s._t[s._t.length - 1]; }));
      if (t0 === t1) { t0 -= 86400000; t1 += 86400000; }

      var yMin = Math.min.apply(null, all), yMax = Math.max.apply(null, all);
      if (cfg.zeroLine) { yMin = Math.min(yMin, 0); yMax = Math.max(yMax, 0); }
      if (cfg.refLine != null) { yMin = Math.min(yMin, cfg.refLine); yMax = Math.max(yMax, cfg.refLine); }
      var pdy = (yMax - yMin) * 0.12 || Math.abs(yMax || 1) * 0.1;
      yMin -= pdy; yMax += pdy;

      var sx = function (t) { return pad.l + (t - t0) / (t1 - t0) * pw; };
      var sy = function (v) { return pad.t + (yMax - v) / (yMax - yMin) * ph; };

      var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H });
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', '折线图：' + vis.map(function (s) { return s.label; }).join('、') + '（可点击上方图例显示或隐藏曲线）');

      niceTicks(yMin, yMax, 5).forEach(function (v) {
        var y = sy(v);
        if (y < pad.t - 1 || y > pad.t + ph + 1) return;
        svg.appendChild(svgEl('line', { x1: pad.l, x2: pad.l + pw, y1: y, y2: y, stroke: '#e5e7eb' }));
        var t = svgEl('text', { x: pad.l - 8, y: y + 3.5, 'text-anchor': 'end', fill: '#64748b', 'font-size': 10.5, 'font-family': 'var(--mono)' });
        t.textContent = cfg.yFmt ? cfg.yFmt(v) : fmtNum(v, 1);
        svg.appendChild(t);
      });
      dateTicks(t0, t1, 6).forEach(function (tk) {
        var x = sx(tk[0]);
        if (x < pad.l - 2 || x > pad.l + pw + 2) return;
        var t = svgEl('text', { x: x, y: pad.t + ph + 16, 'text-anchor': 'middle', fill: '#64748b', 'font-size': 10.5, 'font-family': 'var(--mono)' });
        t.textContent = tk[1];
        svg.appendChild(t);
      });
      svg.appendChild(svgEl('line', { x1: pad.l, x2: pad.l + pw, y1: pad.t + ph, y2: pad.t + ph, stroke: '#cbd5e1' }));

      if (cfg.refLine != null && isFinite(cfg.refLine)) {
        var ry = sy(cfg.refLine);
        svg.appendChild(svgEl('line', {
          x1: pad.l, x2: pad.l + pw, y1: ry, y2: ry,
          stroke: '#94a3b8', 'stroke-dasharray': '4 4'
        }));
        var rlt = svgEl('text', {
          x: pad.l + 4, y: ry - 5, 'text-anchor': 'start',
          fill: '#64748b', 'font-size': 10
        });
        rlt.textContent = cfg.refLabel || '基准';
        svg.appendChild(rlt);
      }

      vis.forEach(function (s) {
        var d = '';
        for (var i = 0; i < s.points.length; i++) {
          d += (i ? 'L' : 'M') + sx(s._t[i]).toFixed(1) + ',' + sy(s.points[i][1]).toFixed(1);
        }
        svg.appendChild(svgEl('path', {
          d: d, fill: 'none', stroke: s.color, 'stroke-width': 2.2,
          'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: .95
        }));
        var li = s.points.length - 1;
        if (s.points[li][1] >= yMin && s.points[li][1] <= yMax) {
          svg.appendChild(svgEl('circle', {
            cx: sx(s._t[li]), cy: sy(s.points[li][1]), r: 3.2,
            fill: s.color, stroke: '#fff', 'stroke-width': 1.5
          }));
        }
      });

      var overlay = svgEl('rect', { x: pad.l, y: pad.t, width: pw, height: ph, fill: 'transparent' });
      svg.appendChild(overlay);
      var vline = svgEl('line', { y1: pad.t, y2: pad.t + ph, stroke: '#94a3b8', 'stroke-dasharray': '3 3', opacity: 0 });
      svg.appendChild(vline);
      var dots = vis.map(function (s) {
        var c = svgEl('circle', { r: 3.6, fill: '#fff', stroke: s.color, 'stroke-width': 2, opacity: 0 });
        svg.appendChild(c);
        return c;
      });
      canvas.insertBefore(svg, tip);

      function nearest(s, target) {
        var bi = 0, best = Infinity;
        for (var k = 0; k < s._t.length; k++) {
          var dd = Math.abs(s._t[k] - target);
          if (dd < best) { best = dd; bi = k; }
        }
        return bi;
      }

      overlay.addEventListener('mousemove', function (e) {
        var rect = svg.getBoundingClientRect();
        var scale = rect.width / W;
        var mx = (e.clientX - rect.left) / scale;
        var target = t0 + (mx - pad.l) / pw * (t1 - t0);
        var anchorIdx = nearest(vis[0], target);
        var anchorT = vis[0]._t[anchorIdx];
        var px = sx(anchorT);
        vline.setAttribute('x1', px); vline.setAttribute('x2', px); vline.setAttribute('opacity', 1);
        var lines = ['<b>' + esc(fmtDate(vis[0].points[anchorIdx][0])) + '</b>'];
        vis.forEach(function (s, i) {
          var k = nearest(s, anchorT);
          var y = sy(s.points[k][1]);
          dots[i].setAttribute('cx', sx(s._t[k]));
          dots[i].setAttribute('cy', y);
          dots[i].setAttribute('opacity', 1);
          lines.push('<span style="color:' + s.color + '">●</span> ' + esc(s.label) + ' <b>' +
            (cfg.tipFmt ? cfg.tipFmt(s.points[k][1]) : fmtNum(s.points[k][1], 2)) + '</b>');
        });
        tip.innerHTML = lines.join('<br>');
        tip.style.left = (px * scale) + 'px';
        tip.style.top = (pad.t * scale) + 'px';
        tip.classList.add('on');
      });
      overlay.addEventListener('mouseleave', function () {
        vline.setAttribute('opacity', 0);
        dots.forEach(function (d) { d.setAttribute('opacity', 0); });
        tip.classList.remove('on');
      });
    }

    draw();
  }

  function dateTicks(t0, t1, n) {
    var out = [];
    var spanDays = (t1 - t0) / 86400000;
    if (spanDays > 365 * 8) {
      var y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear();
      var stepY = Math.max(1, Math.ceil((y1 - y0) / n));
      for (var y = Math.ceil(y0 / stepY) * stepY; y <= y1; y += stepY) out.push([Date.UTC(y, 0, 1), String(y)]);
    } else if (spanDays > 365 * 1.2) {
      var spanM = spanDays / 30.4;
      var stepM = Math.max(1, Math.ceil(spanM / n));
      var d = new Date(t0);
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
      var guard = 0;
      while (d.getTime() <= t1 && guard++ < 400) {
        out.push([d.getTime(), d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1)]);
        d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + stepM, 1));
      }
    } else {
      var stepD = Math.max(1, Math.ceil(spanDays / n));
      for (var t = t0; t <= t1; t += stepD * 86400000) {
        var dt = new Date(t);
        out.push([t, pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate())]);
      }
    }
    return out;
  }

  var QUAD = {
    '复苏': { color: '#10b981', cond: '增长扩张 · 通胀偏低' },
    '过热': { color: '#ef4444', cond: '增长扩张 · 通胀偏高' },
    '滞胀': { color: '#f59e0b', cond: '增长放缓 · 通胀偏高' },
    '衰退压力': { color: '#3b82f6', cond: '增长放缓 · 通胀偏低' }
  };

  /**
   * 象限散点图。traj: [[dateStr, cpiYoy, gdpGrowth], ...]
   */
  function scatterChart(host, traj, cfg) {
    cfg = cfg || {};
    host.innerHTML = '';
    if (!traj || traj.length < 5) {
      host.appendChild(el('div', { class: 'state', html: '<h3>没有可绘制的轨迹</h3><p>该区间内数据点不足。</p>' }));
      return;
    }
    var W = Math.max(360, host.clientWidth || 720);
    var H = cfg.height || 460;
    var pad = { l: 54, r: 22, t: 34, b: 44 };
    var pw = W - pad.l - pad.r;
    var ph = H - pad.t - pad.b;

    var xs = traj.map(function (p) { return p[1]; });
    var ys = traj.map(function (p) { return p[2]; });
    var mx = cfg.xMid, my = cfg.yMid;

    // 纵轴取 2%~98% 分位区间：GDP 环比折年率在 2020 年出现过 -30% 与 +40%，
    // 若按极值定轴，其余 99% 的观测会挤成一条线，图就失去信息量。
    var xMin = Math.min(quantile(xs, 0.02), mx), xMax = Math.max(quantile(xs, 0.98), mx);
    var yMin = Math.min(quantile(ys, 0.02), my), yMax = Math.max(quantile(ys, 0.98), my);
    var pdx = (xMax - xMin) * 0.06 || 1, pdy = (yMax - yMin) * 0.10 || 1;
    xMin -= pdx; xMax += pdx; yMin -= pdy; yMax += pdy;

    var inRange = function (p) { return p[1] >= xMin && p[1] <= xMax && p[2] >= yMin && p[2] <= yMax; };

    var sx = function (v) { return pad.l + (v - xMin) / (xMax - xMin) * pw; };
    var sy = function (v) { return pad.t + (yMax - v) / (yMax - yMin) * ph; };

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img' });

    // 象限底色
    var quads = [
      { x0: mx, x1: xMax, y0: my, y1: yMax, key: '过热' },
      { x0: xMin, x1: mx, y0: my, y1: yMax, key: '复苏' },
      { x0: mx, x1: xMax, y0: yMin, y1: my, key: '滞胀' },
      { x0: xMin, x1: mx, y0: yMin, y1: my, key: '衰退压力' }
    ];
    quads.forEach(function (q) {
      var c = QUAD[q.key].color;
      svg.appendChild(svgEl('rect', {
        x: sx(q.x0), y: sy(q.y1), width: Math.max(0, sx(q.x1) - sx(q.x0)),
        height: Math.max(0, sy(q.y0) - sy(q.y1)), fill: c, opacity: .05
      }));
      var lbl = svgEl('text', {
        x: q.key === '过热' || q.key === '滞胀' ? pad.l + pw - 8 : pad.l + 8,
        y: q.key === '过热' || q.key === '复苏' ? pad.t + 24 : pad.t + ph - 8,
        'text-anchor': q.key === '过热' || q.key === '滞胀' ? 'end' : 'start',
        fill: c, 'font-size': 11, 'font-weight': 600, opacity: .75
      });
      lbl.textContent = q.key;
      svg.appendChild(lbl);
    });

    // 网格
    niceTicks(yMin, yMax, 5).forEach(function (v) {
      var y = sy(v);
      if (y < pad.t - 1 || y > pad.t + ph + 1) return;
      svg.appendChild(svgEl('line', { x1: pad.l, x2: pad.l + pw, y1: y, y2: y, stroke: '#e5e7eb' }));
      var t = svgEl('text', { x: pad.l - 9, y: y + 3.5, 'text-anchor': 'end', fill: CHART_COLORS.text, 'font-size': 10.5 });
      t.textContent = fmtNum(v, 1);
      svg.appendChild(t);
    });
    niceTicks(xMin, xMax, 6).forEach(function (v) {
      var x = sx(v);
      if (x < pad.l - 1 || x > pad.l + pw + 1) return;
      svg.appendChild(svgEl('line', { x1: x, x2: x, y1: pad.t, y2: pad.t + ph, stroke: '#eff6ff' }));
      var t = svgEl('text', { x: x, y: pad.t + ph + 16, 'text-anchor': 'middle', fill: CHART_COLORS.text, 'font-size': 10.5 });
      t.textContent = fmtNum(v, 1);
      svg.appendChild(t);
    });

    // 中位线
    svg.appendChild(svgEl('line', { x1: sx(mx), x2: sx(mx), y1: pad.t, y2: pad.t + ph, stroke: '#94a3b8', 'stroke-dasharray': '4 4' }));
    svg.appendChild(svgEl('line', { x1: pad.l, x2: pad.l + pw, y1: sy(my), y2: sy(my), stroke: '#94a3b8', 'stroke-dasharray': '4 4' }));

    // 历史观测云：不连线。数百个季度的逐点连线会互相穿插成乱麻，
    // 点云才能看出分布密度；近期走向另外用一条路径单独表达。
    var n = traj.length;
    traj.forEach(function (p, idx) {
      if (!inRange(p)) return;
      var op = 0.12 + 0.40 * (idx / Math.max(1, n - 1));
      svg.appendChild(svgEl('circle', {
        cx: sx(p[1]), cy: sy(p[2]), r: 1.8, fill: '#2563eb', opacity: op
      }));
    });

    // 近 N 个季度路径（GDP 是季度数据，不能叫「近 N 个月」）
    var RECENT = cfg.recent || 12;
    var recent = traj.slice(Math.max(0, n - RECENT)).filter(inRange);
    if (recent.length > 1) {
      var rd = '';
      for (var q = 0; q < recent.length; q++) {
        rd += (q ? 'L' : 'M') + sx(recent[q][1]).toFixed(1) + ',' + sy(recent[q][2]).toFixed(1);
      }
      svg.appendChild(svgEl('path', {
        d: rd, fill: 'none', stroke: '#2563eb', 'stroke-width': 1.4, opacity: .55,
        'stroke-linejoin': 'round'
      }));
      recent.forEach(function (p) {
        svg.appendChild(svgEl('circle', { cx: sx(p[1]), cy: sy(p[2]), r: 2.2, fill: '#2563eb', opacity: .55 }));
      });
    }

    // 当前点：若最新观测落在 2%–98% 视窗外，退到最近一个可见点，
    // 避免把视窗外的坐标画进图里造成误读。
    var last = traj[n - 1];
    if (!inRange(last)) {
      for (var z = n - 1; z >= 0; z--) {
        if (inRange(traj[z])) { last = traj[z]; break; }
      }
    }
    if (inRange(last)) {
      var cx = sx(last[1]), cy = sy(last[2]);
      svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: 13, fill: '#ef4444', opacity: .12 }));
      svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: 5, fill: '#ef4444', stroke: '#fff', 'stroke-width': 2 }));
      var ann = svgEl('text', {
        x: Math.min(cx + 12, pad.l + pw - 6), y: cy - 11,
        'text-anchor': cx > pad.l + pw - 120 ? 'end' : 'start',
        fill: '#f97316', 'font-size': 11, 'font-weight': 600
      });
      ann.textContent = (last === traj[n - 1] ? '当前 ' : '最近可见 ') + (last[3] || fmtDate(last[0]));
      svg.appendChild(ann);
    }

    // 轴标题
    var ax = svgEl('text', { x: pad.l + pw, y: pad.t + ph + 32, 'text-anchor': 'end', fill: '#94a3b8', 'font-size': 10.5 });
    ax.textContent = 'CPI 同比（%）→';
    svg.appendChild(ax);
    var ay = svgEl('text', { x: pad.l, y: pad.t - 8, 'text-anchor': 'start', fill: '#94a3b8', 'font-size': 10.5 });
    ay.textContent = '实际 GDP 环比折年率（%）↑';
    svg.appendChild(ay);

    // 悬停
    var tip = el('div', { class: 'tip' });
    var overlay = svgEl('rect', { x: pad.l, y: pad.t, width: pw, height: ph, fill: 'transparent' });
    svg.appendChild(overlay);
    var mark = svgEl('circle', { r: 4, fill: 'none', stroke: '#1d4ed8', 'stroke-width': 1.6, opacity: 0 });
    svg.appendChild(mark);
    overlay.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      var scale = rect.width / W;
      var px = (e.clientX - rect.left) / scale, py = (e.clientY - rect.top) / scale;
      var best = Infinity, bi = 0;
      for (var k = 0; k < n; k++) {
        if (!inRange(traj[k])) continue;
        var dx = sx(traj[k][1]) - px, dy = sy(traj[k][2]) - py;
        var dd = dx * dx + dy * dy;
        if (dd < best) { best = dd; bi = k; }
      }
      mark.setAttribute('cx', sx(traj[bi][1]));
      mark.setAttribute('cy', sy(traj[bi][2]));
      mark.setAttribute('opacity', 1);
      tip.innerHTML = '<b>' + esc(traj[bi][3] || fmtDate(traj[bi][0])) + '</b><br>CPI 同比 <b>' + fmtNum(traj[bi][1], 2) + '%</b><br>GDP 增速 <b>' + fmtNum(traj[bi][2], 2) + '%</b>';
      tip.style.left = (sx(traj[bi][1]) * scale) + 'px';
      tip.style.top = (sy(traj[bi][2]) * scale) + 'px';
      tip.classList.add('on');
    });
    overlay.addEventListener('mouseleave', function () {
      mark.setAttribute('opacity', 0);
      tip.classList.remove('on');
    });

    host.appendChild(svg);
    host.appendChild(tip);
  }

  /* ------------------------------------------------------------ 全局状态 */

  var S = {
    view: 'overview',
    catalog: null,
    overview: null,
    cycle: null,
    sg: null,
    sgRegime: null,
    compare: null,
    ixCat: null,
    ixData: null,
    ixIds: null,
    ixYears: 1,
    alData: null,
    alQuad: null,
    crSel: null,
    crBench: 'recent',
    series: null,
    dash: null,
    selId: null,
    metric: 'value',
    years: 10,
    filterGroup: '',
    search: '',
    redraw: null
  };

  function setStatus(kind, text) {
    var dot = $('#statusDot'), tx = $('#statusText');
    dot.className = 'dot' + (kind ? ' ' + kind : '');
    tx.textContent = text;
  }

  /* ------------------------------------------------------------ 反馈 / 命令面板 / 快捷键 */

  var toastTimer = null;
  function toast(msg, kind) {
    var t = $('#toast');
    if (!t) {
      t = el('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = 'toast on' + (kind === 'err' ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, 3200);
  }

  var VIEW_NAMES = {
    overview: '概览', series: '指标库', cycle: '周期定位', signals: '研究信号',
    allocation: '周期配置', cross: '宏观—资产', index: '指数对标', dict: '数据字典'
  };

  function paletteActions() {
    var acts = [];
    Object.keys(VIEW_NAMES).forEach(function (k) {
      acts.push({
        label: '切换到「' + VIEW_NAMES[k] + '」', hint: '视图',
        run: function () { setView(k); toast('已切换到「' + VIEW_NAMES[k] + '」'); }
      });
    });
    acts.push({ label: '应用时间窗口', hint: '概览', run: function () { setView('overview'); applyDashRange(); } });
    acts.push({ label: '重置为最近 15 年', hint: '概览', run: function () { setView('overview'); resetDashRange(); } });
    acts.push({ label: '刷新全部宏观数据', hint: '概览', run: function () {
      S.overview = null; S.cycle = null; S.dash = null; loadOverview(true); toast('正在重新读取数据…');
    } });
    acts.push({ label: '导出当前指标 CSV', hint: '指标库', run: function () { exportCsv(); } });
    acts.push({ label: '刷新当前指标数据', hint: '指标库', run: function () { var b = $('#srRefresh'); if (b) b.click(); } });
    acts.push({ label: '刷新指数行情', hint: '指数对标', run: function () { setView('index'); var b = $('#ixRefresh'); if (b) b.click(); } });
    acts.push({ label: '打开组合回测工作台', hint: '页面', run: function () { location.href = '/backtest'; } });
    acts.push({ label: '查看键盘快捷键', hint: '帮助', run: function () { openHelp(); } });
    return acts;
  }

  function closeOverlay() {
    var m = $('#overlayMask');
    if (m) m.remove();
  }

  function openHelp() {
    closeOverlay();
    var rows = [
      ['打开命令面板', ['Ctrl / ⌘', '+', 'K']],
      ['切换视图（按顺序）', ['1', '…', '8']],
      ['聚焦指标筛选框', ['/']],
      ['显示快捷键说明', ['?']],
      ['关闭弹层', ['Esc']],
      ['选择 / 执行命令', ['↑', '↓', 'Enter']]
    ];
    var mask = el('div', { id: 'overlayMask', class: 'overlay-mask' });
    mask.innerHTML = '<div class="palette" role="dialog" aria-modal="true" aria-label="键盘快捷键">' +
      '<div class="palette-head">键盘快捷键</div>' +
      '<ul class="shortcut-list">' + rows.map(function (r) {
        return '<li><span>' + esc(r[0]) + '</span><span>' + r[1].map(function (k) {
          return (k.length === 1 || k === 'Ctrl / ⌘' || k === 'Esc' || k === 'Enter') ? '<kbd>' + esc(k) + '</kbd>' : esc(k);
        }).join(' ') + '</span></li>';
      }).join('') + '</ul>' +
      '<div class="palette-foot"><span><kbd>Esc</kbd> 关闭</span></div></div>';
    mask.addEventListener('click', function (e) { if (e.target === mask) closeOverlay(); });
    document.body.appendChild(mask);
  }

  var paletteActs = null, paletteIdx = 0, paletteFiltered = [];

  function openPalette() {
    closeOverlay();
    paletteActs = paletteActions();
    paletteIdx = 0;
    var mask = el('div', { id: 'overlayMask', class: 'overlay-mask' });
    mask.innerHTML = '<div class="palette" role="dialog" aria-modal="true" aria-label="命令面板">' +
      '<input class="palette-input" id="paletteInput" type="text" placeholder="输入命令名称，例如 指标库 / 刷新 / 导出…" aria-label="搜索命令" autocomplete="off">' +
      '<div class="palette-list" id="paletteList" role="listbox" aria-label="命令列表"></div>' +
      '<div class="palette-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 执行</span><span><kbd>Esc</kbd> 关闭</span></div></div>';
    mask.addEventListener('click', function (e) { if (e.target === mask) closeOverlay(); });
    document.body.appendChild(mask);
    var inp = $('#paletteInput');
    inp.addEventListener('input', function () { paletteIdx = 0; renderPalette(inp.value); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); paletteIdx = Math.min(paletteIdx + 1, paletteFiltered.length - 1); renderPalette(inp.value); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); paletteIdx = Math.max(paletteIdx - 1, 0); renderPalette(inp.value); }
      else if (e.key === 'Enter') { e.preventDefault(); runPalette(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeOverlay(); }
    });
    renderPalette('');
    inp.focus();
  }

  function renderPalette(q) {
    q = String(q || '').trim().toLowerCase();
    paletteFiltered = paletteActs.filter(function (a) {
      return !q || a.label.toLowerCase().indexOf(q) >= 0 || a.hint.toLowerCase().indexOf(q) >= 0;
    });
    if (paletteIdx >= paletteFiltered.length) paletteIdx = Math.max(0, paletteFiltered.length - 1);
    var list = $('#paletteList');
    if (!paletteFiltered.length) { list.innerHTML = '<div class="palette-empty">没有匹配的命令</div>'; return; }
    list.innerHTML = paletteFiltered.map(function (a, i) {
      return '<button type="button" class="palette-item' + (i === paletteIdx ? ' active' : '') + '" data-i="' + i + '" role="option" aria-selected="' + (i === paletteIdx) + '">' +
        '<span>' + esc(a.label) + '</span><span class="palette-hint">' + esc(a.hint) + '</span></button>';
    }).join('');
    $$('#paletteList .palette-item').forEach(function (b) {
      b.addEventListener('click', function () { paletteIdx = parseInt(b.getAttribute('data-i'), 10); runPalette(); });
    });
    var act = $('#paletteList .palette-item.active');
    if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  }

  function runPalette() {
    var a = paletteFiltered[paletteIdx];
    closeOverlay();
    if (a) a.run();
  }

  function isTyping(e) {
    var t = e.target;
    if (!t) return false;
    var tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }

  function syncPressed() {
    $$('.seg button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.classList.contains('on') ? 'true' : 'false');
    });
  }

  function onGlobalKey(e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'Escape') { closeOverlay(); return; }
    if ($('#overlayMask')) return;
    if (isTyping(e)) return;
    if (e.key === '?') { e.preventDefault(); openHelp(); return; }
    if (e.key === '/') {
      e.preventDefault();
      if (S.view !== 'overview') setView('overview');
      var inp = $('#ovSearch');
      if (inp) { inp.focus(); if (inp.select) inp.select(); }
      return;
    }
    if (/^[1-8]$/.test(e.key)) {
      var keys = Object.keys(VIEW_NAMES);
      var k = keys[parseInt(e.key, 10) - 1];
      if (k) { e.preventDefault(); setView(k); toast('已切换到「' + VIEW_NAMES[k] + '」'); }
    }
  }

  /** 窗口尺寸变化后重绘当前视图的图表（SVG 宽度按容器实测值计算）。 */
  function redrawCurrent() {
    if (S.view === 'overview') { if (S.dash) renderDash(); }
    else if (S.view === 'series') { if (S.series) renderSeries(); }
    else if (S.view === 'cycle') { if (S.cycle) renderCycle(); }
    else if (S.view === 'signals') { if (S.sg) renderSignals(); }
    else if (S.view === 'cross') { if (S.compare) renderRollChart(); }
    else if (S.view === 'index') { if (S.ixData) renderIndex(); }
  }

  /* ------------------------------------------------------------ 概览 */

  function pbar(v) {
    if (v == null || !isFinite(v)) return '<span class="pbar-txt">—</span>';
    var cls = v >= 80 ? 'hi' : (v <= 20 ? 'lo' : '');
    return '<div class="pbar"><div class="pbar-track"><div class="pbar-fill ' + cls +
      '" style="width:' + Math.max(2, Math.min(100, v)).toFixed(0) + '%"></div></div>' +
      '<span class="pbar-txt">' + v.toFixed(0) + '</span></div>';
  }

  /** 把 Promise 包装成 {v, e}，让多个接口可以独立失败。 */
  function settle(p) {
    return p.then(function (v) { return { v: v, e: null }; },
                  function (e) { return { v: null, e: e }; });
  }

  function dashQuery() {
    if (S.dashStart && S.dashEnd) {
      return '/api/macro/dashboard?start=' + encodeURIComponent(S.dashStart) +
        '&end=' + encodeURIComponent(S.dashEnd);
    }
    return '/api/macro/dashboard';
  }

  function applyDashRange() {
    var sy = parseInt($('#ovStartYear').value, 10);
    var ey = parseInt($('#ovEndYear').value, 10);
    if (!sy || !ey) { setStatus('err', '请填写起始年和结束年'); return; }
    if (sy > ey) { setStatus('err', '起始年不能晚于结束年'); return; }
    S.dashStart = sy + '-01-01';
    S.dashEnd = ey + '-12-31';
    setStatus('busy', '更新走势图…');
    api(dashQuery()).then(function (d) {
      S.dash = d;
      setStatus('ok', '已连接');
      renderDash();
      toast('已应用时间窗口：' + sy + '–' + ey);
    }).catch(function () { setStatus('err', '走势图读取失败'); toast('走势图读取失败', 'err'); });
  }

  function resetDashRange() {
    S.dashStart = ''; S.dashEnd = '';
    $('#ovStartYear').value = ''; $('#ovEndYear').value = '';
    setStatus('busy', '更新走势图…');
    api(dashQuery()).then(function (d) {
      S.dash = d;
      setStatus('ok', '已连接');
      renderDash();
      toast('已恢复最近 15 年时间窗口');
    }).catch(function () { setStatus('err', '走势图读取失败'); toast('走势图读取失败', 'err'); });
  }

  function loadOverview(force) {
    if (S.overview && !force) { renderOverview(); return Promise.resolve(); }
    setStatus('busy', '读取指标…');
    return Promise.all([
      settle(api('/api/macro/overview')),
      settle(api('/api/macro/cycle')),
      settle(api(dashQuery()))
    ]).then(function (res) {
      var failed = [];
      if (res[0].v) S.overview = res[0].v; else failed.push('指标快照');
      if (res[1].v) S.cycle = res[1].v; else failed.push('周期定位');
      if (res[2].v) S.dash = res[2].v; else failed.push('走势图');
      if (failed.length) {
        setStatus('err', '部分失败：' + failed.join('/'));
        if (!S.overview) {
          var e0 = res[0].e || res[1].e || res[2].e;
          $('#ovBody').innerHTML = '<tr><td colspan="7">' + errState(e0) + '</td></tr>';
        }
      } else {
        setStatus('ok', '已连接');
      }
      renderOverview();
    });
  }

  function errState(e) {
    return '<div class="state"><h3>无法读取数据</h3><p>' + esc(e.message || e) + '</p>' +
      '<div class="hint">请确认本地服务已启动：在项目目录运行 <code>python webui_server.py</code>，' +
      '然后访问 <code>http://127.0.0.1:8765/</code>。<br>' +
      '若直接用文件方式打开了 HTML，浏览器会因跨源限制拒绝请求。</div></div>';
  }

  function rowById(id) {
    if (!S.overview) return null;
    for (var i = 0; i < S.overview.rows.length; i++) if (S.overview.rows[i].id === id) return S.overview.rows[i];
    return null;
  }

  function renderOverview() {
    var ov = S.overview, cy = S.cycle;
    if (!ov && !cy && !S.dash) return;

    // 顶部四张状态卡
    var cards = [];
    var q = cy ? cy.quadrant : '—';
    var qc = { '过热': 'q-overheat', '复苏': 'q-recovery', '滞胀': 'q-stagflation', '衰退压力': 'q-slowdown' }[q] || '';
    cards.push(
      '<div class="stat-card ' + qc + '">' +
      '<div class="k"><span>经济象限</span><span class="chip">增长 × 通胀</span></div>' +
      '<div class="v">' + esc(q) + '</div>' +
      '<div class="s">增长 <b>' + (cy ? fmtNum(cy.gdp_growth, 2) : '—') + '%</b>' +
      (cy && cy.date ? '（' + quarterLabel(cy.date) + '）' : '') + ' · 通胀 <b>' +
      (cy ? fmtNum(cy.cpi_yoy, 2) : '—') + '%</b>' +
      (cy && cy.cpi_yoy_date ? '（' + cy.cpi_yoy_date.slice(0, 7) + '）' : '') + '</div></div>'
    );

    var cpi = rowById('CPIAUCSL');
    cards.push(
      '<div class="stat-card">' +
      '<div class="k"><span>CPI 同比</span><span class="chip" title="月度指标，观测日 ' + (cpi ? esc(cpi.date) : '') + '">' + (cpi ? esc(cpi.date.slice(0, 7)) : '') + '</span></div>' +
      '<div class="v">' + (cpi ? fmtNum(cpi.yoy, 2) : '—') + '<small>%</small></div>' +
      '<div class="s">同比分位 <b>' + (cpi && cpi.percentile != null ? cpi.percentile.toFixed(0) : '—') + '</b> · 核心 ' +
      (function () { var c = rowById('CPILFESL'); return c ? fmtNum(c.yoy, 2) + '%' : '—'; })() + '</div></div>'
    );

    var ff = rowById('FEDFUNDS');
    cards.push(
      '<div class="stat-card">' +
      '<div class="k"><span>联邦基金利率</span><span class="chip">政策利率</span></div>' +
      '<div class="v">' + (ff ? fmtNum(ff.value, 2) : '—') + '<small>%</small></div>' +
      '<div class="s">同比 <b class="' + signCls(ff && ff.yoy, .01) + '">' +
      (ff ? fmtChg(ff.yoy, 2, ' pp') : '—') + '</b> · 环比 <b class="' + signCls(ff && ff.mom, .01) + '">' +
      (ff ? fmtChg(ff.mom, 2, ' pp') : '—') + '</b></div></div>'
    );

    var sp = rowById('T10Y2Y');
    var inv = sp && sp.value < 0;
    cards.push(
      '<div class="stat-card">' +
      '<div class="k"><span title="10 年期国债收益率 − 2 年期国债收益率；负值表示倒挂（长债利率低于短债）">期限利差（10年−2年）</span><span class="chip ' + (inv ? 'warn' : 'ok') + '">' +
      (inv ? '倒挂' : '正常') + '</span></div>' +
      '<div class="v">' + (sp ? fmtSigned(sp.value, 2) : '—') + '<small>pp</small></div>' +
      '<div class="s">10Y <b>' + (function () { var r = rowById('DGS10'); return r ? fmtNum(r.value, 2) + '%' : '—'; })() +
      '</b> − 2Y <b>' + (function () { var r = rowById('DGS2'); return r ? fmtNum(r.value, 2) + '%' : '—'; })() + '</b></div></div>'
    );
    $('#ovCards').innerHTML = cards.join('');

    // 元信息
    var endDates = ((ov && ov.rows) || []).map(function (r) { return r.date; }).sort();
    $('#ovMeta').innerHTML =
      '指标数 <b>' + (ov ? ov.count : '—') + '</b><br>' +
      '最晚观测日 <b>' + (endDates.length ? endDates[endDates.length - 1] : '—') + '</b><br>' +
      '数据源 <b>FRED</b>';

    renderOverviewTable();
    var notes = ((ov && ov.notes) || []).map(function (t) { return '<li>' + esc(t) + '</li>'; });
    notes.push('<li>「最晚观测日」取全部指标里最晚的一个日期（日频序列最新）；各指标观测日不同——月度指标滞后约 1 个月、季度指标滞后约 1 个季度，具体见下表「观测日」列。</li>');
    notes.push('<li>期限利差 = 10 年期国债收益率 − 2 年期国债收益率；为负表示倒挂（长期利率低于短期利率）。</li>');
    notes.push('<li>变动列以蓝色表示上行、橙色表示下行，仅表示方向，不代表好坏——失业率下降和 GDP 上升的符号含义并不对等。</li>');
    notes.push('<li>历史分位条越靠右，表示当前值在该指标的滚动窗口内越靠高位：比率型指标（利率、失业率等）按原值算，水平型指标（CPI、GDP 等）按同比算；月度 120 期（10 年）、季度 40 期（10 年）、日度 750 期（约 3 年）。窗口长度随频率不同，颜色加深仅提示极端位置。</li>');
    $('#ovNotes').innerHTML = notes.join('');
    renderDash();
  }

  var DASH_COLORS = ['#2563eb', '#f97316', '#10b981', '#8b5cf6', '#ec4899', '#06b6d4', '#eab308'];

  function renderDash() {
    var d = S.dash;
    if (!d) return;
    function toList(obj) {
      return Object.keys(obj.series).map(function (k, i) {
        return { label: k, points: obj.series[k], color: DASH_COLORS[i % DASH_COLORS.length] };
      });
    }
    multiLineChart($('#ovYield'), toList(d.yields), {
      height: 330, yFmt: function (v) { return v.toFixed(1) + '%'; },
      tipFmt: function (v) { return v.toFixed(2) + '%'; }
    });
    multiLineChart($('#ovInfl'), toList(d.inflation), {
      height: 330, yFmt: function (v) { return v.toFixed(0) + '%'; },
      tipFmt: function (v) { return v.toFixed(2) + '%'; }
    });
    $('#ovYieldSub').textContent = '月初观测 · 单位 % · ' + d.yields.start + ' ~ ' + d.yields.end;
    $('#ovInflSub').textContent = '月初观测 · 单位 % · ' + d.inflation.start + ' ~ ' + d.inflation.end;
    S.redraw = redrawCurrent;
  }

  function renderOverviewTable() {
    var ov = S.overview;
    if (!ov) return;
    var rows = ov.rows.filter(function (r) {
      if (S.filterGroup && r.group !== S.filterGroup) return false;
      if (S.search) {
        var q = S.search.toLowerCase();
        if ((r.name + ' ' + r.id + ' ' + r.desc).toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });

    var html = '', lastGroup = null;
    rows.forEach(function (r) {
      if (r.group !== lastGroup) {
        html += '<tr class="grp-row"><td colspan="7">' + esc(r.group) + '</td></tr>';
        lastGroup = r.group;
      }
      var isRate = r.kind === 'rate';
      var yoySuffix = isRate ? ' pp' : '%';
      html += '<tr>' +
        '<td><span class="tname">' + esc(r.name) + '</span><span class="tid">' + esc(r.id) + '</span></td>' +
        '<td class="num">' + fmtNum(r.value) + '</td>' +
        '<td class="tunit">' + esc(r.unit) + '</td>' +
        '<td class="num ' + signCls(r.yoy, .005) + '">' + fmtChg(r.yoy, 2, yoySuffix) + '</td>' +
        '<td class="num ' + signCls(r.mom, .005) + '">' + fmtChg(r.mom, 2, yoySuffix) + '</td>' +
        '<td class="num">' + pbar(r.percentile) + '</td>' +
        '<td class="num" style="color:var(--muted)">' + esc(r.date) + '</td>' +
        '</tr>';
    });
    if (!rows.length) html = '<tr><td colspan="7" class="state">没有匹配的指标。</td></tr>';
    $('#ovBody').innerHTML = html;
  }

  /* ------------------------------------------------------------ 指标库 */

  function loadCatalog() {
    if (S.catalog) return Promise.resolve(S.catalog);
    return api('/api/macro/catalog').then(function (d) { S.catalog = d; return d; });
  }

  function renderRail() {
    var cat = S.catalog;
    if (!cat) return;
    var html = '';
    cat.groups.forEach(function (g) {
      html += '<div class="rail-grp"><h4>' + esc(g.group) + '</h4>';
      g.items.forEach(function (it) {
        html += '<button class="rail-item' + (it.id === S.selId ? ' on' : '') + '" data-id="' + esc(it.id) + '">' +
          '<span>' + esc(it.name) + '</span><em>' + esc(it.freq) + '</em></button>';
      });
      html += '</div>';
    });
    $('#railBody').innerHTML = html;
    $$('#railBody .rail-item').forEach(function (b) {
      b.addEventListener('click', function () { selectSeries(b.getAttribute('data-id')); });
    });
  }

  function selectSeries(id) {
    S.selId = id;
    renderRail();
    var cat = S.catalog;
    var info = null;
    cat.groups.forEach(function (g) { g.items.forEach(function (i) { if (i.id === id) info = i; }); });
    if (info) {
      $('#srTitle').innerHTML = esc(info.name) + ' <span class="chip">' + esc(info.id) + '</span>' +
        ' <span class="chip accent">' + esc(info.freq) + '</span>';
      $('#srDesc').textContent = info.desc;
      $('#srMeta').innerHTML = '单位 <b>' + esc(info.unit) + '</b><br>来源 <b>FRED</b><br>' +
        '<a href="' + esc(info.url) + '" target="_blank" rel="noopener">查看原始页面 ↗</a>';
    }
    setStatus('busy', '读取 ' + id + '…');
    $('#srChart').innerHTML = '<div class="state"><div class="skeleton" style="width:100%;height:300px"></div></div>';
    api('/api/macro/series?id=' + encodeURIComponent(id))
      .then(function (d) {
        S.series = d;
        setStatus('ok', '已连接');
        renderSeries();
      })
      .catch(function (e) {
        setStatus('err', '读取失败');
        $('#srChart').innerHTML = errState(e);
      });
  }

  function seriesPoints(metric) {
    if (!S.series) return [];
    var key = { value: 'points', yoy: 'yoy', mom: 'mom', percentile: 'percentile' }[metric];
    var arr = S.series[key] || [];
    if (S.srStartYear && S.srEndYear) {
      var a = S.srStartYear + '-01-01', b = S.srEndYear + '-12-31';
      return arr.filter(function (p) { return p[0] >= a && p[0] <= b; });
    }
    if (!S.years) return arr;
    var last = arr.length ? parseDate(arr[arr.length - 1][0]) : Date.now();
    var cut = last - S.years * 365.25 * 86400000;
    return arr.filter(function (p) { return parseDate(p[0]) >= cut; });
  }

  function renderSeries() {
    var d = S.series;
    if (!d) return;
    var L = d.latest, u = d.units || {};
    var isRate = d.kind === 'rate';
    var ys = isRate ? ' pp' : '%';

    var stats = [
      ['最新值', fmtNum(L.value), d.meta.unit],
      ['同比 / 变动', fmtSigned(L.yoy, 2, ys), isRate ? '百分点差' : '百分比变化'],
      ['环比 / 变动', fmtSigned(L.mom, 2, ys), isRate ? '百分点差' : '百分比变化'],
      ['历史分位', L.percentile == null ? '—' : L.percentile.toFixed(0), '0 = 最低，100 = 最高'],
      ['观测数', String(d.range.n), '区间内'],
      ['样本区间', d.range.start.slice(0, 7) + ' ~ ' + d.range.end.slice(0, 7), '共 ' + d.range.n + ' 期']
    ];
    $('#srStats').innerHTML = stats.map(function (s) {
      return '<div class="stat-cell"><div class="k">' + esc(s[0]) + '</div>' +
        '<div class="v">' + esc(s[1]) + '</div><div class="u">' + esc(s[2]) + '</div></div>';
    }).join('');

    var pts = seriesPoints(S.metric);
    var cfg = { height: 340, unit: '' };
    if (S.metric === 'value') {
      cfg.unit = d.meta.unit;
      cfg.tipLabel = '原值';
      cfg.zeroLine = isRate;
      cfg.color = '#2563eb';
    } else if (S.metric === 'percentile') {
      cfg.unit = '分位';
      cfg.tipLabel = '分位';
      cfg.refLine = 50; cfg.refLabel = '中位';
      cfg.yFmt = function (v) { return v.toFixed(0); };
      cfg.color = '#3b82f6';
    } else {
      cfg.unit = isRate ? 'pp' : '%';
      cfg.tipLabel = S.metric === 'yoy' ? '同比' : '环比';
      cfg.zeroLine = true;
      cfg.color = '#2563eb';
      cfg.yFmt = function (v) { return fmtNum(v, 1) + (isRate ? '' : '%'); };
    }
    cfg.tipLabel = cfg.tipLabel || '数值';

    lineChart($('#srChart'), pts, cfg);
    S.redraw = redrawCurrent;

    $('#srNotes').innerHTML = (d.notes || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
  }

  function exportCsv() {
    var d = S.series;
    if (!d) return;
    var map = {};
    function put(arr, key) {
      (arr || []).forEach(function (p) {
        var k = p[0];
        if (!map[k]) map[k] = { date: k, value: '', yoy: '', mom: '', percentile: '' };
        map[k][key] = p[1];
      });
    }
    put(d.points, 'value'); put(d.yoy, 'yoy'); put(d.mom, 'mom'); put(d.percentile, 'percentile');
    var keys = Object.keys(map).sort();
    var lines = ['date,value,yoy,mom,percentile'];
    keys.forEach(function (k) {
      var r = map[k];
      lines.push([r.date, r.value, r.yoy, r.mom, r.percentile].map(function (x) {
        return x === '' ? '' : (typeof x === 'number' ? +x.toFixed(6) : x);
      }).join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = d.meta.id + '_' + d.range.end + '.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    toast('已导出 CSV：' + d.meta.id + '_' + d.range.end + '.csv');
  }

  /* ------------------------------------------------------------ 周期定位 */

  function loadCycle(force) {
    if (S.cycle && !force) { renderCycle(); return Promise.resolve(); }
    setStatus('busy', '计算象限…');
    return api('/api/macro/cycle').then(function (d) {
      S.cycle = d;
      setStatus('ok', '已连接');
      renderCycle();
    }).catch(function (e) {
      setStatus('err', '读取失败');
      $('#cyScatter').innerHTML = errState(e);
    });
  }

  function renderCycle() {
    var c = S.cycle;
    if (!c) return;

    scatterChart($('#cyScatter'), c.trajectory, {
      height: 460, xMid: c.cpi_threshold, yMid: c.gdp_threshold,
      recent: c.recent_window || 12
    });
    S.redraw = redrawCurrent;

    var qc = { '过热': 'q-overheat', '复苏': 'q-recovery', '滞胀': 'q-stagflation', '衰退压力': 'q-slowdown' }[c.quadrant] || '';
    $('#cyQuadrant').textContent = c.quadrant;
    $('#cyChip').className = 'chip ' + (c.quadrant === '过热' ? 'warn' : c.quadrant === '复苏' ? 'ok' : 'accent');
    $('#cyChip').textContent = c.growth + ' · ' + c.inflation;

    $('#cyDetail').innerHTML =
      '<div>增长方向 <b>' + esc(c.growth) + '</b>：GDP 增速 <b>' + fmtNum(c.gdp_growth, 2) +
      '%</b>，历史中位 <b>' + fmtNum(c.gdp_threshold, 2) + '%</b></div>' +
      '<div>通胀水平 <b>' + esc(c.inflation) + '</b>：CPI 同比 <b>' + fmtNum(c.cpi_yoy, 2) +
      '%</b>，历史中位 <b>' + fmtNum(c.cpi_threshold, 2) + '%</b></div>' +
      '<div style="color:var(--muted);font-size:11.5px">GDP 观测 ' + esc(c.date) + '；CPI 观测 ' + esc(c.cpi_yoy_date) + '</div>';

    var total = 0;
    Object.keys(c.quadrant_counts).forEach(function (k) { total += c.quadrant_counts[k]; });
    var lg = Object.keys(QUAD).map(function (k) {
      var n = c.quadrant_counts[k] || 0;
      var pct = total ? (n / total * 100) : 0;
      return '<div class="q-row' + (k === c.quadrant ? ' now' : '') + '">' +
        '<span class="q-swatch" style="background:' + QUAD[k].color + '"></span>' +
        '<span class="q-name">' + esc(k) + '</span>' +
        '<span class="q-cond">' + esc(QUAD[k].cond) + '</span>' +
        '<span class="q-count">' + n + ' 季 · ' + pct.toFixed(0) + '%</span></div>';
    }).join('');
    $('#cyLegend').innerHTML = lg;

    $('#cyNotes').innerHTML = (c.notes || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
    $('#cyMeta').innerHTML = '轨迹 <b>' + (c.trajectory_span ? c.trajectory_span[0] + ' ~ ' + c.trajectory_span[1] : '—') +
      '</b><br>观测 <b>' + c.trajectory.length + '</b> 个季度<br>定位 <b>' + esc(c.quadrant) + '</b>';

    lineChart($('#cyGdp'), c.gdp_history, {
      height: 220, unit: '%', zeroLine: true, color: '#10b981',
      tipLabel: 'GDP 增速', yFmt: function (v) { return fmtNum(v, 0) + '%'; }
    });
    lineChart($('#cyCpi'), c.cpi_yoy_history, {
      height: 220, unit: '%', color: '#ef4444',
      tipLabel: 'CPI 同比', yFmt: function (v) { return fmtNum(v, 0) + '%'; }
    });
  }

  /* ------------------------------------------------------------ 指数对标 */

  var IX_COLORS = {
    'sh000001': '#ef4444', 'sh000300': '#f59e0b', 'sh000905': '#8b5cf6',
    'sh000016': '#f59e0b', 'sz399001': '#ec4899', 'sz399006': '#f43f5e',
    '.IXIC': '#2563eb', '.NDX': '#10b981', '.INX': '#3b82f6', '.DJI': '#64748b'
  };

  function loadIndex(force) {
    var ready = function () {
      renderIxPicker();
      loadIndexData(force);
    };
    if (S.ixCat) { ready(); return Promise.resolve(); }
    setStatus('busy', '读取指数目录…');
    return api('/api/index/catalog').then(function (d) {
      S.ixCat = d;
      if (!S.ixIds) S.ixIds = (d.default_ids || []).slice();
      setStatus('ok', '已连接');
      ready();
    }).catch(function (e) {
      setStatus('err', '读取失败');
      $('#ixPicker').innerHTML = errState(e);
    });
  }

  function renderIxPicker() {
    var cat = S.ixCat;
    if (!cat) return;
    $('#ixPicker').innerHTML = '<div class="ix-groups">' + cat.groups.map(function (g) {
      return '<div class="ix-group"><h4>' + esc(g.market) + '</h4><div class="ix-chips">' +
        g.items.map(function (it) {
          var on = S.ixIds.indexOf(it.id) >= 0;
          return '<button class="ix-chip' + (on ? ' on' : '') + '" data-id="' + esc(it.id) + '">' +
            '<span class="sq" style="background:' + (IX_COLORS[it.id] || '#3b82f6') + '"></span>' +
            esc(it.name) + '<small>' + esc(it.symbol) + '</small></button>';
        }).join('') + '</div></div>';
    }).join('') + '</div>';

    $$('#ixPicker .ix-chip').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-id');
        var i = S.ixIds.indexOf(id);
        if (i >= 0) {
          if (S.ixIds.length <= 2) { alert('至少保留两个指数才能对比'); return; }
          S.ixIds.splice(i, 1);
        } else {
          if (S.ixIds.length >= 10) { alert('最多同时对比 10 个指数'); return; }
          S.ixIds.push(id);
        }
        renderIxPicker();
        loadIndexData(true);
      });
    });
  }

  function loadIndexData(force) {
    if (!S.ixIds || S.ixIds.length < 2) return;
    setStatus('busy', '取指数行情…');
    var q = '/api/index/compare?ids=' + encodeURIComponent(S.ixIds.join(',')) +
      '&years=' + S.ixYears + (force ? '&refresh=1' : '');
    api(q).then(function (d) {
      S.ixData = d;
      setStatus('ok', '已连接');
      renderIndex();
    }).catch(function (e) {
      setStatus('err', '行情失败');
      $('#ixChart').innerHTML = errState(e);
      $('#ixBody').innerHTML = '<tr><td colspan="9" class="state">' + esc(e.message || e) + '</td></tr>';
    });
  }

  function renderIndex() {
    var d = S.ixData;
    if (!d) return;
    var seriesList = d.rows.slice().reverse().map(function (r) {
      return {
        label: r.name, color: IX_COLORS[r.id] || '#3b82f6',
        points: d.points[r.id] || []
      };
    });
    var lastVals = {};
    d.rows.forEach(function (r) {
      var pts = d.points[r.id] || [];
      lastVals[r.id] = pts.length ? pts[pts.length - 1][1] : null;
    });
    multiLineChart($('#ixChart'), seriesList, {
      height: 390,
      refLine: 100, refLabel: '起点 100',
      yFmt: function (v) { return fmtNum(v, 0); },
      legendFmt: function (v) { return fmtNum(v, 1); },
      tipFmt: function (v) { return fmtNum(v, 2) + ' (' + fmtSigned(v - 100, 1, '%') + ')'; }
    });
    $('#ixChartSub').textContent = '起点 = 100 · ' + d.range.start + ' 至 ' + d.range.end +
      ' · ' + d.range.days + ' 个共同交易日';

    $('#ixBody').innerHTML = d.rows.map(function (r, i) {
      return '<tr>' +
        '<td class="rank-num">' + (i + 1) + '</td>' +
        '<td><span class="q-swatch" style="display:inline-block;margin-right:8px;background:' +
        (IX_COLORS[r.id] || '#3b82f6') + '"></span><span class="tname">' + esc(r.name) +
        '</span><span class="tid">' + esc(r.id) + '</span></td>' +
        '<td><span class="chip">' + esc(r.market) + '</span></td>' +
        '<td class="num">' + fmtNum(r.last, 2) + '</td>' +
        '<td class="num ' + (r.total > 0 ? 'pos' : 'neg') + '">' + fmtSigned(r.total, 2, '%') + '</td>' +
        '<td class="num ' + (r.annual > 0 ? 'pos' : 'neg') + '">' + fmtSigned(r.annual, 2, '%') + '</td>' +
        '<td class="num">' + fmtNum(r.vol, 2) + '%</td>' +
        '<td class="num neg">' + fmtNum(r.max_dd, 2) + '%</td>' +
        '<td class="num ' + (r.sharpe > 0 ? 'pos' : 'neg') + '">' +
        (r.sharpe == null ? '—' : fmtNum(r.sharpe, 2)) + '</td>' +
        '</tr>';
    }).join('');

    $('#ixNotes').innerHTML = (d.notes || []).map(function (t) {
      return '<li>' + esc(t) + '</li>';
    }).join('');
    $('#ixMeta').innerHTML = '共同交易日 <b>' + d.range.days + '</b><br>' +
      '区间 <b>' + d.range.start + '</b><br>至 <b>' + d.range.end + '</b>';
    $('#ixRankSub').textContent = '按区间累计收益降序 · 年化按真实日历跨度 · 起点归一化为 100';

    S.redraw = redrawCurrent;
  }

  /* ------------------------------------------------------------ 研究信号 */

  function loadSignals() {
    if (S.sg) { renderSignals(); return Promise.resolve(); }
    setStatus('busy', '计算研究信号…');
    return Promise.all([
      settle(api('/api/macro/signals')),
      settle(api('/api/macro/regimes'))
    ]).then(function (res) {
      if (res[0].v) S.sg = res[0].v;
      if (res[1].v) S.sgRegime = res[1].v;
      if (!S.sg) { setStatus('err', '读取失败'); $('#sgCards').innerHTML = errState(res[0].e); return; }
      setStatus(res[1].v ? 'ok' : 'err', res[1].v ? '已连接' : '象限分析失败');
      renderSignals();
    });
  }

  function renderSignals() {
    var d = S.sg;
    if (!d) return;
    var p = d.parts || {};
    var rr = p.real_rate, sahm = p.sahm, cv = p.curve, fr = p.freshness;
    var cards = [];

    cards.push('<div class="stat-card">' +
      '<div class="k"><span>10 年期实际利率</span><span class="chip">' + (rr ? esc(rr.date) : '') + '</span></div>' +
      '<div class="v">' + (rr ? fmtNum(rr.real, 2) : '—') + '<small>%</small></div>' +
      '<div class="s">名义 <b>' + (rr ? fmtNum(rr.nominal, 2) : '—') + '%</b> · 通胀预期 <b>' +
      (rr ? fmtNum(rr.breakeven, 2) : '—') + '%</b></div></div>');

    cards.push('<div class="stat-card' + (sahm && sahm.triggered ? ' q-overheat' : '') + '">' +
      '<div class="k"><span>Sahm 衰退指标</span><span class="chip ' + (sahm && sahm.triggered ? 'warn' : 'ok') + '">' +
      (sahm && sahm.triggered ? '已触发' : '未触发') + '</span></div>' +
      '<div class="v">' + (sahm ? fmtNum(sahm.value, 2) : '—') + '<small>pp</small></div>' +
      '<div class="s">触发线 <b>0.50</b> · ' + (sahm ? esc(sahm.date) : '—') + '</div></div>');

    var inv = cv && cv.inverted;
    cards.push('<div class="stat-card' + (inv ? ' q-stagflation' : '') + '">' +
      '<div class="k"><span>期限利差 10Y−3M</span><span class="chip ' + (inv ? 'warn' : 'ok') + '">' +
      (inv ? '倒挂' : '正常') + '</span></div>' +
      '<div class="v">' + (cv ? fmtSigned(cv.spread_10y3m, 2) : '—') + '<small>pp</small></div>' +
      '<div class="s">10Y <b>' + (cv ? fmtNum(cv.y10, 2) : '—') + '%</b> · 3M <b>' +
      (cv ? fmtNum(cv.m3, 2) : '—') + '%</b></div></div>');

    var staleN = fr ? fr.rows.filter(function (r) { return r.stale; }).length : 0;
    cards.push('<div class="stat-card">' +
      '<div class="k"><span>数据新鲜度</span><span class="chip ' + (staleN ? 'warn' : 'ok') + '">' +
      (staleN ? staleN + ' 项滞后' : '全部及时') + '</span></div>' +
      '<div class="v">' + (fr ? fr.rows.length : '—') + '<small>条序列</small></div>' +
      '<div class="s">基准日 <b>' + (fr ? esc(fr.asof) : '—') + '</b></div></div>');

    $('#sgCards').innerHTML = cards.join('');

    if (rr) {
      lineChart($('#sgReal'), rr.points, {
        height: 230, unit: '%', zeroLine: true, color: '#2563eb',
        tipLabel: '实际利率', yFmt: function (v) { return fmtNum(v, 1) + '%'; }
      });
      $('#sgRealNotes').innerHTML = rr.notes.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
    }

    if (cv) {
      multiLineChart($('#sgCurve'), [
        { label: '10Y−3M', color: '#2563eb', points: cv.points.map(function (x) { return [x[0], x[1]]; }) },
        { label: '10Y−2Y', color: '#ef4444', points: cv.points.map(function (x) { return [x[0], x[2]]; }) }
      ], {
        height: 230, zeroLine: true,
        yFmt: function (v) { return fmtNum(v, 1); },
        tipFmt: function (v) { return fmtNum(v, 2) + ' pp'; }
      });
      $('#sgCurveNotes').innerHTML = cv.notes.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
      $('#sgInvBody').innerHTML = cv.inversions.length
        ? cv.inversions.slice().reverse().map(function (e) {
            return '<tr><td>' + esc(e.start) + '</td><td>' + esc(e.end) + '</td>' +
              '<td class="num">' + e.months + '</td></tr>';
          }).join('')
        : '<tr><td colspan="3" class="state">没有记录到倒挂区间。</td></tr>';
    }

    if (sahm) {
      $('#sgSahmChip').className = 'chip ' + (sahm.triggered ? 'warn' : 'ok');
      $('#sgSahmChip').textContent = (sahm.triggered ? '触发' : '未触发') + ' · 阈值 ' + sahm.threshold;
      lineChart($('#sgSahm'), sahm.points, {
        height: 230, unit: 'pp', color: '#f59e0b', yMax: 3,
        refLine: sahm.threshold, refLabel: '触发线 0.50',
        tipLabel: 'Sahm', yFmt: function (v) { return v.toFixed(2); }
      });
      var sn = sahm.notes.map(function (t) { return '<li>' + esc(t) + '</li>'; });
      var peak = sahm.points.reduce(function (a, b) { return b[1] > a[1] ? b : a; }, sahm.points[0]);
      if (peak && peak[1] > 3) {
        sn.push('<li>历史峰值 <b>' + fmtNum(peak[1], 2) + '</b>（' + esc(peak[0]) +
          '）超出图上 3.00 的显示上限，未绘制。保留该上限是为了让 0.50 触发线和常态波动可读。</li>');
      }
      $('#sgSahmNotes').innerHTML = sn.join('');
    }

    if (fr) {
      $('#sgFreshSub').textContent = '基准日 ' + fr.asof + ' · 阈值 日度>' +
        fr.thresholds['日度'] + ' / 月度>' + fr.thresholds['月度'] + ' / 季度>' + fr.thresholds['季度'] + ' 天';
      $('#sgFreshBody').innerHTML = fr.rows.map(function (r) {
        return '<tr' + (r.stale ? ' style="background:#fdf5e7"' : '') + '>' +
          '<td class="tname">' + esc(r.name) + '<span class="tid">' + esc(r.id) + '</span></td>' +
          '<td>' + esc(r.freq) + '</td>' +
          '<td class="num" style="color:var(--muted)">' + esc(r.date || '—') + '</td>' +
          '<td class="num">' + (r.lag_days == null ? '—' : r.lag_days + ' 天') + '</td></tr>';
      }).join('');
    }

    var errs = d.errors || [];
    $('#sgMeta').innerHTML = '信号 <b>' + Object.keys(p).length + '</b><br>' +
      '序列 <b>' + (fr ? fr.rows.length : '—') + '</b><br>' +
      '异常 <b>' + errs.length + '</b>' +
      (errs.length ? '<br><span style="color:var(--down)">' + esc(errs[0]) + '</span>' : '');
    var rg = S.sgRegime;
    if (rg && rg.ok && rg.rows && rg.rows.length) {
      $('#sgRegimeSub').textContent = rg.portfolio + ' · ' + rg.span;
      $('#sgRegimeBody').innerHTML = rg.rows.map(function (r) {
        var c = (QUAD[r.quadrant] || {}).color || '#475569';
        return '<tr>' +
          '<td><span class="q-swatch" style="display:inline-block;margin-right:8px;background:' + c + '"></span>' +
          '<span class="tname">' + esc(r.quadrant) + '</span></td>' +
          '<td class="num">' + r.n + '</td>' +
          '<td class="num ' + (r.annualized > 0 ? 'pos' : 'neg') + '">' + fmtSigned(r.annualized, 2, '%') + '</td>' +
          '<td class="num ' + (r.avg_quarter > 0 ? 'pos' : 'neg') + '">' + fmtSigned(r.avg_quarter, 2, '%') + '</td>' +
          '<td class="num">' + fmtNum(r.vol, 2) + '%</td>' +
          '<td class="num">' + fmtNum(r.win_rate, 1) + '%</td>' +
          '<td class="num neg">' + fmtNum(r.worst, 2) + '%</td>' +
          '</tr>';
      }).join('');
      $('#sgRegimeNotes').innerHTML = rg.notes.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
    } else if (rg && !rg.ok) {
      $('#sgRegimeBody').innerHTML = '<tr><td colspan="7" class="state">' + esc(rg.error) + '</td></tr>';
    }

    S.redraw = redrawCurrent;
  }

  /* ------------------------------------------------------------ 周期配置 */

  var AL_COLORS = {'股票': '#ef4444', '长期国债': '#2563eb', '黄金': '#8b5cf6', '现金': '#3b82f6'};
  var AL_QUADS = ['复苏', '过热', '滞胀', '衰退压力'];

  function loadAllocation() {
    if (S.alData) { renderAllocation(); return Promise.resolve(); }
    setStatus('busy', '计算周期配置…');
    return api('/api/macro/asset-quadrant').then(function (d) {
      S.alData = d;
      S.alQuad = d.current.quadrant;
      setStatus('ok', '已连接');
      renderAllocation();
    }).catch(function (e) {
      setStatus('err', '读取失败');
      $('#alCards').innerHTML = errState(e);
    });
  }

  function renderAllocation() {
    var d = S.alData;
    if (!d || !d.ok) return;
    var c = d.current;
    var qc = {'过热': 'q-overheat', '复苏': 'q-recovery', '滞胀': 'q-stagflation', '衰退压力': 'q-slowdown'}[c.quadrant] || '';
    var best = (d.by_quadrant[c.quadrant] || [])[0];

    $('#alCards').innerHTML = [
      '<div class="stat-card ' + qc + '">' +
        '<div class="k"><span>当前象限</span><span class="chip">' + esc(c.date) + '</span></div>' +
        '<div class="v">' + esc(c.quadrant) + '</div>' +
        '<div class="s">' + esc(c.growth) + ' · ' + esc(c.inflation) + '</div></div>',
      '<div class="stat-card">' +
        '<div class="k"><span>增长 · GDP 环比折年率</span><span class="chip">季度</span></div>' +
        '<div class="v">' + fmtNum(c.gdp_growth, 2) + '<small>%</small></div>' +
        '<div class="s">历史中位比较判定方向</div></div>',
      '<div class="stat-card">' +
        '<div class="k"><span>通胀 · CPI 同比</span><span class="chip">月度</span></div>' +
        '<div class="v">' + fmtNum(c.cpi_yoy, 2) + '<small>%</small></div>' +
        '<div class="s">历史中位比较判定水平</div></div>',
      '<div class="stat-card">' +
        '<div class="k"><span>该象限历史领先资产</span><span class="chip accent">年化收益</span></div>' +
        '<div class="v">' + (best ? esc(best.asset) : '—') + '</div>' +
        '<div class="s">' + (best ? fmtSigned(best.annualized, 2, '%') + ' · n=' + best.n : '样本不足') + '</div></div>',
    ].join('');

    $('#alMeta').innerHTML = '象限 <b>' + esc(c.quadrant) + '</b><br>归因区间 <b>' + esc(d.span) + '</b><br>资产 <b>' + d.assets.length + '</b> 类';
    $('#alNotes').innerHTML = (d.notes || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');

    renderAlRank();
    renderAlMatrix();
  }

  function renderAlRank() {
    var d = S.alData;
    if (!d) return;
    var q = S.alQuad;
    var rows = d.by_quadrant[q] || [];
    $('#alRankTitle').textContent = q + ' · 资产历史排序';
    $('#alRankSub').textContent = d.span + ' · 按年化收益降序 · 收益按上一季度象限归类';
    $$('#alQuad button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-q') === q);
    });
    $('#alBody').innerHTML = rows.length ? rows.map(function (r, i) {
      return '<tr>' +
        '<td class="rank-num">' + (i + 1) + '</td>' +
        '<td><span class="q-swatch" style="display:inline-block;margin-right:8px;background:' +
        (AL_COLORS[r.asset] || '#3b82f6') + '"></span><span class="tname">' + esc(r.asset) + '</span></td>' +
        '<td class="num">' + r.n + '</td>' +
        '<td class="num ' + (r.annualized > 0 ? 'pos' : 'neg') + '">' + fmtSigned(r.annualized, 2, '%') + '</td>' +
        '<td class="num ' + (r.excess_annual > 0 ? 'pos' : 'neg') + '">' + fmtSigned(r.excess_annual, 2, '%') + '</td>' +
        '<td class="num">' + fmtNum(r.vol_annual, 2) + '%</td>' +
        '<td class="num neg">' + fmtNum(r.worst, 2) + '%</td>' +
        '<td class="num">' + fmtNum(r.win_rate, 1) + '%</td>' +
        '<td class="num ' + (r.sharpe > 0 ? 'pos' : r.sharpe < 0 ? 'neg' : 'flat') + '">' +
        fmtNum(r.sharpe, 2) + '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="9" class="state">该象限样本不足。</td></tr>';
  }

  function renderAlMatrix() {
    var d = S.alData;
    if (!d) return;
    var bestByQuad = {};
    AL_QUADS.forEach(function (q) {
      var rows = d.by_quadrant[q] || [];
      bestByQuad[q] = rows.length ? rows[0].asset : null;
    });
    $('#alMatrixBody').innerHTML = d.assets.map(function (a) {
      return '<tr><td><span class="q-swatch" style="display:inline-block;margin-right:8px;background:' +
        (AL_COLORS[a] || '#3b82f6') + '"></span><span class="tname">' + esc(a) + '</span></td>' +
        AL_QUADS.map(function (q) {
          var row = (d.by_quadrant[q] || []).filter(function (r) { return r.asset === a; })[0];
          var best = bestByQuad[q] === a;
          return '<td class="num matrix-cell' + (best ? ' best' : '') + '" data-q="' + esc(q) + '" ' +
            'style="color:' + (row && row.annualized > 0 ? 'var(--up)' : 'var(--down)') + '">' +
            (row ? fmtSigned(row.annualized, 1, '%') : '—') + '</td>';
        }).join('') + '</tr>';
    }).join('');

    $$('#alMatrix thead th[data-q]').forEach(function (th) {
      th.classList.add('matrix-q');
      th.classList.toggle('on', th.getAttribute('data-q') === S.alQuad);
      th.addEventListener('click', function () {
        S.alQuad = th.getAttribute('data-q');
        renderAlRank(); renderAlMatrix();
      });
    });
    $$('#alMatrixBody .matrix-cell').forEach(function (td) {
      td.addEventListener('click', function () {
        S.alQuad = td.getAttribute('data-q');
        renderAlRank(); renderAlMatrix();
      });
    });
  }

  /* ------------------------------------------------------------ 宏观—资产 */

  function loadCompare() {
    if (S.compare) { renderCompare(); return Promise.resolve(); }
    setStatus('busy', '计算相关性…');
    return api('/api/macro/compare').then(function (d) {
      S.compare = d;
      setStatus('ok', '已连接');
      renderCompare();
    }).catch(function (e) {
      setStatus('err', '读取失败');
      $('#crBody').innerHTML = '<tr><td colspan="6">' + errState(e) + '</td></tr>';
    });
  }

  function corrCell(c) {
    if (!c) return '<span class="flat">—</span>';
    return '<div class="corr-cell"><b class="' + (c.r > 0 ? 'pos' : 'neg') + '">' +
      (c.r > 0 ? '+' : '') + c.r.toFixed(3) + '</b><small>n=' + c.n + '</small></div>';
  }

  function stability(l, r) {
    if (!l || !r) return '<span class="chip">单一基准</span>';
    if (l.r * r.r < 0) return '<span class="chip bad">符号相反</span>';
    if (Math.abs(l.r - r.r) >= 0.15) return '<span class="chip warn">样本敏感</span>';
    return '<span class="chip ok">方向一致</span>';
  }

  function renderCompare() {
    var d = S.compare;
    if (!d) return;

    // 两个基准的信息卡，长样本显式标出数据陈旧
    var benches = d.benches || {};
    $('#crBenches').innerHTML = Object.keys(benches).map(function (k) {
      var b = benches[k];
      return '<div class="bench-card' + (b.stale ? ' stale' : '') + '">' +
        '<div class="k"><span>' + esc(b.label) + '</span>' +
        (b.stale ? '<span class="chip warn">数据止于 ' + esc(b.end) + '</span>'
                 : '<span class="chip ok">已更新至 ' + esc(b.end) + '</span>') + '</div>' +
        '<div class="v">' + esc(b.span) + '</div>' +
        '<div class="d">' + esc(b.detail) + ' · ' + esc(b.basis) + '</div></div>';
    }).join('');

    var items = d.items || [];
    if (!items.length) {
      $('#crBody').innerHTML = '<tr><td colspan="6" class="state">样本不足，无法计算。</td></tr>';
    } else {
      $('#crBody').innerHTML = items.map(function (it, i) {
        var l = it.corr.long, r = it.corr.recent;
        return '<tr class="cr-row' + (i === S.crSel ? ' sel' : '') + '" data-i="' + i + '">' +
          '<td class="tname">' + esc(it.macro) + '<span class="tid">' + esc(it.id) + '</span></td>' +
          '<td><span class="chip">' + (it.transform === 'yoy' ? '同比' : '原值') + '</span></td>' +
          '<td class="num">' + corrCell(l) + '</td>' +
          '<td class="num">' + corrCell(r) + '</td>' +
          '<td>' + stability(l, r) + '</td>' +
          '<td class="num" style="color:var(--muted)">' +
          (r ? esc(r.start) + ' ~ ' + esc(r.end) : '—') + '</td>' +
          '</tr>';
      }).join('');
      $$('#crBody .cr-row').forEach(function (row) {
        row.addEventListener('click', function () {
          S.crSel = parseInt(row.getAttribute('data-i'), 10);
          $$('#crBody .cr-row').forEach(function (x) { x.classList.remove('sel'); });
          row.classList.add('sel');
          renderRollChart();
        });
      });
    }

    var notes = (d.notes || []).map(function (t) { return '<li>' + esc(t) + '</li>'; });
    if (items.length) {
      var maxRecent = items.reduce(function (m, x) {
        return Math.max(m, x.corr.recent ? Math.abs(x.corr.recent.r) : 0);
      }, 0);
      var divergent = items.filter(function (x) {
        var l = x.corr.long, r = x.corr.recent;
        return l && r && (l.r * r.r < 0 || Math.abs(l.r - r.r) >= 0.15);
      });
      notes.unshift('<li><b>本次结果：</b>近样本（FRED SP500）中绝对值最大为 ' + maxRecent.toFixed(3) +
        '。' + divergent.length + ' 项在两个基准间出现符号相反或明显量级差异，' +
        (divergent.length ? '这些结论对样本期敏感，不宜据此下判断。' : '其余项方向大体一致。') + '</li>');
    }
    $('#crNotes').innerHTML = notes.join('');
    $('#crMeta').innerHTML = '对照项 <b>' + items.length + '</b><br>基准 <b>2 个</b><br>窗口 <b>5 年滚动</b>';

    if (S.crSel == null || S.crSel >= items.length) S.crSel = 0;
    renderRollChart();
  }

  function renderRollChart() {
    var d = S.compare;
    if (!d || !d.items || !d.items[S.crSel]) return;
    var it = d.items[S.crSel];
    var b = (d.benches || {})[S.crBench];
    var pts = (it.rolling || {})[S.crBench] || [];
    $('#crRollTitle').textContent = it.macro + ' · 滚动相关性';
    $('#crRollSub').textContent = b ? (b.label + ' · 5 年窗口 · ' + b.span) : '5 年窗口';
    lineChart($('#crRollChart'), pts, {
      height: 250, unit: '相关系数', zeroLine: true, color: '#2563eb',
      tipLabel: '相关系数', yFmt: function (v) { return v.toFixed(2); }
    });
    if (S.view === 'cross') S.redraw = redrawCurrent;
  }

  /* ------------------------------------------------------------ 数据字典 */

  function loadDict() {
    loadCatalog().then(function (cat) {
      var html = '';
      cat.groups.forEach(function (g) {
        g.items.forEach(function (it) {
          html += '<tr>' +
            '<td><a class="dict-id" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.id) + '</a></td>' +
            '<td class="tname">' + esc(it.name) + '</td>' +
            '<td><span class="chip">' + esc(it.group) + '</span></td>' +
            '<td>' + esc(it.freq) + '</td>' +
            '<td class="tunit">' + esc(it.unit) + '</td>' +
            '<td style="color:var(--ink2)">' + esc(it.desc) + '</td>' +
            '</tr>';
        });
      });
      $('#dcBody').innerHTML = html;
      $('#dcSub').textContent = '共 ' + cat.count + ' 条序列，分 ' + cat.groups.length + ' 组';
      $('#dcMeta').innerHTML = '序列 <b>' + cat.count + '</b><br>分组 <b>' + cat.groups.length + '</b><br>来源 <b>FRED</b>';
      $('#dcSource').innerHTML = esc(cat.source) + '。<br>' + esc(cat.note) +
        '<br>FRED 序列的使用须遵守圣路易斯联储的再分发条款；本工具仅在本地展示，未做二次分发。';
    }).catch(function (e) {
      $('#dcBody').innerHTML = '<tr><td colspan="6">' + errState(e) + '</td></tr>';
    });
  }

  /* ------------------------------------------------------------ 视图切换 */

  function setView(v) {
    var valid = ['overview', 'series', 'cycle', 'signals', 'allocation', 'cross', 'index', 'dict'];
    if (valid.indexOf(v) < 0) v = 'overview';
    S.view = v;
    if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
    $$('.view').forEach(function (s) { s.hidden = s.id !== 'view-' + v; });
    $$('#nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === v); });
    window.scrollTo(0, 0);
    if (v === 'overview') loadOverview();
    else if (v === 'series') {
      loadCatalog().then(function () {
        renderRail();
        if (!S.selId) {
          var first = S.catalog.groups[0].items[0];
          selectSeries(first.id);
        } else renderSeries();
      }).catch(function (e) { $('#railBody').innerHTML = errState(e); });
    }
    else if (v === 'cycle') loadCycle();
    else if (v === 'signals') loadSignals();
    else if (v === 'allocation') loadAllocation();
    else if (v === 'cross') loadCompare();
    else if (v === 'index') loadIndex();
    else if (v === 'dict') loadDict();
  }

  /* ------------------------------------------------------------ 事件绑定 */

  function bind() {
    $$('#nav button').forEach(function (b) {
      b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
    });

    $('#ovSearch').addEventListener('input', function (e) {
      S.search = e.target.value.trim();
      renderOverviewTable();
    });
    $$('#ovFilter button').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#ovFilter button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        S.filterGroup = b.getAttribute('data-g');
        renderOverviewTable();
      });
    });

    $('#ovApplyRange').addEventListener('click', applyDashRange);
    $('#ovResetRange').addEventListener('click', resetDashRange);

    $$('#srMetric button').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#srMetric button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        S.metric = b.getAttribute('data-m');
        renderSeries();
      });
    });
    $$('#srRange button').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#srRange button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        S.years = parseInt(b.getAttribute('data-y'), 10);
        S.srStartYear = null; S.srEndYear = null;
        $('#srStartYear').value = ''; $('#srEndYear').value = '';
        renderSeries();
      });
    });
    $('#srApplyRange').addEventListener('click', function () {
      var sy = parseInt($('#srStartYear').value, 10);
      var ey = parseInt($('#srEndYear').value, 10);
      if (!sy || !ey || sy > ey) { setStatus('err', '请填写有效的起止年份'); return; }
      S.srStartYear = sy; S.srEndYear = ey;
      $$('#srRange button').forEach(function (x) { x.classList.remove('on'); });
      renderSeries();
      toast('已应用时间范围：' + sy + '–' + ey);
    });
    $$('#crRollBench button').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#crRollBench button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        S.crBench = b.getAttribute('data-b');
        renderRollChart();
      });
    });
    $$('#alQuad button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.alQuad = b.getAttribute('data-q');
        renderAlRank(); renderAlMatrix();
      });
    });
    $$('#ixRange button').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#ixRange button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        S.ixYears = parseFloat(b.getAttribute('data-y'));
        if (S.view === 'index') loadIndexData(true);
      });
    });
    $('#ixRefresh').addEventListener('click', function () {
      if (S.view === 'index') loadIndexData(true);
    });
    $('#srCsv').addEventListener('click', exportCsv);
    $('#srRefresh').addEventListener('click', function () {
      if (!S.selId) return;
      setStatus('busy', '刷新 ' + S.selId + '…');
      api('/api/macro/series?id=' + encodeURIComponent(S.selId) + '&refresh=1')
        .then(function (d) { S.series = d; setStatus('ok', '已刷新'); renderSeries(); toast('已刷新 ' + S.selId + ' 数据'); })
        .catch(function (e) { setStatus('err', '刷新失败'); toast('刷新失败：' + e.message, 'err'); });
    });

    $('#openPalette').addEventListener('click', openPalette);
    $('#openHelp').addEventListener('click', openHelp);
    document.addEventListener('keydown', onGlobalKey);
    document.addEventListener('click', function () { setTimeout(syncPressed, 0); });

    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () { if (S.redraw) S.redraw(); }, 220);
    });
  }

  /* ------------------------------------------------------------ 启动 */

  document.addEventListener('DOMContentLoaded', function () {
    bind();
    syncPressed();
    window.addEventListener('hashchange', function () {
      var v = location.hash.replace('#', '');
      if (v && v !== S.view) setView(v);
    });
    setView(location.hash.replace('#', '') || 'overview');
  });
})();

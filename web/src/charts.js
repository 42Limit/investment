/* 图表引擎（从原 macro.js 移植，纯 SVG，零依赖） */
const NS = 'http://www.w3.org/2000/svg';

  var CHART_COLORS = {
    line: '#1a73e8',
    area: 'rgba(26,115,232,.13)',
    ref: '#9aa0a6',
    grid: '#eef0f2',
    axis: '#dadce0',
    text: '#5f6368',
    up: '#1a73e8',
    down: '#e8710a'
  };

  var QUAD = {
    '复苏': { color: '#1e8e5a', cond: '增长扩张 · 通胀偏低' },
    '过热': { color: '#d93025', cond: '增长扩张 · 通胀偏高' },
    '滞胀': { color: '#f29900', cond: '增长放缓 · 通胀偏高' },
    '衰退压力': { color: '#4285f4', cond: '增长放缓 · 通胀偏低' }
  };

export function el(tag, attrs, kids) {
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

export function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

export function pad2(n) { return (n < 10 ? '0' : '') + n; }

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

export function decimalsFor(v) {
    var a = Math.abs(v);
    if (a >= 10000) return 0;
    if (a >= 100) return 1;
    if (a >= 1) return 2;
    return 3;
  }

export function fmtNum(v, d) {
    if (v == null || !isFinite(v)) return '—';
    var dig = d == null ? decimalsFor(v) : d;
    return v.toLocaleString('en-US', { minimumFractionDigits: dig, maximumFractionDigits: dig });
  }

export function fmtSigned(v, d, suffix) {
    if (v == null || !isFinite(v)) return '—';
    var dig = d == null ? 2 : d;
    var s = (v > 0 ? '+' : v < 0 ? '−' : '') +
      Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dig, maximumFractionDigits: dig });
    return s + (suffix || '');
  }

export function fmtDate(s) { return s ? s.slice(0, 10) : '—'; }

export function parseDate(s) {
    var p = String(s).slice(0, 10).split('-');
    return Date.UTC(+p[0], (+p[1]) - 1, +p[2] || 1);
  }

export function niceTicks(min, max, count) {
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

export function quantile(arr, q) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var i = (a.length - 1) * q;
    var lo = Math.floor(i), hi = Math.ceil(i);
    return a[lo] + (a[hi] - a[lo]) * (i - lo);
  }

export function svgEl(tag, attrs) {
    var n = document.createElementNS(NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

export function lineChart(host, points, cfg) {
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

export function multiLineChart(host, seriesList, cfg) {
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

export function dateTicks(t0, t1, n) {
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

export function scatterChart(host, traj, cfg) {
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

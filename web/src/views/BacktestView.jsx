import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context.js';

const ASSET_CATALOG = [
  { name: '沪深300', code: 'etf:510300', label: '沪深300 ETF · 510300', kw: '沪深300 300 hs300' },
  { name: '黄金', code: 'etf:518880', label: '黄金 ETF · 518880', kw: '黄金 gold' },
  { name: '国债', code: 'etf:511010', label: '国债 ETF · 511010', kw: '国债 债券' },
  { name: '货币基金', code: 'etf:511880', label: '货币 ETF · 511880', kw: '货币 现金' },
  { name: '纳斯达克100', code: 'etf:513100', label: '纳斯达克100 ETF · 513100', kw: '纳斯达克 纳指 美股 科技' },
  { name: '海外互联', code: 'etf:513050', label: '海外互联 ETF · 513050', kw: '海外 中概 互联网' },
  { name: '半导体', code: 'etf:512480', label: '半导体 ETF · 512480', kw: '半导体 芯片' },
  { name: '机器人', code: 'etf:562500', label: '机器人 ETF · 562500', kw: '机器人' },
  { name: '沪深300场外', code: 'fund:110020', label: '沪深300 场外基金 · 110020', kw: '沪深300 300 场外' },
  { name: '7-10年国开债', code: 'fund:003376', label: '7-10年国开债 场外 · 003376', kw: '国开债 债券 场外' },
  { name: '余额宝', code: 'mmf:000198', label: '余额宝 货币基金 · 000198', kw: '余额宝 货币 现金 宝' },
  { name: '标普500', code: 'SPY', label: '标普500 ETF · SPY（美股）', kw: '标普500 美股 SPY' },
  { name: '20年美债', code: 'TLT', label: '20年美债 ETF · TLT（美股）', kw: '美债 债券 美股 TLT' },
  { name: '黄金GLD', code: 'GLD', label: '黄金 ETF · GLD（美股）', kw: '黄金 美股 GLD' },
  { name: '短期美债', code: 'BIL', label: '短期美债 ETF · BIL（美股）', kw: '短债 美债 现金 美股 BIL' }
];

const DEFAULT_HOLDS = [];

let holdSeq = 0;
function withId(r) { holdSeq += 1; return { ...r, _id: holdSeq }; }

const SOURCES = [
  ['classic', 'classic · 全球长历史（学术一手）'],
  ['fred', 'fred · 圣路易斯联储宏观序列（官方一手）'],
  ['akshare', 'akshare · 东方财富（A 股）'],
  ['sina', 'sina · 新浪财经（A 股备选）'],
  ['yfinance', 'yfinance · Yahoo（美股）'],
  ['auto', 'auto · 东财→新浪→Yahoo 依次尝试']
];
const PRESETS = [
  ['', '跟随函数默认'],
  ['cn', 'cn · 沪深300 / 黄金 / 国开债 / 余额宝（4 腿）'],
  ['cn_etf', 'cn_etf · 沪深300 / 黄金 / 国债 / 货币 ETF（4 腿）'],
  ['us', 'us · SPY / TLT / GLD / BIL（4 腿）'],
  ['us_6040', 'us_6040 · SPY / TLT（2 腿）'],
  ['fred_macro', 'fred_macro · SP500 / DGS10 / DTB3（3 腿）'],
  ['nasdaq', 'nasdaq · 纳斯达克综合指数（1971 起，1 腿）'],
  ['nasdaq_100', 'nasdaq_100 · 纳斯达克100指数（1986 起，1 腿）']
];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function n(v) { const x = Number(v); return isFinite(x) ? x : 0; }
function pct(v, d) { d = d == null ? 2 : d; const x = n(v); return (x > 0 ? '+' : '') + (x * 100).toFixed(d) + '%'; }
function money(v) { return n(v).toLocaleString('zh-CN', { maximumFractionDigits: 0 }); }
function cls(v) { return n(v) > 0 ? 'pos' : n(v) < 0 ? 'neg' : 'flat'; }

function catalogLabel(code) {
  const c = String(code || '').trim();
  for (let i = 0; i < ASSET_CATALOG.length; i++) {
    const a = ASSET_CATALOG[i];
    if (a.code === c) return a.label;
    if (/^\d{6}$/.test(c) && a.code === 'etf:' + c) return a.label;
  }
  return '';
}

function apiKey() {
  const fromUrl = new URLSearchParams(location.search).get('api_key');
  if (fromUrl) { localStorage.setItem('research_api_key', fromUrl); return fromUrl; }
  return localStorage.getItem('research_api_key') || '';
}

function curveSvg(values) {
  if (!values || values.length < 2) return '<div class="empty-inline">净值点不足，无法绘图</div>';
  const W = 800, H = 260, L = 68, R = 20, T = 18, B = 36;
  const vals = values.map((p) => p[1]);
  let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  const pad = ((hi - lo) || Math.max(Math.abs(hi) * 0.02, 1)) * 0.15; lo -= pad; hi += pad;
  const span = hi - lo;
  const X = (i) => L + (W - L - R) * (i / (values.length - 1));
  const Y = (v) => T + (H - T - B) * (1 - (v - lo) / span);
  let g = '';
  for (let q = 0; q <= 4; q++) {
    const gv = lo + span * q / 4, gy = Y(gv);
    g += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="#e5e7eb"/>' +
      '<text x="' + (L - 10) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="#64748b">' + (gv / 10000).toFixed(1) + '万</text>';
  }
  const pts = values.map((p, i) => X(i).toFixed(1) + ',' + Y(p[1]).toFixed(1));
  const line = 'M' + pts.join(' L');
  const area = line + ' L' + X(values.length - 1).toFixed(1) + ',' + (H - B) + ' L' + L + ',' + (H - B) + ' Z';
  const step = Math.max(1, Math.ceil((values.length - 1) / 6));
  const idx = [];
  for (let i = 0; i < values.length; i += step) idx.push(i);
  if (idx[idx.length - 1] !== values.length - 1) idx.push(values.length - 1);
  const xl = idx.map((k) => '<text x="' + X(k).toFixed(1) + '" y="' + (H - 9) + '" text-anchor="middle" font-size="10.5" fill="#64748b">' + esc(values[k][0].slice(0, 7)) + '</text>').join('');
  let dots = '';
  [0, values.length - 1].forEach((k) => {
    dots += '<circle cx="' + X(k).toFixed(1) + '" cy="' + Y(values[k][1]).toFixed(1) + '" r="4" fill="#fff" stroke="#2563eb" stroke-width="2"><title>' + esc(values[k][0]) + '　' + money(values[k][1]) + ' 元</title></circle>';
  });
  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '"><defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="#2563eb" stop-opacity=".22"/><stop offset="100%" stop-color="#2563eb" stop-opacity=".01"/></linearGradient></defs>' +
    g + '<path d="' + area + '" fill="url(#cg)"/><path d="' + line + '" fill="none" stroke="#2563eb" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round"/>' + xl + dots + '</svg>';
}

function Bars({ obj, isMoney }) {
  const keys = Object.keys(obj || {});
  if (!keys.length) return <div className="empty-inline">无数据</div>;
  const max = Math.max.apply(null, keys.map((k) => Math.abs(n(obj[k]))).concat([1e-12]));
  return (
    <div>
      {keys.map((k) => {
        const v = n(obj[k]), w = Math.abs(v) / max * 50;
        const style = v >= 0
          ? { left: '50%', width: w.toFixed(2) + '%', background: 'var(--up)' }
          : { right: '50%', width: w.toFixed(2) + '%', background: 'var(--down)' };
        const text = isMoney ? '¥' + money(v) : pct(v, 1);
        return (
          <div className="bar-row" key={k}>
            <span className="bar-label" title={k}>{k}</span>
            <span className="bar-track"><span className="bar-fill" style={style} /></span>
            <span className={'bar-val ' + cls(v)}>{text}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function BacktestView() {
  const app = useApp();
  const [meta, setMeta] = useState({ sources: {}, presets: {} });
  const [envText, setEnvText] = useState('检查运行环境…');
  const [envOk, setEnvOk] = useState(false);

  const [source, setSource] = useState('akshare');
  const [preset, setPreset] = useState('');
  const [start, setStart] = useState('2020-01-01');
  const [end, setEnd] = useState('');
  const [capital, setCapital] = useState('1000000');
  const [rebalance, setRebalance] = useState('annual');
  const [band, setBand] = useState('0.10');
  const [everyDays, setEveryDays] = useState('');
  const [fee, setFee] = useState('');
  const [riskFree, setRiskFree] = useState('0');
  const [cashYield, setCashYield] = useState('');
  const [useCache, setUseCache] = useState(true);
  const [offline, setOffline] = useState(false);
  const [refresh, setRefresh] = useState(false);

  const [rows, setRows] = useState(() => DEFAULT_HOLDS.map(withId));
  const [openChoices, setOpenChoices] = useState(null); // { i, field }

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [statusKind, setStatusKind] = useState('idle'); // idle | running | done | error
  const [copyLabel, setCopyLabel] = useState('复制');
  const lastError = useRef('');

  useEffect(() => {
    fetch('/api/health').then((r) => r.json()).then((d) => {
      setEnvText('Python ' + d.python + ' · numpy ' + d.numpy + ' · pandas ' + d.pandas);
      setEnvOk(true);
    }).catch(() => setEnvText('未连接到本地服务'));
  }, []);

  useEffect(() => {
    fetch('/api/meta').then((r) => r.json()).then((d) => {
      setMeta({ sources: (d && d.sources) || {}, presets: (d && d.presets) || {} });
    }).catch(() => {});
  }, []);

  const srcInfo = meta.sources[source];
  const presetInfo = meta.presets[preset];

  const totalWeight = rows.reduce((a, r) => a + (Number(r.weight) || 0), 0);
  const weightOk = Math.abs(totalWeight - 100) < 0.01;

  const updateRow = (i, patch) => setRows((prev) => prev.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  const onSourceChange = (val) => {
    setSource(val);
    const starts = { classic: '1926-07-01', fred: '2020-01-01', akshare: '2015-01-01', sina: '2015-01-01', yfinance: '2015-01-01', auto: '2015-01-01' };
    const defaults = ['1926-07-01', '2020-01-01', '2015-01-01'];
    if (defaults.indexOf(start) >= 0) setStart(starts[val] || '2015-01-01');
    const fredPresets = ['fred_macro', 'nasdaq', 'nasdaq_100'];
    if (val === 'fred' && (!preset || preset === 'cn')) setPreset('fred_macro');
    else if (val !== 'fred' && fredPresets.indexOf(preset) >= 0) setPreset('');
  };

  const onPresetChange = (val) => {
    setPreset(val);
    const p = meta.presets[val];
    if (p && p.symbols) {
      const names = Object.keys(p.symbols);
      setRows(names.map((k) => {
        const spec = p.symbols[k];
        return withId({ name: k, symbol: Array.isArray(spec) ? spec[0] : spec, weight: (100 / names.length).toFixed(0) });
      }));
    }
    const ps = { nasdaq: '1971-02-05', nasdaq_100: '1986-01-02' };
    const auto = ps[val];
    const common = ['1926-07-01', '2020-01-01', '2015-01-01'];
    if (auto && common.indexOf(start) >= 0) setStart(auto);
  };

  const choicesFor = (i, field) => {
    const r = rows[i];
    if (!r) return [];
    const q = String(field === 'name' ? r.name : r.symbol).trim().toLowerCase();
    return ASSET_CATALOG.filter((a) => {
      if (!q) return true;
      return (a.name + ' ' + a.label + ' ' + a.kw + ' ' + a.code).toLowerCase().indexOf(q) >= 0;
    });
  };

  const pickChoice = (i, a) => {
    updateRow(i, { name: a.name, symbol: a.code });
    setOpenChoices(null);
  };

  const addRow = () => {
    setRows((prev) => prev.concat([withId({ name: '', symbol: '', weight: 0 })]));
    app.toast('已添加一行持仓');
  };

  const clearRows = () => {
    if (!rows.length) { app.toast('持仓表已经是空的'); return; }
    if (!window.confirm('清空全部 ' + rows.length + ' 行持仓？')) return;
    const prev = rows;
    setRows([]);
    setOpenChoices(null);
    app.toast('已清空持仓表', null, { label: '撤销', fn: () => { setRows(prev); app.toast('已撤销清空'); } });
  };

  const deleteRow = (i) => {
    if (!window.confirm('删除这一行持仓？')) return;
    const prev = rows;
    const removed = rows[i];
    setRows(rows.filter((_, k) => k !== i));
    setOpenChoices(null);
    app.toast('已删除一行持仓', null, {
      label: '撤销',
      fn: () => {
        setRows((cur) => {
          const next = cur.slice();
          next.splice(Math.min(i, next.length), 0, removed);
          return next;
        });
        app.toast('已撤销删除');
      }
    });
  };

  const copyError = () => {
    const txt = lastError.current;
    const done = () => { setCopyLabel('已复制'); setTimeout(() => setCopyLabel('复制'), 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done, () => {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { setCopyLabel('复制失败'); }
        document.body.removeChild(ta);
      });
    } else {
      const ta = document.createElement('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { setCopyLabel('复制失败'); }
      document.body.removeChild(ta);
    }
  };

  const collect = useCallback(() => ({
    source, preset, start, end, capital, rebalance, band,
    every_days: everyDays, fee, risk_free: riskFree, cash_yield: cashYield,
    holdings: JSON.stringify(rows.map((r) => ({ name: r.name.trim(), symbol: r.symbol.trim(), weight: r.weight }))),
    use_cache: useCache, offline, refresh
  }), [source, preset, start, end, capital, rebalance, band, everyDays, fee, riskFree, cashYield, rows, useCache, offline, refresh]);

  const run = useCallback(() => {
    setRunning(true);
    setError('');
    setStatusKind('running');
    app.setStatus('busy', '回测中…');
    const headers = { 'Content-Type': 'application/json' };
    const key = apiKey();
    if (key) headers['X-API-Key'] = key;
    fetch('/api/backtest', { method: 'POST', headers, body: JSON.stringify(collect()) })
      .then((r) => r.json().then((d) => ({ http: r.ok, data: d })))
      .then((res) => {
        if (!res.data.ok || !res.http) throw new Error(res.data.error || ('HTTP ' + res.http));
        setResult(res.data);
        setStatusKind('done');
        app.setStatus('ok', '回测完成');
        app.toast('回测完成：' + res.data.values.length + ' 个净值点');
      })
      .catch((e) => {
        lastError.current = e.message || String(e);
        setError(lastError.current);
        setStatusKind('error');
        app.setStatus('err', '回测失败');
      })
      .then(() => setRunning(false));
  }, [collect, app]);

  const downloadCsv = () => {
    if (!result) return;
    const lines = ['日期,组合净值'].concat(result.values.map((p) => p[0] + ',' + p[1]));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'permanent_portfolio_values.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    app.toast('已下载净值 CSV：permanent_portfolio_values.csv');
  };

  app.actions.current.runBacktest = run;
  app.actions.current.downloadBacktestCsv = downloadCsv;

  // Ctrl/⌘ + Enter 运行回测
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        if (!running) run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, running]);

  const m = result && result.report && result.report.metrics ? result.report.metrics : null;
  const heroes = m ? [
    { k: '年化收益率', v: pct(n(m.cagr), 2), h: m.years.toFixed(1) + ' 年 · 几何平均', c: cls(m.cagr), s: n(m.cagr) > 0 ? 'is-up' : 'is-down' },
    { k: '最大回撤', v: pct(n(m.max_drawdown), 1), h: m.max_dd_start + ' → ' + m.max_dd_end, c: 'neg', s: 'is-down' },
    { k: '夏普比率', v: n(m.sharpe).toFixed(2), h: '无风险利率 ' + pct(n(m.risk_free), 0), c: '', s: '' },
    { k: '期末资产', v: '¥' + money(m.final_value), h: '期初 ¥' + money(m.initial_capital), c: '', s: '' }
  ] : [];
  const details = m ? [
    ['累计收益率', pct(n(m.total_return), 1), '总收益'],
    ['年化波动率', pct(n(m.ann_vol), 1), '按 ' + m.period_unit + ' 频年化'],
    ['卡玛比率', isFinite(n(m.calmar)) ? n(m.calmar).toFixed(2) : 'n/a', '年化 / 最大回撤'],
    ['调仓次数', String(m.n_rebalances), m.rebalance_rule || ''],
    ['累计成本', '¥' + money(m.total_cost), '占期初 ' + pct(n(m.cost_ratio), 2)],
    [m.period_unit + '胜率', pct(n(m.win_rate), 1), '最佳 ' + pct(m.best_day, 1) + ' / 最差 ' + pct(m.worst_day, 1)]
  ] : [];

  let gap = 0;
  let actEnd = '';
  if (result && result.report) {
    actEnd = result.report['结束'] || '';
    if (end && actEnd) gap = Math.round((new Date(end) - new Date(actEnd)) / 86400000);
  }

  const curveHtml = result ? curveSvg(result.values) : '';

  return (
    <section className="view" id="view-backtest">
      <div className="bt-scope">
        <div className="page-head">
          <div>
            <h1>参数 → 回测 → 报告</h1>
            <p>左侧每个字段都直接传给 permanent_portfolio.backtest_permanent_portfolio()，结果与脚本命令行完全一致</p>
          </div>
          <div className="bt-tags">
            <span className="tag"><span className="dot ok" />真实函数</span>
            <span className={'tag' + (envOk ? ' ok' : '')} id="env">{envText}</span>
          </div>
        </div>

        <div className="layout">
          <aside className="sidebar">
            <div className="sidebar-title"><span>▶</span>回测参数</div>
            <div className="grp">
              <div className="grp-title"><span className="grp-num">1</span>数据与标的</div>
              <div className="row">
                <label htmlFor="source"><code>source</code> 数据源</label>
                <select id="source" aria-label="数据源" title={srcInfo ? srcInfo.tier + ' · ' + srcInfo.label + ' · ' + srcInfo.org : '数据源'} value={source} onChange={(e) => onSourceChange(e.target.value)}>
                  {SOURCES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
              </div>
              <div className="source-card" id="source-card">
                <div className={'source-tier' + (srcInfo && srcInfo.tier === '第三方' ? ' third' : '')} id="source-tier">
                  {srcInfo ? srcInfo.tier + ' · ' + srcInfo.label : '—'}
                </div>
                <div className="source-org" id="source-org">{srcInfo ? srcInfo.org : ''}</div>
                <div className="source-detail" id="source-detail">{srcInfo ? srcInfo.detail : '加载来源说明…'}</div>
              </div>
              <div className="row">
                <label htmlFor="preset"><code>preset</code> 标的预设</label>
                <select id="preset" aria-label="标的预设" title={presetInfo && presetInfo.symbols ? '已填入：' + Object.keys(presetInfo.symbols).join(' / ') : '跟随函数默认'} value={preset} disabled={source === 'classic'} onChange={(e) => onPresetChange(e.target.value)}>
                  {PRESETS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
              </div>
              <div className="hint" id="preset-hint">
                {presetInfo && presetInfo.symbols
                  ? '已填入上表：' + Object.keys(presetInfo.symbols).join(' / ') + '（' + presetInfo.n_legs + ' 腿，可继续改）'
                  : '选预设会一键填入上表，之后可任意修改；classic 源忽略持仓表。'}
              </div>
              <div className="grid2">
                <div className="row"><label htmlFor="start"><code>start</code> 开始</label><input id="start" aria-label="开始日期" value={start} onChange={(e) => setStart(e.target.value)} /></div>
                <div className="row"><label htmlFor="end"><code>end</code> 结束（空=末端）</label><input id="end" aria-label="结束日期" placeholder="2023-08-31" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
              </div>
              <div className="hint">classic 默认 1926-07-01；更早会自动切三资产变体。其余数据源默认 2015-01-01。</div>
            </div>

            <div className="grp">
              <div className="grp-title"><span className="grp-num">2</span>资金与规则</div>
              <div className="grid2">
                <div className="row"><label htmlFor="capital"><code>capital</code> 起始资金</label><input id="capital" aria-label="起始资金" type="number" value={capital} onChange={(e) => setCapital(e.target.value)} /></div>
                <div className="row">
                  <label htmlFor="rebalance"><code>rebalance</code> 再平衡</label>
                  <select id="rebalance" aria-label="再平衡规则" value={rebalance} onChange={(e) => setRebalance(e.target.value)}>
                    <option value="annual">annual · 每年</option>
                    <option value="quarterly">quarterly · 每季</option>
                    <option value="monthly">monthly · 每月</option>
                    <option value="band">band · 越界即调</option>
                    <option value="none">none · 不调仓</option>
                  </select>
                </div>
              </div>
              <div className="grid2">
                <div className="row"><label htmlFor="band"><code>band</code> 偏离阈值</label><input id="band" aria-label="偏离阈值" type="number" step="0.01" value={band} onChange={(e) => setBand(e.target.value)} /></div>
                <div className="row"><label htmlFor="every_days"><code>every_days</code> 每 N 天</label><input id="every_days" aria-label="每 N 天调仓" placeholder="可空，如 365" value={everyDays} onChange={(e) => setEveryDays(e.target.value)} /></div>
              </div>
              <div className="grid2">
                <div className="row"><label htmlFor="fee"><code>fee_rate</code> 单边费率</label><input id="fee" aria-label="单边费率" placeholder="空=按源默认" value={fee} onChange={(e) => setFee(e.target.value)} /></div>
                <div className="row"><label htmlFor="risk_free"><code>risk_free</code> 无风险利率</label><input id="risk_free" aria-label="无风险利率" value={riskFree} onChange={(e) => setRiskFree(e.target.value)} /></div>
              </div>
              <div className="row"><label htmlFor="cash_yield"><code>cash_yield</code> 现金恒定收益（一般不用）</label><input id="cash_yield" aria-label="现金恒定收益" placeholder="如 0.02" value={cashYield} onChange={(e) => setCashYield(e.target.value)} /></div>
            </div>

            <div className="grp">
              <div className="grp-title"><span className="grp-num">3</span>我的持仓组合</div>
              <div className="hold-table">
                <div className="hold-head"><span>资产名 / 权重%</span><span>标的代码（可下拉选）</span></div>
                <div id="hold-rows">
                  {!rows.length ? (
                    <div className="empty-inline" style={{ padding: '14px 9px' }}>
                      还没有持仓行。点下方「+ 添加一行」手动填写，或在上方选一个标的预设。
                    </div>
                  ) : null}
                  {rows.map((r, i) => {
                    const known = catalogLabel(r.symbol);
                    const openName = openChoices && openChoices.i === i && openChoices.field === 'name';
                    const openSym = openChoices && openChoices.i === i && openChoices.field === 'symbol';
                    const nameChoices = openName ? choicesFor(i, 'name') : [];
                    const symChoices = openSym ? choicesFor(i, 'symbol') : [];
                    const onBlur = () => setTimeout(() => {
                      const ae = document.activeElement;
                      const rowEl = ae && ae.closest ? ae.closest('.hold-row') : null;
                      if (rowEl && Number(rowEl.getAttribute('data-i')) === i) return;
                      setOpenChoices((cur) => (cur && cur.i === i ? null : cur));
                    }, 150);
                    return (
                      <div className="hold-row" data-i={i} key={r._id}>
                        <div className="hold-line1">
                          <div className="hold-name-wrap">
                            <input
                              className="h-name" value={r.name} placeholder="资产名，输入即联想" aria-label="资产名称"
                              autoComplete="off" title="输入中文即弹出候选，如 纳 → 纳斯达克100"
                              onChange={(e) => { updateRow(i, { name: e.target.value }); setOpenChoices({ i, field: 'name' }); }}
                              onFocus={() => setOpenChoices({ i, field: 'name' })}
                              onBlur={onBlur}
                              onKeyDown={(e) => { if (e.key === 'Escape') setOpenChoices(null); }}
                            />
                            <div className="hold-choices" hidden={!openName || !nameChoices.length}>
                              {nameChoices.map((a) => (
                                <button type="button" key={a.code} className="hold-choice" data-code={a.code} data-name={a.name}
                                  onMouseDown={(e) => e.preventDefault()} onClick={() => pickChoice(i, a)}>
                                  {a.name} <span className="choice-sub">{a.code}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                          <input className="h-w w" type="number" step="any" min="0" value={r.weight} title="权重%" aria-label="权重百分比"
                            onChange={(e) => updateRow(i, { weight: e.target.value })} />
                          <button className="hold-del" type="button" title="删除这一行" aria-label="删除这一行持仓" onClick={() => deleteRow(i)}>删除</button>
                        </div>
                        <div className="hold-sym-wrap">
                          <input
                            className="h-sym" value={r.symbol} placeholder="输入中文或代码，如 纳 / 纳斯达克 / 513100" aria-label="标的代码"
                            autoComplete="off" title="输入即弹出候选，点选即可"
                            onChange={(e) => { updateRow(i, { symbol: e.target.value }); setOpenChoices({ i, field: 'symbol' }); }}
                            onFocus={() => setOpenChoices({ i, field: 'symbol' })}
                            onBlur={onBlur}
                            onKeyDown={(e) => { if (e.key === 'Escape') setOpenChoices(null); }}
                          />
                          <div className="hold-choices" hidden={!openSym || !symChoices.length}>
                            {symChoices.map((a) => (
                              <button type="button" key={a.code} className="hold-choice" data-code={a.code} data-name={a.name}
                                onMouseDown={(e) => e.preventDefault()} onClick={() => pickChoice(i, a)}>
                                {a.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className={'hold-known' + (known ? '' : ' empty')}>
                          {known ? '✓ ' + known : '未匹配到内置标的；也可以直接手输任意代码'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="hold-actions">
                <button className="btn btn-sm" id="add-hold" type="button" onClick={addRow}>+ 添加一行</button>
                <button className="btn btn-sm" id="clear-hold" type="button" onClick={clearRows}>清空</button>
              </div>
              <div className={'weight-sum' + (weightOk ? '' : ' warn')} id="weight-sum">
                合计 {totalWeight.toFixed(2)}% {weightOk ? '· 正好 100%' : '· 运行时按比例归一'}
              </div>
              <div className="hint">
                自己填任意标的和权重，不必凑满 100%（运行时自动归一）。示例：纳斯达克100ETF 513100 / 黄金 518880 / 半导体 512480。标的代码写法：<code>etf:510300</code> 场内、<code>fund:003376</code> 场外、<code>mmf:000198</code> 货币基金；美股直接填 SPY。
              </div>
            </div>

            <div className="grp">
              <div className="grp-title"><span className="grp-num">4</span>缓存</div>
              <label className="check"><input type="checkbox" id="use_cache" checked={useCache} onChange={(e) => setUseCache(e.target.checked)} /><span>use_cache · 读写本地缓存</span></label>
              <label className="check"><input type="checkbox" id="offline" checked={offline} onChange={(e) => setOffline(e.target.checked)} /><span>offline · 只用缓存，不联网</span></label>
              <label className="check"><input type="checkbox" id="refresh" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} /><span>refresh · 强制刷新，失败回退缓存</span></label>
            </div>

            <button className="btn btn-primary run" id="run" type="button" disabled={running} onClick={run}>
              {running ? <><span className="spin" />正在调用真实函数…</> : <><span className="run-icon">▶</span>运行回测</>}
            </button>
            <button className="btn run" id="download" style={{ marginTop: 9 }} hidden={!result} type="button" onClick={downloadCsv}>↓ 下载净值 CSV</button>
          </aside>

          <main className="main">
            <div className="toolbar">
              <div className="status" id="status" role="status" aria-live="polite">
                {statusKind === 'done' && result
                  ? <><span className="ready">完成</span> · <b>{result.values.length}</b> 个净值点 · <b>{result.rebalances.length}</b> 次调仓</>
                  : statusKind === 'running' ? '正在运行回测…'
                    : statusKind === 'error' ? '运行失败' : '等待运行'}
              </div>
              <button className="btn" id="rerun" hidden={!result} type="button" onClick={() => {
                const el = document.getElementById('result');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
                run();
              }}>重新运行</button>
            </div>

            {error ? (
              <div className="error" id="error">
                <span className="error-msg">{error}</span>
                <button type="button" className="error-copy" id="error-copy" onClick={copyError}>{copyLabel}</button>
              </div>
            ) : null}

            <div className="empty-state" id="placeholder" hidden={!!result}>
              <svg className="empty-art" viewBox="0 0 260 150" fill="none">
                <rect x="18" y="16" width="224" height="118" rx="12" fill="#f7f9fc" stroke="#e3e8f0" />
                <path d="M40 108H222" stroke="#dbe3ee" strokeWidth="1.5" />
                <path d="M40 40V108" stroke="#dbe3ee" strokeWidth="1.5" />
                <path d="M40 88L70 74L100 82L130 56L160 64L190 40L222 30" stroke="#2b6ca8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M40 88L70 74L100 82L130 56L160 64L190 40L222 30V108H40Z" fill="url(#ea)" />
                <defs><linearGradient id="ea" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#3374bd" stopOpacity=".22" /><stop offset="1" stopColor="#3374bd" stopOpacity="0" /></linearGradient></defs>
                <circle cx="70" cy="74" r="3.5" fill="#fff" stroke="#2b6ca8" strokeWidth="2" />
                <circle cx="130" cy="56" r="3.5" fill="#fff" stroke="#2b6ca8" strokeWidth="2" />
                <circle cx="190" cy="40" r="3.5" fill="#fff" stroke="#2b6ca8" strokeWidth="2" />
                <rect x="150" y="16" width="92" height="42" rx="8" fill="#fff" stroke="#e3e8f0" />
                <path d="M162 30H180M162 39H206" stroke="#cfd9e6" strokeWidth="3" strokeLinecap="round" />
              </svg>
              <h2>从一次回测开始</h2>
              <p>设置好数据源与参数，点「运行回测」。这里会显示脚本原始报告、关键指标、净值曲线、年度收益、资产贡献和完整调仓记录。</p>
              <div className="empty-steps">
                <div className="step"><b>1</b>选数据源</div>
                <div className="step"><b>2</b>调再平衡规则</div>
                <div className="step"><b>3</b>看数字怎么变</div>
              </div>
            </div>

            {result && m ? (
              <div id="result">
                <div className="hero-grid" id="hero">
                  {heroes.map((x) => (
                    <div className={'hero ' + x.s} key={x.k}>
                      <div className="k">{x.k}</div>
                      <div className={'v ' + x.c}>{x.v}</div>
                      <div className="h">{x.h}</div>
                    </div>
                  ))}
                </div>
                <div className="detail-grid" id="detail">
                  {details.map((x) => (
                    <div className="detail" key={x[0]}>
                      <div className="k">{x[0]}</div>
                      <div className="v">{x[1]}</div>
                      <div className="h" title={x[2]}>{x[2]}</div>
                    </div>
                  ))}
                </div>

                <div className="card">
                  <div className="card-head"><h2>组合净值</h2><div className="sub" id="curve-sub">
                    {result.report['开始'] + ' 至 ' + actEnd + ' · ' + result.values.length + ' 个点'}
                    {gap > 3 ? <b style={{ color: '#b4553a' }}> ⚠ 数据只到 {actEnd}，比你选的结束日早 {gap} 天，这段行情未计入收益。点「刷新行情」更新后再跑。</b> : null}
                  </div></div>
                  <div id="curve" dangerouslySetInnerHTML={{ __html: curveHtml }} />
                </div>

                <div className="two-col">
                  <div className="card">
                    <div className="card-head"><h2>年度收益</h2><div className="sub">红涨绿跌</div></div>
                    <div id="yearly"><Bars obj={result.report['年度收益']} isMoney={false} /></div>
                  </div>
                  <div className="card">
                    <div className="card-head"><h2>各资产收益贡献</h2><div className="sub">未扣调仓成本</div></div>
                    <div id="contrib"><Bars obj={result.report['资产收益贡献']} isMoney /></div>
                  </div>
                </div>

                <div className="card">
                  <div className="card-head"><h2>调仓记录</h2><div className="sub" id="reb-sub">共 {result.rebalances.length} 次，最多展示 200 条</div></div>
                  <div className="table-wrap" id="reb">
                    {result.rebalances.length ? (
                      <table>
                        <thead><tr><th>日期</th><th className="r">换手率</th><th className="r">成本</th><th>原因</th></tr></thead>
                        <tbody>
                          {result.rebalances.slice(0, 200).map((r, i) => (
                            <tr key={i}><td>{r[0]}</td><td className="r">{(n(r[1]) * 100).toFixed(2)}%</td><td className="r">¥{money(r[2])}</td><td>{r[3]}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    ) : <div className="empty-inline">这个区间没有调仓</div>}
                  </div>
                </div>

                <div className="card">
                  <div className="card-head"><h2>数据提示</h2><div className="sub">result.notes · 口径、缺口与数据末端</div></div>
                  <div className="notes" id="notes">
                    {result.notes && result.notes.length
                      ? result.notes.map((t, i) => <div className="note" key={i}><span>{t}</span></div>)
                      : <div className="empty-inline">无提示</div>}
                  </div>
                </div>

                <details className="report">
                  <summary>脚本原始报告 · result.summary()</summary>
                  <pre className="report-body" id="report">{result.summary}</pre>
                </details>
              </div>
            ) : null}

            <div className="bt-foot">
              <div className="foot-inner">
                <b>口径</b>：classic 为月频总回报口径，数据末端 2023-08，1971 年前黄金为官方固定价，不含管理费 / 税负 / 滑点。其他数据源以函数返回为准。<br />
                <b>数据新鲜度</b>：行情缓存不会自动更新。若报告显示数据末端早于你选的结束日，收益数字没有包含那段行情。东财限流时场外基金（cn 预设）可能刷不动，可改用 <code>sina</code> 源 + <code>cn_etf</code> 预设（全部场内 ETF，新浪接口通常可用）。<br />
                <b>免责声明</b>：以上内容基于公开数据和量化分析，仅供参考，不构成投资建议。市场有风险，投资需谨慎。任何投资决策应结合个人风险承受能力、资金状况和投资目标独立判断，必要时咨询持牌专业机构。过往表现不预示未来收益。
              </div>
            </div>
          </main>
        </div>

      </div>
    </section>
  );
}

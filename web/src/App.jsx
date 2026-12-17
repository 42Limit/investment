import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppCtx } from './context.js';
import OverviewView from './views/OverviewView.jsx';
import SeriesView from './views/SeriesView.jsx';
import CycleView from './views/CycleView.jsx';
import SignalsView from './views/SignalsView.jsx';
import AllocationView from './views/AllocationView.jsx';
import CrossView from './views/CrossView.jsx';
import IndexView from './views/IndexView.jsx';
import DictView from './views/DictView.jsx';
import BacktestView from './views/BacktestView.jsx';
import PortfolioView from './views/PortfolioView.jsx';
import ChinaView from './views/ChinaView.jsx';
import FactorView from './views/FactorView.jsx';

const VIEW_NAMES = {
  overview: '概览', series: '指标库', cycle: '周期定位', signals: '研究信号',
  allocation: '周期配置', cross: '宏观—资产', index: '指数对标', dict: '数据字典',
  backtest: '组合回测', portfolio: '持仓', china: '中国宏观', factor: '黄金因子'
};
const VIEW_KEYS = Object.keys(VIEW_NAMES);
const VIEW_COMPONENTS = {
  overview: OverviewView, series: SeriesView, cycle: CycleView, signals: SignalsView,
  allocation: AllocationView, cross: CrossView, index: IndexView, dict: DictView,
  backtest: BacktestView, portfolio: PortfolioView, china: ChinaView, factor: FactorView
};

function initialView() {
  if (typeof location !== 'undefined' && /^\/backtest(\/|$)/.test(location.pathname)) return 'backtest';
  if (typeof location !== 'undefined' && /^\/portfolio(\/|$)/.test(location.pathname)) return 'portfolio';
  if (typeof location !== 'undefined' && /^\/china(\/|$)/.test(location.pathname)) return 'china';
  if (typeof location !== 'undefined' && /^\/factor(\/|$)/.test(location.pathname)) return 'factor';
  const h = (typeof location !== 'undefined' ? location.hash.replace('#', '') : '');
  return VIEW_NAMES[h] ? h : 'overview';
}

function Palette({ acts, onClose }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(null);

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return acts.filter((a) => !qq || a.label.toLowerCase().indexOf(qq) >= 0 || a.hint.toLowerCase().indexOf(qq) >= 0);
  }, [q, acts]);

  useEffect(() => { if (inputRef.current) inputRef.current.focus(); }, []);
  useEffect(() => {
    if (idx >= filtered.length) setIdx(Math.max(0, filtered.length - 1));
  }, [filtered.length, idx]);

  const run = (i) => {
    const a = filtered[i];
    onClose();
    if (a) a.run();
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, filtered.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(idx); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  return (
    <div className="overlay-mask" id="overlayMask" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="命令面板">
        <input
          ref={inputRef} className="palette-input" id="paletteInput" type="text"
          placeholder="输入命令名称，例如 指标库 / 刷新 / 导出…" aria-label="搜索命令" autoComplete="off"
          value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} onKeyDown={onKeyDown}
        />
        <div className="palette-list" id="paletteList" role="listbox" aria-label="命令列表">
          {filtered.length ? filtered.map((a, i) => (
            <button type="button" key={a.label} className={'palette-item' + (i === idx ? ' active' : '')}
              role="option" aria-selected={i === idx} data-i={i}
              onMouseEnter={() => setIdx(i)} onClick={() => run(i)}>
              <span>{a.label}</span><span className="palette-hint">{a.hint}</span>
            </button>
          )) : <div className="palette-empty">没有匹配的命令</div>}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 执行</span><span><kbd>Esc</kbd> 关闭</span>
        </div>
      </div>
    </div>
  );
}

function HelpOverlay({ onClose }) {
  const rows = [
    ['打开命令面板', ['Ctrl / ⌘', '+', 'K']],
    ['切换视图（按顺序）', ['1', '…', '9', '0']],
    ['聚焦指标筛选框', ['/']],
    ['显示快捷键说明', ['?']],
    ['关闭弹层', ['Esc']],
    ['选择 / 执行命令', ['↑', '↓', 'Enter']]
  ];
  return (
    <div className="overlay-mask" id="overlayMask" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="键盘快捷键">
        <div className="palette-head">键盘快捷键</div>
        <ul className="shortcut-list">
          {rows.map((r) => (
            <li key={r[0]}>
              <span>{r[0]}</span>
              <span>{r[1].map((k, i) => {
                const isKbd = k.length === 1 || k === 'Ctrl / ⌘' || k === 'Esc' || k === 'Enter';
                return isKbd ? <kbd key={i}>{k}</kbd> : <React.Fragment key={i}>{k} </React.Fragment>;
              })}</span>
            </li>
          ))}
        </ul>
        <div className="palette-foot"><span><kbd>Esc</kbd> 关闭</span></div>
      </div>
    </div>
  );
}

export default function App() {
  const [view, setViewState] = useState(initialView);
  const [visited, setVisited] = useState(() => [initialView()]);
  const [status, setStatusState] = useState({ kind: '', text: '连接中' });
  const [toastState, setToastState] = useState({ on: false, msg: '', kind: '', action: null });
  const [overlay, setOverlay] = useState(null);
  const actions = useRef({});
  const toastTimer = useRef(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const setStatus = useCallback((kind, text) => setStatusState({ kind: kind || '', text }), []);

  const toast = useCallback((msg, kind, action) => {
    setToastState({ on: true, msg, kind: kind || '', action: action || null });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setToastState((t) => ({ ...t, on: false }));
    }, action ? 6500 : 3200);
  }, []);

  const setView = useCallback((v) => {
    if (!VIEW_NAMES[v]) v = 'overview';
    setViewState(v);
    setVisited((prev) => (prev.indexOf(v) >= 0 ? prev : prev.concat([v])));
    if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onHash = () => {
      const v = location.hash.replace('#', '');
      if (v && VIEW_NAMES[v] && v !== viewRef.current) setView(v);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [setView]);

  const withView = useCallback((v, fn) => {
    if (viewRef.current === v) { fn(); return; }
    setView(v);
    setTimeout(fn, 400);
  }, [setView]);

  const paletteActs = useMemo(() => {
    const list = VIEW_KEYS.map((k) => ({
      label: '切换到「' + VIEW_NAMES[k] + '」', hint: '视图',
      run: () => { setView(k); toast('已切换到「' + VIEW_NAMES[k] + '」'); }
    }));
    list.push({ label: '应用时间窗口', hint: '概览', run: () => withView('overview', () => { if (actions.current.applyDashRange) actions.current.applyDashRange(); }) });
    list.push({ label: '重置为最近 15 年', hint: '概览', run: () => withView('overview', () => { if (actions.current.resetDashRange) actions.current.resetDashRange(); }) });
    list.push({ label: '刷新全部宏观数据', hint: '概览', run: () => withView('overview', () => { if (actions.current.reloadOverview) actions.current.reloadOverview(); }) });
    list.push({ label: '导出当前指标 CSV', hint: '指标库', run: () => withView('series', () => { if (actions.current.exportCsv) actions.current.exportCsv(); }) });
    list.push({ label: '刷新当前指标数据', hint: '指标库', run: () => withView('series', () => { if (actions.current.refreshSeries) actions.current.refreshSeries(); }) });
    list.push({ label: '刷新指数行情', hint: '指数对标', run: () => withView('index', () => { if (actions.current.refreshIndex) actions.current.refreshIndex(); }) });
    list.push({ label: '刷新中国宏观数据', hint: '中国宏观', run: () => withView('china', () => { if (actions.current.refreshChina) actions.current.refreshChina(); }) });
    list.push({ label: '查看黄金驱动因子', hint: '黄金因子', run: () => setView('factor') });
    list.push({ label: '运行回测', hint: '组合回测', run: () => withView('backtest', () => { if (actions.current.runBacktest) actions.current.runBacktest(); }) });
    list.push({ label: '下载回测净值 CSV', hint: '组合回测', run: () => withView('backtest', () => { if (actions.current.downloadBacktestCsv) actions.current.downloadBacktestCsv(); }) });
    list.push({ label: '记一笔快照', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioNewSnapshot) actions.current.portfolioNewSnapshot(); }) });
    list.push({ label: '新增持仓', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioNewHolding) actions.current.portfolioNewHolding(); }) });
    list.push({ label: '新增流水', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioNewTrade) actions.current.portfolioNewTrade(); }) });
    list.push({ label: '调整目标配置', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioEditTarget) actions.current.portfolioEditTarget(); }) });
    list.push({ label: '导出持仓备份 JSON', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioExport) actions.current.portfolioExport(); }) });
    list.push({ label: '导入持仓备份 JSON', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioImport) actions.current.portfolioImport(); }) });
    list.push({ label: '载入演示样本', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioDemo) actions.current.portfolioDemo(); }) });
    list.push({ label: '清空持仓全部数据', hint: '持仓', run: () => withView('portfolio', () => { if (actions.current.portfolioClear) actions.current.portfolioClear(); }) });
    list.push({ label: '查看键盘快捷键', hint: '帮助', run: () => setOverlay('help') });
    return list;
  }, [setView, toast, withView]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOverlay('palette');
        return;
      }
      if (e.key === 'Escape') { setOverlay(null); return; }
      if (overlay) return;
      const t = e.target;
      const tag = (t && t.tagName ? t.tagName : '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
      if (e.key === '?') { e.preventDefault(); setOverlay('help'); return; }
      if (e.key === '/') {
        e.preventDefault();
        const focusSearch = () => {
          const inp = document.getElementById('ovSearch');
          if (inp) { inp.focus(); if (inp.select) inp.select(); }
        };
        if (viewRef.current !== 'overview') { setView('overview'); setTimeout(focusSearch, 300); } else focusSearch();
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        const idx = e.key === '0' ? 9 : parseInt(e.key, 10) - 1;
        const k = VIEW_KEYS[idx];
        if (k) { e.preventDefault(); setView(k); toast('已切换到「' + VIEW_NAMES[k] + '」'); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay, setView, toast]);

  const ctx = useMemo(() => ({ setStatus, toast, actions }), [setStatus, toast]);

  return (
    <AppCtx.Provider value={ctx}>
      <header className="topbar">
        <div className="topbar-in">
          <div className="brand">
            <div className="brand-mark">MR</div>
            <div className="brand-txt">
              <strong>宏观经济研究工作台</strong>
              <span>Macro Research Terminal</span>
            </div>
          </div>
          <nav className="nav" id="nav" role="navigation" aria-label="主导航">
            {VIEW_KEYS.map((k) => (
              <button key={k} type="button" data-view={k} className={view === k ? 'on' : ''}
                aria-current={view === k ? 'page' : 'false'}
                onClick={() => setView(k)}>{VIEW_NAMES[k]}</button>
            ))}
          </nav>
          <div className="statusbar" role="status" aria-live="polite">
            <span className={'dot' + (status.kind ? ' ' + status.kind : '')} id="statusDot" aria-hidden="true" />
            <span id="statusText">{status.text}</span>
          </div>
        </div>
      </header>

      <main className="wrap">
        {VIEW_KEYS.map((k) => {
          if (visited.indexOf(k) < 0) return null;
          const Comp = VIEW_COMPONENTS[k];
          return (
            <div key={k} hidden={view !== k}>
              <Comp />
            </div>
          );
        })}

        {view !== 'backtest' && view !== 'portfolio' && view !== 'china' && view !== 'factor' && (
          <div className="foot">
            <b>宏观经济研究工作台</b> · 数据来源 FRED（Federal Reserve Bank of St. Louis）公开序列，属官方一手统计。
            所有派生指标（同比、环比、滚动分位、象限定位、相关系数）均由原始观测直接计算，不含插补、外推或估算。
            本工具用于数据呈现与研究记录，不构成任何投资建议。
          </div>
        )}
      </main>

      <div
        id="toast"
        className={'toast' + (toastState.on ? ' on' : '') + (toastState.kind === 'err' ? ' err' : '')}
        role="status" aria-live="polite"
      >
        {toastState.msg ? <span>{toastState.msg}</span> : null}
        {toastState.action ? (
          <button type="button" className="toast-act" onClick={() => {
            const act = toastState.action;
            setToastState((t) => ({ ...t, on: false }));
            if (act && act.fn) act.fn();
          }}>{toastState.action.label}</button>
        ) : null}
      </div>

      {overlay === 'palette' && <Palette acts={paletteActs} onClose={() => setOverlay(null)} />}
      {overlay === 'help' && <HelpOverlay onClose={() => setOverlay(null)} />}
    </AppCtx.Provider>
  );
}

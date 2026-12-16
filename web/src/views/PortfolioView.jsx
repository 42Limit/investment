import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context.js';
import {
  CATEGORIES, PAGE_META, emptyState, demoState, loadState, saveState, calc,
  num, money, signedMoney, pct, shortMoney, cls, today, uid, sum
} from '../portfolio/data.js';
import LearnPanel from '../portfolio/LearnPanel.jsx';

const SUB_VIEWS = ['overview', 'learn', 'holdings', 'allocation', 'records', 'settings'];

function EmptyHtml({ title, text }) {
  return <div className="empty"><strong>{title}</strong>{text}</div>;
}

function EquityChart({ snaps }) {
  if (snaps.length < 2) {
    return snaps.length
      ? <EmptyHtml title="只有一个记录点" text="再记一笔就能连成曲线，缺失日期不会被推算补齐。" />
      : <EmptyHtml title="还没有快照记录" text="到「记录与流水」记一笔总市值，曲线从这里开始。" />;
  }
  const W = 760, H = 250, L = 64, R = 18, T = 18, B = 34;
  const vals = snaps.map((s) => s.value);
  let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  const pad = ((hi - lo) || Math.max(Math.abs(hi) * 0.02, 1)) * 0.2;
  lo -= pad; hi += pad;
  const span = hi - lo;
  const x = (i) => L + (W - L - R) * (i / (snaps.length - 1));
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / span);
  const grid = [];
  for (let g = 0; g <= 4; g++) {
    const gv = lo + span * g / 4, gy = y(gv);
    grid.push(
      <g key={g}>
        <line x1={L} y1={gy.toFixed(1)} x2={W - R} y2={gy.toFixed(1)} stroke="#eef0f2" strokeWidth="1" />
        <text x={L - 9} y={(gy + 4).toFixed(1)} textAnchor="end" fontSize="10.5" fill="#9aa0a6">{shortMoney(gv)}</text>
      </g>
    );
  }
  const pts = snaps.map((s, i) => x(i).toFixed(1) + ',' + y(s.value).toFixed(1));
  const line = 'M' + pts.join(' L');
  const area = line + ' L' + x(snaps.length - 1).toFixed(1) + ',' + (H - B) + ' L' + L + ',' + (H - B) + ' Z';
  const step = Math.max(1, Math.ceil((snaps.length - 1) / 4));
  const xlabels = [];
  for (let i = 0; i < snaps.length; i += step) xlabels.push(i);
  if (xlabels[xlabels.length - 1] !== snaps.length - 1) xlabels.push(snaps.length - 1);
  return (
    <svg viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label="资产曲线">
      <defs>
        <linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1a73e8" stopOpacity="0.20" />
          <stop offset="100%" stopColor="#1a73e8" stopOpacity="0.01" />
        </linearGradient>
      </defs>
      {grid}
      <path d={area} fill="url(#eqGrad)" />
      <path d={line} fill="none" stroke="#1558b0" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
      {xlabels.map((i) => (
        <text key={i} x={x(i).toFixed(1)} y={H - 10} textAnchor="middle" fontSize="10.5" fill="#9aa0a6">{snaps[i].date.slice(5)}</text>
      ))}
      {snaps.map((s, i) => (
        <circle key={s.id || i} cx={x(i).toFixed(1)} cy={y(s.value).toFixed(1)} r="3.2" fill="#fff" stroke="#1558b0" strokeWidth="1.8">
          <title>{s.date}　总市值 {money(s.value)}{s.diff == null ? '' : '　较上期 ' + signedMoney(s.diff)}</title>
        </circle>
      ))}
    </svg>
  );
}

function Donut({ byCat, total }) {
  const used = byCat.filter((c) => c.value > 0);
  const cx = 95, cy = 95, r = 68, sw = 22, C = 2 * Math.PI * r;
  let offset = 0;
  const segs = used.map((c) => {
    const frac = total ? c.value / total : 0;
    const dash = Math.max(0, frac * C - 1.5);
    const el = (
      <circle key={c.name} cx={cx} cy={cy} r={r} fill="none" stroke={c.color} strokeWidth={sw}
        strokeDasharray={dash.toFixed(2) + ' ' + (C - dash).toFixed(2)}
        strokeDashoffset={(-offset * C).toFixed(2)}
        transform={'rotate(-90 ' + cx + ' ' + cy + ')'}>
        <title>{c.name + ' ' + money(c.value) + '（' + c.actualPct.toFixed(1) + '%）'}</title>
      </circle>
    );
    offset += frac;
    return el;
  });
  return (
    <svg viewBox="0 0 190 190" role="img" aria-label="资产配置环形图">
      <circle cx="95" cy="95" r="68" fill="none" stroke="#f1f3f4" strokeWidth="22" />
      {segs}
      {total ? (
        <>
          <text x="95" y="90" textAnchor="middle" fontSize="12" fill="#5f6368">总市值</text>
          <text x="95" y="112" textAnchor="middle" fontSize="17" fontWeight="600" fill="#202124">{shortMoney(total)}</text>
        </>
      ) : <text x="95" y="100" textAnchor="middle" fontSize="12" fill="#5f6368">暂无持仓</text>}
    </svg>
  );
}

function Legend({ byCat }) {
  const used = byCat.filter((c) => c.value > 0);
  if (!used.length) return <div className="empty">录入持仓后显示配置</div>;
  return (
    <>
      {used.map((c) => (
        <div className="legend-item" key={c.name}>
          <span className="legend-dot" style={{ background: c.color }} />
          <span className="legend-name">{c.name}</span>
          <span className="legend-val num">{shortMoney(c.value)}</span>
          <span className="legend-pct">{c.actualPct.toFixed(1)}%</span>
        </div>
      ))}
    </>
  );
}

function Modal({ title, sub, onClose, onSubmit, submitLabel, children }) {
  const formRef = useRef(null);
  useEffect(() => {
    const first = formRef.current && formRef.current.querySelector('input,select');
    if (first) first.focus();
  }, []);
  return (
    <div className="modal-mask" data-mask="1" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal" id="modal-form" role="dialog" aria-modal="true" aria-labelledby="modal-title"
        ref={formRef}
        onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
        <div className="modal-head"><h2 id="modal-title">{title}</h2><p>{sub}</p></div>
        <div className="modal-body">{children}</div>
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-primary">{submitLabel || '保存'}</button>
        </div>
      </form>
    </div>
  );
}

function Field({ label, id, value, onChange, type, extra }) {
  return (
    <div className="form-row">
      <label htmlFor={id}>{label}</label>
      <input className="input" id={id} type={type || 'text'} value={value}
        onChange={(e) => onChange(e.target.value)} {...(extra || {})} />
    </div>
  );
}

function HoldingModal({ initial, onClose, onSave }) {
  const [f, setF] = useState(() => ({
    name: initial ? initial.name : '', code: initial ? initial.code : '',
    category: initial ? initial.category : '权益', qty: initial ? initial.qty : '',
    cost: initial ? initial.cost : '', price: initial ? initial.price : '', note: initial ? initial.note : ''
  }));
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Modal title={initial ? '编辑持仓' : '新增持仓'} sub="数字按录入值原样计算，不做任何行情补全" onClose={onClose}
      onSubmit={() => {
        onSave({
          id: initial ? initial.id : uid(),
          name: String(f.name || '').trim() || '未命名',
          code: String(f.code || '').trim(),
          category: f.category || '其他',
          qty: num(f.qty), cost: num(f.cost), price: num(f.price),
          note: String(f.note || '').trim()
        });
      }}>
      <Field label="标的名称" id="f_name" value={f.name} onChange={set('name')} extra={{ required: true, maxLength: 60 }} />
      <Field label="代码（可留空）" id="f_code" value={f.code} onChange={set('code')} extra={{ maxLength: 30 }} />
      <div className="form-row">
        <label htmlFor="f_category">类别</label>
        <select className="input" id="f_category" value={f.category} onChange={(e) => set('category')(e.target.value)}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="form-grid">
        <Field label="数量" id="f_qty" value={f.qty} onChange={set('qty')} type="number" extra={{ step: 'any', min: 0, required: true }} />
        <Field label="成本价" id="f_cost" value={f.cost} onChange={set('cost')} type="number" extra={{ step: 'any', min: 0, required: true }} />
      </div>
      <Field label="现价" id="f_price" value={f.price} onChange={set('price')} type="number" extra={{ step: 'any', min: 0, required: true }} />
      <Field label="备注（可留空）" id="f_note" value={f.note} onChange={set('note')} extra={{ maxLength: 60 }} />
      <p className="hint">现价需手动维护；本站不会自动获取行情。</p>
    </Modal>
  );
}

function SnapshotModal({ totalValue, totalCost, onClose, onSave }) {
  const [date, setDate] = useState(today());
  const [value, setValue] = useState(totalValue.toFixed(2));
  const [cost, setCost] = useState(totalCost.toFixed(2));
  return (
    <Modal title="记一笔快照" sub="曲线只连接真实记录下来的点，不补齐缺失日期" onClose={onClose}
      onSubmit={() => { if (String(date).trim()) onSave({ id: uid(), date: String(date).trim(), value: num(value), cost: num(cost) }); }}>
      <Field label="日期" id="f_date" value={date} onChange={setDate} type="date" extra={{ required: true }} />
      <Field label="总市值" id="f_value" value={value} onChange={setValue} type="number" extra={{ step: 'any', required: true }} />
      <Field label="总成本（可选）" id="f_cost" value={cost} onChange={setCost} type="number" extra={{ step: 'any' }} />
      <p className="hint">默认填入当前持仓合计，可按当日实际资产修改；同一天重复记录会覆盖。</p>
    </Modal>
  );
}

function TradeModal({ onClose, onSave }) {
  const [date, setDate] = useState(today());
  const [type, setType] = useState('买入');
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  return (
    <Modal title="新增流水" sub="留一条可追溯的记录，方便日后核对" onClose={onClose}
      onSubmit={() => onSave({
        id: uid(), date: String(date).trim() || today(), type,
        name: String(name).trim() || '未命名', qty: num(qty), price: num(price), note: String(note).trim()
      })}>
      <Field label="日期" id="f_date" value={date} onChange={setDate} type="date" extra={{ required: true }} />
      <div className="form-row">
        <label htmlFor="f_type">类型</label>
        <select className="input" id="f_type" value={type} onChange={(e) => setType(e.target.value)}>
          {['买入', '卖出', '分红', '出入金'].map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <Field label="标的名称" id="f_name" value={name} onChange={setName} extra={{ required: true, maxLength: 60 }} />
      <div className="form-grid">
        <Field label="数量" id="f_qty" value={qty} onChange={setQty} type="number" extra={{ step: 'any' }} />
        <Field label="单价" id="f_price" value={price} onChange={setPrice} type="number" extra={{ step: 'any' }} />
      </div>
      <Field label="备注（可留空）" id="f_note" value={note} onChange={setNote} extra={{ maxLength: 60 }} />
      <p className="hint">流水仅作记录，不会自动改动持仓数量与成本。</p>
    </Modal>
  );
}

function TargetModal({ targets, onClose, onSave }) {
  const [vals, setVals] = useState(() => CATEGORIES.map((k) => String(num(targets[k]))));
  return (
    <Modal title="编辑目标配置" sub="用于计算偏离度，不给出买卖建议" onClose={onClose}
      onSubmit={() => {
        const out = {};
        CATEGORIES.forEach((k, i) => { out[k] = Math.max(0, num(vals[i])); });
        onSave(out);
      }}>
      <p className="hint" style={{ marginBottom: 12 }}>填写相对权重即可，页面会按比例归一。这里只定义结构，不产生任何交易指令。</p>
      {CATEGORIES.map((k, i) => (
        <Field key={k} label={k + ' 目标权重'} id={'f_t' + i} value={vals[i]} type="number"
          onChange={(v) => setVals((p) => p.map((x, j) => (j === i ? v : x)))} extra={{ step: 'any', min: 0 }} />
      ))}
    </Modal>
  );
}

export default function PortfolioView() {
  const app = useApp();
  const [state, setState] = useState(() => {
    let s = loadState();
    // 首次进入不预置演示持仓；浏览器里残留的演示样本也清掉，演示数据只能手动载入
    if (!s || s.demo) { s = emptyState(); saveState(s); }
    return s;
  });
  const [pv, setPv] = useState('overview');
  const [equityMode, setEquityMode] = useState('chart');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState('value');
  const [sortDir, setSortDir] = useState('desc');
  const [modal, setModal] = useState(null); // {type, id?}
  const fileRef = useRef(null);

  const update = useCallback((fn) => {
    setState((prev) => {
      const next = JSON.parse(JSON.stringify(prev));
      fn(next);
      if (!saveState(next)) app.toast('本地存储不可用，本次修改不会保留', 'err');
      return next;
    });
  }, [app]);

  const c = useMemo(() => calc(state), [state]);

  const setSubView = (v) => { if (SUB_VIEWS.indexOf(v) >= 0) { setPv(v); window.scrollTo({ top: 0, behavior: 'smooth' }); } };

  /* ---- 导出 / 导入 ---- */
  const exportJSON = () => {
    const payload = { app: 'Portfolio Desk', version: 1, exportedAt: new Date().toISOString(), demo: !!state.demo, data: state };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'portfolio-desk-' + today() + '.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    app.toast('备份已导出');
  };

  const importJSON = (file) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const p = JSON.parse(String(reader.result));
        const d = p && p.data ? p.data : p;
        if (!d || !Array.isArray(d.holdings)) throw new Error('格式不符');
        if (!window.confirm('导入会覆盖当前全部数据，确定继续？')) return;
        const prevState = JSON.parse(JSON.stringify(state));
        const next = {
          demo: !!d.demo,
          holdings: d.holdings,
          snapshots: Array.isArray(d.snapshots) ? d.snapshots : [],
          trades: Array.isArray(d.trades) ? d.trades : [],
          targets: d.targets || emptyState().targets,
          learn: d.learn || { progress: [], experiments: [] }
        };
        saveState(next);
        setState(next);
        app.toast('数据已导入', null, { label: '撤销', fn: () => { saveState(prevState); setState(prevState); app.toast('已撤销导入'); } });
      } catch (e) {
        app.toast('导入失败：文件不是有效的备份 JSON', 'err');
      }
    };
    reader.readAsText(file);
  };

  const loadDemo = () => {
    if (!window.confirm('载入演示样本会覆盖当前数据，确定继续？')) return;
    const prev = JSON.parse(JSON.stringify(state));
    const next = demoState();
    saveState(next); setState(next);
    app.toast('演示样本已载入', null, { label: '撤销', fn: () => { saveState(prev); setState(prev); app.toast('已撤销载入'); } });
  };

  const clearAll = () => {
    if (!window.confirm('清空全部持仓、快照与流水？建议先导出备份。')) return;
    const prev = JSON.parse(JSON.stringify(state));
    const next = emptyState();
    saveState(next); setState(next);
    app.toast('已清空，可以录入自己的数据了', null, { label: '撤销', fn: () => { saveState(prev); setState(prev); app.toast('已撤销清空'); } });
  };

  const deleteHolding = (id) => {
    if (!window.confirm('删除这条持仓？')) return;
    const prev = state.holdings.slice();
    update((s) => { s.holdings = s.holdings.filter((x) => x.id !== id); });
    app.toast('持仓已删除', null, { label: '撤销', fn: () => { update((s) => { s.holdings = prev; }); app.toast('已撤销删除'); } });
  };
  const deleteSnapshot = (id) => {
    if (!window.confirm('删除这条快照？')) return;
    const prev = state.snapshots.slice();
    update((s) => { s.snapshots = s.snapshots.filter((x) => x.id !== id); });
    app.toast('快照已删除', null, { label: '撤销', fn: () => { update((s) => { s.snapshots = prev; }); app.toast('已撤销删除'); } });
  };
  const deleteTrade = (id) => {
    if (!window.confirm('删除这条流水？')) return;
    const prev = state.trades.slice();
    update((s) => { s.trades = s.trades.filter((x) => x.id !== id); });
    app.toast('流水已删除', null, { label: '撤销', fn: () => { update((s) => { s.trades = prev; }); app.toast('已撤销删除'); } });
  };

  const saveHolding = (item) => {
    const isEdit = state.holdings.some((x) => x.id === item.id);
    update((s) => {
      if (isEdit) s.holdings = s.holdings.map((x) => (x.id === item.id ? item : x));
      else s.holdings.push(item);
    });
    setModal(null);
    app.toast(isEdit ? '持仓已更新' : '持仓已添加');
  };
  const saveSnapshot = (item) => {
    update((s) => {
      s.snapshots = s.snapshots.filter((x) => x.date !== item.date);
      s.snapshots.push(item);
    });
    setModal(null);
    app.toast('快照已记录');
  };
  const saveTrade = (item) => {
    update((s) => { s.trades.push(item); });
    setModal(null);
    app.toast('流水已记录');
  };
  const saveTargets = (out) => {
    update((s) => { s.targets = out; });
    setModal(null);
    app.toast('目标配置已更新');
  };

  /* ---- 供命令面板调用 ---- */
  app.actions.current.portfolioNewSnapshot = () => { setModal({ type: 'snapshot' }); };
  app.actions.current.portfolioNewHolding = () => { setModal({ type: 'holding', id: null }); };
  app.actions.current.portfolioNewTrade = () => { setModal({ type: 'trade' }); };
  app.actions.current.portfolioEditTarget = () => { setModal({ type: 'target' }); };
  app.actions.current.portfolioExport = exportJSON;
  app.actions.current.portfolioImport = () => { if (fileRef.current) fileRef.current.click(); };
  app.actions.current.portfolioDemo = loadDemo;
  app.actions.current.portfolioClear = clearAll;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && modal) setModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal]);

  const editingHolding = modal && modal.type === 'holding' && modal.id
    ? state.holdings.find((x) => x.id === modal.id) : null;

  const demo = !!state.demo;
  const badgeCls = 'badge ' + (demo ? 'badge-demo' : 'badge-live');

  /* ---- 持仓排序列表 ---- */
  const sortedHoldings = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = c.holdings.filter((h) => !q || (h.name + ' ' + h.code).toLowerCase().indexOf(q) >= 0);
    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => (num(a[sortKey]) - num(b[sortKey])) * dir);
    return list;
  }, [c, search, sortKey, sortDir]);

  const toggleSort = (k) => {
    if (sortKey === k) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else { setSortKey(k); setSortDir('desc'); }
  };

  const HoldingTable = ({ list, noActions }) => (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>标的</th><th>类别</th><th className="r">数量</th><th className="r">成本价</th><th className="r">现价</th>
            <th className="r">市值</th>
            {noActions ? (
              <><th className="r">浮动盈亏</th><th className="r">收益率</th></>
            ) : (
              <>
                <th className="r"><span data-sort="pnl" className="sort-link" role="button" tabIndex="0" aria-label="按浮动盈亏排序"
                  onClick={() => toggleSort('pnl')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort('pnl'); } }}>浮动盈亏</span></th>
                <th className="r"><span data-sort="rate" className="sort-link" role="button" tabIndex="0" aria-label="按收益率排序"
                  onClick={() => toggleSort('rate')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort('rate'); } }}>收益率</span></th>
                <th className="r">操作</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {list.map((h) => (
            <tr key={h.id}>
              <td><div className="name-cell">{h.name}</div><div className="code">{h.code || '—'}{h.note ? ' · ' + h.note : ''}</div></td>
              <td><span className="tag">{h.category}</span></td>
              <td className="r num">{h.qty.toLocaleString('zh-CN')}</td>
              <td className="r num">{h.cost.toFixed(3)}</td>
              <td className="r num">{h.price.toFixed(3)}</td>
              <td className="r num">{money(h.value)}</td>
              <td className={'r num ' + cls(h.pnl)}>{signedMoney(h.pnl)}</td>
              <td className={'r num ' + cls(h.rate)}>{pct(h.rate)}</td>
              {!noActions && (
                <td className="r">
                  <div className="row-actions">
                    <button className="link-btn" type="button" onClick={() => setModal({ type: 'holding', id: h.id })}>编辑</button>
                    <button className="link-btn danger" type="button" onClick={() => deleteHolding(h.id)}>删除</button>
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  /* ---- 总览 ---- */
  const renderOverview = () => {
    const diff = c.lastDiff;
    const kpis = [
      { label: '总市值', value: money(c.totalValue), foot: c.holdings.length + ' 个持仓 · 按最新录入现价计算', accent: true },
      { label: '累计浮动盈亏', value: signedMoney(c.pnl), valueCls: cls(c.pnl), foot: '成本合计 ' + money(c.totalCost) },
      { label: '浮动收益率', value: pct(c.rate), valueCls: cls(c.rate), foot: '未实现口径，未计费用与税费' },
      { label: '最近一期快照变化', value: diff == null ? '—' : signedMoney(diff), valueCls: diff == null ? 'flat' : cls(diff), foot: c.lastSnap ? '记录于 ' + c.lastSnap.date + ' · 相邻两点差额' : '尚无快照记录' }
    ];
    const recent = [];
    c.snaps.slice().reverse().slice(0, 3).forEach((s) => {
      recent.push({ date: s.date, main: '快照打卡 · 总市值 ' + money(s.value), val: s.diff == null ? '—' : signedMoney(s.diff), color: s.diff == null ? 'flat' : cls(s.diff) });
    });
    c.trades.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 3).forEach((t) => {
      recent.push({ date: t.date, main: t.type + ' · ' + t.name, val: money(num(t.qty) * num(t.price)), color: '' });
    });
    recent.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const recent6 = recent.slice(0, 6);
    const top5 = c.holdings.slice().sort((a, b) => b.pnl - a.pnl).slice(0, 5);

    return (
      <>
        {demo && (
          <div className="notice" id="demo-notice">
            <strong>这是演示样本。</strong>
            <span>标的、价格与历史快照均为虚构演示值，不代表任何真实行情。录入自己的持仓前，请到「数据与设置」一键清空。</span>
            <button className="notice-link" id="notice-clear" type="button" onClick={clearAll}>清空演示数据</button>
          </div>
        )}

        <div className="kpi-grid" id="kpi-grid">
          {kpis.map((it) => (
            <div className="kpi-card" key={it.label}>
              <div className="kpi-label">{it.accent ? <span className="kpi-accent" /> : null}{it.label}</div>
              <div className={'kpi-value num ' + (it.valueCls || '')}>{it.value}</div>
              <div className="kpi-foot">{it.foot}</div>
            </div>
          ))}
        </div>

        <div className="grid-2">
          <section className="card">
            <div className="card-head">
              <div>
                <h2>资产曲线</h2>
                <p className="card-sub">按每次记录的快照绘制，记录越多曲线越准</p>
              </div>
              <div className="segmented" id="equity-toggle" role="group" aria-label="资产曲线显示方式">
                <button className={'seg' + (equityMode === 'chart' ? ' active' : '')} type="button" aria-pressed={equityMode === 'chart'} onClick={() => setEquityMode('chart')}>图</button>
                <button className={'seg' + (equityMode === 'table' ? ' active' : '')} type="button" aria-pressed={equityMode === 'table'} onClick={() => setEquityMode('table')}>表</button>
              </div>
            </div>
            {equityMode === 'chart' ? (
              <div id="equity-chart" className="chart-box"><EquityChart snaps={c.snaps} /></div>
            ) : (
              <div id="equity-table" className="chart-box">
                {!c.snaps.length ? <EmptyHtml title="还没有快照" text="记一笔总市值后这里会列出精确数值。" /> : (
                  <>
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>日期</th><th className="r">总市值</th><th className="r">总成本</th><th className="r">浮动盈亏</th><th className="r">较上期</th></tr></thead>
                        <tbody>
                          {c.snaps.slice().reverse().map((s) => (
                            <tr key={s.id}>
                              <td className="num">{s.date}</td>
                              <td className="r num">{money(s.value)}</td>
                              <td className="r num">{money(s.cost)}</td>
                              <td className={'r num ' + cls(s.value - s.cost)}>{signedMoney(s.value - s.cost)}</td>
                              <td className={'r num ' + (s.diff == null ? 'flat' : cls(s.diff))}>{s.diff == null ? '—' : signedMoney(s.diff)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="card-sub" style={{ marginTop: 10 }}>较上期为相邻两个记录点的差额，含期间出入金，不等于当日盈亏。{state.demo ? '数据来源：虚构演示样本，不代表真实行情。' : '数据来源：使用者本地录入。'}</p>
                  </>
                )}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <div><h2>资产配置</h2><p className="card-sub">按最新市值口径聚合</p></div>
            </div>
            <div className="donut-wrap">
              <div id="alloc-chart" className="donut"><Donut byCat={c.byCat} total={c.totalValue} /></div>
              <div id="alloc-legend" className="legend"><Legend byCat={c.byCat} /></div>
            </div>
          </section>
        </div>

        <div className="grid-2">
          <section className="card">
            <div className="card-head">
              <div><h2>配置偏离度</h2><p className="card-sub">实际占比与目标占比的百分点差值，只呈现偏差，不给出买卖指令</p></div>
              <button className="btn btn-ghost btn-sm" id="btn-edit-target" type="button" onClick={() => setModal({ type: 'target' })}>调整目标</button>
            </div>
            <div id="rebalance-list">
              {c.byCat.map((k) => {
                const actual = Math.max(0, Math.min(100, k.actualPct));
                const target = Math.max(0, Math.min(100, k.targetPct));
                return (
                  <div className="dev-row" key={k.name}>
                    <div className="dev-top">
                      <strong>{k.name}</strong>
                      <span className="num">实际 {k.actualPct.toFixed(1)}% · 目标 {k.targetPct.toFixed(1)}% · 偏离 <b className={Math.abs(k.dev) < 0.05 ? 'flat' : 'pos'}>{k.dev > 0 ? '+' : ''}{k.dev.toFixed(1)}pp</b></span>
                    </div>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: actual.toFixed(1) + '%', background: k.color }} />
                      <div className="bar-target" style={{ left: target.toFixed(1) + '%' }} />
                    </div>
                  </div>
                );
              })}
              <p className="card-sub" style={{ marginTop: 12 }}>色条为实际占比，竖线为目标占比。目标值按填写比例归一，仅呈现偏差数值，不构成调仓建议。</p>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <div><h2>最近记录</h2><p className="card-sub">快照打卡与交易流水</p></div>
            </div>
            <div id="recent-records">
              {recent6.length ? recent6.map((it, i) => (
                <div className="recent-item" key={i}>
                  <span className="r-date">{it.date}</span>
                  <span className="r-main" title={it.main}>{it.main}</span>
                  <span className={'r-val ' + it.color}>{it.val}</span>
                </div>
              )) : <EmptyHtml title="还没有记录" text="快照与流水都会出现在这里。" />}
            </div>
          </section>
        </div>

        <section className="card">
          <div className="card-head">
            <div><h2>持仓速览</h2><p className="card-sub">按浮动盈亏排序</p></div>
            <button className="btn btn-ghost btn-sm" type="button" data-goto="holdings" onClick={() => setSubView('holdings')}>查看全部</button>
          </div>
          <div id="overview-holdings">
            {top5.length ? <HoldingTable list={top5} noActions /> : <EmptyHtml title="还没有持仓" text="录入持仓后这里按浮动盈亏排出前五。" />}
          </div>
        </section>
      </>
    );
  };

  /* ---- 持仓明细 ---- */
  const renderHoldings = () => (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h2>持仓明细</h2>
            <p className="card-sub">市值 = 数量 × 现价；浮动盈亏 = 市值 − 数量 × 成本价</p>
          </div>
          <div className="head-actions">
            <input className="input input-search" id="holding-search" type="search" placeholder="搜索名称或代码" aria-label="搜索持仓名称或代码"
              value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="btn btn-primary" id="btn-add-holding" type="button" onClick={() => setModal({ type: 'holding', id: null })}>新增持仓</button>
          </div>
        </div>
        <div id="holdings-table">
          {!c.holdings.length
            ? <EmptyHtml title="还没有持仓" text="点右上角「新增持仓」录入第一笔，或在「数据与设置」载入演示样本。" />
            : !sortedHoldings.length
              ? <EmptyHtml title="没有匹配的标的" text="换个关键词再试。" />
              : (
                <>
                  <HoldingTable list={sortedHoldings} />
                  <div className="table-wrap" style={{ marginTop: 8, border: 0 }}>
                    <table><tfoot>
                      <tr>
                        <td colSpan={5}>合计 · {sortedHoldings.length} 个标的</td>
                        <td className="r num">{money(sum(sortedHoldings, 'value'))}</td>
                        <td className={'r num ' + cls(sum(sortedHoldings, 'pnl'))}>{signedMoney(sum(sortedHoldings, 'pnl'))}</td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot></table>
                  </div>
                </>
              )}
        </div>
      </div>
      <div className="inline-note">
        <strong>口径说明</strong>
        <p>本站不拉取行情，现价由你手动维护。费用、分红、汇率与税费均未计入，收益率是未实现的浮动口径，不是实际到手收益。</p>
      </div>
    </>
  );

  /* ---- 资产配置 ---- */
  const renderAllocation = () => {
    const max = Math.max.apply(null, c.byCat.map((k) => Math.abs(k.pnl)).concat([1]));
    const used = c.byCat.filter((k) => k.value > 0 || k.pnl !== 0);
    return (
      <>
        <div className="grid-2">
          <section className="card">
            <div className="card-head"><div><h2>配置结构</h2><p className="card-sub">各类别市值与占比</p></div></div>
            <div className="donut-wrap">
              <div id="alloc-chart-2" className="donut"><Donut byCat={c.byCat} total={c.totalValue} /></div>
              <div id="alloc-legend-2" className="legend"><Legend byCat={c.byCat} /></div>
            </div>
          </section>
          <section className="card">
            <div className="card-head">
              <div><h2>类别明细</h2><p className="card-sub">含目标占比与偏离百分点</p></div>
              <button className="btn btn-ghost btn-sm" id="btn-edit-target-2" type="button" onClick={() => setModal({ type: 'target' })}>调整目标</button>
            </div>
            <div id="alloc-table">
              <div className="table-wrap">
                <table>
                  <thead><tr><th>类别</th><th className="r">市值</th><th className="r">实际</th><th className="r">目标</th><th className="r">偏离</th></tr></thead>
                  <tbody>
                    {c.byCat.map((k) => (
                      <tr key={k.name}>
                        <td><span className="legend-dot" style={{ display: 'inline-block', background: k.color, marginRight: 8 }} /><strong>{k.name}</strong></td>
                        <td className="r num">{money(k.value)}</td>
                        <td className="r num">{k.actualPct.toFixed(1)}%</td>
                        <td className="r num">{k.targetPct.toFixed(1)}%</td>
                        <td className={'r num ' + (Math.abs(k.dev) < 0.05 ? 'flat' : 'pos')}>{k.dev > 0 ? '+' : ''}{k.dev.toFixed(1)}pp</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="card-sub" style={{ marginTop: 10 }}>目标合计填写值 {c.targetSum.toFixed(0)}，页面按比例归一后展示。</p>
            </div>
          </section>
        </div>
        <section className="card">
          <div className="card-head"><div><h2>类别盈亏</h2><p className="card-sub">按持仓成本汇总，红涨绿跌</p></div></div>
          <div id="category-pnl">
            {used.length ? used.map((k) => {
              const w = Math.abs(k.pnl) / max * 100;
              return (
                <div className="dev-row" key={k.name}>
                  <div className="dev-top">
                    <strong>{k.name} <span className="sub-cell">{k.count} 个标的</span></strong>
                    <span className={'num ' + cls(k.pnl)}>{signedMoney(k.pnl)}　({pct(k.cost ? k.pnl / k.cost * 100 : 0)})</span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: w.toFixed(1) + '%', background: k.pnl >= 0 ? 'var(--up)' : 'var(--down)' }} />
                  </div>
                </div>
              );
            }) : <EmptyHtml title="暂无数据" text="录入持仓后按类别汇总盈亏。" />}
            <p className="card-sub" style={{ marginTop: 12 }}>条长按盈亏绝对值缩放，红为浮盈、绿为浮亏（A 股习惯口径）。</p>
          </div>
        </section>
      </>
    );
  };

  /* ---- 记录与流水 ---- */
  const renderRecords = () => {
    const snaps = c.snaps.slice().reverse();
    const trades = c.trades.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return (
      <>
        <div className="grid-2">
          <section className="card">
            <div className="card-head">
              <div><h2>快照打卡</h2><p className="card-sub">每天记一次总市值，曲线就是你自己攒出来的</p></div>
              <button className="btn btn-primary btn-sm" id="btn-snapshot-2" type="button" onClick={() => setModal({ type: 'snapshot' })}>记一笔</button>
            </div>
            <div id="snapshot-table">
              {snaps.length ? (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>日期</th><th className="r">总市值</th><th className="r">较上期</th><th className="r">操作</th></tr></thead>
                      <tbody>
                        {snaps.map((s) => (
                          <tr key={s.id}>
                            <td className="num">{s.date}</td>
                            <td className="r num">{money(s.value)}</td>
                            <td className={'r num ' + (s.diff == null ? 'flat' : cls(s.diff))}>{s.diff == null ? '—' : signedMoney(s.diff)}</td>
                            <td className="r"><button className="link-btn danger" type="button" onClick={() => deleteSnapshot(s.id)}>删除</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="card-sub" style={{ marginTop: 10 }}>同一天重复记录会覆盖当天数值。</p>
                </>
              ) : <EmptyHtml title="还没有快照" text="点「记一笔」把今天的总市值存下来。" />}
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <div><h2>交易流水</h2><p className="card-sub">仅作记录，不自动改动持仓数量</p></div>
              <button className="btn btn-ghost btn-sm" id="btn-add-trade" type="button" onClick={() => setModal({ type: 'trade' })}>新增流水</button>
            </div>
            <div id="trade-table">
              {trades.length ? (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>日期</th><th>类型</th><th>标的</th><th className="r">数量</th><th className="r">单价</th><th className="r">金额</th><th className="r">操作</th></tr></thead>
                    <tbody>
                      {trades.map((t) => (
                        <tr key={t.id}>
                          <td className="num">{t.date}</td>
                          <td><span className="tag">{t.type}</span></td>
                          <td>{t.name}{t.note ? <div className="sub-cell">{t.note}</div> : null}</td>
                          <td className="r num">{num(t.qty).toLocaleString('zh-CN')}</td>
                          <td className="r num">{num(t.price).toFixed(3)}</td>
                          <td className="r num">{money(num(t.qty) * num(t.price))}</td>
                          <td className="r"><button className="link-btn danger" type="button" onClick={() => deleteTrade(t.id)}>删除</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyHtml title="还没有流水" text="流水只作记录，不会自动改动持仓数量。" />}
            </div>
          </section>
        </div>
        <div className="inline-note">
          <strong>为什么是打卡，不是预测</strong>
          <p>净值曲线只反映已经记录下来的历史点，不推算、不补齐、不预测缺失日期。漏记的日子就空着，这比一条看起来很顺的假曲线有用。</p>
        </div>
      </>
    );
  };

  /* ---- 数据与设置 ---- */
  const renderSettings = () => (
    <>
      <div className="grid-2">
        <section className="card">
          <div className="card-head"><div><h2>数据管理</h2><p className="card-sub">数据只保存在这台设备的浏览器里</p></div></div>
          <div className="setting-rows">
            <div className="setting-row">
              <div><strong>载入演示样本</strong><p>用虚构标的填充完整界面，方便先看功能</p></div>
              <button className="btn btn-ghost" id="btn-load-demo" type="button" onClick={loadDemo}>载入</button>
            </div>
            <div className="setting-row">
              <div><strong>清空全部数据</strong><p>删除持仓、快照、流水，从空白开始</p></div>
              <button className="btn btn-danger-ghost" id="btn-clear" type="button" onClick={clearAll}>清空</button>
            </div>
            <div className="setting-row">
              <div><strong>导出备份</strong><p>下载 JSON 文件，含全部录入内容</p></div>
              <button className="btn btn-ghost" id="btn-export-2" type="button" onClick={exportJSON}>导出</button>
            </div>
            <div className="setting-row">
              <div><strong>导入备份</strong><p>从 JSON 文件恢复，会覆盖当前数据</p></div>
              <button className="btn btn-ghost" id="btn-import-2" type="button" onClick={() => { if (fileRef.current) fileRef.current.click(); }}>导入</button>
            </div>
          </div>
        </section>
        <section className="card">
          <div className="card-head"><div><h2>目标配置</h2><p className="card-sub">各类别目标占比，合计可以不是 100%，按填写值归一展示</p></div></div>
          <div id="target-summary">
            {CATEGORIES.map((k) => (
              <div className="target-row" key={k}><span>{k}</span><b>{num(state.targets[k]).toFixed(0)}%</b></div>
            ))}
            <p className="card-sub" style={{ marginTop: 10 }}>合计 {sum(CATEGORIES.map((k) => num(state.targets[k]))).toFixed(0)}%，展示时按比例归一。</p>
          </div>
          <button className="btn btn-ghost btn-sm" id="btn-edit-target-3" type="button" onClick={() => setModal({ type: 'target' })}>编辑目标占比</button>
        </section>
      </div>
      <section className="card doc-card">
        <h2>数据说明</h2>
        <p><strong>数据来源</strong>：本站不接入任何行情接口。所有持仓价格、数量、成本、快照与流水均由使用者手动录入，或来自明确标注的虚构演示样本。页面上的数字不构成对任何真实证券的描述。</p>
        <p><strong>计算口径</strong>：市值 = 数量 × 现价；成本 = 数量 × 成本价；浮动盈亏 = 市值 − 成本；收益率 = 浮动盈亏 ÷ 成本。快照曲线的相邻差值只是两个记录点的差额，不等于当日盈亏，因为期间可能有出入金。</p>
        <p><strong>隐私</strong>：数据存在浏览器 localStorage，不上传服务器。清除浏览器数据会一并删除，请自行导出备份。</p>
        <p className="disclaimer"><strong>免责声明</strong>：以上内容基于公开数据和量化分析，仅供参考，不构成投资建议。市场有风险，投资需谨慎。任何投资决策应结合个人风险承受能力、资金状况和投资目标独立判断，必要时咨询持牌专业机构。过往表现不预示未来收益。</p>
      </section>
    </>
  );

  const meta = PAGE_META[pv];

  return (
    <section className="view" id="view-portfolio">
      <div className="pd-scope">
        <div className="pd-head">
          <div>
            <h1 id="page-title">{meta[0]}</h1>
            <p id="page-sub">{meta[1]}</p>
          </div>
          <div className="pd-head-actions">
            <span className={badgeCls} id="data-badge">{demo ? '演示数据 · 非真实行情' : '自有数据 · 仅本地存储'}</span>
            <button className="btn btn-primary" id="btn-snapshot" type="button" onClick={() => setModal({ type: 'snapshot' })}>记一笔快照</button>
            <button className="btn btn-ghost" id="btn-export" type="button" onClick={exportJSON}>导出</button>
            <button className="btn btn-ghost" id="btn-import" type="button" onClick={() => { if (fileRef.current) fileRef.current.click(); }}>导入</button>
            <input type="file" id="file-input" accept="application/json,.json" aria-label="选择要导入的备份 JSON 文件" hidden
              ref={fileRef} onChange={(e) => { if (e.target.files && e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ''; }} />
          </div>
        </div>

        <div className="pd-tabs" role="tablist" aria-label="持仓工作台视图">
          {SUB_VIEWS.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={pv === k}
              className={'pd-tab' + (pv === k ? ' active' : '')} onClick={() => setSubView(k)}>
              {PAGE_META[k][0]}
            </button>
          ))}
        </div>

        {pv === 'overview' && renderOverview()}
        {pv === 'learn' && (
          <LearnPanel state={state} update={update} toast={app.toast} go={(v) => setSubView(v)} />
        )}
        {pv === 'holdings' && renderHoldings()}
        {pv === 'allocation' && renderAllocation()}
        {pv === 'records' && renderRecords()}
        {pv === 'settings' && renderSettings()}

        <div className="pd-foot">投资工作台 · 本地优先的持仓与收益记录工具 · 不提供实时行情与投资建议</div>

        {modal && modal.type === 'holding' && (
          <HoldingModal initial={editingHolding} onClose={() => setModal(null)} onSave={saveHolding} />
        )}
        {modal && modal.type === 'snapshot' && (
          <SnapshotModal totalValue={c.totalValue} totalCost={c.totalCost} onClose={() => setModal(null)} onSave={saveSnapshot} />
        )}
        {modal && modal.type === 'trade' && (
          <TradeModal onClose={() => setModal(null)} onSave={saveTrade} />
        )}
        {modal && modal.type === 'target' && (
          <TargetModal targets={state.targets} onClose={() => setModal(null)} onSave={saveTargets} />
        )}
      </div>
    </section>
  );
}

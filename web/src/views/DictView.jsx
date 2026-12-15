import React, { useEffect, useState } from 'react';
import { api } from '../lib.js';
import { ErrState } from '../components.jsx';
import { useApp } from '../context.js';

export default function DictView() {
  const app = useApp();
  const [cat, setCat] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    api('/api/macro/catalog')
      .then((d) => { setCat(d); setErr(null); app.setStatus('ok', '已连接'); })
      .catch((e) => { setErr(e); app.setStatus('err', '读取失败'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="view" id="view-dict">
      <div className="page-head">
        <div>
          <h1>数据字典</h1>
          <p>本工作台使用的全部序列及其定义。每一项都可点击序列 ID 前往 FRED 原始页面核对。</p>
        </div>
        <div className="page-meta" id="dcMeta">
          {cat ? (
            <>
              序列 <b>{cat.count}</b><br />分组 <b>{cat.groups.length}</b><br />来源 <b>FRED</b>
            </>
          ) : null}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>序列清单</h2>
            <div className="sub" id="dcSub">{cat ? '共 ' + cat.count + ' 条序列，分 ' + cat.groups.length + ' 组' : ''}</div>
          </div>
        </div>
        <div className="panel-body tight">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th style={{ minWidth: 120 }}>序列 ID</th>
                  <th style={{ minWidth: 150 }}>名称</th>
                  <th>分组</th>
                  <th>频率</th>
                  <th style={{ minWidth: 170 }}>单位</th>
                  <th style={{ minWidth: 300 }}>口径说明</th>
                </tr>
              </thead>
              <tbody id="dcBody">
                {err ? (
                  <tr><td colSpan={6}><ErrState error={err} /></td></tr>
                ) : cat ? cat.groups.map((g) => g.items.map((it) => (
                  <tr key={it.id}>
                    <td><a className="dict-id" href={it.url} target="_blank" rel="noopener">{it.id}</a></td>
                    <td className="tname">{it.name}</td>
                    <td><span className="chip">{it.group}</span></td>
                    <td>{it.freq}</td>
                    <td className="tunit">{it.unit}</td>
                    <td style={{ color: 'var(--ink2)' }}>{it.desc}</td>
                  </tr>
                ))) : (
                  <tr><td colSpan={6} style={{ padding: 26 }}><div className="skeleton" style={{ width: '60%' }} /></td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>来源与再分发</h2></div>
        <div className="panel-body">
          <p style={{ fontSize: 12.5, color: 'var(--ink2)', lineHeight: 1.9 }} id="dcSource">
            {cat ? (
              <>
                {cat.source}。<br />{cat.note}
                <br />FRED 序列的使用须遵守圣路易斯联储的再分发条款；本工具仅在本地展示，未做二次分发。
              </>
            ) : ''}
          </p>
        </div>
      </div>
    </section>
  );
}

import React, { useEffect, useRef } from 'react';
import { lineChart, multiLineChart, scatterChart } from './charts.js';

function useDraw(draw, deps) {
  const ref = useRef(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    draw(host);
    let t = null;
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(() => draw(host), 220);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

export const LineChart = React.memo(function LineChart({ id, points, cfg, className, style }) {
  const ref = useDraw((host) => lineChart(host, points, cfg), [points, cfg]);
  return <div ref={ref} id={id} className={className || 'chart-box'} style={style} />;
});

export const MultiLineChart = React.memo(function MultiLineChart({ id, series, cfg, className, style }) {
  const ref = useDraw((host) => multiLineChart(host, series, cfg), [series, cfg]);
  return <div ref={ref} id={id} className={className || 'chart-box'} style={style} />;
});

export const ScatterChart = React.memo(function ScatterChart({ id, traj, cfg, className, style }) {
  const ref = useDraw((host) => scatterChart(host, traj, cfg), [traj, cfg]);
  return <div ref={ref} id={id} className={className || 'chart-box'} style={style} />;
});

export function Notes({ id, items, className, style }) {
  return (
    <ul className={className || 'notes'} id={id} style={style}>
      {(items || []).map((t, i) => (
        <li key={i}>{typeof t === 'string' ? t : t}</li>
      ))}
    </ul>
  );
}

export function ErrState({ error }) {
  return (
    <div className="state">
      <h3>无法读取数据</h3>
      <p>{error && error.message ? error.message : String(error || '')}</p>
      <div className="hint">
        请确认本地服务已启动：在项目目录运行 <code>python webui_server.py</code>，
        然后访问 <code>http://127.0.0.1:8765/</code>。
        <br />
        若直接用文件方式打开了 HTML，浏览器会因跨源限制拒绝请求。
      </div>
    </div>
  );
}

export function Skeleton({ height, width }) {
  return <div className="skeleton" style={{ width: width || '100%', height: height || 280 }} />;
}

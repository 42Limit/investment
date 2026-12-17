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
  const status = error && error.status;
  let title = '无法读取数据';
  let hint = '请稍后重试，或刷新页面。';
  if (status === 401) {
    title = '接口未授权（401）';
    hint = '网关的配置漏放行了这条路径：页面路径需加入 PUBLIC_PATHS，读取接口需加入 _authorized 的放行前缀。这是部署配置问题，不是本地服务问题。';
  } else if (status === 404) {
    title = '接口不存在（404）';
    hint = '前端请求的路径没有对应后端路由，或网关 ROUTES 未注册该路径。';
  } else if (status === 502 || status === 503 || status === 504) {
    title = '后端服务暂不可用（' + status + '）';
    hint = '网关已放行请求，但后端服务未就绪或返回错误。稍后重试即可。';
  } else if (!status) {
    title = '无法连接服务';
    hint = '网络不通或服务未启动。若在本地直接打开 HTML 文件，浏览器会因跨源限制拒绝请求；请通过网关地址访问。';
  }
  return (
    <div className="state">
      <h3>{title}</h3>
      <p>{error && error.message ? error.message : String(error || '')}</p>
      <div className="hint">{hint}</div>
    </div>
  );
}

export function Skeleton({ height, width }) {
  return <div className="skeleton" style={{ width: width || '100%', height: height || 280 }} />;
}

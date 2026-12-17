/* 通用工具：请求、格式化、日期 */
export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function pad2(n) { return (n < 10 ? '0' : '') + n; }

export function api(path) {
  return fetch(path, { headers: { Accept: 'application/json' } })
    .then((r) => {
      if (!r.ok) {
        const err = new Error('HTTP ' + r.status);
        err.status = r.status;
        throw err;
      }
      return r.json();
    })
    .then((d) => {
      if (d && d.ok === false) throw new Error(d.error || '接口返回失败');
      return d;
    });
}

export function settle(p) {
  return p.then((v) => ({ v, e: null }), (e) => ({ v: null, e }));
}

export function decimalsFor(v) {
  const a = Math.abs(v);
  if (a >= 10000) return 0;
  if (a >= 100) return 1;
  if (a >= 1) return 2;
  return 3;
}

export function fmtNum(v, d) {
  if (v == null || !isFinite(v)) return '—';
  const dig = d == null ? decimalsFor(v) : d;
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: dig, maximumFractionDigits: dig });
}

export function fmtSigned(v, d, suffix) {
  if (v == null || !isFinite(v)) return '—';
  const dig = d == null ? 2 : d;
  const s = (v > 0 ? '+' : v < 0 ? '−' : '') +
    Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dig, maximumFractionDigits: dig });
  return s + (suffix || '');
}

export function fmtChg(v, d, suffix) {
  if (v == null || !isFinite(v)) return '—';
  const dig = d == null ? 2 : d;
  if (Math.abs(v) < 0.5 * Math.pow(10, -dig)) return '持平';
  return fmtSigned(v, d, suffix);
}

export function quarterLabel(ds) {
  if (!ds) return '';
  const y = ds.slice(0, 4), m = parseInt(ds.slice(5, 7), 10);
  return y + 'Q' + Math.floor((m - 1) / 3 + 1);
}

export function signCls(v, deadband) {
  if (v == null || !isFinite(v)) return 'flat';
  const db = deadband == null ? 1e-9 : deadband;
  if (v > db) return 'pos';
  if (v < -db) return 'neg';
  return 'flat';
}

export function fmtDate(s) { return s ? s.slice(0, 10) : '—'; }

export function parseDate(s) {
  const p = String(s).slice(0, 10).split('-');
  return Date.UTC(+p[0], (+p[1]) - 1, +p[2] || 1);
}

export function csvDownload(filename, text) {
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

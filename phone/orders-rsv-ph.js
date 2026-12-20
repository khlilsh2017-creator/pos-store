// Cloud Mobile Orders Reservations Drawer (E:\pos\phone\orders-rsv-ph.js)
(function () {
  function apiBase() {
    if (window.POSApiClient?.getBaseUrl) return window.POSApiClient.getBaseUrl();
    if (typeof API_URL !== 'undefined' && API_URL) return API_URL;
    if (typeof API !== 'undefined' && API) return API;
    return 'https://api.ibnalmukhtar.com';
  }
  function hdr(json = false) {
    const t = localStorage.getItem('token') || '';
    const h = { Authorization: `Bearer ${t}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  const esc = v => String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  function injectBtn() {
    if (document.getElementById('phRsvOpenBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'phRsvOpenBtn';
    btn.type = 'button';
    btn.innerHTML = '📌 الحجوزات';
    btn.style.cssText = 'position:fixed;bottom:76px;left:14px;z-index:900;background:#7c3aed;color:#fff;border:none;border-radius:999px;padding:9px 14px;font-weight:700;font-size:0.84rem;box-shadow:0 4px 14px rgba(0,0,0,0.28);cursor:pointer;';
    btn.onclick = openDrawer;
    document.body.appendChild(btn);
  }

  async function openDrawer() {
    let modal = document.getElementById('phRsvModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'phRsvModal';
      modal.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.6);display:flex;align-items:flex-end;justify-content:center;';
      modal.innerHTML = `<div style="background:var(--card-bg,#fff);color:var(--text,#0f172a);width:100%;max-width:600px;max-height:82vh;border-radius:16px 16px 0 0;display:flex;flex-direction:column;overflow:hidden;" dir="rtl">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid #cbd5e1;">
          <strong>📌 طلبات الحجز المفتوحة</strong>
          <button onclick="document.getElementById('phRsvModal').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:inherit;">×</button>
        </div>
        <div id="phRsvList" style="padding:12px;overflow:auto;flex:1;">جاري التحميل...</div>
      </div>`;
      document.body.appendChild(modal);
    }
    const list = document.getElementById('phRsvList');
    try {
      const r = await fetch(`${apiBase()}/online-reservations?status=open`, { headers: hdr() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'تعذر التحميل');
      const rows = d.reservations || [];
      list.innerHTML = rows.length ? rows.map(rv => {
        const items = (rv.items || []).filter(i => i.status !== 'cancelled').map(i => `${esc(i.product_name)} × ${i.quantity}`).join('، ');
        return `<div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px;margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${esc(rv.reservation_number)} — ${esc(rv.customer_name || '')}</strong>
            <span style="font-size:0.75rem;padding:2px 8px;border-radius:999px;background:${rv.status === 'confirmed' ? '#dbeafe' : '#fef3c7'};color:${rv.status === 'confirmed' ? '#1e40af' : '#92400e'};">${rv.status === 'confirmed' ? 'مؤكد' : 'بانتظار التأكيد'}</span>
          </div>
          <div style="font-size:0.82rem;margin:6px 0;opacity:0.85;">${items || '—'}</div>
          <div style="font-size:0.82rem;font-weight:700;">الإجمالي: ${Number(rv.total_amount || 0).toFixed(2)} | عربون: ${Number(rv.deposit_amount || 0).toFixed(2)}</div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            ${rv.status === 'pending_reserve' ? `<button onclick="window.__phConfirmRsv(${rv.id})" style="flex:1;padding:6px;border:none;border-radius:8px;background:#16a34a;color:#fff;font-weight:700;">تأكيد الحجز</button>` : ''}
            <button onclick="window.__phCancelRsv(${rv.id})" style="flex:1;padding:6px;border:none;border-radius:8px;background:#dc2626;color:#fff;font-weight:700;">إلغاء</button>
          </div>
        </div>`;
      }).join('') : '<div style="text-align:center;padding:24px;opacity:0.7;">لا توجد حجوزات مفتوحة حالياً</div>';
    } catch (e) {
      list.innerHTML = `<div style="color:#dc2626;text-align:center;padding:18px;">${esc(e.message)}</div>`;
    }
  }

  window.__phConfirmRsv = async function (id) {
    const r = await fetch(`${apiBase()}/online-reservations/${id}/confirm`, { method: 'POST', headers: hdr(true), body: '{}' });
    if (r.ok) openDrawer(); else alert('تعذر تأكيد الحجز');
  };
  window.__phCancelRsv = async function (id) {
    if (!confirm('إلغاء هذا الحجز وتحرير الكمية؟')) return;
    const r = await fetch(`${apiBase()}/online-reservations/${id}/cancel`, { method: 'POST', headers: hdr(true), body: JSON.stringify({ reason: 'إلغاء من الجوال' }) });
    if (r.ok) openDrawer(); else alert('تعذر إلغاء الحجز');
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectBtn);
  else injectBtn();
})();

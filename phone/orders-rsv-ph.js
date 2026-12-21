// Cloud Mobile Orders Reservations & Remote Vouchers Drawer (E:\pos\phone\orders-rsv-ph.js)
(function () {
  function apiBase() {
    if (window.API_BASE_URL) return String(window.API_BASE_URL).replace(/\/$/, '');
    if (window.POSApiClient?.getBaseUrl) return String(window.POSApiClient.getBaseUrl()).replace(/\/$/, '');
    if (window.apiClient?.baseUrl) return String(window.apiClient.baseUrl).replace(/\/$/, '');
    if (typeof API_URL !== 'undefined' && API_URL) return API_URL;
    if (typeof API !== 'undefined' && API) return API;
    return localStorage.getItem('posApiBase') || 'https://api.ibnalmukhtar.com';
  }
  function hdr(json = false) {
    const t = localStorage.getItem('pos_token') || localStorage.getItem('token') || '';
    const h = { Authorization: `Bearer ${t}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  const esc = v => String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const fmt = v => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

  function injectBtn() {
    if (document.getElementById('phRsvOpenBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'phRsvOpenBtn';
    btn.type = 'button';
    btn.innerHTML = '📌 الحجوزات والسندات';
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
      modal.innerHTML = `<div style="background:var(--card-bg,#fff);color:var(--text,#0f172a);width:100%;max-width:600px;max-height:85vh;border-radius:16px 16px 0 0;display:flex;flex-direction:column;overflow:hidden;" dir="rtl">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid #cbd5e1;gap:8px;">
          <strong>📌 الحجوزات وسندات العربون (عن بُعد)</strong>
          <div style="display:flex;gap:8px;align-items:center;">
            <button onclick="location.href='add_order_ph.html?mode=reservation'" style="background:#7c3aed;color:#fff;border:none;border-radius:8px;padding:5px 10px;font-size:0.78rem;font-weight:700;cursor:pointer;">+ حجز جديد</button>
            <button onclick="document.getElementById('phRsvModal').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:inherit;">×</button>
          </div>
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
      window.__phRsvMap = {};
      rows.forEach(rv => { window.__phRsvMap[rv.id] = rv; });
      list.innerHTML = rows.length ? rows.map(rv => {
        const activeItems = (rv.items || []).filter(i => i.status !== 'cancelled');
        const items = activeItems.map(i => `${esc(i.product_name)} × ${i.quantity}`).join('، ');
        const rem = Math.max(0, Number(rv.total_amount || 0) - Number(rv.deposit_amount || 0));
        return `<div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px;margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <strong>${esc(rv.reservation_number)} — ${esc(rv.customer_name || '')}</strong>
            <span style="font-size:0.75rem;padding:2px 8px;border-radius:999px;background:${rv.status === 'confirmed' ? '#dbeafe' : '#fef3c7'};color:${rv.status === 'confirmed' ? '#1e40af' : '#92400e'};">${rv.status === 'confirmed' ? 'مؤكد' : 'بانتظار التأكيد'}</span>
          </div>
          <div style="font-size:0.82rem;margin:6px 0;opacity:0.85;">${items || '—'}</div>
          <div style="font-size:0.82rem;font-weight:700;">الإجمالي: ${fmt(rv.total_amount)} | عربون: <span style="color:#16a34a;">${fmt(rv.deposit_amount)}</span> | متبقي: <span style="color:#b45309;">${fmt(rem)}</span></div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
            ${rv.status === 'pending_reserve' ? `<button onclick="window.__phConfirmRsv(${rv.id})" style="flex:1;min-width:80px;padding:6px;border:none;border-radius:8px;background:#16a34a;color:#fff;font-weight:700;">تأكيد</button>` : ''}
            <button onclick="location.href='add_order_ph.html?reservation_id=${rv.id}'" style="flex:1;min-width:80px;padding:6px;border:none;border-radius:8px;background:#2563eb;color:#fff;font-weight:700;">تحويل لطلب</button>
            <button onclick="window.__phAddDeposit(${rv.id}, ${rv.online_customer_id})" style="flex:1;min-width:80px;padding:6px;border:none;border-radius:8px;background:#d97706;color:#fff;font-weight:700;">💰 سند عربون</button>
            <button onclick="window.__phShareRsvWa(${rv.id})" style="padding:6px 10px;border:none;border-radius:8px;background:#15803d;color:#fff;font-weight:700;">واتساب</button>
            <button onclick="window.__phCancelRsv(${rv.id})" style="padding:6px 10px;border:none;border-radius:8px;background:#dc2626;color:#fff;font-weight:700;">إلغاء</button>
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
  window.__phAddDeposit = async function (rsvId, customerId) {
    const amtStr = prompt('أدخل مبلغ العربون (سند قبض سحابي):');
    const amount = Number(amtStr || 0);
    if (!amount || amount <= 0) return;
    const isWallet = confirm('هل الدفع عبر محفظة إلكترونية؟\n(موافق = محفظة | إلغاء = نقداً)');
    const walletRef = isWallet ? (prompt('رقم المرجع / الحوالة (اختياري):') || '') : '';
    const r = await fetch(`${apiBase()}/online-customers/${customerId}/vouchers`, {
      method: 'POST',
      headers: hdr(true),
      body: JSON.stringify({
        voucher_type: 'receipt_deposit',
        amount,
        payment_method: isWallet ? 'wallet' : 'cash',
        wallet_reference: walletRef || null,
        reservation_id: rsvId,
        note: `عربون حجز #${rsvId} من الجوال`
      })
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { alert(`تم إصدار سند القبض السحابي ${d.voucher?.voucher_number || ''} بنجاح`); openDrawer(); }
    else alert(d.error || 'تعذر تسجيل سند العربون');
  };
  window.__phShareRsvWa = function (id) {
    const rv = window.__phRsvMap?.[id];
    if (!rv) return;
    const items = (rv.items || []).filter(i => i.status !== 'cancelled').map((i, idx) => `${idx + 1}. ${i.product_name} × ${i.quantity} = ${fmt(i.line_total)}`).join('\n');
    const rem = Math.max(0, Number(rv.total_amount || 0) - Number(rv.deposit_amount || 0));
    const msg = [`📌 *إيصال حجز رقم ${rv.reservation_number}*`, `العميل: ${rv.customer_name || ''}`, items, `إجمالي الحجز: ${fmt(rv.total_amount)} ريال`, `العربون المدفوع: ${fmt(rv.deposit_amount)} ريال`, `المتبقي عند التسليم: *${fmt(rem)} ريال*`].filter(Boolean).join('\n');
    const ph = String(rv.customer_phone || '').replace(/[^\d]/g, '');
    const wa = ph.startsWith('967') ? ph : (ph.length === 9 ? '967' + ph : ph);
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank');
  };
  window.__phCancelRsv = async function (id) {
    if (!confirm('إلغاء هذا الحجز وتحرير الكمية؟')) return;
    const r = await fetch(`${apiBase()}/online-reservations/${id}/cancel`, { method: 'POST', headers: hdr(true), body: JSON.stringify({ reason: 'إلغاء من الجوال' }) });
    if (r.ok) openDrawer(); else alert('تعذر إلغاء الحجز');
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectBtn);
  else injectBtn();
})();

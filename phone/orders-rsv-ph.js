/**
 * orders-rsv-ph.js (v6-Pro — Mobile Bottom-Sheet Modals, Zero prompt/confirm/alert)
 * تبويب الحجوزات داخل /phone/orders.html
 */
(function () {
  'use strict';

  const ST = { reservations: [], wallets: [], filter: 'open', selectedItems: {} };
  const STATUS_AR = {
    pending_reserve: 'بانتظار التأكيد', confirmed: 'محجوز ومؤكد',
    partial_converted: 'محوّل جزئياً', converted: 'محوّل لطلب',
    cancelled: 'ملغي', expired: 'منتهي'
  };

  function apiBase() {
    if (window.API_BASE_URL) return String(window.API_BASE_URL).replace(/\/$/, '');
    if (window.POSApiClient && typeof window.POSApiClient.getBaseUrl === 'function') return String(window.POSApiClient.getBaseUrl() || '').replace(/\/$/, '');
    if (window.apiClient && window.apiClient.baseUrl) return String(window.apiClient.baseUrl).replace(/\/$/, '');
    return String(localStorage.getItem('posApiBase') || '').replace(/\/$/, '');
  }
  function authHdr(json) {
    const t = localStorage.getItem('pos_token') || localStorage.getItem('token') || '';
    const h = { Authorization: `Bearer ${t}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }
  function fmtNum(v) { return Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fmtDate(d) {
    if (!d) return '—';
    try { const dt = new Date(d); return isNaN(dt.getTime()) ? String(d) : dt.toLocaleString('ar-YE', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return String(d); }
  }
  function toast(msg, type) {
    if (typeof window.showNotice === 'function') return window.showNotice(msg, type || 'info');
    let b = document.getElementById('phRsvToast');
    if (!b) { b = document.createElement('div'); b.id = 'phRsvToast'; b.style.cssText = 'position:fixed;bottom:76px;left:16px;right:16px;z-index:99999;display:flex;flex-direction:column;gap:8px;'; document.body.appendChild(b); }
    const el = document.createElement('div');
    el.style.cssText = `background:${type === 'error' ? '#dc2626' : (type === 'success' ? '#15803d' : '#0f172a')};color:#fff;padding:11px 14px;border-radius:12px;font-weight:800;font-size:13px;text-align:center;box-shadow:0 8px 20px rgba(0,0,0,.22);`;
    el.textContent = msg; b.appendChild(el); setTimeout(() => el.remove(), 3400);
  }

  function injectCss() {
    if (document.getElementById('phRsvProCss')) return;
    const s = document.createElement('style');
    s.id = 'phRsvProCss';
    s.textContent = `
      .phr-card { background:#fff; border:1px solid #e2e8f0; border-radius:14px; padding:12px 14px; margin-bottom:10px; box-shadow:0 2px 6px rgba(15,23,42,.04); }
      .phr-pill { display:inline-block; padding:3px 8px; border-radius:999px; font-size:11px; font-weight:800; }
      .phr-btn { border:0; border-radius:9px; padding:8px 11px; font-size:12.5px; font-weight:800; cursor:pointer; font-family:inherit; display:inline-flex; align-items:center; gap:4px; }
      .phr-sheet-bg { position:fixed; inset:0; background:rgba(15,23,42,.55); z-index:99990; display:flex; align-items:flex-end; justify-content:center; direction:rtl; }
      .phr-sheet { background:#fff; width:100%; max-width:560px; max-height:88vh; overflow-y:auto; border-radius:20px 20px 0 0; padding:16px 16px 24px; box-shadow:0 -10px 30px rgba(0,0,0,.22); }
      .phr-fld { margin-bottom:11px; }
      .phr-fld label { display:block; font-size:12px; font-weight:800; color:#334155; margin-bottom:4px; }
      .phr-fld input, .phr-fld select { width:100%; border:1px solid #cbd5e1; border-radius:9px; padding:9px 11px; font-size:14px; font-family:inherit; box-sizing:border-box; }
    `;
    document.head.appendChild(s);
  }

  function openSheet(html, id) {
    const sid = id || 'phrSheet1';
    closeSheet(sid);
    const bg = document.createElement('div');
    bg.id = sid; bg.className = 'phr-sheet-bg';
    bg.innerHTML = `<div class="phr-sheet">${html}</div>`;
    bg.addEventListener('click', e => { if (e.target === bg) closeSheet(sid); });
    document.body.appendChild(bg);
  }
  function closeSheet(id) { const el = document.getElementById(id || 'phrSheet1'); if (el) el.remove(); }

  async function ensureWallets() {
    if (ST.wallets.length) return ST.wallets;
    try {
      const r = await fetch(`${apiBase()}/wallets`, { headers: authHdr() });
      const d = await r.json();
      ST.wallets = Array.isArray(d) ? d : (d.wallets || d.data || []);
    } catch (_) { ST.wallets = []; }
    return ST.wallets;
  }

  async function loadList() {
    const host = document.getElementById('phRsvHost');
    if (host) host.innerHTML = '<div style="text-align:center;padding:24px;color:#64748b;">جاري تحميل الحجوزات...</div>';
    try {
      const res = await fetch(`${apiBase()}/online-reservations?status=${encodeURIComponent(ST.filter)}`, { headers: authHdr() });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'تعذر تحميل الحجوزات');
      ST.reservations = d.reservations || [];
      renderList();
    } catch (e) { toast(e.message, 'error'); }
  }

  function findRsv(id) { return ST.reservations.find(x => Number(x.id) === Number(id)) || null; }

  function renderList() {
    const host = document.getElementById('phRsvHost');
    if (!host) return;
    const bar = `
      <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center;">
        <select style="flex:1;min-width:140px;padding:8px;border-radius:9px;border:1px solid #cbd5e1;font-family:inherit;" onchange="window.PhRsvPro.setFilter(this.value)">
          <option value="open" ${ST.filter === 'open' ? 'selected' : ''}>الحجوزات المفتوحة</option>
          <option value="pending_reserve" ${ST.filter === 'pending_reserve' ? 'selected' : ''}>بانتظار التأكيد</option>
          <option value="confirmed" ${ST.filter === 'confirmed' ? 'selected' : ''}>محجوز ومؤكد</option>
          <option value="all" ${ST.filter === 'all' ? 'selected' : ''}>الكل</option>
        </select>
        <button class="phr-btn" style="background:#1e3a8a;color:#fff;" onclick="window.location.href='/phone/add_order_ph.html?mode=reservation'">➕ حجز جديد</button>
      </div>`;
    if (!ST.reservations.length) {
      host.innerHTML = bar + '<div class="phr-card" style="text-align:center;color:#64748b;padding:28px;">لا توجد حجوزات حالياً.</div>';
      return;
    }
    const cards = ST.reservations.map(r => {
      const dep = Number(r.deposit_amount || 0);
      const tot = Number(r.total_amount || 0);
      const rem = Math.max(0, tot - dep);
      const isOpen = ['pending_reserve', 'confirmed', 'partial_converted'].includes(r.status);
      return `
        <div class="phr-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <div>
              <div style="font-weight:900;font-size:15px;">${esc(r.reservation_number || '#' + r.id)}</div>
              <div style="font-size:13px;font-weight:700;margin-top:2px;">${esc(r.customer_name || 'عميل')} • <span dir="ltr">${esc(r.customer_phone || '—')}</span></div>
            </div>
            <span class="phr-pill" style="background:${r.status === 'confirmed' ? '#dcfce7;color:#166534' : (r.status === 'pending_reserve' ? '#fef3c7;color:#92400e' : '#e2e8f0;color:#334155')}">${esc(STATUS_AR[r.status] || r.status)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;margin-top:10px;padding-top:8px;border-top:1px solid #f1f5f9;font-size:12.5px;">
            <div>الإجمالي: <strong>${fmtNum(tot)}</strong></div>
            <div style="color:${(tot > 0 && rem <= 0.01) ? '#059669' : (dep > 0 ? '#15803d' : '#64748b')};">${(tot > 0 && rem <= 0.01) ? '<strong>✅ محاسب جاهز</strong>' : (dep > 0 ? `عربون: <strong>${fmtNum(dep)}</strong>` : 'بدون عربون')}</div>
            <div>المتبقي: <strong>${fmtNum(rem)}</strong></div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;">
            <button class="phr-btn" style="background:#1e3a8a;color:#fff;flex:1;justify-content:center;" onclick="window.PhRsvPro.openDetail(${r.id})">👁️ عرض الحجز</button>
            <button class="phr-btn" style="background:#f1f5f9;color:#0f172a;" onclick="window.PhRsvPro.receipt(${r.id},'print')">🖨️</button>
            <button class="phr-btn" style="background:#16a34a;color:#fff;" onclick="window.PhRsvPro.receipt(${r.id},'wa')">💬</button>
            ${isOpen ? `<button class="phr-btn" style="background:#d97706;color:#fff;" onclick="window.location.href='/phone/add_order_ph.html?reservation_id=${r.id}'">🚚 تحويل</button>` : ''}
          </div>
        </div>`;
    }).join('');
    host.innerHTML = bar + cards;
  }

  function openDetail(id) {
    const r = findRsv(id);
    if (!r) return;
    const dep = Number(r.deposit_amount || 0);
    const tot = Number(r.total_amount || 0);
    const rem = Math.max(0, tot - dep);
    const isOpen = ['pending_reserve', 'confirmed', 'partial_converted'].includes(r.status);
    const canDel = ['pending_reserve', 'cancelled', 'expired'].includes(r.status) && dep <= 0 && !(r.vouchers && r.vouchers.length);

    const itemsHtml = (r.items || []).map(it => `
      <div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid #f1f5f9;font-size:13px;">
        <span>${esc(it.product_name || 'منتج')} × ${Number(it.quantity || 0)}</span>
        <strong>${fmtNum(it.line_total || (Number(it.quantity || 0) * Number(it.unit_price || 0)))}</strong>
      </div>`).join('') || '<div style="color:#64748b;font-size:13px;">لا توجد أصناف</div>';

    const vchHtml = (r.vouchers || []).map(v => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #f1f5f9;font-size:12.5px;">
        <span>${esc(v.voucher_number || '')} (${esc(v.payment_method === 'wallet' ? (v.wallet_name || 'محفظة') : 'نقداً')})</span>
        <strong style="color:#15803d;">${fmtNum(v.amount)}</strong>
      </div>`).join('') || '<div style="color:#64748b;font-size:12.5px;">لا توجد سندات عربون مسجلة</div>';

    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:16px;">تفاصيل الحجز ${esc(r.reservation_number || '#' + r.id)}</strong>
        <button class="phr-btn" style="background:#f1f5f9;" onclick="window.PhRsvPro.closeSheet('phrSheet1')">✕</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
        <button class="phr-btn" style="background:#1e3a8a;color:#fff;" onclick="window.PhRsvPro.receipt(${r.id},'print')">🖨️ طباعة</button>
        <button class="phr-btn" style="background:#f1f5f9;color:#0f172a;" onclick="window.PhRsvPro.receipt(${r.id},'pdf')">📄 PDF</button>
        <button class="phr-btn" style="background:#f1f5f9;color:#0f172a;" onclick="window.PhRsvPro.receipt(${r.id},'png')">🖼️ صورة</button>
        <button class="phr-btn" style="background:#16a34a;color:#fff;" onclick="window.PhRsvPro.receipt(${r.id},'wa')">💬 واتساب</button>
        <button class="phr-btn" style="background:#0284c7;color:#fff;" onclick="window.PhRsvPro.receipt(${r.id},'tg')">✈️ تيليجرام</button>
      </div>
      <div style="background:#f8fafc;border-radius:12px;padding:10px 12px;margin-bottom:12px;font-size:13px;">
        <div><strong>${esc(r.customer_name || 'عميل')}</strong> • <span dir="ltr">${esc(r.customer_phone || '—')}</span></div>
        <div style="margin-top:4px;">الإجمالي: <strong>${fmtNum(tot)}</strong> | العربون: <strong style="color:#15803d;">${fmtNum(dep)}</strong> | المتبقي: <strong>${fmtNum(rem)}</strong></div>
        <div style="margin-top:3px;color:#64748b;font-size:12px;">الانتهاء: ${esc(fmtDate(r.expires_at))}</div>
      </div>
      <div style="font-weight:800;font-size:13.5px;margin-bottom:4px;">الأصناف</div>
      <div style="margin-bottom:12px;">${itemsHtml}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
        <strong style="font-size:13.5px;">سندات العربون</strong>
        ${isOpen ? `<button class="phr-btn" style="background:#15803d;color:#fff;" onclick="window.PhRsvPro.openDeposit(${r.id})">➕ تسجيل عربون</button>` : ''}
      </div>
      <div style="margin-bottom:14px;">${vchHtml}</div>
      <div style="display:flex;gap:7px;flex-wrap:wrap;">
        ${isOpen ? `<button class="phr-btn" style="background:#f1f5f9;color:#0f172a;" onclick="window.location.href='/phone/add_order_ph.html?edit_reservation_id=${r.id}'">✏️ تعديل</button>` : ''}
        ${r.status === 'pending_reserve' ? `<button class="phr-btn" style="background:#15803d;color:#fff;" onclick="window.PhRsvPro.confirmRsv(${r.id})">✅ تأكيد</button>` : ''}
        ${isOpen ? `<button class="phr-btn" style="background:#059669;color:#fff;" onclick="window.PhRsvPro.openDeliver(${r.id})">🤝 تسليم مباشر</button>` : ''}
        ${isOpen ? `<button class="phr-btn" style="background:#d97706;color:#fff;" onclick="window.location.href='/phone/add_order_ph.html?reservation_id=${r.id}'">🚚 تحويل لطلب</button>` : ''}
        ${(isOpen || canDel) ? `<button class="phr-btn" style="background:#dc2626;color:#fff;" onclick="window.PhRsvPro.openCancel(${r.id})">${isOpen ? '❌ إلغاء / حذف' : '🗑️ حذف'}</button>` : ''}
      </div>`, 'phrSheet1');
  }

  async function openDeposit(rsvId) {
    const r = findRsv(rsvId);
    if (!r) return;
    const wallets = await ensureWallets();
    const rem = Math.max(0, Number(r.total_amount || 0) - Number(r.deposit_amount || 0));
    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong>تسجيل سند عربون — ${esc(r.reservation_number)}</strong>
        <button class="phr-btn" style="background:#f1f5f9;" onclick="window.PhRsvPro.closeSheet('phrSheet2')">✕</button>
      </div>
      <div class="phr-fld"><label>المبلغ</label><input type="number" id="phDepAmt" value="${rem > 0 ? rem : ''}"></div>
      <div class="phr-fld"><label>الطريقة</label><select id="phDepMeth" onchange="document.getElementById('phDepW').style.display=(this.value==='wallet'?'block':'none')"><option value="cash">نقداً</option><option value="wallet">محفظة إلكترونية</option></select></div>
      <div id="phDepW" style="display:none;">
        <div class="phr-fld"><label>المحفظة</label><select id="phDepWId">${wallets.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select></div>
        <div class="phr-fld"><label>رقم المرجع</label><input id="phDepRef"></div>
      </div>
      <button class="phr-btn" style="background:#15803d;color:#fff;width:100%;justify-content:center;padding:11px;" onclick="window.PhRsvPro.submitDeposit(${r.id})">💾 حفظ سند القبض</button>`, 'phrSheet2');
  }

  async function submitDeposit(rsvId) {
    const r = findRsv(rsvId);
    if (!r) return;
    const amount = Number(document.getElementById('phDepAmt').value || 0);
    if (!(amount > 0)) return toast('أدخل مبلغاً صحيحاً', 'error');
    const pm = document.getElementById('phDepMeth').value;
    try {
      const res = await fetch(`${apiBase()}/online-customers/${r.online_customer_id}/vouchers`, {
        method: 'POST', headers: authHdr(true),
        body: JSON.stringify({
          voucher_type: 'receipt_deposit', reservation_id: r.id, amount, payment_method: pm,
          wallet_id: pm === 'wallet' ? Number(document.getElementById('phDepWId').value || 0) : null,
          reference_no: pm === 'wallet' ? (document.getElementById('phDepRef').value.trim() || null) : null,
          note: `عربون للحجز ${r.reservation_number}`
        })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'فشل الحفظ');
      closeSheet('phrSheet2');
      toast('تم تسجيل العربون بنجاح', 'success');
      await loadList();
      openDetail(r.id);
    } catch (e) { toast(e.message, 'error'); }
  }

  function openCancel(rsvId) {
    const r = findRsv(rsvId);
    if (!r) return;
    const dep = Number(r.deposit_amount || 0);
    const isOpen = ['pending_reserve', 'confirmed', 'partial_converted'].includes(r.status);
    const canDel = ['pending_reserve', 'cancelled', 'expired'].includes(r.status) && dep <= 0 && !(r.vouchers && r.vouchers.length);
    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="color:#b91c1c;">إلغاء / حذف الحجز ${esc(r.reservation_number)}</strong>
        <button class="phr-btn" style="background:#f1f5f9;" onclick="window.PhRsvPro.closeSheet('phrSheet2')">✕</button>
      </div>
      ${isOpen ? `<div class="phr-fld"><label>سبب الإلغاء</label><input id="phCanReason" placeholder="اكتب السبب..."></div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${canDel ? `<button class="phr-btn" style="background:#fef2f2;color:#dc2626;border:1px solid #fca5a5;flex:1;justify-content:center;" onclick="window.PhRsvPro.hardDelete(${r.id})">🗑️ حذف نهائي</button>` : ''}
        ${isOpen ? `<button class="phr-btn" style="background:#dc2626;color:#fff;flex:1;justify-content:center;" onclick="window.PhRsvPro.submitCancel(${r.id})">تأكيد الإلغاء</button>` : ''}
      </div>`, 'phrSheet2');
  }

  async function submitCancel(rsvId) {
    try {
      const res = await fetch(`${apiBase()}/online-reservations/${rsvId}/cancel`, {
        method: 'POST', headers: authHdr(true),
        body: JSON.stringify({ reason: document.getElementById('phCanReason')?.value?.trim() || 'إلغاء' })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'فشل الإلغاء');
      closeSheet('phrSheet2'); closeSheet('phrSheet1');
      toast('تم إلغاء الحجز بنجاح', 'success');
      loadList();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function hardDelete(rsvId) {
    try {
      const res = await fetch(`${apiBase()}/online-reservations/${rsvId}`, { method: 'DELETE', headers: authHdr() });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'فشل الحذف');
      closeSheet('phrSheet2'); closeSheet('phrSheet1');
      toast('تم حذف الحجز نهائياً', 'success');
      loadList();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function confirmRsv(rsvId) {
    try {
      const res = await fetch(`${apiBase()}/online-reservations/${rsvId}/confirm`, { method: 'POST', headers: authHdr(true), body: '{}' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'فشل التأكيد');
      toast('تم تأكيد الحجز', 'success');
      await loadList();
      if (document.getElementById('phrSheet1')) openDetail(rsvId);
    } catch (e) { toast(e.message, 'error'); }
  }

  function receipt(rsvId, act) {
    const r = findRsv(rsvId);
    if (!r || !window.RsvReceiptEngine) return;
    if (act === 'print') window.RsvReceiptEngine.print(r);
    else if (act === 'pdf') window.RsvReceiptEngine.savePdf(r);
    else if (act === 'png') window.RsvReceiptEngine.exportPng(r);
    else if (act === 'wa') window.RsvReceiptEngine.shareWhatsApp(r);
    else if (act === 'tg') window.RsvReceiptEngine.shareTelegram(r);
  }

  function mount() {
    injectCss();
    if (document.getElementById('phRsvTabBtn')) return;
    const bar = document.querySelector('.tabs, .filter-tabs, .status-tabs, header, main');
    if (!bar) return;
    const btn = document.createElement('button');
    btn.id = 'phRsvTabBtn';
    btn.type = 'button';
    btn.className = 'phr-btn';
    btn.style.cssText = 'background:#1e3a8a;color:#fff;margin:6px;';
    btn.textContent = '📦 الحجوزات والعربون';
    const panel = document.createElement('div');
    panel.id = 'phRsvPanel';
    panel.style.cssText = 'display:none;padding:12px;background:#f8fafc;border-radius:14px;margin:10px;';
    panel.innerHTML = '<div id="phRsvHost"></div>';
    btn.onclick = () => {
      const open = panel.style.display !== 'none';
      panel.style.display = open ? 'none' : 'block';
      if (!open) loadList();
    };
    bar.appendChild(btn);
    bar.parentNode.insertBefore(panel, bar.nextSibling);
  }


  async function openDeliver(rsvId) {
    const r = findRsv(rsvId); if (!r) return;
    const ws = await ensureWallets();
    const tot = Number(r.total_amount || 0), dep = Number(r.deposit_amount || 0), rem = Math.max(0, tot - dep);
    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><strong style="color:#065f46;">🤝 تسليم مباشر / موصل خاص</strong><button class="phr-btn" style="background:#f1f5f9;" onclick="window.PhRsvPro.closeSheet('phrSheet2')">✕</button></div>
      <div style="background:#f0fdf4;border:1px solid #86efac;border-radius:10px;padding:10px;margin-bottom:10px;font-size:13px;">
        <div>الإجمالي: <strong>${fmtNum(tot)}</strong> | العربون: <strong style="color:#15803d;">${fmtNum(dep)}</strong></div>
        <div style="font-weight:900;margin-top:4px;color:${rem <= 0.01 ? '#059669' : '#1e3a8a'};">${rem <= 0.01 ? '✅ محاسب جاهز (مدفوع بالكامل)' : 'المتبقي للتحصيل: ' + fmtNum(rem)}</div>
      </div>
      ${dep > 0 ? `<label style="display:flex;gap:8px;align-items:center;font-weight:800;font-size:13px;margin-bottom:10px;"><input type="checkbox" id="phDlvUseDep" checked> خصم العربون من التسليم</label>` : ''}
      ${rem > 0.01 ? `<div class="phr-fld"><label>طريقة تحصيل المتبقي</label><select id="phDlvPm"><option value="cash">نقداً</option><option value="wallet">محفظة</option></select></div>` : ''}
      <div class="phr-fld"><label>اسم المستلم / الموصل الخاص</label><input id="phDlvName" value="${esc(r.customer_name || '')}"></div>
      <div class="phr-fld"><label>هاتف المستلم</label><input id="phDlvPhone" value="${esc(r.customer_phone || '')}"></div>
      <button class="phr-btn" style="background:#059669;color:#fff;width:100%;justify-content:center;padding:11px;" onclick="window.PhRsvPro.submitDeliver(${r.id})">✅ تأكيد التسليم الفوري</button>`, 'phrSheet2');
  }

  async function submitDeliver(rsvId) {
    const useDepEl = document.getElementById('phDlvUseDep');
    try {
      const res = await fetch(`${apiBase()}/online-reservations/${rsvId}/deliver`, {
        method: 'POST', headers: authHdr(true),
        body: JSON.stringify({
          use_deposit: useDepEl ? useDepEl.checked : true,
          payment_method: document.getElementById('phDlvPm')?.value || 'cash',
          recipient_name: document.getElementById('phDlvName')?.value?.trim() || '',
          recipient_phone: document.getElementById('phDlvPhone')?.value?.trim() || ''
        })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'فشل التسليم');
      closeSheet('phrSheet2'); closeSheet('phrSheet1');
      toast(`تم التسليم المباشر بنجاح (طلب #${d.order_id})`, 'success');
      loadList();
    } catch (e) { toast(e.message, 'error'); }
  }

  window.PhRsvPro = {
    openDeliver, submitDeliver,
    setFilter: (f) => { ST.filter = f; loadList(); },
    openDetail, openDeposit, submitDeposit, openCancel, submitCancel, hardDelete, confirmRsv, receipt, closeSheet
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();

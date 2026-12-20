// =============================================================================
// add-order-rlv.js
// توسعة مرنة لصفحة add_order.html:
//   - تبديل سلس: [طلب توصيل] / [حجز منتج للمسوّقين والعملاء]
//   - شريط مباشر يعرض (رصيد العربون + نقاط الولاء + نسبة النقاط لكل طلب + استبدال النقاط + خصم عربون)
//   - تحذير تجاوز سقف الحجز (409 LIMIT_EXCEEDED) مع خيار المتابعة override
//   - تعبئة تلقائية من ?reservation_id=... أو ?phone=... أو ?mode=reservation
// =============================================================================
(function () {
  let _mode = 'order'; // 'order' | 'reservation'
  let _rsvIdConverting = null;
  let _settings = { loyalty_enabled: true, loyalty_default_rate: 5, loyalty_point_value: 1, reservation_default_hours: 48 };
  let _custInfo = null;

  function apiBase() {
    if (window.POSApiClient?.getBaseUrl) return window.POSApiClient.getBaseUrl();
    return (typeof API !== 'undefined' && API) ? API : (window.POS_CONFIG?.apiBase || 'https://api.ibnalmukhtar.com');
  }
  function authHdr(json = false) {
    const t = (typeof token !== 'undefined' && token) ? token : (localStorage.getItem('token') || '');
    const h = { Authorization: `Bearer ${t}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function esc(v) { return String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }
  function money(v) { return (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function toast(msg, type = 'info') { if (typeof showToast === 'function') showToast(msg, type); else alert(msg); }

  async function loadSettings() {
    try {
      const r = await fetch(`${apiBase()}/settings/loyalty`, { headers: authHdr() });
      if (r.ok) { const d = await r.json(); if (d.settings) _settings = d.settings; }
    } catch (_) {}
  }

  function injectPanel() {
    if (document.getElementById('rlvOrderPanel')) return;
    const submitBtn = document.querySelector('button[onclick*="submitOrder"]');
    const anchor = submitBtn ? submitBtn.closest('.card, .summary-card, .checkout-section, div[style*="padding"]') || submitBtn.parentElement : document.querySelector('main');
    if (!anchor || !anchor.parentElement) return;

    const panel = document.createElement('div');
    panel.id = 'rlvOrderPanel';
    panel.style.cssText = 'background:var(--card-bg,var(--surface,#fff));border:1.5px solid var(--border,#cbd5e1);border-radius:12px;padding:12px;margin:10px 0;';
    panel.innerHTML = `
      <div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
        <div style="display:flex;gap:6px;">
          <button type="button" id="rlvModeOrder" class="btn btn-primary btn-sm" onclick="setRlvMode('order')"><i class="fas fa-truck"></i> طلب توصيل</button>
          <button type="button" id="rlvModeRsv" class="btn btn-outline btn-sm" onclick="setRlvMode('reservation')"><i class="fas fa-bookmark"></i> حجز منتج</button>
        </div>
        <span id="rlvCustBadge" style="font-size:0.78rem;font-weight:700;color:#7c3aed;"></span>
      </div>

      <div id="rlvConvertingBanner" style="display:none;background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;border-radius:8px;padding:8px 10px;font-size:0.82rem;margin-bottom:10px;"></div>

      <div id="rlvOrderExtras" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
        <div>
          <label style="font-size:0.76rem;font-weight:700;display:block;margin-bottom:3px;">نسبة النقاط % لهذا الطلب</label>
          <input type="number" step="0.1" min="0" max="100" id="rlvPointsRate" placeholder="افتراضي (${_settings.loyalty_default_rate}%)" style="width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#cbd5e1);background:var(--input-bg,transparent);color:inherit;" />
        </div>
        <div>
          <label style="font-size:0.76rem;font-weight:700;display:block;margin-bottom:3px;">أو نقاط ثابتة للطلبية</label>
          <input type="number" step="1" min="0" id="rlvPointsFixed" placeholder="اختياري" style="width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#cbd5e1);background:var(--input-bg,transparent);color:inherit;" />
        </div>
        <div>
          <label style="font-size:0.76rem;font-weight:700;display:block;margin-bottom:3px;">استبدال نقاط كخصم</label>
          <input type="number" step="1" min="0" id="rlvRedeemPoints" placeholder="0" style="width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#cbd5e1);background:var(--input-bg,transparent);color:inherit;" />
        </div>
        <div>
          <label style="font-size:0.76rem;font-weight:700;display:block;margin-bottom:3px;">تطبيق عربون متاح (ريال)</label>
          <input type="number" step="0.01" min="0" id="rlvApplyDeposit" placeholder="0.00" style="width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#cbd5e1);background:var(--input-bg,transparent);color:inherit;" />
        </div>
      </div>

      <div id="rlvRsvExtras" style="display:none;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;align-items:end;">
        <div>
          <label style="font-size:0.76rem;font-weight:700;display:block;margin-bottom:3px;">عربون الحجز (اختياري)</label>
          <input type="number" step="0.01" min="0" id="rlvRsvDeposit" placeholder="0 (بدون عربون)" style="width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#cbd5e1);background:var(--input-bg,transparent);color:inherit;" />
        </div>
        <div>
          <label style="font-size:0.76rem;font-weight:700;display:block;margin-bottom:3px;">المدة بالساعات (فارغ = مفتوح)</label>
          <input type="number" step="1" min="0" id="rlvRsvHours" value="${_settings.reservation_default_hours ?? 48}" style="width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#cbd5e1);background:var(--input-bg,transparent);color:inherit;" />
        </div>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.8rem;font-weight:700;cursor:pointer;">
          <input type="checkbox" id="rlvRsvAppend" checked /> إضافة لحجز المسوّق المفتوح
        </label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.8rem;font-weight:700;cursor:pointer;">
          <input type="checkbox" id="rlvRsvConfirmNow" /> تأكيد الحجز وخصم الكمية فوراً
        </label>
      </div>
    `;
    anchor.parentElement.insertBefore(panel, anchor);
  }

  window.setRlvMode = function (mode) {
    _mode = mode === 'reservation' ? 'reservation' : 'order';
    const bo = document.getElementById('rlvModeOrder');
    const br = document.getElementById('rlvModeRsv');
    const eo = document.getElementById('rlvOrderExtras');
    const er = document.getElementById('rlvRsvExtras');
    const stxt = document.getElementById('submit-btn-text');
    if (bo && br) {
      bo.className = _mode === 'order' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
      br.className = _mode === 'reservation' ? 'btn btn-warning btn-sm' : 'btn btn-outline btn-sm';
    }
    if (eo) eo.style.display = _mode === 'order' ? 'grid' : 'none';
    if (er) er.style.display = _mode === 'reservation' ? 'grid' : 'none';
    if (stxt && typeof editingOrderId !== 'undefined' && !editingOrderId) {
      stxt.innerText = _mode === 'reservation' ? 'حفظ الحجز وإشعار الموظفين' : 'حفظ الطلب';
    }
  };

  window.lookupRlvCustomerByPhone = async function (phone) {
    const clean = String(phone || '').trim();
    if (clean.length < 6) return;
    try {
      const r = await fetch(`${apiBase()}/online-customers/by-phone?phone=${encodeURIComponent(clean)}`, { headers: authHdr() });
      if (!r.ok) return;
      const d = await r.json();
      const c = d.customer || d;
      if (!c?.id) return;
      _custInfo = c;
      const badge = document.getElementById('rlvCustBadge');
      if (badge) {
        const parts = [];
        if (Number(c.deposit_balance_cache || 0) > 0) parts.push(`عربون: ${money(c.deposit_balance_cache)}`);
        if (Number(c.points_balance || 0) > 0) parts.push(`نقاط: ${c.points_balance}`);
        if (Number(c.is_marketer || 0) === 1) parts.push('مسوّق');
        badge.textContent = parts.length ? `★ ${parts.join(' | ')}` : '';
      }
      const pr = document.getElementById('rlvPointsRate');
      if (pr && pr.value === '' && c.points_rate !== null && c.points_rate !== undefined) {
        pr.value = c.points_rate;
      }
    } catch (_) {}
  };

  window.enhanceOrderPayload = function (payload) {
    if (_rsvIdConverting) payload.reservation_id = _rsvIdConverting;
    const pr = (document.getElementById('rlvPointsRate')?.value || '').trim();
    const pf = (document.getElementById('rlvPointsFixed')?.value || '').trim();
    const rp = Number(document.getElementById('rlvRedeemPoints')?.value || 0);
    const ad = Number(document.getElementById('rlvApplyDeposit')?.value || 0);
    if (pr !== '') payload.points_rate = Number(pr);
    if (pf !== '') payload.points_fixed = Number(pf);
    if (rp > 0) payload.redeem_points = rp;
    if (ad > 0) payload.apply_deposit_amount = ad;
  };

  async function submitAsReservation(forceOverride = false) {
    const itemsRaw = (typeof cart !== 'undefined' && Array.isArray(cart)) ? cart : [];
    if (!itemsRaw.length) return toast('أضف منتجاً واحداً على الأقل للحجز', 'error');
    const cName = (typeof selectedCustomerData !== 'undefined' && selectedCustomerData?.name) || document.getElementById('customerName')?.value?.trim() || 'عميل';
    const cPhone = (typeof selectedCustomerData !== 'undefined' && selectedCustomerData?.mainPhone) || document.getElementById('customerPhone')?.value?.trim() || '';
    const cAddr = (typeof selectedCustomerData !== 'undefined' && selectedCustomerData?.address) || document.getElementById('customerAddress')?.value?.trim() || '';
    const deposit_amount = Number(document.getElementById('rlvRsvDeposit')?.value || 0);
    const hrsRaw = (document.getElementById('rlvRsvHours')?.value || '').trim();
    const payload = {
      online_customer_id: _custInfo?.id || null,
      customer_name: cName,
      customer_phone: cPhone,
      customer_address: cAddr,
      items: itemsRaw.map(it => ({
        product_id: Number(it.product_id || it.id),
        variant_id: it.variant_id ? Number(it.variant_id) : null,
        variant_label: it.variant_label || null,
        product_name: it.product_name || it.name || 'منتج',
        quantity: Number(it.quantity || 1),
        unit_price: Number(it.unit_price || it.price || 0)
      })),
      deposit_amount: deposit_amount > 0 ? deposit_amount : 0,
      expires_hours: hrsRaw === '' ? '' : Number(hrsRaw),
      append_to_open: Boolean(document.getElementById('rlvRsvAppend')?.checked),
      confirm_now: Boolean(document.getElementById('rlvRsvConfirmNow')?.checked),
      force_override: forceOverride,
      notes: document.getElementById('notes')?.value?.trim() || ''
    };
    const res = await fetch(`${apiBase()}/online-reservations`, {
      method: 'POST',
      headers: authHdr(true),
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.status === 409 && data.code === 'LIMIT_EXCEEDED') {
      if (confirm(`⚠️ تنبيه تجاوز حد الحجز:\n${data.error}\n\nهل تريد المواصلة وتجاوز الحد لهذا الحجز؟`)) {
        return submitAsReservation(true);
      }
      return;
    }
    if (!res.ok) return toast(data.error || 'فشل حفظ الحجز', 'error');
    toast(data.appended
      ? `تمت إضافة الأصناف للحجز المفتوح ${data.reservation?.reservation_number || ''}`
      : `تم حفظ الحجز ${data.reservation?.reservation_number || ''} وإشعار الموظفين`, 'success');
    if (typeof clearCart === 'function') clearCart();
  }

  function wrapSubmitOrder() {
    if (typeof window.submitOrder !== 'function' || window.submitOrder.__rlvWrapped) return;
    const orig = window.submitOrder;
    const wrapped = function () {
      if (_mode === 'reservation') return submitAsReservation(false);
      return orig.apply(this, arguments);
    };
    wrapped.__rlvWrapped = true;
    window.submitOrder = wrapped;
  }

  async function prefillFromUrl() {
    const qs = new URLSearchParams(window.location.search);
    const mode = qs.get('mode');
    const phone = qs.get('phone');
    const rsvId = Number(qs.get('reservation_id') || 0);
    if (mode === 'reservation') window.setRlvMode('reservation');
    if (phone) {
      await window.lookupRlvCustomerByPhone(phone);
      const pEl = document.getElementById('customerPhone');
      if (pEl && !pEl.value) pEl.value = phone;
    }
    if (rsvId > 0) {
      try {
        const res = await fetch(`${apiBase()}/online-reservations?status=all`, { headers: authHdr() });
        const d = await res.json();
        const r = (d.reservations || []).find(x => Number(x.id) === rsvId);
        if (!r) return;
        _rsvIdConverting = rsvId;
        window.setRlvMode('order');
        const b = document.getElementById('rlvConvertingBanner');
        if (b) {
          b.style.display = 'block';
          b.innerHTML = `<strong>تحويل الحجز ${esc(r.reservation_number)} إلى طلب توصيل</strong> — العميل: ${esc(r.customer_name || '')} (${esc(r.customer_phone || '')}) | العربون المتاح للحجز: <strong>${money(r.deposit_amount)}</strong> ريال`;
        }
        if (Number(r.deposit_amount || 0) > 0) {
          const adEl = document.getElementById('rlvApplyDeposit');
          if (adEl) adEl.value = Number(r.deposit_amount);
        }
        if (typeof selectedCustomerData !== 'undefined') {
          selectedCustomerData.name = r.customer_name || '';
          selectedCustomerData.mainPhone = r.customer_phone || '';
          selectedCustomerData.address = r.customer_address || '';
        }
        if (typeof cart !== 'undefined' && Array.isArray(cart)) {
          cart.length = 0;
          for (const it of (r.items || []).filter(i => i.status === 'active')) {
            cart.push({
              id: Number(it.product_id),
              product_id: Number(it.product_id),
              name: it.product_name,
              product_name: it.product_name,
              quantity: Number(it.quantity),
              unit_price: Number(it.unit_price),
              price: Number(it.unit_price),
              variant_id: it.variant_id || null,
              variant_label: it.variant_label || null,
              discount: 0
            });
          }
          if (typeof renderCart === 'function') renderCart();
        }
        if (r.customer_phone) await window.lookupRlvCustomerByPhone(r.customer_phone);
      } catch (_) {}
    }
  }

  async function boot() {
    await loadSettings();
    injectPanel();
    wrapSubmitOrder();
    await prefillFromUrl();
    setTimeout(() => { wrapSubmitOrder(); }, 800);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

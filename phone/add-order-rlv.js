// =============================================================================
// add-order-rlv.js (v2 — Top Mode Switcher + Reservation Deposit Payment Selector)
// توسعة مرنة لصفحة add_order.html و add_order_ph.html:
//   - شريط تبديل بارز في أعلى الصفحة: [طلب توصيل] / [حجز منتج للمسوّقين والعملاء]
//   - عند اختيار «حجز منتج»: تُخفى إعدادات التوصيل غير الضرورية (المندوب، رسوم التوصيل،
//     وطريقة دفع طلب التوصيل) وتظهر بدلاً منها إعدادات الحجز ودفع العربون:
//       (بدون عربون | نقداً إلى الصندوق | دفع مسبق عبر محفظة إلكترونية مع اختيار المحفظة والمرجع)
//   - عند اختيار «طلب توصيل»: تظهر حقول النقاط لكل طلب + استبدال النقاط + خصم عربون متاح
//   - تحذير تجاوز سقف الحجز (409 LIMIT_EXCEEDED) مع خيار المتابعة override
//   - تعبئة تلقائية من ?reservation_id=... أو ?phone=... أو ?mode=reservation
// =============================================================================
(function () {
  const ORDER_UI_PREFS_KEY = 'pos_add_order_ui_prefs_v1';
  const DEFAULT_ORDER_UI_PREFS = Object.freeze({ showDiscount: true, autoEnablePoints: true, showCoupon: true });
  let _mode = 'order'; // 'order' | 'reservation'
  let _depMethod = 'none'; // 'none' | 'cash' | 'wallet'
  let _rsvIdConverting = null;
  let _rsvIdEditing = null;
  let _rsvItemIdsConverting = null;
  let _validatedCoupon = null;
  let _settings = { loyalty_enabled: true, loyalty_default_rate: 5, loyalty_point_value: 1, reservation_default_hours: 48 };
  let _custInfo = null;
  let _wallets = [];

  window.getAddOrderUiPrefs = function () {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(ORDER_UI_PREFS_KEY) || '{}') || {}; } catch (_) {}
    return {
      showDiscount: saved.showDiscount !== false,
      autoEnablePoints: saved.autoEnablePoints !== false,
      showCoupon: saved.showCoupon !== false
    };
  };

  window.setAddOrderUiPrefs = function (patch) {
    const next = { ...window.getAddOrderUiPrefs(), ...(patch || {}) };
    try { localStorage.setItem(ORDER_UI_PREFS_KEY, JSON.stringify(next)); } catch (_) {}
    window.applyRlvOrderUiPrefs(patch && Object.prototype.hasOwnProperty.call(patch, 'autoEnablePoints'));
    return next;
  };

  window.applyRlvOrderUiPrefs = function (syncPointsCheckbox = false) {
    const prefs = window.getAddOrderUiPrefs();
    const discRow = document.getElementById('cart-discount-row') || document.getElementById('cart-discount')?.closest('.summary-row');
    if (discRow) {
      discRow.style.display = prefs.showDiscount ? '' : 'none';
      if (!prefs.showDiscount) {
        const di = document.getElementById('cart-discount');
        if (di && Number(di.value || 0) !== 0) {
          di.value = '0';
          if (typeof updateTotals === 'function') updateTotals();
        }
      }
    }
    const coupWrap = document.getElementById('rlvCouponWrap');
    if (coupWrap) {
      coupWrap.style.display = prefs.showCoupon ? 'flex' : 'none';
      if (!prefs.showCoupon) {
        const ci = document.getElementById('rlvCouponCode');
        const cs = document.getElementById('rlvCouponStatus');
        if (ci) ci.value = '';
        if (cs) cs.textContent = '';
        _validatedCoupon = null;
      }
    }
    if (syncPointsCheckbox) {
      const chk = document.getElementById('rlvOrderEnablePoints');
      if (chk) {
        chk.checked = Boolean(prefs.autoEnablePoints);
        window.toggleRlvOrderPoints(Boolean(prefs.autoEnablePoints));
      }
    }
  };

  function apiBase() {
    if (window.API_BASE_URL) return String(window.API_BASE_URL).replace(/\/$/, '');
    if (window.POSApiClient?.getBaseUrl) return String(window.POSApiClient.getBaseUrl()).replace(/\/$/, '');
    if (window.apiClient?.baseUrl) return String(window.apiClient.baseUrl).replace(/\/$/, '');
    return (typeof API !== 'undefined' && API) ? API : (window.POS_CONFIG?.apiBase || localStorage.getItem('posApiBase') || '');
  }
  function authHdr(json = false) {
    const t = (typeof token !== 'undefined' && token) ? token : (localStorage.getItem('pos_token') || localStorage.getItem('token') || '');
    const h = { Authorization: `Bearer ${t}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function esc(v) { return String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }
  function money(v) { return (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function toast(msg, type = 'info') { if (typeof showToast === 'function') showToast(msg, type); else alert(msg); }

  async function loadSettingsAndWallets() {
    try {
      const [sRes, wRes] = await Promise.all([
        fetch(`${apiBase()}/settings/loyalty`, { headers: authHdr() }).catch(() => null),
        fetch(`${apiBase()}/wallets`, { headers: authHdr() }).catch(() => null)
      ]);
      if (sRes?.ok) {
        const d = await sRes.json();
        if (d.settings) _settings = d.settings;
      }
      if (wRes?.ok) {
        const wd = await wRes.json();
        _wallets = Array.isArray(wd) ? wd : (wd.wallets || []);
      }
    } catch (_) {}
  }

  function buildWalletOptionsHtml() {
    if (!_wallets.length) return '<option value="">— لا توجد محافظ متاحة —</option>';
    return '<option value="">— اختر المحفظة —</option>' +
      _wallets.map(w => `<option value="${Number(w.id)}">${esc(w.name || w.title || ('محفظة #' + w.id))}</option>`).join('');
  }

  // إخفاء / إظهار أقسام التوصيل غير الضرورية في وضع الحجز حتى لا يلتبس الأمر على الموظف
  function toggleDeliveryOnlyControls(hideForReservation) {
    const uniqueBoxes = new Set();
    const pm = document.getElementById('payment-method');
    if (pm?.parentElement) uniqueBoxes.add(pm.parentElement);
    const drv = document.getElementById('driverSelect');
    if (drv?.parentElement) uniqueBoxes.add(drv.parentElement);
    const fee = document.getElementById('deliveryFee');
    if (fee?.parentElement?.parentElement) uniqueBoxes.add(fee.parentElement.parentElement);
    const feePay = document.getElementById('deliveryFeePayment');
    if (feePay?.parentElement?.parentElement) uniqueBoxes.add(feePay.parentElement.parentElement);
    const quickBtn = document.querySelector('button[onclick*="quickOrder"], #btn-phone-quick-order');
    if (quickBtn) uniqueBoxes.add(quickBtn);

    ['cash-currency-group', 'wallet-selection', 'mixed-payment'].forEach(subId => {
      const sub = document.getElementById(subId);
      if (!sub) return;
      if (hideForReservation) {
        if (sub.dataset.rlvHidden !== '1') {
          sub.dataset.rlvOrigDisp = sub.style.display || '';
          sub.dataset.rlvHidden = '1';
        }
        sub.style.display = 'none';
      } else if (sub.dataset.rlvHidden === '1') {
        sub.style.display = sub.dataset.rlvOrigDisp || '';
        delete sub.dataset.rlvHidden;
        delete sub.dataset.rlvOrigDisp;
      }
    });

    for (const box of uniqueBoxes) {
      if (hideForReservation) {
        if (box.dataset.rlvHidden !== '1') {
          box.dataset.rlvOrigDisp = box.style.display || '';
          box.dataset.rlvHidden = '1';
        }
        box.style.setProperty('display', 'none', 'important');
      } else if (box.dataset.rlvHidden === '1') {
        if (box.dataset.rlvOrigDisp) box.style.setProperty('display', box.dataset.rlvOrigDisp);
        else box.style.removeProperty('display');
        delete box.dataset.rlvHidden;
        delete box.dataset.rlvOrigDisp;
      }
    }
  }

  // 1. مفتاح التبديل المدمج داخل الهيدر العلوي (بدون شريط إضافي مزدحم)
  function injectTopSwitcher() {
    if (document.getElementById('rlvTopBar')) return;
    const header = document.querySelector('.page-header') || document.querySelector('.top-bar') || document.querySelector('header');
    const bar = document.createElement('div');
    bar.id = 'rlvTopBar';
    bar.style.cssText = 'display:inline-flex;align-items:center;gap:4px;background:var(--bg,rgba(15,23,42,0.06));border:1px solid var(--border,#cbd5e1);border-radius:10px;padding:3px;flex-wrap:nowrap;';
    bar.innerHTML = `
      <button type="button" id="rlvModeOrder" class="btn btn-primary btn-sm" onclick="setRlvMode('order')" style="font-weight:700;padding:4px 9px;font-size:0.74rem;white-space:nowrap;border-radius:7px;min-height:auto;">
        <i class="fas fa-truck"></i> طلب
      </button>
      <button type="button" id="rlvModeRsv" class="btn btn-outline btn-sm" onclick="setRlvMode('reservation')" style="font-weight:700;padding:4px 9px;font-size:0.74rem;white-space:nowrap;border-radius:7px;min-height:auto;">
        <i class="fas fa-bookmark"></i> حجز
      </button>
      <span id="rlvCustBadge" style="font-size:0.7rem;font-weight:800;color:#7c3aed;padding:0 3px;"></span>
      <span id="rlvModeHint" style="display:none;"></span>
    `;
    if (header) {
      const actionsWrap = header.children && header.children.length > 1 ? header.children[1] : header;
      if (actionsWrap && actionsWrap !== header) {
        actionsWrap.insertBefore(bar, actionsWrap.firstChild);
      } else {
        header.appendChild(bar);
      }
      return;
    }
    const fallback = document.querySelector('main > div') || document.body.firstElementChild;
    if (fallback && fallback.parentElement) fallback.parentElement.insertBefore(bar, fallback);
  }

  // 2. لوحة إعدادات الحجز ودفع العربون / إعدادات النقاط (داخل منطقة الدفع والحفظ)
  function injectCheckoutPanel() {
    if (document.getElementById('rlvOrderPanel')) return;
    const submitBtn = document.querySelector('button[onclick*="submitOrder"]');
    const btnGroup = submitBtn ? (submitBtn.closest('.btn-group') || submitBtn.parentElement) : null;
    const anchor = btnGroup || document.querySelector('main');
    if (!anchor || !anchor.parentElement) return;

    const panel = document.createElement('div');
    panel.id = 'rlvOrderPanel';
    panel.style.cssText = 'background:var(--card-bg,var(--surface,#fff));border:1.5px solid var(--border,#cbd5e1);border-radius:12px;padding:12px;margin:10px 0;';
    panel.innerHTML = `
      <div id="rlvConvertingBanner" style="display:none;background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;border-radius:8px;padding:8px 10px;font-size:0.82rem;margin-bottom:10px;"></div>

      <!-- خيارات طلب التوصيل العادي (النقاط والكوبون والعربون) -->
      <div id="rlvOrderExtras">
        <div id="rlvLoyaltyFieldsWrap">
          <div style="font-size:0.8rem;font-weight:800;margin-bottom:8px;color:#7c3aed;">
            <i class="fas fa-tags"></i> العروض والكوبونات ونقاط الولاء (IMPOS-ERP-03)
          </div>
          <!-- بطاقة رصيد العميل من النقاط + زر خصم فوري بضغطة واحدة -->
          <div id="rlvCustomerLoyaltyBanner" style="display:none;background:linear-gradient(135deg,rgba(124,58,237,0.12),rgba(168,85,247,0.08));border:1.5px solid #8b5cf6;border-radius:10px;padding:9px 11px;margin-bottom:9px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div style="font-size:0.83rem;">
                <strong style="color:#6d28d9;">★ نقاط العميل المتاحة:</strong>
                <span id="rlvCustPtsVal" style="font-weight:900;color:#5b21b6;">0</span> نقطة
                <small id="rlvCustPtsMoney" style="opacity:0.85;"></small>
              </div>
              <button type="button" id="rlvUseAllPtsBtn" class="btn btn-sm" style="background:#7c3aed;color:#fff;font-weight:700;padding:4px 10px;" onclick="applyAllCustomerPoints()">
                🎁 خصم النقاط الآن
              </button>
            </div>
          </div>
          <div id="rlvCouponWrap" style="display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap;">
            <input type="text" id="rlvCouponCode" placeholder="كود كوبون خصم (اختياري)" class="input-field input-field-sm" style="flex:1;min-width:150px;text-transform:uppercase;" oninput="window.__clearRlvValidatedCoupon && window.__clearRlvValidatedCoupon()" />
            <button type="button" class="btn btn-outline btn-sm" onclick="checkRlvCoupon()"><i class="fas fa-check"></i> تحقق من الكوبون</button>
            <span id="rlvCouponStatus" style="font-size:0.76rem;font-weight:700;"></span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin-bottom:6px;">
            <div>
              <label style="font-size:0.74rem;font-weight:700;display:block;margin-bottom:3px;">نسبة النقاط % لهذا الطلب</label>
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                <label style="display:flex;align-items:center;gap:5px;font-size:0.74rem;font-weight:700;cursor:pointer;color:#7c3aed;">
                  <input type="checkbox" id="rlvOrderEnablePoints" checked onchange="toggleRlvOrderPoints(this.checked)" /> تفعيل النقاط لهذا الطلب
                </label>
              </div>
              <input type="number" step="0.1" min="0" max="100" id="rlvPointsRate" placeholder="افتراضي (${_settings.loyalty_default_rate}%)" class="input-field input-field-sm" style="width:100%;" oninput="updateRlvLoyaltyPreview()" />
            </div>
            <div>
              <label style="font-size:0.74rem;font-weight:700;display:block;margin-bottom:3px;">أو نقاط ثابتة للطلبية</label>
              <input type="number" step="1" min="0" id="rlvPointsFixed" placeholder="اختياري" class="input-field input-field-sm" style="width:100%;" oninput="updateRlvLoyaltyPreview()" />
            </div>
            <div>
              <label style="font-size:0.74rem;font-weight:700;display:block;margin-bottom:3px;">استبدال نقاط كخصم</label>
              <input type="number" step="1" min="0" id="rlvRedeemPoints" placeholder="0" class="input-field input-field-sm" style="width:100%;" oninput="updateRlvLoyaltyPreview()" />
            </div>
          </div>
          <div id="rlvLiveLoyaltyPreview" style="font-size:0.76rem;background:rgba(124,58,237,0.06);border:1px dashed #a78bfa;border-radius:8px;padding:6px 9px;margin-bottom:8px;display:none;"></div>
        </div>
        <div>
          <label style="font-size:0.74rem;font-weight:700;display:block;margin-bottom:3px;">تطبيق عربون متاح (ريال)</label>
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:800;color:#166534;margin-bottom:4px;cursor:pointer;">
            <input type="checkbox" id="rlvUseDepositChk" checked onchange="const el=document.getElementById('rlvApplyDeposit');if(el){if(!this.checked){el.dataset.prev=el.value;el.value='0';el.disabled=true;}else{el.disabled=false;if(el.dataset.prev)el.value=el.dataset.prev;}}" />
            خصم العربون من هذا الطلب (اختياري)
          </label>
          <input type="number" step="0.01" min="0" id="rlvApplyDeposit" placeholder="0.00" class="input-field input-field-sm" style="width:100%;" />
        </div>
      </div>

      <!-- خيارات وضع الحجز (دفع العربون: بدون / نقداً / محفظة إلكترونية) -->
      <div id="rlvRsvExtras" style="display:none;">
        <div style="font-size:0.86rem;font-weight:800;margin-bottom:8px;color:#d97706;">
          <i class="fas fa-bookmark"></i> إعدادات الحجز وطريقة دفع العربون
        </div>

        <div style="margin-bottom:10px;">
          <label style="font-size:0.76rem;font-weight:700;display:block;margin-bottom:5px;">طريقة دفع العربون للحجز:</label>
          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;">
            <button type="button" id="rlvDepBtnNone" class="btn btn-primary btn-sm" onclick="setRlvDepositMethod('none')" style="font-weight:700;font-size:0.78rem;padding:7px 4px;">
              بدون عربون
            </button>
            <button type="button" id="rlvDepBtnCash" class="btn btn-outline btn-sm" onclick="setRlvDepositMethod('cash')" style="font-weight:700;font-size:0.78rem;padding:7px 4px;">
              💵 نقداً (الصندوق)
            </button>
            <button type="button" id="rlvDepBtnWallet" class="btn btn-outline btn-sm" onclick="setRlvDepositMethod('wallet')" style="font-weight:700;font-size:0.78rem;padding:7px 4px;">
              💳 محفظة (مسبق)
            </button>
          </div>
        </div>

        <div id="rlvDepDetails" style="display:none;background:rgba(37,99,235,0.06);border:1px solid var(--border,#cbd5e1);border-radius:10px;padding:10px;margin-bottom:10px;">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;">
            <div>
              <label style="font-size:0.75rem;font-weight:700;display:block;margin-bottom:3px;">مبلغ العربون المدفوع (ريال) *</label>
              <input type="number" step="0.01" min="0" id="rlvRsvDeposit" placeholder="0.00" class="input-field input-field-sm" style="width:100%;font-weight:700;" />
            </div>
            <div id="rlvDepWalletWrap" style="display:none;">
              <label style="font-size:0.75rem;font-weight:700;display:block;margin-bottom:3px;">اختر المحفظة *</label>
              <select id="rlvRsvWallet" class="input-field input-field-sm" style="width:100%;">${buildWalletOptionsHtml()}</select>
            </div>
            <div id="rlvDepRefWrap" style="display:none;">
              <label style="font-size:0.75rem;font-weight:700;display:block;margin-bottom:3px;">رقم الحوالة / المرجع (اختياري)</label>
              <input type="text" id="rlvRsvRefNo" placeholder="مثال: 948271" class="input-field input-field-sm" style="width:100%;" />
            </div>
          </div>
          <div id="rlvDepHelp" style="font-size:0.73rem;margin-top:6px;opacity:0.85;"></div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:center;">
          <div>
            <label style="font-size:0.75rem;font-weight:700;display:block;margin-bottom:3px;">المدة بالساعات (فارغ = مفتوح)</label>
            <input type="number" step="1" min="0" id="rlvRsvHours" value="${_settings.reservation_default_hours ?? 48}" class="input-field input-field-sm" style="width:100%;" />
          </div>
          <label style="display:flex;align-items:center;gap:6px;font-size:0.79rem;font-weight:700;cursor:pointer;padding-top:12px;">
            <input type="checkbox" id="rlvRsvAppend" checked /> إضافة لحجز المسوّق المفتوح
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-size:0.79rem;font-weight:700;cursor:pointer;padding-top:12px;">
            <input type="checkbox" id="rlvRsvConfirmNow" /> تأكيد الحجز وخصم الكمية فوراً
          </label>
        </div>
      </div>
    `;
    anchor.parentElement.insertBefore(panel, anchor);
  }

  function refreshWalletDropdown() {
    const sel = document.getElementById('rlvRsvWallet');
    if (sel) sel.innerHTML = buildWalletOptionsHtml();
  }

  window.setRlvDepositMethod = function (method) {
    _depMethod = (method === 'cash' || method === 'wallet') ? method : 'none';
    const bNone = document.getElementById('rlvDepBtnNone');
    const bCash = document.getElementById('rlvDepBtnCash');
    const bWal = document.getElementById('rlvDepBtnWallet');
    if (bNone) bNone.className = _depMethod === 'none' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    if (bCash) bCash.className = _depMethod === 'cash' ? 'btn btn-success btn-sm' : 'btn btn-outline btn-sm';
    if (bWal) bWal.className = _depMethod === 'wallet' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';

    const det = document.getElementById('rlvDepDetails');
    const walW = document.getElementById('rlvDepWalletWrap');
    const refW = document.getElementById('rlvDepRefWrap');
    const help = document.getElementById('rlvDepHelp');
    const amtEl = document.getElementById('rlvRsvDeposit');

    if (det) det.style.display = _depMethod === 'none' ? 'none' : 'block';
    if (walW) walW.style.display = _depMethod === 'wallet' ? 'block' : 'none';
    if (refW) refW.style.display = _depMethod === 'wallet' ? 'block' : 'none';
    if (_depMethod === 'none' && amtEl) amtEl.value = '';
    if (help) {
      help.textContent = _depMethod === 'cash'
        ? 'سيُنشأ سند قبض عربون (حساب 2102) ويُضاف المبلغ إلى الصندوق تلقائياً.'
        : (_depMethod === 'wallet'
            ? 'سيُنشأ سند قبض عربون (حساب 2102) ويُضاف المبلغ إلى المحفظة المحددة تلقائياً.'
            : '');
    }
  };

  window.setRlvMode = function (mode) {
    _mode = mode === 'reservation' ? 'reservation' : 'order';
    const bo = document.getElementById('rlvModeOrder');
    const br = document.getElementById('rlvModeRsv');
    const eo = document.getElementById('rlvOrderExtras');
    const er = document.getElementById('rlvRsvExtras');
    const hint = document.getElementById('rlvModeHint');
    const stxt = document.getElementById('submit-btn-text') || document.querySelector('#btn-phone-submit-order span');

    if (bo && br) {
      bo.className = _mode === 'order' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
      br.className = _mode === 'reservation' ? 'btn btn-warning btn-sm' : 'btn btn-outline btn-sm';
    }
    if (eo) eo.style.display = _mode === 'order' ? 'block' : 'none';
    if (er) {
      er.style.display = _mode === 'reservation' ? 'block' : 'none';
      if (_mode === 'reservation') {
        const topBar = document.getElementById('rlvTopBar');
        if (topBar && topBar.parentElement && er.parentElement !== topBar.parentElement) {
          er.style.cssText = 'display:block;background:var(--card-bg,var(--surface,#fff));border:2px solid #f59e0b;border-radius:12px;padding:12px;margin:0 0 12px 0;box-shadow:0 3px 12px rgba(245,158,11,0.12);';
          topBar.parentElement.insertBefore(er, topBar.nextSibling);
        }
      } else {
        const panel = document.getElementById('rlvOrderPanel');
        if (panel && er.parentElement !== panel) panel.appendChild(er);
      }
    }
    if (hint) {
      hint.innerHTML = _mode === 'reservation'
        ? '<span style="color:#d97706;">وضع الحجز نشط: أُخفيت إعدادات التوصيل — اختر طريقة دفع العربون بالأسفل أو بدون عربون</span>'
        : 'وضع الطلب العادي: مع توصيل ونقاط ولاء';
    }

    // إخفاء إعدادات التوصيل غير الضرورية عند اختيار الحجز وإعادتها في وضع الطلب العادي
    toggleDeliveryOnlyControls(_mode === 'reservation');

    if (stxt && (typeof editingOrderId === 'undefined' || !editingOrderId)) {
      stxt.innerText = _mode === 'reservation' ? 'حفظ الحجز وإشعار الموظفين' : 'حفظ الطلب';
    }
  };

  function getCartItemsSubtotal() {
    if (typeof cart !== 'undefined' && Array.isArray(cart)) {
      return Math.max(0, cart.reduce((s, it) => s + (Number(it.unit_price || it.price || 0) - Number(it.discount || 0)) * Number(it.quantity || 1), 0));
    }
    return 0;
  }

  function computeLoyaltySnapshot(orderData = null) {
    if (_settings.feature_promotions_loyalty === false) return null;
    if (orderData?.loyalty && (Number(orderData.loyalty.points_earned || 0) > 0 || Number(orderData.loyalty.points_redeemed || 0) > 0 || Number(orderData.loyalty.prev_balance || 0) > 0)) {
      return {
        prev_balance: Number(orderData.loyalty.prev_balance || 0),
        points_redeemed: Number(orderData.loyalty.points_redeemed || 0),
        points_discount: Number(orderData.loyalty.points_discount || 0),
        points_earned: Number(orderData.loyalty.points_earned || 0),
        rate_applied: Number(orderData.loyalty.rate_applied || 0),
        point_value: Math.max(0.0001, Number(orderData.loyalty.point_value || _settings.loyalty_point_value || 1)),
        new_balance: orderData.loyalty.new_balance !== undefined
          ? Number(orderData.loyalty.new_balance)
          : Math.max(0, Number(orderData.loyalty.prev_balance || 0) - Number(orderData.loyalty.points_redeemed || 0) + Number(orderData.loyalty.points_earned || 0))
      };
    }
    const prevPts = Math.max(0, Number(_custInfo?.points_balance || 0));
    const ptVal = Math.max(0.0001, Number(_settings.loyalty_point_value || 1));
    const sub = getCartItemsSubtotal();
    const rawRed = Math.max(0, Number(document.getElementById('rlvRedeemPoints')?.value || 0));
    const maxRedBySub = sub / ptVal;
    const redPts = Math.min(rawRed, prevPts, maxRedBySub);
    const redDisc = Math.round(redPts * ptVal * 100) / 100;
    const eligible = Math.max(0, sub - redDisc);
    const ptsChk = document.getElementById('rlvOrderEnablePoints');
    const ptsEnabled = ptsChk ? ptsChk.checked : window.getAddOrderUiPrefs().autoEnablePoints;
    const prRaw = (document.getElementById('rlvPointsRate')?.value || '').trim();
    const pfRaw = (document.getElementById('rlvPointsFixed')?.value || '').trim();
    const effRate = !ptsEnabled ? 0 : (prRaw !== ''
      ? Math.max(0, Math.min(100, Number(prRaw)))
      : (_custInfo?.points_rate !== null && _custInfo?.points_rate !== undefined ? Number(_custInfo.points_rate) : Number(_settings.loyalty_default_rate ?? 5)));
    const earnPts = !ptsEnabled ? 0 : (pfRaw !== ''
      ? Math.max(0, Number(pfRaw))
      : Math.round(((eligible * (effRate / 100)) / ptVal) * 100) / 100);
    const newPts = Math.max(0, Math.round((prevPts - redPts + earnPts) * 100) / 100);
    return {
      prev_balance: prevPts,
      points_redeemed: Math.round(redPts * 100) / 100,
      points_discount: redDisc,
      points_earned: earnPts,
      rate_applied: effRate,
      point_value: ptVal,
      new_balance: newPts
    };
  }

  window.__clearRlvValidatedCoupon = function () { _validatedCoupon = null; };

  window.getRlvInvoiceExtras = function (orderData = null) {
    const loy = window.getRlvInvoiceLoyalty(orderData);
    const cCode = String(orderData?.coupon_code || _validatedCoupon?.code || '').trim();
    const cDisc = Number(orderData?.coupon_discount_amount ?? _validatedCoupon?.discount_amount ?? 0) || 0;
    const pDisc = Number(orderData?.promo_discount_amount || 0) || 0;
    const loyDisc = Number(orderData?.points_discount_amount ?? loy?.points_discount ?? 0) || 0;
    const depApplied = Number(orderData?.deposit_applied ?? (document.getElementById('rlvApplyDeposit')?.value || 0)) || 0;
    return {
      coupon_code: cCode,
      coupon_discount_amount: cDisc,
      promo_discount_amount: pDisc,
      points_discount_amount: loyDisc,
      deposit_applied: depApplied,
      loyalty: loy
    };
  };

  window.getRlvInvoiceLoyalty = function (orderData = null) {
    const snap = computeLoyaltySnapshot(orderData);
    if (!snap) return null;
    if (snap.prev_balance <= 0 && snap.points_redeemed <= 0 && snap.points_earned <= 0) return null;
    return snap;
  };

  window.buildRlvLoyaltyInvoiceCardHtml = function (loy) {
    if (!loy) return '';
    if (window.POSDocs && typeof window.POSDocs.renderLoyaltyCardHtml === 'function') {
      return window.POSDocs.renderLoyaltyCardHtml(loy, 'ريال');
    }
    const prevPts = Number(loy.prev_balance || 0);
    const redPts = Number(loy.points_redeemed || 0);
    const redDisc = Number(loy.points_discount || 0);
    const earnPts = Number(loy.points_earned || 0);
    const ptVal = Number(loy.point_value || 1) || 1;
    const rate = Number(loy.rate_applied || 0);
    const nextPts = loy.new_balance !== undefined ? Number(loy.new_balance) : Math.max(0, prevPts - redPts + earnPts);
    if (prevPts <= 0 && redPts <= 0 && earnPts <= 0) return '';
    return `<div dir="rtl" style="margin:14px 0 6px;background:linear-gradient(135deg,#f5f3ff,#ede9fe);border:2px dashed #7c3aed;border-radius:12px;padding:12px 14px;color:#1e1b4b;font-family:Cairo,Tahoma,sans-serif;page-break-inside:avoid;">
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #c4b5fd;padding-bottom:6px;margin-bottom:8px;">
        <strong style="color:#5b21b6;font-size:0.95rem;">★ بطاقة نقاط الولاء والمكافآت</strong>
        ${rate > 0 ? `<span style="font-size:0.76rem;color:#6d28d9;font-weight:700;">نسبة الاحتساب: ${rate}% من صافي الأصناف</span>` : ''}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;text-align:center;font-size:0.84rem;margin-bottom:8px;">
        <div style="flex:1;min-width:95px;background:#fff;border:1px solid #ddd6fe;border-radius:8px;padding:6px;"><div style="font-size:0.72rem;opacity:0.72;">الرصيد السابق</div><strong dir="ltr">${prevPts.toFixed(0)} نقطة</strong></div>
        ${redPts > 0 ? `<div style="flex:1;min-width:95px;background:#fff;border:1px solid #fecaca;border-radius:8px;padding:6px;"><div style="font-size:0.72rem;opacity:0.72;">خُصمت الآن</div><strong style="color:#dc2626;" dir="ltr">-${redPts.toFixed(0)} (-${money(redDisc)})</strong></div>` : ''}
        ${earnPts > 0 ? `<div style="flex:1;min-width:95px;background:#fff;border:1px solid #bbf7d0;border-radius:8px;padding:6px;"><div style="font-size:0.72rem;opacity:0.72;">نقاط هذا الطلب *</div><strong style="color:#16a34a;" dir="ltr">+${earnPts.toFixed(0)} نقطة</strong></div>` : ''}
      </div>
      <div style="background:#fff;border:1px solid #c4b5fd;border-radius:8px;padding:7px 10px;text-align:center;font-size:0.88rem;">
        <strong style="color:#5b21b6;">رصيدك للطلبية الآتية: ${nextPts.toFixed(0)} نقطة (بقيمة ${money(nextPts * ptVal)} ريال)</strong>
        <div style="font-size:0.74rem;opacity:0.82;margin-top:2px;">يمكنك استخدامها كخصم مباشر في طلبيتك القادمة! ${earnPts > 0 ? '(* تُفعَّل النقاط الجديدة تلقائياً فور استلام الطلب)' : ''}</div>
      </div>
    </div>`;
  };

  window.updateRlvLoyaltyPreview = function () {
    const box = document.getElementById('rlvLiveLoyaltyPreview');
    if (!box) return;
    const snap = computeLoyaltySnapshot();
    if (!snap || (snap.prev_balance <= 0 && snap.points_earned <= 0 && snap.points_redeemed <= 0)) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'block';
    box.innerHTML =
      `السابق: <strong>${snap.prev_balance}</strong>` +
      (snap.points_redeemed > 0 ? ` | <span style="color:#dc2626;">مخصوم: <strong>-${snap.points_redeemed}</strong> (-${money(snap.points_discount)} ريال)</span>` : '') +
      ` | <span style="color:#16a34a;">نقاط جديدة (${snap.rate_applied}%): <strong>+${snap.points_earned}</strong></span>` +
      ` | <strong style="color:#5b21b6;">الرصيد القادم: ${snap.new_balance} نقطة (${money(snap.new_balance * snap.point_value)} ريال)</strong>`;
  };

  window.applyAllCustomerPoints = function () {
    const prevPts = Math.max(0, Number(_custInfo?.points_balance || 0));
    const ptVal = Math.max(0.0001, Number(_settings.loyalty_point_value || 1));
    const sub = getCartItemsSubtotal();
    const usable = sub > 0 ? Math.min(prevPts, Math.floor(sub / ptVal)) : prevPts;
    const el = document.getElementById('rlvRedeemPoints');
    if (el) el.value = String(usable);
    window.updateRlvLoyaltyPreview();
    toast(`تم تطبيق خصم ${usable} نقطة (${money(usable * ptVal)} ريال) على الطلب`, 'success');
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
      const banner = document.getElementById('rlvCustomerLoyaltyBanner');
      const pts = Number(c.points_balance || 0);
      const ptVal = Math.max(0.0001, Number(_settings.loyalty_point_value || 1));
      if (banner) {
        banner.style.display = (pts > 0 && _settings.feature_promotions_loyalty !== false) ? 'block' : 'none';
        const pv = document.getElementById('rlvCustPtsVal');
        const pm = document.getElementById('rlvCustPtsMoney');
        if (pv) pv.textContent = String(pts);
        if (pm) pm.textContent = `(بقيمة ${money(pts * ptVal)} ريال)`;
      }
      const pr = document.getElementById('rlvPointsRate');
      if (pr && pr.value === '' && c.points_rate !== null && c.points_rate !== undefined) {
        pr.value = c.points_rate;
      }
      window.updateRlvLoyaltyPreview();
    } catch (_) {}
  };

  function bindAutoPhoneLookup() {
    let t = null;
    document.addEventListener('input', (e) => {
      const el = e.target;
      if (!el || !el.matches) return;
      if (el.matches('#customerPhone, #phone, #phoneInput, #main-phone, input[id*="phone" i], input[type="tel"]')) {
        clearTimeout(t);
        t = setTimeout(() => window.lookupRlvCustomerByPhone(el.value), 450);
      }
      if (el.id === 'cart-discount' || el.id === 'deliveryFee') {
        setTimeout(() => window.updateRlvLoyaltyPreview(), 120);
      }
    });
    setInterval(() => {
      if (_mode === 'order') window.updateRlvLoyaltyPreview();
    }, 1500);
  }

  window.checkRlvCoupon = async function () {
    const code = (document.getElementById('rlvCouponCode')?.value || '').trim().toUpperCase();
    const st = document.getElementById('rlvCouponStatus');
    if (!code) { if (st) st.textContent = ''; return; }
    const sub = (typeof cart !== 'undefined' && Array.isArray(cart))
      ? cart.reduce((s, it) => s + (Number(it.unit_price || it.price || 0) - Number(it.discount || 0)) * Number(it.quantity || 1), 0)
      : 0;
    const r = await fetch(`${apiBase()}/coupons/validate`, {
      method: 'POST',
      headers: authHdr(true),
      body: JSON.stringify({ code, subtotal: sub, channel: 'online', online_customer_id: _custInfo?.id || null })
    });
    const d = await r.json();
    if (st) {
      if (r.ok && d.valid) {
        _validatedCoupon = { code, discount_amount: Number(d.discount_amount || 0) };
        st.style.color = '#16a34a';
        st.textContent = `✓ صالح — خصم ${money(d.discount_amount)} ريال`;
      } else {
        _validatedCoupon = null;
        st.style.color = '#dc2626';
        st.textContent = `✕ ${d.error || 'كوبون غير صالح'}`;
      }
    }
  };

  window.toggleRlvOrderPoints = function (enabled) {
    const rateEl = document.getElementById('rlvPointsRate');
    const fixEl = document.getElementById('rlvPointsFixed');
    if (!enabled) {
      if (rateEl) { rateEl.value = '0'; rateEl.disabled = true; }
      if (fixEl) { fixEl.value = ''; fixEl.disabled = true; }
    } else {
      if (rateEl) { if (rateEl.value === '0') rateEl.value = ''; rateEl.disabled = false; }
      if (fixEl) { fixEl.disabled = false; }
    }
    if (typeof window.updateRlvLoyaltyPreview === 'function') window.updateRlvLoyaltyPreview();
  };

  window.enhanceOrderPayload = function (payload) {
    if (_rsvIdConverting) payload.reservation_id = _rsvIdConverting;
    if (Array.isArray(_rsvItemIdsConverting) && _rsvItemIdsConverting.length) payload.reservation_item_ids = _rsvItemIdsConverting;
    const featOn = _settings.feature_promotions_loyalty !== false;
    const useDepChk = document.getElementById('rlvUseDepositChk');
    const ad = (useDepChk && !useDepChk.checked) ? 0 : Number(document.getElementById('rlvApplyDeposit')?.value || 0);
    if (ad > 0) payload.apply_deposit_amount = ad;
    if (!featOn) return;
    const cc = (document.getElementById('rlvCouponCode')?.value || '').trim().toUpperCase();
    const ptsEnabled = document.getElementById('rlvOrderEnablePoints') ? document.getElementById('rlvOrderEnablePoints').checked : true;
    const pr = (document.getElementById('rlvPointsRate')?.value || '').trim();
    const pf = (document.getElementById('rlvPointsFixed')?.value || '').trim();
    const rp = Number(document.getElementById('rlvRedeemPoints')?.value || 0);
    if (cc) payload.coupon_code = cc;
    if (!ptsEnabled) { payload.points_rate = 0; }
    else {
      if (pr !== '') payload.points_rate = Number(pr);
      if (pf !== '') payload.points_fixed = Number(pf);
    }
    if (rp > 0) payload.redeem_points = rp;
  };


  function showReservationSuccessModal(rsvObj, titleText) {
    const old = document.getElementById('rlvPostSaveRsvModal');
    if (old) old.remove();
    const dep = Number(rsvObj.deposit_amount || 0);
    const tot = Number(rsvObj.total_amount || 0);
    const rem = Math.max(0, tot - dep);
    window.__lastSavedRsvForReceipt = rsvObj;
    const bg = document.createElement('div');
    bg.id = 'rlvPostSaveRsvModal';
    bg.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.58);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;direction:rtl;font-family:inherit;';
    bg.innerHTML = `
      <div style="background:#fff;border-radius:16px;width:100%;max-width:460px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.28);">
        <div style="background:linear-gradient(135deg,#0f172a,#1e3a8a);color:#fff;padding:16px 20px;">
          <div style="font-size:16px;font-weight:900;">✅ ${esc(titleText || 'تم حفظ حجز الإنترنت بنجاح')}</div>
          <div style="font-size:13px;color:#cbd5e1;margin-top:3px;">رقم الحجز: <strong>${esc(rsvObj.reservation_number || '')}</strong> — ${esc(rsvObj.customer_name || 'عميل')}</div>
        </div>
        <div style="padding:16px 20px;">
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;text-align:center;">
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:8px;"><div style="font-size:11px;color:#64748b;font-weight:700;">الإجمالي</div><div style="font-weight:900;font-size:14px;">${money(tot)}</div></div>
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:8px;"><div style="font-size:11px;color:#166534;font-weight:700;">العربون</div><div style="font-weight:900;font-size:14px;color:#15803d;">${money(dep)}</div></div>
            <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:8px;"><div style="font-size:11px;color:#1e40af;font-weight:700;">المتبقي</div><div style="font-weight:900;font-size:14px;color:#1e3a8a;">${money(rem)}</div></div>
          </div>
          <div style="font-size:12.5px;font-weight:800;color:#334155;margin-bottom:8px;">خيارات فاتورة حجز الإنترنت المخصصة:</div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:10px;">
            <button type="button" style="border:0;border-radius:10px;padding:10px;font-weight:800;font-size:13px;cursor:pointer;background:#1e3a8a;color:#fff;font-family:inherit;" onclick="window.RsvReceiptEngine && window.RsvReceiptEngine.print(window.__lastSavedRsvForReceipt)">🖨️ طباعة الفاتورة</button>
            <button type="button" style="border:1px solid #cbd5e1;border-radius:10px;padding:10px;font-weight:800;font-size:13px;cursor:pointer;background:#f8fafc;color:#0f172a;font-family:inherit;" onclick="window.RsvReceiptEngine && window.RsvReceiptEngine.savePdf(window.__lastSavedRsvForReceipt)">📄 حفظ PDF</button>
            <button type="button" style="border:1px solid #cbd5e1;border-radius:10px;padding:10px;font-weight:800;font-size:13px;cursor:pointer;background:#f8fafc;color:#0f172a;font-family:inherit;" onclick="window.RsvReceiptEngine && window.RsvReceiptEngine.exportPng(window.__lastSavedRsvForReceipt)">🖼️ تصدير صورة PNG</button>
            <button type="button" style="border:0;border-radius:10px;padding:10px;font-weight:800;font-size:13px;cursor:pointer;background:#16a34a;color:#fff;font-family:inherit;" onclick="window.RsvReceiptEngine && window.RsvReceiptEngine.shareWhatsApp(window.__lastSavedRsvForReceipt)">💬 إرسال واتساب</button>
          </div>
          <button type="button" style="width:100%;border:0;border-radius:10px;padding:9px;font-weight:800;font-size:13px;cursor:pointer;background:#0284c7;color:#fff;font-family:inherit;margin-bottom:10px;" onclick="window.RsvReceiptEngine && window.RsvReceiptEngine.shareTelegram(window.__lastSavedRsvForReceipt)">✈️ إرسال تيليجرام</button>
          <button type="button" style="width:100%;border:1px solid #cbd5e1;border-radius:10px;padding:9px;font-weight:800;font-size:13px;cursor:pointer;background:#fff;color:#334155;font-family:inherit;" onclick="document.getElementById('rlvPostSaveRsvModal')?.remove()">إغلاق</button>
        </div>
      </div>`;
    bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });
    document.body.appendChild(bg);
  }

  async function submitAsReservation(forceOverride = false) {
    const itemsRaw = (typeof cart !== 'undefined' && Array.isArray(cart)) ? cart : [];
    if (!itemsRaw.length) return toast('أضف منتجاً واحداً على الأقل للحجز', 'error');

    const deposit_amount = _depMethod === 'none' ? 0 : Number(document.getElementById('rlvRsvDeposit')?.value || 0);
    const deposit_wallet_id = _depMethod === 'wallet' ? (Number(document.getElementById('rlvRsvWallet')?.value || 0) || null) : null;
    const deposit_reference_no = _depMethod === 'wallet' ? ((document.getElementById('rlvRsvRefNo')?.value || '').trim() || null) : null;

    if (_depMethod !== 'none' && deposit_amount <= 0) {
      return toast('أدخل مبلغ العربون أو اختر «بدون عربون»', 'error');
    }
    if (_depMethod === 'wallet' && !deposit_wallet_id) {
      const wSel = document.getElementById('rlvRsvWallet');
      if (wSel) {
        wSel.style.borderColor = '#dc2626';
        wSel.style.boxShadow = '0 0 0 2px rgba(220,38,38,0.25)';
        wSel.focus();
      }
      return toast('⚠️ يجب اختيار المحفظة الإلكترونية المراد الدفع إليها أولاً', 'error');
    }

    const cName = (typeof selectedCustomerData !== 'undefined' && selectedCustomerData?.name) || document.getElementById('customerName')?.value?.trim() || 'عميل';
    const cPhone = (typeof selectedCustomerData !== 'undefined' && selectedCustomerData?.mainPhone) || document.getElementById('customerPhone')?.value?.trim() || '';
    const cAddr = (typeof selectedCustomerData !== 'undefined' && selectedCustomerData?.address) || document.getElementById('customerAddress')?.value?.trim() || '';
    const hrsRaw = (document.getElementById('rlvRsvHours')?.value || '').trim();

    // حساب صافي سعر الوحدة بعد خصم الصنف وتوزيع خصم السلة الكلي (إن وُجد)
    const rawItemsWithDisc = itemsRaw.map(it => {
      const qty = Math.max(0.0001, Number(it.quantity || 1));
      const basePrice = Number(it.unit_price ?? it.price ?? 0);
      const itemDisc = Math.max(0, Number(it.discount || 0));
      const netAfterItem = Math.max(0, basePrice - itemDisc);
      return { it, qty, basePrice, itemDisc, netAfterItem, lineNet: netAfterItem * qty };
    });
    const subAfterItemDisc = rawItemsWithDisc.reduce((s, x) => s + x.lineNet, 0);
    const cartDiscVal = Math.max(0, Number(document.getElementById('cart-discount')?.value || 0));
    const cartDiscType = document.getElementById('cart-discount-type')?.value || 'fixed';
    let cartDiscAmt = 0;
    if (cartDiscVal > 0 && subAfterItemDisc > 0) {
      cartDiscAmt = cartDiscType === 'percent'
        ? Math.min(subAfterItemDisc, subAfterItemDisc * (Math.min(100, cartDiscVal) / 100))
        : Math.min(subAfterItemDisc, cartDiscVal);
    }
    const rsvItemsPayload = rawItemsWithDisc.map(x => {
      let finalUnitPrice = x.netAfterItem;
      if (cartDiscAmt > 0 && subAfterItemDisc > 0) {
        const share = (x.lineNet / subAfterItemDisc) * cartDiscAmt;
        finalUnitPrice = Math.max(0, x.netAfterItem - (share / x.qty));
      }
      finalUnitPrice = Math.round((finalUnitPrice + Number.EPSILON) * 100) / 100;
      const totalUnitDisc = Math.round((Math.max(0, x.basePrice - finalUnitPrice) + Number.EPSILON) * 100) / 100;
      const itemNote = [
        x.it.note ? String(x.it.note).trim() : '',
        totalUnitDisc > 0.001 ? `خصم ${totalUnitDisc}` : ''
      ].filter(Boolean).join(' | ') || null;
      return {
        product_id: Number(x.it.product_id || x.it.id),
        variant_id: x.it.variant_id ? Number(x.it.variant_id) : null,
        variant_label: x.it.variant_label || null,
        product_name: x.it.product_name || x.it.name || 'منتج',
        quantity: Number(x.it.quantity || 1),
        unit_price: finalUnitPrice,
        note: itemNote
      };
    });

    const payload = {
      online_customer_id: _custInfo?.id || null,
      customer_name: cName,
      customer_phone: cPhone,
      customer_address: cAddr,
      items: rsvItemsPayload,
      deposit_amount: deposit_amount > 0 ? deposit_amount : 0,
      deposit_payment_method: _depMethod === 'wallet' ? 'wallet' : 'cash',
      deposit_wallet_id,
      deposit_reference_no,
      expires_hours: hrsRaw === '' ? '' : Number(hrsRaw),
      append_to_open: Boolean(document.getElementById('rlvRsvAppend')?.checked),
      confirm_now: Boolean(document.getElementById('rlvRsvConfirmNow')?.checked),
      force_override: forceOverride,
      notes: document.getElementById('notes')?.value?.trim() || ''
    };

    const isEditing = Boolean(_rsvIdEditing);
    const targetUrl = isEditing
      ? `${apiBase()}/online-reservations/${_rsvIdEditing}`
      : `${apiBase()}/online-reservations`;
    const res = await fetch(targetUrl, {
      method: isEditing ? 'PUT' : 'POST',
      headers: authHdr(true),
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.status === 409 && data.code === 'LIMIT_EXCEEDED') {
      toast(`⚠️ تجاوز حد الحجز: ${data.error} — أعد الضغط للتأكيد أو خفّض الكمية`, 'error');
      return;
    }
    if (!res.ok) return toast(data.error || 'فشل حفظ الحجز', 'error');
    if (isEditing) {
      _rsvIdEditing = null;
      toast(`تم حفظ تعديلات الحجز ${data.reservation?.reservation_number || ''} بنجاح`, 'success');
      const b = document.getElementById('rlvConvertingBanner');
      if (b) b.style.display = 'none';
      if (data.reservation) showReservationSuccessModal(data.reservation, 'تم حفظ تعديلات حجز الإنترنت');
      return;
    }
    const vInfo = data.voucher?.voucher_number ? ` (سند عربون: ${data.voucher.voucher_number})` : '';
    toast(data.appended
      ? `تمت إضافة الأصناف للحجز المفتوح ${data.reservation?.reservation_number || ''}${vInfo}`
      : `تم حفظ الحجز ${data.reservation?.reservation_number || ''} وإشعار الموظفين${vInfo}`, 'success');
    const savedItems = rsvItemsPayload.map(it => ({ product_name: it.product_name, quantity: it.quantity, unit_price: it.unit_price, line_total: Math.round((it.quantity * it.unit_price + Number.EPSILON) * 100) / 100 }));
    const rsvObj = data.reservation || { reservation_number: 'حجز جديد', customer_name: cName, customer_phone: cPhone, customer_address: cAddr, deposit_amount: deposit_amount, total_amount: savedItems.reduce((s, x) => s + x.quantity * x.unit_price, 0), status: payload.confirm_now ? 'confirmed' : 'pending_reserve' };
    const vchObj = data.voucher || null;
    try { if (typeof window.resetOrderForm === 'function') window.resetOrderForm(); } catch (_) {}
    try { if (typeof window.clearCustomerData === 'function') window.clearCustomerData(); } catch (_) {}
    try { if (typeof window.clearCustomerSummary === 'function') window.clearCustomerSummary(); } catch (_) {}
    try { if (typeof cart !== 'undefined' && Array.isArray(cart)) { cart.length = 0; if (typeof renderCart === 'function') renderCart(); } } catch (_) {}
    const depEl = document.getElementById('rlvRsvDeposit'); if (depEl) depEl.value = '';
    const refEl = document.getElementById('rlvRsvRefNo'); if (refEl) refEl.value = '';
    setRlvDepositMethod('none');
    _custInfo = null;
    const badge = document.getElementById('rlvCustBadge'); if (badge) badge.textContent = '';
    const fullRsv = { ...rsvObj, items: rsvObj.items?.length ? rsvObj.items : savedItems, vouchers: rsvObj.vouchers?.length ? rsvObj.vouchers : (vchObj ? [vchObj] : []) };
    showReservationSuccessModal(fullRsv, 'تم حفظ حجز الإنترنت بنجاح');
  }

  window.__rsvReceiptEngineDelegated = true;
  window.printRlvReservationReceipt = function (rsvObj, vchObj, savedItems) {
    if (!rsvObj) return;
    const full = {
      ...rsvObj,
      items: (rsvObj.items && rsvObj.items.length) ? rsvObj.items : (savedItems || []),
      vouchers: (rsvObj.vouchers && rsvObj.vouchers.length) ? rsvObj.vouchers : (vchObj ? [vchObj] : [])
    };
    if (window.RsvReceiptEngine) return window.RsvReceiptEngine.print(full);
  };
  window.getRlvMode = function () { return _mode; };
  window.getRlvDraftState = function () {
    return {
      mode: _mode,
      depositMethod: _depMethod,
      depositAmount: Number(document.getElementById('rlvRsvDeposit')?.value || 0),
      depositWalletId: document.getElementById('rlvRsvWallet')?.value || '',
      depositRefNo: document.getElementById('rlvRsvRefNo')?.value || '',
      rsvHours: document.getElementById('rlvRsvHours')?.value || ''
    };
  };
  window.applyRlvDraftState = function (d) {
    if (!d) return;
    window.setRlvMode(d.mode === 'reservation' ? 'reservation' : 'order');
    if (d.mode === 'reservation') {
      window.setRlvDepositMethod(d.depositMethod || 'none');
      const a = document.getElementById('rlvRsvDeposit'); if (a && d.depositAmount > 0) a.value = d.depositAmount;
      const w = document.getElementById('rlvRsvWallet'); if (w && d.depositWalletId) w.value = d.depositWalletId;
      const r = document.getElementById('rlvRsvRefNo'); if (r && d.depositRefNo) r.value = d.depositRefNo;
      const h = document.getElementById('rlvRsvHours'); if (h && d.rsvHours !== undefined) h.value = d.rsvHours;
    }
  };
  window.printRlvReservationReceipt = function (rsv, voucher = null, items = null) {
    if (!rsv) return;
    const list = Array.isArray(items) && items.length ? items : (Array.isArray(rsv.items) ? rsv.items : []);
    const total = Number(rsv.total_amount || list.reduce((s, it) => s + Number(it.quantity || 1) * Number(it.unit_price || 0), 0));
    const deposit = Number(rsv.deposit_amount || voucher?.amount || 0);
    const remaining = Math.max(0, total - deposit);
    const hasDep = deposit > 0.001;
    const shopName = localStorage.getItem('shop_name') || 'ابن المختار للأدوات المنزلية';
    const shopPhone = localStorage.getItem('shop_phone') || '';
    const payText = voucher?.payment_method === 'wallet' ? 'محفظة إلكترونية' : (voucher?.payment_method === 'cash' ? 'نقداً (الصندوق)' : (rsv.deposit_paid_method === 'wallet' ? 'محفظة إلكترونية' : (hasDep ? 'نقداً' : '—')));
    const vNo = voucher?.voucher_number || '';
    const rowsHtml = list.map((it, idx) => {
      const q = Number(it.quantity || 1);
      const p = Number(it.unit_price || 0);
      return `<tr><td style="padding:6px;border:1px solid #cbd5e1;text-align:center;">${idx + 1}</td><td style="padding:6px;border:1px solid #cbd5e1;">${esc(it.product_name || it.name || 'منتج')}</td><td style="padding:6px;border:1px solid #cbd5e1;text-align:center;">${q}</td><td style="padding:6px;border:1px solid #cbd5e1;text-align:center;">${money(p)}</td><td style="padding:6px;border:1px solid #cbd5e1;text-align:center;font-weight:700;">${money(q * p)}</td></tr>`;
    }).join('');
    const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إيصال حجز ${esc(rsv.reservation_number || '')}</title><style>body{font-family:Cairo,Tahoma,sans-serif;direction:rtl;margin:16px;color:#0f172a;background:#fff}.box{max-width:480px;margin:0 auto;border:2px dashed #d97706;border-radius:12px;padding:16px;background:#fffbeb}.head{text-align:center;border-bottom:2px solid #d97706;padding-bottom:10px;margin-bottom:12px}.badge{display:inline-block;padding:4px 12px;border-radius:999px;font-weight:800;font-size:13px;background:${hasDep ? '#dcfce7' : '#fee2e2'};color:${hasDep ? '#166534' : '#991b1b'};margin-top:6px}.meta{background:#fff;border:1px solid #fde68a;border-radius:8px;padding:10px;font-size:13px;line-height:1.7;margin-bottom:12px}table{width:100%;border-collapse:collapse;background:#fff;font-size:12.5px;margin-bottom:12px}th{background:#fef3c7;padding:6px;border:1px solid #cbd5e1}.tot{background:#fff;border:1px solid #f59e0b;border-radius:8px;padding:10px;font-size:14px;line-height:1.8}.tot .rem{font-size:16px;font-weight:900;color:#b45309;border-top:1px dashed #cbd5e1;margin-top:6px;padding-top:6px}.foot{text-align:center;font-size:11px;color:#64748b;margin-top:12px}@media print{.no-print{display:none!important}body{margin:0}}</style></head><body><div class="box"><div class="head"><h2 style="margin:0;color:#92400e;">🔖 إيصال حجز منتج</h2><div style="font-weight:700;margin-top:3px;">${esc(shopName)}${shopPhone ? ' — ' + esc(shopPhone) : ''}</div><div style="font-size:13px;margin-top:4px;">رقم الحجز: <strong dir="ltr">${esc(rsv.reservation_number || '')}</strong></div><div class="badge">${hasDep ? '✅ مدفوع عربون' : '⏳ حجز بدون عربون'}</div></div><div class="meta"><div><strong>العميل:</strong> ${esc(rsv.customer_name || 'عميل')}</div>${rsv.customer_phone ? `<div><strong>الهاتف:</strong> <span dir="ltr">${esc(rsv.customer_phone)}</span></div>` : ''}${rsv.customer_address ? `<div><strong>العنوان:</strong> ${esc(rsv.customer_address)}</div>` : ''}<div><strong>التاريخ:</strong> ${new Date(rsv.created_at || Date.now()).toLocaleString('ar-YE-u-ca-gregory-nu-latn')}</div><div><strong>الحالة:</strong> ${rsv.status === 'confirmed' ? 'مؤكد (الكمية محجوزة)' : 'قيد الانتظار'}</div></div><table><thead><tr><th>#</th><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="5" style="text-align:center;padding:8px;">—</td></tr>'}</tbody></table><div class="tot"><div style="display:flex;justify-content:space-between;"><span>إجمالي قيمة الحجز:</span><strong dir="ltr">${money(total)} ريال</strong></div><div style="display:flex;justify-content:space-between;color:${hasDep ? '#15803d' : '#64748b'};"><span>العربون المدفوع${hasDep ? ' (' + payText + (vNo ? ' · ' + esc(vNo) : '') + ')' : ''}:</span><strong dir="ltr">${hasDep ? '-' + money(deposit) : '0.00'} ريال</strong></div><div class="rem" style="display:flex;justify-content:space-between;"><span>المتبقي عند الاستلام:</span><strong dir="ltr">${money(remaining)} ريال</strong></div></div>${rsv.notes ? `<div style="font-size:12px;margin-top:8px;"><strong>ملاحظات:</strong> ${esc(rsv.notes)}</div>` : ''}<div class="foot">هذا إيصال حجز وليس فاتورة بيع نهائية — يُخصم العربون تلقائياً عند تحويل الحجز لطلب توصيل.<br/><button class="no-print" onclick="window.print()" style="margin-top:8px;padding:7px 16px;background:#d97706;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;">🖨️ طباعة الإيصال</button></div></div></body></html>`;
    const w = window.open('', '_blank', 'width=540,height=720');
    if (w) { w.document.open(); w.document.write(html); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 350); }
  };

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

  window.loadRlvReservationForEdit = async function (editRsvId) {
    const rid = Number(editRsvId || 0);
    if (!rid) return false;
    try {
      const res = await fetch(`${apiBase()}/online-reservations/${rid}`, { headers: authHdr() });
      const d = await res.json().catch(() => ({}));
      const r = d.reservation || (d.id ? d : null);
      if (!res.ok || !r) {
        toast(d.error || 'تعذر تحميل بيانات الحجز للتعديل', 'error');
        return false;
      }
      _rsvIdEditing = rid;
      window.setRlvMode('reservation');
      if (typeof closeModal === 'function') { try { closeModal('edit-orders-modal'); } catch (_) {} }
      const b = document.getElementById('rlvConvertingBanner');
      if (b) {
        b.style.display = 'block';
        b.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;"><span><strong>✏️ وضع تعديل الحجز ${esc(r.reservation_number || ('#' + rid))}</strong> — العميل: ${esc(r.customer_name || '')} (${esc(r.customer_phone || '—')})</span><button type="button" class="btn btn-sm btn-outline" style="padding:2px 8px;font-size:0.74rem;min-height:auto;" onclick="window.cancelRlvReservationEdit && window.cancelRlvReservationEdit()">إلغاء</button></div>`;
      }
      try {
        if (typeof selectedCustomerData !== 'undefined') {
          selectedCustomerData = {
            ...(selectedCustomerData || {}),
            name: r.customer_name || 'عميل',
            mainPhone: r.customer_phone || '',
            address: r.customer_address || '',
            extraPhones: Array.isArray(selectedCustomerData?.extraPhones) ? selectedCustomerData.extraPhones : [],
            deliveryType: selectedCustomerData?.deliveryType || 'داخل صنعاء',
            governorate: selectedCustomerData?.governorate || 'صنعاء'
          };
          if (typeof updateCustomerSummary === 'function') updateCustomerSummary();
        }
      } catch (_) {}
      const nEl = document.getElementById('customerName') || document.getElementById('modal-customerName'); if (nEl && r.customer_name) nEl.value = r.customer_name;
      const pEl = document.getElementById('customerPhone') || document.getElementById('modal-mainPhone'); if (pEl && r.customer_phone) pEl.value = r.customer_phone;
      const aEl = document.getElementById('customerAddress') || document.getElementById('modal-address'); if (aEl && r.customer_address) aEl.value = r.customer_address;
      const ntEl = document.getElementById('notes'); if (ntEl) ntEl.value = r.notes || '';
      const activeItems = (r.items || []).filter(i => !i.status || i.status === 'active');
      if (typeof cart !== 'undefined' && Array.isArray(cart)) {
        cart.length = 0;
        for (const it of activeItems) {
          cart.push({
            id: Number(it.product_id), product_id: Number(it.product_id),
            name: it.product_name || 'منتج', product_name: it.product_name || 'منتج',
            quantity: Number(it.quantity || 1), unit_price: Number(it.unit_price || 0),
            price: Number(it.unit_price || 0), discount: 0,
            variant_id: it.variant_id || null, variant_label: it.variant_label || null,
            note: it.note || ''
          });
        }
        if (typeof renderCart === 'function') renderCart();
        if (typeof updateTotals === 'function') updateTotals();
      }
      if (r.customer_phone) await window.lookupRlvCustomerByPhone(r.customer_phone);
      toast(`تم تحميل الحجز ${r.reservation_number || ('#' + rid)} للتعديل (${activeItems.length} أصناف)`, 'success');
      return true;
    } catch (err) {
      console.error('loadRlvReservationForEdit error:', err);
      toast('حدث خطأ أثناء تحميل الحجز للتعديل', 'error');
      return false;
    }
  };

  window.cancelRlvReservationEdit = function () {
    _rsvIdEditing = null;
    const b = document.getElementById('rlvConvertingBanner');
    if (b) b.style.display = 'none';
    if (window.location.search.includes('edit_reservation_id=')) {
      try { window.history.replaceState({}, '', window.location.pathname); } catch (_) {}
    }
    toast('تم إلغاء وضع تعديل الحجز', 'info');
  };

  async function prefillFromUrl() {
    const qs = new URLSearchParams(window.location.search);
    const mode = qs.get('mode');
    const phone = qs.get('phone');
    const rsvId = Number(qs.get('reservation_id') || 0);
    const editRsvId = Number(qs.get('edit_reservation_id') || 0);
    const rsvItemIdsParam = (qs.get('reservation_item_ids') || '').trim();
    const rsvItemIdsList = rsvItemIdsParam ? rsvItemIdsParam.split(',').map(x => Number(x.trim())).filter(n => n > 0) : null;
    if (mode === 'reservation') window.setRlvMode('reservation');
    if (phone) {
      await window.lookupRlvCustomerByPhone(phone);
      const pEl = document.getElementById('customerPhone');
      if (pEl && !pEl.value) pEl.value = phone;
    }
    if (editRsvId > 0) {
      await window.loadRlvReservationForEdit(editRsvId);
      return;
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
          _rsvItemIdsConverting = rsvItemIdsList;
          const activeRsvItems = (r.items || []).filter(i => i.status === 'active');
          const itemsToLoad = rsvItemIdsList ? activeRsvItems.filter(i => rsvItemIdsList.includes(Number(i.id))) : activeRsvItems;
          for (const it of itemsToLoad) {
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

  function wrapResetOrderForm() {
    if (typeof window.resetOrderForm !== 'function' || window.resetOrderForm.__rlvWrapped) return;
    const orig = window.resetOrderForm;
    const wrapped = function () {
      const res = orig.apply(this, arguments);
      _validatedCoupon = null;
      _rsvIdConverting = null;
      _rsvItemIdsConverting = null;
      const ci = document.getElementById('rlvCouponCode'); if (ci) ci.value = '';
      const cs = document.getElementById('rlvCouponStatus'); if (cs) cs.textContent = '';
      const rp = document.getElementById('rlvRedeemPoints'); if (rp) rp.value = '';
      const pf = document.getElementById('rlvPointsFixed'); if (pf) pf.value = '';
      const ad = document.getElementById('rlvApplyDeposit'); if (ad) ad.value = '';
      const bn = document.getElementById('rlvConvertingBanner'); if (bn) bn.style.display = 'none';
      window.applyRlvOrderUiPrefs(true);
      if (typeof window.updateRlvLoyaltyPreview === 'function') window.updateRlvLoyaltyPreview();
      return res;
    };
    wrapped.__rlvWrapped = true;
    window.resetOrderForm = wrapped;
  }

  async function boot() {
    injectTopSwitcher();
    injectCheckoutPanel();
    bindAutoPhoneLookup();
    wrapSubmitOrder();
    wrapResetOrderForm();
    window.applyRlvOrderUiPrefs(true);
    try {
      await Promise.race([loadSettingsAndWallets(), new Promise(r => setTimeout(r, 3000))]);
    } catch (_) {}
    const loyWrap = document.getElementById('rlvLoyaltyFieldsWrap');
    if (loyWrap) loyWrap.style.display = _settings.feature_promotions_loyalty === false ? 'none' : 'block';
    refreshWalletDropdown();
    await prefillFromUrl();
    setTimeout(() => { wrapSubmitOrder(); wrapResetOrderForm(); window.applyRlvOrderUiPrefs(false); }, 800);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

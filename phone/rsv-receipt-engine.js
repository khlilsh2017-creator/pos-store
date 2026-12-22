/**
 * rsv-receipt-engine.js (v6-Pro)
 * محرك إيصال وفاتورة الحجز الموحد (محلي + سحابي + جوال)
 * يدعم: طباعة مباشرة، حفظ PDF، تصدير صورة PNG عالية الدقة (Canvas بدون إنترنت)،
 *       مشاركة واتساب (wa.me)، ومشاركة تيليجرام (t.me/share/url).
 */
(function (global) {
  'use strict';

  const STATUS_META = {
    pending_reserve:   { label: 'بانتظار التأكيد', bg: '#fef3c7', color: '#92400e', border: '#fcd34d' },
    confirmed:         { label: 'محجوز ومؤكد',     bg: '#dcfce7', color: '#166534', border: '#86efac' },
    partial_converted: { label: 'محوّل جزئياً',    bg: '#e0e7ff', color: '#3730a3', border: '#a5b4fc' },
    converted:         { label: 'محوّل لطلب',      bg: '#dbeafe', color: '#1e40af', border: '#93c5fd' },
    cancelled:         { label: 'ملغي',            bg: '#fee2e2', color: '#991b1b', border: '#fca5a5' },
    expired:           { label: 'منتهي',           bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' }
  };

  function statusInfo(st) {
    return STATUS_META[st] || { label: String(st || 'غير محدد'), bg: '#f1f5f9', color: '#334155', border: '#cbd5e1' };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function fmtNum(v) {
    return Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtDate(d) {
    if (!d) return '—';
    try {
      const dt = new Date(d);
      if (isNaN(dt.getTime())) return String(d);
      return dt.toLocaleString('ar-YE', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit'
      });
    } catch (_) {
      return String(d);
    }
  }

  function paymentMethodLabel(v) {
    if (!v) return 'نقداً';
    if (v.payment_method === 'wallet') {
      const wn = v.wallet_name ? `محفظة: ${v.wallet_name}` : 'محفظة إلكترونية';
      return v.reference_no ? `${wn} (مرجع: ${v.reference_no})` : wn;
    }
    return 'نقداً (صندوق)';
  }

  function normalizeRsv(rsv) {
    const items = Array.isArray(rsv.items) ? rsv.items : [];
    const vouchers = Array.isArray(rsv.vouchers) ? rsv.vouchers : [];
    const total = Number(rsv.total_amount || 0);
    const deposit = Number(rsv.deposit_amount || 0);
    const remaining = Math.max(0, Math.round((total - deposit) * 100) / 100);
    const st = statusInfo(rsv.status);
    const storeName = (global.POS_STORE_NAME || localStorage.getItem('store_name') || 'ابن المختار للأدوات المنزلية');
    return {
      raw: rsv,
      id: rsv.id,
      number: rsv.reservation_number || `#${rsv.id}`,
      customerName: rsv.customer_name || 'عميل',
      customerPhone: rsv.customer_phone || '',
      customerAddress: rsv.customer_address || '',
      isMarketer: Number(rsv.is_marketer || 0) === 1,
      status: rsv.status,
      statusLabel: st.label,
      statusMeta: st,
      items,
      vouchers,
      total,
      deposit,
      remaining,
      hasDeposit: deposit > 0,
      createdAt: fmtDate(rsv.created_at),
      expiresAt: rsv.expires_at ? fmtDate(rsv.expires_at) : 'بدون انتهاء',
      notes: rsv.notes || '',
      storeName
    };
  }

  function buildReceiptHtml(rsv, opts) {
    const d = normalizeRsv(rsv);
    const autoPrint = opts && opts.autoPrint;
    const isPdf = opts && opts.pdfMode;
    const isFullyPaid = d.total > 0 && d.remaining <= 0.01;
    const depositBadge = isFullyPaid
      ? `<span class="badge-paid" style="background:#059669;color:#fff;border-color:#047857;">✅ محاسب جاهز — مدفوع بالكامل (${fmtNum(d.deposit)})</span>`
      : (d.hasDeposit
          ? `<span class="badge-paid">✓ مدفوع عربون (${fmtNum(d.deposit)})</span>`
          : `<span class="badge-unpaid">بدون عربون (الدفع عند التسليم)</span>`);

    const itemsRows = d.items.length
      ? d.items.map((it, idx) => {
          const stTag = it.status === 'converted'
            ? '<span class="mini-tag mini-conv">محوّل</span>'
            : (it.status === 'cancelled' ? '<span class="mini-tag mini-can">ملغي</span>' : '');
          return `
            <tr>
              <td class="tc">${idx + 1}</td>
              <td><strong>${esc(it.product_name || 'منتج')}</strong> ${stTag}${it.note ? `<div class="sub-note">${esc(it.note)}</div>` : ''}</td>
              <td class="tc">${Number(it.quantity || 0)}</td>
              <td class="tr">${fmtNum(it.unit_price)}</td>
              <td class="tr"><strong>${fmtNum(it.line_total || (Number(it.quantity || 0) * Number(it.unit_price || 0)))}</strong></td>
            </tr>`;
        }).join('')
      : `<tr><td colspan="5" class="tc muted">لا توجد أصناف مسجلة</td></tr>`;

    const vouchersBlock = d.vouchers.length
      ? `
        <div class="sec-title">سندات القبض والدفعات المرتبطة (حساب العربون 2102)</div>
        <table class="tbl">
          <thead>
            <tr>
              <th>رقم السند</th>
              <th>الطريقة / المحفظة / المرجع</th>
              <th>التاريخ</th>
              <th class="tr">المبلغ</th>
            </tr>
          </thead>
          <tbody>
            ${d.vouchers.map(v => `
              <tr>
                <td><strong>${esc(v.voucher_number || ('#' + v.id))}</strong></td>
                <td>${esc(paymentMethodLabel(v))}</td>
                <td>${esc(fmtDate(v.created_at))}</td>
                <td class="tr"><strong>${fmtNum(v.amount)}</strong></td>
              </tr>`).join('')}
          </tbody>
        </table>`
      : '';

    return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<title>إيصال حجز ${esc(d.number)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 18px; direction: rtl; }
  .sheet { max-width: 780px; margin: 0 auto; background: #fff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 30px rgba(15,23,42,.08); }
  .head { background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%); color: #fff; padding: 22px 26px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  .store { font-size: 20px; font-weight: 800; margin: 0 0 4px; }
  .doc-sub { font-size: 13px; color: #cbd5e1; margin: 0; }
  .doc-num { text-align: left; }
  .doc-num .num { font-size: 18px; font-weight: 800; letter-spacing: .3px; }
  .doc-num .dt { font-size: 12px; color: #cbd5e1; margin-top: 4px; }
  .strip { padding: 14px 26px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
  .status-pill { display: inline-block; padding: 5px 12px; border-radius: 999px; font-weight: 800; font-size: 13px; background: ${d.statusMeta.bg}; color: ${d.statusMeta.color}; border: 1px solid ${d.statusMeta.border}; }
  .badge-paid { display: inline-block; padding: 5px 12px; border-radius: 999px; font-weight: 800; font-size: 13px; background: #dcfce7; color: #166534; border: 1px solid #86efac; }
  .badge-unpaid { display: inline-block; padding: 5px 12px; border-radius: 999px; font-weight: 700; font-size: 12.5px; background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }
  .body { padding: 20px 26px 26px; }
  .info-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin-bottom: 18px; }
  .info-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 11px 14px; }
  .info-card .lbl { font-size: 11.5px; color: #64748b; font-weight: 700; margin-bottom: 3px; }
  .info-card .val { font-size: 14px; font-weight: 800; color: #0f172a; }
  .sec-title { font-size: 14px; font-weight: 800; color: #1e293b; margin: 18px 0 8px; padding-right: 8px; border-right: 4px solid #2563eb; }
  .tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
  .tbl th { background: #f1f5f9; color: #334155; font-weight: 800; padding: 9px 10px; border-bottom: 2px solid #cbd5e1; text-align: right; }
  .tbl td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  .tc { text-align: center !important; }
  .tr { text-align: left !important; font-variant-numeric: tabular-nums; }
  .muted { color: #64748b; }
  .sub-note { font-size: 11.5px; color: #64748b; margin-top: 2px; }
  .mini-tag { display: inline-block; font-size: 10.5px; padding: 1px 6px; border-radius: 6px; margin-right: 4px; font-weight: 700; }
  .mini-conv { background: #dbeafe; color: #1e40af; }
  .mini-can { background: #fee2e2; color: #991b1b; }
  .totals { margin-top: 18px; margin-right: auto; width: 320px; max-width: 100%; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 16px; }
  .tot-row { display: flex; justify-content: space-between; padding: 5px 0; font-size: 13.5px; }
  .tot-row.dep { color: #166534; font-weight: 700; }
  .tot-row.rem { border-top: 2px dashed #cbd5e1; margin-top: 6px; padding-top: 9px; font-size: 16px; font-weight: 900; color: #0f172a; }
  .notes-box { margin-top: 16px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 10px 14px; font-size: 12.5px; color: #78350f; }
  .foot { margin-top: 20px; padding-top: 12px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 11.5px; color: #64748b; }
  .no-print { max-width: 780px; margin: 0 auto 12px; display: flex; gap: 8px; justify-content: flex-end; }
  .no-print button { padding: 8px 16px; border: none; border-radius: 8px; font-weight: 700; cursor: pointer; font-family: inherit; }
  .btn-p { background: #1e3a8a; color: #fff; }
  .btn-c { background: #e2e8f0; color: #0f172a; }
  @media print {
    body { background: #fff; padding: 0; }
    .sheet { border: none; box-shadow: none; border-radius: 0; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
  <div class="no-print">
    <button class="btn-p" onclick="window.print()">${isPdf ? '📄 حفظ كـ PDF / طباعة' : '🖨️ طباعة الإيصال'}</button>
    <button class="btn-c" onclick="window.close()">إغلاق</button>
  </div>
  <div class="sheet">
    <div class="head">
      <div>
        <div class="store">${esc(d.storeName)}</div>
        <p class="doc-sub">إيصال حجز بضاعة ومستند عربون</p>
      </div>
      <div class="doc-num">
        <div class="num">${esc(d.number)}</div>
        <div class="dt">التاريخ: ${esc(d.createdAt)}</div>
      </div>
    </div>
    <div class="strip">
      <div>الحالة: <span class="status-pill">${esc(d.statusLabel)}</span></div>
      <div>${depositBadge}</div>
    </div>
    <div class="body">
      <div class="info-grid">
        <div class="info-card">
          <div class="lbl">العميل / المسوّق</div>
          <div class="val">${esc(d.customerName)}${d.isMarketer ? ' (مسوّق)' : ''}</div>
        </div>
        <div class="info-card">
          <div class="lbl">رقم الهاتف</div>
          <div class="val" dir="ltr" style="text-align:right;">${esc(d.customerPhone || '—')}</div>
        </div>
        <div class="info-card">
          <div class="lbl">تاريخ انتهاء الحجز</div>
          <div class="val">${esc(d.expiresAt)}</div>
        </div>
        <div class="info-card">
          <div class="lbl">العنوان</div>
          <div class="val">${esc(d.customerAddress || '—')}</div>
        </div>
      </div>

      <div class="sec-title">الأصناف المحجوزة (${d.items.length})</div>
      <table class="tbl">
        <thead>
          <tr>
            <th class="tc" style="width:42px;">#</th>
            <th>الصنف</th>
            <th class="tc" style="width:72px;">الكمية</th>
            <th class="tr" style="width:105px;">السعر</th>
            <th class="tr" style="width:115px;">الإجمالي</th>
          </tr>
        </thead>
        <tbody>${itemsRows}</tbody>
      </table>

      ${vouchersBlock}

      <div class="totals">
        <div class="tot-row"><span>إجمالي قيمة الحجز</span><strong>${fmtNum(d.total)}</strong></div>
        <div class="tot-row dep"><span>العربون المدفوع</span><strong>${fmtNum(d.deposit)}</strong></div>
        <div class="tot-row rem"><span>المتبقي عند التسليم</span><span>${fmtNum(d.remaining)}</span></div>
      </div>

      ${d.notes ? `<div class="notes-box"><strong>ملاحظات:</strong> ${esc(d.notes)}</div>` : ''}

      <div class="foot">
        <span>تم الإصدار عبر نظام ابن المختار POS/ERP</span>
        <span>${esc(d.number)}</span>
      </div>
    </div>
  </div>
  ${autoPrint ? '<script>window.onload=function(){setTimeout(function(){window.print();},250);};</script>' : ''}
</body>
</html>`;
  }

  function openPrintWindow(rsv, pdfMode) {
    const html = buildReceiptHtml(rsv, { autoPrint: true, pdfMode: !!pdfMode });
    const w = global.open('', '_blank', 'width=860,height=920');
    if (w) {
      w.document.open();
      w.document.write(html);
      w.document.close();
      return true;
    }
    // fallback inside Electron if popups blocked: hidden iframe
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:-9999px;bottom:-9999px;width:820px;height:1000px;border:0;';
    document.body.appendChild(iframe);
    iframe.contentDocument.open();
    iframe.contentDocument.write(html);
    iframe.contentDocument.close();
    setTimeout(() => {
      try { iframe.contentWindow.focus(); iframe.contentWindow.print(); } catch (_) {}
      setTimeout(() => iframe.remove(), 3000);
    }, 300);
    return true;
  }

  function buildShareText(rsv) {
    const d = normalizeRsv(rsv);
    const lines = [
      `*${d.storeName}*`,
      `📋 *إيصال حجز رقم:* ${d.number}`,
      `📌 *الحالة:* ${d.statusLabel}`,
      `👤 *العميل:* ${d.customerName}${d.customerPhone ? ' (' + d.customerPhone + ')' : ''}`,
      `⏰ *ينتهي في:* ${d.expiresAt}`,
      '',
      `*الأصناف المحجوزة:*`
    ];
    d.items.forEach((it, idx) => {
      lines.push(`${idx + 1}. ${it.product_name || 'منتج'} × ${Number(it.quantity || 0)} = ${fmtNum(it.line_total || (Number(it.quantity || 0) * Number(it.unit_price || 0)))}`);
    });
    lines.push('');
    lines.push(`💰 *إجمالي الحجز:* ${fmtNum(d.total)}`);
    const isFullyPaid = d.total > 0 && d.remaining <= 0.01;
    lines.push(isFullyPaid ? `✅ *الحالة المالية:* محاسب جاهز (مدفوع بالكامل: ${fmtNum(d.deposit)})` : (d.hasDeposit ? `✅ *العربون المدفوع:* ${fmtNum(d.deposit)}` : `⚪ *العربون:* بدون عربون`));
    if (d.vouchers.length) {
      d.vouchers.forEach(v => {
        lines.push(`🧾 سند ${v.voucher_number || ''}: ${fmtNum(v.amount)} (${paymentMethodLabel(v)})`);
      });
    }
    lines.push(`🧾 *المتبقي عند التسليم:* ${fmtNum(d.remaining)}`);
    if (d.notes) lines.push(`📝 *ملاحظات:* ${d.notes}`);
    return lines.join('\n');
  }

  function shareWhatsApp(rsv) {
    const d = normalizeRsv(rsv);
    const text = encodeURIComponent(buildShareText(rsv));
    let phone = String(d.customerPhone || '').replace(/[^\d]/g, '');
    if (phone.length === 9 && phone.startsWith('7')) phone = '967' + phone;
    const url = phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
    global.open(url, '_blank');
  }

  function shareTelegram(rsv) {
    const text = encodeURIComponent(buildShareText(rsv));
    const url = `https://t.me/share/url?url=${encodeURIComponent(' ')}&text=${text}`;
    global.open(url, '_blank');
  }

  function exportPng(rsv) {
    const d = normalizeRsv(rsv);
    const W = 900;
    const rowH = 38;
    const vH = d.vouchers.length ? (56 + d.vouchers.length * 34) : 0;
    const nH = d.notes ? 62 : 0;
    const H = 430 + Math.max(1, d.items.length) * rowH + vH + nH;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.direction = 'rtl';

    // Background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // Header gradient
    const grd = ctx.createLinearGradient(0, 0, W, 110);
    grd.addColorStop(0, '#0f172a');
    grd.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, W, 115);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px Tahoma, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(d.storeName, W - 36, 52);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '16px Tahoma, Arial, sans-serif';
    ctx.fillText('إيصال حجز بضاعة ومستند عربون', W - 36, 84);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px Tahoma, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(d.number, 36, 52);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '14px Tahoma, Arial, sans-serif';
    ctx.fillText(d.createdAt, 36, 82);

    // Status strip
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 115, W, 56);
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath(); ctx.moveTo(0, 171); ctx.lineTo(W, 171); ctx.stroke();

    ctx.textAlign = 'right';
    ctx.fillStyle = d.statusMeta.color;
    ctx.font = 'bold 18px Tahoma, Arial, sans-serif';
    ctx.fillText(`الحالة: ${d.statusLabel}`, W - 36, 150);

    ctx.textAlign = 'left';
    ctx.fillStyle = d.hasDeposit ? '#166534' : '#475569';
    ctx.font = 'bold 17px Tahoma, Arial, sans-serif';
    const isFullyPaidPng = d.total > 0 && d.remaining <= 0.01;
    ctx.fillText(isFullyPaidPng ? `✅ محاسب جاهز — مدفوع بالكامل (${fmtNum(d.deposit)})` : (d.hasDeposit ? `✓ مدفوع عربون (${fmtNum(d.deposit)})` : 'بدون عربون'), 36, 150);

    // Customer & Expiry
    let y = 205;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 17px Tahoma, Arial, sans-serif';
    ctx.fillText(`العميل: ${d.customerName}${d.customerPhone ? ' — ' + d.customerPhone : ''}`, W - 36, y);
    y += 28;
    ctx.fillStyle = '#475569';
    ctx.font = '15px Tahoma, Arial, sans-serif';
    ctx.fillText(`ينتهي في: ${d.expiresAt}${d.customerAddress ? '  |  العنوان: ' + d.customerAddress : ''}`, W - 36, y);

    // Items Table Header
    y += 28;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(36, y, W - 72, 36);
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('الصنف', W - 52, y + 24);
    ctx.textAlign = 'center';
    ctx.fillText('الكمية', 320, y + 24);
    ctx.fillText('السعر', 200, y + 24);
    ctx.textAlign = 'left';
    ctx.fillText('الإجمالي', 52, y + 24);
    y += 36;

    // Items Rows
    ctx.font = '15px Tahoma, Arial, sans-serif';
    d.items.forEach((it, idx) => {
      if (idx % 2 === 1) {
        ctx.fillStyle = '#fafafa';
        ctx.fillRect(36, y, W - 72, rowH);
      }
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'right';
      const nameTxt = String(it.product_name || 'منتج').slice(0, 42);
      ctx.fillText(`${idx + 1}. ${nameTxt}`, W - 52, y + 25);
      ctx.textAlign = 'center';
      ctx.fillText(String(Number(it.quantity || 0)), 320, y + 25);
      ctx.fillText(fmtNum(it.unit_price), 200, y + 25);
      ctx.textAlign = 'left';
      ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
      ctx.fillText(fmtNum(it.line_total || (Number(it.quantity || 0) * Number(it.unit_price || 0))), 52, y + 25);
      ctx.font = '15px Tahoma, Arial, sans-serif';
      y += rowH;
    });

    // Vouchers Section
    if (d.vouchers.length) {
      y += 16;
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('سندات العربون المدفوعة:', W - 36, y + 14);
      y += 26;
      d.vouchers.forEach(v => {
        ctx.fillStyle = '#f0fdf4';
        ctx.fillRect(36, y, W - 72, 30);
        ctx.fillStyle = '#166534';
        ctx.font = '14px Tahoma, Arial, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`${v.voucher_number || ''} — ${paymentMethodLabel(v)}`, W - 48, y + 20);
        ctx.textAlign = 'left';
        ctx.font = 'bold 14px Tahoma, Arial, sans-serif';
        ctx.fillText(fmtNum(v.amount), 48, y + 20);
        y += 34;
      });
    }

    // Totals Box
    y += 18;
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.fillRect(36, y, 360, 108);
    ctx.strokeRect(36, y, 360, 108);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = '16px Tahoma, Arial, sans-serif';
    ctx.fillText('إجمالي الحجز:', 380, y + 30);
    ctx.textAlign = 'left';
    ctx.font = 'bold 16px Tahoma, Arial, sans-serif';
    ctx.fillText(fmtNum(d.total), 54, y + 30);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#166534';
    ctx.font = '16px Tahoma, Arial, sans-serif';
    ctx.fillText('العربون المدفوع:', 380, y + 60);
    ctx.textAlign = 'left';
    ctx.font = 'bold 16px Tahoma, Arial, sans-serif';
    ctx.fillText(fmtNum(d.deposit), 54, y + 60);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 19px Tahoma, Arial, sans-serif';
    ctx.fillText('المتبقي عند التسليم:', 380, y + 94);
    ctx.textAlign = 'left';
    ctx.fillText(fmtNum(d.remaining), 54, y + 94);

    if (d.notes) {
      y += 126;
      ctx.fillStyle = '#78350f';
      ctx.font = '14px Tahoma, Arial, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`ملاحظات: ${String(d.notes).slice(0, 95)}`, W - 36, y + 18);
    }

    const link = document.createElement('a');
    link.download = `reservation-${String(d.number).replace(/[^A-Za-z0-9_-]/g, '_')}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  global.RsvReceiptEngine = {
    statusInfo,
    paymentMethodLabel,
    buildReceiptHtml,
    buildShareText,
    print: (rsv) => openPrintWindow(rsv, false),
    savePdf: (rsv) => openPrintWindow(rsv, true),
    exportPng,
    shareWhatsApp,
    shareTelegram
  };
})(window);

// ---------- State ----------
let store = null;
let currentDocId = null;
let currentFilter = 'all';
let saveDebounce = null;

const CURRENCY_SYMBOLS = { USD: '$', EUR: '€', GBP: '£', CAD: 'CA$', AUD: 'A$', JPY: '¥' };

function uid() { return Math.random().toString(36).slice(2, 10); }

function formatMoney(amount, currency = 'USD') {
  const sym = CURRENCY_SYMBOLS[currency] || '$';
  const n = Number.isFinite(amount) ? amount : 0;
  const isJPY = currency === 'JPY';
  return `${n < 0 ? '−' : ''}${sym}${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: isJPY ? 0 : 2,
    maximumFractionDigits: isJPY ? 0 : 2,
  })}`;
}

function blankDoc(type) {
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const number = type === 'invoice' ? store.nextInvoiceNumber++ : store.nextQuoteNumber++;
  return {
    id: uid(),
    type,
    number: String(number),
    date: today,
    dueDate: type === 'invoice' ? due : '',
    poNumber: '',
    from: businessAsText(),
    toClientId: '',
    to: '',
    items: [{ id: uid(), description: '', quantity: 1, rate: 0 }],
    discount: 0,
    discountMode: 'percent',
    tax: 0,
    taxMode: 'percent',
    shipping: 0,
    paid: 0,
    paidStatus: false,
    currency: 'GBP',
    notes: '',
    terms: type === 'invoice' ? 'Payment is due within 14 days.' : 'This quote is valid for 30 days.',
    logoDataUrl: store.business.logoDataUrl || '',
    updatedAt: Date.now(),
  };
}

function businessAsText() {
  const b = store.business;
  if (!b) return '';
  return [b.name, b.address, b.email, b.phone, b.website].filter(Boolean).join('\n');
}

function computeTotals(doc) {
  const subtotal = doc.items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.rate) || 0), 0);
  const discount = doc.discountMode === 'percent'
    ? subtotal * (Number(doc.discount) || 0) / 100
    : (Number(doc.discount) || 0);
  const taxableBase = subtotal - discount;
  const tax = doc.taxMode === 'percent'
    ? taxableBase * (Number(doc.tax) || 0) / 100
    : (Number(doc.tax) || 0);
  const shipping = Number(doc.shipping) || 0;
  const total = taxableBase + tax + shipping;
  const paid = Number(doc.paid) || 0;
  const due = total - paid;
  return { subtotal, discount, tax, shipping, total, paid, due };
}

const $ = (id) => document.getElementById(id);
function getCurrentDoc() { return store.documents.find((d) => d.id === currentDocId); }

// Safe DOM construction: parse trusted-template HTML into a DocumentFragment.
// All user-supplied values are passed through escapeHtml() before reaching here.
function replaceContent(el, htmlString) {
  const tpl = document.createElement('template');
  tpl.innerHTML = htmlString;
  el.replaceChildren(tpl.content);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- Render ----------
function render() {
  renderSidebar();
  renderEditor();
}

function renderSidebar() {
  const list = $('docList');
  const docs = [...store.documents]
    .filter((d) => currentFilter === 'all' ? true : d.type === currentFilter)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (!docs.length) {
    replaceContent(list, `<div style="padding: 24px 14px; color:#86868b; font-size:12px; text-align:center;">No documents yet.<br>Click "New Invoice" to start.</div>`);
    return;
  }

  const html = docs.map((d) => {
    const t = computeTotals(d);
    const toLine = (d.to || '').split('\n')[0] || '—';
    const dateStr = d.date ? new Date(d.date + 'T00:00:00').toLocaleDateString() : '';
    const paidChip = (d.type === 'invoice' && d.paidStatus) ? `<span class="paid-chip">PAID</span>` : '';
    return `
      <div class="doc-card ${d.id === currentDocId ? 'active' : ''}" data-id="${escapeHtml(d.id)}">
        <button class="doc-card-del" data-action="delete" title="Delete">✕</button>
        <div class="doc-card-top">
          <div class="doc-card-num">#${escapeHtml(d.number)}</div>
          <div class="doc-card-amt">${escapeHtml(formatMoney(t.total, d.currency))}</div>
        </div>
        <div class="doc-card-mid">${escapeHtml(toLine)}</div>
        <div class="doc-card-bottom">
          <span class="type-chip ${escapeHtml(d.type)}">${escapeHtml(d.type.toUpperCase())}</span>${paidChip}
          <span>${escapeHtml(dateStr)}</span>
        </div>
      </div>
    `;
  }).join('');
  replaceContent(list, html);

  list.querySelectorAll('.doc-card').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="delete"]')) return;
      currentDocId = el.dataset.id;
      render();
    });
    const delBtn = el.querySelector('[data-action="delete"]');
    if (delBtn) {
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = el.dataset.id;
        const target = store.documents.find((d) => d.id === id);
        if (!target) return;
        if (!confirm(`Delete ${target.type} #${target.number}?`)) return;
        store.documents = store.documents.filter((d) => d.id !== id);
        if (currentDocId === id) currentDocId = store.documents[0]?.id || null;
        markDirty();
        render();
      });
    }
  });
}

function renderEditor() {
  const doc = getCurrentDoc();
  if (!doc) {
    document.querySelector('.editor-shell').style.opacity = '0.4';
    document.querySelector('.editor-shell').style.pointerEvents = 'none';
    return;
  }
  document.querySelector('.editor-shell').style.opacity = '1';
  document.querySelector('.editor-shell').style.pointerEvents = 'auto';

  const isInvoice = doc.type === 'invoice';
  $('docTypePill').textContent = isInvoice ? 'Invoice' : 'Quote';
  $('docTypePill').classList.toggle('quote', !isInvoice);
  $('docTitle').textContent = isInvoice ? 'INVOICE' : 'QUOTE';
  $('docNumberLabel').textContent = `#${doc.number}`;
  $('dueLabel').textContent = isInvoice ? 'Balance Due' : 'Total';
  $('dueRow').style.display = isInvoice ? 'flex' : 'none';

  // Mark-Paid button: only visible for invoices, toggles label + colour.
  const paidBtn = $('markPaidBtn');
  if (isInvoice) {
    paidBtn.style.display = '';
    paidBtn.textContent = doc.paidStatus ? '✓ Paid' : 'Mark Paid';
    paidBtn.classList.toggle('is-paid', !!doc.paidStatus);
  } else {
    paidBtn.style.display = 'none';
  }

  $('docNumber').value = doc.number;
  $('docDate').value = doc.date;
  $('docDueDate').value = doc.dueDate;
  $('docPO').value = doc.poNumber;
  $('fromField').value = doc.from;
  $('toField').value = doc.to;
  $('notesField').value = doc.notes;
  $('termsField').value = doc.terms;
  $('discountVal').value = doc.discount;
  $('discountMode').value = doc.discountMode;
  $('taxVal').value = doc.tax;
  $('taxMode').value = doc.taxMode;
  $('shippingVal').value = doc.shipping;
  $('paidVal').value = doc.paid;
  $('currencySel').value = doc.currency;

  if (doc.logoDataUrl) {
    $('logoImg').src = doc.logoDataUrl;
    $('logoImg').style.display = 'block';
    $('logoPlaceholder').style.display = 'none';
    $('logoBox').classList.add('has-logo');
    $('removeLogoBtn').classList.remove('hidden');
  } else {
    $('logoImg').removeAttribute('src');
    $('logoImg').style.display = 'none';
    $('logoPlaceholder').style.display = 'block';
    $('logoBox').classList.remove('has-logo');
    $('removeLogoBtn').classList.add('hidden');
  }

  const picker = $('clientPicker');
  const optHtml = '<option value="">— pick saved client —</option>' +
    store.clients.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === doc.toClientId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
  replaceContent(picker, optHtml);

  renderItems();
  renderTotals();
}

function renderItems() {
  const doc = getCurrentDoc();
  const wrap = $('itemRows');
  const html = doc.items.map((it) => {
    const qty = Number(it.quantity) || 0;
    const rate = Number(it.rate) || 0;
    const amt = qty * rate;
    return `
      <div class="item-row" data-id="${escapeHtml(it.id)}">
        <textarea class="bare-textarea item-desc" rows="1" placeholder="Item or service">${escapeHtml(it.description)}</textarea>
        <input class="bare-input item-qty" type="number" step="0.01" value="${qty}" />
        <input class="bare-input item-rate" type="number" step="0.01" value="${rate}" />
        <div class="item-amount mono">${escapeHtml(formatMoney(amt, doc.currency))}</div>
        <button class="remove-row-btn" data-action="remove">✕</button>
      </div>
    `;
  }).join('');
  replaceContent(wrap, html);

  wrap.querySelectorAll('.item-row').forEach((row) => {
    const id = row.dataset.id;
    const item = doc.items.find((x) => x.id === id);
    row.querySelector('.item-desc').addEventListener('input', (e) => { item.description = e.target.value; markDirty(); });
    row.querySelector('.item-qty').addEventListener('input', (e) => {
      item.quantity = e.target.value;
      row.querySelector('.item-amount').textContent = formatMoney((Number(item.quantity) || 0) * (Number(item.rate) || 0), doc.currency);
      renderTotals(); markDirty();
    });
    row.querySelector('.item-rate').addEventListener('input', (e) => {
      item.rate = e.target.value;
      row.querySelector('.item-amount').textContent = formatMoney((Number(item.quantity) || 0) * (Number(item.rate) || 0), doc.currency);
      renderTotals(); markDirty();
    });
    row.querySelector('[data-action="remove"]').addEventListener('click', () => {
      doc.items = doc.items.filter((x) => x.id !== id);
      if (!doc.items.length) doc.items.push({ id: uid(), description: '', quantity: 1, rate: 0 });
      renderItems(); renderTotals(); markDirty();
    });
  });
}

function renderTotals() {
  const doc = getCurrentDoc();
  const t = computeTotals(doc);
  $('subtotalVal').textContent = formatMoney(t.subtotal, doc.currency);
  $('discountTotal').textContent = t.discount ? `−${formatMoney(t.discount, doc.currency)}` : formatMoney(0, doc.currency);
  $('taxTotal').textContent = formatMoney(t.tax, doc.currency);
  $('shippingTotal').textContent = formatMoney(t.shipping, doc.currency);
  $('grandTotal').textContent = formatMoney(t.total, doc.currency);
  $('paidTotal').textContent = formatMoney(t.paid, doc.currency);
  $('balanceDue').textContent = formatMoney(t.due, doc.currency);
}

function markDirty() {
  const doc = getCurrentDoc();
  if (doc) doc.updatedAt = Date.now();
  clearTimeout(saveDebounce);
  saveDebounce = setTimeout(async () => {
    await window.api.saveStore(store);
    const hint = $('savedHint');
    hint.textContent = '✓ Saved';
    hint.classList.add('show');
    setTimeout(() => hint.classList.remove('show'), 1200);
    renderSidebar();
  }, 350);
}

// ---------- Bindings ----------
function bindEditor() {
  const bind = (id, key) => {
    $(id).addEventListener('input', (e) => {
      const doc = getCurrentDoc();
      if (!doc) return;
      doc[key] = e.target.value;
      if (['discount', 'tax', 'shipping', 'paid'].includes(key)) renderTotals();
      markDirty();
    });
  };
  bind('docNumber', 'number');
  bind('docDate', 'date');
  bind('docDueDate', 'dueDate');
  bind('docPO', 'poNumber');
  bind('fromField', 'from');
  bind('toField', 'to');
  bind('notesField', 'notes');
  bind('termsField', 'terms');
  bind('discountVal', 'discount');
  bind('taxVal', 'tax');
  bind('shippingVal', 'shipping');
  bind('paidVal', 'paid');

  $('discountMode').addEventListener('change', (e) => { getCurrentDoc().discountMode = e.target.value; renderTotals(); markDirty(); });
  $('taxMode').addEventListener('change', (e) => { getCurrentDoc().taxMode = e.target.value; renderTotals(); markDirty(); });
  $('currencySel').addEventListener('change', (e) => { getCurrentDoc().currency = e.target.value; renderItems(); renderTotals(); markDirty(); });

  $('clientPicker').addEventListener('change', (e) => {
    const doc = getCurrentDoc();
    const client = store.clients.find((c) => c.id === e.target.value);
    if (client) {
      doc.toClientId = client.id;
      doc.to = [client.name, client.address, client.email].filter(Boolean).join('\n');
      $('toField').value = doc.to;
      markDirty();
    } else {
      doc.toClientId = '';
      markDirty();
    }
  });

  $('saveClientBtn').addEventListener('click', () => {
    const doc = getCurrentDoc();
    if (!doc.to.trim()) return;
    const lines = doc.to.split('\n').map((l) => l.trim()).filter(Boolean);
    const name = lines[0];
    const email = lines.find((l) => l.includes('@')) || '';
    const address = lines.slice(1).filter((l) => !l.includes('@')).join('\n');
    const client = { id: uid(), name, email, address };
    store.clients.push(client);
    doc.toClientId = client.id;
    markDirty();
    renderEditor();
    alert(`Saved "${name}" to clients.`);
  });

  $('addItemBtn').addEventListener('click', () => {
    getCurrentDoc().items.push({ id: uid(), description: '', quantity: 1, rate: 0 });
    renderItems(); renderTotals(); markDirty();
  });

  $('logoBox').addEventListener('click', async () => {
    const url = await window.api.pickImage();
    if (url) { getCurrentDoc().logoDataUrl = url; renderEditor(); markDirty(); }
  });
  $('removeLogoBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    getCurrentDoc().logoDataUrl = '';
    renderEditor(); markDirty();
  });
}

function bindShell() {
  $('newInvoiceBtn').addEventListener('click', () => createNewDoc('invoice'));
  $('newQuoteBtn').addEventListener('click', () => createNewDoc('quote'));
  document.querySelectorAll('.filter-pill').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
      el.classList.add('active');
      currentFilter = el.dataset.filter;
      renderSidebar();
    });
  });

  $('duplicateBtn').addEventListener('click', () => {
    const doc = getCurrentDoc();
    if (!doc) return;
    const copy = JSON.parse(JSON.stringify(doc));
    copy.id = uid();
    copy.number = String((doc.type === 'invoice' ? store.nextInvoiceNumber++ : store.nextQuoteNumber++));
    copy.updatedAt = Date.now();
    copy.items.forEach((it) => (it.id = uid()));
    store.documents.push(copy);
    currentDocId = copy.id;
    markDirty();
    render();
  });

  $('deleteBtn').addEventListener('click', () => {
    const doc = getCurrentDoc();
    if (!doc) return;
    if (!confirm(`Delete ${doc.type} #${doc.number}?`)) return;
    store.documents = store.documents.filter((d) => d.id !== doc.id);
    currentDocId = store.documents[0]?.id || null;
    markDirty();
    render();
  });

  $('exportBtn').addEventListener('click', exportPdf);
  $('settingsBtn').addEventListener('click', openSettings);

  $('markPaidBtn').addEventListener('click', () => {
    const doc = getCurrentDoc();
    if (!doc || doc.type !== 'invoice') return;
    doc.paidStatus = !doc.paidStatus;
    markDirty();
    renderEditor();
    renderSidebar();
  });

  window.api.onMenu('menu:new', (type) => createNewDoc(type));
  window.api.onMenu('menu:export-pdf', () => exportPdf());
}

function createNewDoc(type) {
  const doc = blankDoc(type);
  store.documents.push(doc);
  currentDocId = doc.id;
  markDirty();
  render();
}

function openSettings() {
  $('bizName').value = store.business.name || '';
  $('bizEmail').value = store.business.email || '';
  $('bizPhone').value = store.business.phone || '';
  $('bizWeb').value = store.business.website || '';
  $('bizAddress').value = store.business.address || '';
  renderClientsList();
  $('settingsModal').classList.remove('hidden');
}
function closeSettings() { $('settingsModal').classList.add('hidden'); }

function renderClientsList() {
  const wrap = $('clientsList');
  if (!store.clients.length) {
    replaceContent(wrap, '<div style="color:#86868b; font-size:12px;">No clients saved yet.</div>');
    return;
  }
  const html = store.clients.map((c) => `
    <div class="client-row">
      <span><strong>${escapeHtml(c.name)}</strong>${c.email ? ` · ${escapeHtml(c.email)}` : ''}</span>
      <button class="remove-client" data-id="${escapeHtml(c.id)}">Remove</button>
    </div>
  `).join('');
  replaceContent(wrap, html);
  wrap.querySelectorAll('.remove-client').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.clients = store.clients.filter((c) => c.id !== btn.dataset.id);
      renderClientsList();
      markDirty();
    });
  });
}

function bindSettings() {
  $('closeSettingsBtn').addEventListener('click', closeSettings);
  $('saveSettingsBtn').addEventListener('click', () => {
    store.business = {
      ...store.business,
      name: $('bizName').value,
      email: $('bizEmail').value,
      phone: $('bizPhone').value,
      website: $('bizWeb').value,
      address: $('bizAddress').value,
    };
    markDirty();
    closeSettings();
    const doc = getCurrentDoc();
    if (doc && !doc.from.trim()) {
      doc.from = businessAsText();
      $('fromField').value = doc.from;
      markDirty();
    }
  });
  $('addClientBtn').addEventListener('click', () => {
    const name = $('newClientName').value.trim();
    if (!name) return;
    store.clients.push({
      id: uid(),
      name,
      email: $('newClientEmail').value.trim(),
      address: $('newClientAddress').value.trim(),
    });
    $('newClientName').value = '';
    $('newClientEmail').value = '';
    $('newClientAddress').value = '';
    renderClientsList();
    markDirty();
    renderEditor();
  });
}

async function exportPdf() {
  const doc = getCurrentDoc();
  if (!doc) return;
  const html = buildPdfHtml(doc);
  const suggested = `${doc.type}-${doc.number}`.replace(/[^a-z0-9-]/gi, '_');
  const result = await window.api.exportPdf({ html, suggestedName: suggested });
  if (!result.ok && result.error) alert(`Could not export PDF: ${result.error}`);
}

function buildPdfHtml(doc) {
  const t = computeTotals(doc);
  const cur = doc.currency;
  const isInvoice = doc.type === 'invoice';
  const title = isInvoice ? 'INVOICE' : 'QUOTE';
  const dueLabel = isInvoice ? 'Balance Due' : 'Total';

  const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';

  const itemsHtml = doc.items.map((it) => `
    <tr>
      <td class="desc">${escapeHtml(it.description || '')}</td>
      <td class="num">${Number(it.quantity || 0)}</td>
      <td class="num">${escapeHtml(formatMoney(Number(it.rate) || 0, cur))}</td>
      <td class="num">${escapeHtml(formatMoney((Number(it.quantity) || 0) * (Number(it.rate) || 0), cur))}</td>
    </tr>
  `).join('');

  const nl2br = (s) => escapeHtml(s).replace(/\n/g, '<br>');

  return `<!DOCTYPE html>
<html><head>
<meta charset="UTF-8">
<title>${escapeHtml(title)} #${escapeHtml(doc.number)}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:wght@700&display=swap" rel="stylesheet">
<style>
@page { size: Letter; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: 'Inter', -apple-system, sans-serif;
  color: #1d1d1f;
  font-size: 11pt;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.page { padding: 0.6in 0.7in; }

.header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; margin-bottom: 36px; }
.logo { max-width: 240px; max-height: 140px; width: auto; height: auto; object-fit: contain; display: block; }
.title { font-family: 'Playfair Display', Georgia, serif; font-size: 36pt; font-weight: 700; margin: 0 0 8px; text-align: right; letter-spacing: -0.01em; }
.docnum { text-align: right; color: #4a4a4f; font-size: 11pt; }

.parties { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 22px; margin-bottom: 28px; }
.label { font-size: 8.5pt; font-weight: 600; letter-spacing: 0.08em; color: #86868b; text-transform: uppercase; margin-bottom: 5px; }
.party-body { line-height: 1.55; }
.meta-col { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; text-align: right; }
.meta-row { display: flex; justify-content: space-between; gap: 16px; width: 100%; max-width: 220px; }
.meta-row .label { margin: 0; }
.meta-row .value { font-size: 11pt; }

table { width: 100%; border-collapse: collapse; margin-bottom: 26px; }
thead th {
  background: #1d1d1f; color: #fff;
  font-size: 9pt; letter-spacing: 0.06em; text-transform: uppercase;
  padding: 11px 12px; text-align: left;
}
thead th.num { text-align: right; }
tbody td {
  padding: 12px;
  border-bottom: 1px solid #eee;
  vertical-align: top;
}
tbody td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tbody td.desc { white-space: pre-wrap; }

.bottom { display: grid; grid-template-columns: 1fr 320px; gap: 30px; }
.notes-col .label { margin-top: 8px; }
.notes-col p { line-height: 1.5; margin: 0 0 12px; white-space: pre-wrap; }

.totals-col .row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 11pt; }
.totals-col .grand {
  border-top: 1px solid #1d1d1f; border-bottom: 1px solid #1d1d1f;
  font-weight: 700; font-size: 12pt; padding: 9px 0; margin-top: 4px;
}
.totals-col .due { font-weight: 700; font-size: 13pt; padding-top: 10px; }
.totals-col .due.is-paid { color: #178a47; }
.totals-col .paid { color: #4a4a4f; }
.no-break { page-break-inside: avoid; }

/* PAID stamp: angled, semi-transparent, anchored relative to the page. */
.paid-stamp {
  position: fixed; top: 38%; right: 14%;
  transform: rotate(-18deg);
  border: 6px solid #178a47;
  color: #178a47;
  font-family: 'Playfair Display', Georgia, serif;
  font-weight: 700; font-size: 64pt;
  letter-spacing: 0.08em;
  padding: 4px 28px 8px;
  border-radius: 10px;
  opacity: 0.18;
  pointer-events: none;
}
</style>
</head>
<body>
<div class="page">
  ${isInvoice && doc.paidStatus ? `<div class="paid-stamp">PAID</div>` : ''}
  <div class="header">
    <div>${doc.logoDataUrl ? `<img class="logo" src="${escapeHtml(doc.logoDataUrl)}" alt="Logo">` : ''}</div>
    <div>
      <h1 class="title">${escapeHtml(title)}</h1>
      <div class="docnum">#${escapeHtml(doc.number)}</div>
    </div>
  </div>

  <div class="parties">
    <div>
      <div class="label">From</div>
      <div class="party-body">${nl2br(doc.from || '')}</div>
    </div>
    <div>
      <div class="label">Bill To</div>
      <div class="party-body">${nl2br(doc.to || '')}</div>
    </div>
    <div class="meta-col">
      <div class="meta-row"><span class="label">Date</span><span class="value">${escapeHtml(fmtDate(doc.date))}</span></div>
      ${isInvoice && doc.dueDate ? `<div class="meta-row"><span class="label">Due</span><span class="value">${escapeHtml(fmtDate(doc.dueDate))}</span></div>` : ''}
      ${doc.poNumber ? `<div class="meta-row"><span class="label">PO #</span><span class="value">${escapeHtml(doc.poNumber)}</span></div>` : ''}
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:55%">Description</th>
        <th class="num" style="width:10%">Qty</th>
        <th class="num" style="width:17%">Rate</th>
        <th class="num" style="width:18%">Amount</th>
      </tr>
    </thead>
    <tbody>${itemsHtml}</tbody>
  </table>

  <div class="bottom no-break">
    <div class="notes-col">
      ${doc.notes ? `<div class="label">Notes</div><p>${nl2br(doc.notes)}</p>` : ''}
      ${doc.terms ? `<div class="label">Terms</div><p>${nl2br(doc.terms)}</p>` : ''}
    </div>
    <div class="totals-col">
      <div class="row"><span>Subtotal</span><span>${escapeHtml(formatMoney(t.subtotal, cur))}</span></div>
      ${t.discount ? `<div class="row"><span>Discount${doc.discountMode === 'percent' ? ` (${Number(doc.discount)}%)` : ''}</span><span>−${escapeHtml(formatMoney(t.discount, cur))}</span></div>` : ''}
      ${t.tax ? `<div class="row"><span>Tax${doc.taxMode === 'percent' ? ` (${Number(doc.tax)}%)` : ''}</span><span>${escapeHtml(formatMoney(t.tax, cur))}</span></div>` : ''}
      ${t.shipping ? `<div class="row"><span>Shipping</span><span>${escapeHtml(formatMoney(t.shipping, cur))}</span></div>` : ''}
      <div class="row grand"><span>Total</span><span>${escapeHtml(formatMoney(t.total, cur))}</span></div>
      ${isInvoice && t.paid ? `<div class="row paid"><span>Amount Paid</span><span>${escapeHtml(formatMoney(t.paid, cur))}</span></div>` : ''}
      <div class="row due${isInvoice && doc.paidStatus ? ' is-paid' : ''}">
        <span>${escapeHtml(dueLabel)}</span>
        <span>${isInvoice && doc.paidStatus ? 'PAID' : escapeHtml(formatMoney(isInvoice ? t.due : t.total, cur))}</span>
      </div>
    </div>
  </div>
</div>
</body></html>`;
}

(async function init() {
  store = await window.api.loadStore();
  if (store.documents.length) {
    currentDocId = [...store.documents].sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
  } else {
    const doc = blankDoc('invoice');
    store.documents.push(doc);
    currentDocId = doc.id;
    await window.api.saveStore(store);
  }
  bindShell();
  bindEditor();
  bindSettings();
  render();
})();

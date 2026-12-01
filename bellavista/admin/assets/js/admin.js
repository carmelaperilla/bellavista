/* Bella Vista Admin Portal - front-end logic */
(() => {
  'use strict';

  /* ---------------------------------------------------------
     Helpers
  --------------------------------------------------------- */
  const csrf = document.querySelector('meta[name="csrf"]').content;
  const IS_SUPER = document.body.dataset.role === 'super_admin';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const num = (v) => Number(v) || 0;
  const peso = (n) =>
    '₱' + num(n).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const iso = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
  const todayISO = () => iso(new Date());
  const addDays = (s, n) => {
    const d = new Date(s + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return iso(d);
  };
  const fmt = (s) =>
    s
      ? new Date(s + 'T00:00:00').toLocaleDateString('en-PH', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : '—';
  const fmtShort = (s) =>
    new Date(s + 'T00:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
  const fmtDateTime = (s) =>
    s
      ? new Date(s.replace(' ', 'T')).toLocaleString('en-PH', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
      : '';
  const ref = (id) => String(id);
  const roomTag = (r) =>
    r.room_no ? (r.room_name === 'Event Hall' ? 'Hall' : 'Room ' + r.room_no) + (r.floor ? ' · Floor ' + r.floor : '') : '';

  const LABEL = {
    pending: 'Pending',
    approved: 'Approved',
    checked_in: 'Checked in',
    completed: 'Completed',
    cancelled: 'Cancelled',
    no_show: 'No-show',
  };
  const badge = (s) => `<span class="badge ${esc(s)}">${esc(LABEL[s] || s)}</span>`;
  const hourLabel = (h) => {
    const n = typeof h === 'number' ? h : parseInt(String(h).slice(0, 2), 10);
    return (n % 12 || 12) + ':00 ' + (n < 12 ? 'AM' : 'PM');
  };
  const empty = (t) => `<p class="empty">${t}</p>`;

  let META = { units: [], event_types: [], methods: ['Cash at desk'], hall: {}, dp_pct: 50, rs_kinds: {} };
  const unitOf = (code) => META.units.find((u) => u.code === code) || {};
  const RC = { Amethyst: "Room A", Emerald: "Room B", Sapphire: "Room C", Diamond: "FR1", Ruby: "FR2", Opal: "FR3" };
  const uName = (u) => (RC[u] ? `${u} (${RC[u]})` : u);   // "Amethyst (Room A)" for display

  async function api(action, params = {}, body = null) {
    const qs = new URLSearchParams({ action, ...params });
    const init = body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify(body),
        }
      : {};
    const res = await fetch('api.php?' + qs, init);
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      /* not JSON */
    }
    if (res.status === 401) {
      location.href = 'login.php';
      throw new Error('Your session expired.');
    }
    if (!res.ok) throw new Error((data && data.error) || 'Something went wrong. Please try again.');
    return data;
  }

  let toastTimer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      t.hidden = true;
    }, 3600);
  }
  const fail = (e) => toast(e.message || 'Something went wrong.', true);

  // Queue panels (payments to verify, deposits held, refunds due ...) stay hidden while empty and "pop" (appear with a short
  // highlight) when something new arrives. The first load after opening the page does not flash.
  const popSeen = {};
  function popPanel(sel, n) {
    const p = $(sel);
    if (!p) return;
    const was = popSeen[sel];
    p.hidden = !n;
    if (n && was !== undefined && n > was) {
      p.classList.remove('flash');
      void p.offsetWidth;
      p.classList.add('flash');
      setTimeout(() => p.classList.remove('flash'), 2400);
    }
    popSeen[sel] = n;
  }

  /* ---------------------------------------------------------
     Dialog (one reusable modal)
  --------------------------------------------------------- */
  const dlg = $('#dlg');
  const dlgBody = $('#dlgBody');
  const openDlg = (html) => {
    dlgBody.innerHTML = html;
    if (!dlg.open) dlg.showModal();
  };
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
  // A click anywhere on a date box opens the calendar (not only on the tiny icon)
  dlg.addEventListener('click', (e) => {
    const i = e.target.closest && e.target.closest('input[type="date"]');
    if (!i || !i.showPicker) return;
    try {
      i.showPicker();
    } catch (_) {
      /* already open, or not supported: the browser's own behaviour stays */
    }
  });
  const dlgHead = (eyebrow, title, extra = '') =>
    `<div class="dlg-head">
      <div>
        <small>${esc(eyebrow)}</small>
        <h2>${esc(title)}</h2>
      </div>
      ${extra}
      <button type="button" class="x" data-close aria-label="Close">×</button>
    </div>`;
/* "Are you sure?" card: a small dialog of its own (sits on top of any open dialog), replaces the browser confirm box */
  const askCard = (o) =>
    new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'ask-card';
      d.innerHTML = `<div class="ask-ico ${o.danger === false ? '' : 'bad'}" aria-hidden="true">${o.danger === false ? '?' : '!'}</div>
        <h2>${esc(o.title || 'Are you sure?')}</h2>
        <p>${o.html ? o.message : esc(o.message || '')}</p>
        ${o.note ? `<div class="note ${o.noteKind || 'warn'}">${o.note}</div>` : ''}
        <div class="ask-btns"><button type="button" class="btn" data-no>${esc(o.no || 'Keep it')}</button><button type="button" class="btn ${o.danger === false ? 'primary' : 'danger'}" data-yes>${esc(o.yes || 'Yes')}</button></div>`;
      let answer = false;
      d.addEventListener('close', () => {
        d.remove();
        resolve(answer);
      });
      d.addEventListener('click', (e) => {
        if (e.target === d) d.close();
      });
      d.querySelector('[data-no]').onclick = () => d.close();
      d.querySelector('[data-yes]').onclick = () => {
        answer = true;
        d.close();
      };
      document.body.appendChild(d);
      d.showModal();
      d.querySelector('[data-no]').focus();
    });
  const methodSelect = () =>
    `<label>Payment method<select name="method">${META.methods.map((m) => `<option>${esc(m)}</option>`).join('')}</select></label>`;
  const formError = '<div class="form-error" role="alert" hidden></div>';

  /* ---------------------------------------------------------
     Tabs
  --------------------------------------------------------- */
  const TABS = ['overview', 'reservations', 'availability', 'housekeeping', 'guests', 'service', 'chat'].concat(
    IS_SUPER ? ['reports', 'manage'] : [],
  );
  const LIVE_TABS = ['overview', 'reservations', 'availability', 'housekeeping', 'service'];
  const loaders = {
    overview: loadOverview,
    reservations: loadReservations,
    availability: loadAvailability,
    housekeeping: loadHousekeeping,
    guests: loadGuests,
    service: loadService,
    chat: loadChat,
    reports: loadReport,
    manage: loadManage,
  };
  let current = 'overview';

  const load = (tab) => Promise.resolve(loaders[tab] && loaders[tab]()).catch(fail);

  function show(tab) {
    if (!TABS.includes(tab)) tab = 'overview';
    current = tab;
    $$('.tab').forEach((s) => {
      s.hidden = s.id !== 'tab-' + tab;
    });
    $$('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
    load(tab);
  }
  window.addEventListener('hashchange', () => {
    show(location.hash.slice(1));
    window.scrollTo({ top: 0 });
  });

  /* ---------------------------------------------------------
     Overview
  --------------------------------------------------------- */
  const item = (r) =>
    `<button type="button" class="item" data-open="${esc(r.id)}">
      <span>
        <b>${esc(r.guest_name)}</b>
        <small>
          ${esc(r.room_name)}${r.room_no && r.room_name !== 'Event Hall' ? ' · ' + esc(r.room_no) : ''} · ${fmtShort(r.check_in)} → ${fmtShort(r.check_out)}
          · ${r.guests} guest${r.guests > 1 ? 's' : ''}
        </small>
      </span>
      ${badge(r.status)}
    </button>`;

  // Rooms booked together by one guest show as ONE line (click it to pick a room); a single room stays a normal line.
  const GROUPS = {};
  const guestKey = (r) => r.booking_id || `${r.guest_name}|${r.created_at}`;
  const groupItem = (rows, key) => {
    const statuses = [...new Set(rows.map((r) => r.status))];
    const rooms = rows.map((r) => (r.room_no && r.room_name !== 'Event Hall' ? r.room_no : r.room_name)).join(', ');
    const guests = rows.reduce((t, r) => t + (Number(r.guests) || 0), 0);
    const f = rows[0];
    return `<button type="button" class="item" data-group="${esc(key)}">
      <span>
        <b>${esc(f.guest_name)}</b>
        <small>${rows.length} rooms · ${esc(rooms)} · ${fmtShort(f.check_in)} → ${fmtShort(f.check_out)} · ${guests} guest${guests > 1 ? 's' : ''}</small>
      </span>
      <span class="grp-badges">${statuses.map(badge).join('')}<i class="grp-go" aria-hidden="true">›</i></span>
    </button>`;
  };
  const groupedItems = (list) => {
    const map = new Map();
    list.forEach((r) => {
      const k = guestKey(r);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    });
    return [...map.values()]
      .map((rows) => {
        if (rows.length === 1) return item(rows[0]);
        GROUPS[rows[0].id] = rows;
        return groupItem(rows, rows[0].id);
      })
      .join('');
  };
  const showGroup = (key) => {
    const rows = GROUPS[key];
    if (!rows) return;
    openDlg(`<div class="dlg-head">
        <div><small>${rows.length} rooms booked together</small><h2>${esc(rows[0].guest_name)}</h2></div>
        <button type="button" class="x" data-close aria-label="Close">×</button>
      </div>
      <div class="dlg-body">
        <p class="hint">Choose a room to view and manage it.</p>
        <div class="list">${rows.map(item).join('')}</div>
      </div>
      <div class="dlg-foot"><button type="button" class="btn" data-close>Close</button></div>`);
  };

  async function loadOverview() {
    loadSmart(); // the Find My Room form lives on the Overview tab (set up once)
    const d = await api('overview');
    const cards = [
      ['Pending requests', d.pending, 'Awaiting approval', 'pending'],
      ['Check-ins today', d.arrivals.length, 'From 2:00 PM', 'arrivals'],
      ['Check-outs today', d.departures.length, 'By 12:00 NN', 'departures'],
      ['Occupied now', `${d.occupied} / ${d.total_rooms}`, 'Rooms & Event Hall', 'occupied'],
      ['Room service', d.rs_open, 'Open requests', 'service'],
      ['Total reservations', d.total_reservations, `${d.upcoming} upcoming arrivals`, 'reservations'],
      ['Security deposits held', peso(d.deposits_held), `${(d.deposits_list || []).length} to return`, 'deposits'],
      ['Refunds still due', peso((d.refunds_list || []).reduce((s, r) => s + num(r.paid), 0)), `${(d.refunds_list || []).length} to refund`, 'refunds'],
    ];
    $('#rsDot').hidden = !d.rs_open;
    if (IS_SUPER) cards.push(['Collected today', peso(d.today_collected), 'Net of refunds', 'reports'], ['Collected this month', peso(d.month_collected), 'Net of refunds', 'reports']);
    $('#stats').innerHTML = cards
      .map(
        ([l, v, h, go]) =>
          `<button type="button" class="stat link" data-go="${go}" title="Open ${esc(l)}"><small>${l}</small><b>${esc(v)}</b><span>${h} <i>→</i></span></button>`,
      )
      .join('');
    popPanel('#claimsPanel', d.claims.length);
    $('#claimsN').textContent = d.claims.length;
    $('#listClaims').innerHTML = d.claims
      .map(
        (c) => `<div class="claim">
          <div>
            <b>${esc(c.guest)}</b> · <b>${peso(c.amount)}</b> via ${esc(c.method)}${c.balance ? ' <span class="tag">Room service / balance</span>' : ''}
            ${c.cancelled && c.cancelled.length ? `<small class="owed">⚠ ${c.cancelled.map(esc).join(', ')} was cancelled. If the money really arrived, confirm it: it is recorded and marked for refund.</small>` : ''}
            <small>Ref <b class="refno">${esc(c.reference)}</b> · ${c.ids.map((i) => `<a href="#" data-open="${esc(i)}">${esc(i)}</a>`).join(', ')} · ${fmtDateTime(c.created_at)}${c.phone ? ' · ' + esc(c.phone) : ''}</small>
          </div>
          <div class="acts">
            <button type="button" class="btn sm primary" data-claim="confirm" data-id="${c.id}">Confirm payment</button>
            <button type="button" class="btn sm danger" data-claim="reject" data-id="${c.id}">Not received</button>
          </div>
        </div>`,
      )
      .join('');
    const held = d.deposits_list || [];
    $('#depHeldN').textContent = held.length || '';
    popPanel('#depHeldPanel', held.length);
    const HELD_WHY = { cancelled: 'Cancelled: return it now', no_show: 'No-show: return it now', checked_in: 'Staying', approved: 'Paid early, not arrived yet' };
    $('#listDepHeld').innerHTML = held.length
      ? held
          .map(
            (r) => `<div class="claim">
          <div>
            <b>${esc(r.guest_name)}</b> · <b>${peso(r.deposit_amount)}</b> held · <a href="#" data-open="${esc(r.id)}">${esc(r.id)}</a> · ${esc(r.room_name)}
            <small class="${['cancelled', 'no_show'].includes(r.status) ? 'owed' : ''}">${esc(HELD_WHY[r.status] || r.status)} · check-out ${esc(r.check_out)}</small>
            <small>${depToHtml(r, true)}</small>
          </div>
          <div class="acts">
            <button type="button" class="btn sm primary" data-depret="${esc(r.id)}">Return deposit</button>
          </div>
        </div>`,
          )
          .join('')
      : '<p class="hint">No security deposit is being held right now.</p>';
    const dues = d.refunds_list || [];
    $('#refundDueN').textContent = dues.length || '';
    popPanel('#refundDuePanel', dues.length);
    $('#listRefundDue').innerHTML = dues.length
      ? dues
          .map(
            (r) => `<div class="claim">
          <div>
            <b>${esc(r.guest_name)}</b> · <b>${peso(r.paid)}</b> to refund · <a href="#" data-open="${esc(r.id)}">${esc(r.id)}</a> · ${esc(r.room_name)}
            <small>Cancelled${r.cancelled_at ? ' ' + fmtDateTime(r.cancelled_at) : ''} · check-in ${esc(r.check_in)}</small>
            <small>${refundToHtml(r, true)}</small>
          </div>
          <div class="acts">
            <button type="button" class="btn sm primary" data-refundret="${esc(r.id)}">Record refund</button>
          </div>
        </div>`,
          )
          .join('')
      : '<p class="hint">No refund is waiting to be returned right now.</p>';
    const dcl =d.dep_claims || [];
    popPanel('#depClaimsPanel', dcl.length);
    $('#depClaimsN').textContent = dcl.length;
    $('#listDepClaims').innerHTML = dcl
      .map(
        (c) => `<div class="claim">
          <div>
            <b>${esc(c.guest)}</b> · <b>${peso(c.amount)}</b> security deposit${c.ids.length > 1 ? ` for ${c.ids.length} rooms` : ''} via ${esc(c.method)}
            ${c.closed ? `<small class="owed">⚠ ${c.ids.length > 1 ? 'One of these rooms is' : esc(c.reservation_id) + ' is'} ${esc(String(c.res_status).toLowerCase())}. If the money really arrived, confirm it: it is recorded as a held deposit that you then return to the guest.</small>` : ''}
            <small>Ref <b class="refno">${esc(c.reference)}</b> · ${c.ids.map((i) => `<a href="#" data-open="${esc(i)}">${esc(i)}</a>`).join(', ')} · ${fmtDateTime(c.created_at)}${c.phone ? ' · ' + esc(c.phone) : ''}</small>
          </div>
          <div class="acts">
            <button type="button" class="btn sm primary" data-dclaim="confirm" data-id="${c.id}">Confirm deposit</button>
            <button type="button" class="btn sm danger" data-dclaim="reject" data-id="${c.id}">Not received</button>
          </div>
        </div>`,
      )
      .join('');
    const dcs = d.date_requests || [];
    popPanel('#dcPanel', dcs.length);
    $('#dcN').textContent = dcs.length;
    $('#listDc').innerHTML = dcs
      .map(
        (c) => `<div class="claim">
          <div>
            <b>${esc(c.guest)}</b> · <a href="#" data-open="${esc(c.reservation_id)}">${esc(c.reservation_id)}</a> · ${esc(c.unit)}
            <small>Now ${esc(c.check_in)}${' → ' + esc(c.check_out)} (${esc(c.pax)} guests) <b>→ wants</b> ${esc(c.new_in)}${c.new_out ? ' → ' + esc(c.new_out) : ''} (${esc(c.new_pax)} guests) · ${fmtDateTime(c.created_at)}</small>
          </div>
          <div class="acts">
            <button type="button" class="btn sm primary" data-dc="approve" data-id="${c.id}">Approve</button>
            <button type="button" class="btn sm danger" data-dc="reject" data-id="${c.id}">Reject</button>
          </div>
        </div>`,
      )
      .join('');
    $('#listPending').innerHTML = d.pending_list.length
      ? groupedItems(d.pending_list)
      : empty('No pending requests. All caught up.');
    // Guests already checked in move to their own section; Arriving is only for guests who have not come yet
    const arriving = d.arrivals.filter((r) => r.status !== 'checked_in');
    const checkedIn = d.arrivals.filter((r) => r.status === 'checked_in');
    $('#listIn').innerHTML = arriving.length ? groupedItems(arriving) : empty('No one else is arriving today.');
    $('#listChecked').innerHTML = checkedIn.length ? groupedItems(checkedIn) : empty('No check-ins yet today.');
    $('#listOut').innerHTML = d.departures.length
      ? groupedItems(d.departures)
      : empty('No departures today.');
  }

  $('#listDc') &&
    $('#listDc').addEventListener('click', async (e) => {
      if (e.target.closest('a[data-open]')) e.preventDefault();
      const b = e.target.closest('[data-dc]');
      if (!b) return;
      e.stopPropagation();
      try {
        if (b.dataset.dc === 'approve') {
          b.disabled = true;
          await api('dc_approve', {}, { id: Number(b.dataset.id) });
          toast('New dates applied.');
        } else {
          const note = prompt('Tell the guest why (optional).', 'Sorry, we cannot move your booking to those dates.');
          if (note === null) return;
          await api('dc_reject', {}, { id: Number(b.dataset.id), note });
          toast('Guest notified');
        }
        loadOverview().catch(fail);
      } catch (ex) {
        fail(ex);
        loadOverview().catch(fail);
      }
    });

  $('#listClaims') &&
    $('#listClaims').addEventListener('click', async (e) => {
      if (e.target.closest('a[data-open]')) e.preventDefault();   // the page-wide handler opens the reservation
      const b = e.target.closest('[data-claim]');
      if (!b) return;
      e.stopPropagation();
      try {
        if (b.dataset.claim === 'confirm') {
          b.disabled = true;
          await api('claim_confirm', {}, { id: Number(b.dataset.id) });
          toast('Payment confirmed. Booking approved.');
        } else {
          const note = prompt('Tell the guest why (optional). They can submit the reference again.', 'We could not find this payment. Please check the reference number.');
          if (note === null) return;
          await api('claim_reject', {}, { id: Number(b.dataset.id), note });
          toast('Guest notified');
        }
        loadOverview().catch(fail);
      } catch (ex) {
        fail(ex);
        loadOverview().catch(fail);
      }
    });

  $('#listDepHeld') &&
    $('#listDepHeld').addEventListener('click', async (e) => {
      if (e.target.closest('a[data-open]')) e.preventDefault();
      const b = e.target.closest('[data-depret]');
      if (!b) return;
      e.stopPropagation();
      try {
        showDeposit(b.dataset.depret, await api('reservation', { id: b.dataset.depret }), false);
      } catch (ex) {
        fail(ex);
      }
    });

  $('#listRefundDue') &&
    $('#listRefundDue').addEventListener('click', async (e) => {
      if (e.target.closest('a[data-open]')) e.preventDefault();
      const b = e.target.closest('[data-refundret]');
      if (!b) return;
      e.stopPropagation();
      try {
        showRefund(b.dataset.refundret, await api('reservation', { id: b.dataset.refundret }));
      } catch (ex) {
        fail(ex);
      }
    });

  $('#listDepClaims') &&
    $('#listDepClaims').addEventListener('click', async (e) => {
      if (e.target.closest('a[data-open]')) e.preventDefault();
      const b = e.target.closest('[data-dclaim]');
      if (!b) return;
      e.stopPropagation();
      try {
        if (b.dataset.dclaim === 'confirm') {
          b.disabled = true;
          await api('dep_claim_confirm', {}, { id: Number(b.dataset.id) });
          toast('Security deposit recorded as received.');
        } else {
          const note = prompt('Tell the guest why (optional). They can submit the reference again.', 'We could not find this payment. Please check the reference number.');
          if (note === null) return;
          await api('dep_claim_reject', {}, { id: Number(b.dataset.id), note });
          toast('Guest notified');
        }
        loadOverview().catch(fail);
      } catch (ex) {
        fail(ex);
        loadOverview().catch(fail);
      }
    });

  /* ---------------------------------------------------------
     Reservations
  --------------------------------------------------------- */
  function quickAction(r) {
    const b = (act, text, cls) =>
      `<button type="button" class="btn sm ${cls}"
        data-act="${act}"
        data-id="${esc(r.id)}"
        data-due="${num(r.rs_due)}"
        data-balance="${num(r.total) + num(r.rs_due) - num(r.paid)}">${text}</button>`;
    if (r.status === 'pending') return b('approve', 'Approve', 'primary');
    if (r.status === 'approved') return b('checkin', 'Check in', 'primary');
    if (r.status === 'checked_in') return b('complete', 'Complete', 'primary');
    return '';
  }

  let resWhen = '';
  async function loadReservations() {
    const status = ($('#resChips .chip.on[data-status]') || {}).dataset?.status || '';
    const tag = $('#resWhen');
    tag.hidden = !resWhen;
    tag.textContent = resWhen === 'arrivals' ? "Today's check-ins ✕" : resWhen === 'departures' ? "Today's check-outs ✕" : '';
    const rows = await api('reservations', { status, when: resWhen, q: $('#resSearch').value.trim() });
    $('#resBody').innerHTML = rows.length
      ? rows
          .map((r) => {
            const bal = num(r.total) + num(r.rs_due) - num(r.paid);
            const balCell =
              r.status === 'cancelled' || r.status === 'no_show'
                ? '—'
                : bal > 0
                  ? `<span class="owed">${peso(bal)}</span>`
                  : peso(0);
            return `<tr>
        <td><b>${ref(r.id)}</b><small>${r.source === 'online' ? 'Online' : 'Walk-in'}</small></td>
        <td>${esc(r.guest_name)}<small>${esc(r.phone || r.email || '')}</small></td>
        <td>${esc(r.room_name)}<small>${esc(roomTag(r) || r.room_type)}</small></td>
        <td>${fmtShort(r.check_in)} → ${fmtShort(r.check_out)}<small>${r.event_type ? esc(r.event_type) : r.nights + ' night' + (r.nights > 1 ? 's' : '')}</small></td>
        <td>${r.guests}</td>
        <td class="r">${peso(r.total)}</td>
        <td class="r">${peso(r.paid)}</td>
        <td class="r">${balCell}</td>
        <td>${depCell(r)}</td>
        <td>${badge(r.status)}</td>
        <td class="acts">${quickAction(r)}<button type="button" class="btn sm" data-open="${esc(r.id)}">Manage</button></td>
      </tr>`;
          })
          .join('')
      : `<tr><td colspan="11">${empty('No reservations match your filters.')}</td></tr>`;
  }

  let searchTimer;
  $('#resSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => load('reservations'), 250);
  });
  $('#resChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.id === 'resWhen') resWhen = '';
    else {
      $$('#resChips .chip[data-status]').forEach((c) => c.classList.toggle('on', c === chip));
      resWhen = '';
    }
    load('reservations');
  });
  $('#btnNew').addEventListener('click', () => showNew({}));

  /* ---------- reservation details ---------- */
  async function showDetails(id) {
    const r = await api('reservation', { id });
    const total = num(r.total);
    const paid = num(r.paid);
    const rsDue = num(r.rs_due);
    const bal = Math.round((total + rsDue - paid) * 100) / 100;   // room + room service - payments

    const rows = [
      `<tr>
        <td>${
          `${esc(r.room_name)} rate × ${r.nights} night${r.nights > 1 ? 's' : ''}`
        }</td>
        <td>${peso(r.base_amount)}</td>
      </tr>`,
    ];
    if (num(r.extra_fee) > 0)
      rows.push(
        `<tr>
          <td>Additional guest fee (${r.extra_persons} × ${peso(r.extra_person_fee)})</td>
          <td>${peso(r.extra_fee)}</td>
        </tr>`,
      );
    rows.push(`<tr class="tot"><td>Total reservation cost</td><td>${peso(total)}</td></tr>`);
    if (rsDue > 0) rows.push(`<tr><td>Room-service charges</td><td>${peso(rsDue)}</td></tr>`);
    rows.push(`<tr><td>Payments received (net)</td><td>${peso(paid)}</td></tr>`);
    if (r.status !== 'cancelled' && r.status !== 'no_show')
      rows.push(
        `<tr class="due ${bal <= 0 ? 'clear' : ''}">
          <td>${
            bal <= 0
              ? 'Fully paid'
              : r.status === 'checked_in'
                ? rsDue > 0
                  ? 'Room-service balance (due before check-out)'
                  : 'Remaining balance (due before check-out)'
                : r.status === 'completed'
                  ? 'Unpaid balance'
                  : 'Remaining room balance (due at check-in)'
          }</td>
          <td>${peso(Math.max(0, bal))}</td>
        </tr>`,
      );

    const pays = r.payments.length
      ? `<ul class="pay-list">${r.payments
          .map((p) => {
            const typeLabel =
              { downpayment: 'Downpayment', balance: 'Balance payment', refund: 'Refund' }[
                p.type
              ] || p.type;
            return `<li>
              <span>${esc(typeLabel)}<br>
                <small>${fmtDateTime(p.paid_at)}${p.staff ? ' · ' + esc(p.staff) : ''}</small>
              </span>
              <b>${peso(p.amount)}<br>
                <a class="rcpt-link" href="receipt.php?id=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Receipt</a>
              </b>
            </li>`;
          })
          .join('')}</ul>`
      : '<p class="hint">No payments recorded yet.</p>';

    let depBlock = '';
    if (num(r.deposit_amount) > 0 && depShown(r)) {
      const dAmt = num(r.deposit_amount), dKept = num(r.deposit_deducted), ds = r.deposit_status;
      const stText = ds === 'None' ? (num(r.dep_wait) ? '<span class="owed">Guest says they paid online: verify it in Overview &gt; Security deposits to verify</span>' : '<span class="owed">Not collected yet</span>') : ds === 'Held' ? 'Held by the hotel' : esc(ds);
      const hist = (r.deposits || []).length
        ? `<ul class="pay-list">${r.deposits.map((x) => `<li><span>${esc(DEP_KIND[x.kind] || x.kind)}<br><small>${fmtDateTime(x.created_at)}${x.method ? ' · ' + esc(x.method) : ''}${x.staff ? ' · ' + esc(x.staff) : ''}${x.note ? ' · ' + esc(x.note) : ''}</small></span><b>${peso(x.amount)}</b></li>`).join('')}</ul>`
        : '';
      depBlock = `<label>Security deposit <small>(refundable, not part of the total)</small></label>
        <table class="ledger">
          <tr><td>Deposit amount</td><td>${peso(dAmt)}</td></tr>
          <tr class="${ds === 'None' ? 'due' : 'due clear'}"><td>Status</td><td>${stText}</td></tr>
          ${['Refunded', 'Partly refunded', 'Forfeited'].includes(ds) ? `<tr><td>Returned to guest</td><td>${peso(dAmt - dKept)}</td></tr>${dKept > 0 ? `<tr><td>Kept for damage / loss</td><td>${peso(dKept)}</td></tr>` : ''}` : ''}
        </table>${hist}`;
    }
    const refundBlock = r.refund_status === 'Refund due' ? refundToHtml(r) : r.deposit_status === 'Held' ? depToHtml(r) : '';
    let extra = '';
    if (r.status === 'cancelled') {
      extra =
        r.refundable === null || r.refundable === undefined
          ? ''
          : Number(r.refundable) === 1
            ? `<div class="note ok">Cancelled 3 or more days before check-in, so it was eligible for a refund.</div>`
            : `<div class="note warn">Cancelled less than 3 days before check-in. Under the cancellation policy this is non-refundable.</div>`;
      if (r.refund_status === 'Refund due')
        extra += `<div class="note warn">Refund of ${peso(paid)} is due to the guest. Record it once it has been handed back.</div>`;
      if (r.refund_status === 'Refunded') extra += `<div class="note ok">The refund has been recorded.</div>`;
      if (r.cancel_reason) extra += `<p class="hint">Reason: ${esc(r.cancel_reason)}</p>`;
    } else if (r.status === 'pending') {
      extra = `<div class="note">A downpayment is required to secure and confirm this booking.</div>`;
    }
    if (r.status === 'no_show')
      extra = `<div class="note warn">The guest did not arrive. ${paid > 0 ? 'The ' + peso(paid) + ' downpayment is kept (non-refundable).' : 'No payment was made.'} The room was released.</div>`;
    if (num(r.rs_due) > 0 && ['approved', 'checked_in', 'completed'].includes(r.status))
      extra += `<div class="note">Room-service charges of ${peso(r.rs_due)} are on this guest's bill. They must be paid before check-out; the stay cannot be completed until then.</div>`;
    if (num(r.deposit_amount) > 0 && ['approved', 'checked_in', 'completed'].includes(r.status)) {
      const ds = r.deposit_status;
      extra += ds === 'Held'
        ? `<div class="note ok">Security deposit of ${peso(r.deposit_amount)} is being held. At check-out, refund it or deduct any damage or loss.</div>`
        : ds === 'None'
          ? `<div class="note">A refundable security deposit of ${peso(r.deposit_amount)} is collected at check-in, separate from the room total.</div>`
          : `<div class="note ok">Security deposit ${esc(ds.toLowerCase())}: ${peso(num(r.deposit_amount) - num(r.deposit_deducted))} returned${num(r.deposit_deducted) > 0 ? ', ' + peso(r.deposit_deducted) + ' kept' + (r.deposit_note ? ' (' + esc(r.deposit_note) + ')' : '') : ''}.</div>`;
    }
    if (r.status === 'approved' && bal > 0)
      extra += `<div class="note">The remaining room balance of ${peso(bal)} is collected at check-in. Press Check in to record it.</div>`;
    if (r.notes) extra += `<p class="hint">Notes: ${esc(r.notes)}</p>`;

    const btn = (act, text, cls = '') =>
      `<button type="button" class="btn ${cls}" data-act="${act}" data-id="${esc(r.id)}" data-due="${num(r.rs_due)}" data-balance="${bal}">${text}</button>`;
    const acts = [];
    if (r.status === 'pending')
      acts.push(
        btn('approve', 'Approve', 'primary'),
        btn('cancel', 'Cancel reservation', 'danger'),
      );
    if (r.status === 'approved') acts.push(btn('checkin', 'Check in', 'primary'));
    if (['approved', 'checked_in'].includes(r.status) && num(r.deposit_amount) > 0 && r.deposit_status === 'None') acts.unshift(btn('depcollect', 'Collect deposit'));
    if (['checked_in', 'cancelled', 'no_show'].includes(r.status) && r.deposit_status === 'Held') acts.unshift(btn('depreturn', 'Return deposit'));
    if (r.status === 'checked_in') acts.push(btn('complete', 'Complete stay', 'primary'));
    if (['approved', 'checked_in', 'completed'].includes(r.status) && bal > 0)
      acts.unshift(btn('pay', 'Record payment'));
    if (r.status === 'approved') acts.push(btn('cancel', 'Cancel reservation', 'danger'));
    if (['pending', 'approved'].includes(r.status)) acts.push(btn('resched', 'Change dates'));
    if (r.status === 'approved' && r.check_in <= todayISO()) acts.push(btn('noshow', 'Mark no-show', 'danger'));
    if (r.status === 'cancelled' && r.refund_status === 'Refund due' && paid > 0) acts.unshift(btn('refund', 'Record refund', 'primary'));
    // tidy footer: main buttons in one even row; risky actions as small links bottom-left, Close bottom-right
    const isDanger = (a) => a.includes('btn danger');
    const isMain = (a) => a.includes('btn primary');
    const dangerActs = acts.filter(isDanger);
    const otherActs = acts.filter((a) => !isDanger(a));
    const orderedActs = [...otherActs.filter((a) => !isMain(a)), ...otherActs.filter(isMain)];
    const footActs = `${orderedActs.length ? `<div class="foot-primary">${orderedActs.join('')}</div>` : ''}
      <div class="foot-bottom">
        <div class="foot-risk">${dangerActs.join('')}</div>
        <button type="button" class="btn ghost" data-close>Close</button>
      </div>`;

    openDlg(`
      ${dlgHead('Reservation', ref(r.id), badge(r.status))}
      <div class="dlg-body">
        <div class="info-grid">
          <div><label>Guest</label><b>${esc(r.guest_name)}</b><span>${esc(r.phone || '')}</span><span>${esc(r.email || '')}</span>${r.id_type ? `<span>Valid ID: ${esc(r.id_type)}</span>` : ''}</div>
          <div><label>Room / Facility</label><b>${esc(r.room_name)}</b><span>${esc(roomTag(r) || r.room_type)}</span><span>${r.guests} guest${r.guests > 1 ? 's' : ''} · ${r.source === 'online' ? 'Booked online' : 'Walk-in / phone'}</span></div>
          ${
            r.event_type
              ? `<div><label>Event</label><b>${esc(r.event_type)}</b><span>${fmt(r.check_in)} → ${fmt(r.check_out)}</span><span>${r.nights} night${r.nights > 1 ? 's' : ''}</span></div>`
              : `<div><label>Check-in</label><b>${fmt(r.check_in)}</b><span>2:00 PM</span></div>
          <div><label>Check-out</label><b>${fmt(r.check_out)}</b><span>12:00 NN</span></div>`
          }
        </div>
        <table class="ledger">${rows.join('')}</table>
        ${depBlock}
        ${refundBlock}
        <label>Payment history</label>${pays}
        ${extra}
      </div>
      <div class="dlg-foot split">${footActs}</div>`);
  }

  /* ---------- change dates ---------- */
  async function showReschedule(id) {
    const r = await api('reservation', { id });
    const hall = false; // the Event Hall is booked per night like a room, so it has a check-out date too
    const today = todayISO();
    openDlg(`
      ${dlgHead('Change dates', ref(r.id))}
      <form class="dlg-form" data-form="resched" data-id="${esc(r.id)}">
        <div class="dlg-body">
          <p><b>${esc(r.guest_name)}</b> · ${esc(r.room_name)} · now ${fmt(r.check_in)}${hall ? '' : ' → ' + fmt(r.check_out)}</p>
          <label>${hall ? 'Event date' : 'Check-in'}<input type="date" name="check_in" min="${today}" value="${esc(r.check_in)}" required></label>
          ${
            hall
              ? `<div class="grid2">
                   <label>Start time<select name="event_start">${hourOptions()}</select></label>
                   <input type="hidden" name="ext" value="0">
                 </div>`
              : `<label>Check-out<input type="date" name="check_out" min="${addDays(today, 1)}" value="${esc(r.check_out)}" required></label>`
          }
          <label>Guests<input type="number" name="guests" min="1" value="${esc(r.guests)}" required></label>
          <div class="note" id="rsQuote" hidden></div>
          <p class="hint">The same rules as a new booking apply. The price is recalculated at today's rates; payments already received stay on the booking.</p>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-back="${esc(r.id)}">Back</button>
          <button type="button" class="btn" data-quote>Check price</button>
          <button type="submit" class="btn primary">Save new dates</button>
        </div>
      </form>`);
    const f = $('form', dlgBody);
    if (hall) {
      f.elements.event_start.value = String(r.event_start).slice(0, 5);
      f.elements.ext.value = String(r.ext_hours || 0);
    }
  }
  dlg.addEventListener('click', async (e) => {
    const q = e.target.closest('[data-quote]');
    if (!q) return;
    const f = q.closest('form');
    const box = $('#rsQuote', f);
    const err = $('.form-error', f);
    err.hidden = true;
    try {
      const d = Object.fromEntries(new FormData(f));
      const x = await api('reschedule', {}, { id: f.dataset.id, check_in: d.check_in, check_out: d.check_out || d.check_in, guests: Number(d.guests), event_start: d.event_start, ext: Number(d.ext || 0), dry_run: true });
      box.hidden = false;
      box.innerHTML = `New total <b>${peso(x.new_total)}</b> (${x.diff >= 0 ? '+' : '−'}${peso(Math.abs(x.diff))} vs now) · paid ${peso(x.paid)} · balance <b>${peso(x.balance)}</b>`;
    } catch (ex) {
      box.hidden = true;
      err.textContent = ex.message;
      err.hidden = false;
    }
  });

  /* ---------- approve ---------- */
  async function showApprove(id) {
    const r = await api('reservation', { id });
    const paid = num(r.paid);
    const bal = Math.round((num(r.total) - paid) * 100) / 100;
    openDlg(`
      ${dlgHead('Approve reservation', ref(r.id))}
      <form class="dlg-form" data-form="approve" data-id="${esc(r.id)}">
        <div class="dlg-body">
          <p><b>${esc(r.guest_name)}</b> · ${esc(r.room_name)} · ${fmt(r.check_in)} → ${fmt(r.check_out)}</p>
          <table class="ledger">
            <tr class="tot"><td>Total reservation cost</td><td>${peso(r.total)}</td></tr>
            <tr><td>Already paid</td><td>${peso(paid)}</td></tr>
          </table>
          ${
            paid > 0
              ? '<div class="note ok">A downpayment is already on record, so this booking can be approved now.</div>'
              : `<label>Downpayment received (₱)
                 <input type="number" name="downpayment" min="0.01" max="${bal}" step="0.01" value="${Math.min(bal, Math.round((num(r.total) * META.dp_pct) / 100))}" required autofocus>
               </label>
               ${methodSelect()}
               <p class="hint">Prefilled with the usual ${META.dp_pct}% downpayment. Change it to the amount actually received.</p>`
          }
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-back="${esc(r.id)}">Back</button>
          <button type="submit" class="btn primary">Approve reservation</button>
        </div>
      </form>`);
  }

  /* ---------- record payment ---------- */
  // then = 'checkin' | 'complete': collect the money first, then do that step in the same click (check-in needs the room
  // balance paid; check-out needs room service paid).
  async function showPayment(id, then) {
    const r = await api('reservation', { id });
    const bal = Math.round((num(r.total) + num(r.rs_due) - num(r.paid)) * 100) / 100;
    const hint =
      then === 'checkin'
        ? '<div class="note">The remaining room balance is paid at check-in. Record it, and the guest is checked in right after.</div>'
        : then === 'complete'
          ? '<div class="note">Room-service charges are paid before check-out. Record the payment, and the stay is completed right after.</div>'
          : '';
    openDlg(`
      ${dlgHead(then === 'checkin' ? 'Payment at check-in' : then === 'complete' ? 'Payment before check-out' : 'Record payment', ref(r.id))}
      <form class="dlg-form" data-form="pay" data-id="${esc(r.id)}" ${then ? `data-then="${then}"` : ''}>
        <div class="dlg-body">
          ${hint}
          <p><b>${esc(r.guest_name)}</b> · remaining balance <b>${peso(bal)}</b>${num(r.rs_due) > 0 ? ` <small>(includes ${peso(r.rs_due)} room service)</small>` : ''}</p>
          <label>Amount received (₱)
            <input type="number" name="amount" min="${then ? bal : 0.01}" max="${bal}" step="0.01" value="${bal}" required autofocus>
          </label>
          ${methodSelect()}
          <label>Note (optional)
            <input type="text" name="note" maxlength="255">
          </label>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-back="${esc(r.id)}">Back</button>
          <button type="submit" class="btn primary">Save payment</button>
        </div>
      </form>`);
  }

  /* ---------- cancel ---------- */
  async function showCancel(id) {
    const r = await api('reservation', { id });
    const paid = num(r.paid);
    const days = r.days_before;
    const refundable = days >= 3;

    // Plain-words description of how far away check-in is.
    let when;
    if (days < 0) when = 'already past';
    else if (days === 0) when = 'today';
    else when = 'in ' + days + ' day' + (days > 1 ? 's' : '');

    const policy = refundable
      ? `<div class="note ok">
          Check-in is ${days} days away.
          Cancellations made <b>3 or more days</b> before check-in are eligible for a refund.
        </div>`
      : `<div class="note warn">
          Check-in is ${when}.
          Cancellations made <b>less than 3 days</b> before check-in are
          <b>strictly non-refundable</b>${paid > 0 ? ` — the ${peso(paid)} paid is forfeited` : ''}.
        </div>`;
    openDlg(`
      ${dlgHead('Cancel reservation', 'Are you sure?', `<span class="ref">${ref(r.id)}</span>`)}
      <form class="dlg-form" data-form="cancel" data-id="${esc(r.id)}">
        <div class="dlg-body">
          <p class="ask-lead">You are about to cancel this reservation. This cannot be undone.</p>
          <p><b>${esc(r.guest_name)}</b> · ${esc(r.room_name)} · ${fmt(r.check_in)} → ${fmt(r.check_out)}</p>
          ${policy}
          ${
            refundable && paid > 0
              ? `<label class="check" style="margin-top:14px">
                   <input type="checkbox" name="refund" checked>
                   Record a refund of ${peso(paid)}
                 </label>`
              : ''
          }
          <label>Reason (optional)
            <input type="text" name="reason" maxlength="255">
          </label>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-back="${esc(r.id)}">Keep reservation</button>
          <button type="submit" class="btn danger">Yes, cancel reservation</button>
        </div>
      </form>`);
  }

  /* ---------------------------------------------------------
     Smart booking (staff): the same recommendation engine as the guest website (includes/recommend.php)
  --------------------------------------------------------- */
  let smartReady = false;
  let SMART = []; // the "book" payloads of the cards on screen; the buttons point at these by number
  let smartDates = [];
  const smPurpose = () => ($('input[name=sm-purpose]:checked') || {}).value || 'stay';

  function loadSmart() {
    if (smartReady) return;
    smartReady = true;
    const t = todayISO();
    $('#smIn').min = t;
    $('#smEvt').innerHTML = '<option value="">Choose (optional)</option>' + META.event_types.map((e) => `<option>${esc(e)}</option>`).join('');
    const mode = () => {
      const ev = smPurpose() === 'event';
      $('#smOutWrap').hidden = ev;
      $('#smTypeWrap').hidden = ev;
      $('#smEvWrap').hidden = !ev;
      $('#smInL').textContent = ev ? 'Event date' : 'Check-in';
      $('#smBudL').textContent = ev ? 'Budget for the event (₱)' : 'Budget per night (₱)';
      const px = Number($('#smPx').value);
      if (ev && px < 10) $('#smPx').value = 30;
      if (!ev && px > 40) $('#smPx').value = 2;
    };
    $$('input[name=sm-purpose]').forEach((r) => r.addEventListener('change', mode));
    $('#smIn').addEventListener('input', () => {
      const a = $('#smIn').value;
      if (!a) return;
      const min = addDays(a, 1);
      $('#smOut').min = min;
      if (!$('#smOut').value || $('#smOut').value < min) $('#smOut').value = min;
    });
    $('#smForm').addEventListener('submit', (e) => {
      e.preventDefault();
      runSmart();
    });
    $('#smRes').addEventListener('click', (e) => {
      const b = e.target.closest('[data-smbook]');
      if (b) return bookSmart(SMART[Number(b.dataset.smbook)]);
      const d = e.target.closest('[data-smdate]');
      if (d) {
        const x = smartDates[Number(d.dataset.smdate)];
        if (!x) return;
        $('#smIn').value = x.in;
        if (smPurpose() !== 'event') {
          $('#smOut').min = addDays(x.in, 1);
          $('#smOut').value = x.out;
        }
        runSmart();
      }
    });
    mode();
  }

  async function runSmart() {
    const ev = smPurpose() === 'event';
    const a = $('#smIn').value;
    const b = ev ? '' : $('#smOut').value;
    const px = parseInt($('#smPx').value, 10);
    const bud = $('#smBudget').value.trim();
    const res = $('#smRes');
    const er = [];
    if (!a) er.push(ev ? 'Choose the event date.' : 'Choose the check-in date.');
    else if (a < todayISO()) er.push(ev ? 'The event date cannot be in the past.' : 'Check-in cannot be in the past.');
    if (!ev && a && (!b || b <= a)) er.push('Check-out must be after check-in (minimum 1 night).');
    if (!(px >= 1)) er.push('Enter the number of guests.');
    if (bud !== '' && !(Number(bud) > 0)) er.push('The budget must be a number above 0, or leave it empty.');
    if (er.length) {
      res.innerHTML = `<div class="note warn">${er.map(esc).join('<br>')}</div>`;
      return;
    }
    $('#smGo').disabled = true;
    res.innerHTML = '<p class="empty">Checking availability…</p>';
    try {
      const j = await api('recommend', {
        purpose: ev ? 'event' : 'stay', in: a, out: b, px, budget: bud,
        type: ev ? 'any' : $('#smType').value, priority: $('#smPrio').value,
        event_type: ev ? $('#smEvt').value : '', flex: $('#smFlex').checked ? '1' : '0',
      });
      drawSmart(j);
    } catch (err) {
      res.innerHTML = `<div class="note warn">${esc(err.message)}</div>`;
    } finally {
      $('#smGo').disabled = false;
    }
  }

  function smartCard(c, cls) {
    SMART.push(c.book);
    const i = SMART.length - 1;
    const hall = c.type === 'hall';
    const multi = c.type === 'multi';
    const price = hall
      ? `${peso(c.total)}<small>for ${c.nights} night${c.nights > 1 ? 's' : ''} · ${peso(c.rate)} / night</small>`
      : `${peso(c.total)}<small>for ${c.nights} night${c.nights > 1 ? 's' : ''}${multi ? ` · all ${c.rooms.length} rooms` : ` · ${peso(c.rate)} / night`}</small>`;
    return `<article class="sm-card ${cls}">
      <div class="sm-top">
        <div><span class="sm-badge ${c.badge === 'Over budget' ? 'warn' : ''}">${esc(c.badge)}</span><h3>${esc(uName(c.unit))}</h3>
          <p class="sm-meta">${esc(c.type_label)} · up to ${c.max_capacity} guests · ${esc(c.availability)}</p></div>
        <div class="sm-price">${price}</div>
      </div>
      ${multi ? `<p class="sm-rooms">${c.rooms.map((r) => `<span><b>${esc(uName(r.unit))}</b> · ${r.px} guest${r.px > 1 ? 's' : ''} · ${peso(r.rate)} / night</span>`).join('')}</p>` : ''}
      ${c.tags.length ? `<div class="sm-tags">${c.tags.map((t) => `<span class="sm-tag ${t === 'Over budget' ? 'warn' : ''}">${esc(t)}</span>`).join('')}</div>` : ''}
      <ul class="sm-why">${c.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <button type="button" class="btn primary" data-smbook="${i}">${multi ? 'Book these rooms for the guest' : 'Book this for the guest'}</button>
    </article>`;
  }

  function drawSmart(j) {
    SMART = [];
    smartDates = j.alt_dates || [];
    let h = `<div class="sm-head"><h2>${j.matches.length ? 'Recommendations' : 'Let’s find another way'}</h2><p class="sub">${esc(j.headline)}</p></div>`;
    (j.notes || []).forEach((n) => (h += `<div class="note">${esc(n)}</div>`));
    if (j.options) {
      const grp = (o, title, hint) => {
        const cs = j.matches.filter((c) => c.option === o);
        return cs.length ? `<h3 class="sm-sub">${title}</h3><p class="sub">${hint}</p><div class="sm-list">${cs.map((c, k) => smartCard(c, k === 0 ? 'best' : '')).join('')}</div>` : '';
      };
      h += grp('extra', 'Option 1 · One room, pay for the extra guests', 'Everyone stays together; the additional-guest fee is added to the price.');
      h += grp('rooms', 'Option 2 · Book more rooms', 'Guests are split over several rooms, so there is no additional-guest fee.');
    } else if (j.matches.length) {
      h += `<div class="sm-list">${j.matches.map((c, k) => smartCard(c, k === 0 ? 'best' : '')).join('')}</div>`;
    }
    if ((j.alternatives || []).length) {
      h += `<h3 class="sm-sub">Closest alternatives</h3><div class="sm-list">${j.alternatives.map((c) => smartCard(c, 'alt')).join('')}</div>`;
    }
    if (smartDates.length) {
      h += `<h3 class="sm-sub">Nearby dates that are available</h3><div class="sm-dates">${smartDates
        .map(
          (d, k) =>
            `<button type="button" class="sm-date" data-smdate="${k}"><b>${esc(d.label)}</b><span>${esc(uName(d.unit))} · ${peso(d.total)}</span><small>${Math.abs(d.shift_days)} day${Math.abs(d.shift_days) > 1 ? 's' : ''} ${d.shift_days < 0 ? 'earlier' : 'later'} · search these dates</small></button>`,
        )
        .join('')}</div>`;
    }
    $('#smRes').innerHTML = h;
  }

  // hand the chosen room(s) to the normal walk-in form; nothing is booked until staff press Create there
  function bookSmart(b) {
    if (!b) return;
    const rooms = Array.isArray(b.rooms) && b.rooms.length > 1 ? b.rooms : null;
    showNew({
      unit: b.unit,
      check_in: b.in,
      check_out: b.out,
      guests: b.px,
      event_type: b.event_type || '',
      rooms: rooms ? rooms.map((r) => ({ unit: r.unit, px: r.px })) : null,
    });
  }

  /* ---------- new reservation (walk-in / phone) with live cost ---------- */
  function roomOptions(selected) {
    const groups = {};
    META.units.forEach((u) => {
      (groups[u.group] = groups[u.group] || []).push(u);
    });
    return Object.entries(groups)
      .map(
        ([group, list]) =>
          `<optgroup label="${esc(group)}">${list
            .map((u) => {
              const isSelected = u.code === selected ? 'selected' : '';
              const unit = '/night';
              return `<option value="${esc(u.code)}" ${isSelected}>${esc(uName(u.code))} — ${peso(u.rate)} ${unit}</option>`;
            })
            .join('')}</optgroup>`,
      )
      .join('');
  }

  function hourOptions() {
    const h = META.hall || {};
    let o = '';
    for (let t = h.first || 8; t + (h.hours || 14) <= (h.last_end || 22); t++) o += `<option value="${String(t).padStart(2, '0')}:00">${hourLabel(t)}</option>`;
    return o;
  }

  function showNew(p) {
    const today = todayISO();
    const inDate = p.check_in || today;
    const outDate = p.check_out && p.check_out > inDate ? p.check_out : addDays(inDate, 1);
    const unit = p.unit || (META.units[0] || {}).code;
    const extras = (p.rooms || []).slice(1).map((r) => ({ unit: r.unit, px: Number(r.px) }));   // Smart booking: more rooms, same dates
    openDlg(`
      ${dlgHead('Walk-in or phone booking', 'New reservation')}
      <form class="dlg-form" data-form="new">
        <div class="dlg-body">
          <div class="grid2">
            <label>First name <span class="req">*</span><input type="text" name="first_name" required maxlength="60" autofocus></label>
            <label>Middle name <small>(optional)</small><input type="text" name="middle_name" maxlength="60"></label>
            <label>Last name <span class="req">*</span><input type="text" name="last_name" required maxlength="60"></label>
            <label>Mobile number <span class="req">*</span><input type="tel" name="phone" maxlength="11" minlength="11" pattern="09[0-9]{9}" inputmode="numeric" placeholder="09171234567" data-phone required></label>
          </div>
          <label>Email <span class="req">*</span><input type="email" name="email" maxlength="50" data-gmail required></label>
          <div class="grid2">
            <label>Valid ID presented <span class="req">*</span><select name="id_type" required><option value="">Choose…</option>${(META.id_types || []).map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>
            <label id="idOtherWrap" hidden>Type of ID <span class="req">*</span><input type="text" name="id_other" maxlength="40" placeholder="e.g. Company ID"></label>
          </div>
          <p class="hint">Ask the guest for a valid ID and choose which kind. Only the type is recorded, not the ID number.</p>
          <label>Room<select name="unit" required>${roomOptions(unit)}</select></label>
          <div class="grid2">
            <label>Check-in<input type="date" name="check_in" min="${today}" value="${inDate}" required></label>
            <label data-stay>Check-out<input type="date" name="check_out" min="${addDays(inDate, 1)}" value="${outDate}" required></label>
          </div>
          <div id="evFields" hidden>
            <div class="grid2">
              <label>Event type<select name="event_type"><option value="">Choose…</option>${META.event_types.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>
              <label>Start time<select name="event_start">${hourOptions()}</select></label>
            </div>
            <input type="hidden" name="ext" value="0">
            <p class="note">The Event Hall is charged per night like a room (₱500 per guest over 30, up to 40 guests).</p>
          </div>
          <label>Guests<input type="number" name="guests" min="1" value="${esc(p.guests || 2)}" required></label>
          <div id="xRooms" class="x-rooms" hidden></div>
          <div class="quote" id="quoteBox" aria-live="polite"></div>
          <label>Downpayment (₱)<input type="number" name="downpayment" min="0" step="0.01"></label>
          <p class="hint">Entering a downpayment confirms the booking right away. Leave it empty to save it as pending. A room number is assigned automatically. The remaining room balance is collected at check-in; room service is paid before check-out.</p>
          <label>Notes<textarea name="notes" maxlength="500"></textarea></label>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-close>Cancel</button>
          <button type="submit" class="btn primary">Create reservation</button>
        </div>
      </form>`);

    const form = $('form', dlgBody);
    form._extras = extras;
    form.elements.id_type.addEventListener('change', () => {
      const other = form.elements.id_type.value === 'Other';
      $('#idOtherWrap', form).hidden = !other;
      form.elements.id_other.required = other;
      if (!other) form.elements.id_other.value = '';
    });
    const drawExtras = () => {
      const box = $('#xRooms', form);
      box.hidden = !form._extras.length;
      box.innerHTML = form._extras.length
        ? `<b>Also booked together (same dates)</b>${form._extras
            .map((x, k) => `<div class="x-room"><span>${esc(uName(x.unit))} · ${x.px} guest${x.px > 1 ? 's' : ''}</span><button type="button" class="btn sm" data-xrm="${k}">Remove</button></div>`)
            .join('')}`
        : '';
    };
    form.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-xrm]');
      if (!rm) return;
      form._extras.splice(Number(rm.dataset.xrm), 1);
      drawExtras();
      scheduleQuote(form);
    });
    drawExtras();
    const sync = () => {
      const hall = unitOf(form.elements.unit.value).type === 'hall';
      $('#evFields', form).hidden = !hall;
      $('[data-stay]', form).hidden = false;
      form.elements.check_out.required = true;
      if (hall && Number(form.elements.guests.value) < 10) form.elements.guests.value = 30;
    };
    form.addEventListener('input', (e) => {
      if (e.target.name === 'check_in') {
        const out = form.elements.check_out;
        out.min = addDays(e.target.value || today, 1);
        if (!out.value || out.value <= e.target.value) out.value = out.min;
      }
      if (e.target.name === 'unit') sync();
      scheduleQuote(form);
    });
    sync();
    runQuote(form);
  }

  let quoteTimer;
  let quoteSeq = 0;
  const scheduleQuote = (form) => {
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(() => runQuote(form), 250);
  };

  async function runQuote(form) {
    const box = $('#quoteBox', form);
    const d = Object.fromEntries(new FormData(form));
    const hall = unitOf(d.unit).type === 'hall';
    if (!d.unit || !d.check_in || !d.check_out || !d.guests) {
      box.innerHTML = '<span class="muted">Choose a room, dates and guests to see the estimated cost.</span>';
      return;
    }
    if (hall && (!d.event_type || !d.event_start)) {
      box.innerHTML = '<span class="muted">Choose the type of event and start time to see the estimated cost.</span>';
      return;
    }
    const seq = ++quoteSeq;
    try {
      const q = await api('quote', {
        unit: d.unit,
        check_in: d.check_in,
        check_out: d.check_out,
        guests: d.guests,
        event_type: d.event_type || '',
        event_start: d.event_start || '',
        ext: d.ext || 0,
      });
      const more = hall ? [] : form._extras || [];
      if (more.length) {
        // Smart booking with several rooms: price each extra room and show one combined total
        const qs = await Promise.all(more.map((x) => api('quote', { unit: x.unit, check_in: d.check_in, check_out: d.check_out, guests: x.px })));
        if (seq !== quoteSeq || !form.isConnected) return;
        const all = [{ unit: d.unit, px: Number(d.guests), q }].concat(more.map((x, k) => ({ unit: x.unit, px: x.px, q: qs[k] })));
        const need = {};
        all.forEach((r) => (need[r.unit] = (need[r.unit] || 0) + 1));
        const short = all.find((r) => need[r.unit] > r.q.free_rooms);
        const total = all.reduce((t, r) => t + r.q.total, 0);
        const dpSum = all.reduce((t, r) => t + r.q.dp_suggested, 0);
        box.innerHTML = `
          <table class="ledger">
            ${all.map((r) => `<tr><td>${esc(uName(r.unit))} · ${r.px} guest${r.px > 1 ? 's' : ''} (${r.q.nights} night${r.q.nights > 1 ? 's' : ''})</td><td>${peso(r.q.total)}</td></tr>`).join('')}
            <tr class="tot"><td>Estimated total · ${all.length} rooms</td><td>${peso(total)}</td></tr>
          </table>
          <p class="hint">Usual downpayment (${META.dp_pct}%): ${peso(dpSum)} for all rooms</p>
          ${short ? `<span class="tag st-booked"><i></i>Not enough free ${esc(uName(short.unit))} rooms for those dates.</span>` : '<span class="tag st-available"><i></i>All rooms are available</span>'}`;
        return;
      }
      if (seq !== quoteSeq || !form.isConnected) return;
      box.innerHTML = `
        <table class="ledger">
          <tr><td>${`${peso(q.rate)} × ${q.nights} night${q.nights > 1 ? 's' : ''}`}</td><td>${peso(q.base_amount)}</td></tr>
          ${q.extra_fee > 0 ? `<tr><td>Additional guest fee (${q.extra_persons} × ${peso(q.extra_person_fee)})</td><td>${peso(q.extra_fee)}</td></tr>` : ''}
          <tr class="tot"><td>Estimated total</td><td>${peso(q.total)}</td></tr>
        </table>
        <p class="hint">Usual downpayment (${META.dp_pct}%): ${peso(q.dp_suggested)}</p>
        ${
          q.available
            ? `<span class="tag st-available"><i></i>Available (${q.free_rooms} room${q.free_rooms > 1 ? 's' : ''} free)</span>`
            : `<span class="tag st-booked"><i></i>${esc(q.conflict)}</span>`
        }`;
    } catch (err) {
      if (seq !== quoteSeq || !form.isConnected) return;
      box.innerHTML = `<span class="bad-text">${esc(err.message)}</span>`;
    }
  }

  /* ---------- password ---------- */
  function showPassword() {
    openDlg(`
      ${dlgHead('Account', 'Change password')}
      <form class="dlg-form" data-form="password">
        <div class="dlg-body">
          <label>Current password<input type="password" name="current" required autocomplete="current-password"></label>
          <label>New password<input type="password" name="new" minlength="8" required autocomplete="new-password"></label>
          <label>Confirm new password<input type="password" name="confirm" minlength="8" required autocomplete="new-password"></label>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-close>Cancel</button>
          <button type="submit" class="btn primary">Update password</button>
        </div>
      </form>`);
  }
  $('#btnPwd').addEventListener('click', showPassword);

  /* ---------- form submit (all dialog forms) ---------- */
  dlg.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const d = Object.fromEntries(new FormData(f));
    const err = $('.form-error', f);
    const submit = $('[type=submit]', f);
    err.hidden = true;
    submit.disabled = true;
    try {
      const id = f.dataset.id || '';
      switch (f.dataset.form) {
        case 'approve':
          await api('approve', {}, { id, downpayment: num(d.downpayment), method: d.method });
          toast('Reservation approved');
          break;
        case 'pay': {
          await api('add_payment', {}, { id, amount: num(d.amount), note: d.note || '', method: d.method });
          let msg = 'Payment recorded';
          const then = f.dataset.then;
          if (then) {
            try {
              await api('set_status', {}, { id, status: then === 'checkin' ? 'checked_in' : 'completed' });
              msg += then === 'checkin' ? ' · guest checked in' : ' · stay completed';
            } catch (ex) {
              msg += '. ' + ex.message; // the money is saved either way; the reason the next step failed is shown
            }
          }
          toast(msg);
          break;
        }
        case 'cancel': {
          const res = await api('cancel', {}, { id, reason: d.reason || '', refund: !!d.refund });
          toast(
            res.refundable
              ? 'Reservation cancelled'
              : 'Cancelled — non-refundable under the 3-day policy',
          );
          break;
        }
        case 'new': {
          const res = await api(
            'create_reservation',
            {},
            {
              guest_name: [d.first_name, d.middle_name, d.last_name].map((x) => String(x || '').trim()).filter(Boolean).join(' '),
              phone: d.phone,
              email: d.email,
              id_type: d.id_type,
              id_other: d.id_other || '',
              unit: d.unit,
              check_in: d.check_in,
              check_out: d.check_out,
              event_type: d.event_type || '',
              event_start: d.event_start || '',
              ext: Number(d.ext || 0),
              guests: Number(d.guests),
              rooms: f._extras && f._extras.length && unitOf(d.unit).type !== 'hall'
                ? [{ unit: d.unit, guests: Number(d.guests) }].concat(f._extras.map((x) => ({ unit: x.unit, guests: x.px })))
                : undefined,
              downpayment: num(d.downpayment),
              notes: d.notes,
            },
          );
          toast(res.ids && res.ids.length > 1 ? `${res.ids.length} reservations created (${res.ids.map(ref).join(', ')})` : `Reservation ${ref(res.id)} created`);
          break;
        }
        case 'resched': {
          const res = await api('reschedule', {}, { id, check_in: d.check_in, check_out: d.check_out || d.check_in, guests: Number(d.guests), event_start: d.event_start, ext: Number(d.ext || 0) });
          toast(`Dates changed. New total ${peso(res.new_total)}`);
          break;
        }
        case 'password':
          if (d.new !== d.confirm) throw new Error('The new passwords do not match.');
          await api('change_password', {}, { current: d.current, new: d.new });
          toast('Password updated');
          break;
      }
      dlg.close();
      load(current);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });

  /* ---------- security deposit: list cell, collect at the desk, return at check-out ---------- */
  const DEP_LIVE = ['approved', 'checked_in', 'completed'];
  // a cancelled / no-show booking only matters here while it still holds a deposit that has to go back to the guest
  const depShown = (r) => DEP_LIVE.includes(r.status) || (['cancelled', 'no_show'].includes(r.status) && r.deposit_status && r.deposit_status !== 'None');
  // Refunds always go back the way the guest paid, so staff never choose a method or ask for an account.
  const viaText = (m, ref) => `<b>${esc(m)}</b>${ref ? ' · ref ' + esc(ref) : ''}`;
  function refundToHtml(r, short) {
    const m = r.refund_via || 'Cash at desk';
    if (short) return `Refund goes back to: ${viaText(m, r.refund_via_ref)}${m === 'Cash at desk' ? ' (paid in cash)' : ' (the way the guest paid)'}`;
    return `<div class="note ok"><b>The refund goes back to:</b> ${viaText(m, r.refund_via_ref)}<br><small>${m === 'Cash at desk' ? 'The guest paid in cash, so hand the money back in cash.' : 'This is the way the guest paid, so send it back there. Check the sender name on the original payment before you send.'}</small></div>`;
  }
  function depToHtml(r, short) {
    const m = r.dep_via || 'Cash at desk', ref = (/ref\s*([0-9]{6,13})/i.exec(r.dep_via_note || '') || [])[1] || '';
    if (short) return `Deposit goes back to: ${viaText(m, ref)}${m === 'Cash at desk' ? ' (paid in cash)' : ' (the way the guest paid)'}`;
    return `<div class="note ok"><b>The deposit goes back to:</b> ${viaText(m, ref)}<br><small>${m === 'Cash at desk' ? 'The guest paid the deposit in cash, so hand it back in cash.' : 'This is the way the deposit was paid, so return it there.'}</small></div>`;
  }
  // the method is fixed (shown, not chosen); wireRefField still reads it to decide whether a reference no. is needed
  const methodField = (label, m) => `<label>${label}<input name="method" value="${esc(m)}" readonly></label>`;
  function depCell(r) {
    const amt = num(r.deposit_amount);
    if (amt <= 0 || !depShown(r)) return '—';
    const ds = r.deposit_status;
    if (ds === 'None') return `<span class="owed">${peso(amt)}</span><small>To collect</small>`;
    if (ds === 'Held') return `${peso(amt)}<small>Held</small>`;
    const kept = num(r.deposit_deducted);
    return `${peso(amt - kept)}<small>Returned${kept > 0 ? ' · ' + peso(kept) + ' kept' : ''}</small>`;
  }
  const DEP_KIND = { collected: 'Collected from guest', returned: 'Returned to guest', kept: 'Kept (damage / loss)' };


  function showDepositCollect(id, r, thenCheckIn) {
    openDlg(`
      ${dlgHead('Collect security deposit', ref(id))}
      <form class="dlg-form" data-form="depcollect">
        <div class="dlg-body">
          <p><b>${esc(r.guest_name)}</b> · ${esc(r.room_name)}</p>
          <table class="ledger"><tr class="tot"><td>Refundable security deposit</td><td>${peso(r.deposit_amount)}</td></tr></table>
          ${num(r.dep_wait) ? '<div class="note warn">This guest says they already paid the deposit online. Confirm it in Overview &gt; Security deposits to verify instead of collecting it again.</div>' : ''}
          <label>Payment method<select name="method">${META.methods.map((m) => `<option>${esc(m)}</option>`).join('')}</select></label>
          <p class="hint">Receive the deposit from the guest now. It is separate from the room total, is recorded under this reservation and in Reports, and is returned at check-out unless there is damage or loss. It is returned the same way it was received (GCash back to GCash, cash back as cash).${thenCheckIn ? ' The guest is checked in right after.' : ''}</p>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-close>Cancel</button>
          <button type="submit" class="btn primary">${thenCheckIn ? 'Deposit received, check in' : 'Deposit received'}</button>
        </div>
      </form>`);
    const f = $('form', dlgBody);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', f);
      err.hidden = true;
      const d = Object.fromEntries(new FormData(f));
      try {
        await api('deposit_collect', {}, { id, method: d.method });
        if (thenCheckIn) await api('set_status', {}, { id, status: 'checked_in' });
        toast(thenCheckIn ? 'Deposit recorded and guest checked in' : 'Security deposit recorded');
        if (dlg.open) dlg.close();
        load(current);
      } catch (ex) {
        err.textContent = ex.message || 'Something went wrong.';
        err.hidden = false;
      }
    });
  }

  /* Reference no.: digits only, max 13. Required (with a red *) whenever the money is not handed over in cash. */
  function wireRefField(f) {
    const m = f.elements.method, r = f.elements.ref, star = $('.ref-star', f);
    if (!m || !r) return;
    const sync = () => {
      const need = m.value !== 'Cash at desk';
      r.required = need;
      if (star) star.hidden = !need;
    };
    r.addEventListener('input', () => { r.value = r.value.replace(/\D/g, '').slice(0, 13); });
    m.addEventListener('change', sync);
    sync();
  }
  const REF_ATTRS = 'inputmode="numeric" pattern="[0-9]{6,13}" minlength="6" maxlength="13" placeholder="6 to 13 digits"';

  /* ---------- security deposit settlement (check-out) ---------- */
  function showDeposit(id, r, complete = true) {
    openDlg(`
      ${dlgHead('Security deposit', ref(id))}
      <form class="dlg-form" data-form="deposit">
        <div class="dlg-body">
          <p><b>${esc(r.guest_name)}</b> · deposit held <b>${peso(r.deposit_amount)}</b></p>
          <label>Amount to keep for damage or loss (₱)<input type="number" name="deduct" min="0" max="${num(r.deposit_amount)}" step="0.01" value="0" required></label>
          <label>Reason for keeping the money <span class="req note-star" aria-hidden="true" hidden>*</span><input type="text" name="note" maxlength="255" placeholder="e.g. broken lamp, smoking fine ₱2,000"><small class="hint">Required when an amount is kept.</small></label>
          ${depToHtml(r)}
          ${methodField('Returned by', r.dep_via || 'Cash at desk')}
          <label>Transfer reference no. <span class="req ref-star" aria-hidden="true">*</span><input type="text" name="ref" ${REF_ATTRS}></label>
          <p class="hint">Leave 0 to return the whole deposit. Send the rest to the guest first (the way the deposit was paid, shown above), then press the button. This only records the return; it does not move any money.${complete ? ' The stay is then completed.' : ''}</p>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-close>Cancel</button>
          <button type="submit" class="btn primary">${complete ? 'Return deposit and complete stay' : 'Return deposit'}</button>
        </div>
      </form>`);
    const f = $('form', dlgBody);
    wireRefField(f);
    const keepAmt = f.elements.deduct, reason = f.elements.note, noteStar = $('.note-star', f);
    const syncReason = () => {
      const keeping = num(keepAmt.value) > 0;
      reason.required = keeping;
      noteStar.hidden = !keeping;
    };
    keepAmt.addEventListener('input', syncReason);
    syncReason();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', f);
      err.hidden = true;
      const d = Object.fromEntries(new FormData(f));
      try {
        await api('deposit_settle', {}, { id, deduct: num(d.deduct), note: d.note || '', method: d.method, ref: d.ref || '' });
        if (complete) await api('set_status', {}, { id, status: 'completed' });
        toast(complete ? 'Deposit settled and stay completed' : 'Deposit returned');
        if (dlg.open) dlg.close();
        load(current);
      } catch (ex) {
        err.textContent = ex.message || 'Something went wrong.';
        err.hidden = false;
      }
    });
  }

  /* ---------- refund of a cancelled booking's downpayment ---------- */
  function showRefund(id, r) {
    openDlg(`
      ${dlgHead('Record refund', ref(id))}
      <form class="dlg-form" data-form="refund">
        <div class="dlg-body">
          <p><b>${esc(r.guest_name)}</b> · ${esc(r.room_name)}</p>
          <table class="ledger"><tr class="tot"><td>Refund of the downpayment</td><td>${peso(r.paid)}</td></tr></table>
          ${refundToHtml(r)}
          ${methodField('Sent / handed back by', r.refund_via || 'Cash at desk')}
          <label>Transfer reference no. <span class="req ref-star" aria-hidden="true">*</span><input type="text" name="ref" ${REF_ATTRS}></label>
          <p class="hint">Send the money back the way the guest paid (shown above), then press Record refund. This only writes the refund in the books and prints the refund receipt; it does not move any money.</p>
          ${formError}
        </div>
        <div class="dlg-foot">
          <button type="button" class="btn" data-close>Cancel</button>
          <button type="submit" class="btn primary">Record refund</button>
        </div>
      </form>`);
    const f = $('form', dlgBody);
    wireRefField(f);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', f);
      err.hidden = true;
      const d = Object.fromEntries(new FormData(f));
      try {
        await api('refund', {}, { id, method: d.method, ref: d.ref || '' });
        toast('Refund recorded');
        if (dlg.open) dlg.close();
        load(current);
      } catch (ex) {
        err.textContent = ex.message || 'Something went wrong.';
        err.hidden = false;
      }
    });
  }

  /* ---------- actions (buttons) ---------- */
  async function runAct(act, id, balance, due) {
    try {
      if (act === 'approve') return await showApprove(id);
      if (act === 'pay') return await showPayment(id);
      if (act === 'cancel') return await showCancel(id);
      if (act === 'resched') return await showReschedule(id);
      if (act === 'noshow') {
        if (!(await askCard({ title: 'Mark as no-show?', message: 'The room is released and any downpayment is kept (non-refundable).', yes: 'Yes, mark no-show', no: 'Go back' }))) return;
        await api('set_status', {}, { id, status: 'no_show' });
        toast('Marked as no-show');
      }
      if (act === 'checkin') {
        // the remaining ROOM balance is paid at check-in (room service does not exist yet at this point)
        if (num(balance) - num(due) > 0.009) return await showPayment(id, 'checkin');
        const rr = await api('reservation', { id });
        if (num(rr.deposit_amount) > 0 && rr.deposit_status === 'None') return showDepositCollect(id, rr, true);
        await api('set_status', {}, { id, status: 'checked_in' });
        toast('Guest checked in');
      }
      if (act === 'depcollect') return showDepositCollect(id, await api('reservation', { id }), false);
      if (act === 'depreturn') return showDeposit(id, await api('reservation', { id }), false);
      if (act === 'refund') return showRefund(id, await api('reservation', { id }));
      if (act === 'delete') {
        if (!(await askCard({ title: 'Delete ' + id + '?', message: 'This permanently removes the reservation and its room-service requests. Reservations with payment records cannot be deleted; cancel them instead.', yes: 'Yes, delete', no: 'Keep it' }))) return;
        await api('delete_reservation', {}, { id });
        toast('Reservation deleted');
      }
      if (act === 'complete') {
        // room-service charges (anything still owed) must be paid before check-out
        if (num(balance) > 0.009) return await showPayment(id, 'complete');
        const rc = await api('reservation', { id });
        if (rc.deposit_status === 'Held') return await showDeposit(id, rc);
        await api('set_status', {}, { id, status: 'completed' });
        toast('Stay marked as completed');
      }
      if (dlg.open) dlg.close();
      load(current);
    } catch (e) {
      fail(e);
    }
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) {
      dlg.close();
      return;
    }
    const back = e.target.closest('[data-back]');
    if (back) {
      showDetails(back.dataset.back).catch(fail);
      return;
    }
    const grp = e.target.closest('[data-group]');
    if (grp) {
      showGroup(grp.dataset.group);
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open) {
      showDetails(open.dataset.open).catch(fail);
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      runAct(act.dataset.act, act.dataset.id, act.dataset.balance, act.dataset.due);
      return;
    }
    const nw = e.target.closest('[data-new]');
    if (nw) {
      showNew({ unit: nw.dataset.unit, check_in: nw.dataset.in, check_out: nw.dataset.out });
    }
  });

  /* ---------------------------------------------------------
     Availability
  --------------------------------------------------------- */
  const STATE_LABEL = {
    available: 'Available',
    pending: 'Pending request',
    booked: 'Booked',
    occupied: 'Occupied',
  };
  const TYPE_TITLE = {
    Standard: 'Standard Rooms',
    Family: 'Family Rooms',
    'Event Hall': 'Event Hall',
  };
  let calStart = todayISO();

  async function loadAvailability() {
    let from = $('#avFrom').value;
    let to = $('#avTo').value;
    if (!from || !to || to <= from) {
      from = todayISO();
      to = addDays(from, 1);
      $('#avFrom').value = from;
      $('#avTo').value = to;
    }
    const d = await api('availability', { from, to });

    const tile = (r) => {
      const res = r.reservation;
      const attrs = res
        ? `data-open="${esc(res.id)}"`
        : `data-new data-unit="${esc(r.unit)}" data-in="${d.from}" data-out="${d.to}"`;
      return `<button type="button" class="tile st-${esc(r.state)}" ${attrs}>
        <h4>${esc(r.name)} <span class="tag st-${esc(r.state)}"><i></i>${STATE_LABEL[r.state]}</span></h4>
        <p>${r.unit === 'Event Hall' ? 'Event Hall' : esc(uName(r.unit))} · Floor ${r.floor} · up to ${r.max_capacity} guests</p>
        ${res ? `<p><b>${esc(res.guest_name)}</b><br>${fmtShort(res.check_in)} → ${fmtShort(res.check_out)}</p>` : '<p>Free for these dates · tap to reserve</p>'}
      </button>`;
    };
    $('#avGroups').innerHTML = ['Standard', 'Family', 'Event Hall']
      .map((type) => {
        const list = d.rooms.filter((r) => r.type === type);
        return list.length
          ? `<h3 class="group-title">${TYPE_TITLE[type]}</h3><div class="tiles">${list.map(tile).join('')}</div>`
          : '';
      })
      .join('');
    $('#avUpdated').textContent =
      'Updated ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
    await loadCalendar();
  }

  async function loadCalendar() {
    const d = await api('calendar', { start: calStart, days: 14 });
    const days = Array.from({ length: d.days }, (_, i) => addDays(d.start, i));
    const today = todayISO();
    const stClass = {
      pending: 'st-pending',
      approved: 'st-booked',
      checked_in: 'st-occupied',
      completed: 'st-done',
    };
    let html =
      '<div></div>' +
      days
        .map((day) => {
          const dt = new Date(day + 'T00:00:00');
          const wknd = dt.getDay() === 0 || dt.getDay() === 6;
          const weekday = dt.toLocaleDateString('en-PH', { weekday: 'short' });
          return `<div class="dh ${day === today ? 'today' : ''} ${wknd ? 'wknd' : ''}">
            <b>${dt.getDate()}</b>${weekday}
          </div>`;
        })
        .join('');
    d.rooms.forEach((room) => {
      html += `<div class="rl">${esc(room.name)}<small>${room.unit === 'Event Hall' ? '' : esc(uName(room.unit))}</small></div>`;
      days.forEach((day) => {
        const hit = d.reservations.find(
          (r) => r.room_no === room.room_no && r.check_in <= day && r.check_out > day,
        );
        html += hit
          ? `<button type="button" class="cell ${stClass[hit.status]}"
               data-open="${esc(hit.id)}"
               title="${esc(hit.guest_name)} · ${esc(LABEL[hit.status])}"
               aria-label="${esc(room.name)} ${day}: ${esc(hit.guest_name)}, ${esc(LABEL[hit.status])}"></button>`
          : `<button type="button" class="cell"
               data-new
               data-unit="${esc(room.unit)}"
               data-in="${day}"
               data-out="${addDays(day, 1)}"
               title="${esc(room.name)} (${esc(uName(room.unit))}) · free on ${fmtShort(day)}"
               aria-label="${esc(room.name)} ${day}: free"></button>`;
      });
    });
    const cal = $('#cal');
    cal.style.setProperty('--days', d.days);
    cal.innerHTML = html;
    $('#calRange').textContent = `${fmt(days[0])} – ${fmt(days[days.length - 1])}`;
  }

  $('#avFrom').addEventListener('change', () => {
    const f = $('#avFrom').value;
    if (f && (!$('#avTo').value || $('#avTo').value <= f)) $('#avTo').value = addDays(f, 1);
    load('availability');
  });
  $('#avTo').addEventListener('change', () => load('availability'));
  $('#avToday').addEventListener('click', () => {
    $('#avFrom').value = todayISO();
    $('#avTo').value = addDays(todayISO(), 1);
    load('availability');
  });
  $('#calPrev').addEventListener('click', () => {
    calStart = addDays(calStart, -7);
    loadCalendar().catch(fail);
  });
  $('#calNext').addEventListener('click', () => {
    calStart = addDays(calStart, 7);
    loadCalendar().catch(fail);
  });
  $('#calNow').addEventListener('click', () => {
    calStart = todayISO();
    loadCalendar().catch(fail);
  });

  /* ---------------------------------------------------------
     Guests
  --------------------------------------------------------- */
  /* ---------------------------------------------------------
     Housekeeping: status of every room
  --------------------------------------------------------- */
  const HK_CLASS = {
    Available: 'hk-available',
    Occupied: 'hk-occupied',
    'Needs Cleaning': 'hk-clean',
    'Under Maintenance': 'hk-maint',
    'Ready for Check-in': 'hk-ready',
  };
  let hkFilter = '';
  let hkData = null;

  async function loadHousekeeping() {
    hkData = await api('housekeeping');
    renderHousekeeping();
  }
  function renderHousekeeping() {
    const d = hkData;
    if (!d) return;
    const chips = [['', 'All rooms', d.rooms.length]].concat(d.statuses.map((s) => [s, s, d.counts[s] || 0]));
    $('#hkCounts').innerHTML = chips
      .map(
        ([v, label, n]) =>
          `<button type="button" class="chip hk-chip ${HK_CLASS[v] || ''} ${v === hkFilter ? 'on' : ''}" data-hkf="${esc(v)}">${esc(label)} <b>${n}</b></button>`,
      )
      .join('');
    const card = (r) => {
      const info = r.guest
        ? `<p>In room: <b>${esc(r.guest)}</b>${r.leaves ? '<br>Leaves ' + fmtShort(r.leaves) : ''}</p>`
        : r.next_guest
          ? `<p>Next arrival: <b>${esc(r.next_guest)}</b><br>${r.next_in === d.today ? 'Today' : fmtShort(r.next_in)}</p>`
          : '<p>No guest booked soon</p>';
      return `<div class="tile hk-card ${HK_CLASS[r.status] || ''}">
        <h4>${esc(r.name)} <span class="tag ${HK_CLASS[r.status] || ''}"><i></i>${esc(r.status)}</span></h4>
        <p>${esc(uName(r.unit))} · Floor ${esc(r.floor)}</p>
        ${info}
        ${r.note ? `<p class="hk-note"><b>Problem:</b> ${esc(r.note)}</p>` : ''}
        <label class="hk-set">Change status
          <select data-hk="${esc(r.room_no)}" aria-label="Status of ${esc(r.name)}">
            ${d.statuses.map((s) => `<option ${s === r.status ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          </select>
        </label>
        ${r.updated_at ? `<small class="hint">Updated ${fmtDateTime(r.updated_at)}${r.updated_by ? ' by ' + esc(r.updated_by) : ''}</small>` : ''}
      </div>`;
    };
    $('#hkGroups').innerHTML =
      ['Standard', 'Family', 'Event Hall']
        .map((type) => {
          const list = d.rooms.filter((r) => r.type === type && (!hkFilter || r.status === hkFilter));
          return list.length
            ? `<h3 class="group-title">${TYPE_TITLE[type]}</h3><div class="tiles">${list.map(card).join('')}</div>`
            : '';
        })
        .join('') || empty('No rooms with this status.');
  }
  $('#tab-housekeeping').addEventListener('click', (e) => {
    const c = e.target.closest('[data-hkf]');
    if (!c) return;
    hkFilter = hkFilter === c.dataset.hkf ? '' : c.dataset.hkf;
    renderHousekeeping();
  });
  $('#tab-housekeeping').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-hk]');
    if (!sel) return;
    sel.disabled = true;
    try {
      let note = '';
      if (sel.value === 'Under Maintenance') note = (window.prompt('What is the problem? (optional, housekeeping and maintenance will see this)', '') || '').trim();
      const hk = await api('hk_set', {}, { room_no: sel.dataset.hk, status: sel.value, note });
      toast(`Room ${sel.dataset.hk}: ${sel.value}`);
      if (hk.moved && hk.moved.length) toast(`${hk.moved.length} upcoming booking(s) moved to another room.`);
      if (hk.needs_attention && hk.needs_attention.length) fail(new Error(`${hk.needs_attention.join(', ')} still booked in this room and no other room is free. Check Notifications.`));
    } catch (ex) {
      fail(ex);
    }
    loadHousekeeping().catch(fail);
  });

  /* ---------------------------------------------------------
     Notifications: pop-ups for new bookings, payments and confirmations
  --------------------------------------------------------- */
  const NK = {
    booking: ['New booking', 'nk-booking'],
    payment: ['Payment', 'nk-payment'],
    confirmed: ['Confirmed', 'nk-confirmed'],
    cancel: ['Cancelled', 'nk-cancel'],
    chat: ['Chat', 'nk-chat'],
    maint: ['Room problem', 'nk-cancel'],
    hk_ready: ['Room ready', 'nk-confirmed'],
  };
  const store = {
    get: (k, d) => {
      try {
        const v = localStorage.getItem(k);
        return v === null ? d : v;
      } catch (_) {
        return d;
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem(k, v);
      } catch (_) {
        /* private mode: ignore */
      }
    },
  };
  const READ_KEY = 'bv_notif_read';
  const SOUND_KEY = 'bv_notif_sound';
  let nRows = [];          // latest notifications, newest first
  let nTop = 0;            // highest id already shown as a pop-up
  let nRead = 0;           // highest id the staff member has read
  let nFirst = true;
  let hkProblems = null;
  let titleBase = document.title;
  const pad2 = (n) => String(n).padStart(2, '0');
  const ago = (s) => {
    const t = new Date(s.replace(' ', 'T'));
    const m = Math.round((Date.now() - t.getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.floor(m / 60) + ' hr ago';
    return t.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
  };
  const soundOn = () => store.get(SOUND_KEY, '1') === '1';

  let audioCtx = null;
  // Browsers only allow sound after the page was clicked once, so get the audio ready on the first click.
  document.addEventListener(
    'pointerdown',
    () => {
      try {
        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') audioCtx.resume();
      } catch (_) {
        /* no audio support: ignore */
      }
    },
    { once: true },
  );
  function ding() {
    if (!soundOn()) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t = audioCtx.currentTime;
      [880, 1175].forEach((freq, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t + i * 0.16);
        g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.16 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.35);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(t + i * 0.16);
        o.stop(t + i * 0.16 + 0.4);
      });
    } catch (_) {
      /* the browser blocked sound until the page is clicked: ignore */
    }
  }

  function popup(n) {
    const [label, cls] = NK[n.kind] || ['Update', 'nk-booking'];
    const el = document.createElement('div');
    el.className = 'popup ' + cls;
    el.setAttribute('role', 'alert');
    el.innerHTML = `<div class="pb" ${n.reservation_id ? `data-open="${esc(n.reservation_id)}"` : n.kind === 'chat' ? 'data-gochat="1"' : n.kind === 'maint' || n.kind === 'hk_ready' ? 'data-gohk="1"' : ''}>
        <small>${esc(label)} · just now</small>
        <b>${esc(n.title)}</b>
        <span>${esc(n.body)}</span>
      </div>
      <button type="button" class="px" aria-label="Dismiss">×</button>`;
    const kill = () => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 250);
    };
    el.querySelector('.px').addEventListener('click', (ev) => {
      ev.stopPropagation();
      kill();
    });
    el.querySelector('.pb').addEventListener('click', kill);
    $('#popups').appendChild(el);
    while ($('#popups').children.length > 4) $('#popups').firstChild.remove();
    setTimeout(kill, 12000);
  }

  function renderNotifs() {
    const unread = nRows.filter((n) => n.id > nRead).length;
    const b = $('#bellN');
    b.hidden = !unread;
    b.textContent = unread > 9 ? '9+' : unread;
    document.title = unread ? `(${unread}) ${titleBase}` : titleBase;
    $('#notifSound').textContent = 'Sound: ' + (soundOn() ? 'on' : 'off');
    $('#notifList').innerHTML = nRows.length
      ? nRows
          .map((n) => {
            const [label, cls] = NK[n.kind] || ['Update', 'nk-booking'];
            return `<button type="button" class="nitem ${cls} ${n.id > nRead ? 'new' : ''}" ${n.reservation_id ? `data-open="${esc(n.reservation_id)}"` : n.kind === 'chat' ? 'data-gochat="1"' : n.kind === 'maint' || n.kind === 'hk_ready' ? 'data-gohk="1"' : ''}>
              <span class="nt"><b>${esc(n.title)}</b><span>${esc(n.body)}</span><small>${esc(label)} · ${ago(n.created_at)}</small></span>
            </button>`;
          })
          .join('')
      : '<p class="empty">Nothing yet. New bookings and payments show up here.</p>';
  }

  async function pollNotifs() {
    let d;
    try {
      d = await api('notifications');
    } catch (_) {
      return;   // a short network hiccup must not bother the staff
    }
    nRows = d.rows;
    $('#chatDot').hidden = !d.chat_unread;
    $('#hkDot').hidden = !d.hk_problems;   // red dot on the Housekeeping tab while a room has a reported problem
    if (d.hk_problems !== hkProblems) {    // a problem was reported or fixed: refresh the room list if it is open
      hkProblems = d.hk_problems;
      if (current === 'housekeeping') load('housekeeping');
    }
    if (nFirst) {
      nFirst = false;
      nTop = d.max;
      nRead = Number(store.get(READ_KEY, d.max));   // first visit: start with a clean bell
      const unread = nRows.filter((n) => n.id > nRead).length;
      if (unread) popup({ kind: 'booking', title: `${unread} new notification${unread > 1 ? 's' : ''}`, body: 'Tap the bell to see what happened while you were away.' });
    } else {
      const fresh = nRows.filter((n) => n.id > nTop).reverse();   // oldest first
      if (fresh.length) {
        nTop = d.max;
        fresh.slice(-3).forEach(popup);
        if (fresh.length > 3) popup({ kind: 'booking', title: `+${fresh.length - 3} more`, body: 'Open the bell to see them all.' });
        ding();
        // keep the screen the staff member is looking at up to date
        if (!dlg.open && LIVE_TABS.includes(current)) load(current);
      }
    }
    renderNotifs();
  }

  (() => {
    const wrap = $('#notif');
    const setOpen = (open) => {
      wrap.classList.toggle('open', open);
      $('#bellBtn').setAttribute('aria-expanded', open);
      if (open) renderNotifs();
    };
    $('#bellBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(!wrap.classList.contains('open'));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#notifPanel') || e.target.closest('.nitem')) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setOpen(false);
    });
    $('#notifRead').addEventListener('click', () => {
      nRead = nRows.length ? Math.max(...nRows.map((n) => n.id)) : nTop;
      store.set(READ_KEY, nRead);
      renderNotifs();
    });
    $('#notifSound').addEventListener('click', () => {
      store.set(SOUND_KEY, soundOn() ? '0' : '1');
      renderNotifs();
      if (soundOn()) ding();
    });
    // opening the list counts as reading it
    $('#bellBtn').addEventListener('click', () => {
      if (wrap.classList.contains('open') && nRows.length) {
        nRead = Math.max(...nRows.map((n) => n.id));
        store.set(READ_KEY, nRead);
        setTimeout(() => {
          $('#bellN').hidden = true;
          document.title = titleBase;
        }, 0);
      }
    });
    pollNotifs();
    setInterval(pollNotifs, 8000);
  })();

  async function loadGuests() {
    const rows = await api('guests', { q: $('#guestSearch').value.trim() });
    const cols = IS_SUPER ? 6 : 5;
    $('#guestBody').innerHTML = rows.length
      ? rows
          .map(
            (g) => `<tr>
      <td><b>${esc(g.full_name)}</b></td>
      <td>${esc(g.phone || '')}<small>${esc(g.email || '')}</small></td>
      <td class="r">${g.bookings}</td>
      ${IS_SUPER ? `<td class="r">${peso(g.booked_value)}</td>` : ''}
      <td>${g.last_visit ? fmt(g.last_visit) : '—'}</td>
      <td class="acts"><button type="button" class="btn sm" data-guest="${esc(g.full_name)}">View bookings</button></td>
    </tr>`,
          )
          .join('')
      : `<tr><td colspan="${cols}">${empty('No guests found.')}</td></tr>`;
  }
  let guestTimer;
  $('#guestSearch').addEventListener('input', () => {
    clearTimeout(guestTimer);
    guestTimer = setTimeout(() => load('guests'), 250);
  });
  $('#guestBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-guest]');
    if (!b) return;
    $('#resSearch').value = b.dataset.guest;
    $$('#resChips .chip').forEach((c) => c.classList.toggle('on', c.dataset.status === ''));
    location.hash = '#reservations';
  });

  /* ---------------------------------------------------------
     Reports (Super Admin)
  --------------------------------------------------------- */
  const monthLabel = (m) =>
    new Date(m + '-01T00:00:00').toLocaleDateString('en-PH', { month: 'short', year: 'numeric' });

  async function loadReport() {
    if (!IS_SUPER) return;
    const d = await api('report', { from: $('#rpFrom').value, to: $('#rpTo').value });
    const t = d.totals;
    rpRange = { from: d.from, to: d.to };
    const cards = [
      ['all', 'Total reservations', t.all_count, 'All requests in this period'],
      ['confirmed', 'Confirmed bookings', t.confirmed, 'Approved, checked-in and completed'],
      ['revenue', 'Booked revenue', peso(t.booked_revenue), 'Rooms + room service'],
      ['collected', 'Collected', peso(t.collected), 'Net of refunds'],
      ['outstanding', 'Outstanding balance', peso(t.outstanding), 'Still to collect'],
      ['cancelled', 'Cancelled', t.cancelled, 'Cancelled and no-show'],
      ['forfeited', 'Forfeited downpayments', peso(t.forfeited), 'Non-refundable cancellations'],
      ['refunded', 'Refunded', peso(t.refunded), 'Given back to guests'],
      ['deposit_refunded', 'Deposits refunded', peso(t.deposit_refunded), 'Security deposits returned to guests'],
    ];
    $('#rpStats').innerHTML = cards
      .map(
        ([k, l, v, h]) =>
          `<button type="button" class="stat link" data-rp="${k}" data-title="${esc(l)}" title="Show the ${esc(l.toLowerCase())} behind this number"><small>${l}</small><b>${esc(v)}</b><span>${h} <i>→</i></span></button>`,
      )
      .join('');
    // security deposits: refundable money held, collected, returned and kept in this period
    const ds = d.deposit.sum;
    $('#rpDepStats').innerHTML = [
      ['Held right now', peso(ds.held), 'Still to be returned'],
      ['Collected', peso(ds.collected), 'Received in this period'],
      ['Returned', peso(ds.returned), 'Given back to guests'],
      ['Kept', peso(ds.kept), 'Damage or loss (income)'],
    ].map(([l, v, h]) => `<div class="stat"><small>${l}</small><b>${esc(v)}</b><span>${h}</span></div>`).join('');
    $('#rpDepBody').innerHTML = d.deposit.rows.length
      ? d.deposit.rows.map((x) => `<tr class="link" tabindex="0" data-open="${esc(x.reservation_id)}"><td>${fmtDateTime(x.created_at)}</td><td>${esc(x.reservation_id)}</td><td>${esc(x.guest_name || '')}</td><td>${esc(DEP_KIND[x.kind] || x.kind)}</td><td>${esc([x.method, x.note].filter(Boolean).join(' · '))}</td><td>${esc(x.staff || '')}</td><td class="r">${x.kind === 'returned' ? '−' : ''}${peso(x.amount)}</td></tr>`).join('')
      : `<tr><td colspan="7">${empty('No deposits in this period.')}</td></tr>`;
    $('#rpDetail').hidden = true;
    cashData = d;
    drawCash();
    bookedData = d;
    drawBooked();

    $('#rpRooms').innerHTML = d.by_room.length
      ? d.by_room
          .map(
            (r) =>
              `<tr class="link" tabindex="0" data-rp="revenue" data-unit="${esc(r.name)}" data-title="${esc(r.name)}"><td>${esc(r.name)}</td><td class="r">${r.bookings}</td><td class="r">${r.nights}</td><td class="r">${peso(r.revenue)}</td></tr>`,
          )
          .join('')
      : `<tr><td colspan="4">${empty('No data.')}</td></tr>`;
    $('#rpStatus').innerHTML = d.by_status.length
      ? d.by_status
          .map(
            (s) =>
              `<tr class="link" tabindex="0" data-rp="all" data-status="${esc(s.status)}" data-title="${esc(LABEL[s.status] || s.status)} bookings"><td>${badge(s.status)}</td><td class="r">${s.bookings}</td><td class="r">${peso(s.amount)}</td></tr>`,
          )
          .join('')
      : `<tr><td colspan="3">${empty('No data.')}</td></tr>`;
  }

  /* Booked revenue graph per day / week / month (a line chart drawn as SVG, no library) */
  let bookedData = null;
  let bookedView = 'month';
  function drawBooked() {
    if (!bookedData) return;
    $$('#rpBooked [data-booked]').forEach((b) => b.classList.toggle('primary', b.dataset.booked === bookedView));
    const box = $('#rpBookedChart');
    const rows = bookedData['booked_' + bookedView] || [];
    if (!rows.length) {
      box.innerHTML = empty('No confirmed bookings in this period.');
      return;
    }
    const label = (p) => (bookedView === 'month' ? monthLabel(p) : fmtShort(p));
    const full = (p) =>
      bookedView === 'day' ? fmt(p) : bookedView === 'week' ? 'Week of ' + fmt(p) : monthLabel(p);
    const span = (p) => {
      let a = p,
        b = p;
      if (bookedView === 'week') b = addDays(p, 6);
      if (bookedView === 'month') {
        a = p + '-01';
        const e = new Date(+p.slice(0, 4), +p.slice(5, 7), 0);
        b = p + '-' + String(e.getDate()).padStart(2, '0');
      }
      return [a < bookedData.from ? bookedData.from : a, b > bookedData.to ? bookedData.to : b];
    };
    const short = (v) => '₱' + (v >= 1e6 ? +(v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? +(v / 1e3).toFixed(1) + 'k' : Math.round(v));
    const bw = bookedView === 'day' ? 30 : 60;
    const L = 58, T = 24, B = 40, H = 300;
    const W = Math.max(520, L + rows.length * bw + 12);
    const top = Math.max(1, ...rows.map((r) => num(r.revenue)));
    const mag = Math.pow(10, Math.floor(Math.log10(top)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => top / st <= 5) || mag * 10;
    const max = Math.ceil(top / step) * step;
    const y = (v) => T + (H - T - B) * (1 - v / max);
    const px = (i) => L + i * bw + bw / 2;
    const pts = rows.map((r, i) => [px(i), y(num(r.revenue))]);
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Booked revenue per ${bookedView}" style="display:block;max-width:none">`;
    for (let v = 0; v <= max + 0.001; v += step)
      svg += `<line x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-dasharray="${v ? '3 4' : '0'}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${short(v)}</text>`;
    if (pts.length > 1) {
      const line = pts.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
      svg += `<polygon points="${px(0).toFixed(1)},${y(0)} ${line} ${px(rows.length - 1).toFixed(1)},${y(0)}" fill="var(--olive)" opacity="0.12"/>`;
      svg += `<polyline points="${line}" fill="none" stroke="var(--olive)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    const every = Math.ceil(46 / bw);
    const dot = rows.length > 40 ? 3 : 5;
    rows.forEach((r, i) => {
      const v = num(r.revenue), [cx, cy] = pts[i];
      const [a, b] = span(r.period);
      svg += `<g class="link" tabindex="0" role="button" data-rp="revenue" data-from="${esc(a)}" data-to="${esc(b)}" data-title="Booked revenue · ${esc(full(r.period))}" style="cursor:pointer"><title>${esc(full(r.period))}: ${peso(v)} · ${r.bookings} booking${r.bookings == 1 ? '' : 's'}</title><circle cx="${cx}" cy="${cy}" r="14" fill="transparent"/><circle cx="${cx}" cy="${cy}" r="${dot}" fill="#fff" stroke="var(--olive)" stroke-width="2.5"/></g>`;
      if (bw >= 60 && rows.length <= 24) svg += `<text x="${cx}" y="${cy - 12}" text-anchor="middle" font-size="11" fill="var(--ink)" stroke="#fffdf8" stroke-width="4" paint-order="stroke" stroke-linejoin="round">${short(v)}</text>`;
      if (i % every === 0) svg += `<text x="${cx}" y="${H - B + 18}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(label(r.period))}</text>`;
    });
    box.innerHTML = svg + '</svg>';
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#rpBooked [data-booked]');
    if (!b) return;
    bookedView = b.dataset.booked;
    drawBooked();
  });

  /* Revenue collected per day / week / month (cash received, refunds deducted) */
  let cashData = null;
  let cashView = 'day';
  function drawCash() {
    if (!cashData) return;
    $$('#rpCash [data-cash]').forEach((b) => b.classList.toggle('primary', b.dataset.cash === cashView));
    $('#rpCashHead').textContent = { day: 'Day', week: 'Week', month: 'Month' }[cashView];
    const rows = cashData['cash_' + cashView] || [];
    const label = (p) =>
      cashView === 'day' ? fmt(p) : cashView === 'week' ? fmtShort(p) + ' – ' + fmtShort(addDays(p, 6)) : monthLabel(p);
    // the payments behind a row, kept inside the dates chosen above
    const span = (p) => {
      let a = p,
        b = p;
      if (cashView === 'week') b = addDays(p, 6);
      if (cashView === 'month') {
        a = p + '-01';
        const e = new Date(+p.slice(0, 4), +p.slice(5, 7), 0);
        b = p + '-' + String(e.getDate()).padStart(2, '0');
      }
      return [a < cashData.from ? cashData.from : a, b > cashData.to ? cashData.to : b];
    };
    const total = rows.reduce((t, r) => t + num(r.revenue), 0);
    $('#rpCashBody').innerHTML = rows.length
      ? rows
          .map((r) => {
            const [a, b] = span(r.period);
            return `<tr class="link" tabindex="0" data-rp="collected" data-from="${esc(a)}" data-to="${esc(b)}" data-title="Payments · ${esc(label(r.period))}"><td>${esc(label(r.period))}</td><td class="r">${r.payments}</td><td class="r">${peso(r.revenue)}</td></tr>`;
          })
          .join('') +
        `<tr><td><b>Total</b></td><td class="r"><b>${rows.reduce((t, r) => t + Number(r.payments), 0)}</b></td><td class="r"><b>${peso(total)}</b></td></tr>`
      : `<tr><td colspan="3">${empty('No payments in this period.')}</td></tr>`;
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#rpCash [data-cash]');
    if (!b) return;
    cashView = b.dataset.cash;
    drawCash();
  });

  /* Click a report card, month bar, room row or status row to see the bookings (or payments) behind the number */
  let rpRange = { from: '', to: '' };
  async function showReportDetail(el) {
    const box = $('#rpDetail');
    const params = { ...rpRange, kind: el.dataset.rp };
    if (el.dataset.from && el.dataset.to) Object.assign(params, { from: el.dataset.from, to: el.dataset.to });
    ['month', 'unit', 'status'].forEach((k) => el.dataset[k] && (params[k] = el.dataset[k]));
    $$('#rpStats .stat').forEach((c) => c.classList.toggle('on', c === el));
    box.hidden = false;
    box.innerHTML = `<h2>${esc(el.dataset.title)}</h2>${empty('Loading…')}`;
    let d;
    try {
      d = await api('report_detail', params);
    } catch (err) {
      box.innerHTML = `<h2>${esc(el.dataset.title)}</h2>${empty(esc(err.message || 'Could not load this list.'))}`;
      return;
    }
    let body;
    if (d.deposits) {
      const sum = d.deposits.reduce((t, x) => t + num(x.amount), 0);
      const kept = d.deposits.reduce((t, x) => t + num(x.kept), 0);
      body = d.deposits.length
        ? `<table class="plain"><thead><tr><th>When</th><th>Reservation</th><th>Guest</th><th>Room</th><th>Method</th><th>Reference</th><th>By</th><th class="r">Kept (damage / loss)</th><th class="r">Refunded</th></tr></thead><tbody>${d.deposits
            .map(
              (x) =>
                `<tr class="link" tabindex="0" data-open="${esc(x.reservation_id)}"><td>${fmtDateTime(x.created_at)}</td><td>${esc(x.reservation_id)}</td><td>${esc(x.guest_name || '')}</td><td>${esc(uName(x.unit))}${x.room_no && x.unit !== 'Event Hall' ? ' · ' + esc(x.room_no) : ''}</td><td>${esc(x.method || '')}</td><td>${esc((x.note || '').replace(/^Ref /, ''))}</td><td>${esc(x.staff || '')}</td><td class="r">${num(x.kept) > 0 ? peso(x.kept) : '–'}</td><td class="r">${peso(x.amount)}</td></tr>`,
            )
            .join('')}</tbody><tfoot><tr><td colspan="7"><b>${d.deposits.length} deposit${d.deposits.length === 1 ? '' : 's'} refunded</b></td><td class="r"><b>${peso(kept)}</b></td><td class="r"><b>${peso(sum)}</b></td></tr></tfoot></table>`
        : empty('No security deposits were refunded in this period.');
    } else if (d.payments) {
      const sum = d.payments.reduce((t, p) => t + num(p.amount), 0);
      body = d.payments.length
        ? `<table class="plain"><thead><tr><th>When</th><th>Reservation</th><th>Guest</th><th>Type</th><th>Method</th><th>Reference</th><th class="r">Amount</th></tr></thead><tbody>${d.payments
            .map(
              (p) =>
                `<tr class="link" tabindex="0" data-open="${esc(p.reservation_id)}"><td>${fmtDateTime(p.created_at)}</td><td>${esc(p.reservation_id)}</td><td>${esc(p.guest_name)}</td><td>${esc(({ downpayment: 'Downpayment', balance: 'Balance', refund: 'Refund' })[p.kind] || p.kind)}</td><td>${esc(p.method)}</td><td>${esc(p.reference || '')}</td><td class="r">${peso(p.amount)}</td></tr>`,
            )
            .join('')}</tbody><tfoot><tr><td colspan="6"><b>Net total</b></td><td class="r"><b>${peso(sum)}</b></td></tr></tfoot></table>`
        : empty('No payments in this period.');
    } else {
      const t = (k) => d.rows.reduce((a, r) => a + num(r[k]), 0);
      body = d.rows.length
        ? `<table class="plain"><thead><tr><th>Reservation</th><th>Guest</th><th>Room</th><th>Stay</th><th>Status</th><th class="r">Room</th><th class="r">Room service</th><th class="r">Paid</th><th class="r">Balance</th></tr></thead><tbody>${d.rows
            .map(
              (r) =>
                `<tr class="link" tabindex="0" data-open="${esc(r.id)}"><td>${esc(r.id)}</td><td>${esc(r.guest_name)}</td><td>${esc(uName(r.unit))}${r.room_no && r.unit !== 'Event Hall' ? ' · ' + esc(r.room_no) : ''}</td><td>${fmtShort(r.check_in)} → ${fmtShort(r.check_out)}</td><td>${badge(r.status)}</td><td class="r">${peso(r.total)}</td><td class="r">${peso(r.rs)}</td><td class="r">${peso(r.paid)}</td><td class="r">${['cancelled', 'no_show'].includes(r.status) ? '–' : num(r.balance) > 0 ? `<b class="owed">${peso(r.balance)}</b>` : 'Paid'}</td></tr>`,
            )
            .join('')}</tbody><tfoot><tr><td colspan="5"><b>${d.rows.length} booking${d.rows.length === 1 ? '' : 's'}</b></td><td class="r"><b>${peso(t('total'))}</b></td><td class="r"><b>${peso(t('rs'))}</b></td><td class="r"><b>${peso(t('paid'))}</b></td><td class="r"><b>${peso(t('balance'))}</b></td></tr></tfoot></table>`
        : empty('Nothing to show for this card in the chosen dates.');
    }
    box.innerHTML = `<div class="row" style="justify-content:space-between"><h2>${esc(el.dataset.title)}</h2><button type="button" class="btn sm" id="rpDetailX">Close</button></div><div class="tablewrap">${body}</div>`;
    $('#rpDetailX').onclick = () => {
      box.hidden = true;
      $$('#rpStats .stat').forEach((c) => c.classList.remove('on'));
    };
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-rp]');
    if (el && IS_SUPER) showReportDetail(el);
  });
  document.addEventListener('keydown', (e) => {
    const el = e.target.closest && e.target.closest('[data-rp]');
    if (el && IS_SUPER && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      showReportDetail(el);
    }
  });

  if (IS_SUPER) {
    $('#rpFrom').value = new Date().getFullYear() + '-01-01';
    $('#rpTo').value = todayISO();
    $('#rpGo').addEventListener('click', () => load('reports'));
    $('#rpCsv').addEventListener('click', () => {
      location.href =
        'api.php?' +
        new URLSearchParams({
          action: 'export_csv',
          from: $('#rpFrom').value,
          to: $('#rpTo').value,
        });
    });
  }


  /* ---------------------------------------------------------
     Room service (front desk + super admin)
  --------------------------------------------------------- */
  const RS_ACTS = {
    New: [['In progress', 'Start'], ['Done', 'Done'], ['Cancelled', 'Cancel']],
    'In progress': [['Done', 'Done'], ['Cancelled', 'Cancel']],
  };
  async function loadService() {
    const d = await api('rs_list');
    const open = d.rows.filter((q) => ['New', 'In progress'].includes(q.status)).length;
    $('#rsDot').hidden = !open;
    const st = (s) => ({ New: 'pending', 'In progress': 'approved', Done: 'completed', Cancelled: 'cancelled' })[s] || 'pending';
    $('#rsBody').innerHTML = d.rows.length
      ? d.rows
          .map((q) => {
            const k = (d.kinds[q.kind] || { label: q.kind }).label;
            const items = q.items.map((i) => `${i.qty} × ${esc(i.name)}`).join('<br>');
            const acts = (RS_ACTS[q.status] || [])
              .map(([to, label]) => `<button type="button" class="btn sm ${to === 'Cancelled' ? 'danger' : ''}" data-rs="${q.id}" data-to="${to}">${label}</button>`)
              .join('');
            return `<tr>
        <td>${fmtDateTime(q.created_at)}</td>
        <td><b>${esc(q.room_no || '')}</b><small>${esc(q.reservation_id)}</small></td>
        <td>${esc(q.name)}</td>
        <td>${esc(k)}</td>
        <td>${items}${q.note ? `<small>Note: ${esc(q.note)}</small>` : ''}</td>
        <td class="r">${num(q.total) ? peso(q.total) : '—'}</td>
        <td><span class="badge ${st(q.status)}">${esc(q.status)}</span></td>
        <td class="acts">${acts}</td>
      </tr>`;
          })
          .join('')
      : `<tr><td colspan="8">${empty('No room service requests yet.')}</td></tr>`;
  }
  $('#rsBody').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rs]');
    if (!b) return;
    try {
      await api('rs_status', {}, { id: Number(b.dataset.rs), status: b.dataset.to });
      load('service');
    } catch (ex) {
      fail(ex);
    }
  });


  /* ---------------------------------------------------------
     Customer chat (website chat bubble <-> front desk)
  --------------------------------------------------------- */
  let chatId = 0;       // conversation that is open
  let chatLast = 0;     // id of the last message shown
  let chatMeta = null;
  const chatTime = (s) => (s ? new Date(s.replace(' ', 'T')).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '');
  const chatWho = (m) => (m.sender === 'guest' ? 'Guest' : m.sender === 'staff' ? esc(m.staff_name || 'Staff') : 'Assistant');

  async function loadChat() {
    const d = await api('chat_list');
    const unread = d.rows.filter((t) => t.status === 'open' && +t.unread_staff > 0).length;
    $('#chatDot').hidden = !unread;
    $('#chatList').innerHTML = d.rows.length
      ? d.rows
          .map(
            (t) => `<button type="button" role="listitem" class="chat-item ${+t.id === chatId ? 'on' : ''} ${t.status === 'closed' ? 'closed' : ''}" data-chat="${t.id}">
              <span class="ci-top"><b>${esc(t.guest_name)}</b>${+t.unread_staff > 0 && t.status === 'open' ? `<i class="ci-n">${+t.unread_staff}</i>` : ''}</span>
              <span class="ci-body">${esc(t.last_body || '')}</span>
              <small>${t.mode === 'staff' ? '<span class="tag-staff">Staff</span>' : '<span class="tag-bot">Assistant</span>'}${t.status === 'closed' ? ' · Closed' : ''} · ${fmtDateTime(t.last_at)}</small>
            </button>`,
          )
          .join('')
      : empty('No chats yet. Messages from the website chat appear here.');
    if (chatId) await refreshChat();
  }

  function drawChatMsgs(rows, replace) {
    const box = $('#chatMsgs');
    const stick = replace || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const html = rows
      .map((m) => `<div class="cm ${m.sender}"><small>${chatWho(m)} · ${chatTime(m.created_at)}</small><div>${esc(m.body).replace(/\n/g, '<br>')}</div></div>`)
      .join('');
    if (replace) box.innerHTML = html;
    else box.insertAdjacentHTML('beforeend', html);
    if (rows.length) chatLast = +rows[rows.length - 1].id;
    if (stick) box.scrollTop = box.scrollHeight;
  }

  function paintChatHead(t) {
    chatMeta = t;
    $('#chatWho').textContent = t.guest_name;
    $('#chatSub').textContent = (t.guest_email ? t.guest_email + ' · ' : t.customer_id ? '' : 'Not logged in · ') + (t.mode === 'staff' ? 'You are handling this chat' : 'The assistant is answering');
    $('#chatBot').hidden = t.mode !== 'staff';
    $('#chatClose').textContent = t.status === 'closed' ? 'Reopen chat' : 'Close chat';
    const bk = $('#chatBk');
    bk.hidden = !t.balances;
    bk.textContent = t.balances ? 'Guest bookings\n' + t.balances : '';
  }

  async function openChat(id) {
    chatId = +id;
    chatLast = 0;
    $('#chatEmpty').hidden = true;
    $('#chatView').hidden = false;
    const d = await api('chat_thread', { id: chatId, after: 0 });
    paintChatHead(d.thread);
    drawChatMsgs(d.messages, true);
    $$('.chat-item').forEach((b) => b.classList.toggle('on', +b.dataset.chat === chatId));
    $('#chatText').focus();
  }

  async function refreshChat() {
    if (!chatId) return;
    const d = await api('chat_thread', { id: chatId, after: chatLast });
    paintChatHead(d.thread);
    if (d.messages.length) drawChatMsgs(d.messages, false);
  }

  $('#chatList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chat]');
    if (b) openChat(b.dataset.chat).then(loadChat).catch(fail);
  });
  $('#chatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('#chatText').value.trim();
    if (!text || !chatId) return;
    try {
      await api('chat_reply', {}, { id: chatId, text });
      $('#chatText').value = '';
      await refreshChat();
      loadChat();
    } catch (ex) {
      fail(ex);
    }
  });
  $('#chatText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('#chatForm').requestSubmit();
    }
  });
  $('#chatBot').addEventListener('click', async () => {
    try {
      await api('chat_mode', {}, { id: chatId, mode: 'bot' });
      await refreshChat();
      loadChat();
    } catch (ex) {
      fail(ex);
    }
  });
  $('#chatClose').addEventListener('click', async () => {
    try {
      await api('chat_mode', {}, { id: chatId, mode: chatMeta && chatMeta.status === 'closed' ? 'open' : 'closed' });
      await refreshChat();
      loadChat();
    } catch (ex) {
      fail(ex);
    }
  });
  // open the chat tab when a chat notification is clicked
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-gochat]')) location.hash = '#chat';
    if (e.target.closest('[data-gohk]')) location.hash = '#housekeeping';
  });
  // faster refresh while the chat tab is open (the other tabs refresh every 30 seconds)
  setInterval(() => {
    if (!document.hidden && current === 'chat') load('chat');
  }, 4000);

  /* ---------------------------------------------------------
     Manage (Super Admin): rooms, prices, accounts, menu, reviews, log
  --------------------------------------------------------- */
  // Manage is split into small topics. Only one is shown at a time, so each screen is short and clear.
  let mgTab = 'payment';
  let mgData = null;
  const MG = [
    ['payment', 'Payment', 'QR codes (QR Ph, Maya, GCash) guests pay to'],
    ['prices', 'Room rates', 'Prices per night, downpayment'],
    ['rooms', 'Rooms', 'Room numbers and floors'],
    ['roominfo', 'Room details', 'Photos, description and features'],
    ['menu', 'Food menu', 'Items and prices for room service'],
    ['staff', 'Staff', 'Receptionist logins'],
    ['reviews', 'Reviews', 'Guest reviews on the website'],
    ['log', 'Activity log', 'Recent staff and guest activity'],
  ];
  /* ---------- Room details: photo thumbnails (delete, make cover, add) ---------- */
  const phThumb = (path, data) => `<div class="ph" ${data ? '' : `data-path="${esc(path)}"`}><img src="${data ? data : '../' + esc(path)}" alt=""><div class="ph-act"><span class="ph-badge">Cover photo</span><button type="button" class="btn sm" data-ph-first>Make cover</button><button type="button" class="btn sm danger" data-ph-del>Delete</button></div></div>`;
  const phRefresh = () => {}; // the cover badge / Make cover button are switched by CSS (:first-child)
  // Shrink big phone photos in the browser first, so uploads stay small and fast
  function shrinkPhoto(file, max = 1600) {
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, max / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = Math.round(im.width * k);
        c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        ok(c.toDataURL('image/jpeg', 0.85));
      };
      im.onerror = () => {
        URL.revokeObjectURL(url);
        no(new Error('One of the files is not a picture that can be read.'));
      };
      im.src = url;
    });
  }
  async function loadManage() {
    if (!IS_SUPER) return;
    mgData = await api('manage');
    renderManage();
  }
  function renderManage() {
    const d = mgData;
    const tbl = (head, rows, none) =>
      `<div class="table-wrap"><table class="wide"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${
        rows.length ? rows.join('') : `<tr><td colspan="${head.length}">${empty(none)}</td></tr>`
      }</tbody></table></div>`;
    const unitOpts = META.units.map((u) => `<option value="${esc(u.code)}">${esc(uName(u.code))}</option>`).join('');
    const head = (t, sub) => `<h2>${t}</h2><p class="sub">${sub}</p>`;
    const panels = {
      payment: `
        ${head('Payment', 'This is what guests see on the payment page. They pick QR Ph, Maya or GCash, scan that QR, pay, and send the reference number. You confirm it on the Overview page.')}
        <form class="inline-form pay-form" data-m="payment">
          <div class="qr-grid">${[
            ['qrph', 'QR Ph', 'Works with any bank or e-wallet'],
            ['maya', 'Maya', 'Maya QR'],
            ['gcash', 'GCash', 'GCash QR'],
          ]
            .map(
              ([k, t, h]) => `<div class="qr-card">
              <h3>${t}</h3><small class="hint">${h}</small>
              <div class="qr-box">
                ${
                  d.pay.qrs[k]
                    ? `<img src="../${esc(d.pay.qrs[k])}" alt="Current ${t} QR">
                       <button type="button" class="btn sm danger" data-qr-del="${k}">Delete QR</button>`
                    : '<div class="qr-none">No QR yet</div>'
                }
              </div>
              <label>${d.pay.qrs[k] ? 'Change' : 'Upload'} ${t} QR (PNG or JPG, up to 2 MB)<input type="file" name="qr_${k}" accept="image/png,image/jpeg,image/webp"></label>
            </div>`,
            )
            .join('')}</div>
          <label>Account name<input name="name" maxlength="100" value="${esc(d.pay.name)}"></label>
          <label>GCash number<input name="gcash_no" maxlength="100" value="${esc(d.pay.gcash_no)}"></label>
          <label>Maya number<input name="maya_no" maxlength="100" value="${esc(d.pay.maya_no)}"></label>
          <label>Bank account number<input name="number" maxlength="100" value="${esc(d.pay.number)}"></label>
          <small class="hint">Guests who pick a method see that method's QR. If a GCash or Maya number is left empty, the bank account no. is shown instead. A method with no QR shows only its number.</small>
          <button class="btn primary" type="submit">Save</button>
        </form>`,
      prices: `
        ${head('Prices &amp; rules', 'Change the nightly rate of any room type and press <b>Save</b>. New rates apply to new bookings right away, on this portal and on the guest website. Bookings already made keep the price they were booked at.')}
        <h3 class="add-h">Room rates</h3>
        <div class="rate-list">${d.units
          .map((u) => {
            const hall = u.type === 'hall';
            const hasExtra = Number(u.max_capacity) > Number(u.base_capacity);
            const extraLabel = hall ? `Extra guest fee (over ${u.base_capacity})` : `Extra guest fee (over ${u.base_capacity})`;
            return `<form class="rate-row" data-m="unit_rate">
              <input type="hidden" name="code" value="${esc(u.code)}">
              <div class="rate-name"><b>${esc(u.code)}</b><small>${hall ? 'Event Hall · per night' : u.type === 'fam' ? 'Family Room · per night' : 'Standard Room · per night'} · up to ${u.max_capacity} guests</small></div>
              <label>${'Rate per night (₱)'}<input type="number" name="rate" min="1" max="1000000" step="1" required value="${num(u.rate)}"></label>
              ${hasExtra ? `<label>${extraLabel} (₱)<input type="number" name="extra_fee" min="0" max="100000" step="1" required value="${num(u.extra_fee)}"></label>` : '<span class="rate-na">No extra guest fee</span>'}
              <button class="btn sm primary" type="submit">Save</button>
            </form>`;
          })
          .join('')}</div>
        <h3 class="add-h">Downpayment and security deposit</h3>
        <form class="inline-form" data-m="settings">
          <label>Downpayment (% of the total)<input type="number" name="dp_pct" min="1" max="100" value="${d.dp_pct}"></label>
          <label>Security deposit per room (₱, refundable)<input type="number" name="deposit_room" min="0" max="100000" step="1" value="${num(d.deposit_room)}"></label>
          <label>Security deposit for the Event Hall (₱, refundable)<input type="number" name="deposit_hall" min="0" max="100000" step="1" value="${num(d.deposit_hall)}"></label>
          <button class="btn primary" type="submit">Save</button>
        </form>`,
      roominfo: `
        ${head('Room details', 'This is what guests see on the website: the room photos and the &ldquo;Learn more&rdquo; popup. You can change the description and features, delete photos, and upload new ones. Press <b>Save</b> on a room to apply your changes.')}
        <div class="ri-list">${d.room_info
          .map(
            (u) => `<form class="ri-card" data-m="unitinfo">
              <input type="hidden" name="code" value="${esc(u.code)}">
              <h3>${esc(u.code)} <small>${u.type === 'hall' ? 'Event Hall' : u.type === 'fam' ? 'Family Room' : 'Standard Room'}</small></h3>
              <label>Short tagline<input name="tagline" maxlength="120" value="${esc(u.tagline)}"></label>
              <label>Description<textarea name="description" rows="4" maxlength="1500">${esc(u.description)}</textarea></label>
              <label>Room features <small>(one per line)</small><textarea name="amenities" rows="7">${esc(u.amenities.join('\n'))}</textarea></label>
              <div class="ri-h"><b>Photos</b><small>The first photo is the cover on the website. Deleted photos are removed when you press Save.</small></div>
              <div class="ri-photos">${u.photos.map((p) => phThumb(p)).join('')}</div>
              <label>Add photos <small>(PNG, JPG or WEBP, up to ${8} per room)</small><input type="file" name="new_photos" accept="image/png,image/jpeg,image/webp" multiple></label>
              <button class="btn primary" type="submit">Save ${esc(u.code)}</button>
            </form>`,
          )
          .join('')}</div>`,
      rooms: `
        ${head('Rooms', 'Each room type has numbered rooms. Guests who book the same type get different room numbers.')}
        ${tbl(['Room type', 'Room no.', 'Floor', ''], d.rooms.map((m) => `<tr><td>${esc(uName(m.unit))}</td><td><b>${esc(m.room_no)}</b></td><td>${m.floor}</td><td class="acts">${Number(m.uses) ? '<small>has reservations</small>' : `<button class="btn sm danger" data-m-del="room_del" data-room="${esc(m.room_no)}" data-ask="Remove room ${esc(m.room_no)}?">Remove</button>`}</td></tr>`), 'No rooms.')}
        <h3 class="add-h">Add a room</h3>
        <form class="inline-form" data-m="room_add">
          <label>Room type<select name="unit">${unitOpts}</select></label>
          <label>Room no.<input name="room_no" required maxlength="20"></label>
          <label>Floor<input name="floor" type="number" min="0" max="99" value="1"></label>
          <button class="btn" type="submit">Add room</button>
        </form>`,
      menu: `
        ${head('Food menu', 'Change a name, category, price, ingredients or allergens and press <b>Save</b>. Guests see the ingredients and allergens in a small <b>?</b> next to each dish. <b>Hide</b> keeps the item but stops guests from ordering it.')}
        <div class="menu-list">${
          d.menu.length
            ? d.menu
                .map(
                  (m) => `<form class="menu-row ${Number(m.available) ? '' : 'off'}" data-m="menu_edit">
              <input type="hidden" name="id" value="${m.id}">
              <label>Item name<input name="name" required maxlength="80" value="${esc(m.name)}"></label>
              <label>Category<input name="category" required maxlength="30" value="${esc(m.category)}"></label>
              <label>Price (₱)<input name="price" type="number" min="1" step="1" required value="${num(m.price)}"></label>
              <label class="wide">Ingredients <small>(guests see this behind the ? , because of allergies)</small><input name="ingredients" maxlength="400" placeholder="e.g. chicken, soy sauce, vinegar, garlic, rice" value="${esc(m.ingredients || '')}"></label>
              <label class="wide">Allergens <small>(e.g. milk, egg, peanuts, shellfish, wheat, soy)</small><input name="allergens" maxlength="200" placeholder="e.g. soy, egg  ·  or: None known" value="${esc(m.allergens || '')}"></label>
              <span class="row-btns">
                <button class="btn sm primary" type="submit">Save</button>
                <button class="btn sm" type="button" data-m-del="menu_toggle" data-id="${m.id}">${Number(m.available) ? 'Hide' : 'Show'}</button>
                <button class="btn sm danger" type="button" data-m-del="menu_del" data-id="${m.id}" data-ask="Remove ${esc(m.name)} from the menu?">Remove</button>
              </span>
              ${Number(m.available) ? '' : '<small class="hint">Hidden from guests</small>'}
            </form>`,
                )
                .join('')
            : empty('The menu is empty.')
        }</div>
        <h3 class="add-h">Add a menu item</h3>
        <form class="inline-form" data-m="menu_add">
          <label>Item name<input name="name" required maxlength="80"></label>
          <label>Category<input name="category" required maxlength="30"></label>
          <label>Price (₱)<input name="price" type="number" min="1" step="1" required></label>
          <label>Ingredients<input name="ingredients" maxlength="400" placeholder="e.g. chicken, soy sauce, vinegar, garlic, rice"></label>
          <label>Allergens<input name="allergens" maxlength="200" placeholder="e.g. soy, egg"></label>
          <button class="btn" type="submit">Add item</button>
        </form>`,
      staff: `
        ${head('Staff', 'Receptionists can take bookings and payments. Housekeeping accounts only see the Housekeeping portal (room status). Only the Super Admin sees Reports and Manage.')}
        ${tbl(['Username', 'Name', 'Role', ''], d.staff.map((u) => `<tr><td>${esc(u.username)}</td><td>${esc(u.full_name)}</td><td>${u.role === 'super_admin' ? 'Super Admin' : u.role === 'housekeeping' ? 'Housekeeping' : 'Receptionist'}</td><td class="acts">${u.role !== 'super_admin' ? `<button class="btn sm danger" data-m-del="staff_del" data-id="${u.id}" data-ask="Remove this account?">Remove</button>` : ''}</td></tr>`), 'No accounts.')}
        <h3 class="add-h">Add a staff account</h3>
        <form class="inline-form" data-m="staff_add">
          <label>Role<select name="role"><option value="receptionist">Receptionist</option><option value="housekeeping">Housekeeping</option></select></label>
          <label>Username<input name="username" required maxlength="50"></label>
          <label>Full name<input name="full_name" maxlength="100"></label>
          <label>Password<input name="password" type="password" minlength="8" required></label>
          <button class="btn" type="submit">Add account</button>
        </form>`,
      reviews: `
        ${head('Reviews', 'Reviews guests wrote on the website. Reviews are read-only: only the guest who wrote a review can edit or delete it.')}
        ${tbl(['Guest', 'Rating', 'Review'], d.reviews.map((v) => `<tr><td>${esc(v.name)}${Number(v.anonymous) ? ' <small>(posted as Anonymous)</small>' : ''}${Number(v.verified) ? ' ✓' : ''}</td><td>${'★'.repeat(v.rating)}</td><td>${esc(v.comment)}</td></tr>`), 'No reviews yet.')}`,
      log: `
        ${head('Activity log', 'The latest actions by staff and guests, newest first.')}
        ${tbl(['Date & time', 'User', 'Activity'], d.log.map((l) => `<tr><td>${fmtDateTime(l.created_at)}</td><td>${esc(l.username)}</td><td>${esc(l.action)}</td></tr>`), 'Nothing yet.')}`,
    };
    $('#manageBody').innerHTML = `
      <div class="mg-nav" role="tablist">${MG.map(([k, t, h]) => `<button type="button" role="tab" class="mg-chip ${k === mgTab ? 'on' : ''}" data-mg="${k}" aria-selected="${k === mgTab}"><b>${t}</b><small>${h}</small></button>`).join('')}</div>
      <div class="panel mg-panel">${panels[mgTab]}</div>`;
    $$('#manageBody .ri-card').forEach(phRefresh);
  }
  $('#tab-manage') &&
    $('#tab-manage').addEventListener('click', (e) => {
      const c = e.target.closest('[data-mg]');
      if (!c) return;
      mgTab = c.dataset.mg;
      renderManage();
    });
  $('#tab-manage') &&
    $('#tab-manage').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const fd = new FormData(f);
      const d = Object.fromEntries(fd);
      try {
        if (f.dataset.m === 'unitinfo') {
          const tokens = [];
          const news = [];
          $$('.ph', f).forEach((el) => {
            if (el._data) {
              tokens.push('new:' + news.length);
              news.push(el._data);
            } else tokens.push(el.dataset.path);
          });
          if (!tokens.length) throw new Error('Keep at least one photo for this room.');
          await api('unit_info_save', {}, { code: d.code, tagline: d.tagline, description: d.description, amenities: d.amenities, photos: tokens, new_photos: news });
          toast(d.code + ' details saved');
          loadManage().catch(fail);
          return;
        }
        if (f.dataset.m === 'payment') {
          const body = { name: d.name, number: d.number, gcash_no: d.gcash_no, maya_no: d.maya_no };
          for (const k of ['qrph', 'maya', 'gcash']) {
            const file = fd.get('qr_' + k);
            if (!file || !file.size) continue;
            if (file.size > 2 * 1024 * 1024) throw new Error('The image must be 2 MB or smaller.');
            body['qr_data_' + k] = await new Promise((ok, no) => {
              const rd = new FileReader();
              rd.onload = () => ok(rd.result);
              rd.onerror = () => no(new Error('Could not read the image.'));
              rd.readAsDataURL(file);
            });
          }
          await api('set_payment', {}, body);
          toast('Payment details saved');
          loadManage().catch(fail);
          return;
        }
        if (f.dataset.m === 'settings') await api('set_settings', {}, { dp_pct: num(d.dp_pct), deposit_room: num(d.deposit_room), deposit_hall: num(d.deposit_hall) });
        else await api(f.dataset.m, {}, { ...d, floor: num(d.floor), price: num(d.price) });
        toast(f.dataset.m === 'unit_rate' ? `${d.code} rate saved` : 'Saved');
        META = await api('meta');
        loadManage().catch(fail);
      } catch (ex) {
        fail(ex);
      }
    });
  $('#tab-manage') &&
    $('#tab-manage').addEventListener('click', (e) => {
      const form = e.target.closest('.ri-card');
      if (!form) return;
      const th = e.target.closest('.ph');
      if (e.target.closest('[data-ph-del]') && th) {
        if ($$('.ph', form).length <= 1) return fail(new Error('Keep at least one photo for this room.'));
        th.remove();
        phRefresh(form);
      } else if (e.target.closest('[data-ph-first]') && th) {
        th.parentNode.prepend(th);
        phRefresh(form);
      }
    });
  $('#tab-manage') &&
    $('#tab-manage').addEventListener('change', async (e) => {
      const inp = e.target.closest('input[name="new_photos"]');
      if (!inp) return;
      const form = inp.closest('.ri-card');
      const box = $('.ri-photos', form);
      try {
        for (const file of Array.from(inp.files)) {
          if ($$('.ph', form).length >= 8) throw new Error('A room can have up to 8 photos.');
          const data = await shrinkPhoto(file);
          box.insertAdjacentHTML('beforeend', phThumb('', data));
          box.lastElementChild._data = data;
        }
        phRefresh(form);
        toast('Photos added. Press Save to publish them.');
      } catch (ex) {
        fail(ex);
      }
      inp.value = '';
    });
  $('#tab-manage') &&
    $('#tab-manage').addEventListener('click', async (e) => {
      const del = e.target.closest('[data-qr-del]');
      if (!del) return;
      const k = del.dataset.qrDel;
      const nm = { qrph: 'QR Ph', maya: 'Maya', gcash: 'GCash' }[k];
      if (!(await askCard({ title: 'Delete the ' + nm + ' QR?', message: 'Guests will not see it until you upload a new one.', yes: 'Yes, delete', no: 'Keep it' }))) return;
      try {
        await api('set_payment', {}, { ['remove_qr_' + k]: true });
        toast('QR deleted');
        loadManage().catch(fail);
      } catch (ex) {
        fail(ex);
      }
    });
  $('#tab-manage') &&
    $('#tab-manage').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-m-del]');
      if (!b) return;
      if (b.dataset.ask && !(await askCard({ title: b.dataset.ask, message: 'This cannot be undone.', yes: 'Yes, remove', no: 'Keep it' }))) return;
      try {
        await api(b.dataset.mDel, {}, { id: Number(b.dataset.id || 0), room_no: b.dataset.room || '' });
        loadManage().catch(fail);
      } catch (ex) {
        fail(ex);
      }
    });


  /* ---------- clickable dashboard cards ---------- */
  function goReservations(status, when) {
    $$('#resChips .chip[data-status]').forEach((c) => c.classList.toggle('on', c.dataset.status === status));
    resWhen = when;
    $('#resSearch').value = '';
    if (location.hash === '#reservations') load('reservations');
    else location.hash = '#reservations';
  }
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-go]');
    if (!c) return;
    const go = c.dataset.go;
    if (go === 'pending') goReservations('pending', '');
    else if (go === 'arrivals') goReservations('', 'arrivals');
    else if (go === 'departures') goReservations('', 'departures');
    else if (go === 'occupied') goReservations('checked_in', '');
    else if (go === 'deposits' || go === 'refunds') {
      const p = $(go === 'refunds' ? '#refundDuePanel' : '#depHeldPanel');
      if (p && p.hidden) toast(go === 'refunds' ? 'No refund is waiting to be returned.' : 'No security deposit is being held right now.');
      else if (p) {
        p.scrollIntoView({ behavior: 'smooth', block: 'start' });
        p.classList.add('flash');
        setTimeout(() => p.classList.remove('flash'), 1600);
      }
    }
    else location.hash = '#' + go;
  });

  /* ---------- menu dropdown (same as the guest website) ---------- */
  (() => {
    const dd = $('#menuDd');
    if (!dd) return;
    const btn = $('.dd-btn', dd);
    const setOpen = (open) => {
      dd.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', open);
    };
    document.addEventListener('click', (e) => {
      if (e.target.closest('.dd-btn')) setOpen(!dd.classList.contains('open'));
      else setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setOpen(false);
    });
  })();

  /* ---------------------------------------------------------
     Overview quick bar + start-up
  --------------------------------------------------------- */
  $('#quickForm').addEventListener('submit', (e) => {
    e.preventDefault();
    showNew({
      unit: $('#qRoom').value,
      check_in: $('#qIn').value,
      check_out: $('#qOut').value,
      guests: $('#qGuests').value,
    });
  });
  $('#qIn').addEventListener('change', () => {
    const v = $('#qIn').value;
    $('#qOut').min = addDays(v, 1);
    if (!$('#qOut').value || $('#qOut').value <= v) $('#qOut').value = addDays(v, 1);
  });

  // Refresh the live tabs every 30 seconds while the page is visible and no dialog is open.
  setInterval(() => {
    if (!document.hidden && !dlg.open && LIVE_TABS.includes(current)) load(current);
  }, 30000);

  (async function init() {
    try {
      META = await api('meta');
    } catch (e) {
      fail(e);
    }
    $('#qRoom').innerHTML = roomOptions();
    $('#qIn').min = todayISO();
    $('#qIn').value = todayISO();
    $('#qOut').min = addDays(todayISO(), 1);
    $('#qOut').value = addDays(todayISO(), 1);
    $('#avFrom').value = todayISO();
    $('#avTo').value = addDays(todayISO(), 1);
    show(location.hash.slice(1));
  })();
})();

/* Input limits for the walk-in form: mobile = 11 digits, numbers only (09XXXXXXXXX), and automatic @gmail.com */
(() => {
  const phone = (v) => {
    let d = String(v || '').replace(/\D/g, '');
    if (d.startsWith('63')) d = '0' + d.slice(2);
    else if (d.startsWith('9')) d = '0' + d;
    return d.slice(0, 11);
  };
  document.addEventListener('input', (e) => {
    if (e.target.matches('[data-phone]')) e.target.value = phone(e.target.value);
    if (e.target.matches('[data-gmail]')) e.target.value = e.target.value.replace(/\s/g, '');
  });
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t.matches('[data-gmail]') && t.value && !t.value.includes('@')) t.value += '@gmail.com';
  });
})();

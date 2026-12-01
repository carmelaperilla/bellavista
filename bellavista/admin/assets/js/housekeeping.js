/* Housekeeping portal: lists every room and lets staff change its status. Refreshes by itself. */
(() => {
  const $ = (s) => document.querySelector(s);
  const csrf = document.querySelector('meta[name="csrf"]').content;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CLS = { Available: 'hk-available', Occupied: 'hk-occupied', 'Needs Cleaning': 'hk-clean', 'Under Maintenance': 'hk-maint', 'Ready for Check-in': 'hk-ready' };
  const ORDER = ['Needs Cleaning', 'Under Maintenance', 'Ready for Check-in', 'Available', 'Occupied'];
  const REFRESH_MS = 10000;

  let data = null, filter = '', busy = false, timer;

  const fmtShort = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });

  let toastTimer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 4000);
  }

  let audio = null;
  document.addEventListener('pointerdown', () => {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    } catch (_) { /* no sound */ }
  }, { once: true });
  function ding() {
    try {
      if (!audio) return;
      const t = audio.currentTime;
      [880, 1175].forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * 0.16);
        g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.16 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.35);
        o.connect(g);
        g.connect(audio.destination);
        o.start(t + i * 0.16);
        o.stop(t + i * 0.16 + 0.4);
      });
    } catch (_) { /* blocked until the page is tapped */ }
  }

  async function api(action, body) {
    const init = body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(body) }
      : {};
    const res = await fetch('api.php?action=' + action, init);
    let j = null;
    try {
      j = await res.json();
    } catch (_) { /* not JSON */ }
    if (res.status === 401) {
      location.href = 'login.php';
      throw new Error('Your session expired.');
    }
    if (!res.ok) throw new Error((j && j.error) || 'Something went wrong. Please try again.');
    return j;
  }

  async function load() {
    try {
      const before = data ? new Set(data.rooms.filter((r) => r.status === 'Needs Cleaning').map((r) => r.room_no)) : null;
      data = await api('housekeeping');
      if (before) {   // a guest just checked out: tell the housekeeper
        const fresh = data.rooms.filter((r) => r.status === 'Needs Cleaning' && !before.has(r.room_no));
        if (fresh.length) {
          toast('Needs cleaning: ' + fresh.map((r) => r.name).join(', '));
          ding();
        }
      }
      $('#hkpDot').classList.remove('off');
      $('#hkpStamp').textContent = 'Updated ' + new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      render();
    } catch (ex) {
      $('#hkpDot').classList.add('off');
      $('#hkpStamp').textContent = 'Connection lost. Retrying…';
    }
  }

  // Which buttons a room gets, depending on its current status
  function actions(r) {
    switch (r.status) {
      case 'Needs Cleaning':
        return [['Ready for Check-in', '✓ Cleaned: ready for check-in', 'primary'], ['Under Maintenance', 'Report a problem (maintenance)', '']];
      case 'Under Maintenance':
        return [['Ready for Check-in', '✓ Fixed: back in service', 'primary'], ['Needs Cleaning', 'Fixed, but needs cleaning', '']];
      case 'Ready for Check-in':
      case 'Available':
        return [['Needs Cleaning', 'Needs cleaning', ''], ['Under Maintenance', 'Report a problem (maintenance)', '']];
      case 'Occupied':   // status says Occupied but no guest is checked in (left over): let housekeeping fix it
        return r.occupied ? [] : [['Needs Cleaning', 'Needs cleaning', '']];
      default:
        return [];
    }
  }

  function card(r) {
    const acts = r.occupied ? [] : actions(r);
    const info = r.occupied
      ? `<p>Guest in room${r.leaves ? ' · leaves ' + fmtShort(r.leaves) : ''}</p>`
      : r.next_in
        ? `<p>Next arrival: ${r.next_in === data.today ? '<b>today</b>' : fmtShort(r.next_in)}</p>`
        : '<p>No arrivals booked soon</p>';
    const body = acts.length
      ? `<div class="hkp-acts">${acts.map(([st, label, cls]) => `<button type="button" class="btn ${cls}" data-room="${esc(r.room_no)}" data-st="${esc(st)}">${esc(label)}</button>`).join('')}</div>`
      : '<div class="hkp-lock">A guest is staying here. This changes after the front desk checks them out.</div>';
    return `<article class="hkp-card ${CLS[r.status] || ''}">
      <h3>${esc(r.name)} <span class="tag ${CLS[r.status] || ''}"><i></i>${esc(r.status)}</span></h3>
      <p>${esc(r.type)} · Floor ${esc(r.floor)}</p>${r.arriving_today && r.status !== 'Ready for Check-in' && !r.occupied ? '<p class="hkp-urgent">Guest arrives today. Please do this room first.</p>' : ''}${info}${r.note ? `<p class="hkp-note"><b>Problem:</b> ${esc(r.note)}</p>` : ''}${body}
      ${r.updated_at ? `<small>Updated ${esc(new Date(r.updated_at.replace(' ', 'T')).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}${r.updated_by ? ' by ' + esc(r.updated_by) : ''}</small>` : ''}
    </article>`;
  }

  function render() {
    if (!data) return;
    const chips = [['', 'All rooms', data.rooms.length]].concat(ORDER.map((s) => [s, s, data.counts[s] || 0]));
    $('#hkpCounts').innerHTML = chips
      .map(([v, label, n]) => `<button type="button" class="chip hk-chip ${CLS[v] || ''} ${v === filter ? 'on' : ''}" data-f="${esc(v)}">${esc(label)} <b>${n}</b></button>`)
      .join('');
    const list = data.rooms
      .filter((r) => !filter || r.status === filter)
      .sort((a, b) => (b.arriving_today && b.status !== 'Ready for Check-in') - (a.arriving_today && a.status !== 'Ready for Check-in') || ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || String(a.room_no).localeCompare(String(b.room_no), undefined, { numeric: true }));
    $('#hkpList').innerHTML = list.length ? list.map(card).join('') : '<p class="empty">No rooms with this status.</p>';
  }

  $('#hkpCounts').addEventListener('click', (e) => {
    const c = e.target.closest('[data-f]');
    if (!c) return;
    filter = filter === c.dataset.f ? '' : c.dataset.f;
    render();
  });

  async function setStatus(room, st, note) {
    busy = true;
    document.querySelectorAll('#hkpList button').forEach((x) => (x.disabled = true));
    try {
      const j = await api('hk_set', { room_no: room, status: st, note: note || '' });
      toast(st === 'Under Maintenance' ? `Problem reported for Room ${room}.` : `Room ${room}: ${st}`);
      if (j.moved && j.moved.length) toast(`${j.moved.length} upcoming booking(s) moved to another room.`);
      if (j.needs_attention && j.needs_attention.length) toast('Some bookings in this room could not be moved. The front desk has been notified.', true);
    } catch (ex) {
      toast(ex.message, true);
    }
    busy = false;
    await load();
  }

  // "Report a problem" asks what the problem is before anything is sent
  const dlg = $('#hkpDlg'), note = $('#hkpNote');
  let dlgRoom = '';
  note.addEventListener('input', () => ($('#hkpCnt').textContent = note.value.length));
  $('#hkpDlgNo').addEventListener('click', () => dlg.close());
  $('#hkpDlgForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = note.value.trim();
    if (!text) {
      note.focus();
      return;
    }
    dlg.close();
    setStatus(dlgRoom, 'Under Maintenance', text);
  });

  $('#hkpList').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-room]');
    if (!b || busy) return;
    if (b.dataset.st === 'Under Maintenance') {
      dlgRoom = b.dataset.room;
      $('#hkpDlgRoom').textContent = 'Room ' + dlgRoom + '. Tell the front desk what is wrong.';
      note.value = '';
      $('#hkpCnt').textContent = '0';
      dlg.showModal();
      note.focus();
      return;
    }
    setStatus(b.dataset.room, b.dataset.st);
  });

  $('#hkpRefresh').addEventListener('click', load);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) load();
  });
  load();
  timer = setInterval(() => {
    if (!busy && !document.hidden && !dlg.open) load();
  }, REFRESH_MS);
})();

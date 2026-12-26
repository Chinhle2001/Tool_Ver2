// ==UserScript==
// @name         Dược Viên - Bảng điều khiển
// @match        https://tutienhoi.com/duoc-vien*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
// Chạy ngay trong trang game, trên Chrome thường của bạn: không cần Node, không cần máy chủ.
// Cách dùng: cài Tampermonkey rồi tạo script mới dán file này, HOẶC mở F12 > Console, dán cả file, Enter.
(() => {
  if (window.__dvPanel) return window.__dvPanel.toggle(true);

  const CONFIG = {
    maxSpend: 15000, // Dược Tiền tối đa mỗi lần chạy
    crops: { T1: 'Thanh Trúc Măng', T2: 'Lôi Minh Đằng', T3: 'Lôi Minh Đằng', T4: 'Lôi Minh Đằng', T5: 'Lôi Minh Đằng', T6: 'Lôi Minh Đằng', T7: 'Lôi Minh Đằng' },
  };

  // ---- Thao tác trên vườn (tọa độ đo ở khung nhìn 867x657) ----
  const VIEW = { w: 867, h: 657 };
  const POT_X = [229, 330, 431, 532];
  const potY = (f) => (f === 'T1' ? 466 : 380);
  const blank = (f) => (f === 'T1' ? [480, 610] : [480, 560]);
  const HARVEST = /^Thu hoạch /;
  const PEST = /(bắt|vợt).*trùng|linh trùng/i;
  const GROWING = /^(Chiết Cành|Nhổ bỏ linh thảo)/;
  const SEED = /^Gieo (.+?) \(([\d.]+) Dược Tiền/;
  const NAME = { ripe: 'Chín', pest: 'Có trùng', empty: 'Cần trồng', growing: 'Đang lớn', unknown: 'Không rõ' };
  const ACT = { ripe: ['harvest', 'Thu hoạch'], pest: ['pest', 'Bắt trùng'], empty: ['plant', 'Gieo'] };
  const WANT = { harvest: 'ripe', pest: 'pest', plant: 'empty' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const S = { floors: {}, seeds: [], busy: null, logs: [], crops: { ...CONFIG.crops } };
  const selected = new Set();
  const cropPick = {};
  const cropOf = (f) => cropPick[f] ?? S.crops[f] ?? '';

  const buttons = () =>
    [...document.querySelectorAll('button')]
      .filter((b) => !root.contains(b))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { el, label: el.getAttribute('aria-label') || '', text: (el.textContent || '').trim(), disabled: el.disabled,
          x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
      })
      .filter((b) => b.w > 0 && b.h > 0 && b.x > 0 && b.y > 0 && b.x < innerWidth && b.y < innerHeight);
  const floorNames = () =>
    [...new Set(buttons().map((b) => b.text).filter((t) => /^T\d+$/.test(t)))].sort((a, b) => a.slice(1) - b.slice(1));

  // Sự kiện chuột/pointer giả lập gửi thẳng vào phần tử đang nằm dưới tọa độ.
  const fire = (el, type, x, y, down = false) => {
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y,
      button: 0, buttons: down ? 1 : 0, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointer' + type, init));
    el.dispatchEvent(new MouseEvent('mouse' + type, init));
  };
  const at = (x, y) => document.elementFromPoint(x, y) || document.body;
  async function click(x, y) {
    const el = at(x, y);
    fire(el, 'down', x, y, true);
    fire(el, 'up', x, y);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y }));
  }
  async function drag(fromBtn, floor, pot) {
    const tx = POT_X[pot], ty = potY(floor) - 8;
    fire(fromBtn.el, 'down', fromBtn.x, fromBtn.y, true);
    for (let i = 1; i <= 15; i++) {
      const x = fromBtn.x + ((tx - fromBtn.x) * i) / 15, y = fromBtn.y + ((ty - fromBtn.y) * i) / 15;
      fire(at(x, y), 'move', x, y, true);
      await sleep(16);
    }
    fire(at(tx, ty), 'up', tx, ty);
    await sleep(1500);
  }
  const pressFloor = (n) => {
    const b = buttons().find((e) => e.text === n);
    if (!b) throw new Error(`Không thấy nút ${n}`);
    b.el.click();
  };
  async function goTo(floor) {
    const n = Number(floor.slice(1));
    pressFloor(n === 1 ? 'T2' : `T${n - 1}`);
    await sleep(1500);
    pressFloor(floor);
    await sleep(2500);
  }
  async function inspect(floor, pot) {
    await click(POT_X[pot], potY(floor));
    await sleep(900);
    const all = buttons();
    if (!all.some((b) => b.label === 'Chi tiết đỉnh')) return { state: 'unknown', all };
    const find = (re) => all.find((b) => !b.disabled && re.test(b.label));
    const pest = find(PEST); if (pest) return { state: 'pest', tool: pest, all };
    const ripe = find(HARVEST); if (ripe) return { state: 'ripe', tool: ripe, all };
    if (find(SEED)) return { state: 'empty', all };
    if (find(GROWING)) return { state: 'growing', all };
    return { state: 'unknown', all };
  }
  const closeMenu = async (f) => { await click(...blank(f)); await sleep(500); };
  async function listSeeds() {
    const seen = new Map();
    for (let i = 0; i < 4; i++) {
      const all = buttons();
      for (const b of all) { const m = SEED.exec(b.label); if (m) seen.set(m[1], { name: m[1], price: Number(m[2].replaceAll('.', '')) }); }
      const next = all.find((b) => b.label === 'Trang sau' && !b.disabled);
      if (!next) break;
      await click(next.x, next.y); await sleep(500);
    }
    return [...seen.values()];
  }
  async function findSeed(name) {
    for (let i = 0; i < 3; i++) {
      const all = buttons();
      for (const b of all) {
        const m = SEED.exec(b.label);
        if (m && m[1] === name) return { button: b, price: Number(m[2].replaceAll('.', '')), disabled: b.disabled };
      }
      const next = all.find((b) => b.label === 'Trang sau' && !b.disabled);
      if (!next) return null;
      await click(next.x, next.y); await sleep(500);
    }
    return null;
  }
  const toast = () => [...document.querySelectorAll('[role=status]')].filter((e) => !root.contains(e)).map((e) => (e.textContent || '').trim()).filter(Boolean).join(' | ');

  // ---- Quét và chạy việc ----
  const log = (m) => { S.logs.unshift(`[${new Date().toLocaleTimeString('vi-VN')}] ${m}`); S.logs.length = Math.min(S.logs.length, 60); render(); };

  async function scanFloor(floor) {
    await goTo(floor);
    const pots = [];
    for (let pot = 0; pot < 4; pot++) {
      let seen = await inspect(floor, pot);
      if (seen.state === 'unknown') { await goTo(floor); seen = await inspect(floor, pot); }
      if (seen.state === 'empty' && !S.seeds.length) S.seeds = await listSeeds();
      pots.push({ state: seen.state });
      await closeMenu(floor);
    }
    S.floors[floor] = { pots };
  }
  async function doTask({ floor, pot, action, crop }, budget) {
    const where = `${floor} chậu ${pot + 1}`;
    let seen = await inspect(floor, pot);
    if (seen.state === 'unknown') { await goTo(floor); seen = await inspect(floor, pot); }
    if (seen.state !== WANT[action]) { await closeMenu(floor); return log(`${where}: bỏ qua, chậu đang "${seen.state}"`); }
    if (action === 'plant') {
      if (!crop) { await closeMenu(floor); return log(`${where}: chưa chọn cây`); }
      const seed = await findSeed(crop);
      if (!seed || seed.disabled) { await goTo(floor); return log(`${where}: không gieo được "${crop}" (sai tên, chưa mở hoặc thiếu tiền)`); }
      if (budget.spent + seed.price * 2 > CONFIG.maxSpend) { await goTo(floor); return log(`${where}: chạm mức chi tối đa ${CONFIG.maxSpend}`); }
      await drag(seed.button, floor, pot);
      const t = toast(), paid = /-([\d.]+) Dược Tiền/.exec(t);
      budget.spent += paid ? Number(paid[1].replaceAll('.', '')) : seed.price;
      log(`${where}: gieo ${crop}. ${t}`);
    } else {
      await drag(seen.tool, floor, pot);
      log(`${where}: ${ACT[seen.state][1].toLowerCase()}. ${toast()}`);
    }
  }
  // Ẩn bảng trong lúc thao tác để nó không che các chậu.
  async function exclusive(label, fn) {
    if (S.busy) return alert('Đang bận: ' + S.busy);
    if (innerWidth !== VIEW.w || innerHeight !== VIEW.h)
      if (!confirm(`Khung trang đang ${innerWidth}x${innerHeight}, tọa độ được đo ở ${VIEW.w}x${VIEW.h}. Có thể bấm trượt. Vẫn chạy?`)) return;
    S.busy = label; root.style.visibility = 'hidden'; pill.style.display = 'block'; pill.textContent = label + '...';
    try { await fn(); } catch (e) { log('Lỗi: ' + e.message); }
    finally { S.busy = null; root.style.visibility = 'visible'; pill.style.display = 'none'; render(); }
  }
  const scan = () => exclusive('Đang quét', async () => {
    const fl = floorNames();
    if (!fl.length) throw new Error('Chưa thấy vườn, hãy vào trang Dược Viên');
    S.floors = {};
    for (const f of fl) { pill.textContent = `Đang quét ${f}...`; await scanFloor(f); }
    log('Quét xong.');
  });
  const run = (tasks) => exclusive(`Đang chạy ${tasks.length} thao tác`, async () => {
    const budget = { spent: 0 }, by = new Map();
    for (const t of tasks) by.set(t.floor, [...(by.get(t.floor) ?? []), t]);
    for (const [f, list] of by) {
      await goTo(f);
      for (const t of list) { try { await doTask(t, budget); } catch (e) { log(`${f} chậu ${t.pot + 1}: lỗi ${e.message}`); } }
      await scanFloor(f); // đọc lại cả tầng: một lần kéo có thể gieo luôn chậu bên cạnh
    }
    log(`Xong ${tasks.length} thao tác, chi ${budget.spent} Dược Tiền.`);
  });

  // ---- Giao diện ----
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const root = document.createElement('div');
  root.id = 'dv-panel';
  root.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647;background:#111e;color:#eee;font:12px system-ui,sans-serif;padding:8px;border-radius:8px;max-width:520px;max-height:90vh;overflow:auto;box-shadow:0 2px 12px #000a';
  const pill = document.createElement('div');
  pill.style.cssText = 'position:fixed;top:4px;right:4px;z-index:2147483647;background:#fc3;color:#000;padding:2px 8px;border-radius:10px;font:12px system-ui;display:none;pointer-events:none';
  const style = document.createElement('style');
  style.textContent = `#dv-panel button{cursor:pointer;padding:3px 8px;border:0;border-radius:5px;background:#3a6;color:#fff;font-size:12px;margin:2px}
  #dv-panel button:disabled{opacity:.4}#dv-panel button.g{background:#555}#dv-panel button.r{background:#c63}#dv-panel button.b{background:#36c}
  #dv-panel table{border-collapse:collapse;margin:6px 0}#dv-panel td,#dv-panel th{border:1px solid #333;padding:3px 5px;text-align:center}
  #dv-panel .ripe{background:#2d5a27}#dv-panel .pest{background:#7a2f2f}#dv-panel .empty{background:#6a5a1e}#dv-panel .growing{background:#1f3550}#dv-panel .unknown{background:#333}
  #dv-panel pre{font:11px monospace;white-space:pre-wrap;background:#000;padding:4px;max-height:130px;overflow:auto;margin:4px 0 0}`;
  document.head.append(style); document.body.append(root, pill);

  let collapsed = false;
  const fl = () => Object.keys(S.floors).sort((a, b) => a.slice(1) - b.slice(1));
  const tasksFor = (state, only) => fl().flatMap((f) => S.floors[f].pots
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => p.state === state && (!only || only.has(`${f}:${i}`)))
    .map(({ i }) => ({ floor: f, pot: i, action: ACT[state][0], crop: cropOf(f) })));
  const confirmRun = (tasks, what) => {
    if (!tasks.length) return alert(`Không có chậu nào để ${what}`);
    if (confirm(`${what}: ${tasks.length} chậu?\n` + tasks.map((t) => `${t.floor}-${t.pot + 1}`).join(', '))) run(tasks);
  };
  const cropOptions = (f) => {
    const names = new Set([...S.seeds.map((s) => s.name), ...Object.values(S.crops).filter(Boolean)]);
    return '<option value="">(chưa chọn)</option>' + [...names].map((n) => `<option ${n === cropOf(f) ? 'selected' : ''}>${esc(n)}</option>`).join('');
  };
  function render() {
    if (root.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
    const busy = !!S.busy, lists = { ripe: [], pest: [], empty: [] };
    for (const f of fl()) S.floors[f].pots.forEach((p, i) => lists[p.state]?.push(`${f}-${i + 1}`));
    root.innerHTML = `<div><b>Dược Viên</b> <button data-a="scan" class="g">Quét</button><button data-a="min" class="g">${collapsed ? '▢' : '–'}</button></div>` + (collapsed ? '' : `
      <div>${[['ripe', 'Chín'], ['pest', 'Có trùng'], ['empty', 'Cần trồng']].map(([k, t]) => `<div class="${k}" style="padding:3px;margin:2px 0;border-radius:4px"><b>${t} (${lists[k].length}):</b> ${lists[k].join(', ') || '-'}</div>`).join('')}</div>
      <div><button data-a="harvest">Thu tất cả chín</button><button data-a="pest" class="r">Bắt tất cả trùng</button><button data-a="plant" class="b">Gieo tất cả trống</button>
      <button data-a="sel">Làm các chậu đã chọn</button><button data-a="clr" class="g">Bỏ chọn</button></div>
      <table><tr><th>Tầng</th><th>1</th><th>2</th><th>3</th><th>4</th><th>Cây gieo</th></tr>${fl().map((f) => `<tr><th>${f}</th>${S.floors[f].pots.map((p, i) => {
        const a = ACT[p.state], k = `${f}:${i}`;
        return `<td class="${p.state}">${NAME[p.state]}${a ? `<br><input type="checkbox" data-k="${k}" ${selected.has(k) ? 'checked' : ''}><button data-one="${k}">${a[1]}</button>` : ''}</td>`;
      }).join('')}<td><select data-f="${f}">${cropOptions(f)}</select></td></tr>`).join('')}</table>
      <pre>${esc(S.logs.join('\n'))}</pre>`);
    root.querySelectorAll('button').forEach((b) => { if (busy) b.disabled = true; });
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button'), c = e.target.closest('input[type=checkbox]');
    if (c) return void (c.checked ? selected.add(c.dataset.k) : selected.delete(c.dataset.k));
    if (!b) return;
    if (b.dataset.one) {
      const [f, i] = b.dataset.one.split(':'), p = S.floors[f].pots[i], [action] = ACT[p.state];
      if (action === 'plant' && !cropOf(f)) return alert('Hãy chọn cây ở cột "Cây gieo".');
      return run([{ floor: f, pot: Number(i), action, crop: cropOf(f) }]);
    }
    const a = b.dataset.a;
    if (a === 'scan') scan();
    else if (a === 'min') { collapsed = !collapsed; render(); }
    else if (a === 'harvest') confirmRun(tasksFor('ripe'), 'Thu hoạch');
    else if (a === 'pest') confirmRun(tasksFor('pest'), 'Bắt trùng');
    else if (a === 'plant') {
      const t = tasksFor('empty');
      if (t.some((x) => !x.crop)) return alert('Có chậu trống chưa chọn cây ở cột "Cây gieo".');
      confirmRun(t, 'Gieo');
    } else if (a === 'sel') {
      const t = [];
      for (const k of selected) {
        const [f, i] = k.split(':'), p = S.floors[f]?.pots[i];
        if (p && ACT[p.state]) t.push({ floor: f, pot: Number(i), action: ACT[p.state][0], crop: cropOf(f) });
      }
      if (t.some((x) => x.action === 'plant' && !x.crop)) return alert('Có chậu trống chưa chọn cây.');
      confirmRun(t, 'Làm');
    } else if (a === 'clr') { selected.clear(); render(); }
  });
  root.addEventListener('change', (e) => { if (e.target.dataset.f) cropPick[e.target.dataset.f] = e.target.value; });

  window.__dvPanel = { scan, run, state: S, toggle: (v) => { root.style.display = v ? '' : 'none'; } };
  render();
})();

// Bảng điều khiển web: xem từng chậu ở từng tầng, rồi tự chọn thao tác.
// Chạy: npm run panel  ->  mở http://127.0.0.1:3456
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { connectChrome } from './connect.js';
import { Garden, VIEWPORT } from './garden.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const mock = process.argv.includes('--mock');
const config = JSON.parse(await readFile(`${root}/config.json`, 'utf8'));
const PORT = Number(config.panelPort) || 3456;
const state = { floors: {}, seeds: [], busy: null, logs: [], updated: null, crops: config.crops, mock };
const log = (msg) => {
  state.logs.unshift(`[${new Date().toLocaleTimeString('vi-VN')}] ${msg}`);
  state.logs.length = Math.min(state.logs.length, 80);
  console.log(msg);
};

let page, closeBrowser;
if (mock) {
  const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  page = await b.newPage({ viewport: VIEWPORT });
  closeBrowser = () => b.close();
  await page.goto(new URL('../test/mock.html', import.meta.url).href, { waitUntil: 'domcontentloaded' });
} else {
  ({ page, close: closeBrowser } = await connectChrome(config, log));
}
const garden = new Garden(page, { log });

// Chỉ một trình duyệt nên mọi thao tác xếp hàng, làm lần lượt.
let queue = Promise.resolve();
const enqueue = (label, fn) => {
  const job = queue.then(async () => {
    state.busy = label;
    try { return await fn(); } finally { state.busy = null; }
  });
  queue = job.catch(() => {});
  return job;
};

const ACTION = { harvest: 'ripe', pest: 'pest', plant: 'empty' };
const ACTION_NAME = { harvest: 'thu hoạch', pest: 'bắt trùng', plant: 'gieo' };

async function scanFloor(floor) {
  await garden.goTo(floor);
  const pots = [];
  for (let pot = 0; pot < 4; pot++) {
    let seen = await garden.inspect(floor, pot);
    if (seen.state === 'unknown') {
      await garden.goTo(floor);
      seen = await garden.inspect(floor, pot);
    }
    if (seen.state === 'empty' && !state.seeds.length) state.seeds = await garden.listSeeds();
    pots.push({ state: seen.state });
    await garden.closeMenu(floor);
  }
  state.floors[floor] = { pots, scannedAt: new Date().toISOString() };
  state.updated = new Date().toISOString();
}

async function scanAll() {
  const available = await garden.floors();
  if (!available.length) throw new Error('Chưa thấy vườn. Hãy đăng nhập trong cửa sổ Chrome rồi bấm Quét lại.');
  for (const f of Object.keys(state.floors)) if (!available.includes(f)) delete state.floors[f];
  for (const floor of available) {
    log(`Quét ${floor}...`);
    await scanFloor(floor);
  }
  log('Quét xong.');
}

async function doTask(task, budget) {
  const { floor, pot, action, crop } = task;
  const where = `${floor} chậu ${pot + 1}`;
  const want = ACTION[action];
  if (!want) return log(`${where}: thao tác lạ "${action}", bỏ qua`);
  let seen = await garden.inspect(floor, pot);
  if (seen.state === 'unknown') {
    await garden.goTo(floor);
    seen = await garden.inspect(floor, pot);
  }
  if (seen.state !== want) {
    await garden.closeMenu(floor);
    return log(`${where}: không ${ACTION_NAME[action]} được vì chậu đang ở trạng thái "${seen.state}"`);
  }
  if (action === 'plant') {
    if (!crop) { await garden.closeMenu(floor); return log(`${where}: chưa chọn cây để gieo`); }
    const seed = await garden.findSeed(crop);
    if (!seed || seed.disabled) {
      await garden.goTo(floor);
      return log(`${where}: không gieo được "${crop}" (sai tên, chưa mở hoặc thiếu tiền)`);
    }
    // Một lần kéo có thể gieo 2 chậu, nên chừa đủ tiền cho cả hai.
    if (budget.spent + seed.price * 2 > config.maxSpendPerRound) {
      await garden.goTo(floor);
      return log(`${where}: chạm mức chi tối đa ${config.maxSpendPerRound} Dược Tiền, không gieo`);
    }
    await garden.drag(seed.button, floor, pot);
    const toast = await garden.toast();
    const paid = /-([\d.]+) Dược Tiền/.exec(toast);
    budget.spent += paid ? Number(paid[1].replaceAll('.', '')) : seed.price;
    log(`${where}: gieo ${crop}. ${toast}`);
  } else {
    await garden.drag(seen.tool, floor, pot);
    log(`${where}: ${ACTION_NAME[action]}. ${await garden.toast()}`);
  }
}

async function runTasks(tasks) {
  const budget = { spent: 0 };
  const byFloor = new Map();
  for (const t of tasks) byFloor.set(t.floor, [...(byFloor.get(t.floor) ?? []), t]);
  for (const [floor, list] of byFloor) {
    await garden.goTo(floor);
    for (const t of list) {
      try { await doTask(t, budget); } catch (e) { log(`${floor} chậu ${t.pot + 1}: lỗi ${e.message}`); }
    }
    await scanFloor(floor); // đọc lại cả tầng vì một lần kéo có thể đụng chậu bên cạnh
  }
  log(`Xong ${tasks.length} thao tác, đã chi ${budget.spent} Dược Tiền.`);
}
const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((ok) => {
  let s = '';
  req.on('data', (c) => (s += c));
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { ok({}); } });
});

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await readFile(new URL('./panel.html', import.meta.url)));
    }
    if (req.method === 'GET' && req.url === '/api/state') return json(res, 200, state);
    if (req.method === 'POST' && req.url === '/api/scan') {
      if (state.busy) return json(res, 409, { error: `Đang bận: ${state.busy}` });
      enqueue('Quét vườn', scanAll).catch((e) => log(`Lỗi quét: ${e.message}`));
      return json(res, 202, { ok: true });
    }
    if (req.method === 'POST' && req.url === '/api/run') {
      if (state.busy) return json(res, 409, { error: `Đang bận: ${state.busy}` });
      const { tasks } = await readBody(req);
      const ok = Array.isArray(tasks) && tasks.length && tasks.every((t) =>
        /^T\d+$/.test(t.floor) && Number.isInteger(t.pot) && t.pot >= 0 && t.pot < 4 && ACTION[t.action]);
      if (!ok) return json(res, 400, { error: 'Danh sách thao tác không hợp lệ' });
      enqueue(`Chạy ${tasks.length} thao tác`, () => runTasks(tasks)).catch((e) => log(`Lỗi: ${e.message}`));
      return json(res, 202, { ok: true });
    }
    json(res, 404, { error: 'Không có' });
  } catch (e) {
    json(res, 500, { error: e.message });
  }
});

// Chỉ nghe trên máy này: bảng điều khiển này điều khiển tài khoản đang đăng nhập.
server.listen(PORT, '127.0.0.1', () => {
  log(`Bảng điều khiển: http://127.0.0.1:${PORT}${mock ? ' (vườn giả lập)' : ''}`);
  enqueue('Quét vườn', scanAll).catch((e) => log(`Lỗi quét: ${e.message}`));
});

// Bảng điều khiển phải chạy liên tục: lỗi lẻ tẻ chỉ ghi nhật ký, không làm sập tiến trình.
process.on('uncaughtException', (e) => log(`Lỗi không mong muốn: ${e.message}`));
process.on('unhandledRejection', (e) => log(`Lỗi không mong muốn: ${e?.message ?? e}`));
page.on('close', () => log('Tab game đã đóng. Hãy mở lại trang Dược Viên rồi chạy lại npm run panel.'));

process.on('SIGINT', async () => {
  await closeBrowser();
  process.exit(0);
});

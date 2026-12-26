import { readFile } from 'node:fs/promises';
import readline from 'node:readline';
import { chromium } from 'playwright-core';
import { connectChrome } from './connect.js';
import { Garden, VIEWPORT } from './garden.js';
import { SpendLimitError, TerminalGarden } from './terminal-garden.js';

const config = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8'));
const mock = process.argv.includes('--mock');
const interval = 10 * 60_000;
let page, close;
if (mock) {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  page = await browser.newPage({ viewport: VIEWPORT });
  await page.goto(new URL('../test/mock.html', import.meta.url).href);
  close = () => browser.close();
} else {
  ({ page, close } = await connectChrome(config, console.log, { requireGarden: true }));
}

const panel = new TerminalGarden(new Garden(page), {
  maxSpendPerRound: Number(config.maxSpendPerRound),
});
const names = { ripe: 'CHÍN', empty: 'CHƯA TRỒNG', pest: 'CÓ BỌ', growing: 'Đang lớn', unknown: 'Không rõ' };
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
let busy = false, selection = null, timer, closing = false, currentJob = Promise.resolve();

function render() {
  console.log('\n=== BẢNG ĐIỀU KHIỂN DƯỢC VIÊN ===');
  console.log(`Quét toàn vườn lúc: ${panel.scannedAt ? panel.scannedAt.toLocaleString('vi-VN') : 'chưa có'}`);
  for (const [floor, pots] of Object.entries(panel.floors)) {
    console.log(`${floor}: ${pots.map((s, i) => `${i + 1}: ${names[s] ?? s}`).join(' | ')}`);
  }
  for (const state of ['ripe', 'empty', 'pest']) {
    const matches = Object.entries(panel.floors).flatMap(([floor, pots]) =>
      pots.flatMap((s, i) => s === state ? [`${floor}-${i + 1}`] : []));
    console.log(`${names[state]}: ${matches.join(', ') || 'không có'}`);
  }
  console.log('Lệnh: quet | thu T1 [chậu] / thu all | bo T1 [chậu] / bo all | trong T1 [chậu] | thoat');
  console.log('Tự quét mỗi 10 phút; không tự thu hoạch, bắt bọ hoặc trồng.');
}

function prompt() {
  if (!closing) {
    rl.setPrompt(selection?.kind === 'mode' ? 'Chọn cách trồng (0 để hủy)> ' :
      selection ? 'Chọn số cây (0 để hủy)> ' : '> ');
    rl.prompt();
  }
}

function scheduleScan(delay = interval) {
  clearTimeout(timer);
  if (!closing) timer = setTimeout(() => {
    if (busy || selection) return scheduleScan(5000);
    currentJob = runScan();
  }, delay);
}

async function runScan() {
  busy = true;
  console.log('\nĐang quét toàn vườn, vui lòng chờ...');
  try {
    await panel.scan();
    render();
  } catch (e) {
    console.error(`Lỗi quét: ${e.message}`);
    console.error('Bảng cũ có thể không còn chính xác; hãy quét lại.');
  } finally {
    busy = false;
    scheduleScan();
    prompt();
  }
}

function showSeeds(seeds) {
  seeds.forEach((s, i) => console.log(`${i + 1}. ${s.name} - ${s.price} Dược Tiền${s.disabled ? ' (không khả dụng)' : ''}`));
}

function showRemaining(floor, pots) {
  if (pots.length) console.log(`Chậu chưa trồng: ${pots.map((pot) => `${floor}-${pot + 1}`).join(', ')}.`);
}

async function selectNextPot(flow) {
  while (flow.pots.length) {
    const pot = flow.pots.shift();
    if (panel.floors[flow.floor][pot] !== 'empty') {
      console.log(`${flow.floor} chậu ${pot + 1}: không còn trống, bỏ qua.`);
      continue;
    }
    console.log(`Chọn cây cho ${flow.floor} chậu ${pot + 1}...`);
    const seeds = await panel.seeds(flow.floor, pot);
    if (!seeds.length) throw new Error(`Không thấy cây cho ${flow.floor} chậu ${pot + 1}.`);
    selection = { kind: 'each', flow, pot, seeds };
    showSeeds(seeds);
    return;
  }
  console.log('Đã xử lý các chậu trống đã chọn.');
  render();
}

async function handleLine(line) {
  const input = line.trim();
  if (!input) return;
  if (selection) {
    if (input === '0') {
      if (selection.kind === 'each') {
        console.log('Đã dừng chọn cây; các thao tác đã thực hiện vẫn giữ nguyên.');
        showRemaining(selection.flow.floor, [selection.pot, ...selection.flow.pots]
          .filter((pot) => panel.floors[selection.flow.floor][pot] === 'empty'));
        render();
      } else console.log('Đã hủy trồng.');
      selection = null;
      return;
    }
    if (selection.kind === 'mode') {
      if (input !== '1' && input !== '2') {
        console.log('Chọn 1, 2 hoặc 0 để hủy.');
        return;
      }
      const flow = selection.flow;
      selection = null;
      if (input === '2') return selectNextPot(flow);
      const seeds = await panel.seeds(flow.floor, flow.pots[0]);
      if (!seeds.length) throw new Error('Không thấy cây nào có thể chọn.');
      selection = { kind: 'same', flow, seeds };
      console.log(`Chọn một cây cho các chậu trống tầng ${flow.floor}:`);
      showSeeds(seeds);
      return;
    }
    if (!/^\d+$/.test(input) || Number(input) < 1 || Number(input) > selection.seeds.length) {
      console.log('Số cây không hợp lệ; chọn lại hoặc nhập 0 để hủy.');
      return;
    }
    const current = selection;
    const seed = current.seeds[Number(input) - 1];
    if (seed.disabled) { console.log('Cây này chưa thể gieo; chọn cây khác hoặc nhập 0.'); return; }
    selection = null;
    if (current.kind === 'same') {
      const { floor, budget } = current.flow;
      console.log(`Đang gieo ${seed.name} ở các chậu trống tầng ${floor}...`);
      const result = await panel.actFloor(floor, 'trong', seed.name, budget, ({ pot, skipped, toast, swept }) =>
        console.log(`${floor} chậu ${pot + 1}: ${skipped ? 'không còn trống, bỏ qua' : `đã xác nhận${swept ? '' : `. ${toast}`}`}`));
      console.log(`Đã xác nhận trồng ${result.completed} chậu.`);
      if (result.limit) { console.log(result.limit); showRemaining(floor, result.remaining); }
      render();
      return;
    }
    const floor = current.kind === 'each' ? current.flow.floor : current.floor;
    const pot = current.pot;
    console.log(`Đang gieo ${seed.name} tại ${floor} chậu ${pot + 1}...`);
    try {
      const result = await panel.act(floor, pot, 'trong', seed.name, current.flow?.budget);
      console.log(`Đã xác nhận. ${result}`);
    } catch (e) {
      if (!(e instanceof SpendLimitError) || current.kind !== 'each') throw e;
      console.log(e.message);
      showRemaining(floor, [pot, ...current.flow.pots].filter((p) => panel.floors[floor][p] === 'empty'));
      render();
      return;
    }
    if (current.kind === 'each') await selectNextPot(current.flow);
    else render();
    return;
  }
  const [command, floorInput, potInput, extra] = input.split(/\s+/);
  if (command === 'thoat' && !floorInput) { closing = true; rl.close(); return; }
  if (command === 'quet' && !floorInput) { await runScan(); return; }
  if (['thu', 'bo'].includes(command) && /^(all|tatca)$/i.test(floorInput ?? '') && !potInput) {
    const actionName = command === 'thu' ? 'thu hoạch' : 'bắt bọ';
    const expectedName = command === 'thu' ? 'chín' : 'có bọ';
    console.log(`Đang ${actionName} toàn vườn...`);
    const result = await panel.actAll(command, ({ floor, pot, skipped, toast, swept }) =>
      console.log(`${floor} chậu ${pot + 1}: ${skipped ? `không còn ${expectedName}, bỏ qua` : `đã xác nhận${swept ? '' : `. ${toast}`}`}`),
    (floor) => console.log(`Đang ${actionName} tầng ${floor}...`));
    console.log(`Đã xác nhận ${actionName} ${result.completed} chậu.`);
    render();
    return;
  }
  if (!['thu', 'bo', 'trong'].includes(command) || !/^T\d+$/i.test(floorInput ?? '') ||
      (potInput !== undefined && !/^[1-4]$/.test(potInput)) || extra) {
    console.log('Lệnh không hợp lệ. Ví dụ: thu T1 1, thu T1, thu all, bo T2 3, bo T2, bo all, trong T3.');
    return;
  }
  const floor = floorInput.toUpperCase();
  if (!potInput) {
    await panel.scan();
    panel.validatePot(floor, 0);
    if (command === 'thu' || command === 'bo') {
      const actionName = command === 'thu' ? 'thu hoạch' : 'bắt bọ';
      const expectedName = command === 'thu' ? 'chín' : 'có bọ';
      console.log(`Đang ${actionName} tầng ${floor}...`);
      const result = await panel.actFloor(floor, command, undefined, undefined, ({ pot, skipped, toast, swept }) =>
        console.log(`${floor} chậu ${pot + 1}: ${skipped ? `không còn ${expectedName}, bỏ qua` : `đã xác nhận${swept ? '' : `. ${toast}`}`}`));
      console.log(`Đã xác nhận ${actionName} ${result.completed} chậu.`);
      render();
      return;
    }
    const pots = panel.floors[floor].flatMap((state, pot) => state === 'empty' ? [pot] : []);
    if (!pots.length) { console.log(`${floor} không có chậu trống.`); return; }
    selection = { kind: 'mode', flow: { floor, pots, budget: { reserved: 0 } } };
    console.log(`Tầng ${floor} có ${pots.length} chậu trống. Chọn 1: cùng một cây; 2: chọn riêng từng chậu.`);
    return;
  }
  const pot = Number(potInput) - 1;
  if (command === 'trong') {
    console.log(`Đang lấy danh sách cây cho ${floor} chậu ${pot + 1}...`);
    const seeds = await panel.seeds(floor, pot);
    if (!seeds.length) { console.log('Không thấy cây nào có thể chọn.'); return; }
    selection = { kind: 'one', floor, pot, seeds };
    showSeeds(seeds);
  } else {
    console.log(`Đang ${command === 'thu' ? 'thu hoạch' : 'bắt bọ'} ${floor} chậu ${pot + 1}...`);
    const result = await panel.act(floor, pot, command);
    console.log(`Đã xác nhận. ${result}`);
    render();
  }
}

rl.on('line', (line) => {
  if (busy) { console.log('Đang xử lý, vui lòng nhập lại sau khi hoàn tất.'); return; }
  busy = true;
  currentJob = handleLine(line).catch((e) => {
    console.error(`Lỗi: ${e.message}`);
    render();
  }).finally(() => { busy = false; prompt(); });
});
rl.on('SIGINT', () => { closing = true; rl.close(); });
const closed = new Promise((resolve) => rl.on('close', resolve));
currentJob = runScan();
await closed;
closing = true;
clearTimeout(timer);
await currentJob;
await close();
process.stdin.unref?.();
console.log('Đã ngắt kết nối.');

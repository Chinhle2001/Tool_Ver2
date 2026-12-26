// Chạy tool trên một vườn giả lập, không đụng tới game thật.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { Garden, VIEWPORT } from '../src/garden.js';
import { TerminalGarden } from '../src/terminal-garden.js';

const executablePath = process.env.CHROME_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: VIEWPORT });
  const url = new URL('./mock.html', import.meta.url).href;
  const garden = new Garden(page);
  const read = () => page.evaluate(() => ({ state, gold, forbidden }));
  const panel = new TerminalGarden(garden, { maxSpendPerRound: 15000 });
  await page.goto(url);
  await page.evaluate(() => {
    window.testClicks = 0;
    document.addEventListener('click', () => { window.testClicks++; }, true);
  });
  const before = await read();
  console.log('--- Quét vườn ---');
  await panel.scan();
  assert.deepEqual(await read(), before, 'quét không được đổi vườn');
  assert.equal(await page.evaluate(() => window.testClicks), 0, 'quét không được nhấp vào game');
  assert.deepEqual(panel.floors, {
    T1: ['ripe', 'ripe', 'ripe', 'ripe'],
    T2: ['pest', 'growing', 'pest', 'growing'],
    T3: ['empty', 'empty', 'empty', 'empty'],
    T4: ['ripe', 'ripe', 'ripe', 'ripe'],
  });
  await assert.rejects(garden.potPoint('T4', 3), /Không nhìn thấy chậu/);
  assert.equal(await page.evaluate(() => window.testClicks), 0, 'không được bấm khi chậu không hiển thị');

  console.log('--- Chờ tầng tải xong ---');
  await page.evaluate(() => { window.floorDelayMs = 350; });
  const startFloor = performance.now();
  await garden.goTo('T4');
  assert.ok(performance.now() - startFloor >= 350, 'phải chờ chuyển tầng thực sự');
  assert.ok(await garden.potPoint('T4', 3));
  await page.evaluate(() => { window.floorDelayMs = 0; window.floorAnimationMs = 350; });
  const startAnimation = performance.now();
  await garden.goTo('T3');
  assert.ok(performance.now() - startAnimation >= 500, 'phải chờ vị trí chậu ngừng di chuyển');
  await page.evaluate(() => {
    window.floorAnimationMs = 0;
    window.seedPageDelayMs = 300;
    document.getElementById('scene').style.transform = '';
  });

  console.log('--- Chọn cây ---');
  const seeds = await panel.seeds('T3', 0);
  assert.ok(seeds.some((seed) => seed.name === 'Ngưng Lộ Thảo'));
  assert.ok(seeds.some((seed) => seed.name === 'Tử Kim Hồ Lô Quả'));
  await page.evaluate(() => { window.seedPageDelayMs = 0; });
  assert.deepEqual(await read(), before, 'xem danh sách cây không được gieo');

  console.log('--- Thao tác được chọn ---');
  await panel.act('T1', 0, 'thu');
  await panel.act('T2', 0, 'bo');
  await panel.act('T3', 0, 'trong', 'Ngưng Lộ Thảo');
  const after = await read();
  assert.deepEqual(after.state[1], ['e', 'r', 'r', 'r']);
  assert.deepEqual(after.state[2], ['g', 'g', 'p', 'g']);
  assert.deepEqual(after.state[3], ['g', 'e', 'e', 'e']);
  assert.equal(after.gold, 6);
  assert.equal(after.forbidden, 0, 'không được bấm Chín ngay hoặc Nhổ bỏ');
  console.log('--- Kéo lướt từng tầng ---');
  let starts = await page.evaluate(() => window.dragStarts);
  let opens = await page.evaluate(() => window.potOpens);
  assert.equal((await panel.actFloor('T1', 'thu')).completed, 3);
  assert.equal(await page.evaluate(() => window.dragStarts), ++starts);
  assert.equal(await page.evaluate(() => window.potOpens), ++opens);
  assert.equal((await panel.actFloor('T2', 'bo')).completed, 1);
  assert.equal(await page.evaluate(() => window.dragStarts), ++starts);
  assert.equal(await page.evaluate(() => window.potOpens), ++opens);
  assert.equal((await panel.actFloor('T3', 'trong', 'Ngưng Lộ Thảo')).completed, 3);
  assert.equal(await page.evaluate(() => window.dragStarts), ++starts);
  assert.equal(await page.evaluate(() => window.potOpens), ++opens);
  const swept = await read();
  assert.deepEqual(swept.state[1], ['e', 'e', 'e', 'e']);
  assert.deepEqual(swept.state[2], ['g', 'g', 'g', 'g']);
  assert.deepEqual(swept.state[3], ['g', 'g', 'g', 'g']);
  assert.equal(swept.gold, 24);
  console.log('--- Tầng 4, chậu 4 ở tỉ lệ và vị trí khác ---');
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(() => { document.getElementById('scene').style.transform = 'translate(91px, 53px) scale(0.75)'; });
  await panel.act('T4', 3, 'thu');
  const scaled = await read();
  assert.deepEqual(scaled.state[4], ['r', 'r', 'r', 'e']);
  assert.equal(scaled.forbidden, 0);
  await panel.act('T4', 3, 'trong', 'Ngưng Lộ Thảo');
  const planted = await read();
  assert.deepEqual(planted.state[4], ['r', 'r', 'r', 'g']);
  assert.equal(planted.gold, 30);
  console.log('--- Từ chối đường kéo sang tầng khác ---');
  await garden.goTo('T4');
  const tool = await garden.inspect('T4', 0);
  assert.equal(tool.state, 'ripe');
  await page.evaluate(() => { window.forceCrossFloor = true; });
  const beforeUnsafe = await read();
  const startsBeforeUnsafe = await page.evaluate(() => window.dragStarts);
  await assert.rejects(garden.sweep(tool.tool, 'T4'), /tầng khác/);
  assert.equal(await page.evaluate(() => window.dragStarts), startsBeforeUnsafe);
  assert.deepEqual(await read(), beforeUnsafe);
  console.log('--- Thao tác toàn vườn ---');
  await page.goto(url);
  const progress = [], events = [];
  assert.equal((await panel.actAll('thu', (event) => events.push(event), (floor) => progress.push(floor))).completed, 8);
  assert.deepEqual(progress, ['T1', 'T4']);
  assert.equal(events.length, 8);
  assert.equal(await page.evaluate(() => window.dragStarts), 2);
  assert.equal((await panel.actAll('bo')).completed, 2);
  const all = await read();
  assert.deepEqual(all.state[1], ['e', 'e', 'e', 'e']);
  assert.deepEqual(all.state[2], ['g', 'g', 'g', 'g']);
  assert.deepEqual(all.state[4], ['e', 'e', 'e', 'e']);
  assert.equal(all.forbidden, 0);
  console.log('\nTẤT CẢ ĐỀU ĐẠT');
} finally {
  await browser.close();
}

// Thao tác trên vườn: chuyển tầng, chạm chậu, nhận biết trạng thái, kéo dụng cụ.

export const VIEWPORT = { width: 867, height: 657 };

// Chỉ những nút khớp các mẫu này mới được kéo.
const HARVEST = /^Thu hoạch /;
const PEST = /(bắt|vợt).*trùng|linh trùng/i;
const GROWING = /^(Chiết Cành|Nhổ bỏ linh thảo)/;
const SEED = /^Gieo (.+?) \(([\d.]+) Dược Tiền/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Garden {
  constructor(page, { log = console.log } = {}) {
    this.page = page;
    this.log = log;
  }

  /** Các nút đang hiện trên màn hình: nhãn, chữ, vị trí. */
  async buttons() {
    return this.page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .map((b) => {
          const r = b.getBoundingClientRect();
          return {
            label: b.getAttribute('aria-label') || '',
            text: (b.textContent || '').trim(),
            disabled: b.disabled,
            x: r.x + r.width / 2,
            y: r.y + r.height / 2,
            w: r.width,
            h: r.height,
          };
        })
        .filter((b) => b.w > 0 && b.h > 0 && b.x > 0 && b.y > 0 && b.x < innerWidth && b.y < innerHeight),
    );
  }

  async floors() {
    return this.page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .map((b) => (b.textContent || '').trim())
        .filter((t) => /^T\d+$/.test(t))
        .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))),
    );
  }

  async gameData(request) {
    return this.page.evaluate((request) => {
      for (const canvas of document.querySelectorAll('canvas')) {
        const host = canvas.parentElement;
        const key = host && Object.keys(host).find((k) => k.startsWith('__reactFiber$'));
        let fiber = key && host[key];
        while (fiber) {
          const store = fiber.memoizedProps?.store;
          if (typeof store?.getState === 'function') {
            const state = store.getState();
            const snapshot = state?.snapshot;
            if (Array.isArray(snapshot?.floors) && Array.isArray(snapshot?.pots)) {
              if (request.type === 'snapshot') {
                if (!Number.isFinite(state.serverOffsetMs)) throw new Error('Không đọc được giờ máy chủ.');
                return {
                  now: Date.now() + state.serverOffsetMs,
                  floors: snapshot.floors.map((floor) => floor.floorIndex),
                  pots: snapshot.pots.map((pot) => ({
                    floor: pot.floorIndex,
                    slot: pot.slotIndex,
                    plant: pot.plantId,
                    ready: pot.readyAtMs,
                    bug: pot.hasBug,
                  })),
                };
              }
              if (typeof store.canvasHitTester !== 'function') {
                throw new Error('Không xác định được vị trí chậu trên màn hình.');
              }
              if (request.type === 'floorSample') {
                if (!Number.isInteger(state.cameraTelemetry?.activeFloor)) {
                  throw new Error('Không đọc được tầng hiện tại của game.');
                }
                if (state.cameraTelemetry.activeFloor !== request.floor) return null;
              }
              if (request.type === 'path') {
                for (let i = 1; i < request.points.length; i++) {
                  const from = request.points[i - 1], to = request.points[i];
                  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
                  for (let step = 0; step <= steps; step++) {
                    const x = from.x + (to.x - from.x) * step / steps;
                    const y = from.y + (to.y - from.y) * step / steps;
                    const hit = store.canvasHitTester(x, y);
                    if (hit?.kind === 'pot' && hit.floorIndex !== request.floor) {
                      throw new Error('Đường kéo đi qua chậu ở tầng khác; đã dừng để tránh thao tác nhầm.');
                    }
                  }
                }
                return true;
              }
              const rect = canvas.getBoundingClientRect();
              const left = Math.max(0, Math.ceil(rect.left));
              const right = Math.min(innerWidth, Math.floor(rect.right));
              const top = Math.max(0, Math.ceil(rect.top));
              const bottom = Math.min(innerHeight, Math.floor(rect.bottom));
              const points = [];
              const bySlot = new Map();
              let sampleSlot = null;
              for (let y = top + 6; y < bottom; y += 12) {
                for (let x = left + 6; x < right; x += 12) {
                  if (document.elementFromPoint(x, y) !== canvas) continue;
                  const hit = store.canvasHitTester(x, y);
                  if (request.type === 'blank' && !hit) return { x, y };
                  if (request.type === 'pot' && hit?.kind === 'pot' &&
                      hit.floorIndex === request.floor && hit.slotIndex === request.slot) points.push({ x, y });
                  if (request.type === 'pots' && hit?.kind === 'pot' && hit.floorIndex === request.floor &&
                      Number.isInteger(hit.slotIndex) && hit.slotIndex >= 0 && hit.slotIndex < 4) {
                    if (!bySlot.has(hit.slotIndex)) bySlot.set(hit.slotIndex, []);
                    bySlot.get(hit.slotIndex).push({ x, y });
                  }
                  if (request.type === 'floorSample' && hit?.kind === 'pot' && hit.floorIndex === request.floor &&
                      Number.isInteger(hit.slotIndex) && hit.slotIndex >= 0 && hit.slotIndex < 4) {
                    if (sampleSlot === null) sampleSlot = hit.slotIndex;
                    if (hit.slotIndex === sampleSlot) points.push({ x, y });
                  }
                }
              }
              const centerPoint = (points) => {
                const center = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
                center.x /= points.length;
                center.y /= points.length;
                points.sort((a, b) => ((a.x - center.x) ** 2 + (a.y - center.y) ** 2) -
                  ((b.x - center.x) ** 2 + (b.y - center.y) ** 2));
                return points[0];
              };
              if (request.type === 'floorSample') {
                return points.length ? { ...centerPoint(points), slot: sampleSlot } : null;
              }
              if (request.type === 'pots') {
                return Array.from({ length: 4 }, (_, slot) => {
                  const candidates = bySlot.get(slot);
                  if (!candidates?.length) throw new Error('Không nhìn thấy chậu cần thao tác. Hãy kiểm tra vị trí tầng và khung trang.');
                  return centerPoint(candidates);
                });
              }
              if (points.length) return centerPoint(points);
              throw new Error(request.type === 'blank'
                ? 'Không tìm thấy vị trí trống an toàn để đóng bảng.'
                : 'Không nhìn thấy chậu cần thao tác. Hãy kiểm tra vị trí tầng và khung trang.');
            }
          }
          fiber = fiber.return;
        }
      }
      throw new Error('Không đọc được dữ liệu vườn trên trang. Hãy mở đúng trang Dược Viên và thử lại.');
    }, request);
  }

  async snapshot() {
    return this.gameData({ type: 'snapshot' });
  }

  async potPoint(floor, pot) {
    return this.gameData({ type: 'pot', floor: Number(floor.slice(1)) - 1, slot: pot });
  }

  async pressFloor(name) {
    const ok = await this.page.evaluate((n) => {
      const b = [...document.querySelectorAll('button')].find((e) => (e.textContent || '').trim() === n);
      if (b) b.click();
      return Boolean(b);
    }, name);
    if (!ok) throw new Error(`Không thấy nút ${name}`);
  }

  async goTo(floor) {
    await this.pressFloor(floor);
    const deadline = Date.now() + 8000;
    let last = null, stableSince = 0;
    while (Date.now() < deadline) {
      const sample = await this.gameData({ type: 'floorSample', floor: Number(floor.slice(1)) - 1 });
      if (sample && last && sample.slot === last.slot && Math.hypot(sample.x - last.x, sample.y - last.y) <= 1) {
        if (Date.now() - stableSince >= 200) return;
      } else {
        stableSince = Date.now();
      }
      last = sample;
      await sleep(50);
    }
    throw new Error(`Tầng ${floor} chưa ổn định hoặc không nhìn thấy chậu. Hãy kiểm tra trang game.`);
  }

  /** Chạm một chậu rồi đọc xem nó đang ở trạng thái nào. */
  async inspect(floor, pot) {
    const point = await this.potPoint(floor, pot);
    await this.page.mouse.click(point.x, point.y);
    try {
      await this.page.locator('button[aria-label="Chi tiết đỉnh"]').first().waitFor({ state: 'visible', timeout: 2500 });
    } catch (e) {
      if (e.name !== 'TimeoutError') throw e;
    }
    const all = await this.buttons();
    // Không có nút này nghĩa là chưa chạm trúng chậu, ví dụ đang mở bảng khác.
    if (!all.some((b) => b.label === 'Chi tiết đỉnh')) return { state: 'unknown', all };

    const find = (re) => all.find((b) => !b.disabled && re.test(b.label));
    const pest = find(PEST);
    if (pest) return { state: 'pest', tool: pest, all };
    const ripe = find(HARVEST);
    if (ripe) return { state: 'ripe', tool: ripe, all };
    if (find(SEED)) return { state: 'empty', all };
    if (find(GROWING)) return { state: 'growing', all };
    return { state: 'unknown', all };
  }

  async closeMenu() {
    const point = await this.gameData({ type: 'blank' });
    await this.page.mouse.click(point.x, point.y);
    await this.page.locator('button[aria-label="Chi tiết đỉnh"]').first().waitFor({ state: 'hidden', timeout: 3000 });
  }

  async drag(from, floor, pot) {
    const { mouse } = this.page;
    const point = await this.potPoint(floor, pot);
    await mouse.move(from.x, from.y);
    await mouse.down();
    await mouse.move(point.x, point.y, { steps: 15 });
    await mouse.up();
    await sleep(1500);
  }

  async sweep(from, floor) {
    const points = await this.gameData({ type: 'pots', floor: Number(floor.slice(1)) - 1 });
    await this.gameData({ type: 'path', floor: Number(floor.slice(1)) - 1, points: [from, ...points] });
    const { mouse } = this.page;
    await mouse.move(from.x, from.y);
    await mouse.down();
    try {
      for (const point of points) {
        await mouse.move(point.x, point.y, { steps: 15 });
        await sleep(150);
      }
    } finally {
      await mouse.up();
    }
  }

  async nextSeedPage(all) {
    const next = all.find((b) => b.label === 'Trang sau' && !b.disabled);
    if (!next) return false;
    const previous = all.filter((b) => SEED.test(b.label)).map((b) => b.label).join('\n');
    await this.page.mouse.click(next.x, next.y);
    await this.page.waitForFunction((previous) =>
      [...document.querySelectorAll('button')]
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.x + r.width / 2 > 0 && r.y + r.height / 2 > 0 &&
            r.x + r.width / 2 < innerWidth && r.y + r.height / 2 < innerHeight;
        })
        .map((b) => b.getAttribute('aria-label') || '')
        .filter((label) => /^Gieo (.+?) \(([\d.]+) Dược Tiền/.test(label))
        .join('\n') !== previous, previous, { timeout: 3000 });
    return true;
  }

  /** Tìm hạt giống theo tên, lật trang nếu cần. */
  async findSeed(name) {
    for (let i = 0; i < 4; i++) {
      const all = await this.buttons();
      for (const b of all) {
        const m = SEED.exec(b.label);
        if (m && m[1] === name) {
          return { button: b, price: Number(m[2].replaceAll('.', '')), disabled: b.disabled };
        }
      }
      if (!await this.nextSeedPage(all)) return null;
    }
    return null;
  }

  /** Đọc danh sách hạt giống trong bảng gieo đang mở (lật hết các trang). */
  async listSeeds() {
    const seen = new Map();
    for (let i = 0; i < 4; i++) {
      const all = await this.buttons();
      for (const b of all) {
        const m = SEED.exec(b.label);
        if (m) seen.set(m[1], { name: m[1], price: Number(m[2].replaceAll('.', '')), disabled: b.disabled });
      }
      if (!await this.nextSeedPage(all)) break;
    }
    return [...seen.values()];
  }

  async toast() {
    return this.page.evaluate(() =>
      [...document.querySelectorAll('[role=status]')]
        .map((e) => (e.textContent || '').trim())
        .filter(Boolean)
        .join(' | '),
    );
  }
}

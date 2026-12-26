const ACTION_STATE = { thu: 'ripe', bo: 'pest', trong: 'empty' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class SpendLimitError extends Error {}

export class TerminalGarden {
  constructor(garden, { maxSpendPerRound, prepareAction = async () => {} }) {
    this.garden = garden;
    this.maxSpendPerRound = maxSpendPerRound;
    this.prepareAction = prepareAction;
    this.floors = {};
    this.scannedAt = null;
  }

  async inspect(floor, pot) {
    let seen = await this.garden.inspect(floor, pot);
    if (seen.state === 'unknown') {
      await this.garden.goTo(floor);
      seen = await this.garden.inspect(floor, pot);
    }
    return seen;
  }

  async scan() {
    const snapshot = await this.garden.snapshot();
    if (!Number.isFinite(snapshot.now) || !Array.isArray(snapshot.floors) ||
        !snapshot.floors.length || !Array.isArray(snapshot.pots)) {
      throw new Error('Không thấy dữ liệu vườn hợp lệ. Hãy kiểm tra tab game và đăng nhập.');
    }
    const floors = {};
    for (const index of snapshot.floors) {
      if (!Number.isInteger(index) || index < 0 || Object.hasOwn(floors, `T${index + 1}`)) {
        throw new Error('Dữ liệu tầng không hợp lệ.');
      }
      floors[`T${index + 1}`] = Array(4).fill('unknown');
    }
    const seen = new Set();
    for (const pot of snapshot.pots) {
      const floor = `T${pot.floor + 1}`;
      if (!Number.isInteger(pot.floor) || !Object.hasOwn(floors, floor) ||
          !Number.isInteger(pot.slot) || pot.slot < 0 || pot.slot >= 4) {
        throw new Error('Dữ liệu vị trí chậu không hợp lệ.');
      }
      const key = `${floor}:${pot.slot}`;
      if (seen.has(key)) throw new Error('Dữ liệu chậu bị trùng.');
      seen.add(key);
      let state = 'unknown';
      if (typeof pot.bug === 'boolean' && (pot.plant === null || typeof pot.plant === 'string')) {
        if (pot.bug) state = 'pest';
        else if (pot.plant === null) state = 'empty';
        else if (Number.isFinite(pot.ready)) state = pot.ready <= snapshot.now ? 'ripe' : 'growing';
      }
      floors[floor][pot.slot] = state;
    }
    this.floors = floors;
    this.scannedAt = new Date();
  }

  validatePot(floor, pot) {
    if (!Object.hasOwn(this.floors, floor) || !Number.isInteger(pot) || pot < 0 || pot > 3) {
      throw new Error('Tầng hoặc chậu không hợp lệ. Hãy quét lại và chọn chậu có trong bảng.');
    }
  }

  async openPot(floor, pot, expected) {
    this.validatePot(floor, pot);
    await this.prepareAction();
    await this.garden.goTo(floor);
    const seen = await this.inspect(floor, pot);
    if (seen.state !== expected) {
      await this.garden.closeMenu(floor);
      await this.scan();
      throw new Error('Trạng thái chậu đã thay đổi; bảng đã được cập nhật.');
    }
    return seen;
  }

  async seeds(floor, pot) {
    await this.openPot(floor, pot, 'empty');
    try {
      return await this.garden.listSeeds();
    } finally {
      await this.garden.closeMenu(floor);
    }
  }

  async act(floor, pot, action, crop, budget = { reserved: 0 }) {
    const expected = ACTION_STATE[action];
    if (!expected) throw new Error('Thao tác không hợp lệ.');
    const seen = await this.openPot(floor, pot, expected);
    let tool = seen.tool;
    if (action === 'trong') {
      const seed = await this.garden.findSeed(crop);
      if (!seed || seed.disabled) {
        await this.garden.closeMenu(floor);
        throw new Error('Không tìm thấy cây hoặc chưa đủ điều kiện gieo.');
      }
      if (!Number.isFinite(this.maxSpendPerRound) || this.maxSpendPerRound < 0 ||
          !Number.isFinite(seed.price) || seed.price < 0 ||
          !Number.isFinite(budget.reserved) || budget.reserved < 0) {
        await this.garden.closeMenu(floor);
        throw new Error('Hạn mức hoặc giá cây không hợp lệ.');
      }
      // Đường kéo có thể gieo thêm chậu bên cạnh.
      if (budget.reserved + seed.price * 2 > this.maxSpendPerRound) {
        await this.garden.closeMenu(floor);
        throw new SpendLimitError(`Không đủ hạn mức ${this.maxSpendPerRound} Dược Tiền cho thao tác an toàn.`);
      }
      budget.reserved += seed.price * 2;
      tool = seed.button;
    }
    await this.garden.drag(tool, floor, pot);
    const toast = await this.garden.toast();
    await this.scan();
    if (this.floors[floor][pot] === expected || this.floors[floor][pot] === 'unknown') {
      throw new Error(`Chưa xác nhận được thao tác. ${toast}`);
    }
    return toast;
  }

  async actFloor(floor, action, crop, budget = { reserved: 0 }, onResult = () => {}) {
    if (!['thu', 'bo', 'trong'].includes(action)) throw new Error('Thao tác theo tầng không hợp lệ.');
    await this.scan();
    this.validatePot(floor, 0);
    const expected = ACTION_STATE[action];
    let targets = this.floors[floor].flatMap((state, pot) => state === expected ? [pot] : []);
    if (!targets.length) return { completed: 0, remaining: [], limit: null };
    const seen = await this.openPot(floor, targets[0], expected);
    await this.scan();
    this.validatePot(floor, 0);
    targets = this.floors[floor].flatMap((state, pot) => state === expected ? [pot] : []);
    if (!targets.length) {
      await this.garden.closeMenu(floor);
      return { completed: 0, remaining: [], limit: null };
    }
    let tool = seen.tool;
    if (action === 'trong') {
      const seed = await this.garden.findSeed(crop);
      if (!seed || seed.disabled) {
        await this.garden.closeMenu(floor);
        throw new Error('Không tìm thấy cây hoặc chưa đủ điều kiện gieo.');
      }
      if (!Number.isFinite(this.maxSpendPerRound) || this.maxSpendPerRound < 0 ||
          !Number.isFinite(seed.price) || seed.price < 0 ||
          !Number.isFinite(budget.reserved) || budget.reserved < 0) {
        await this.garden.closeMenu(floor);
        throw new Error('Hạn mức hoặc giá cây không hợp lệ.');
      }
      if (budget.reserved + seed.price * 4 > this.maxSpendPerRound) {
        await this.garden.closeMenu(floor);
        return this.actFloorIndividually(floor, action, crop, budget, targets, onResult);
      }
      budget.reserved += seed.price * 4;
      tool = seed.button;
    }
    await this.garden.sweep(tool, floor);
    const deadline = Date.now() + 3500;
    let remaining, confirmedSince = null, confirmed = false;
    do {
      await this.scan();
      remaining = targets.filter((pot) => this.floors[floor][pot] === expected || this.floors[floor][pot] === 'unknown');
      if (remaining.length) confirmedSince = null;
      else if (confirmedSince === null) confirmedSince = Date.now();
      else if (Date.now() - confirmedSince >= 200) { confirmed = true; break; }
      if (Date.now() >= deadline) break;
      await sleep(Math.max(0, Math.min(100, deadline - Date.now())));
    } while (true);
    const toast = await this.garden.toast();
    if (confirmed || remaining.length) {
      for (const pot of targets) if (!remaining.includes(pot)) onResult({ pot, toast, swept: true });
    }
    if (!confirmed) {
      if (!remaining.length) remaining = targets;
      throw new Error(`Chưa xác nhận được thao tác tại ${remaining.map((pot) => `${floor}-${pot + 1}`).join(', ')}. ${toast}`);
    }
    return { completed: targets.length, remaining: [], limit: null };
  }

  async actFloorIndividually(floor, action, crop, budget, targets, onResult) {
    const expected = ACTION_STATE[action];
    let completed = 0;
    for (let i = 0; i < targets.length; i++) {
      const pot = targets[i];
      if (this.floors[floor][pot] !== expected) {
        onResult({ pot, skipped: true });
        continue;
      }
      try {
        const toast = await this.act(floor, pot, action, crop, budget);
        completed++;
        onResult({ pot, toast });
      } catch (e) {
        if (!(e instanceof SpendLimitError)) throw e;
        return { completed, remaining: targets.slice(i).filter((p) => this.floors[floor][p] === expected), limit: e.message };
      }
    }
    return { completed, remaining: [], limit: null };
  }

  async actAll(action, onResult = () => {}, onFloor = () => {}) {
    if (!['thu', 'bo'].includes(action)) throw new Error('Thao tác toàn vườn không hợp lệ.');
    await this.scan();
    const floors = Object.keys(this.floors);
    let completed = 0;
    for (const floor of floors) {
      if (!this.floors[floor]?.includes(ACTION_STATE[action])) continue;
      onFloor(floor);
      const result = await this.actFloor(floor, action, undefined, undefined,
        (event) => onResult({ floor, ...event }));
      completed += result.completed;
    }
    return { completed };
  }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { TerminalGarden } from '../src/terminal-garden.js';

function setup() {
  const pots = ['ripe', 'empty', 'pest', 'growing'];
  let dragged = 0, scanned = 0, interactions = 0;
  const garden = {
    snapshot: async () => {
      scanned++;
      return { now: 1000, floors: [0], pots: pots.map((state, slot) => ({
        floor: 0, slot, plant: state === 'empty' ? null : 'plant',
        ready: state === 'ripe' ? 1000 : 2000, bug: state === 'pest',
      })) };
    },
    goTo: async () => { interactions++; },
    inspect: async (_floor, pot) => { interactions++; return { state: pots[pot], tool: { pot, state: pots[pot] } }; },
    closeMenu: async () => { interactions++; },
    listSeeds: async () => [{ name: 'Cây A', price: 100, disabled: false }],
    findSeed: async (name) => name === 'Cây A' ? { button: { state: 'empty' }, price: 100, disabled: false } : null,
    drag: async (_tool, _floor, pot) => {
      dragged++;
      pots[pot] = { ripe: 'empty', empty: 'growing', pest: 'growing' }[pots[pot]];
    },
    sweep: async (tool) => {
      dragged++;
      for (let pot = 0; pot < pots.length; pot++) {
        if (pots[pot] === tool.state) pots[pot] = { ripe: 'empty', empty: 'growing', pest: 'growing' }[pots[pot]];
      }
    },
    toast: async () => 'OK',
  };
  const panel = new TerminalGarden(garden, { maxSpendPerRound: 200 });
  return { panel, garden, pots, counts: () => ({ dragged, scanned, interactions }) };
}

test('quét chỉ đọc trạng thái và giữ bảng cũ nếu quét thất bại', async () => {
  const { panel, garden, counts } = setup();
  await panel.scan();
  assert.deepEqual(panel.floors, { T1: ['ripe', 'empty', 'pest', 'growing'] });
  assert.ok(panel.scannedAt instanceof Date);
  assert.deepEqual(counts(), { dragged: 0, scanned: 1, interactions: 0 });
  garden.snapshot = async () => ({ now: 1000, floors: [], pots: [] });
  await assert.rejects(panel.scan(), /Không thấy dữ liệu vườn/);
  assert.deepEqual(panel.floors.T1, ['ripe', 'empty', 'pest', 'growing']);
});

test('quét đủ 4 chậu theo giờ máy chủ và không đoán dữ liệu thiếu', async () => {
  const { panel, garden } = setup();
  garden.snapshot = async () => ({
    now: 5000,
    floors: [0, 1],
    pots: [
      { floor: 0, slot: 0, plant: 'a', ready: 5000, bug: false },
      { floor: 0, slot: 1, plant: 'a', ready: 5001, bug: false },
      { floor: 0, slot: 2, plant: null, ready: null, bug: false },
      { floor: 0, slot: 3, plant: 'a', ready: 1, bug: true },
      { floor: 1, slot: 0, plant: 'a', ready: null, bug: false },
    ],
  });
  await panel.scan();
  assert.deepEqual(panel.floors.T1, ['ripe', 'growing', 'empty', 'pest']);
  assert.deepEqual(panel.floors.T2, ['unknown', 'unknown', 'unknown', 'unknown']);
});

test('từ chối dữ liệu vị trí trùng thay vì hiển thị sai', async () => {
  const { panel, garden } = setup();
  await panel.scan();
  const before = panel.floors;
  garden.snapshot = async () => ({
    now: 1000, floors: [0], pots: [
      { floor: 0, slot: 0 }, { floor: 0, slot: 0 },
    ],
  });
  await assert.rejects(panel.scan(), /bị trùng/);
  assert.equal(panel.floors, before);
});

test('chọn cây rồi gieo và cập nhật cả tầng', async () => {
  const { panel, counts } = setup();
  await panel.scan();
  assert.deepEqual(await panel.seeds('T1', 1), [{ name: 'Cây A', price: 100, disabled: false }]);
  assert.equal(counts().dragged, 0);
  assert.equal(await panel.act('T1', 1, 'trong', 'Cây A'), 'OK');
  assert.equal(panel.floors.T1[1], 'growing');
  assert.equal(counts().dragged, 1);
});

test('không thao tác khi chậu đổi trạng thái hoặc vượt hạn mức', async () => {
  const { panel, pots, counts } = setup();
  await panel.scan();
  pots[0] = 'growing';
  await assert.rejects(panel.act('T1', 0, 'thu'), /đã thay đổi/);
  assert.equal(panel.floors.T1[0], 'growing');
  panel.maxSpendPerRound = 199;
  await assert.rejects(panel.act('T1', 1, 'trong', 'Cây A'), /hạn mức/);
  assert.equal(counts().dragged, 0);
});

test('không báo thành công nếu thao tác không đổi trạng thái', async () => {
  const { panel, garden } = setup();
  await panel.scan();
  garden.drag = async () => {};
  await assert.rejects(panel.act('T1', 2, 'bo'), /Chưa xác nhận/);
});

test('thu hoạch và bắt bọ chỉ khi người dùng chọn', async () => {
  const { panel, counts } = setup();
  await panel.scan();
  await panel.act('T1', 0, 'thu');
  await panel.act('T1', 2, 'bo');
  assert.deepEqual(panel.floors.T1, ['empty', 'empty', 'growing', 'growing']);
  assert.equal(counts().dragged, 2);
});

test('thu cả tầng chỉ xử lý chậu chín', async () => {
  const { panel, pots, counts } = setup();
  pots.splice(0, 4, 'ripe', 'pest', 'ripe', 'empty');
  await panel.scan();
  const events = [];
  const result = await panel.actFloor('T1', 'thu', undefined, undefined, (event) => events.push(event));
  assert.equal(result.completed, 2);
  assert.deepEqual(pots, ['empty', 'pest', 'empty', 'empty']);
  assert.deepEqual(events.map((event) => event.pot), [0, 2]);
  assert.equal(counts().dragged, 1);
});

test('bắt bọ theo tầng chỉ xử lý chậu có bọ', async () => {
  const { panel, pots, counts } = setup();
  pots.splice(0, 4, 'pest', 'ripe', 'pest', 'empty');
  await panel.scan();
  const result = await panel.actFloor('T1', 'bo');
  assert.equal(result.completed, 2);
  assert.deepEqual(pots, ['growing', 'ripe', 'growing', 'empty']);
  assert.equal(counts().dragged, 1);
});

test('cập nhật danh sách chậu ngay trước khi kéo lướt', async () => {
  const { panel, garden, pots } = setup();
  pots.splice(0, 4, 'ripe', 'growing', 'growing', 'growing');
  garden.inspect = async () => {
    pots[1] = 'ripe';
    return { state: 'ripe', tool: { state: 'ripe' } };
  };
  const result = await panel.actFloor('T1', 'thu');
  assert.equal(result.completed, 2);
  assert.deepEqual(pots, ['empty', 'empty', 'growing', 'growing']);
});

test('chờ trạng thái ổn định sau khi kéo lướt', async () => {
  const { panel, garden, pots } = setup();
  pots.splice(0, 4, 'ripe', 'growing', 'growing', 'growing');
  let finalUpdate = false;
  garden.sweep = async () => {
    pots[0] = 'empty';
    setTimeout(() => { pots[0] = 'ripe'; }, 50);
    setTimeout(() => { pots[0] = 'empty'; finalUpdate = true; }, 350);
  };
  const result = await panel.actFloor('T1', 'thu');
  assert.equal(finalUpdate, true);
  assert.equal(result.completed, 1);
  assert.equal(panel.floors.T1[0], 'empty');
});

test('bắt bọ và thu toàn vườn chỉ xử lý đúng trạng thái trên từng tầng', async () => {
  const floors = {
    T1: ['pest', 'ripe', 'empty', 'growing'],
    T2: ['ripe', 'pest', 'growing', 'empty'],
  };
  const dragged = [];
  const garden = {
    snapshot: async () => ({
      now: 1000, floors: [0, 1],
      pots: Object.entries(floors).flatMap(([floor, pots]) => pots.map((state, slot) => ({
        floor: Number(floor.slice(1)) - 1, slot, plant: state === 'empty' ? null : 'plant',
        ready: state === 'ripe' ? 1000 : 2000, bug: state === 'pest',
      }))),
    }),
    goTo: async () => {},
    inspect: async (floor, pot) => ({ state: floors[floor][pot], tool: { state: floors[floor][pot] } }),
    drag: async (_tool, floor, pot) => {
      dragged.push(`${floor}-${pot + 1}`);
      floors[floor][pot] = floors[floor][pot] === 'pest' ? 'growing' : 'empty';
    },
    sweep: async (tool, floor) => {
      floors[floor].forEach((state, pot) => {
        if (state === tool.state) {
          dragged.push(`${floor}-${pot + 1}`);
          floors[floor][pot] = state === 'pest' ? 'growing' : 'empty';
        }
      });
    },
    toast: async () => 'OK',
  };
  const panel = new TerminalGarden(garden, { maxSpendPerRound: 200 });
  const events = [], progress = [];
  assert.equal((await panel.actAll('bo', (event) => events.push(event), (floor) => progress.push(floor))).completed, 2);
  assert.deepEqual(dragged, ['T1-1', 'T2-2']);
  assert.deepEqual(events.map((event) => event.floor), ['T1', 'T2']);
  assert.deepEqual(progress, ['T1', 'T2']);
  assert.equal((await panel.actAll('thu')).completed, 2);
  assert.deepEqual(dragged, ['T1-1', 'T2-2', 'T1-2', 'T2-1']);
  assert.deepEqual(floors, {
    T1: ['growing', 'empty', 'empty', 'growing'],
    T2: ['empty', 'growing', 'growing', 'empty'],
  });
  assert.equal((await panel.actAll('thu')).completed, 0);
});

test('trồng cả tầng dùng chung hạn mức và báo các chậu còn lại', async () => {
  const { panel, pots, counts } = setup();
  pots.splice(0, 4, 'empty', 'empty', 'empty', 'growing');
  panel.maxSpendPerRound = 300;
  await panel.scan();
  const result = await panel.actFloor('T1', 'trong', 'Cây A');
  assert.equal(result.completed, 1);
  assert.deepEqual(result.remaining, [1, 2]);
  assert.match(result.limit, /hạn mức/);
  assert.deepEqual(pots, ['growing', 'empty', 'empty', 'growing']);
  assert.equal(counts().dragged, 1);
});

test('trồng cả tầng kéo một lần khi đủ dự phòng bốn chậu', async () => {
  const { panel, pots, counts } = setup();
  pots.splice(0, 4, 'empty', 'empty', 'growing', 'empty');
  panel.maxSpendPerRound = 400;
  const budget = { reserved: 0 };
  const result = await panel.actFloor('T1', 'trong', 'Cây A', budget);
  assert.equal(result.completed, 3);
  assert.equal(counts().dragged, 1);
  assert.equal(budget.reserved, 400);
  assert.deepEqual(pots, ['growing', 'growing', 'growing', 'growing']);
});

test('báo lỗi nếu kéo lướt chưa xử lý hết chậu', async () => {
  const { panel, garden, pots } = setup();
  pots.splice(0, 4, 'ripe', 'ripe', 'growing', 'growing');
  garden.sweep = async () => { pots[0] = 'empty'; };
  const events = [];
  await assert.rejects(panel.actFloor('T1', 'thu', undefined, undefined, (event) => events.push(event)), /T1-2/);
  assert.deepEqual(events.map((event) => event.pot), [0]);
});

test('trồng riêng từng chậu chia sẻ hạn mức giữa các lựa chọn', async () => {
  const { panel, garden, pots, counts } = setup();
  pots.splice(0, 4, 'empty', 'empty', 'empty', 'growing');
  garden.findSeed = async (name) => ({ button: {}, price: name === 'Cây A' ? 100 : 50, disabled: false });
  panel.maxSpendPerRound = 300;
  await panel.scan();
  const budget = { reserved: 0 };
  await panel.act('T1', 0, 'trong', 'Cây A', budget);
  await panel.act('T1', 1, 'trong', 'Cây B', budget);
  await assert.rejects(panel.act('T1', 2, 'trong', 'Cây B', budget), /hạn mức/);
  assert.equal(counts().dragged, 2);
  assert.deepEqual(pots, ['growing', 'growing', 'empty', 'growing']);
});

test('không gieo lại chậu đã bị ảnh hưởng bởi lần kéo trước', async () => {
  const { panel, garden, pots } = setup();
  pots.splice(0, 4, 'empty', 'empty', 'growing', 'growing');
  garden.drag = async (_tool, _floor, pot) => {
    pots[pot] = 'growing';
    pots[pot + 1] = 'growing';
  };
  await panel.scan();
  const events = [];
  const result = await panel.actFloor('T1', 'trong', 'Cây A', undefined, (event) => events.push(event));
  assert.equal(result.completed, 1);
  assert.deepEqual(events.map((event) => Boolean(event.skipped)), [false, true]);
});

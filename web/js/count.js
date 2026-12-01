// 헌금 정산: 헌금 집계 때 항목별로 금종(5만원권 ~ 10원) 매수를 입력하면 금액을 자동 계산한다.
import { DENOMINATIONS, countTotals, lastSunday } from './core.js';

let h, won, sb, toast, fail, can;
export function setupCount(deps) { ({ h, won, sb, toast, fail, can } = deps); }

const label = (d) => (d >= 1000 ? `${d / 10000 >= 1 ? d / 10000 + '만' : d / 1000 + '천'}원권` : `${d}원`);
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 시간

export async function renderCount(root) {
  const { data: cats, error } = await sb.from('categories').select('*').order('sort_order');
  if (error) throw error;
  const categories = cats.filter((c) => c.active !== false);

  const week = h('input', { type: 'date', id: 'count-week', value: lastSunday(today()) });
  const counts = {};          // { catId: { denom: qty } }
  const inputs = new Map();   // `${cat}|${denom}` -> input
  const catCells = new Map(); // catId -> td
  const foot = {};            // 합계 칸들
  const compare = h('div');
  const status = h('span', { class: 'muted' });
  let dirty = false;
  let badge = null;

  const recalc = () => {
    const t = countTotals(counts);
    if (badge) badge.textContent = won(t.total);
    for (const c of categories) catCells.get(c.id).textContent = won(t.byCat[c.id] || 0);
    for (const d of DENOMINATIONS) {
      foot.qty[d].textContent = t.byDenom[d].qty.toLocaleString('ko-KR');
      foot.amt[d].textContent = won(t.byDenom[d].amount);
    }
    foot.qtyAll.textContent = `${t.totalQty.toLocaleString('ko-KR')}장/개`;
    foot.total.textContent = won(t.total);
    drawCompare(t);
  };

  const qtyInput = (catId, d) => {
    const i = h('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', class: 'qty', 'aria-label': `${label(d)} 매수` });
    i.addEventListener('input', () => {
      (counts[catId] ||= {})[d] = Math.max(0, Math.floor(Number(i.value) || 0));
      dirty = true; status.textContent = '저장하지 않은 변경이 있습니다.';
      recalc();
    });
    // 엔터 → 같은 금종의 다음 항목으로
    i.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const idx = categories.findIndex((c) => c.id === catId);
      const next = categories[idx + 1];
      if (next) inputs.get(`${next.id}|${d}`).focus();
    });
    inputs.set(`${catId}|${d}`, i);
    return i;
  };

  foot.qty = {}; foot.amt = {};
  const table = h('table', { class: 'count' },
    h('tr', {}, h('th', {}, '헌금 항목'), DENOMINATIONS.map((d) => h('th', { class: 'num' }, label(d))), h('th', { class: 'num' }, '금액')),
    categories.map((c) => {
      const cell = h('td', { class: 'num amt' });
      catCells.set(c.id, cell);
      return h('tr', {}, h('td', { class: 'name' }, c.name), DENOMINATIONS.map((d) => h('td', {}, qtyInput(c.id, d))), cell);
    }),
    h('tr', { class: 'sum' }, h('th', {}, '매수 합계'),
      DENOMINATIONS.map((d) => (foot.qty[d] = h('td', { class: 'num' }))), (foot.qtyAll = h('td', { class: 'num' }))),
    h('tr', { class: 'sum' }, h('th', {}, '금종별 금액'),
      DENOMINATIONS.map((d) => (foot.amt[d] = h('td', { class: 'num' }))), (foot.total = h('td', { class: 'num grand' }))));

  async function load() {
    for (const k of Object.keys(counts)) delete counts[k];
    const { data, error: e } = await sb.from('cash_counts').select('category_id,denomination,qty').eq('week_date', week.value);
    if (e) throw e;
    for (const r of data) (counts[r.category_id] ||= {})[r.denomination] = r.qty;
    for (const [k, i] of inputs) {
      const [c, d] = k.split('|').map(Number);
      const q = counts[c]?.[d];
      i.value = q ? String(q) : '';
    }
    fileSums = await loadFileSums();
    dirty = false;
    status.textContent = data.length ? '저장된 계수를 불러왔습니다.' : '이 주일에 저장된 계수가 없습니다.';
    recalc();
  }

  // 같은 주일에 올린 오프라인(현금) 파일 금액과 비교
  let fileSums = new Map();
  async function loadFileSums() {
    const { data, error: e } = await sb.from('offering_week_sums').select('category_id,channel,amount').eq('week_date', week.value);
    if (e) throw e;
    return new Map(data.filter((r) => r.channel === 'cash').map((r) => [r.category_id, r.amount]));
  }
  function drawCompare(t) {
    if (!fileSums.size) {
      compare.replaceChildren(h('p', { class: 'muted' }, '이 주일에 올린 오프라인(현금) 파일이 없어 비교하지 않습니다.'));
      return;
    }
    let diffAll = 0;
    const rows = categories.map((c) => {
      const a = t.byCat[c.id] || 0, f = fileSums.get(c.id) || 0;
      if (!a && !f) return null;
      diffAll += a - f;
      return h('tr', {}, h('td', {}, c.name), h('td', { class: 'num' }, won(a)), h('td', { class: 'num' }, won(f)),
        h('td', { class: 'num ' + (a === f ? 'ok' : 'bad') }, a === f ? '일치' : won(a - f)));
    }).filter(Boolean);
    compare.replaceChildren(h('div', { class: 'table-wrap compact' }, h('table', {},
      h('tr', {}, ['항목', '계수 금액', '오프라인 파일', '차이'].map((x) => h('th', {}, x))),
      rows,
      h('tr', { class: 'sum' }, h('th', {}, '합계'), h('td', { class: 'num' }, won(t.total)),
        h('td', { class: 'num' }, won([...fileSums.values()].reduce((a, b) => a + b, 0))),
        h('td', { class: 'num ' + (diffAll === 0 ? 'ok' : 'bad') }, diffAll === 0 ? '일치' : won(diffAll))))));
  }

  const saveBtn = h('button', {}, '저장');
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const rows = [];
      for (const [c, row] of Object.entries(counts)) for (const d of DENOMINATIONS) {
        if (row[d] > 0) rows.push({ week_date: week.value, category_id: Number(c), denomination: d, qty: row[d] });
      }
      const { error: e1 } = await sb.from('cash_counts').delete().eq('week_date', week.value);
      if (e1) throw e1;
      if (rows.length) {
        const { error: e2 } = await sb.from('cash_counts').insert(rows);
        if (e2) throw e2;
      }
      dirty = false;
      status.textContent = `${week.value} 계수를 저장했습니다.`;
      toast('저장했습니다');
    } catch (e) { fail(e); } finally { saveBtn.disabled = false; }
  });

  const clearBtn = h('button', { class: 'secondary' }, '입력 지우기');
  let armed = false;
  clearBtn.addEventListener('click', () => {
    if (!armed) { armed = true; clearBtn.textContent = '정말 지울까요?'; setTimeout(() => { armed = false; clearBtn.textContent = '입력 지우기'; }, 3000); return; }
    armed = false; clearBtn.textContent = '입력 지우기';
    for (const k of Object.keys(counts)) delete counts[k];
    for (const i of inputs.values()) i.value = '';
    dirty = true; status.textContent = '입력을 지웠습니다. 저장하면 이 주일의 계수가 비워집니다.';
    recalc();
  });

  week.addEventListener('change', () => {
    if (dirty) toast('이전 주일의 저장하지 않은 변경은 버렸습니다.');
    load().catch(fail);
  });

  const editable = can('admin', 'clerk');
  if (!editable) { saveBtn.hidden = true; clearBtn.hidden = true; for (const i of inputs.values()) i.disabled = true; }

  root.append(
    h('section', { class: 'card' },
      h('div', { class: 'title-row' }, h('h2', {}, '헌금 정산'), h('span', { class: 'pct', id: 'count-total' })),
      h('p', { class: 'muted' }, '항목마다 금종별 매수를 입력하면 금액이 자동으로 계산됩니다. 엔터를 누르면 같은 금종의 다음 항목으로 내려갑니다.'),
      h('div', { class: 'row no-print' }, h('label', {}, '집계 주일', week), saveBtn, clearBtn,
        h('button', { class: 'secondary', onclick: () => window.print() }, '인쇄')),
      h('p', {}, status),
      h('div', { class: 'table-wrap' }, table)),
    h('section', { class: 'card' }, h('h2', {}, '오프라인 파일과 비교'), compare));

  badge = root.querySelector('#count-total');
  await load();
}

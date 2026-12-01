// 대시보드 / 정산(주별헌금내역·건축헌금내역 출력) 화면
// app.js 의 h, won, sb 를 받아 쓴다 (setup 으로 주입).
import { weeklyReport, buildingReport } from './core.js';

let h, won, sb;
let logAccess = () => {};
export function setupReports(deps) { ({ h, won, sb } = deps); logAccess = deps.logAccess || logAccess; }

const pct = (x) => (x == null ? '-' : (x * 100).toFixed(2) + '%');
const num = (v) => h('td', { class: 'num' }, v);

// Supabase 는 한 번에 최대 1000행만 돌려주므로 나눠서 모두 받는다
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

/** 보고서에 필요한 데이터 한 번에 읽기 */
async function loadData() {
  const [cats, sums, yearly, camps] = await Promise.all([
    sb.from('categories').select('*').order('sort_order'),
    fetchAll(() => sb.from('offering_week_sums').select('week_date,category_id,channel,amount').order('week_date')),
    sb.from('yearly_totals').select('*'),
    sb.from('campaigns').select('*'),
  ]);
  for (const r of [cats, yearly, camps]) if (r.error) throw r.error;
  const categories = cats.data.filter((c) => c.active !== false);
  const weeks = [...new Set(sums.map((s) => s.week_date))].sort().reverse();
  const id = (code) => categories.find((c) => c.code === code)?.id;
  return { categories, sums, yearly: yearly.data, campaigns: camps.data, weeks, buildingId: id('building'), retreatId: id('retreat') };
}

// 참여인원용: 서버가 이름·금액 없이 (항목, 사람 식별 해시, 헌금일자)만 준다 → 임원도 계산 가능
async function weekDetail(weekDate) {
  const { data, error } = await sb.rpc('week_participant_keys', { p_week: weekDate });
  if (error) throw error;
  return (data || []).map((r) => ({ week_date: weekDate, tx_date: r.d, category_id: r.category_id, donor_name: r.k }));
}

async function building(d, weekDate) {
  return buildingReport({
    offerings: d.sums, weekDetail: await weekDetail(weekDate), yearlyTotals: d.yearly, campaigns: d.campaigns,
    buildingId: d.buildingId, retreatId: d.retreatId, weekDate,
  });
}

const empty = (root) => root.append(h('section', { class: 'card' },
  h('h2', {}, '아직 헌금 데이터가 없습니다'),
  h('p', { class: 'muted' }, '헌금내역을 업로드하면 이곳에 당주·지난주 헌금과 건축헌금 현황이 표시됩니다.')));

// ---------------- 대시보드 ----------------
export async function renderDashboard(root) {
  const d = await loadData();
  if (!d.weeks.length) return empty(root);
  const [thisWeek, lastWeek] = d.weeks;
  const cur = weeklyReport(d.categories, d.sums, thisWeek);
  const prev = lastWeek ? weeklyReport(d.categories, d.sums, lastWeek) : null;

  const weekCard = (title, r) => {
    if (!r) return h('section', { class: 'card' }, h('h2', {}, title), h('p', { class: 'muted' }, '데이터 없음'));
    const rows = [...r.general, ...r.other].filter((l) => l.total > 0);
    return h('section', { class: 'card compact' },
      h('h2', {}, `${title} · ${r.weekDate}`),
      h('p', { class: 'big' }, won(r.grandTotal.total)),
      h('p', { class: 'muted' }, `온라인 ${won(r.grandTotal.online)} · 현금 ${won(r.grandTotal.cash)} · 일반재정 ${won(r.generalTotal.total)}`),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('tr', {}, h('th', {}, '항목'), h('th', {}, '온라인'), h('th', {}, '현금'), h('th', {}, '합계')),
        rows.map((l) => h('tr', {}, h('td', {}, l.name), num(won(l.online)), num(won(l.cash)), num(won(l.total)))))));
  };

  const b = (await building(d, thisWeek)).building;
  const bar = h('div', { class: 'progress' }, h('div', { style: `width:${Math.min(100, (b.progress ?? 0) * 100)}%` }));
  const bCard = h('section', { class: 'card' },
    h('div', { class: 'title-row' },
      h('h2', {}, `건축헌금 현황 · ${thisWeek}`),
      h('span', { class: 'pct', title: '누계 ÷ 작정액' }, b.progress != null ? pct(b.progress) : '작정액 미입력')),
    h('p', { class: 'big' }, won(b.cumulative.total), h('span', { class: 'muted' }, ' 누계')),
    b.pledge != null
      ? [bar, h('p', { class: 'muted' }, `작정액 ${won(b.pledge)} 중 ${pct(b.progress)} · 남은 금액 ${won(b.remaining)}`)]
      : h('p', { class: 'muted' }, '작정액이 아직 입력되지 않아 진행률은 표시하지 않습니다.'),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, h('th', {}, ''), h('th', {}, '합계'), h('th', {}, '은행입금'), h('th', {}, '직접입금')),
      h('tr', {}, h('td', {}, '당주 건축헌금'), num(won(b.week.total)), num(won(b.week.online)), num(won(b.week.cash))),
      b.thisYear && h('tr', {}, h('td', {}, `${b.thisYear.year}년 누계`), num(won(b.thisYear.total)), num(won(b.thisYear.online)), num(won(b.thisYear.cash))),
      h('tr', {}, h('td', {}, '당주 참여인원'), num(`${b.participants}명`), num(''), num('')))));

  root.append(h('div', { class: 'grid2' }, weekCard('당주 헌금', cur), weekCard('지난주 헌금', prev)), bCard);
}

// ---------------- 정산 ----------------
export async function renderSettlement(root) {
  const d = await loadData();
  if (!d.weeks.length) return empty(root);
  const sel = h('select', { id: 'settle-week' }, d.weeks.map((w) => h('option', { value: w }, w)));
  const out = h('div', { id: 'print-area' });
  const show = async (which) => {
    out.replaceChildren(h('p', { class: 'muted' }, '계산 중...'));
    logAccess('정산', `${which === 'weekly' ? '주별헌금내역' : '건축헌금내역'} 출력 · ${sel.value}`);
    const node = which === 'weekly' ? weeklyTable(d, sel.value) : buildingTable(await building(d, sel.value));
    out.replaceChildren(node,
      h('div', { class: 'row no-print', style: 'margin-top:12px' },
        h('button', { class: 'secondary', onclick: () => window.print() }, '인쇄 / PDF 저장')));
  };
  root.append(h('section', { class: 'card no-print' },
    h('h2', {}, '정산'),
    h('div', { class: 'row' },
      h('label', {}, '집계 주일', sel),
      h('button', { onclick: () => show('weekly').catch(console.error) }, '주별헌금내역 출력'),
      h('button', { onclick: () => show('building').catch(console.error) }, '건축헌금내역 출력'))),
    out);
}

function weeklyTable(d, weekDate) {
  const w = weeklyReport(d.categories, d.sums, weekDate);
  const line = (l) => h('tr', {}, h('td', {}, l.name), num(won(l.online)), num(won(l.cash)), num(won(l.total)));
  const sumRow = (label, t) => h('tr', { class: 'sum' }, h('th', {}, label), num(won(t.online)), num(won(t.cash)), num(won(t.total)));
  return h('section', { class: 'card report' },
    h('h2', { class: 'report-title' }, '주별헌금내역'),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, h('th', {}, '일자'), h('td', { colspan: '3', class: 'mid' }, weekDate)),
      h('tr', {}, h('th', {}, '헌금종류'), h('th', {}, '온라인'), h('th', {}, '현금'), h('th', {}, '총합(계좌입금+현금)')),
      h('tr', {}, h('th', { colspan: '4', class: 'grp' }, '일반재정')),
      w.general.map(line),
      sumRow('일반재정 합계', w.generalTotal),
      w.other.map(line),
      sumRow('구분별 합계', w.grandTotal))));
}

function buildingTable(r) {
  const yearRows = (blk, suffix) => blk.byYear.map((y) =>
    h('tr', {}, h('td', {}, `${y.year}' ${suffix}`), tot(won(y.total)), num(won(y.online)), num(won(y.cash))));
  // 보고 자료용: 총합금액 열은 옅은 노란 음영 + 굵은 글씨
  const tot = (v) => h('td', { class: 'num tot' }, v);
  const row = (label, a, b, c) => h('tr', {}, h('td', {}, label), tot(a), num(b ?? ''), num(c ?? ''));
  const head = (t) => h('tr', {}, h('th', { colspan: '4', class: 'grp' }, t));
  const B = r.building, T = r.total, R = r.retreat;
  return h('section', { class: 'card report' },
    h('h2', { class: 'report-title' }, '건축헌금내역'),
    h('p', { class: 'muted right' }, `집계일자: ${r.weekDate}`),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, h('th', {}, '항목'), h('th', { class: 'tot' }, '총합금액'), h('th', {}, '은행입금'), h('th', {}, '직접입금')),
      head('건축헌금'),
      row('작정액', won(B.pledge)),
      row('현재 누계금액', won(B.cumulative.total), won(B.cumulative.online), won(B.cumulative.cash)),
      B.thisYear && row(`${String(B.thisYear.year).slice(2)}년 누계`, won(B.thisYear.total), won(B.thisYear.online), won(B.thisYear.cash)),
      row('당주 건축헌금', won(B.week.total), won(B.week.online), won(B.week.cash)),
      row('참여인원', `${B.participants}명`),
      row('남은 금액', won(B.remaining)),
      row('진행 비율', pct(B.progress)),
      yearRows(B, '합계'),
      head('전체 헌금'),
      row('당주 헌금 전체', won(T.week.total), won(T.week.online), won(T.week.cash)),
      row('참여인원', `${T.participants}명`),
      yearRows(T, '합계'),
      head('수양관 건축'),
      row('전체 누계', won(R.cumulative.total)),
      row('당주 수양관 건축헌금', won(R.week.total), won(R.week.online), won(R.week.cash)),
      row('참여인원', `${R.participants}명`),
      yearRows(R, '합계'))));
}

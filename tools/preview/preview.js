// ===== 미리보기 전용: Supabase 대신 브라우저 메모리의 가짜 데이터로 동작 =====
// 새로고침하면 초기화된다. 실제 성도 정보·Supabase 키는 들어 있지 않다.
const DEMO = window.__DEMO__;
const db = {
  profiles: [
    { id: 'u1', email: 'demo@church.kr', role: 'admin', created_at: '2026-12-01T00:00:00Z' },
    { id: 'u2', email: 'clerk@church.kr', role: 'clerk', created_at: '2026-12-01T00:00:00Z' },
    { id: 'u3', email: 'new@church.kr', role: 'pending', created_at: '2026-12-01T00:00:00Z' },
  ],
  categories: DEMO.categories.map((c) => ({ ...c, active: true })),
  members: [
    { id: 1, offering_no: 123, name: '홍길동', gender: 'M', phone: '010-0000-0123' },
    { id: 2, offering_no: 45, name: '김은혜', gender: 'F', phone: '010-0000-0045' },
    { id: 3, offering_no: 7, name: '이믿음', gender: 'F', phone: '010-0000-0007' },
    { id: 4, offering_no: null, name: '박소망', gender: 'M', phone: null },
  ],
  uploads: [],
};
let seq = 1000;

function mockClient() {
  let session = { user: { id: 'u1', email: 'demo@church.kr' } };
  const listeners = [];
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = 'select'; }
    select() { return this; }
    eq(c, v) { this.f.push((r) => r[c] === v); return this; }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this; }
    ilike(c, p) { const s = p.replace(/%/g, ''); this.f.push((r) => String(r[c] ?? '').includes(s)); return this; }
    order(c) { this.ord = c; return this; }
    limit(n) { this.lim = n; return this; }
    single() { this.one = true; return this; }
    update(p) { this.op = 'update'; this.p = p; return this; }
    insert(p) { this.op = 'insert'; this.p = p; return this; }
    upsert(p, o) { this.op = 'upsert'; this.p = p; this.key = o?.onConflict; return this; }
    then(ok) { try { ok(this.run()); } catch (e) { ok({ data: null, error: e }); } }
    run() {
      const T = (db[this.t] ||= []);
      const match = (r) => this.f.every((f) => f(r));
      if (this.op === 'update') { T.filter(match).forEach((r) => Object.assign(r, this.p)); return { data: null, error: null }; }
      if (this.op === 'insert') { [].concat(this.p).forEach((r) => T.push({ id: ++seq, ...r })); return { data: null, error: null }; }
      if (this.op === 'upsert') {
        [].concat(this.p).forEach((r) => {
          const ex = T.find((x) => x[this.key] === r[this.key]);
          ex ? Object.assign(ex, r) : T.push({ id: ++seq, ...r });
        });
        return { data: null, error: null };
      }
      let rows = T.filter(match);
      if (this.ord) rows = [...rows].sort((a, b) => (a[this.ord] > b[this.ord] ? 1 : a[this.ord] < b[this.ord] ? -1 : 0));
      if (this.lim) rows = rows.slice(0, this.lim);
      rows = rows.map((r) => ({ ...r }));
      return { data: this.one ? rows[0] ?? null : rows, error: null };
    }
  }
  return {
    from: (t) => new Q(t),
    auth: {
      getSession: async () => ({ data: { session } }),
      signInWithPassword: async () => { session = { user: { id: 'u1', email: 'demo@church.kr' } }; return { error: null }; },
      signOut: async () => { session = null; listeners.forEach((f) => f('SIGNED_OUT')); },
      onAuthStateChange: (f) => listeners.push(f),
    },
  };
}

function loadXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = () => res(window.XLSX);
    s.onerror = () => rej(new Error('엑셀 읽기 도구를 불러오지 못했습니다'));
    document.head.append(s);
  });
}

// ---------- 보고서 미리보기 (2단계에서 실제 화면으로 옮길 내용) ----------
const pct = (x) => (x == null ? '-' : (x * 100).toFixed(2) + '%');
const cell = (v, cls = 'num') => h('td', { class: cls }, v);

async function renderReports(root) {
  const cats = db.categories.filter((c) => c.active !== false);
  const w = weeklyReport(cats, DEMO.weekRows, DEMO.WEEK);
  const line = (l) => h('tr', {}, h('td', {}, l.name), cell(won(l.online)), cell(won(l.cash)), cell(won(l.total)));
  const sumRow = (label, t) => h('tr', { class: 'sum' }, h('th', {}, label), cell(won(t.online)), cell(won(t.cash)), cell(won(t.total)));
  root.append(h('section', { class: 'card' },
    h('h2', {}, `주별헌금내역 · ${DEMO.WEEK}`),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, h('th', {}, '헌금종류'), h('th', {}, '온라인'), h('th', {}, '현금'), h('th', {}, '총합(계좌입금+현금)')),
      h('tr', {}, h('th', { colspan: '4', class: 'grp' }, '일반재정')),
      w.general.map(line),
      sumRow('일반재정 합계', w.generalTotal),
      w.other.map(line),
      sumRow('구분별 합계', w.grandTotal)))));

  const r = buildingReport({
    offerings: DEMO.weekRows, yearlyTotals: DEMO.yearlyTotals, campaigns: DEMO.campaigns,
    buildingId: DEMO.cid('building'), retreatId: DEMO.cid('retreat'), weekDate: DEMO.WEEK,
  });
  const yearRows = (blk, suffix) => blk.byYear.map((y) =>
    h('tr', {}, h('td', {}, `${y.year}' ${suffix}`), cell(won(y.total)), cell(won(y.online)), cell(won(y.cash))));
  const row = (label, a, b, c) => h('tr', {}, h('td', {}, label), cell(a), cell(b ?? ''), cell(c ?? ''));
  const head = (t) => h('tr', {}, h('th', { colspan: '4', class: 'grp' }, t));
  const B = r.building, T = r.total, R = r.retreat;
  root.append(h('section', { class: 'card' },
    h('h2', {}, `건축헌금내역 · ${DEMO.WEEK}`),
    h('p', { class: 'muted' }, '작정액은 사진의 값을 예시로 넣었습니다. 실제 프로그램에서는 비어 있고 나중에 입력합니다.'),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, h('th', {}, '항목'), h('th', {}, '총합금액'), h('th', {}, '은행입금'), h('th', {}, '직접입금')),
      head('건축헌금'),
      row('작정액', won(B.pledge)),
      row('현재 누계금액', won(B.cumulative.total), won(B.cumulative.online), won(B.cumulative.cash)),
      row(`${String(B.thisYear.year).slice(2)}년 누계`, won(B.thisYear.total), won(B.thisYear.online), won(B.thisYear.cash)),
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
      yearRows(R, '누계')))));
}

// ---------- 안내문자 미리보기 ----------
async function renderSms(root) {
  const sel = h('select', {}, db.members.filter((m) => m.offering_no != null).map((m) => h('option', { value: String(m.id) }, `${m.name} (${m.offering_no}번)`)));
  const out = h('pre', { class: 'sms' });
  const draw = () => { const m = db.members.find((x) => String(x.id) === sel.value); out.textContent = smsBatchText([m]); };
  sel.addEventListener('change', draw);
  root.append(h('section', { class: 'card' },
    h('h2', {}, '안내문자'),
    h('p', { class: 'muted' }, '실제 화면에서는 그 주에 헌금번호 없이 온라인 입금한 분들을 자동으로 골라 메모장(.txt) 파일로 내려받습니다.'),
    h('label', {}, '성도', sel), out));
  draw();
}

const PREVIEW_TABS = [
  { key: 'reports', label: '보고서 (미리보기)', roles: ['admin', 'clerk', 'viewer'], render: renderReports },
  { key: 'sms', label: '안내문자 (미리보기)', roles: ['admin', 'clerk'], render: renderSms },
];

// 역할 바꿔 보기
const roleSel = document.getElementById('preview-role');
roleSel.addEventListener('change', () => {
  db.profiles.find((p) => p.id === 'u1').role = roleSel.value;
  boot().catch(fail);
});

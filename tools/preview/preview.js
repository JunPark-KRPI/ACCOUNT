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
    { id: 1, offering_no: 23, name: '홍길동', gender: 'M', phone: '010-0000-0123', zone: '15', affiliation: '청년회' },
    { id: 2, offering_no: 45, name: '김은혜', gender: 'F', phone: '010-0000-0045' },
    { id: 3, offering_no: 7, name: '이믿음', gender: 'F', phone: '010-0000-0007' },
    { id: 4, offering_no: null, name: '박소망', gender: 'M', phone: null },
  ],
  uploads: [],
  offerings: [],
  yearly_totals: [],
  campaigns: DEMO.campaigns.map((c) => ({ ...c })),
  cash_counts: [],
};
{
  // 11/29 현금 금액을 금종으로 나눈 예시 계수 (큰 돈부터 채움)
  const D = [50000, 10000, 5000, 1000, 500, 100, 50, 10];
  const cash = new Map();
  for (const r of DEMO.weekRows) if (r.channel === 'cash') cash.set(r.category_id, (cash.get(r.category_id) || 0) + r.amount);
  let id = 1;
  for (const [category_id, amt] of cash) {
    let left = amt;
    for (const d of D) {
      const q = d === 50000 ? Math.floor(left / d * 0.6) : Math.floor(left / d);
      if (q > 0) { db.cash_counts.push({ id: id++, week_date: DEMO.WEEK, category_id, denomination: d, qty: q }); left -= q * d; }
    }
  }
}
{
  // 11/29 주 + 가상의 지난주(11/22, 11/29의 약 90%) 상세 행
  const prevWeek = '2026-11-22';
  const prev = DEMO.weekRows.map((r) => ({ ...r, week_date: prevWeek, amount: Math.round((r.amount * 0.9) / 100) * 100 }));
  const all = [...prev, ...DEMO.weekRows];
  all.forEach((r, i) => db.offerings.push({ id: i + 1, tx_date: r.week_date, offering_no: r.member_id, ...r }));
  // 2026 이월 합계에서 지난주 몫을 빼서 11/29 누계가 사진과 같게 유지
  const prevSum = (catId, ch) => prev.filter((r) => (catId == null || r.category_id === catId) && r.channel === ch).reduce((a, r) => a + r.amount, 0);
  for (const y of DEMO.yearlyTotals) {
    const t = { ...y };
    if (t.year === 2026) {
      const on = prevSum(t.category_id, 'online'), ca = prevSum(t.category_id, 'cash');
      t.online_amount -= on; t.cash_amount -= ca; t.total_amount -= on + ca;
    }
    db.yearly_totals.push(t);
  }
}
let seq = 1000;

function weekSums() {
  const agg = new Map();
  for (const o of db.offerings) {
    const k = [o.week_date, o.category_id, o.channel].join('|');
    agg.set(k, (agg.get(k) || 0) + o.amount);
  }
  return [...agg].map(([k, amount]) => {
    const [week_date, c, channel] = k.split('|');
    return { week_date, category_id: Number(c), channel, amount };
  });
}

function mockClient() {
  let session = { user: { id: 'u1', email: 'demo@church.kr' } };
  const listeners = [];
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = 'select'; }
    select() { this.ret = true; return this; }
    eq(c, v) { this.f.push((r) => r[c] === v); return this; }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this; }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this; }
    ilike(c, p) { const s = p.replace(/%/g, ''); this.f.push((r) => String(r[c] ?? '').includes(s)); return this; }
    order(c, o) { this.ord = c; this.desc = o && o.ascending === false; return this; }
    limit(n) { this.lim = n; return this; }
    range(a, b) { this.rg = [a, b]; return this; }
    single() { this.one = true; return this; }
    update(p) { this.op = 'update'; this.p = p; return this; }
    delete() { this.op = 'delete'; return this; }
    insert(p) { this.op = 'insert'; this.p = p; this.ret = false; return this; }
    upsert(p, o) { this.op = 'upsert'; this.p = p; this.key = o?.onConflict; this.skip = o?.ignoreDuplicates; this.ret = false; return this; }
    then(ok) { try { ok(this.run()); } catch (e) { ok({ data: null, error: e }); } }
    out(rows) { rows = rows.map((r) => ({ ...r })); return { data: this.one ? rows[0] ?? null : rows, error: null }; }
    run() {
      if (this.t === 'offering_week_sums') db.offering_week_sums = weekSums();
      const T = (db[this.t] ||= []);
      const match = (r) => this.f.every((f) => f(r));
      if (this.op === 'update') { T.filter(match).forEach((r) => Object.assign(r, this.p)); return { data: null, error: null }; }
      if (this.op === 'delete') { db[this.t] = T.filter((r) => !match(r)); return { data: null, error: null }; }
      if (this.op === 'insert') {
        const added = [].concat(this.p).map((r) => ({ id: ++seq, uploaded_at: new Date().toISOString(), ...r }));
        T.push(...added);
        return this.out(added);
      }
      if (this.op === 'upsert') {
        const added = [];
        [].concat(this.p).forEach((r) => {
          const ex = T.find((x) => x[this.key] === r[this.key]);
          if (ex) { if (!this.skip) Object.assign(ex, r); return; }
          const row = { id: ++seq, ...r };
          T.push(row); added.push(row);
        });
        return this.out(added);
      }
      let rows = T.filter(match);
      if (this.ord) rows = [...rows].sort((a, b) => (a[this.ord] > b[this.ord] ? 1 : a[this.ord] < b[this.ord] ? -1 : 0) * (this.desc ? -1 : 1));
      if (this.lim) rows = rows.slice(0, this.lim);
      if (this.rg) rows = rows.slice(this.rg[0], this.rg[1] + 1);
      return this.out(rows);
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

const PREVIEW_TABS_FIRST = [];
const PREVIEW_TABS = [
  { key: 'sms', label: '안내문자 (미리보기)', roles: ['admin', 'clerk'], render: renderSms },
];

// 역할 바꿔 보기
const roleSel = document.getElementById('preview-role');
roleSel.addEventListener('change', () => {
  db.profiles.find((p) => p.id === 'u1').role = roleSel.value;
  boot().catch(fail);
});

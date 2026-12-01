// ===== 미리보기 전용: Supabase 대신 브라우저 메모리의 가짜 데이터로 동작 =====
// 새로고침하면 초기화된다. 실제 성도 정보·Supabase 키는 들어 있지 않다.
const DEMO = window.__DEMO__;
const db = {
  profiles: [
    { id: 'u1', email: 'demo@church.kr', role: 'admin', display_name: '관리자(예시)', affiliation: '재정부', created_at: '2026-12-01T00:00:00Z' },
    { id: 'u2', email: 'clerk@church.kr', role: 'clerk', display_name: '집계부(예시)', affiliation: '집계부', created_at: '2026-12-01T00:00:00Z' },
    { id: 'u3', email: 'new@church.kr', role: 'pending', display_name: null, affiliation: null, created_at: '2026-12-01T00:00:00Z' },
  ],
  categories: DEMO.categories.map((c) => ({ ...c, active: true })),
  members: [
    { id: 1, offering_no: 23, name: '홍길동', gender: 'M', zone: '15', affiliation: '청년회' },
    { id: 2, offering_no: 45, name: '김은혜', gender: 'F' },
    { id: 3, offering_no: 7, name: '이믿음', gender: 'F' },
    { id: 4, offering_no: null, name: '박소망', gender: 'M', phone: null },
  ],
  // 가상 성도주소록 (실제 인물 아님)
  directory: [
    { id: 1, name: '홍길동', birth_year: 1980, phone: '010-0000-0123', affiliation: '청년회', offering_no: 23, source: '예시' },
    { id: 2, name: '김은혜', birth_year: 1975, phone: '010-0000-0045', affiliation: '어머니회', offering_no: 45, source: '예시' },
    { id: 3, name: '최새벽', birth_year: 1992, phone: '010-0000-1001', affiliation: '청년회', offering_no: null, source: '예시' },
    { id: 4, name: '최새벽', birth_year: 1958, phone: '010-0000-1002', affiliation: '은빛장년회', offering_no: null, source: '예시' },
    { id: 5, name: '정나눔', birth_year: 1969, phone: '010-0000-1003', affiliation: '봉사회', offering_no: null, source: '예시' },
  ],
  uploads: [],
  offerings: [],
  yearly_totals: [],
  campaigns: DEMO.campaigns.map((c) => ({ ...c })),
  cash_counts: [],
  app_settings: [],
  access_log: [
    { id: 1, user_id: 'u2', screen: '헌금번호 조회', detail: '23번 홍길동 헌금내역', viewed_at: '2026-11-30T01:12:00Z' },
    { id: 2, user_id: 'u2', screen: '정산', detail: '주별헌금내역 출력 · 2026-11-29', viewed_at: '2026-11-30T01:10:00Z' },
  ],
  audit_log: [
    { id: 1, table_name: 'members', row_id: '1', action: 'UPDATE', old_data: { offering_no: 23, name: '홍길동', zone: '14' }, new_data: { offering_no: 23, name: '홍길동', zone: '15' }, changed_by: 'u2', changed_at: '2026-11-30T01:20:00Z' },
    { id: 2, table_name: 'uploads', row_id: '9', action: 'INSERT', old_data: null, new_data: { file_name: '은행 7개: 건축 (19), 십일조 (3) ...', period_start: '2026-11-22', period_end: '2026-11-28', row_count: 153 }, changed_by: 'u2', changed_at: '2026-11-30T01:05:00Z' },
  ],
};
let auditSeq = 100;
const AUDITED = new Set(['members', 'categories', 'campaigns', 'pledges', 'yearly_totals', 'expenses', 'profiles', 'uploads', 'app_settings', 'offerings']);
function audit(table, action, oldRow, newRow) {
  if (!AUDITED.has(table) || (table === 'offerings' && action === 'INSERT')) return;
  db.audit_log.push({ id: ++auditSeq, table_name: table, row_id: String((newRow || oldRow)?.id ?? ''), action,
    old_data: oldRow ? { ...oldRow } : null, new_data: newRow ? { ...newRow } : null, changed_by: 'u1', changed_at: new Date().toISOString() });
}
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
  // 안내문자 예시: 11/22 주(가상)에 헌금번호를 안 적고 입금한 가상 2명 (명단에 있는 45번 김은혜, 명단에 없는 새신자)
  db.offerings.push(
    { id: 90001, week_date: '2026-11-22', tx_date: '2026-11-18', channel: 'online', category_id: 1, offering_no: 45, donor_name: '김은혜', amount: 100000, number_written: false },
    { id: 90002, week_date: '2026-11-22', tx_date: '2026-11-19', channel: 'online', category_id: 8, offering_no: null, donor_name: '새신자(예시)', amount: 30000, number_written: false });
  // 기초값은 11/29 주까지 포함(through_date)하므로 11/22·11/29 상세 행은 연도 합계에 다시 더해지지 않는다
  for (const y of DEMO.yearlyTotals) db.yearly_totals.push({ ...y });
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
    gte(c, v) { this.f.push((r) => r[c] >= v); return this; }
    lt(c, v) { this.f.push((r) => r[c] < v); return this; }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this; }
    ilike(c, p) { const s = p.replace(/%/g, ''); this.f.push((r) => String(r[c] ?? '').includes(s)); return this; }
    order(c, o) { this.ord = c; this.desc = o && o.ascending === false; return this; }
    limit(n) { this.lim = n; return this; }
    range(a, b) { this.rg = [a, b]; return this; }
    single() { this.one = true; return this; }
    maybeSingle() { this.one = true; return this; }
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
      if (this.op === 'update') { T.filter(match).forEach((r) => { const old = { ...r }; Object.assign(r, this.p); audit(this.t, 'UPDATE', old, r); }); return { data: null, error: null }; }
      if (this.op === 'delete') { T.filter(match).forEach((r) => audit(this.t, 'DELETE', r, null)); db[this.t] = T.filter((r) => !match(r)); return { data: null, error: null }; }
      if (this.op === 'insert') {
        const added = [].concat(this.p).map((r) => ({ id: ++seq, uploaded_at: new Date().toISOString(), ...r }));
        T.push(...added);
        added.forEach((r) => audit(this.t, 'INSERT', null, r));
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
    rpc: (fn, args) => {
      if (fn === 'week_participant_keys') {
        const seen = new Set(), out = [];
        for (const o of db.offerings) {
          if (o.week_date !== args.p_week) continue;
          const id = o.member_id != null ? 'm' + o.member_id : o.offering_no != null ? 'n' + o.offering_no : o.donor_name ? 'x' + o.donor_name : null;
          if (!id) continue;
          const row = { category_id: o.category_id, k: id, d: o.tx_date || o.week_date };
          const key = JSON.stringify(row);
          if (!seen.has(key)) { seen.add(key); out.push(row); }
        }
        return Promise.resolve({ data: out, error: null });
      }
      if (fn === 'log_access') db.access_log.push({ id: ++seq, user_id: 'u1', screen: args.p_screen, detail: args.p_detail, viewed_at: new Date().toISOString() });
      return Promise.resolve({ data: null, error: null });
    },
    functions: {
      // 미리보기: 초대 링크 서버 함수 흉내 (실제 토큰 아님)
      invoke: async (name, { body }) => {
        if (body.mode === 'invite') {
          if (db.profiles.some((p) => p.email === body.email)) return { data: { error: '이미 가입된 이메일입니다. 목록에서 그 사용자의 "링크 재발급"을 누르세요.', code: 'exists' }, error: null };
          const row = { id: 'u' + (db.profiles.length + 10), email: body.email, role: body.role, display_name: body.display_name || null, affiliation: body.affiliation || null, created_at: new Date().toISOString() };
          db.profiles.push(row); audit('profiles', 'INSERT', null, row);
        }
        return { data: { token_hash: 'demo-' + Math.random().toString(36).slice(2, 10), type: body.mode, email: body.email }, error: null };
      },
    },
    auth: {
      getSession: async () => ({ data: { session } }),
      signInWithPassword: async () => { session = { user: { id: 'u1', email: 'demo@church.kr' } }; return { error: null }; },
      updateUser: async () => ({ data: {}, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      verifyOtp: async ({ token_hash }) => {
        if (token_hash === 'used') return { data: {}, error: { message: 'Email link is invalid or has expired' } };
        session = { user: { id: 'u1', email: 'demo@church.kr' } }; return { data: { session }, error: null };
      },
      _setSession: (v) => { session = v; },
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

const PREVIEW_TABS_FIRST = [];
const PREVIEW_TABS = [];

// 역할 바꿔 보기
const roleSel = document.getElementById('preview-role');
roleSel.addEventListener('change', () => {
  if (roleSel.value.startsWith('link:')) {
    // 메일 링크로 들어온 상황 흉내: 초대받은 사람은 승인 대기 상태
    window.__authLink = { join: 'demo', type: roleSel.value.slice(5) };
    sb.auth._setSession(null);
    db.profiles.find((p) => p.id === 'u1').role = roleSel.value === 'link:invite' ? 'pending' : 'admin';
    return boot().catch(fail);
  }
  window.__authLink = {};
  db.profiles.find((p) => p.id === 'u1').role = roleSel.value;
  boot().catch(fail);
});

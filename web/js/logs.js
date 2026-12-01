// 기록 조회 (관리자 전용): 누가 언제 무엇을 봤는지(조회 기록), 무엇을 바꿨는지(수정 기록)
let h, sb, fail;
export function setupLogs(deps) { ({ h, sb, fail } = deps); }

const TABLE_KO = {
  offerings: '헌금 내역', members: '헌금번호', categories: '헌금 항목', campaigns: '목표·작정', pledges: '개인 작정',
  yearly_totals: '연도별 합계', expenses: '지출', profiles: '사용자', uploads: '파일 업로드', cash_counts: '헌금 정산(금종)',
  app_settings: '설정(안내문자 등)',
};
const ACTION_KO = { INSERT: '추가', UPDATE: '수정', DELETE: '삭제' };
const FIELD_KO = {
  name: '이름', display_name: '이름', affiliation: '소속', zone: '구역', offering_no: '헌금번호', phone: '전화번호', gender: '성별', note: '메모',
  role: '역할', email: '이메일', amount: '금액', donor_name: '입금자', tx_date: '입금일', week_date: '집계 주일', category_id: '항목',
  channel: '구분', memo: '메모', qty: '장수', denomination: '금종', value: '내용', aliases: '별칭', sort_order: '순서', active: '사용',
  grp: '구분', goal_amount: '목표금액', pledge_amount: '작정금액', total_amount: '합계', online_amount: '온라인', cash_amount: '현금',
};
const SKIP_KEYS = new Set(['id', 'updated_at', 'created_at', 'uploaded_at', 'dedupe_key', 'upload_id']);

const kst = (t) => new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜
const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const kstStart = (d) => new Date(d + 'T00:00:00+09:00').toISOString();
const show = (v) => (v == null || v === '' ? '(빈칸)' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** 한 줄 요약: 무엇이 바뀌었는지 */
function describe(a) {
  const o = a.old_data || {}, n = a.new_data || {};
  const r = a.action === 'DELETE' ? o : n;
  const who = {
    offerings: () => `${r.tx_date || r.week_date || ''} ${r.donor_name || ''}${r.offering_no != null ? `(${r.offering_no}번)` : ''} ${r.amount != null ? Number(r.amount).toLocaleString('ko-KR') + '원' : ''}`,
    members: () => `${r.offering_no ?? '-'}번 ${r.name ?? ''}`,
    categories: () => r.name || '',
    profiles: () => r.display_name || r.email || '',
    uploads: () => `${r.file_name || ''} (${r.period_start ?? ''}~${r.period_end ?? ''}, ${r.row_count ?? 0}건)`,
    cash_counts: () => r.rows != null ? `${r.week_date} 계수 저장 ${r.rows}줄, ${Number(r.amount || 0).toLocaleString('ko-KR')}원` : `${r.week_date} ${r.denomination}원권 ${r.qty}장`,
    app_settings: () => r.key || '',
  }[a.table_name];
  const head = who ? who().trim() : `#${a.row_id}`;
  if (a.action !== 'UPDATE') return head;
  const diffs = Object.keys({ ...o, ...n })
    .filter((k) => !SKIP_KEYS.has(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k]))
    .map((k) => `${FIELD_KO[k] || k}: ${show(o[k])} → ${show(n[k])}`);
  return `${head} · ${diffs.join(', ') || '변경 없음'}`;
}

/** 같은 사람이 같은 분에 같은 표에서 같은 동작을 여러 줄 한 것(업로드 취소 등)은 한 줄로 묶는다 */
function group(rows) {
  const out = [];
  for (const a of rows) {
    const key = [a.changed_by, a.table_name, a.action, String(a.changed_at).slice(0, 16)].join('|');
    const last = out[out.length - 1];
    if (last && last.key === key) { last.items.push(a); continue; }
    out.push({ key, items: [a] });
  }
  return out;
}

export async function renderLogs(root) {
  const { data: users, error } = await sb.from('profiles').select('id,email,display_name,affiliation').order('created_at');
  if (error) throw error;
  const userName = new Map(users.map((u) => [u.id, (u.display_name ? `${u.display_name} ` : '') + `(${u.email})`]));
  const nameOf = (id) => (id ? userName.get(id) || id : '시스템(SQL 실행 등)');

  const from = h('input', { type: 'date', value: addDays(today(), -30) });
  const to = h('input', { type: 'date', value: today() });
  const who = h('select', {}, h('option', { value: '' }, '전체 사용자'), users.map((u) => h('option', { value: u.id }, userName.get(u.id))));
  const kind = h('select', {}, h('option', { value: 'both' }, '조회 + 수정'), h('option', { value: 'view' }, '조회 기록만'), h('option', { value: 'edit' }, '수정 기록만'));
  const viewBox = h('div'), editBox = h('div');

  async function load() {
    if (!from.value || !to.value) return;
    const lo = kstStart(from.value), hi = kstStart(addDays(to.value, 1));
    viewBox.replaceChildren(); editBox.replaceChildren();

    if (kind.value !== 'edit') {
      let q = sb.from('access_log').select('*').gte('viewed_at', lo).lt('viewed_at', hi);
      if (who.value) q = q.eq('user_id', who.value);
      const { data, error: e } = await q.order('viewed_at', { ascending: false }).limit(1000);
      if (e) throw e;
      viewBox.replaceChildren(h('section', { class: 'card' },
        h('h2', {}, `조회 기록 ${data.length >= 1000 ? '(최근 1,000건)' : `${data.length}건`}`),
        h('p', { class: 'muted' }, '화면을 열거나, 성도의 헌금내역·보고서를 열어 본 기록입니다.'),
        data.length ? h('div', { class: 'table-wrap compact' }, h('table', {},
          h('tr', {}, ['시각', '사용자', '화면', '내용'].map((t) => h('th', {}, t))),
          data.map((r) => h('tr', {}, h('td', { style: 'white-space:nowrap' }, kst(r.viewed_at)), h('td', {}, nameOf(r.user_id)),
            h('td', { style: 'white-space:nowrap' }, r.screen), h('td', {}, r.detail || '')))))
          : h('p', { class: 'muted' }, '이 기간에 조회 기록이 없습니다.')));
    }

    if (kind.value !== 'view') {
      let q = sb.from('audit_log').select('*').gte('changed_at', lo).lt('changed_at', hi);
      if (who.value) q = q.eq('changed_by', who.value);
      const { data, error: e } = await q.order('changed_at', { ascending: false }).limit(3000);
      if (e) throw e;
      const groups = group(data);
      editBox.replaceChildren(h('section', { class: 'card' },
        h('h2', {}, `수정 기록 ${data.length >= 3000 ? '(최근 3,000줄)' : `${data.length}줄`}`),
        h('p', { class: 'muted' }, '추가·수정·삭제가 데이터베이스에서 자동으로 기록됩니다. 같은 사람이 같은 분에 여러 줄을 지운 것(업로드 취소 등)은 한 줄로 묶었고, 누르면 펼쳐집니다. 헌금 내역을 파일로 올린 것은 "파일 업로드" 추가로 남습니다.'),
        groups.length ? h('div', { class: 'table-wrap compact' }, h('table', {},
          h('tr', {}, ['시각', '사용자', '대상', '동작', '내용'].map((t) => h('th', {}, t))),
          groups.map((g) => {
            const a = g.items[0];
            const many = g.items.length > 1;
            const cell = many
              ? h('details', {}, h('summary', {}, `${g.items.length}건 · ${describe(a)} 외`),
                h('ul', { style: 'margin:4px 0;padding-left:18px' }, g.items.slice(0, 200).map((x) => h('li', {}, describe(x)))),
                g.items.length > 200 ? h('p', { class: 'muted' }, `외 ${g.items.length - 200}건`) : null)
              : describe(a);
            return h('tr', {}, h('td', { style: 'white-space:nowrap' }, kst(a.changed_at)), h('td', {}, nameOf(a.changed_by)),
              h('td', { style: 'white-space:nowrap' }, TABLE_KO[a.table_name] || a.table_name),
              h('td', { class: a.action === 'DELETE' ? 'bad' : '' }, ACTION_KO[a.action] || a.action), h('td', {}, cell));
          })))
          : h('p', { class: 'muted' }, '이 기간에 수정 기록이 없습니다.')));
    }
  }
  for (const el of [from, to, who, kind]) el.addEventListener('change', () => load().catch(fail));

  root.append(h('section', { class: 'card' },
    h('h2', {}, '기록 조회'),
    h('div', { class: 'row' }, h('label', {}, '시작일', from), h('label', {}, '종료일', to), h('label', {}, '사용자', who), h('label', {}, '종류', kind)),
    h('p', { class: 'muted' }, '관리자만 볼 수 있습니다. 기록은 누구도 고치거나 지울 수 없습니다.')),
  viewBox, editBox);
  await load();
}

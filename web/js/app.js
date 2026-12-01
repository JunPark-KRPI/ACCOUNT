import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { parseMemberSheet } from './core.js';
import { setupReports, renderDashboard, renderSettlement } from './reports.js';
import { setupUpload, renderUpload } from './upload.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s) => document.querySelector(s);
let me = null; // { id, email, role }

// ---------- 공용 도우미 (innerHTML 을 쓰지 않아 이름 등에 섞인 태그가 실행되지 않음) ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : String(c));
  return el;
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2500);
}
function fail(error) {
  console.error(error);
  toast('오류: ' + (error?.message || error));
}
const won = (n) => (n == null ? '-' : '₩' + Number(n).toLocaleString('ko-KR'));
const can = (...roles) => roles.includes(me?.role);

async function firstSheet(file) {
  // SheetJS 공식 CDN (npm 의 0.18.x 는 보안 패치가 없어 사용하지 않음)
  const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false });
  return { XLSX, ws: wb.Sheets[wb.SheetNames[0]] };
}
/** 첫 줄을 머리글로 한 객체 배열 */
async function readSheet(file) {
  const { XLSX, ws } = await firstSheet(file);
  return XLSX.utils.sheet_to_json(ws, { defval: '' });
}
/** 시트 전체를 2차원 배열로 (머리글 위치가 정해지지 않은 서식용) */
async function readSheetRows(file) {
  const { XLSX, ws } = await firstSheet(file);
  return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
}

// ---------- 로그인 ----------
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return show('login');
  const { data, error } = await sb.from('profiles').select('id,email,role').eq('id', session.user.id).single();
  if (error) {
    show('login');
    $('#login-error').textContent = '로그인은 됐지만 사용자 정보(profiles)를 읽지 못했습니다. supabase/schema.sql 을 실행했는지 확인하세요. (' + error.message + ')';
    return;
  }
  me = data;
  if (me.role === 'pending') return show('pending');
  show('app');
  renderTabs();
}

function show(view) {
  for (const v of ['login', 'pending', 'app']) $(`#${v}-view`).hidden = v !== view;
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $('#login-error').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
  if (error) {
    const m = error.message || String(error);
    $('#login-error').textContent =
      /invalid login credentials/i.test(m) ? '이메일 또는 비밀번호가 맞지 않습니다.' :
      /email not confirmed/i.test(m) ? '이메일 인증이 안 된 계정입니다. Supabase > Authentication > Users 에서 계정을 지우고 Auto Confirm User 를 체크해 다시 만드세요.' :
      /fetch|network/i.test(m) ? 'Supabase 서버에 접속하지 못했습니다. web/js/config.js 의 주소를 확인하세요. (' + m + ')' :
      '로그인 실패: ' + m;
  } else boot();
});
document.querySelectorAll('.logout').forEach((b) =>
  b.addEventListener('click', async () => { await sb.auth.signOut(); me = null; show('login'); })
);

// ---------- 탭 ----------
const TABS = [
  { key: 'dashboard', label: '대시보드', roles: ['admin', 'clerk', 'viewer'], render: renderDashboard },
  { key: 'settle', label: '정산', roles: ['admin', 'clerk', 'viewer'], render: renderSettlement },
  { key: 'upload', label: '헌금 업로드', roles: ['admin', 'clerk'], render: renderUpload },
  { key: 'members', label: '헌금번호·성도 검색', roles: ['admin', 'clerk', 'viewer'], render: renderMembers },
  { key: 'categories', label: '헌금 항목', roles: ['admin', 'clerk'], render: renderCategories },
  { key: 'users', label: '사용자 권한', roles: ['admin'], render: renderUsers },
];

function renderTabs() {
  $('#me-label').textContent = `${me.email} (${ROLE_LABEL[me.role]})`;
  const tabs = TABS.filter((t) => can(...t.roles));
  const nav = $('#tabs');
  nav.replaceChildren(...tabs.map((t) => h('button', { 'data-key': t.key, onclick: () => open(t) }, t.label)));
  if (tabs.length) open(tabs[0]);
  else $('#content').replaceChildren(h('p', {}, '이 역할로 볼 수 있는 화면이 아직 없습니다.'));
}
function open(tab) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.key === tab.key));
  $('#content').replaceChildren();
  tab.render($('#content')).catch(fail);
}

// ---------- 헌금번호 업로드 + 성도 검색 (요구 7, 8) ----------

async function renderMembers(root) {
  const result = h('div', { class: 'table-wrap' });
  const q = h('input', { type: 'search', placeholder: '이름 일부 입력' });
  const search = async () => {
    const term = q.value.trim();
    if (!term) return result.replaceChildren();
    const { data, error } = await sb.from('members').select('*').ilike('name', `%${term}%`).order('name').limit(100);
    if (error) return fail(error);
    result.replaceChildren(
      data.length === 0 ? h('p', { class: 'muted' }, '검색 결과가 없습니다.') :
      h('table', {},
        h('tr', {}, ['헌금번호', '이름', '구역', '소속', '성별', '전화번호'].map((t) => h('th', {}, t))),
        data.map((m) => h('tr', {},
          h('td', { class: 'num' }, m.offering_no ?? '-'), h('td', {}, m.name),
          h('td', {}, m.zone || '-'), h('td', {}, m.affiliation || '-'),
          h('td', {}, m.gender === 'M' ? '남' : m.gender === 'F' ? '여' : '-'), h('td', {}, m.phone || '-'))))
    );
  };
  q.addEventListener('keydown', (e) => e.key === 'Enter' && search());

  root.append(h('section', { class: 'card' },
    h('h2', {}, '성도 검색'),
    h('div', { class: 'row' }, h('label', {}, '이름', q), h('button', { onclick: search }, '검색')),
    h('p', { class: 'muted' }, '헌금내역 조회는 2단계(헌금 업로드)에서 이 화면에 추가됩니다.'),
    result));

  if (!can('admin', 'clerk')) return;
  const file = h('input', { type: 'file', accept: '.xlsx,.xls', id: 'up-members' });
  const out = h('div');
  file.addEventListener('change', () => previewMembers().catch((e) => out.replaceChildren(h('p', { class: 'error' }, e.message))));
  async function previewMembers() {
    const f = file.files[0];
    if (!f) return out.replaceChildren();
    out.replaceChildren(h('p', { class: 'muted' }, '파일을 읽는 중...'));
    const p = parseMemberSheet(await readSheetRows(f));
    const notes = [];
    if (p.skipped.noName) notes.push(`이름이 비어 있는 번호 ${p.skipped.noName}개는 건너뜁니다.`);
    if (p.skipped.noNumber) notes.push(`헌금번호가 없는 줄 ${p.skipped.noNumber}개는 건너뜁니다.`);
    for (const c of p.conflicts) notes.push(`${c.no}번이 ${c.lines.join('번째, ')}번째 줄에 두 번 있습니다. 먼저 나온 줄만 저장합니다.`);
    const save = h('button', { disabled: !p.members.length }, `저장 (${p.members.length}명)`);
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        const now = new Date().toISOString();
        const rows = p.members.map((m) => ({ ...m, updated_at: now }));
        for (let i = 0; i < rows.length; i += 500) {
          const { error } = await sb.from('members').upsert(rows.slice(i, i + 500), { onConflict: 'offering_no' });
          if (error) throw error;
        }
        await sb.from('uploads').insert({ kind: 'members', file_name: f.name, row_count: rows.length });
        out.replaceChildren(h('p', {}, `${rows.length}명을 저장했습니다. 같은 헌금번호가 이미 있으면 새 내용으로 바뀌었습니다.`));
        file.value = '';
        toast('헌금번호 업로드 완료');
      } catch (e) { save.disabled = false; fail(e); }
    });
    out.replaceChildren(...[
      h('p', {}, `저장할 성도 ${p.members.length}명 · 읽은 열: 헌금번호, 이름${p.present.length ? ', ' + p.present.map((k) => ({ zone: '구역', affiliation: '소속', gender: '성별', phone: '전화번호' })[k]).join(', ') : ''}`),
      notes.length ? h('ul', { class: 'muted' }, notes.map((n) => h('li', {}, n))) : null,
      h('div', { class: 'row' }, save),
    ].filter(Boolean));
  }
  root.append(h('section', { class: 'card' },
    h('h2', {}, '헌금번호 기장파일 업로드'),
    h('p', { class: 'muted' }, '필수 열: 헌금번호, 이름. 있으면 함께 읽는 열: 구역, 소속, 성별, 전화번호. 같은 헌금번호가 있으면 새 내용으로 바뀝니다.'),
    h('label', {}, '파일 (.xlsx)', file),
    out));
}

// ---------- 헌금 항목 관리 ----------
async function renderCategories(root) {
  const { data, error } = await sb.from('categories').select('*').order('sort_order');
  if (error) throw error;
  const rows = data.map((c) => {
    const name = h('input', { value: c.name });
    const aliases = h('input', { value: (c.aliases || []).join(', ') });
    const grp = h('select', {}, h('option', { value: 'general' }, '일반재정'), h('option', { value: 'other' }, '그 외'));
    grp.value = c.grp;
    const order = h('input', { type: 'number', value: String(c.sort_order), style: 'width:70px' });
    const active = h('input', { type: 'checkbox', checked: c.active });
    const save = async () => {
      const { error } = await sb.from('categories').update({
        name: name.value.trim(),
        aliases: aliases.value.split(',').map((s) => s.trim()).filter(Boolean),
        grp: grp.value, sort_order: Number(order.value), active: active.checked,
      }).eq('id', c.id);
      error ? fail(error) : toast('저장했습니다');
    };
    return h('tr', {}, h('td', {}, name), h('td', {}, aliases), h('td', {}, grp), h('td', {}, order),
      h('td', {}, active), h('td', {}, h('button', { class: 'small', onclick: save }, '저장')));
  });
  root.append(h('section', { class: 'card' },
    h('h2', {}, '헌금 항목'),
    h('p', { class: 'muted' }, '별칭: 업로드 파일에 다른 이름으로 적혀 와도 같은 항목으로 인식할 이름들 (쉼표로 구분).'),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, ['보고서 표기', '별칭', '구분', '순서', '사용', ''].map((t) => h('th', {}, t))),
      rows))));
}

// ---------- 사용자 권한 (요구 2, 9) ----------
const ROLE_LABEL = { admin: '관리자', clerk: '집계부(입력·수정)', viewer: '조회', finance: '재정(지출)', pending: '승인 대기' };

async function renderUsers(root) {
  const { data, error } = await sb.from('profiles').select('*').order('created_at');
  if (error) throw error;
  const rows = data.map((p) => {
    const sel = h('select', { disabled: p.id === me.id }, Object.entries(ROLE_LABEL).map(([v, l]) => h('option', { value: v }, l)));
    sel.value = p.role;
    sel.addEventListener('change', async () => {
      const { error } = await sb.from('profiles').update({ role: sel.value }).eq('id', p.id);
      error ? fail(error) : toast(`${p.email}: ${ROLE_LABEL[sel.value]}`);
    });
    return h('tr', {}, h('td', {}, p.email), h('td', {}, sel), h('td', {}, new Date(p.created_at).toLocaleDateString('ko-KR')));
  });
  root.append(h('section', { class: 'card' },
    h('h2', {}, '사용자 권한'),
    h('p', { class: 'muted' }, '새 사용자는 Supabase 대시보드 > Authentication > Users 에서 초대(Invite)한 뒤 여기서 역할을 지정합니다. 본인 역할은 바꿀 수 없습니다.'),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('tr', {}, h('th', {}, '이메일'), h('th', {}, '역할'), h('th', {}, '가입일')), rows))));
}

setupReports({ h, won, sb });
setupUpload({ h, won, sb, toast, fail, readSheetRows });
sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') show('login'); });
boot().catch(fail);

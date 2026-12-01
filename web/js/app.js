import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { setupReports, renderDashboard, renderSettlement } from './reports.js';
import { setupUpload, renderUpload } from './upload.js';
import { setupLookup, renderLookup } from './lookup.js';
import { setupCount, renderCount } from './count.js';
import { setupSms, renderSms } from './sms.js';
import { setupLogs, renderLogs } from './logs.js';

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
  if (!$('#boot-view').hidden) { $('#boot-msg').className = 'error'; $('#boot-msg').textContent = '시작 중 오류: ' + (error?.message || error); }
  toast('오류: ' + (error?.message || error));
}
const won = (n) => (n == null ? '-' : (n < 0 ? '-₩' : '₩') + Math.abs(Number(n)).toLocaleString('ko-KR'));
const can = (...roles) => roles.includes(me?.role);
/** 조회 기록 남기기 (관리자의 '기록 조회'에서 봄). 실패해도 화면은 계속 쓴다 */
const logAccess = (screen, detail = null) => sb.rpc('log_access', { p_screen: screen, p_detail: detail }).then(() => {}, () => {});

async function firstSheet(file) {
  // SheetJS 공식 CDN (npm 의 0.18.x 는 보안 패치가 없어 사용하지 않음)
  const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false });
  return { XLSX, ws: wb.Sheets[wb.SheetNames[0]] };
}
/** 시트 전체를 2차원 배열로 (머리글 위치가 정해지지 않은 서식용) */
async function readSheetRows(file) {
  const { XLSX, ws } = await firstSheet(file);
  return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
}

// ---------- 로그인 ----------
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  const link = window.__authLink || {};
  if (link.error) {
    // 링크가 만료됐거나 이미 쓴 링크
    window.__authLink = {};
    history.replaceState(null, '', location.pathname + location.search);
    show('login');
    $('#login-error').textContent = /expired|invalid/i.test((link.error || '') + (link.errorText || ''))
      ? '메일의 링크가 만료되었거나 이미 사용되었습니다. 비밀번호 찾기로 새 링크를 받거나, 관리자에게 초대를 다시 요청하세요.'
      : '링크로 들어오지 못했습니다: ' + (link.errorText || link.error);
    return;
  }
  if (link.join) return showSetPassword(null, link.type);
  if (!session) return show('login');
  if (link.type === 'invite' || link.type === 'recovery' || link.type === 'signup') return showSetPassword(session, link.type);
  let { data, error } = await sb.from('profiles').select('id,email,role,display_name,affiliation').eq('id', session.user.id).single();
  if (error && /does not exist/i.test(error.message || '')) {
    // schema.sql 최신본을 아직 실행하지 않은 DB: 로그인은 되게 하고 안내만 띄운다
    ({ data, error } = await sb.from('profiles').select('id,email,role').eq('id', session.user.id).single());
    if (!error) setTimeout(() => toast('Supabase 에 최신 schema.sql 을 아직 실행하지 않았습니다. 이름·소속, 기록 조회가 동작하지 않습니다.'), 500);
  }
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
  for (const v of ['boot', 'login', 'forgot', 'setpw', 'pending', 'app']) $(`#${v}-view`).hidden = v !== view;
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
// ---------- 비밀번호 찾기 / 비밀번호 설정 ----------
$('#forgot-btn').addEventListener('click', () => {
  $('#forgot-form').email.value = $('#login-form').email.value;
  $('#forgot-msg').textContent = '';
  show('forgot');
});
document.querySelectorAll('.to-login').forEach((b) => b.addEventListener('click', () => show('login')));
$('#forgot-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#forgot-msg');
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  msg.className = 'muted'; msg.textContent = '보내는 중...';
  const { error } = await sb.auth.resetPasswordForEmail(e.target.email.value.trim(), { redirectTo: location.origin + location.pathname });
  btn.disabled = false;
  if (error) {
    msg.className = 'error';
    msg.textContent = /rate|security purposes/i.test(error.message || '') ? '잠시 뒤에 다시 시도하세요. (메일은 짧은 시간에 여러 번 보낼 수 없습니다)' : '보내지 못했습니다: ' + error.message;
  } else {
    // 가입되지 않은 주소인지는 알려 주지 않는다 (남의 가입 여부를 떠보지 못하게)
    msg.className = 'ok';
    msg.textContent = '가입된 이메일이면 몇 분 안에 메일이 옵니다. 메일의 링크를 누르면 비밀번호 설정 화면이 열립니다. 메일이 안 보이면 스팸함도 확인하세요.';
  }
});

async function showSetPassword(session, type) {
  const invite = type !== 'recovery';
  $('#setpw-title').textContent = invite ? '가입 완료: 비밀번호 설정' : '비밀번호 다시 설정';
  $('#setpw-desc').textContent = invite
    ? '초대를 받으셨습니다. 이름·소속과 앞으로 쓸 비밀번호를 정해 주세요. 저장한 뒤 관리자가 역할을 지정하면 이용할 수 있습니다.'
    : '새로 쓸 비밀번호를 정해 주세요.';
  // 관리자가 보낸 링크(join)는 아직 로그인 전이고, 이름·소속은 관리자가 이미 적어 두었다
  const join = !session;
  if (join) $('#setpw-desc').textContent = invite
    ? '헌금 집계 시스템에 초대되었습니다. 앞으로 로그인할 때 쓸 비밀번호를 정해 주세요. 이름·소속은 로그인 뒤 마이페이지에서 고칠 수 있습니다.'
    : '앞으로 로그인할 때 쓸 새 비밀번호를 정해 주세요.';
  $('#setpw-email').closest('label').hidden = join;
  $('#setpw-email').value = session?.user.email || '';
  $('#setpw-profile').hidden = !invite || join;
  $('#setpw-name').required = invite && !join;
  if (!join) {
    const { data } = await sb.from('profiles').select('display_name,affiliation').eq('id', session.user.id).maybeSingle();
    $('#setpw-name').value = data?.display_name || '';
    $('#setpw-aff').value = data?.affiliation || '';
  }
  $('#setpw-error').textContent = '';
  show('setpw');
}
$('#setpw-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#setpw-error');
  const pw1 = $('#setpw-pw1').value, pw2 = $('#setpw-pw2').value;
  if (pw1.length < 8) return (err.textContent = '비밀번호는 8자 이상으로 정해 주세요.');
  if (pw1 !== pw2) return (err.textContent = '두 비밀번호가 서로 다릅니다.');
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; err.textContent = '';
  try {
    const link = window.__authLink || {};
    if (link.join) {
      // 저장을 누를 때 비로소 1회용 토큰을 쓴다 (카톡·문자 미리보기가 링크를 먼저 열어도 토큰이 소모되지 않음)
      const { error: ve } = await sb.auth.verifyOtp({ token_hash: link.join, type: link.type });
      if (ve) throw new Error(/expired|invalid|not found/i.test(ve.message || '') ? '링크가 만료되었거나 이미 사용되었습니다. 관리자에게 새 링크를 요청하세요.' : ve.message);
    }
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('링크의 로그인 정보가 없습니다. 메일의 링크를 다시 눌러 주세요.');
    const { error } = await sb.auth.updateUser({ password: pw1 });
    if (error) throw new Error(/same|different from the old/i.test(error.message || '') ? '예전과 같은 비밀번호입니다. 다른 비밀번호로 정해 주세요.' : /weak|short|characters/i.test(error.message || '') ? '비밀번호가 너무 단순합니다. 더 길게 정해 주세요.' : error.message);
    if (!$('#setpw-profile').hidden) {
      const { error: e2 } = await sb.from('profiles').update({ display_name: $('#setpw-name').value.trim() || null, affiliation: $('#setpw-aff').value.trim() || null }).eq('id', session.user.id);
      if (e2) toast('비밀번호는 저장했지만 이름·소속은 저장하지 못했습니다. 마이페이지에서 다시 적어 주세요.');
    }
    window.__authLink = {};
    history.replaceState(null, '', location.pathname + location.search);
    $('#setpw-pw1').value = $('#setpw-pw2').value = '';
    toast('비밀번호를 저장했습니다');
    await boot();
  } catch (x) {
    err.textContent = x.message || String(x);
  } finally {
    btn.disabled = false;
  }
});

document.querySelectorAll('.logout').forEach((b) =>
  b.addEventListener('click', async () => { await sb.auth.signOut(); me = null; show('login'); })
);

// ---------- 탭 ----------
const TABS = [
  { key: 'dashboard', label: '대시보드', roles: ['admin', 'clerk', 'viewer'], render: renderDashboard },
  { key: 'count', label: '헌금 정산', roles: ['admin', 'clerk'], render: renderCount },
  { key: 'settle', label: '정산', roles: ['admin', 'clerk', 'viewer'], render: renderSettlement },
  { key: 'upload', label: '파일 업로드', roles: ['admin', 'clerk'], render: renderUpload },
  { key: 'lookup', label: '헌금번호 조회', roles: ['admin', 'clerk', 'viewer'], render: renderLookup },
  { key: 'sms', label: '안내문자', roles: ['admin', 'clerk'], render: renderSms },
  { key: 'categories', label: '헌금 항목', roles: ['admin', 'clerk'], render: renderCategories },
  { key: 'users', label: '사용자 목록', roles: ['admin'], render: renderUsers },
  { key: 'logs', label: '기록 조회', roles: ['admin'], render: renderLogs },
];

function renderTabs() {
  $('#me-label').textContent = `${me.display_name || me.email} (${ROLE_LABEL[me.role]})`;
  const tabs = TABS.filter((t) => can(...t.roles));
  const nav = $('#tabs');
  nav.replaceChildren(...tabs.map((t) => h('button', { 'data-key': t.key, onclick: () => open(t) }, t.label)));
  if (tabs.length) open(tabs[0]);
  else $('#content').replaceChildren(h('p', {}, '이 역할로 볼 수 있는 화면이 아직 없습니다.'));
}
function open(tab) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.key === tab.key));
  $('#content').replaceChildren();
  logAccess(tab.label);
  tab.render($('#content')).catch(fail);
}

// ---------- 마이페이지: 본인 이름·소속·비밀번호 ----------
$('#mypage-btn').addEventListener('click', () => {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.remove('active'));
  $('#content').replaceChildren();
  renderMyPage($('#content')).catch(fail);
});

async function renderMyPage(root) {
  const name = h('input', { id: 'my-name', value: me.display_name || '', autocomplete: 'name' });
  const aff = h('input', { id: 'my-aff', value: me.affiliation || '' });
  const infoMsg = h('p', { class: 'muted' });
  const info = h('form', {},
    h('label', {}, '이름', name), h('label', {}, '소속', aff),
    h('button', { type: 'submit' }, '저장'), infoMsg);
  info.addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = { display_name: name.value.trim() || null, affiliation: aff.value.trim() || null };
    const { error } = await sb.from('profiles').update(patch).eq('id', me.id);
    if (error) return fail(error);
    Object.assign(me, patch);
    $('#me-label').textContent = `${me.display_name || me.email} (${ROLE_LABEL[me.role]})`;
    infoMsg.textContent = '저장했습니다.';
    toast('저장했습니다');
  });

  const cur = h('input', { type: 'password', id: 'my-cur', autocomplete: 'current-password' });
  const pw1 = h('input', { type: 'password', id: 'my-pw1', autocomplete: 'new-password', minlength: '8' });
  const pw2 = h('input', { type: 'password', id: 'my-pw2', autocomplete: 'new-password' });
  const pwMsg = h('p', { class: 'muted' });
  const pw = h('form', {},
    h('label', {}, '현재 비밀번호', cur), h('label', {}, '새 비밀번호 (8자 이상)', pw1), h('label', {}, '새 비밀번호 확인', pw2),
    h('button', { type: 'submit' }, '비밀번호 바꾸기'), pwMsg);
  pw.addEventListener('submit', async (e) => {
    e.preventDefault();
    pwMsg.className = 'error';
    if (pw1.value.length < 8) return (pwMsg.textContent = '새 비밀번호는 8자 이상이어야 합니다.');
    if (pw1.value !== pw2.value) return (pwMsg.textContent = '새 비밀번호 두 칸이 서로 다릅니다.');
    if (pw1.value === cur.value) return (pwMsg.textContent = '지금 비밀번호와 다른 비밀번호를 넣어 주세요.');
    // 자리를 비운 사이 다른 사람이 바꾸지 못하도록 현재 비밀번호를 먼저 확인
    const { error: e1 } = await sb.auth.signInWithPassword({ email: me.email, password: cur.value });
    if (e1) return (pwMsg.textContent = '현재 비밀번호가 맞지 않습니다.');
    const { error: e2 } = await sb.auth.updateUser({ password: pw1.value });
    if (e2) return (pwMsg.textContent = '바꾸지 못했습니다: ' + e2.message);
    pw.reset();
    pwMsg.className = 'muted';
    pwMsg.textContent = '비밀번호를 바꿨습니다. 다음 로그인부터 새 비밀번호를 쓰세요.';
    toast('비밀번호를 바꿨습니다');
  });

  root.append(h('div', { class: 'grid2' },
    h('section', { class: 'card' },
      h('h2', {}, '마이페이지'),
      h('p', { class: 'muted' }, `${me.email} · ${ROLE_LABEL[me.role]} (역할은 관리자만 바꿀 수 있습니다)`),
      info),
    h('section', { class: 'card' }, h('h2', {}, '비밀번호 변경'), pw)));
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

// ---------- 사용자 목록 (요구 2, 9): 계정 만들기·초대 링크, 이름·소속·역할 ----------
const ROLE_LABEL = { admin: '관리자', clerk: '집계부(입력·수정)', viewer: '임원', pending: '승인 대기' };

/** 서버 함수(invite-user)로 1회용 토큰을 받아, 이 사이트 주소로 된 초대 링크를 만든다 */
async function makeJoinLink(body) {
  const { data, error } = await sb.functions.invoke('invite-user', { body });
  if (error) {
    // 함수가 돌려준 실제 내용(상태 번호·오류 문구)을 읽어 원인을 보여 준다
    const res = error.context;
    const status = res?.status;
    let body = '', j = null;
    try { body = await res.text(); j = JSON.parse(body); } catch { /* JSON 아님 */ }
    if (j?.error) return { error: j.error, code: j.code };
    const detail = String(j?.message || j?.msg || j?.code || body || error.message || error).slice(0, 300);
    let hint = '';
    if (status === 404 || /failed to send|fetch/i.test(error.message || ''))
      hint = '초대 링크를 만드는 서버 함수(invite-user)가 Supabase 에 없거나 이름이 다릅니다. Edge Functions 에서 이름이 정확히 invite-user 인지 확인하세요.';
    else if (status === 401)
      hint = 'Supabase 가 로그인 정보를 거절했습니다. Edge Functions > invite-user > Details(설정)에서 "Verify JWT"(JWT 확인)를 끄고 저장한 뒤 다시 눌러 보세요. 관리자 확인은 함수 안에서 따로 하므로 꺼도 안전합니다.';
    else if (/BOOT_ERROR|WORKER_ERROR|failed to start/i.test(detail) || status === 503 || status === 546)
      hint = '서버 함수가 시작하지 못했습니다. 붙여 넣은 코드가 잘렸을 수 있습니다. invite-user 의 Logs 에서 빨간 줄을 확인하거나, index.ts 전체를 다시 붙여 넣고 Deploy 하세요.';
    return { error: `${hint ? hint + ' ' : ''}(서버 응답 ${status ?? '-'}: ${detail})` };
  }
  if (data?.error) return { error: data.error, code: data.code };
  const link = `${location.origin}${location.pathname}#join=${encodeURIComponent(data.token_hash)}&t=${data.type}`;
  return { link, type: data.type, email: data.email };
}
function linkMessage(name, email, link, type) {
  return `[광주수완교회 헌금 집계 시스템]\n${name ? name + '님, ' : ''}${type === 'invite' ? '계정이 만들어졌습니다.' : '비밀번호를 새로 정하는 링크입니다.'}\n` +
    `아래 링크를 눌러 비밀번호를 정해 주세요. 링크는 한 번만 쓸 수 있고, 시간이 지나면 만료됩니다.\n${link}\n\n로그인 이메일: ${email}`;
}
async function copyText(text, input) {
  try { await navigator.clipboard.writeText(text); toast('복사했습니다. 카카오톡·문자에 붙여 넣으세요.'); }
  catch { if (input) { input.focus(); input.select(); } toast('복사가 막혀 있어 전체 선택했습니다. Ctrl+C 를 누르세요.'); }
}
/** 만든 링크를 보여 주는 상자 (링크만 복사 / 안내 문구째 복사) */
function linkBox(name, res) {
  const msg = linkMessage(name, res.email, res.link, res.type);
  const linkIn = h('input', { value: res.link, readonly: true, style: 'flex:1;min-width:240px' });
  const msgTa = h('textarea', { rows: '7', readonly: true }, msg);
  return h('div', { class: 'card', style: 'margin:12px 0 0;background:var(--head)' },
    h('p', { class: 'ok', style: 'margin-top:0' }, `${name || res.email} 님의 ${res.type === 'invite' ? '초대' : '비밀번호 설정'} 링크를 만들었습니다.`),
    h('div', { class: 'row' }, linkIn, h('button', { onclick: () => copyText(res.link, linkIn) }, '링크 복사')),
    h('label', { style: 'margin-top:8px' }, '보낼 문구', msgTa),
    h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'secondary', onclick: () => copyText(msg, msgTa) }, '안내 문구째 복사')),
    h('p', { class: 'muted', style: 'margin-bottom:0' }, '이 링크를 받은 사람만 비밀번호를 정할 수 있으니 본인에게만 보내세요. 한 번 쓰면 다시 쓸 수 없고, 만료 시간(Supabase 설정, 기본 1시간)이 지나면 "링크 재발급"으로 새로 만드세요.'));
}

async function renderUsers(root) {
  const { data, error } = await sb.from('profiles').select('*').order('created_at');
  if (error) throw error;

  // ---------- 새 계정 만들기 ----------
  const nEmail = h('input', { type: 'email', id: 'inv-email', required: true, placeholder: 'name@example.com' });
  const nName = h('input', { id: 'inv-name', required: true, placeholder: '홍길동' });
  const nAff = h('input', { id: 'inv-aff', placeholder: '예: 집계부', list: 'user-aff' });
  const nRole = h('select', { id: 'inv-role' }, Object.entries(ROLE_LABEL).map(([v, l]) => h('option', { value: v }, l)));
  nRole.value = 'clerk';
  const out = h('div');
  const create = h('button', { type: 'submit' }, '계정 만들고 초대 링크 받기');
  const form = h('form', { id: 'invite-form', class: 'row', style: 'align-items:flex-end' },
    h('label', {}, '이메일', nEmail), h('label', {}, '이름', nName), h('label', {}, '소속', nAff), h('label', {}, '역할', nRole), create);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    create.disabled = true; out.replaceChildren(h('p', { class: 'muted' }, '만드는 중...'));
    try {
      const name = nName.value.trim();
      const res = await makeJoinLink({ mode: 'invite', email: nEmail.value.trim(), display_name: name, affiliation: nAff.value.trim(), role: nRole.value });
      if (res.error) return out.replaceChildren(h('p', { class: 'error' }, res.error));
      out.replaceChildren(linkBox(name, res));
      form.reset(); nRole.value = 'clerk';
      await drawList();
    } finally { create.disabled = false; }
  });

  // ---------- 목록 ----------
  const listBox = h('div');
  async function drawList(rows = null) {
    if (!rows) {
      const { data: d, error: e } = await sb.from('profiles').select('*').order('created_at');
      if (e) return fail(e);
      rows = d;
    }
    const trs = rows.map((p) => {
      const name = h('input', { value: p.display_name || '', placeholder: '이름' });
      const aff = h('input', { value: p.affiliation || '', placeholder: '소속', list: 'user-aff' });
      const sel = h('select', { disabled: p.id === me.id }, Object.entries(ROLE_LABEL).map(([v, l]) => h('option', { value: v }, l)));
      sel.value = p.role;
      sel.addEventListener('change', async () => {
        const { error: e } = await sb.from('profiles').update({ role: sel.value }).eq('id', p.id);
        e ? fail(e) : toast(`${name.value || p.email}: ${ROLE_LABEL[sel.value]}`);
      });
      const save = h('button', { class: 'small', onclick: async () => {
        const { error: e } = await sb.from('profiles').update({ display_name: name.value.trim() || null, affiliation: aff.value.trim() || null }).eq('id', p.id);
        if (e) return fail(e);
        toast('저장했습니다');
        if (p.id === me.id) { me.display_name = name.value.trim() || null; $('#me-label').textContent = `${me.display_name || me.email} (${ROLE_LABEL[me.role]})`; }
      } }, '저장');
      const again = p.id === me.id ? null : h('button', { class: 'small secondary', title: '비밀번호를 (다시) 정하는 링크를 만듭니다', onclick: async (ev) => {
        ev.target.disabled = true;
        try {
          const res = await makeJoinLink({ mode: 'recovery', email: p.email });
          if (res.error) return fail(new Error(res.error));
          out.replaceChildren(linkBox(name.value.trim() || p.display_name, res));
          out.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } finally { ev.target.disabled = false; }
      } }, '링크 재발급');
      return h('tr', {}, h('td', {}, name), h('td', {}, aff), h('td', {}, p.email), h('td', {}, sel),
        h('td', { style: 'white-space:nowrap' }, new Date(p.created_at).toLocaleDateString('ko-KR')),
        h('td', { style: 'white-space:nowrap' }, save, ' ', again));
    });
    const affs = [...new Set(rows.map((p) => p.affiliation).filter(Boolean))];
    listBox.replaceChildren(
      h('datalist', { id: 'user-aff' }, affs.map((a) => h('option', { value: a }))),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('tr', {}, ['이름', '소속', '이메일', '역할', '가입일', ''].map((t) => h('th', {}, t))), trs)));
  }
  await drawList(data);

  root.append(
    h('section', { class: 'card' },
      h('h2', {}, '새 계정 만들기'),
      h('p', { class: 'muted' }, '이메일·이름·소속·역할을 적고 누르면 계정이 만들어지고 초대 링크가 나옵니다. 링크를 복사해 카카오톡이나 문자로 본인에게 보내면, 받은 사람이 링크에서 비밀번호를 정하고 바로 로그인합니다. (메일은 보내지 않습니다)'),
      form, out),
    h('section', { class: 'card' },
      h('h2', {}, '사용자 목록'),
      h('p', { class: 'muted' }, '역할은 고르는 즉시 바뀌고, 이름·소속은 "저장"을 눌러야 바뀝니다. 본인 역할은 바꿀 수 없습니다. 링크가 만료됐거나 비밀번호를 잊은 사용자는 "링크 재발급"으로 새 링크를 보내세요.'),
      listBox));
}

setupReports({ h, won, sb, logAccess });
setupUpload({ h, won, sb, toast, fail, readSheetRows });
setupLookup({ h, won, sb, fail, toast, can, logAccess });
setupLogs({ h, sb, fail });
setupCount({ h, won, sb, toast, fail, can });
setupSms({ h, sb, toast, fail });
sb.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT') show('login');
  // 재설정 링크로 들어온 것을 주소로 알아채지 못한 경우에도 설정 화면을 연다
  if (event === 'PASSWORD_RECOVERY' && session) { window.__authLink = { type: 'recovery' }; showSetPassword(session, 'recovery').catch(fail); }
});
boot().catch(fail);

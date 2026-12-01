// 안내문자: 문구는 기본값을 주되 자유롭게 고쳐 저장할 수 있고, 성도를 골라 메모장(.txt)으로 내려받는다. (요구 12)
import { DEFAULT_SMS_TEMPLATE, SMS_FIELDS, smsText, smsBatchText, lastSunday } from './core.js';

let h, sb, toast, fail;
export function setupSms(deps) { ({ h, sb, toast, fail } = deps); }

const KEY = 'sms_template';
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

export async function renderSms(root) {
  const { data: saved, error } = await sb.from('app_settings').select('value').eq('key', KEY).single();
  if (error && error.code !== 'PGRST116') throw error; // PGRST116 = 아직 저장된 값 없음
  let template = saved?.value || DEFAULT_SMS_TEMPLATE;

  const targets = new Map(); // offering_no -> member

  // ---------- 문구 ----------
  const ta = h('textarea', { id: 'sms-template', rows: '14', spellcheck: 'false' });
  ta.value = template;
  const tStatus = h('span', { class: 'muted' }, saved?.value ? '저장된 문구를 쓰고 있습니다.' : '기본 문구입니다.');
  ta.addEventListener('input', () => { template = ta.value; tStatus.textContent = '저장하지 않은 변경이 있습니다.'; draw(); });
  const insert = (f) => {
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.setRangeText(`{${f}}`, s, e, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input'));
  };
  const saveT = h('button', {}, '문구 저장');
  saveT.addEventListener('click', async () => {
    const { error: e } = await sb.from('app_settings').upsert({ key: KEY, value: ta.value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (e) return fail(e);
    tStatus.textContent = '저장했습니다. 다른 사용자도 이 문구를 씁니다.';
    toast('문구를 저장했습니다');
  });
  const resetT = h('button', { class: 'secondary' }, '기본 문구로 되돌리기');
  resetT.addEventListener('click', () => { ta.value = DEFAULT_SMS_TEMPLATE; ta.dispatchEvent(new Event('input')); tStatus.textContent = '기본 문구로 바꿨습니다. 저장해야 유지됩니다.'; });

  // ---------- 대상 ----------
  const q = h('input', { type: 'search', id: 'sms-q', placeholder: '이름 일부 또는 헌금번호' });
  const found = h('div', { class: 'table-wrap compact' });
  const search = async () => {
    const term = q.value.trim();
    if (!term) return found.replaceChildren();
    let query = sb.from('members').select('*');
    query = /^\d+$/.test(term) ? query.eq('offering_no', Number(term)) : query.ilike('name', `%${term}%`);
    const { data, error: e } = await query.order('offering_no').limit(50);
    if (e) return fail(e);
    found.replaceChildren(data.length ? h('table', {},
      h('tr', {}, ['헌금번호', '이름', '전화번호', ''].map((t) => h('th', {}, t))),
      data.map((m) => h('tr', {},
        h('td', { class: 'num' }, m.offering_no ?? '-'), h('td', {}, m.name), h('td', {}, m.phone || '-'),
        h('td', {}, h('button', { class: 'small', disabled: m.offering_no == null, onclick: () => add([m]) }, '추가')))))
      : h('p', { class: 'muted' }, '검색 결과가 없습니다.'));
  };
  q.addEventListener('keydown', (e) => e.key === 'Enter' && search());

  const week = h('input', { type: 'date', value: lastSunday(today()) });
  const loadMissing = async () => {
    const { data: rows, error: e } = await sb.from('offerings').select('offering_no')
      .eq('week_date', week.value).eq('channel', 'online').eq('number_written', false);
    if (e) return fail(e);
    const nos = [...new Set(rows.map((r) => r.offering_no).filter((n) => n != null))];
    if (!nos.length) return toast('이 주일에 헌금번호 없이 입금한 내역이 없습니다.');
    const { data: ms, error: e2 } = await sb.from('members').select('*').in('offering_no', nos);
    if (e2) return fail(e2);
    add(ms);
  };

  const list = h('div', { class: 'table-wrap compact' });
  function add(ms) {
    let n = 0;
    for (const m of ms) if (m.offering_no != null && !targets.has(m.offering_no)) { targets.set(m.offering_no, m); n++; }
    toast(n ? `${n}명을 추가했습니다` : '이미 목록에 있습니다');
    draw();
  }

  // ---------- 결과 ----------
  const out = h('textarea', { id: 'sms-out', rows: '16', readonly: true });
  const dl = h('button', {}, '메모장(.txt)으로 저장');
  dl.addEventListener('click', () => {
    if (!targets.size) return toast('대상자를 먼저 추가하세요.');
    const blob = new Blob(['﻿' + out.value.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `안내문자_${today()}.txt` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  const copy = h('button', { class: 'secondary' }, '전체 복사');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(out.value); toast('복사했습니다'); }
    catch { out.select(); toast('복사가 막혀 있어 전체 선택했습니다. Ctrl+C 를 누르세요.'); }
  });

  function draw() {
    const ms = [...targets.values()];
    list.replaceChildren(ms.length ? h('table', {},
      h('tr', {}, ['헌금번호', '이름', '전화번호', ''].map((t) => h('th', {}, t))),
      ms.map((m) => h('tr', {},
        h('td', { class: 'num' }, m.offering_no), h('td', {}, m.name), h('td', {}, m.phone || '전화번호 없음'),
        h('td', {}, h('button', { class: 'small secondary', onclick: () => { targets.delete(m.offering_no); draw(); } }, '빼기')))))
      : h('p', { class: 'muted' }, '아직 대상자가 없습니다. 위에서 검색해 추가하세요.'));
    out.value = ms.length ? smsBatchText(ms, template)
      : smsText({ name: '홍길동', offering_no: 123, gender: 'M' }, template) + '\n\n(예시: 대상자를 추가하면 실제 내용으로 바뀝니다)';
  }

  root.append(
    h('section', { class: 'card' },
      h('h2', {}, '안내문자 문구'),
      h('p', { class: 'muted' }, '자유롭게 고칠 수 있습니다. 아래 단추를 누르면 그 자리에 성도 정보가 들어갈 칸이 넣어집니다. 호칭은 성별이 있으면 형제님/자매님, 없으면 성도님입니다.'),
      h('div', { class: 'row', style: 'margin-bottom:8px' }, SMS_FIELDS.map((f) => h('button', { class: 'small secondary', onclick: () => insert(f) }, `{${f}}`))),
      ta,
      h('div', { class: 'row', style: 'margin-top:8px' }, saveT, resetT, tStatus)),
    h('div', { class: 'grid2', style: 'margin-top:16px' },
      h('section', { class: 'card' },
        h('h2', {}, '대상자 추가'),
        h('div', { class: 'row' }, h('label', {}, '이름 또는 헌금번호', q), h('button', { onclick: () => search().catch(fail) }, '검색')),
        found,
        h('div', { class: 'row', style: 'margin-top:12px' },
          h('label', {}, '집계 주일', week),
          h('button', { class: 'secondary', onclick: () => loadMissing().catch(fail) }, '헌금번호 미기재 입금자 불러오기')),
        h('p', { class: 'muted' }, '업로드한 온라인 파일에서 헌금번호 칸이 비어 있던 입금자를 불러옵니다.')),
      h('section', { class: 'card' }, h('h2', {}, '보낼 대상'), list)),
    h('section', { class: 'card', style: 'margin-top:16px' },
      h('h2', {}, '문자 내용'),
      out,
      h('div', { class: 'row', style: 'margin-top:8px' }, dl, copy)));
  draw();
}

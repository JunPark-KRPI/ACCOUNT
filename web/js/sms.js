// 안내문자 (요구 12)
//  - 문구 두 가지: '미기재 안내'(헌금번호가 있는데 안 적은 분) / '신규 안내'(헌금번호가 없던 분)
//  - 문구는 기본값을 주되 자유롭게 고쳐 저장(다른 사용자와 공유)
//  - 대상자마다 구분·헌금번호·호칭·전화번호를 직접 고칠 수 있다
//  - 전화번호는 성도주소록(directory, 관리자·집계부만 읽음)에서 헌금번호로 찾아 채운다.
//    헌금번호와 연결되지 않은 분은 '성도주소록 불러오기'에서 이름으로 찾는다.
import { DEFAULT_SMS_TEMPLATE, DEFAULT_SMS_TEMPLATE_NEW, SMS_FIELDS, smsText, smsBatchText, lastSunday, honorific } from './core.js';

let h, sb, toast, fail;
export function setupSms(deps) { ({ h, sb, toast, fail } = deps); }

const KINDS = {
  old: { key: 'sms_template', label: '미기재 안내', desc: '헌금번호가 있는데 입금할 때 번호를 적지 않은 분', def: DEFAULT_SMS_TEMPLATE },
  new: { key: 'sms_template_new', label: '신규 안내', desc: '헌금번호가 없던 분에게 새 번호를 알려 줄 때', def: DEFAULT_SMS_TEMPLATE_NEW },
};
const TITLES = ['성도님', '형제님', '자매님', '집사님', '목사님', '전도사님'];
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

export async function renderSms(root) {
  const { data: saved, error } = await sb.from('app_settings').select('key,value').in('key', [KINDS.old.key, KINDS.new.key]);
  if (error) throw error;
  const templates = {}, savedFlag = {};
  for (const k of Object.keys(KINDS)) {
    const v = saved.find((x) => x.key === KINDS[k].key)?.value;
    templates[k] = v || KINDS[k].def;
    savedFlag[k] = !!v;
  }

  // 대상자: { id, kind, name, offering_no, title, phone }
  const targets = [];
  let seq = 0;
  const has = (t) => targets.some((x) => (t.offering_no != null && x.offering_no === t.offering_no) || (t.offering_no == null && x.offering_no == null && x.name === t.name));
  async function add(list) {
    const fresh = list.filter((t) => !has(t)).map((t) => ({ id: ++seq, title: '', phone: '', ...t }));
    // 전화번호가 비어 있으면 성도주소록에서 헌금번호로 찾아 채운다 (주소록이 아직 없으면 그냥 넘어감)
    const nos = [...new Set(fresh.filter((t) => !t.phone && t.offering_no != null).map((t) => t.offering_no))];
    let filled = 0;
    if (nos.length) {
      const { data } = await sb.from('directory').select('offering_no,phone').in('offering_no', nos);
      const ph = new Map((data || []).filter((d) => d.phone).map((d) => [d.offering_no, d.phone]));
      for (const t of fresh) if (!t.phone && ph.has(t.offering_no)) { t.phone = ph.get(t.offering_no); filled++; }
    }
    targets.push(...fresh);
    toast(fresh.length ? `${fresh.length}명을 추가했습니다${filled ? ` (전화번호 ${filled}명은 성도주소록에서 채움)` : ''}` : '이미 목록에 있습니다');
    draw();
  }

  // ---------- 문구 (두 종류) ----------
  let editing = 'old';
  const ta = h('textarea', { id: 'sms-template', rows: '14', spellcheck: 'false' });
  const tStatus = h('span', { class: 'muted' });
  const desc = h('p', { class: 'muted', style: 'margin:0 0 8px' });
  const kindBtns = Object.keys(KINDS).map((k) => h('button', { class: 'small', 'data-kind': k, onclick: () => switchTo(k) }, KINDS[k].label));
  function switchTo(k) {
    editing = k;
    ta.value = templates[k];
    desc.textContent = `${KINDS[k].label}: ${KINDS[k].desc}`;
    tStatus.textContent = savedFlag[k] ? '저장된 문구를 쓰고 있습니다.' : '기본 문구입니다.';
    kindBtns.forEach((b) => b.classList.toggle('secondary', b.dataset.kind !== k));
  }
  ta.addEventListener('input', () => { templates[editing] = ta.value; tStatus.textContent = '저장하지 않은 변경이 있습니다.'; draw(); });
  const insert = (f) => {
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.setRangeText(`{${f}}`, s, e, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input'));
  };
  const saveT = h('button', {}, '문구 저장');
  saveT.addEventListener('click', async () => {
    const { error: e } = await sb.from('app_settings').upsert({ key: KINDS[editing].key, value: ta.value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (e) return fail(e);
    savedFlag[editing] = true;
    tStatus.textContent = '저장했습니다. 다른 사용자도 이 문구를 씁니다.';
    toast(`${KINDS[editing].label} 문구를 저장했습니다`);
  });
  const resetT = h('button', { class: 'secondary' }, '기본 문구로 되돌리기');
  resetT.addEventListener('click', () => { ta.value = KINDS[editing].def; ta.dispatchEvent(new Event('input')); tStatus.textContent = '기본 문구로 바꿨습니다. 저장해야 유지됩니다.'; });

  // ---------- 대상 찾기 ----------
  const q = h('input', { type: 'search', id: 'sms-q', placeholder: '이름 일부 또는 헌금번호' });
  const found = h('div', { class: 'table-wrap compact' });
  const fromMember = (m, kind = 'old') => ({ kind, name: m.name, offering_no: m.offering_no, title: m.gender ? honorific(m.gender) : '', phone: m.phone || '' });
  const search = async () => {
    const term = q.value.trim();
    if (!term) return found.replaceChildren();
    let query = sb.from('members').select('*');
    query = /^\d+$/.test(term) ? query.eq('offering_no', Number(term)) : query.ilike('name', `%${term}%`);
    const { data, error: e } = await query.order('offering_no').limit(50);
    if (e) return fail(e);
    found.replaceChildren(data.length ? h('table', {},
      h('tr', {}, ['헌금번호', '이름', '구역', ''].map((t) => h('th', {}, t))),
      data.map((m) => h('tr', {},
        h('td', { class: 'num' }, m.offering_no ?? '-'), h('td', {}, m.name), h('td', {}, m.zone || '-'),
        h('td', { style: 'white-space:nowrap' },
          h('button', { class: 'small', onclick: () => add([fromMember(m, 'old')]).catch(fail) }, '미기재 안내'), ' ',
          h('button', { class: 'small secondary', onclick: () => add([fromMember(m, 'new')]).catch(fail) }, '신규 안내')))))
      : h('p', { class: 'muted' }, '검색 결과가 없습니다.'));
  };
  q.addEventListener('keydown', (e) => e.key === 'Enter' && search().catch(fail));

  // ---------- 성도주소록 불러오기 ----------
  const dq = h('input', { type: 'search', id: 'sms-dq', placeholder: '이름 일부' });
  const dFound = h('div', { class: 'table-wrap compact' });
  const fromDir = (d) => ({ kind: d.offering_no != null ? 'old' : 'new', name: d.name, offering_no: d.offering_no, title: '', phone: d.phone || '' });
  const dirSearch = async () => {
    const term = dq.value.trim();
    if (!term) return dFound.replaceChildren();
    const { data, error: e } = await sb.from('directory').select('*').ilike('name', `%${term}%`).order('name').limit(50);
    if (e) {
      if (/directory/.test(e.message || '')) return dFound.replaceChildren(h('p', { class: 'bad' }, '성도주소록 표가 아직 없습니다. Supabase 에서 최신 schema.sql 과 directory_insert.sql 을 실행해 주세요.'));
      return fail(e);
    }
    dFound.replaceChildren(data.length ? h('table', {},
      h('tr', {}, ['이름', '출생', '소속', '전화번호', '헌금번호', ''].map((t) => h('th', {}, t))),
      data.map((d) => h('tr', {},
        h('td', {}, d.name), h('td', { class: 'num' }, d.birth_year ?? '-'), h('td', {}, d.affiliation || '-'),
        h('td', { style: 'white-space:nowrap' }, d.phone || '-'),
        h('td', { class: 'num' }, d.offering_no ?? h('span', { class: 'muted' }, '없음')),
        h('td', { style: 'white-space:nowrap' },
          h('button', { class: 'small', onclick: () => add([{ ...fromDir(d), kind: 'old' }]).catch(fail) }, '미기재 안내'), ' ',
          h('button', { class: 'small secondary', onclick: () => add([{ ...fromDir(d), kind: 'new' }]).catch(fail) }, '신규 안내')))))
      : h('p', { class: 'muted' }, '성도주소록에 그 이름이 없습니다.'));
  };
  dq.addEventListener('keydown', (e) => e.key === 'Enter' && dirSearch().catch(fail));

  const week = h('input', { type: 'date', value: lastSunday(today()) });
  const loadMissing = async () => {
    const { data: rows, error: e } = await sb.from('offerings').select('offering_no,donor_name')
      .eq('week_date', week.value).eq('channel', 'online').eq('number_written', false);
    if (e) return fail(e);
    if (!rows.length) return toast('이 주일에 헌금번호 없이 입금한 내역이 없습니다.');
    const nos = [...new Set(rows.map((r) => r.offering_no).filter((n) => n != null))];
    let ms = [];
    if (nos.length) {
      const { data, error: e2 } = await sb.from('members').select('*').in('offering_no', nos);
      if (e2) return fail(e2);
      ms = data;
    }
    // 번호를 찾은 분 = 미기재 안내, 명단에서 못 찾은 분 = 신규 안내 (번호는 새로 정해 적어 넣음)
    const newcomers = [...new Set(rows.filter((r) => r.offering_no == null).map((r) => r.donor_name).filter(Boolean))]
      .map((name) => ({ kind: 'new', name, offering_no: null }));
    await add([...ms.map((m) => fromMember(m, 'old')), ...newcomers]);
  };
  const addBlank = () => { targets.push({ id: ++seq, kind: 'new', name: '', offering_no: null, title: '', phone: '' }); draw(); };

  // ---------- 보낼 대상 (직접 고치기) ----------
  const list = h('div', { class: 'table-wrap compact' });
  const titleList = h('datalist', { id: 'sms-titles' }, TITLES.map((t) => h('option', { value: t })));

  // ---------- 결과 ----------
  const out = h('textarea', { id: 'sms-out', rows: '16', readonly: true });
  const dl = h('button', {}, '메모장(.txt)으로 저장');
  dl.addEventListener('click', () => {
    if (!targets.length) return toast('대상자를 먼저 추가하세요.');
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

  const pickTemplate = (t) => templates[t.kind];
  function writeOut() {
    out.value = targets.length ? smsBatchText(targets, pickTemplate)
      : smsText({ name: '홍길동', offering_no: 123, title: '성도님' }, templates[editing]) + '\n\n(예시: 대상자를 추가하면 실제 내용으로 바뀝니다)';
  }

  function draw() {
    list.replaceChildren(targets.length ? h('table', {},
      h('tr', {}, ['구분', '이름', '헌금번호', '호칭', '전화번호', ''].map((t) => h('th', {}, t))),
      targets.map((t) => {
        const kind = h('select', { style: 'min-width:110px' }, Object.keys(KINDS).map((k) => h('option', { value: k }, KINDS[k].label)));
        kind.value = t.kind;
        kind.addEventListener('change', () => { t.kind = kind.value; writeOut(); });
        const field = (prop, attrs) => {
          const el = h('input', { value: t[prop] ?? '', ...attrs });
          el.addEventListener('input', () => { t[prop] = prop === 'offering_no' ? (el.value.trim() === '' ? null : Number(el.value)) : el.value; writeOut(); });
          return el;
        };
        return h('tr', {},
          h('td', {}, kind),
          h('td', {}, field('name', { style: 'min-width:80px' })),
          h('td', {}, field('offering_no', { type: 'number', min: '1', style: 'width:90px', placeholder: '새 번호' })),
          h('td', {}, field('title', { list: 'sms-titles', style: 'width:90px', placeholder: '성도님' })),
          h('td', {}, field('phone', { type: 'tel', style: 'min-width:130px', placeholder: '010-0000-0000' })),
          h('td', {}, h('button', { class: 'small secondary', onclick: () => { targets.splice(targets.indexOf(t), 1); draw(); } }, '빼기')));
      }))
      : h('p', { class: 'muted' }, '아직 대상자가 없습니다. 왼쪽에서 검색하거나 불러오세요.'));
    writeOut();
  }

  root.append(
    h('section', { class: 'card' },
      h('h2', {}, '안내문자 문구'),
      h('div', { class: 'row', style: 'margin-bottom:8px' }, kindBtns),
      desc,
      h('p', { class: 'muted' }, '자유롭게 고칠 수 있습니다. 아래 단추를 누르면 그 자리에 성도 정보가 들어갈 칸이 넣어집니다. 호칭은 대상자 표에서 적은 대로 들어가고, 비워 두면 "성도님"입니다.'),
      h('div', { class: 'row', style: 'margin-bottom:8px' }, SMS_FIELDS.map((f) => h('button', { class: 'small secondary', onclick: () => insert(f) }, `{${f}}`))),
      ta,
      h('div', { class: 'row', style: 'margin-top:8px' }, saveT, resetT, tStatus)),
    h('div', { style: 'margin-top:16px' },
      h('section', { class: 'card' },
        h('h2', {}, '대상자 추가'),
        h('div', { class: 'row' }, h('label', {}, '이름 또는 헌금번호', q), h('button', { onclick: () => search().catch(fail) }, '검색')),
        found,
        h('div', { class: 'row', style: 'margin-top:12px' },
          h('label', {}, '집계 주일', week),
          h('button', { class: 'secondary', onclick: () => loadMissing().catch(fail) }, '헌금번호 미기재 입금자 불러오기')),
        h('p', { class: 'muted' }, '업로드한 온라인 내역에서 번호를 적지 않은 입금자를 불러옵니다. 명단에서 이름으로 번호를 찾은 분은 "미기재 안내", 못 찾은 분은 "신규 안내"로 들어갑니다.'),
        h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'small secondary', onclick: addBlank }, '+ 직접 입력')),
        h('h3', { style: 'margin:18px 0 6px' }, '성도주소록 불러오기'),
        h('p', { class: 'muted', style: 'margin-top:0' }, '헌금번호와 연결되지 않은 분(명단에 이름이 없거나 같은 이름이 여럿인 분)은 여기서 이름으로 찾아 전화번호를 함께 넣으세요. 출생연도·소속으로 같은 이름을 구분할 수 있습니다.'),
        h('div', { class: 'row' }, h('label', {}, '이름', dq), h('button', { class: 'secondary', onclick: () => dirSearch().catch(fail) }, '주소록 검색')),
        dFound),
      h('section', { class: 'card' },
        h('h2', {}, '보낼 대상'),
        h('p', { class: 'muted' }, '전화번호는 성도주소록에 있으면 자동으로 채워지고, 없으면 직접 적어 주세요. 신규 안내는 새로 정한 헌금번호를 적으면 문구에 들어갑니다. (여기서 고친 내용은 저장되지 않습니다)'),
        titleList, list)),
    h('section', { class: 'card', style: 'margin-top:16px' },
      h('h2', {}, '문자 내용'),
      out,
      h('div', { class: 'row', style: 'margin-top:8px' }, dl, copy)));
  switchTo('old');
  draw();
}

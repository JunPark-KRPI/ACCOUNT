// 헌금 업로드 화면: 온라인 / 오프라인(현금) '일자별 개인별 헌금집계' 엑셀을 따로 올린다.
import { parseLedgerSheet, ledgerToOfferings, ledgerSummary, settlementSunday, parseBankSheet, bankToOfferings, bankCategoryFromFileName } from './core.js';

let h, won, sb, toast, fail, readSheetRows;
export function setupUpload(deps) { ({ h, won, sb, toast, fail, readSheetRows } = deps); }

const KIND = { online: '온라인', cash: '오프라인(현금)', members: '헌금번호' };
const STATUS = { new: '명단에 없는 번호', mismatch: '번호와 이름이 명단과 다름', byname: '번호 없음 → 이름으로 찾음', ambiguous: '번호 없음 · 같은 이름이 여럿 (골라 주세요)', nonumber: '번호 없음 · 명단에서 못 찾음', excluded: '헌금 아님(캐시백·이자 등)' };

export async function renderUpload(root) {
  const { data: cats, error } = await sb.from('categories').select('*').order('sort_order');
  if (error) throw error;
  const categories = cats.filter((c) => c.active !== false);
  const history = h('div', { class: 'table-wrap' });
  const refreshHistory = () => loadHistory(history).catch(fail);

  root.append(
    bankCard(categories, refreshHistory),
    uploadCard('cash', categories, refreshHistory),
    h('details', { class: 'card' },
      h('summary', {}, "온라인 '일자별 개인별 헌금집계' 엑셀로 올리기 (예전 방식)"),
      h('p', { class: 'muted' }, '이 파일은 집계 시작일(주일)에 지난주 주일 현금이 섞여 들어오는 경우가 있습니다. 위의 은행 거래내역으로 올리면 이 문제가 없습니다. 같은 주를 두 방식으로 모두 올리면 이중으로 잡힙니다.'),
      uploadCard('online', categories, refreshHistory)),
    h('section', { class: 'card' },
      h('h2', {}, '최근 업로드'),
      h('p', { class: 'muted' }, '잘못 올린 파일은 "업로드 취소"로 그 파일에서 들어간 내역만 지울 수 있습니다.'),
      history));
  refreshHistory();
}

function uploadCard(channel, categories, onSaved) {
  const file = h('input', { type: 'file', accept: '.xlsx,.xls', id: `up-${channel}` });
  const out = h('div');
  file.addEventListener('change', () => preview().catch((e) => { out.replaceChildren(h('p', { class: 'error' }, e.message)); }));

  async function preview() {
    out.replaceChildren(h('p', { class: 'muted' }, '파일을 읽는 중...'));
    const f = file.files[0];
    if (!f) return out.replaceChildren();
    const parsed = parseLedgerSheet(await readSheetRows(f), categories);
    const sum = ledgerSummary(parsed, categories);
    const week = h('input', { type: 'date', value: parsed.periodEnd ? settlementSunday(parsed.periodEnd) : '' });

    const { rows, outOfPeriod } = ledgerToOfferings(parsed, { categories, channel, weekDate: week.value });
    const notes = [];
    if (!parsed.periodStart) notes.push(h('li', {}, '집계 기간 줄을 찾지 못해 날짜로 거르지 않습니다.'));
    if (outOfPeriod.length) notes.push(h('li', {}, `집계 기간 밖 ${outOfPeriod.length}줄은 제외합니다.`));
    for (const u of parsed.unknown) notes.push(h('li', {}, `'${u}' 열은 어느 항목인지 정해지지 않아 읽지 않습니다. 금액이 있으면 저장이 막힙니다. (헌금 항목 탭의 별칭에 추가하면 읽습니다)`));
    const errs = parsed.errors.slice(0, 10).map((e) => h('li', { class: 'error' }, `${e.line}번째 줄: ${e.message}`));

    const save = h('button', { disabled: parsed.errors.length > 0 || rows.length === 0 }, `저장 (${rows.length}건)`);
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        const res = await saveLedger({ channel, fileName: f.name, parsed, categories, weekDate: week.value });
        out.replaceChildren(h('p', {}, `저장했습니다. 새로 들어간 내역 ${res.inserted}건` +
          (res.duplicate ? `, 이미 있던 내역 ${res.duplicate}건은 건너뛰었습니다.` : '.')));
        file.value = '';
        toast(`${KIND[channel]} 업로드 완료`);
        onSaved();
      } catch (e) { save.disabled = false; fail(e); }
    });

    out.replaceChildren(...[
      h('p', {}, `집계 기간: ${parsed.periodStart ?? '?'} ~ ${parsed.periodEnd ?? '?'} · 헌금 ${sum.people}줄`),
      h('label', {}, '집계 주일 (이 주의 정산에 들어갑니다)', week),
      h('div', { class: 'table-wrap compact' }, h('table', {},
        h('tr', {}, h('th', {}, '항목'), h('th', {}, '인원'), h('th', {}, '금액')),
        sum.lines.filter((l) => l.amount).map((l) => h('tr', {}, h('td', {}, l.name), h('td', { class: 'num' }, `${l.count}명`), h('td', { class: 'num' }, won(l.amount)))),
        h('tr', { class: 'sum' }, h('th', {}, '합계'), h('td', { class: 'num' }, `${sum.people}줄`), h('td', { class: 'num' }, won(sum.total))))),
      notes.length ? h('ul', { class: 'muted' }, notes) : null,
      errs.length ? h('ul', {}, errs, parsed.errors.length > 10 ? h('li', { class: 'error' }, `외 ${parsed.errors.length - 10}건`) : null) : null,
      h('div', { class: 'row', style: 'margin-top:8px' }, save),
    ].filter(Boolean));
  }

  return h('section', { class: 'card' },
    h('h2', {}, `${KIND[channel]} 헌금내역`),
    h('p', { class: 'muted' }, "헌금 프로그램의 '일자별 개인별 헌금집계' 엑셀을 그대로 올립니다. 저장 전에 합계를 먼저 보여 드립니다."),
    h('label', {}, '파일 (.xlsx)', file),
    out);
}

async function saveLedger({ channel, fileName, parsed, categories, weekDate }) {
  if (!weekDate) throw new Error('집계 주일을 정해 주세요.');
  const { rows, outOfPeriod } = ledgerToOfferings(parsed, { categories, channel, weekDate });
  return saveRows({ kind: channel, fileName, periodStart: parsed.periodStart, periodEnd: parsed.periodEnd, rows, skippedOut: outOfPeriod.length });
}

async function saveRows({ kind, fileName, periodStart, periodEnd, rows, skippedOut = 0 }) {
  const { data: up, error: e1 } = await sb.from('uploads').insert({
    kind, file_name: fileName, period_start: periodStart, period_end: periodEnd,
    row_count: rows.length, skipped_out_of_period: skippedOut,
  }).select('id').single();
  if (e1) throw e1;

  // 헌금번호 명단에 없는 번호는 이름과 함께 추가 (있는 번호는 건드리지 않음)
  const people = new Map();
  for (const r of rows) if (r.offering_no != null && !people.has(r.offering_no)) people.set(r.offering_no, r.donor_name);
  const members = [...people].map(([offering_no, name]) => ({ offering_no, name: name || `${offering_no}번` }));
  for (let i = 0; i < members.length; i += 500) {
    const { error } = await sb.from('members').upsert(members.slice(i, i + 500), { onConflict: 'offering_no', ignoreDuplicates: true });
    if (error) throw error;
  }

  let inserted = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500).map((r) => ({ ...r, upload_id: up.id }));
    const { data, error } = await sb.from('offerings').upsert(batch, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id');
    if (error) throw error;
    inserted += data.length;
  }
  const duplicate = rows.length - inserted;
  await sb.from('uploads').update({ row_count: inserted, skipped_duplicate: duplicate }).eq('id', up.id);
  return { inserted, duplicate };
}

async function fetchMembers() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('members').select('offering_no,name,zone,affiliation').range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out.filter((m) => m.offering_no != null);
  }
}

// ---------- 은행 거래내역: 항목별 통장 파일 여러 개를 한 번에 ----------
function bankCard(categories, onSaved) {
  const file = h('input', { type: 'file', accept: '.xls,.xlsx', multiple: true, id: 'up-bank' });
  const out = h('div');
  let members = null;
  file.addEventListener('change', () => load().catch((e) => out.replaceChildren(h('p', { class: 'error' }, e.message))));

  async function load() {
    const list = [...file.files];
    if (!list.length) return out.replaceChildren();
    out.replaceChildren(h('p', { class: 'muted' }, `파일 ${list.length}개를 읽는 중...`));
    members = members || await fetchMembers();
    const files = [];
    for (const f of list) {
      try {
        const parsed = parseBankSheet(await readSheetRows(f));
        files.push({ name: f.name, parsed, category: bankCategoryFromFileName(f.name, categories), error: parsed.errors[0] ? `${parsed.errors[0].line}번째 줄: ${parsed.errors[0].message}` : null });
      } catch (e) { files.push({ name: f.name, notBank: true, error: e.message }); }
    }
    const skippedFiles = files.filter((x) => x.notBank);
    files.splice(0, files.length, ...files.filter((x) => !x.notBank));
    if (!files.length) return out.replaceChildren(h('p', { class: 'error' }, '고른 파일 중에 은행 입출금거래내역 파일이 없습니다. (' + skippedFiles.map((x) => x.name).join(', ') + ')'));
    const ends = files.map((x) => x.parsed?.periodEnd).filter(Boolean).sort();
    const week = h('input', { type: 'date', value: ends.length ? settlementSunday(ends[ends.length - 1]) : '' });
    const include = new Map(); // `${파일}#${줄}` → 넣을지
    const pick = new Map();    // `${파일}#${줄}` → 동명이인 중 고른 헌금번호
    const view = h('div');
    week.addEventListener('change', () => draw().catch(fail));

    async function draw() {
      let total = 0, count = 0;
      const results = files.map((x) => {
        if (x.error || !x.category) return { x, rows: [], items: [], skipped: null };
        const mine = (m) => new Map([...m].filter(([k]) => k.startsWith(x.name + '#')).map(([k, v]) => [Number(k.split('#').pop()), v]));
        const r = bankToOfferings(x.parsed, { category: x.category, weekDate: week.value, members, include: mine(include), pick: mine(pick) });
        total += r.rows.reduce((a, b) => a + b.amount, 0); count += r.rows.length;
        return { x, ...r };
      });
      const periods = [...new Set(files.filter((x) => x.parsed).map((x) => `${x.parsed.periodStart} ~ ${x.parsed.periodEnd}`))];
      const blocked = files.some((x) => x.error || !x.category);

      const fileRows = results.map(({ x, rows, skipped }) => {
        const sel = h('select', { style: 'min-width:170px' }, h('option', { value: '' }, '항목 선택'), categories.map((c) => h('option', { value: String(c.id) }, c.name)));
        sel.value = x.category ? String(x.category.id) : '';
        sel.addEventListener('change', () => { x.category = categories.find((c) => String(c.id) === sel.value) || null; draw().catch(fail); });
        const cnt = skipped ? skipped.counter.reduce((a, b) => a + b.deposit, 0) : 0;
        return h('tr', {},
          h('td', {}, x.name),
          h('td', {}, x.error ? h('span', { class: 'error' }, x.error) : sel),
          h('td', { style: 'white-space:nowrap' }, x.parsed ? `${x.parsed.periodStart ?? '?'} ~ ${x.parsed.periodEnd ?? '?'}` : '-'),
          h('td', { class: 'num' }, `${rows.length}건`),
          h('td', { class: 'num' }, won(rows.reduce((a, b) => a + b.amount, 0))),
          h('td', { class: 'num muted' }, skipped ? `${skipped.counter.length}건 ${won(cnt)}` : '-'));
      });

      const review = [];
      for (const { x, items } of results) for (const it of items) {
        if (it.status === 'ok') continue;
        const key = `${x.name}#${it.line}`;
        const cb = h('input', { type: 'checkbox', checked: it.included, style: 'width:auto' });
        cb.addEventListener('change', () => { include.set(key, cb.checked); draw().catch(fail); });
        review.push(h('tr', {},
          h('td', {}, cb), h('td', {}, x.category?.name || x.name), h('td', { style: 'white-space:nowrap' }, it.date),
          h('td', {}, it.memo), h('td', { class: 'num' }, won(it.amount)),
          h('td', {}, it.candidates ? candidatePicker(it, key) : it.no != null ? `${it.no}번 ${it.name}` : '-'),
          h('td', { class: it.status === 'nonumber' || it.status === 'mismatch' ? 'bad' : '' }, STATUS[it.status])));
      }

      function candidatePicker(it, key) {
        const sel = h('select', { style: 'min-width:160px' }, h('option', { value: '' }, '번호 없이 저장'),
          it.candidates.map((m) => h('option', { value: String(m.offering_no) }, `${m.offering_no}번 ${m.name}` + ([m.zone && `구역 ${m.zone}`, m.affiliation].filter(Boolean).length ? ` (${[m.zone && `구역 ${m.zone}`, m.affiliation].filter(Boolean).join(', ')})` : ''))));
        sel.value = it.no != null ? String(it.no) : '';
        sel.addEventListener('change', () => { if (sel.value) pick.set(key, Number(sel.value)); else pick.delete(key); draw().catch(fail); });
        return sel;
      }

      const { data: prior } = await sb.from('offerings').select('id').eq('week_date', week.value).eq('channel', 'online').limit(1);
      const why = [
        ...files.filter((x) => x.error).map((x) => `${x.name}: ${x.error}`),
        ...files.filter((x) => !x.error && !x.category).map((x) => `${x.name}: 어느 항목 통장인지 정해 주세요 (표의 '항목' 칸).`),
        !week.value ? '집계 주일을 정해 주세요.' : null,
        !count && !blocked ? '저장할 온라인 입금이 없습니다.' : null,
      ].filter(Boolean);
      const save = h('button', { disabled: why.length > 0 }, `저장 (${count}건, ${won(total)})`);
      save.addEventListener('click', async () => {
        save.disabled = true;
        try {
          const rows = results.flatMap((r) => r.rows).map((r) => ({ ...r, week_date: week.value }));
          const label = files.length === 1 ? files[0].name : `은행 ${files.length}개: ${files.map((x) => x.name.replace(/\.[^.]+$/, '')).join(', ')}`;
          const ps = files.map((x) => x.parsed?.periodStart).filter(Boolean).sort();
          const res = await saveRows({ kind: 'online', fileName: label.slice(0, 200), periodStart: ps[0] ?? null, periodEnd: ends[ends.length - 1] ?? null, rows });
          out.replaceChildren(h('p', {}, `저장했습니다. 새로 들어간 내역 ${res.inserted}건` + (res.duplicate ? `, 이미 있던 내역 ${res.duplicate}건은 건너뛰었습니다.` : '.')));
          file.value = '';
          toast('은행 거래내역 업로드 완료');
          onSaved();
        } catch (e) { save.disabled = false; fail(e); }
      });

      view.replaceChildren(...[
        periods.length > 1 ? h('p', { class: 'error' }, `파일마다 조회기간이 다릅니다: ${periods.join(' / ')}`) : null,
        h('div', { class: 'table-wrap compact' }, h('table', {},
          h('tr', {}, ['파일', '항목', '조회기간', '온라인', '금액', '창구(제외)'].map((t) => h('th', {}, t))),
          fileRows,
          h('tr', { class: 'sum' }, h('th', { colspan: '3' }, '합계'), h('td', { class: 'num' }, `${count}건`), h('td', { class: 'num' }, won(total)), h('td', {})))),
        (() => {
          const op = results.flatMap((r) => r.skipped?.outOfPeriod || []);
          return op.length ? h('p', { class: 'error' }, `조회기간 밖이라 뺀 입금 ${op.length}건 ${won(op.reduce((a, b) => a + b.deposit, 0))} (날짜: ${[...new Set(op.map((x) => x.date))].join(', ')})`) : null;
        })(),
        prior?.length ? h('p', { class: 'error' }, '이 주일에는 이미 온라인 내역이 저장돼 있습니다. 같은 내역을 다른 파일(온라인 집계 엑셀 등)로 올린 적이 있다면 이중으로 잡히니, 아래 "최근 업로드"에서 먼저 취소하세요. 같은 은행 파일을 다시 올리는 것은 자동으로 건너뜁니다.') : null,
        review.length ? h('div', {},
          h('h3', { style: 'margin:12px 0 4px;font-size:15px' }, `확인할 입금 ${review.length}건`),
          h('p', { class: 'muted' }, '체크된 줄만 저장합니다. 번호가 없는 입금자는 안내문자 탭의 "헌금번호 미기재 입금자"로 불러올 수 있습니다.'),
          h('div', { class: 'table-wrap compact' }, h('table', {},
            h('tr', {}, ['넣기', '항목', '일자', '입금자명', '금액', '헌금번호', '확인'].map((t) => h('th', {}, t))), review))) : null,
        h('div', { class: 'row', style: 'margin-top:8px' }, save),
        why.length ? h('ul', { class: 'error' }, why.map((w) => h('li', {}, w))) : null,
      ].filter(Boolean));
    }
    out.replaceChildren(
      skippedFiles.length ? h('p', { class: 'muted' }, `은행 거래내역이 아니라서 뺀 파일: ${skippedFiles.map((x) => x.name).join(', ')}`) : '',h('label', {}, '집계 주일 (이 주의 정산에 들어갑니다)', week), view);
    await draw();
  }

  return h('section', { class: 'card' },
    h('h2', {}, '온라인 헌금 (은행 거래내역)'),
    h('p', { class: 'muted' }, "항목별 통장의 '입출금거래내역' 엑셀(건축, 십일조, 주일 ...)을 여러 개 한꺼번에 고르세요. 파일 이름으로 항목을 정하고, 거래종류가 '창구'인 입금(주일 현금)과 출금은 빼고 온라인 입금만 저장합니다."),
    h('label', {}, '파일 (.xls, 여러 개 선택 가능)', file),
    out);
}

async function loadHistory(box) {
  const { data, error } = await sb.from('uploads').select('*').in('kind', ['online', 'cash', 'members']).order('uploaded_at', { ascending: false }).limit(10);
  if (error) throw error;
  if (!data.length) return box.replaceChildren(h('p', { class: 'muted' }, '아직 올린 파일이 없습니다.'));
  box.replaceChildren(h('table', {},
    h('tr', {}, ['구분', '파일', '집계 기간', '저장', '올린 시각', ''].map((t) => h('th', {}, t))),
    data.map((u) => {
      const btn = h('button', { class: 'small secondary' }, '업로드 취소');
      let armed = false;
      btn.addEventListener('click', async () => {
        if (!armed) { armed = true; btn.textContent = '정말 지울까요?'; btn.classList.remove('secondary'); return; }
        btn.disabled = true;
        const { error: e1 } = await sb.from('offerings').delete().eq('upload_id', u.id);
        if (e1) return fail(e1);
        const { error: e2 } = await sb.from('uploads').delete().eq('id', u.id);
        if (e2) return fail(e2);
        toast('업로드를 취소했습니다');
        loadHistory(box).catch(fail);
      });
      return h('tr', {},
        h('td', {}, KIND[u.kind]), h('td', {}, u.file_name || '-'),
        h('td', {}, `${u.period_start ?? ''} ~ ${u.period_end ?? ''}`),
        h('td', { class: 'num' }, `${u.row_count ?? 0}건`),
        h('td', {}, new Date(u.uploaded_at).toLocaleString('ko-KR')),
        h('td', {}, u.kind === 'members' ? '' : btn));
    })));
}

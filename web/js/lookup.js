// 헌금번호 조회: 이름 또는 번호로 찾고, 고르면 그 성도의 정보와 헌금내역을 보여 준다 (요구 8)
let h, won, sb, fail, toast, can, logAccess;
export function setupLookup(deps) { ({ h, won, sb, fail, toast, can, logAccess } = deps); }

const CH = { online: '온라인', cash: '현금' };

export async function renderLookup(root) {
  const { data: cats, error } = await sb.from('categories').select('id,name,sort_order').order('sort_order');
  if (error) throw error;
  const catName = new Map(cats.map((c) => [c.id, c.name]));

  const q = h('input', { type: 'search', id: 'lookup-q', placeholder: '이름 일부 또는 헌금번호' });
  const list = h('div', { class: 'table-wrap' });
  const detail = h('div');

  const search = async () => {
    const term = q.value.trim();
    detail.replaceChildren();
    if (!term) return list.replaceChildren();
    let query = sb.from('members').select('*');
    query = /^\d+$/.test(term) ? query.eq('offering_no', Number(term)) : query.ilike('name', `%${term}%`);
    const { data, error: e } = await query.order('offering_no').limit(100);
    if (e) return fail(e);
    if (!data.length) return list.replaceChildren(h('p', { class: 'muted' }, '검색 결과가 없습니다.'));
    list.replaceChildren(h('table', { class: 'pick' },
      h('tr', {}, ['헌금번호', '이름', '구역', '소속', '전화번호'].map((t) => h('th', {}, t))),
      data.map((m) => {
        const tr = h('tr', { tabindex: '0' },
          h('td', { class: 'num' }, m.offering_no ?? '-'), h('td', {}, m.name),
          h('td', {}, m.zone || '-'), h('td', {}, m.affiliation || '-'), h('td', {}, m.phone || '-'));
        const pick = () => {
          list.querySelectorAll('tr.on').forEach((x) => x.classList.remove('on'));
          tr.classList.add('on');
          showDetail(m).catch(fail);
        };
        tr.addEventListener('click', pick);
        tr.addEventListener('keydown', (ev) => ev.key === 'Enter' && pick());
        return tr;
      })));
    if (data.length === 1) list.querySelector('tr[tabindex]').click();
  };
  q.addEventListener('keydown', (e) => e.key === 'Enter' && search());

  async function showDetail(m) {
    if (!can('admin', 'clerk')) {
      return detail.replaceChildren(h('section', { class: 'card', style: 'margin-top:16px' },
        h('h2', {}, `${m.offering_no ?? '-'}번 ${m.name}`),
        h('p', { class: 'muted' }, [m.zone && `구역 ${m.zone}`, m.affiliation].filter(Boolean).join(' · ') || ''),
        h('p', { class: 'muted' }, '성도별 헌금 내역은 관리자·집계부만 볼 수 있습니다.')));
    }
    detail.replaceChildren(h('p', { class: 'muted' }, '헌금내역을 불러오는 중...'));
    logAccess('헌금번호 조회', `${m.offering_no ?? '번호 없음'}번 ${m.name} 헌금내역`);
    if (m.offering_no == null) return detail.replaceChildren(h('p', { class: 'muted' }, '헌금번호가 없어 내역을 찾을 수 없습니다.'));
    const year = new Date().getFullYear();
    const { data: rows, error: e } = await sb.from('offerings')
      .select('tx_date,week_date,channel,category_id,amount')
      .eq('offering_no', m.offering_no).order('tx_date', { ascending: false }).limit(1000);
    if (e) throw e;
    const thisYear = rows.filter((r) => String(r.tx_date || r.week_date).startsWith(String(year)));
    const byCat = new Map();
    for (const r of thisYear) byCat.set(r.category_id, (byCat.get(r.category_id) || 0) + r.amount);
    const total = thisYear.reduce((a, r) => a + r.amount, 0);

    detail.replaceChildren(h('section', { class: 'card', style: 'margin-top:16px' },
      h('div', { class: 'title-row' },
        h('h2', {}, `${m.offering_no}번 ${m.name}`),
        h('span', { class: 'muted' }, [m.zone && `구역 ${m.zone}`, m.affiliation].filter(Boolean).join(' · '))),
      h('p', { class: 'big' }, won(total), h('span', { class: 'muted' }, ` ${year}년 합계`)),
      byCat.size ? h('div', { class: 'table-wrap compact' }, h('table', {},
        h('tr', {}, h('th', {}, '항목'), h('th', {}, `${year}년 합계`)),
        cats.filter((c) => byCat.has(c.id)).map((c) => h('tr', {}, h('td', {}, c.name), h('td', { class: 'num' }, won(byCat.get(c.id))))))) : null,
      h('h2', { style: 'margin-top:16px' }, '헌금내역'),
      rows.length ? h('div', { class: 'table-wrap compact' }, h('table', {},
        h('tr', {}, ['일자', '구분', '항목', '금액'].map((t) => h('th', {}, t))),
        rows.map((r) => h('tr', {},
          h('td', {}, r.tx_date || r.week_date), h('td', {}, CH[r.channel] || r.channel),
          h('td', {}, catName.get(r.category_id) || '-'), h('td', { class: 'num' }, won(r.amount))))))
        : h('p', { class: 'muted' }, '저장된 헌금내역이 없습니다.'),
      rows.length >= 1000 ? h('p', { class: 'muted' }, '최근 1,000건까지만 보여 줍니다.') : null));
  }

  // ---------- 새 헌금번호 등록 (헌금번호, 이름, 구역, 소속) ----------
  let addCard = null;
  if (can('admin', 'clerk')) {
    const f = {
      no: h('input', { type: 'number', min: '1', step: '1', id: 'new-no', inputmode: 'numeric', required: true }),
      name: h('input', { type: 'text', id: 'new-name', required: true }),
      zone: h('input', { type: 'text', id: 'new-zone' }),
      aff: h('input', { type: 'text', id: 'new-aff', list: 'aff-list' }),
    };
    const { data: affs } = await sb.from('members').select('affiliation').limit(5000);
    const affList = h('datalist', { id: 'aff-list' },
      [...new Set((affs || []).map((a) => a.affiliation).filter(Boolean))].sort().map((a) => h('option', { value: a })));
    const msg = h('p', { class: 'muted' });
    const nextNo = h('button', { type: 'button', class: 'small secondary' }, '빈 번호 찾기');
    nextNo.addEventListener('click', async () => {
      const { data, error: e } = await sb.from('members').select('offering_no').order('offering_no').limit(5000);
      if (e) return fail(e);
      const used = new Set(data.map((d) => d.offering_no));
      let n = 1; while (used.has(n)) n++;
      f.no.value = String(n); f.name.focus();
    });
    const form = h('form', { class: 'row', id: 'new-member' },
      h('label', {}, '헌금번호 *', f.no), h('label', {}, '이름 *', f.name),
      h('label', {}, '구역', f.zone), h('label', {}, '소속', f.aff),
      h('button', { type: 'submit' }, '등록'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const no = Number(f.no.value), name = f.name.value.trim();
      if (!Number.isInteger(no) || no < 1 || !name) { msg.textContent = '헌금번호와 이름은 꼭 넣어야 합니다.'; return; }
      const { data: ex, error: e1 } = await sb.from('members').select('offering_no,name').eq('offering_no', no).limit(1);
      if (e1) return fail(e1);
      if (ex.length) { msg.textContent = `${no}번은 이미 ${ex[0].name} 님에게 배정돼 있습니다. 다른 번호를 넣어 주세요.`; return; }
      const { error: e2 } = await sb.from('members').insert({
        offering_no: no, name, zone: f.zone.value.trim() || null, affiliation: f.aff.value.trim() || null,
      });
      if (e2) return fail(e2);
      msg.textContent = `${no}번 ${name} 님을 등록했습니다.`;
      toast('등록했습니다');
      form.reset();
      q.value = String(no); search().catch(fail);
    });
    addCard = h('section', { class: 'card' },
      h('div', { class: 'title-row' }, h('h2', {}, '새 헌금번호 등록'), nextNo),
      form, affList, msg);
  }

  const pdfNo = h('button', { class: 'secondary', onclick: () => exportPdf('no').catch(fail) }, 'PDF · 헌금번호순');
  const pdfName = h('button', { class: 'secondary', onclick: () => exportPdf('name').catch(fail) }, 'PDF · 이름순');
  async function exportPdf(order) {
    const btn = order === 'no' ? pdfNo : pdfName;
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = 'PDF 만드는 중...';
    try {
      const all = [];
      for (let from = 0; ; from += 1000) {
        const { data, error: e } = await sb.from('members').select('offering_no,name,zone,affiliation').order('offering_no').range(from, from + 999);
        if (e) throw e;
        all.push(...data);
        if (data.length < 1000) break;
      }
      const rows = all.filter((m) => m.offering_no >= 1 && m.offering_no <= 999); // 1~3자리 번호만 (5자리 코드 제외)
      if (order === 'name') rows.sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.offering_no - b.offering_no);
      if (!rows.length) return toast('1~3자리 헌금번호가 없습니다.');
      await membersPdf(rows, order);
      logAccess('헌금번호 조회', `헌금번호 명단 PDF (${order === 'no' ? '번호순' : '이름순'}, ${rows.length}명)`);
    } finally { btn.disabled = false; btn.textContent = label; }
  }

  root.append(addCard || '', h('section', { class: 'card' },
    h('div', { class: 'title-row' }, h('h2', {}, '헌금번호 조회'), h('span', { class: 'row', style: 'margin-left:auto' }, pdfNo, pdfName)),
    h('div', { class: 'row' }, h('label', {}, '이름 또는 헌금번호', q), h('button', { onclick: () => search().catch(fail) }, '조회')),
    h('p', { class: 'muted' }, can('admin', 'clerk') ? '목록에서 성도를 누르면 헌금내역이 아래에 나옵니다.' : '헌금번호와 이름을 찾을 수 있습니다. 헌금 내역은 관리자·집계부만 볼 수 있습니다.'),
    list),
  detail);
}

// ---------- 헌금번호 명단 PDF ----------
// 한글 글꼴을 PDF 에 넣기 어렵기 때문에, 화면에 A4 크기 페이지를 그린 뒤 그림으로 PDF 를 만든다 (html2pdf)
function loadHtml2pdf() {
  if (window.html2pdf) return Promise.resolve(window.html2pdf);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
    s.onload = () => res(window.html2pdf);
    s.onerror = () => rej(new Error('PDF 도구를 불러오지 못했습니다. 인터넷 연결을 확인하세요.'));
    document.head.append(s);
  });
}

const PER_COL = 42; // 한 단에 들어가는 줄 수 (A4 세로, 2단)
async function membersPdf(rows, order) {
  const html2pdf = await loadHtml2pdf();
  const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const title = `헌금번호 명단 (${order === 'no' ? '헌금번호순' : '이름순'})`;
  const pages = [];
  for (let i = 0; i < rows.length; i += PER_COL * 2) pages.push(rows.slice(i, i + PER_COL * 2));
  const col = (list) => h('table', { class: 'pdf-col' },
    h('tr', {}, ['번호', '이름', '구역', '소속'].map((t) => h('th', {}, t))),
    list.map((m) => h('tr', {}, h('td', { class: 'n' }, m.offering_no), h('td', {}, m.name), h('td', { class: 'c' }, m.zone || ''), h('td', {}, m.affiliation || ''))));
  const box = h('div', { class: 'pdf-root' },
    pages.map((pg, i) => h('div', { class: 'pdf-page' },
      h('div', { class: 'pdf-head' }, h('b', {}, title), h('span', {}, `${stamp} · ${rows.length}명 · ${i + 1}/${pages.length}쪽`)),
      h('div', { class: 'pdf-cols' }, col(pg.slice(0, PER_COL)), pg.length > PER_COL ? col(pg.slice(PER_COL)) : h('div')))));
  const hold = h('div', { class: 'pdf-hold' }, box); // 화면 밖 보관용 (html2pdf 는 box 를 복사해 그린다)
  document.body.append(hold);
  try {
    await html2pdf().set({
      margin: 0,
      filename: `헌금번호명단_${order === 'no' ? '번호순' : '이름순'}_${stamp}.pdf`,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css'] },
    }).from(box).save();
  } finally { hold.remove(); }
}

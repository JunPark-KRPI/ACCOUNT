// 헌금번호 조회: 이름 또는 번호로 찾고, 고르면 그 성도의 정보와 헌금내역을 보여 준다 (요구 8)
let h, won, sb, fail;
export function setupLookup(deps) { ({ h, won, sb, fail } = deps); }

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
    detail.replaceChildren(h('p', { class: 'muted' }, '헌금내역을 불러오는 중...'));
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

  root.append(h('section', { class: 'card' },
    h('h2', {}, '헌금번호 조회'),
    h('div', { class: 'row' }, h('label', {}, '이름 또는 헌금번호', q), h('button', { onclick: () => search().catch(fail) }, '조회')),
    h('p', { class: 'muted' }, '목록에서 성도를 누르면 헌금내역이 아래에 나옵니다.'),
    list),
  detail);
}

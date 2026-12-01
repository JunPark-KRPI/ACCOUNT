// =====================================================================
// 헌금 집계 핵심 계산 로직 (브라우저·Node 공용, 외부 의존성 없음)
// DB에서 읽은 행을 받아 보고서 숫자를 만든다. 화면 코드와 분리해 테스트한다.
// =====================================================================

const sum = (arr) => arr.reduce((a, b) => a + b, 0);

/** 'YYYY-MM-DD' 의 연도 */
export const yearOf = (d) => Number(String(d).slice(0, 4));

/** 헌금자 식별 키: 성도ID > 헌금번호 > 이름 (참여인원 계산용) */
export function donorKey(o) {
  if (o.member_id != null) return 'm' + o.member_id;
  if (o.offering_no != null) return 'n' + o.offering_no;
  if (o.donor_name) return 'x' + String(o.donor_name).trim();
  return null; // 무명: 인원에 포함하지 않음
}

/**
 * 참여인원 = (성도, 헌금일자) 조합의 개수
 * - 같은 날 여러 항목·온라인+현금으로 내도 1
 * - 같은 주라도 다른 날 또 내면 그날 몫으로 1 추가
 * 헌금일자(tx_date)가 없으면 집계 주일(week_date)을 쓴다.
 */
export function participantCount(rows) {
  const s = new Set();
  for (const r of rows) {
    const k = donorKey(r);
    if (k) s.add(k + '@' + (r.tx_date || r.week_date));
  }
  return s.size;
}

/**
 * 주별헌금내역
 * @param {Array} categories  [{id, code, name, grp, sort_order, active}]
 * @param {Array} offerings   [{week_date, channel:'online'|'cash', category_id, amount, ...}]
 * @param {string} weekDate   'YYYY-MM-DD'
 */
export function weeklyReport(categories, offerings, weekDate) {
  const week = offerings.filter((o) => o.week_date === weekDate);
  const cats = [...categories].filter((c) => c.active !== false).sort((a, b) => a.sort_order - b.sort_order);
  const line = (c) => {
    const rows = week.filter((o) => o.category_id === c.id);
    const online = sum(rows.filter((o) => o.channel === 'online').map((o) => o.amount));
    const cash = sum(rows.filter((o) => o.channel === 'cash').map((o) => o.amount));
    return { id: c.id, code: c.code, name: c.name, grp: c.grp, online, cash, total: online + cash };
  };
  const general = cats.filter((c) => c.grp === 'general').map(line);
  const other = cats.filter((c) => c.grp !== 'general').map(line);
  const tot = (ls) => ({
    online: sum(ls.map((l) => l.online)),
    cash: sum(ls.map((l) => l.cash)),
    total: sum(ls.map((l) => l.total)),
  });
  return {
    weekDate,
    general,
    generalTotal: tot(general),
    other,
    grandTotal: tot([...general, ...other]),
  };
}

/**
 * 연도별 합계 = (기초값 yearly_totals) + (해당 연도 상세 헌금, asOf 이하, 기초값의 through_date 이후)
 * categoryId 가 null 이면 전체 헌금
 */
export function yearTotal({ offerings, yearlyTotals, categoryId, year, asOf }) {
  const carry = yearlyTotals.find(
    (y) => (y.category_id ?? null) === (categoryId ?? null) && y.year === year
  );
  // 기초값(through_date 까지의 합계)이 있으면 그 날짜 이후에 올린 내역만 더한다 → 같은 기간을 다시 올려도 이중으로 잡히지 않음
  const after = carry?.through_date ?? null;
  const rows = offerings.filter(
    (o) =>
      yearOf(o.week_date) === year &&
      o.week_date <= asOf &&
      (after == null || o.week_date > after) &&
      (categoryId == null || o.category_id === categoryId)
  );
  const dOnline = sum(rows.filter((o) => o.channel === 'online').map((o) => o.amount));
  const dCash = sum(rows.filter((o) => o.channel === 'cash').map((o) => o.amount));
  // 이월 합계에 은행/직접 구분이 없으면(null) 구분 칸은 '-' 로 표시
  const splitKnown = !carry || (carry.online_amount != null && carry.cash_amount != null);
  const online = splitKnown ? (carry?.online_amount ?? 0) + dOnline : null;
  const cash = splitKnown ? (carry?.cash_amount ?? 0) + dCash : null;
  const total = (carry?.total_amount ?? 0) + dOnline + dCash;
  return { year, total, online, cash };
}

function blockFor({ offerings, weekDetail, yearlyTotals, categoryId, weekDate, years }) {
  const week = offerings.filter(
    (o) => o.week_date === weekDate && (categoryId == null || o.category_id === categoryId)
  );
  const weekOnline = sum(week.filter((o) => o.channel === 'online').map((o) => o.amount));
  const weekCash = sum(week.filter((o) => o.channel === 'cash').map((o) => o.amount));
  const byYear = years.map((year) =>
    yearTotal({ offerings, yearlyTotals, categoryId, year, asOf: weekDate })
  );
  const cumulative = {
    total: sum(byYear.map((y) => y.total)),
    online: byYear.every((y) => y.online != null) ? sum(byYear.map((y) => y.online)) : null,
    cash: byYear.every((y) => y.cash != null) ? sum(byYear.map((y) => y.cash)) : null,
  };
  return {
    week: { online: weekOnline, cash: weekCash, total: weekOnline + weekCash },
    // 합계는 주별 합계 행으로도 계산되지만, 참여인원은 성도별 상세 행이 있어야 한다
    participants: participantCount(
      (weekDetail || week).filter((o) => o.week_date === weekDate && (categoryId == null || o.category_id === categoryId))
    ),
    byYear: [...byYear].sort((a, b) => b.year - a.year), // 보고서는 최근 연도가 위
    cumulative,
  };
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * 건축헌금내역 (건축 / 전체 헌금 / 수양관 3블록)
 * @param opts.offerings  상세 행 또는 (week_date, category_id, channel, amount) 주별 합계 행
 * @param opts.weekDetail 해당 주 성도별 상세 행 (참여인원용, offerings 가 합계 행일 때 필요)
 * @param opts.buildingId, opts.retreatId : 항목 id
 * @param opts.campaigns [{category_id, pledge_amount, goal_amount, start_year}]
 */
export function buildingReport({ offerings, weekDetail, yearlyTotals, campaigns, buildingId, retreatId, weekDate }) {
  const thisYear = yearOf(weekDate);
  const camp = (id) => campaigns.find((c) => c.category_id === id) || {};
  const bCamp = camp(buildingId);
  const rCamp = camp(retreatId);

  const building = blockFor({
    offerings, weekDetail, yearlyTotals, categoryId: buildingId, weekDate,
    years: range(bCamp.start_year ?? thisYear, thisYear),
  });
  const pledge = bCamp.pledge_amount ?? null;
  building.pledge = pledge;
  building.goal = bCamp.goal_amount ?? null;
  building.thisYear = building.byYear.find((y) => y.year === thisYear);
  building.remaining = pledge != null ? pledge - building.cumulative.total : null;
  building.progress = pledge ? building.cumulative.total / pledge : null;

  const total = blockFor({
    offerings, weekDetail, yearlyTotals, categoryId: null, weekDate,
    years: range(bCamp.start_year ?? thisYear, thisYear),
  });

  const retreat = blockFor({
    offerings, weekDetail, yearlyTotals, categoryId: retreatId, weekDate,
    years: range(rCamp.start_year ?? thisYear, thisYear),
  });
  retreat.pledge = rCamp.pledge_amount ?? null;
  retreat.goal = rCamp.goal_amount ?? null;
  retreat.remaining = retreat.pledge != null ? retreat.pledge - retreat.cumulative.total : null;
  retreat.progress = retreat.pledge ? retreat.cumulative.total / retreat.pledge : null;

  return { weekDate, building, total, retreat };
}

/** 기간·항목별 합계 (요구 10) */
export function periodSummary(categories, offerings, from, to) {
  const rows = offerings.filter((o) => o.week_date >= from && o.week_date <= to);
  return categories.map((c) => {
    const r = rows.filter((o) => o.category_id === c.id);
    const online = sum(r.filter((o) => o.channel === 'online').map((o) => o.amount));
    const cash = sum(r.filter((o) => o.channel === 'cash').map((o) => o.amount));
    return { id: c.id, name: c.name, online, cash, total: online + cash };
  });
}

// ---------------------------------------------------------------------
// 업로드 처리
// ---------------------------------------------------------------------

const norm = (s) => String(s ?? '').replace(/\s+/g, '').trim();

/** 파일에 적힌 항목 이름 → 항목 (이름·별칭 공백 무시 비교) */
export function matchCategory(categories, label) {
  const n = norm(label);
  return categories.find(
    (c) => norm(c.name) === n || (c.aliases || []).some((a) => norm(a) === n)
  ) || null;
}

/** '1,234원', '₩1,234', 1234 → 1234 */
export function parseAmount(v) {
  if (typeof v === 'number') return Math.round(v);
  const s = String(v ?? '').replace(/[₩원,\s]/g, '');
  if (s === '' || s === '-') return 0;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`금액을 읽을 수 없습니다: ${v}`);
  return Math.round(n);
}

/** 엑셀 날짜/문자 → 'YYYY-MM-DD' */
export function parseDate(v) {
  if (v instanceof Date) {
    // 엑셀 라이브러리는 날짜를 PC의 현지 시각(한국 = UTC+9) 자정으로 만든다.
    // toISOString() 은 UTC 로 바꿔 하루 전 날짜가 되므로 현지 날짜를 그대로 읽는다 (초 단위 오차는 반올림).
    const t = new Date(v.getTime() + 30000);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }
  if (typeof v === 'number') {
    if (v < 20000) return null; // 0 등 날짜가 아닌 숫자 (20000 = 1954년)
    // 엑셀 일련번호 (1900 날짜 체계)
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const m = String(v ?? '').trim().match(/(\d{4})[.\-/년\s]*(\d{1,2})[.\-/월\s]*(\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

/** 헌금번호: '123번_홍길동' 같은 메모에서도 번호를 뽑는다 */
export function parseOfferingNo(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = String(v).match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

/**
 * 업로드 행 정리 (임시 서식: 일자, 구분, 헌금번호, 이름, 헌금종류, 금액, 비고)
 * - 집계 기간 밖 거래 → 제외 (요구 3: 전주 내역이 섞여 들어오는 문제)
 * - 같은 파일 안 동일 거래는 순번을 붙여 구분, 이미 저장된 거래는 dedupe_key 로 DB가 거부
 */
export function prepareOfferingRows(rawRows, { categories, members = [], weekDate, periodStart, periodEnd, defaultChannel }) {
  const accepted = [];
  const outOfPeriod = [];
  const errors = [];
  const seen = new Map();
  const byNo = new Map(members.filter((m) => m.offering_no != null).map((m) => [m.offering_no, m]));
  const byName = new Map();
  for (const m of members) {
    const k = norm(m.name);
    byName.set(k, byName.has(k) ? 'DUP' : m); // 동명이인은 이름만으로 연결하지 않음
  }

  rawRows.forEach((r, i) => {
    const line = i + 2; // 머리글 다음 줄부터
    try {
      const txDate = parseDate(r['일자']);
      if (!txDate) throw new Error('일자 없음');
      if ((periodStart && txDate < periodStart) || (periodEnd && txDate > periodEnd)) {
        outOfPeriod.push({ line, txDate });
        return;
      }
      const cat = matchCategory(categories, r['헌금종류']);
      if (!cat) throw new Error(`모르는 헌금종류: ${r['헌금종류']}`);
      const chRaw = norm(r['구분']);
      const channel = chRaw ? (/현금|직접/.test(chRaw) ? 'cash' : 'online') : defaultChannel;
      if (!channel) throw new Error('구분(온라인/현금) 없음');
      const amount = parseAmount(r['금액']);
      const name = r['이름'] ? String(r['이름']).trim() : null;
      const no = parseOfferingNo(r['헌금번호']);
      let member = no != null ? byNo.get(no) : null;
      if (!member && name) {
        const m = byName.get(norm(name));
        if (m && m !== 'DUP') member = m;
      }
      const base = [channel, txDate, no ?? '', norm(name), cat.code, amount, norm(r['비고'])].join('|');
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      accepted.push({
        week_date: weekDate,
        tx_date: txDate,
        channel,
        category_id: cat.id,
        member_id: member ? member.id : null,
        offering_no: no ?? (member ? member.offering_no : null),
        donor_name: name,
        amount,
        memo: r['비고'] ? String(r['비고']) : null,
        dedupe_key: base + '|' + n,
        number_written: no != null, // 입금자가 헌금번호를 적었는지 (안내문자 대상 판별)
      });
    } catch (e) {
      errors.push({ line, message: e.message });
    }
  });
  return { accepted, outOfPeriod, errors };
}

// ---------------------------------------------------------------------
// 헌금 프로그램 '일자별 개인별 헌금집계' 엑셀 (온라인·오프라인 공통 서식)
//  - 제목 아래 '( 2026. 11. 22. ∼ 2026. 11. 28. )' 형태의 집계 기간
//  - 머리글: 일자, 번호, 이름, 구역, [헌금 항목들...], 개인계
//  - 한 줄 = 한 사람의 하루 헌금 (항목별 금액이 옆으로 나열)
// ---------------------------------------------------------------------

const LEDGER_FIXED = ['일자', '번호', '이름', '구역', '개인계'];

/** 'YYYY-MM-DD' 에 days 일 더하기 */
export function addDays(d, days) {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** 그 날짜가 속한 집계 주일: 일요일이면 그날, 아니면 다음 일요일 */
export function settlementSunday(d) {
  const dow = new Date(d + 'T00:00:00Z').getUTCDay(); // 0 = 일
  return dow === 0 ? d : addDays(d, 7 - dow);
}

/**
 * @param rows 시트 전체를 2차원 배열로 (SheetJS sheet_to_json header:1)
 * @returns {periodStart, periodEnd, columns:[{index,label,category}], unknown:[label], records, errors}
 */
export function parseLedgerSheet(rows, categories) {
  const hi = rows.findIndex((r) => r && norm(r[0]) === '일자' && norm(r[1]) === '번호');
  if (hi < 0) throw new Error("머리글 줄(일자, 번호, 이름 ...)을 찾지 못했습니다. '헌금집계' 시트가 첫 번째 시트인지 확인하세요.");
  const head = rows[hi].map((c) => String(c ?? '').trim());

  let periodStart = null, periodEnd = null;
  for (const r of rows.slice(0, hi)) {
    const m = String((r || [])[0] ?? '').match(/(\d{4}\.\s*\d{1,2}\.\s*\d{1,2})\.?\s*[∼~\-]\s*(\d{4}\.\s*\d{1,2}\.\s*\d{1,2})/);
    if (m) { periodStart = parseDate(m[1]); periodEnd = parseDate(m[2]); break; }
  }

  const columns = [];
  const unknown = [];
  head.forEach((label, index) => {
    if (!label || LEDGER_FIXED.includes(norm(label))) return;
    const category = matchCategory(categories, label);
    if (category) columns.push({ index, label, category });
    else unknown.push({ index, label });
  });
  const col = (name) => head.findIndex((h) => norm(h) === name);
  const iDate = 0, iNo = col('번호'), iName = col('이름'), iZone = col('구역'), iSum = col('개인계');

  const records = [];
  const errors = [];
  rows.slice(hi + 1).forEach((r, k) => {
    if (!r) return;
    const date = parseDate(r[iDate]);
    if (!date) return; // 항목 코드 줄, 빈 줄, 합계 줄 등은 건너뜀
    const line = hi + k + 2;
    const amounts = {};
    let sumAll = 0;
    for (const c of columns) {
      const v = parseAmount(r[c.index]);
      if (v) amounts[c.category.code] = (amounts[c.category.code] || 0) + v;
      sumAll += v;
    }
    for (const u of unknown) {
      const v = parseAmount(r[u.index]);
      if (v) errors.push({ line, message: `'${u.label}' 열에 금액(${v})이 있지만 어느 헌금 항목인지 정해지지 않았습니다.` });
      sumAll += v;
    }
    if (iSum >= 0 && r[iSum] !== '' && r[iSum] != null && parseAmount(r[iSum]) !== sumAll) {
      errors.push({ line, message: `개인계(${parseAmount(r[iSum])})와 항목 합(${sumAll})이 다릅니다.` });
    }
    records.push({
      line, date,
      no: parseOfferingNo(r[iNo]),
      name: String(r[iName] ?? '').trim() || null,
      zone: r[iZone] === '' || r[iZone] == null ? null : String(r[iZone]).trim(),
      amounts,
    });
  });
  return { periodStart, periodEnd, columns, unknown: unknown.map((u) => u.label), records, errors };
}

/**
 * 읽은 장부 → 저장할 헌금 행 (금액이 0이 아닌 항목마다 1행)
 * 집계 기간 밖 날짜는 제외 (요구 3)
 */
export function ledgerToOfferings(parsed, { categories, channel, weekDate }) {
  const byCode = new Map(categories.map((c) => [c.code, c]));
  const rows = [];
  const outOfPeriod = [];
  const seen = new Map();
  for (const r of parsed.records) {
    if ((parsed.periodStart && r.date < parsed.periodStart) || (parsed.periodEnd && r.date > parsed.periodEnd)) {
      outOfPeriod.push(r.line);
      continue;
    }
    for (const [code, amount] of Object.entries(r.amounts)) {
      const base = [channel, r.date, r.no ?? norm(r.name), code, amount].join('|');
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      rows.push({
        week_date: weekDate,
        tx_date: r.date,
        channel,
        category_id: byCode.get(code).id,
        offering_no: r.no,
        donor_name: r.name,
        amount,
        memo: r.zone ? `구역 ${r.zone}` : null,
        number_written: r.no != null,
        dedupe_key: base + '|' + n,
      });
    }
  }
  return { rows, outOfPeriod };
}

/** 확인 화면용: 항목별 합계와 인원(금액이 있는 줄 수) */
export function ledgerSummary(parsed, categories) {
  const out = categories.map((c) => ({ code: c.code, name: c.name, amount: 0, count: 0 }));
  const by = new Map(out.map((o) => [o.code, o]));
  let people = 0;
  for (const r of parsed.records) {
    if ((parsed.periodStart && r.date < parsed.periodStart) || (parsed.periodEnd && r.date > parsed.periodEnd)) continue;
    if (Object.keys(r.amounts).length) people++;
    for (const [code, a] of Object.entries(r.amounts)) { by.get(code).amount += a; by.get(code).count++; }
  }
  return { lines: out, total: out.reduce((a, o) => a + o.amount, 0), people };
}

// ---------------------------------------------------------------------
// 헌금번호 기장파일 (필수: 헌금번호, 이름 / 선택: 구역, 소속, 성별, 전화번호)
// ---------------------------------------------------------------------
export function parseGender(v) {
  const s = String(v ?? '').trim();
  if (/^(M|남|형제)/i.test(s)) return 'M';
  if (/^(F|여|자매)/i.test(s)) return 'F';
  return null;
}

export function parseMemberSheet(rows) {
  const hi = rows.findIndex((r) => r && r.some((c) => ['헌금번호', '번호'].includes(norm(c))) && r.some((c) => norm(c) === '이름'));
  if (hi < 0) throw new Error("머리글 줄(헌금번호, 이름)을 찾지 못했습니다.");
  const head = rows[hi].map((c) => norm(c));
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const iNo = col('헌금번호', '번호'), iName = col('이름');
  const opt = { zone: col('구역'), affiliation: col('소속'), gender: col('성별'), phone: col('전화번호', '연락처', '휴대폰') };
  const present = Object.keys(opt).filter((k) => opt[k] >= 0);
  const text = (r, i) => { const v = String(r[i] ?? '').trim(); return v || null; };

  const members = [];
  const firstLine = new Map();
  const conflicts = [];
  let noNumber = 0, noName = 0;
  rows.slice(hi + 1).forEach((r, k) => {
    if (!r || r.every((c) => String(c ?? '').trim() === '')) return;
    const line = hi + k + 2;
    const no = typeof r[iNo] === 'number' ? r[iNo] : /^\s*\d+\s*$/.test(String(r[iNo] ?? '')) ? Number(r[iNo]) : null;
    const name = text(r, iName);
    if (no == null) { noNumber++; return; }
    if (!name) { noName++; return; } // 이름 없는 번호(빈 번호)는 건너뜀
    if (firstLine.has(no)) { conflicts.push({ no, lines: [firstLine.get(no), line] }); return; }
    firstLine.set(no, line);
    const m = { offering_no: no, name };
    if (present.includes('zone')) m.zone = text(r, opt.zone);
    if (present.includes('affiliation')) m.affiliation = text(r, opt.affiliation);
    if (present.includes('gender')) m.gender = parseGender(r[opt.gender]);
    if (present.includes('phone')) m.phone = text(r, opt.phone);
    members.push(m);
  });
  return { members, present, skipped: { noNumber, noName }, conflicts };
}

// ---------------------------------------------------------------------
// 헌금 정산 (현금 금종별 계수)
// ---------------------------------------------------------------------
export const DENOMINATIONS = [50000, 10000, 5000, 1000, 500, 100, 50, 10];

/** 가장 최근 주일 (오늘이 주일이면 오늘) */
export function lastSunday(d) {
  const dow = new Date(d + 'T00:00:00Z').getUTCDay();
  return addDays(d, -dow);
}

/**
 * @param counts { [categoryId]: { [denomination]: 매수 } }
 * @returns { byCat: {id: 금액}, byDenom: {denom: {qty, amount}}, totalQty, total }
 */
export function countTotals(counts, denoms = DENOMINATIONS) {
  const byCat = {};
  const byDenom = Object.fromEntries(denoms.map((d) => [d, { qty: 0, amount: 0 }]));
  let total = 0, totalQty = 0;
  for (const [cat, row] of Object.entries(counts)) {
    let a = 0;
    for (const d of denoms) {
      const q = Math.max(0, Math.floor(Number(row?.[d]) || 0));
      a += q * d;
      byDenom[d].qty += q;
      byDenom[d].amount += q * d;
      totalQty += q;
    }
    byCat[cat] = a;
    total += a;
  }
  return { byCat, byDenom, totalQty, total };
}

// ---------------------------------------------------------------------
// 안내문자 (요구 12)
// ---------------------------------------------------------------------

export function honorific(gender) {
  if (gender === 'M') return '형제님';
  if (gender === 'F') return '자매님';
  return '성도님';
}

/** 기본 안내문자. {이름} {헌금번호} {호칭} 자리에 성도 정보가 들어간다. 화면에서 고쳐 저장할 수 있다. */
export const DEFAULT_SMS_TEMPLATE = [
  '안녕하세요?',
  '헌금집계부에서 안내해 드립니다.',
  '',
  '온라인 헌금 시, "반드시(!)" 본인의 헌금번호를 함께 기재해서 입금을 부탁드립니다. 헌금번호를 기입하지 않으면 담당자가 데이터를 일일히 다 찾아야하는 번거로움이 있기 때문에 어려움이 많이 있습니다.',
  '안내를 드렸어도 잘 지켜지지 않는 부분이 있어서 양해를 부탁드립니다.',
  '',
  '예시) {헌금번호}번_{이름}',
  '',
  '{호칭}의 헌금번호는 {헌금번호}번 입니다.',
  '익월부터는 해당 헌금번호를 꼭 이름과 함께 기재해 주시길 부탁드립니다.',
].join('\n');

/** 신규 안내: 헌금번호가 아직 없던 온라인 입금자에게 새 번호를 알려 줄 때 */
export const DEFAULT_SMS_TEMPLATE_NEW = [
  '안녕하세요?',
  '헌금집계부에서 안내해 드립니다.',
  '',
  '온라인으로 헌금해 주셔서 감사합니다. {호칭}께는 아직 헌금번호가 없어 새로 헌금번호를 배정해 드렸습니다.',
  '온라인 헌금 시, "반드시(!)" 본인의 헌금번호를 함께 기재해서 입금을 부탁드립니다. 헌금번호를 기입하지 않으면 담당자가 데이터를 일일히 다 찾아야하는 번거로움이 있기 때문에 어려움이 많이 있습니다.',
  '',
  '예시) {헌금번호}번_{이름}',
  '',
  '{호칭}의 헌금번호는 {헌금번호}번 입니다.',
  '다음 헌금부터는 해당 헌금번호를 꼭 이름과 함께 기재해 주시길 부탁드립니다.',
].join('\n');

export const SMS_FIELDS = ['이름', '헌금번호', '호칭', '전화번호'];

export function smsText(member, template = DEFAULT_SMS_TEMPLATE) {
  const v = {
    이름: member.name ?? '',
    헌금번호: member.offering_no ?? '',
    호칭: member.title || honorific(member.gender),
    전화번호: member.phone ?? '',
  };
  return template.replace(/\{(이름|헌금번호|호칭|전화번호)\}/g, (_, k) => String(v[k]));
}

/** 해당 주에 헌금번호 없이 온라인 입금한 성도 (헌금번호가 등록된 사람만) */
export function missingNumberDonors(offerings, members, weekDate) {
  const ids = new Set(
    offerings
      .filter((o) => o.week_date === weekDate && o.channel === 'online' && o.number_written === false && o.member_id != null)
      .map((o) => o.member_id)
  );
  return members.filter((m) => ids.has(m.id) && m.offering_no != null);
}

/** 메모장(.txt)용 묶음 출력. template 은 문자열이거나 사람마다 문구를 고르는 함수 */
export function smsBatchText(members, template = DEFAULT_SMS_TEMPLATE) {
  const sep = '-'.repeat(40);
  const pick = typeof template === 'function' ? template : () => template;
  return members
    .map((m) => [`[받는 사람] ${m.name} / ${m.phone || '전화번호 없음'} / ${m.offering_no != null && m.offering_no !== '' ? m.offering_no + '번' : '번호 없음'}`, sep, smsText(m, pick(m)), sep].join('\n'))
    .join('\n\n');
}

// =====================================================================
// 은행 거래내역 (항목별 통장의 '입출금거래내역' 엑셀)
//  - 머리글: 순 번, 거래일자, 거래시간, 출금금액, 입금금액, 거래후잔액, 수수료, 거래종류, 거래기록사항, 거래점, 메모
//  - 거래종류 '창구' = 주일 현금을 은행 창구에 입금한 것(오프라인) → 온라인 헌금에서 뺀다
//  - 파일 이름이 통장(항목)을 뜻한다: '건축 (19).xls' → 건축헌금
// =====================================================================
const BANK_FILE_CATEGORY = {
  십일조: 'tithe', 감사: 'thanks', 감사헌금: 'thanks', 집회: 'revival', 전도집회: 'revival', 기타: 'etc',
  선교총회: 'mission', 총회: 'mission', 선교후원: 'partner', 후원교회: 'partner', 교회학교: 'school',
  주일: 'sunday', 건축: 'building', 수양관건축: 'retreat', 수양관: 'retreat',
};
/** 온라인 헌금이 아닌 입금 (카드 캐시백, 예금 이자 등) */
export const BANK_SKIP_MEMO = /캐쉬백|캐시백|이자|결산|환급|대체/;
/** 입금자명에 붙어 오는 헌금 이름 (이름을 뽑을 때 지운다) */
const MEMO_WORDS = /수양관건축헌금|건축헌금|십일조|후원회비|후원교회|선교회비|선교헌금|주일헌금|감사헌금|교회학교|헌금|총회|건축|감사|주일|수양관/g;

export function bankCategoryFromFileName(fileName, categories) {
  const base = String(fileName ?? '').replace(/\.[^.]+$/, '').replace(/\(\s*\d+\s*\)/g, '').replace(/[\s_\-\d]+$/g, '');
  const key = norm(base);
  const code = BANK_FILE_CATEGORY[key];
  if (code) { const c = categories.find((x) => x.code === code); if (c) return c; }
  return matchCategory(categories, key) || matchCategory(categories, key + '헌금');
}

/** '161김미라', '296_박시연', '김재한85', '박승호（61）', '15임재춘십일조', '건축헌금임재춘' → {no, name} */
export function parseBankMemo(memo) {
  const s = String(memo ?? '').normalize('NFKC').trim()
    .replace(/\d+\s*월(분)?/g, ' '); // '11월' 같은 달 표시는 번호가 아니다
  const marked = s.match(/(\d{1,5})\s*번/); // '119번김호준', '정영숙.92번.10'
  const digits = s.match(/\d+/g) || [];
  let no = null;
  if (marked) no = Number(marked[1]);
  else if (digits.length === 1 && digits[0].length <= 5) no = Number(digits[0]); // 숫자 묶음이 하나일 때만 헌금번호로 본다
  const runs = s.replace(/\d+\s*번/g, ' ').replace(MEMO_WORDS, ' ').match(/[가-힣]{2,}/g) || [];
  const name = runs.sort((a, b) => b.length - a.length)[0] || null;
  return { no: no > 0 ? no : null, name };
}
/** 명단 이름 '김미라A' 와 입금자명 '김미라' 는 같은 사람으로 본다 (한글 부분만 비교) */
const sameName = (a, b) => norm(a).replace(/[^가-힣]/g, '') === norm(b).replace(/[^가-힣]/g, '');

/** @returns {periodStart, periodEnd, records:[{line,date,time,type,deposit,withdrawal,balance,memo}], errors} */
export function parseBankSheet(rows) {
  const hi = rows.findIndex((r) => r && r.some((c) => norm(c) === '거래일자') && r.some((c) => norm(c) === '입금금액'));
  if (hi < 0) throw new Error("은행 '입출금거래내역' 머리글(거래일자, 입금금액 ...)을 찾지 못했습니다.");
  const head = rows[hi].map((c) => norm(c));
  const col = (n) => head.indexOf(n);
  const ix = { date: col('거래일자'), time: col('거래시간'), out: col('출금금액'), dep: col('입금금액'), bal: col('거래후잔액'), type: col('거래종류'), memo: col('거래기록사항'), note: col('메모') };

  let periodStart = null, periodEnd = null;
  for (const r of rows.slice(0, hi)) {
    const t = (r || []).join(' ');
    const m = t.match(/(\d{4}[.\-/]\s*\d{1,2}[.\-/]\s*\d{1,2})\D+(\d{4}[.\-/]\s*\d{1,2}[.\-/]\s*\d{1,2})/);
    if (/조회기간|기간/.test(t) && m) { periodStart = parseDate(m[1]); periodEnd = parseDate(m[2]); break; }
  }

  const records = [], errors = [];
  rows.slice(hi + 1).forEach((r, i) => {
    const line = hi + 2 + i;
    if (!r || r.every((c) => c === '' || c == null)) return;
    const date = parseDate(r[ix.date]);
    if (!date) return; // 합계 줄 등
    try {
      records.push({
        line, date,
        time: ix.time >= 0 ? String(r[ix.time] ?? '').trim() : '',
        type: ix.type >= 0 ? String(r[ix.type] ?? '').trim() : '',
        deposit: parseAmount(r[ix.dep]),
        withdrawal: ix.out >= 0 ? parseAmount(r[ix.out]) : 0,
        balance: ix.bal >= 0 ? parseAmount(r[ix.bal]) : null,
        memo: [ix.memo >= 0 ? r[ix.memo] : '', ix.note >= 0 ? r[ix.note] : ''].map((x) => String(x ?? '').trim()).filter(Boolean).join(' / '),
      });
    } catch (e) { errors.push({ line, message: e.message }); }
  });
  return { periodStart, periodEnd, records, errors };
}

/**
 * 은행 거래내역 → offerings 행
 * @param members [{offering_no, name}] 헌금번호 명단 (이름으로 번호 찾기, 번호·이름 확인용)
 * @param include 확인이 필요한 줄 중 사용자가 넣기로/빼기로 고른 것: Map(line → bool)
 * @returns {rows, items:[{line,date,amount,memo,status,no,name,included}], skipped:{counter,withdrawal,outOfPeriod}}
 *  status: ok | new(명단에 없는 번호) | mismatch(번호와 이름이 명단과 다름) | byname(이름으로 번호를 찾음)
 *          | ambiguous(같은 이름이 여럿: pick 으로 고름) | nonumber | excluded(캐시백·이자 등)
 */
export function bankToOfferings(parsed, { category, weekDate, members = [], include = new Map(), pick = new Map() }) {
  const byNo = new Map(members.map((m) => [m.offering_no, m]));
  const byName = new Map();
  for (const m of members) { const k = norm(m.name); byName.set(k, [...(byName.get(k) || []), m]); }
  const skipped = { counter: [], withdrawal: [], outOfPeriod: [] };
  const items = [], rows = [];
  const seen = new Map();
  for (const r of parsed.records) {
    if (r.deposit <= 0) { skipped.withdrawal.push(r); continue; }
    if (norm(r.type) === '창구') { skipped.counter.push(r); continue; }
    if ((parsed.periodStart && r.date < parsed.periodStart) || (parsed.periodEnd && r.date > parsed.periodEnd)) { skipped.outOfPeriod.push(r); continue; }
    const p = parseBankMemo(r.memo);
    let no = p.no, status = 'ok', candidates = null;
    if (BANK_SKIP_MEMO.test(r.memo)) { status = 'excluded'; no = null; }
    else if (no != null) {
      const m = byNo.get(no);
      if (!m) status = members.length ? 'new' : 'ok';
      else if (p.name && !sameName(m.name, p.name)) status = 'mismatch';
    } else {
      const hit = p.name ? byName.get(norm(p.name)) || [] : [];
      if (hit.length === 1) { no = hit[0].offering_no; status = 'byname'; }
      else if (hit.length > 1) { status = 'ambiguous'; candidates = hit; no = pick.get(r.line) ?? null; }
      else status = 'nonumber';
    }
    const included = include.has(r.line) ? include.get(r.line) : status !== 'excluded';
    const name = p.name || (no != null && byNo.get(no)?.name) || r.memo;
    items.push({ line: r.line, date: r.date, time: r.time, type: r.type, amount: r.deposit, memo: r.memo, status, no, name, included, candidates });
    if (!included) continue;
    const base = ['bank', category.code, r.date, r.time, r.deposit, r.balance ?? '', norm(r.memo)].join('|');
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    rows.push({
      week_date: weekDate, tx_date: r.date, channel: 'online', category_id: category.id,
      offering_no: no, donor_name: name, amount: r.deposit, memo: r.memo || null,
      number_written: p.no != null, dedupe_key: base + '|' + n,
    });
  }
  return { rows, items, skipped };
}

// 2026-11-29 참고 보고서(사진 2장)의 숫자가 계산 로직으로 그대로 재현되는지 검증
// 실행: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  weeklyReport, buildingReport, prepareOfferingRows, smsText, smsBatchText,
  missingNumberDonors, matchCategory, parseAmount, parseDate,
} from '../web/js/core.js';

const WEEK = '2026-11-29';

const categories = [
  ['tithe', '십일조', 'general', 10, []],
  ['thanks', '감사헌금', 'general', 20, []],
  ['revival', '집회헌금', 'general', 30, ['전도집회헌금']],
  ['etc', '기타헌금', 'general', 40, ['기타헌금(서적부)']],
  ['mission', '선교헌금(총회)', 'other', 50, ['선교회비(총회)']],
  ['partner', '해외선교헌금(후원교회)', 'other', 60, ['후원교회(광주수완)']],
  ['school', '교회학교후원', 'other', 70, ['교회학교 후원회비']],
  ['sunday', '주일헌금', 'other', 80, []],
  ['building', '건축헌금', 'other', 90, []],
  ['retreat', '수양관건축헌금', 'other', 100, []],
].map(([code, name, grp, sort_order, aliases], i) => ({ id: i + 1, code, name, grp, sort_order, aliases }));
const cid = (code) => categories.find((c) => c.code === code).id;

// total 금액을 ids 명에게 나눠 행을 만든다 (합계는 정확히 total)
function split(code, channel, total, ids) {
  if (total === 0) return [];
  const each = Math.floor(total / ids.length / 1000) * 1000;
  return ids.map((id, i) => ({
    week_date: WEEK, channel, category_id: cid(code), member_id: id,
    amount: i === ids.length - 1 ? total - each * (ids.length - 1) : each,
  }));
}
const ids = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// 이번 주 상세 내역: 사진의 주별헌금내역과 참여인원(건축 31, 전체 189, 수양관 12)에 맞춘 가상 성도 배치
const weekRows = [
  ...split('tithe', 'online', 15_108_000, ids(32, 111)),
  ...split('tithe', 'cash', 4_349_000, ids(112, 151)),
  ...split('thanks', 'cash', 49_700, ids(152, 154)),
  ...split('revival', 'cash', 20_000, ids(155, 156)),
  ...split('mission', 'online', 665_000, ids(157, 162)),
  ...split('mission', 'cash', 370_000, ids(163, 166)),
  ...split('partner', 'online', 1_095_000, ids(167, 171)),
  ...split('partner', 'cash', 340_000, ids(172, 174)),
  ...split('school', 'online', 490_000, ids(175, 178)),
  ...split('school', 'cash', 325_000, ids(179, 181)),
  ...split('sunday', 'online', 497_000, ids(182, 185)),
  ...split('sunday', 'cash', 1_128_000, ids(186, 189)),
  ...split('building', 'online', 2_690_000, ids(1, 15)),
  ...split('building', 'cash', 1_900_000, ids(16, 31)),
  ...split('retreat', 'online', 270_000, ids(20, 25)),
  ...split('retreat', 'cash', 330_000, ids(26, 31)),
];

// 과거 합계(프로그램 도입 전). 2026년은 11/29 이전 주들의 합계.
const yearlyTotals = [
  { category_id: cid('building'), year: 2023, online_amount: 1_279_835_230, cash_amount: 230_080_700, total_amount: 1_509_915_930 },
  { category_id: cid('building'), year: 2024, online_amount: 553_433_794, cash_amount: 126_744_750, total_amount: 680_178_544 },
  { category_id: cid('building'), year: 2025, online_amount: 457_154_939, cash_amount: 80_433_300, total_amount: 537_588_239 },
  { category_id: cid('building'), year: 2026, online_amount: 264_136_528 - 2_690_000, cash_amount: 72_096_300 - 1_900_000, total_amount: 336_232_828 - 4_590_000 },
  { category_id: null, year: 2023, online_amount: 527_190_324, cash_amount: 228_442_580, total_amount: 755_632_904 },
  { category_id: null, year: 2024, online_amount: 1_137_311_037, cash_amount: 462_963_190, total_amount: 1_600_274_227 },
  { category_id: null, year: 2025, online_amount: 1_058_341_206, cash_amount: 392_226_680, total_amount: 1_450_567_886 },
  { category_id: null, year: 2026, online_amount: 839_499_555 - 20_815_000, cash_amount: 367_014_810 - 8_811_700, total_amount: 1_206_514_365 - 29_626_700 },
  { category_id: cid('retreat'), year: 2024, online_amount: null, cash_amount: null, total_amount: 63_108_412 },
  { category_id: cid('retreat'), year: 2025, online_amount: null, cash_amount: null, total_amount: 60_500_000 },
  { category_id: cid('retreat'), year: 2026, online_amount: 18_305_966 - 270_000, cash_amount: 13_850_000 - 330_000, total_amount: 32_155_966 - 600_000 },
];
const campaigns = [
  { category_id: cid('building'), pledge_amount: 3_831_700_000, start_year: 2023 },
  { category_id: cid('retreat'), pledge_amount: null, start_year: 2024 },
];

test('주별헌금내역: 사진 숫자 재현', () => {
  const r = weeklyReport(categories, weekRows, WEEK);
  const by = Object.fromEntries([...r.general, ...r.other].map((l) => [l.code, [l.online, l.cash, l.total]]));
  assert.deepEqual(by.tithe, [15_108_000, 4_349_000, 19_457_000]);
  assert.deepEqual(by.thanks, [0, 49_700, 49_700]);
  assert.deepEqual(by.revival, [0, 20_000, 20_000]);
  assert.deepEqual(by.etc, [0, 0, 0]);
  assert.deepEqual(by.mission, [665_000, 370_000, 1_035_000]);
  assert.deepEqual(by.partner, [1_095_000, 340_000, 1_435_000]);
  assert.deepEqual(by.school, [490_000, 325_000, 815_000]);
  assert.deepEqual(by.sunday, [497_000, 1_128_000, 1_625_000]);
  assert.deepEqual(by.building, [2_690_000, 1_900_000, 4_590_000]);
  assert.deepEqual(by.retreat, [270_000, 330_000, 600_000]);
  assert.deepEqual(r.generalTotal, { online: 15_108_000, cash: 4_418_700, total: 19_526_700 });
  assert.deepEqual(r.grandTotal, { online: 20_815_000, cash: 8_811_700, total: 29_626_700 });
});

test('건축헌금내역: 사진 숫자 재현', () => {
  const r = buildingReport({
    offerings: weekRows, yearlyTotals, campaigns,
    buildingId: cid('building'), retreatId: cid('retreat'), weekDate: WEEK,
  });
  const yr = (blk, y) => { const x = blk.byYear.find((v) => v.year === y); return [x.total, x.online, x.cash]; };

  // 건축헌금 블록
  const b = r.building;
  assert.equal(b.pledge, 3_831_700_000);
  assert.deepEqual(b.cumulative, { total: 3_063_915_541, online: 2_554_560_491, cash: 509_355_050 });
  assert.deepEqual(b.week, { online: 2_690_000, cash: 1_900_000, total: 4_590_000 });
  assert.equal(b.participants, 31);
  assert.equal(b.remaining, 767_784_459);
  assert.equal((b.progress * 100).toFixed(2), '79.96');
  assert.deepEqual(yr(b, 2026), [336_232_828, 264_136_528, 72_096_300]);
  assert.deepEqual(yr(b, 2025), [537_588_239, 457_154_939, 80_433_300]);
  assert.deepEqual(yr(b, 2024), [680_178_544, 553_433_794, 126_744_750]);
  assert.deepEqual(yr(b, 2023), [1_509_915_930, 1_279_835_230, 230_080_700]);

  // 전체 헌금 블록
  const t = r.total;
  assert.deepEqual(t.week, { online: 20_815_000, cash: 8_811_700, total: 29_626_700 });
  assert.equal(t.participants, 189);
  assert.deepEqual(yr(t, 2026), [1_206_514_365, 839_499_555, 367_014_810]);
  assert.deepEqual(yr(t, 2025), [1_450_567_886, 1_058_341_206, 392_226_680]);
  assert.deepEqual(yr(t, 2024), [1_600_274_227, 1_137_311_037, 462_963_190]);
  assert.deepEqual(yr(t, 2023), [755_632_904, 527_190_324, 228_442_580]);

  // 수양관 블록
  const q = r.retreat;
  assert.equal(q.cumulative.total, 155_764_378);
  assert.deepEqual(q.week, { online: 270_000, cash: 330_000, total: 600_000 });
  assert.equal(q.participants, 12);
  assert.deepEqual(yr(q, 2026), [32_155_966, 18_305_966, 13_850_000]);
  assert.deepEqual(yr(q, 2025), [60_500_000, null, null]); // 사진의 '-'
  assert.deepEqual(yr(q, 2024), [63_108_412, null, null]);
});

test('다음 주 보고서는 이번 주 내역을 누계에 포함한다 (전주 내역 삭제 금지 근거)', () => {
  const next = [...weekRows, { week_date: '2026-12-06', channel: 'online', category_id: cid('building'), member_id: 1, amount: 1_000_000 }];
  const r = buildingReport({ offerings: next, yearlyTotals, campaigns, buildingId: cid('building'), retreatId: cid('retreat'), weekDate: '2026-12-06' });
  assert.equal(r.building.cumulative.total, 3_063_915_541 + 1_000_000);
  assert.equal(r.building.week.total, 1_000_000);
});

test('업로드: 기간 밖 거래 제외, 별칭 인식, 헌금번호 연결, 중복키', () => {
  const members = [
    { id: 1, offering_no: 123, name: '홍길동', gender: 'M', phone: '010-0000-0000' },
    { id: 2, offering_no: 45, name: '김자매', gender: 'F', phone: '010-1111-1111' },
  ];
  const raw = [
    { 일자: '2026-11-22', 구분: '온라인', 헌금번호: '', 이름: '홍길동', 헌금종류: '십일조', 금액: '100,000' }, // 전주 → 제외
    { 일자: '2026.11.25', 구분: '온라인', 헌금번호: '', 이름: '홍길동', 헌금종류: '십일조', 금액: '₩100,000' },
    { 일자: '2026-11-26', 구분: '온라인', 헌금번호: '45번', 이름: '김자매', 헌금종류: '전도집회헌금', 금액: 30000 },
    { 일자: '2026-11-26', 구분: '온라인', 헌금번호: '45번', 이름: '김자매', 헌금종류: '집회헌금', 금액: 30000 }, // 같은 날 같은 금액 2건
    { 일자: '2026-11-27', 구분: '현금', 이름: '이무명', 헌금종류: '없는항목', 금액: 1000 },
  ];
  const r = prepareOfferingRows(raw, { categories, members, weekDate: WEEK, periodStart: '2026-11-23', periodEnd: '2026-11-29' });
  assert.equal(r.outOfPeriod.length, 1);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /없는항목/);
  assert.equal(r.accepted.length, 3);
  const [a, b, c] = r.accepted;
  assert.equal(a.member_id, 1);
  assert.equal(a.offering_no, 123);
  assert.equal(a.number_written, false);
  assert.equal(b.category_id, cid('revival'));
  assert.equal(b.number_written, true);
  assert.notEqual(b.dedupe_key, c.dedupe_key);
  // 같은 파일을 다시 올리면 같은 키가 나와 DB가 중복을 거부한다
  const again = prepareOfferingRows(raw, { categories, members, weekDate: WEEK, periodStart: '2026-11-23', periodEnd: '2026-11-29' });
  assert.deepEqual(again.accepted.map((x) => x.dedupe_key), r.accepted.map((x) => x.dedupe_key));

  const missing = missingNumberDonors(r.accepted, members, WEEK);
  assert.deepEqual(missing.map((m) => m.name), ['홍길동']);
  const txt = smsBatchText(missing);
  assert.match(txt, /형제님의 헌금번호는 123번 입니다/);
  assert.match(txt, /예시\) 123번_홍길동/);
  assert.match(smsText(members[1]), /자매님의 헌금번호는 45번/);
});

test('작정액이 비어 있으면 남은 금액·진행률은 비워 둔다', () => {
  const r = buildingReport({
    offerings: weekRows, yearlyTotals,
    campaigns: [{ category_id: cid('building'), pledge_amount: null, start_year: 2023 }, { category_id: cid('retreat'), start_year: 2024 }],
    buildingId: cid('building'), retreatId: cid('retreat'), weekDate: WEEK,
  });
  assert.equal(r.building.pledge, null);
  assert.equal(r.building.remaining, null);
  assert.equal(r.building.progress, null);
  assert.equal(r.building.cumulative.total, 3_063_915_541);
  assert.equal(r.retreat.remaining, null);
});

test('참여인원: 성도 × 헌금일자 기준', () => {
  const b = cid('building');
  const row = (member_id, tx_date, channel, category_id = b) => ({ week_date: WEEK, tx_date, channel, category_id, member_id, amount: 10_000 });
  const rows = [
    row(1, '2026-11-29', 'online'), row(1, '2026-11-29', 'cash'),   // 같은 날 온라인+현금 → 1
    row(1, '2026-11-26', 'online'),                                 // 같은 주 다른 날 → +1
    row(2, '2026-11-29', 'cash'), row(2, '2026-11-29', 'cash', cid('tithe')), // 같은 날 여러 항목
  ];
  const r = buildingReport({ offerings: rows, yearlyTotals: [], campaigns: [], buildingId: b, retreatId: cid('retreat'), weekDate: WEEK });
  assert.equal(r.building.participants, 3); // 1@29, 1@26, 2@29
  assert.equal(r.total.participants, 3);    // 전체 헌금도 같은 기준 (2번 성도는 29일 1회)
});

test('보조 함수', () => {
  assert.equal(matchCategory(categories, ' 교회학교 후원회비 ').code, 'school');
  assert.equal(parseAmount('-'), 0);
  assert.equal(parseDate('2026년 11월 29일'), '2026-11-29');
  assert.equal(parseDate(46355), '2026-11-29');
});

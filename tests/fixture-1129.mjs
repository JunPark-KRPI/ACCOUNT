// 2026-11-29 참고 보고서(사진 2장)를 재현하는 가상 데이터. 테스트와 미리보기 화면이 함께 쓴다.
// 성도는 실제 인물이 아닌 번호뿐인 가상 인원이다.
export const WEEK = '2026-11-29';

export const categories = [
  ['tithe', '십일조', 'general', 10, []],
  ['thanks', '감사헌금', 'general', 20, []],
  ['revival', '집회헌금', 'general', 30, ['전도집회헌금']],
  ['etc', '기타헌금', 'general', 40, ['기타헌금(서적부)']],
  ['mission', '선교헌금(총회)', 'other', 50, ['선교회비(총회)']],
  ['partner', '해외선교헌금(후원교회)', 'other', 60, ['후원교회(광주수완)', '후원교회헌금']],
  ['school', '교회학교후원', 'other', 70, ['교회학교 후원회비', '후원회비']],
  ['sunday', '주일헌금', 'other', 80, []],
  ['building', '건축헌금', 'other', 90, []],
  ['retreat', '수양관건축헌금', 'other', 100, ['기타']],
].map(([code, name, grp, sort_order, aliases], i) => ({ id: i + 1, code, name, grp, sort_order, aliases }));
export const cid = (code) => categories.find((c) => c.code === code).id;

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
export const weekRows = [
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

// 기초값: 2026-11-29 건축헌금내역 사진의 연도별 합계. 2026년은 11/29 주까지 포함(through_date)하므로
// 11/29 이전 주의 상세 내역을 올려도 연도 합계에는 더해지지 않는다.
const T26 = '2026-11-29';
export const yearlyTotals = [
  { category_id: cid('building'), year: 2023, online_amount: 1_279_835_230, cash_amount: 230_080_700, total_amount: 1_509_915_930, through_date: '2023-12-31' },
  { category_id: cid('building'), year: 2024, online_amount: 553_433_794, cash_amount: 126_744_750, total_amount: 680_178_544, through_date: '2024-12-31' },
  { category_id: cid('building'), year: 2025, online_amount: 457_154_939, cash_amount: 80_433_300, total_amount: 537_588_239, through_date: '2025-12-31' },
  { category_id: cid('building'), year: 2026, online_amount: 264_136_528, cash_amount: 72_096_300, total_amount: 336_232_828, through_date: T26 },
  { category_id: null, year: 2023, online_amount: 527_190_324, cash_amount: 228_442_580, total_amount: 755_632_904, through_date: '2023-12-31' },
  { category_id: null, year: 2024, online_amount: 1_137_311_037, cash_amount: 462_963_190, total_amount: 1_600_274_227, through_date: '2024-12-31' },
  { category_id: null, year: 2025, online_amount: 1_058_341_206, cash_amount: 392_226_680, total_amount: 1_450_567_886, through_date: '2025-12-31' },
  { category_id: null, year: 2026, online_amount: 839_499_555, cash_amount: 367_014_810, total_amount: 1_206_514_365, through_date: T26 },
  { category_id: cid('retreat'), year: 2024, online_amount: null, cash_amount: null, total_amount: 63_108_412, through_date: '2024-12-31' },
  { category_id: cid('retreat'), year: 2025, online_amount: null, cash_amount: null, total_amount: 60_500_000, through_date: '2025-12-31' },
  { category_id: cid('retreat'), year: 2026, online_amount: 18_305_966, cash_amount: 13_850_000, total_amount: 32_155_966, through_date: T26 },
];
export const campaigns = [
  { category_id: cid('building'), pledge_amount: 3_831_700_000, start_year: 2023 },
  { category_id: cid('retreat'), pledge_amount: null, start_year: 2024 },
];

// 2026-11-29 참고 보고서(사진 2장)의 숫자가 계산 로직으로 그대로 재현되는지 검증
// 실행: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  weeklyReport, buildingReport, prepareOfferingRows, smsText, smsBatchText,
  missingNumberDonors, matchCategory, parseAmount, parseDate,
  parseLedgerSheet, ledgerToOfferings, ledgerSummary, settlementSunday, parseMemberSheet, countTotals, lastSunday, DEFAULT_SMS_TEMPLATE,
} from '../web/js/core.js';

import { WEEK, categories, cid, weekRows, yearlyTotals, campaigns } from './fixture-1129.mjs';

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

test('주별 합계 행 + 상세 행으로도 같은 결과 (DB 뷰 사용 시)', () => {
  const agg = new Map();
  for (const o of weekRows) {
    const k = [o.week_date, o.category_id, o.channel].join('|');
    agg.set(k, (agg.get(k) || 0) + o.amount);
  }
  const sums = [...agg].map(([k, amount]) => { const [week_date, c, channel] = k.split('|'); return { week_date, category_id: Number(c), channel, amount }; });
  const args = { yearlyTotals, campaigns, buildingId: cid('building'), retreatId: cid('retreat'), weekDate: WEEK };
  const a = buildingReport({ offerings: weekRows, ...args });
  const b = buildingReport({ offerings: sums, weekDetail: weekRows, ...args });
  assert.deepEqual(b, a);
});

// 헌금 프로그램 '일자별 개인별 헌금집계' 엑셀과 같은 모양의 가상 시트 (이름은 가짜)
const HEAD = ['일자', '번호', '이름', '구역', '십일조', '선교회비(총회)', '후원교회헌금', '후원회비', '건축헌금', '전도집회헌금', '감사헌금', '주일헌금', '특별선교헌금', '기타', '개인계'];
const ledger = (period, rows, codeRow = true) => [
  ['일자별 개인별 헌금집계'],
  [period],
  ['', '', '', '', '', '', '', '', '', '', '', '', '헌금집계 담당자'],
  [],
  ['합      계', '', '인  원', '', 1, 0, 0, 0, 1],
  ['', '', '금  액', '', 0, 0, 0, 0, 0],
  HEAD,
  ...(codeRow ? [['', '', '', '', 11000, 12000, 121000, '', 11300, 11400, 11100, 11200, 11600, '', '']] : []),
  ...rows,
  [0, 0, 0, 0], ['', '', ''],
];
const L = (date, no, name, amounts) => {
  const r = [date, no, name + '        ', 11, ...amounts];
  return [...r, amounts.reduce((a, b) => a + b, 0)];
};

test('헌금집계 엑셀 읽기: 기간, 머리글, 항목 매핑, 기간 밖 제외', () => {
  const sheet = ledger('( 2026. 11. 22. ∼ 2026. 11. 28. )', [
    L('2026. 11. 21. ', 5, '가성도', [10000, 0, 0, 0, 0, 0, 0, 0, 0, 0]),          // 기간 밖
    L('2026. 11. 22. ', 15, '나성도', [100000, 10000, 20000, 30000, 0, 0, 0, 10000, 0, 50000]),
    L('2026. 11. 25. ', 15, '나성도', [0, 0, 0, 0, 200000, 0, 0, 0, 0, 0]),         // 같은 사람 다른 날
    L('2026. 11. 28. ', 99999, '교회일반', [0, 0, 0, 0, 0, 0, 49700, 0, 0, 0]),
  ], false);
  const p = parseLedgerSheet(sheet, categories);
  assert.equal(p.periodStart, '2026-11-22');
  assert.equal(p.periodEnd, '2026-11-28');
  assert.deepEqual(p.unknown, ['특별선교헌금']);
  assert.equal(p.errors.length, 0);
  assert.equal(p.records.length, 4); // 0 이 들어간 빈 줄은 무시
  assert.equal(settlementSunday(p.periodEnd), '2026-11-29');
  assert.equal(settlementSunday('2026-11-29'), '2026-11-29');

  const { rows, outOfPeriod } = ledgerToOfferings(p, { categories, channel: 'online', weekDate: '2026-11-29' });
  assert.equal(outOfPeriod.length, 1);
  assert.equal(rows.length, 8); // 22일 6항목 + 25일 1 + 교회일반 1
  const amt = (code) => rows.filter((r) => r.category_id === cid(code)).reduce((a, r) => a + r.amount, 0);
  assert.equal(amt('partner'), 20000);  // 후원교회헌금
  assert.equal(amt('school'), 30000);   // 후원회비
  assert.equal(amt('retreat'), 50000);  // 기타
  assert.equal(amt('thanks'), 49700);
  const s = ledgerSummary(p, categories);
  assert.equal(s.total, 100000 + 10000 + 20000 + 30000 + 10000 + 50000 + 200000 + 49700);
  assert.equal(s.people, 3);
  // 참여인원: 성도×일자 → 15번 2회 + 99999 1회
  const r = buildingReport({ offerings: rows, yearlyTotals: [], campaigns: [], buildingId: cid('building'), retreatId: cid('retreat'), weekDate: '2026-11-29' });
  assert.equal(r.total.participants, 3);
  assert.equal(r.building.participants, 1);
  // 같은 파일을 다시 올려도 키가 같아 중복 저장되지 않음
  const again = ledgerToOfferings(parseLedgerSheet(sheet, categories), { categories, channel: 'online', weekDate: '2026-11-29' });
  assert.deepEqual(again.rows.map((x) => x.dedupe_key), rows.map((x) => x.dedupe_key));
});

test('헌금집계 엑셀: 모르는 열에 금액이 있거나 개인계가 틀리면 오류', () => {
  const bad = [...L('2026. 11. 29. ', 7, '다성도', [0, 0, 0, 0, 0, 0, 0, 0, 30000, 0])];
  const wrongSum = L('2026. 11. 29. ', 8, '라성도', [10000, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  wrongSum[14] = 99999;
  const p = parseLedgerSheet(ledger('( 2026. 11. 29. ∼ 2026. 11. 29. )', [bad, wrongSum]), categories);
  assert.equal(p.errors.length, 2);
  assert.match(p.errors[0].message, /특별선교헌금/);
  assert.match(p.errors[1].message, /개인계/);
});

test('헌금번호 기장파일: 필수값(번호·이름), 빈 번호·중복 번호 처리', () => {
  const sheet = [
    ['헌금번호', '이름', '구역', '소속', '', '', '', ''],
    [1, '가성도              ', 15, '봉사회    '],
    [2, '나성도', 33, '          '],
    [3, null, null, null],                 // 이름 없는 빈 번호
    ['      ', '마성도', null, null],      // 이름은 있는데 번호 없음
    [4, '다성도', '', null],
    [4, '라성도', 12, '청년회'],            // 같은 번호 두 번
    [],
  ];
  const p = parseMemberSheet(sheet);
  assert.deepEqual(p.members, [
    { offering_no: 1, name: '가성도', zone: '15', affiliation: '봉사회' },
    { offering_no: 2, name: '나성도', zone: '33', affiliation: null },
    { offering_no: 4, name: '다성도', zone: null, affiliation: null },
  ]);
  assert.deepEqual(p.present, ['zone', 'affiliation']); // 성별·전화 열이 없으면 기존 값을 덮지 않음
  assert.deepEqual(p.skipped, { noNumber: 1, noName: 1 });
  assert.deepEqual(p.conflicts, [{ no: 4, lines: [6, 7] }]);
});

test('헌금 정산: 금종별 매수 → 항목·금종 합계', () => {
  const t = countTotals({ 1: { 50000: 2, 10000: 3, 100: 7 }, 2: { 1000: 5, 10: '4', 500: -1 } });
  assert.equal(t.byCat[1], 130_700);
  assert.equal(t.byCat[2], 5_040); // 음수·글자는 0/숫자로 정리
  assert.deepEqual(t.byDenom[50000], { qty: 2, amount: 100_000 });
  assert.deepEqual(t.byDenom[10], { qty: 4, amount: 40 });
  assert.equal(t.total, 135_740);
  assert.equal(t.totalQty, 21);
  assert.equal(lastSunday('2026-12-01'), '2026-11-29');
  assert.equal(lastSunday('2026-11-29'), '2026-11-29');
});

test('안내문자: 기본 문구와 사용자 문구 치환', () => {
  const m = { name: '가성도', offering_no: 77, gender: null, phone: '010-0000-0000', zone: '15', affiliation: '청년회' };
  assert.match(smsText(m), /성도님의 헌금번호는 77번 입니다/);
  assert.match(smsText(m, DEFAULT_SMS_TEMPLATE), /예시\) 77번_가성도/);
  assert.equal(smsText(m, '{이름} {호칭} {헌금번호}번 {전화번호} {소속} {없는칸}'), '가성도 성도님 77번 010-0000-0000 {소속} {없는칸}');
  assert.match(smsBatchText([m], '안녕 {이름}'), /\[받는 사람\] 가성도 \/ 010-0000-0000 \/ 77번[\s\S]*안녕 가성도/);
});

test('보조 함수', () => {
  assert.equal(matchCategory(categories, ' 교회학교 후원회비 ').code, 'school');
  assert.equal(parseAmount('-'), 0);
  assert.equal(parseDate('2026년 11월 29일'), '2026-11-29');
  assert.equal(parseDate(46355), '2026-11-29');
});

test('은행 거래내역: 창구·출금·캐시백 제외, 번호/이름 확인', async () => {
  const { parseBankSheet, bankToOfferings, bankCategoryFromFileName, parseBankMemo } = await import('../web/js/core.js');
  const rows = [
    ['입출금거래내역'], [], [46355.4], ['조회기간       2026-11-22 ~ 2026-11-28'], [], ['( 단위: 원 )'], [], [],
    ['순 번', '거래일자', '거래시간', '출금금액', '입금금액', '거래후잔액', '수수료', '거래종류', '거래기록사항', '거래점', '메모'],
    [1, 46348, '00:30:50', 0, 100000, 100000, 0, '전자금융', '11가성도', 48000, ''],
    [2, 46349, '08:50:11', 0, 50000, 150000, 0, '전자금융', '나성도22', 48000, ''],
    [3, 46350, '09:35:53', 0, 650000, 800000, 0, '창구', '건축헌금', 8159, ''],
    [4, 46350, '10:00:00', 0, 200000, 1000000, 0, '자동이체', '건축헌금다성도', 48000, ''],
    [5, 46351, '11:00:00', 0, 7750, 1007750, 0, '전자금융', 'KJ카드캐쉬백-85', 48000, ''],
    [6, 46352, '12:00:00', 30000, 0, 977750, 0, '전자금융', '이체', 48000, ''],
    [7, 46353, '13:00:00', 0, 30000, 1007750, 0, '기타', '라성도', 48000, ''],
    [8, 46354, '14:00:00', 0, 20000, 1027750, 0, '전자금융', '119번마성도', 48000, ''],
  ];
  const p = parseBankSheet(rows);
  assert.equal(p.periodStart, '2026-11-22');
  assert.equal(p.periodEnd, '2026-11-28');
  const cat = bankCategoryFromFileName('건축 (19).xls', categories);
  assert.equal(cat.code, 'building');
  assert.equal(bankCategoryFromFileName('수양관건축 (3).xls', categories).code, 'retreat');
  assert.equal(bankCategoryFromFileName('선교총회 (3).xls', categories).code, 'mission');
  assert.deepEqual(parseBankMemo('박승호（61）'), { no: 61, name: '박승호' });
  assert.deepEqual(parseBankMemo('정성도.92.11월'), { no: 92, name: '정성도' });
  const members = [{ offering_no: 11, name: '가성도A' }, { offering_no: 22, name: '다른이' }, { offering_no: 33, name: '다성도' }];
  const r = bankToOfferings(p, { category: cat, weekDate: '2026-11-29', members });
  assert.equal(r.skipped.counter.length, 1);
  assert.equal(r.skipped.withdrawal.length, 1);
  const st = Object.fromEntries(r.items.map((i) => [i.memo, i.status]));
  assert.deepEqual(st, { '11가성도': 'ok', '나성도22': 'mismatch', '건축헌금다성도': 'byname', 'KJ카드캐쉬백-85': 'excluded', '라성도': 'nonumber', '119번마성도': 'new' });
  assert.equal(r.rows.length, 5);
  assert.equal(r.rows.reduce((a, b) => a + b.amount, 0), 400000);
  const d = r.rows.find((x) => x.donor_name === '다성도');
  assert.equal(d.offering_no, 33);
  assert.equal(d.number_written, false); // 안내문자 대상
  // 사용자가 캐시백 줄을 넣기로 고르면 들어간다
  const r2 = bankToOfferings(p, { category: cat, weekDate: '2026-11-29', members, include: new Map([[14, true]]) });
  assert.equal(r2.rows.length, 6);
  // 같은 이름이 둘이면 고를 때까지 번호를 비워 둔다
  const twins = [...members, { offering_no: 44, name: '라성도' }, { offering_no: 55, name: '라성도' }];
  const r3 = bankToOfferings(p, { category: cat, weekDate: '2026-11-29', members: twins });
  const amb = r3.items.find((i) => i.memo === '라성도');
  assert.equal(amb.status, 'ambiguous');
  assert.equal(amb.candidates.length, 2);
  assert.equal(r3.rows.find((x) => x.donor_name === '라성도').offering_no, null);
  const r4 = bankToOfferings(p, { category: cat, weekDate: '2026-11-29', members: twins, pick: new Map([[amb.line, 55]]) });
  assert.equal(r4.rows.find((x) => x.donor_name === '라성도').offering_no, 55);
});

test('날짜: 한국 시각 자정 Date 도 하루 밀리지 않음', () => {
  // 실제 PC(한국)에서 엑셀 라이브러리가 돌려주는 값과 같은 '현지 자정' Date
  assert.equal(parseDate(new Date(2026, 10, 22)), '2026-11-22');
  assert.equal(parseDate(new Date(2026, 10, 22, 23, 59, 50)), '2026-11-23'); // 반올림 오차
  assert.equal(parseDate(46348), '2026-11-22');
});

test('기초값(through_date) 이전 주를 다시 올려도 연도 합계가 이중으로 잡히지 않음', async () => {
  const { buildingReport } = await import('../web/js/core.js');
  const { categories: cats, cid: id, yearlyTotals: yt, campaigns: cp, weekRows: wr } = await import('./fixture-1129.mjs');
  const earlier = wr.map((r) => ({ ...r, week_date: '2026-11-22' }));           // 기초값에 이미 들어 있는 주
  const later = [{ week_date: '2026-12-06', category_id: id('building'), channel: 'online', amount: 1_000_000, member_id: 1 }];
  const base = { yearlyTotals: yt, campaigns: cp, buildingId: id('building'), retreatId: id('retreat') };
  const r1 = buildingReport({ ...base, offerings: [...earlier, ...wr], weekDate: '2026-11-29' });
  assert.equal(r1.building.cumulative.total, 3_063_915_541);
  assert.equal((r1.building.progress * 100).toFixed(2), '79.96');
  const r2 = buildingReport({ ...base, offerings: [...earlier, ...wr, ...later], weekDate: '2026-12-06' });
  assert.equal(r2.building.cumulative.total, 3_063_915_541 + 1_000_000);
  assert.equal(r2.building.week.total, 1_000_000);
});

test('안내문자: 호칭 직접 입력, 사람마다 다른 문구(미기재/신규)', async () => {
  const { DEFAULT_SMS_TEMPLATE_NEW } = await import('../web/js/core.js');
  const a = { kind: 'old', name: '가성도', offering_no: 7, title: '집사님', phone: '010-1' };
  const b = { kind: 'new', name: '나성도', offering_no: null, title: '', phone: '' };
  assert.equal(smsText(a, '{호칭} {이름}'), '집사님 가성도');
  assert.equal(smsText(b, '{호칭}'), '성도님');
  const txt = smsBatchText([a, b], (m) => (m.kind === 'new' ? 'NEW {이름}' : 'OLD {이름}'));
  assert.match(txt, /가성도 \/ 010-1 \/ 7번[\s\S]*OLD 가성도/);
  assert.match(txt, /나성도 \/ 전화번호 없음 \/ 번호 없음[\s\S]*NEW 나성도/);
  assert.match(smsText({ name: '다성도', offering_no: 900 }, DEFAULT_SMS_TEMPLATE_NEW), /새로 헌금번호를 배정해 드렸습니다[\s\S]*900번_다성도/);
});

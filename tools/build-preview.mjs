// 미리보기 한 파일(preview/preview.html) 만들기: node tools/build-preview.mjs
// web/ 의 실제 화면 코드에 가짜 데이터 서버를 끼워 로그인 없이 보이게 한다.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import * as F from '../tests/fixture-1129.mjs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const must = (s, from, to) => {
  if (!s.includes(from)) throw new Error('미리보기 변환 실패: ' + from.slice(0, 60));
  return s.replace(from, to);
};

const reportsSrc = must(read('web/js/reports.js'), "onclick: () => window.print()",
  "onclick: () => toast('미리보기 창에서는 인쇄가 막혀 있습니다. PC의 실제 프로그램(localhost:8000)에서 눌러 주세요.')");
const core = read('web/js/core.js').replace(/^export /gm, '');
const iife = (path, names) => '(() => {\n' + read(path).replace(/^import .*$/gm, '').replace(/^export /gm, '') +
  `\nreturn { ${names} };\n})()`;
const upload = '(() => {\n' + read('web/js/upload.js').replace(/^import .*$/gm, '').replace(/^export /gm, '') +
  '\nreturn { setupUpload, renderUpload };\n})()';
const reports = '(() => {\n' + reportsSrc.replace(/^import .*$/gm, '').replace(/^export /gm, '') +
  '\nreturn { setupReports, renderDashboard, renderSettlement };\n})()';
let app = read('web/js/app.js');
app = app.replace(/^import .*$/gm, '');
app = must(app, 'const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);', 'const sb = mockClient();');
app = must(app, "const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');", 'const XLSX = await loadXLSX();');
app = must(app, 'const TABS = [', 'const TABS = [\n  ...PREVIEW_TABS_FIRST,');
app = must(app, '\n];\n\nfunction renderTabs', '\n  ...PREVIEW_TABS,\n];\n\nfunction renderTabs');
const preview = read('tools/preview/preview.js');

const demo = {
  WEEK: F.WEEK, categories: F.categories, weekRows: F.weekRows,
  yearlyTotals: F.yearlyTotals, campaigns: F.campaigns,
};

const logo = 'data:image/png;base64,' + readFileSync(new URL('../web/img/logo.png', import.meta.url)).toString('base64');
const html = read('web/index.html').replaceAll('src="img/logo.png"', `src="${logo}"`);
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script type="module"'));
const css = "@import url('https://fonts.googleapis.com/css2?family=Nanum+Gothic:wght@400;700;800&display=swap');\n" + read('web/css/style.css') + `
.preview-bar { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 8px max(16px, 5vw);
  background: #fff4d6; color: #5c4400; font-size: 13px; border-bottom: 1px solid #ecd9a0; }
.preview-bar select { width: auto; padding: 2px 6px; font-size: 13px; }
pre.sms { white-space: pre-wrap; background: var(--head); padding: 12px; border-radius: 6px; font: 14px/1.6 inherit; margin: 0; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { --bg: #14171d; --card: #1d222b; --text: #e7eaf0; --muted: #9aa4b5; --line: #343b48; --head: #262d38; }
  :root:not([data-theme="light"]) input, :root:not([data-theme="light"]) select { background: #14171d; }
  :root:not([data-theme="light"]) .preview-bar { background: #3a3010; color: #f3e2a8; border-color: #5c4c1a; }
  :root:not([data-theme="light"]) tr.sum th, :root:not([data-theme="light"]) tr.sum td { background: #3a3510; }
  :root:not([data-theme="light"]) th.grp { background: #25321f; }
}
:root[data-theme="dark"] { --bg: #14171d; --card: #1d222b; --text: #e7eaf0; --muted: #9aa4b5; --line: #343b48; --head: #262d38; }
:root[data-theme="dark"] input, :root[data-theme="dark"] select { background: #14171d; }
:root[data-theme="dark"] .preview-bar { background: #3a3010; color: #f3e2a8; border-color: #5c4c1a; }
:root[data-theme="dark"] tr.sum th, :root[data-theme="dark"] tr.sum td { background: #3a3510; }
:root[data-theme="dark"] th.grp { background: #25321f; }
`;

const out = `<title>헌금 집계 미리보기</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
${css}</style>
<div class="preview-bar">
  <strong>미리보기</strong>
  <span>가짜 데이터로 동작하며 로그인 없이 열립니다. 바꾼 내용은 새로고침하면 사라집니다.</span>
  <label style="margin:0">역할·화면 바꿔 보기
    <select id="preview-role">
      <option value="admin">관리자</option><option value="clerk">집계부</option>
      <option value="viewer">임원</option><option value="pending">승인 대기</option>
      <option value="link:invite">초대 링크를 받은 사람 화면</option><option value="link:recovery">재발급 링크를 받은 사람 화면</option>
    </select>
  </label>
</div>
${body}
<script>window.__DEMO__ = ${JSON.stringify(demo).replace(/</g, '\\u003c')};
window.__DEMO__.cid = (code) => window.__DEMO__.categories.find((c) => c.code === code).id;</script>
<script type="module">
{
${core}
const { setupReports, renderDashboard, renderSettlement } = ${reports};
const { setupUpload, renderUpload } = ${upload};
const { setupLookup, renderLookup } = ${iife('web/js/lookup.js', 'setupLookup, renderLookup')};
const { setupCount, renderCount } = ${iife('web/js/count.js', 'setupCount, renderCount')};
const { setupSms, renderSms } = ${iife('web/js/sms.js', 'setupSms, renderSms')};
const { setupLogs, renderLogs } = ${iife('web/js/logs.js', 'setupLogs, renderLogs')};
${preview}
${app}
}
</script>
`;
mkdirSync(new URL('../preview/', import.meta.url), { recursive: true });
const final = out.replace('document.body.append(a); a.click(); a.remove();',
  "toast('미리보기 창에서는 파일 저장이 막혀 있습니다. 실제 프로그램에서는 메모장 파일로 저장됩니다.'); return;").replaceAll('onclick: () => window.print()',
  "onclick: () => toast('미리보기 창에서는 인쇄가 막혀 있습니다. PC의 실제 프로그램(localhost:8000)에서 눌러 주세요.')");
const final2 = must(final, '}).from(box).save();',
  "}).from(box).toPdf().get('pdf').then((pdf) => { window.__lastPdf = pdf.output('datauristring'); toast(`PDF ${pdf.internal.getNumberOfPages()}쪽을 만들었습니다. 미리보기 창에서는 파일 저장이 막혀 있어 실제 프로그램에서만 내려받아집니다.`); });");
writeFileSync(new URL('../preview/preview.html', import.meta.url), final2);
console.log('preview/preview.html', out.length, 'bytes');

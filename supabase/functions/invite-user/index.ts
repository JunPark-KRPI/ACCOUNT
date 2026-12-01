// 초대 링크 만들기 (Supabase Edge Function: invite-user)
// 관리자만 부를 수 있다. 브라우저에는 service_role 키를 두지 않고, 이 함수 안(서버)에서만 쓴다.
//
// 요청 본문(JSON)
//   새 계정:  { "mode": "invite", "email": "...", "display_name": "...", "affiliation": "...", "role": "clerk" }
//   재발급:   { "mode": "recovery", "email": "..." }   (이미 있는 계정의 비밀번호 설정 링크)
// 응답: { "token_hash": "...", "type": "invite" | "recovery", "email": "..." }
//   화면에서 이 값으로 "사이트주소#join=token_hash&t=type" 링크를 만든다.
//   (Supabase 원래 링크를 그대로 카톡에 보내면, 카톡 미리보기가 먼저 열어 1회용 링크를 써 버릴 수 있음)
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['admin', 'clerk', 'viewer', 'pending'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  console.log('[invite-user] 요청 도착', req.method);
  if (req.method !== 'POST') return reply(405, { error: 'POST 만 됩니다' });
  try {
    const url = Deno.env.get('SUPABASE_URL');
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) {
      console.error('[invite-user] 환경변수 없음', { url: !!url, key: !!key });
      return reply(500, { error: '서버 함수에 SUPABASE_SERVICE_ROLE_KEY 가 없습니다. Edge Functions > Secrets 를 확인하세요.' });
    }
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

    // 1) 부른 사람이 로그인한 관리자인지 확인
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: who, error: whoErr } = await admin.auth.getUser(jwt);
    if (whoErr || !who?.user) {
      console.error('[invite-user] 로그인 확인 실패', { hasToken: jwt.length > 0, tokenParts: jwt.split('.').length, err: whoErr?.message });
      return reply(401, { error: `로그인 확인 실패: ${whoErr?.message || '로그인 정보가 전달되지 않았습니다'} (로그아웃 후 다시 로그인해 보세요)` });
    }
    const { data: me, error: meErr } = await admin.from('profiles').select('role').eq('id', who.user.id).single();
    if (me?.role !== 'admin') {
      console.error('[invite-user] 관리자 아님', { user: who.user.id, role: me?.role, err: meErr?.message });
      return reply(403, { error: `관리자만 계정을 만들 수 있습니다. (현재 역할: ${me?.role ?? '확인 못 함'}${meErr ? ', ' + meErr.message : ''})` });
    }

    // 2) 입력 확인
    const b = await req.json().catch(() => ({}));
    const email = String(b.email || '').trim().toLowerCase();
    const mode = b.mode === 'recovery' ? 'recovery' : 'invite';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply(400, { error: '이메일 주소가 올바르지 않습니다.' });
    const role = ROLES.includes(b.role) ? b.role : 'pending';

    // 3) 링크 만들기 (invite 는 계정도 함께 만든다. 메일은 보내지 않음)
    const { data, error } = await admin.auth.admin.generateLink({ type: mode, email });
    if (error) {
      console.error('[invite-user] 링크 만들기 실패', error.message);
      const m = error.message || '';
      if (/already|registered|exists/i.test(m)) return reply(409, { error: '이미 가입된 이메일입니다. 목록에서 그 사용자의 "링크 재발급"을 누르세요.', code: 'exists' });
      if (/not found|no user/i.test(m)) return reply(404, { error: '그 이메일로 된 계정이 없습니다.' });
      return reply(400, { error: m });
    }

    // 4) 새 계정이면 이름·소속·역할을 바로 적어 둔다
    if (mode === 'invite') {
      const { error: pe } = await admin.from('profiles').upsert({
        id: data.user.id, email,
        display_name: String(b.display_name || '').trim() || null,
        affiliation: String(b.affiliation || '').trim() || null,
        role,
      }, { onConflict: 'id' });
      if (pe) return reply(500, { error: '계정은 만들었지만 이름·역할을 저장하지 못했습니다: ' + pe.message, token_hash: data.properties.hashed_token, type: mode, email });
    }
    return reply(200, { token_hash: data.properties.hashed_token, type: mode, email });
  } catch (e) {
    return reply(500, { error: String((e as Error)?.message || e) });
  }
});

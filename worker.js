async function hashPin(name, pin) {
  const data = new TextEncoder().encode(`hogwarts30:${name.trim().toLowerCase()}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(ba, bb);
  }
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS members (
      name TEXT PRIMARY KEY,
      pin_hash TEXT NOT NULL,
      house TEXT NOT NULL DEFAULT 'gryffindor',
      room_id TEXT NOT NULL DEFAULT '404',
      xp INTEGER NOT NULL DEFAULT 0,
      room_img TEXT NOT NULL DEFAULT '',
      room_note TEXT NOT NULL DEFAULT '',
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS club_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      settings_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
  ]);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (!path.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not Found', { status: 404 });
    }

    try {
      if (path === '/api/health' && request.method === 'GET') {
        return json({ ok: true, mode: 'cloudflare-d1', ts: new Date().toISOString() });
      }

      await ensureSchema(env.DB);

      if (path === '/api/club' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT settings_json FROM club_settings WHERE id = 1').first();
        return json({ settings: row ? JSON.parse(row.settings_json) : null });
      }

      if (path === '/api/club' && request.method === 'PUT') {
        const body = await request.json();
        if (!body || typeof body.settings !== 'object') return json({ error: 'Invalid settings' }, 400);
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO club_settings (id, settings_json, updated_at) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`
        ).bind(JSON.stringify(body.settings), now).run();
        console.log(JSON.stringify({ event: 'club_settings_updated', ts: now }));
        return json({ ok: true });
      }

      if (path === '/api/castle' && request.method === 'GET') {
        const rows = await env.DB.prepare(
          'SELECT name, house, room_id AS roomId, xp, room_img AS roomImg, room_note AS roomNote, updated_at AS updatedAt FROM members ORDER BY updated_at DESC LIMIT 60'
        ).all();
        return json({ members: rows.results || [] });
      }

      if (path === '/api/member/login' && request.method === 'POST') {
        const body = await request.json();
        const name = String(body?.name || '').trim().slice(0, 24);
        const pin = String(body?.pin || '').trim();
        if (!name || pin.length < 4) return json({ error: '닉네임과 4자리 이상 PIN을 입력해주세요.' }, 400);

        const pinHash = await hashPin(name, pin);
        const existing = await env.DB.prepare('SELECT pin_hash, state_json FROM members WHERE name = ?').bind(name).first();
        if (!existing) {
          return json({ ok: true, isNew: true, state: null });
        }
        if (!timingSafeEqualHex(existing.pin_hash, pinHash)) {
          return json({ error: '이미 등록된 닉네임이며 PIN 번호가 일치하지 않습니다.' }, 401);
        }
        return json({ ok: true, isNew: false, state: JSON.parse(existing.state_json) });
      }

      if (path === '/api/member/save' && request.method === 'PUT') {
        const body = await request.json();
        const name = String(body?.name || '').trim().slice(0, 24);
        const pin = String(body?.pin || '').trim();
        if (!name || pin.length < 4 || !body?.state) return json({ error: '필수 항목이 누락되었습니다.' }, 400);

        const pinHash = await hashPin(name, pin);
        const existing = await env.DB.prepare('SELECT pin_hash FROM members WHERE name = ?').bind(name).first();
        if (existing && !timingSafeEqualHex(existing.pin_hash, pinHash)) {
          return json({ error: 'PIN 인증에 실패했습니다.' }, 401);
        }

        const now = new Date().toISOString();
        const house = String(body.house || 'gryffindor').slice(0, 20);
        const roomId = String(body.roomId || '404').slice(0, 10);
        const xp = Number(body.xp) || 0;
        const roomImg = String(body.roomImg || '').slice(0, 450000);
        const roomNote = String(body.roomNote || '').slice(0, 160);
        const stateJson = JSON.stringify(body.state);

        await env.DB.prepare(
          `INSERT INTO members (name, pin_hash, house, room_id, xp, room_img, room_note, state_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(name) DO UPDATE SET
             house = excluded.house,
             room_id = excluded.room_id,
             xp = excluded.xp,
             room_img = excluded.room_img,
             room_note = excluded.room_note,
             state_json = excluded.state_json,
             updated_at = excluded.updated_at`
        ).bind(name, pinHash, house, roomId, xp, roomImg, roomNote, stateJson, now).run();

        console.log(JSON.stringify({ event: 'member_saved', name, roomId, house, xp, ts: now }));
        return json({ ok: true, updatedAt: now });
      }

      return json({ error: 'API route not found' }, 404);
    } catch (err) {
      console.error(JSON.stringify({ event: 'api_error', path, error: String(err) }));
      return json({ error: '서버 처리 중 오류가 발생했습니다.' }, 500);
    }
  }
};

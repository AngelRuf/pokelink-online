import { redisStore } from '../lib/room-store.mjs';
import { roomHandler } from '../lib/rooms.mjs';

let handle;

async function dispatch(request) {
  if (!handle) {
    const { UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, POKELINK_REDIS_NAMESPACE, VERCEL_ENV } = process.env;
    try {
      handle = roomHandler({
        store: redisStore({
          endpoint: UPSTASH_REDIS_REST_URL,
          token: UPSTASH_REDIS_REST_TOKEN,
          namespace: POKELINK_REDIS_NAMESPACE ?? 'pokelink:' + (VERCEL_ENV ?? 'development'),
        }),
      });
    } catch {
      return Response.json({ error: 'Las salas requieren conectar Upstash Redis en Vercel.' }, {
        status: 503, headers: { 'Cache-Control': 'no-store' },
      });
    }
  }
  const query = new URL(request.url).searchParams;
  const code = query.get('room');
  const path = '/api/rooms' + (code ? '/' + code + (query.get('roomJoin') === '1' ? '/join' : '') : '');
  const client = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim();
  return handle(request, { path, client });
}

export { dispatch as GET, dispatch as POST, dispatch as PATCH, dispatch as DELETE };

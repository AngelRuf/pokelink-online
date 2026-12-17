import { createHmac } from 'node:crypto';

export function iceServers(member, env = process.env) {
  const servers = [{ urls: 'stun:stun.cloudflare.com:3478' }];
  const urls = env.POKELINK_TURN_URLS?.split(',').map(value => value.trim()).filter(Boolean);
  if (env.POKELINK_TURN_SECRET && urls?.length &&
      urls.every(url => /^turns?:[a-z0-9.:[\]-]+(?:\?transport=(udp|tcp))?$/i.test(url))) {
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const username = expires + ':' + member.id;
    const credential = createHmac('sha1', env.POKELINK_TURN_SECRET).update(username).digest('base64');
    servers.push({ urls, username, credential });
  }
  return servers;
}

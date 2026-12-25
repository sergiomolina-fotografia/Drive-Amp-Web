// api/resolve.js — resuelve enlaces de Drive (API oficial v3 si hay GOOGLE_API_KEY, o embeddedfolderview autónomo sin API Key)
export const config = { maxDuration: 60 };

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MAX_DEPTH = 3;
const AUDIO_EXT = /\.(mp3|m4a|wav|flac|ogg|oga|opus|aac|weba|wma|mp4a)$/i;

const idFromLink = (link) => {
  const f = link.match(/\/folders\/([A-Za-z0-9_-]{10,})/)
    || (link.includes('embeddedfolderview') && link.match(/[?&]id=([A-Za-z0-9_-]{10,})/));
  if (f) return { id: f[1], kind: 'folder' };
  const file = link.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || link.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (file) return { id: file[1], kind: 'file' };
  const bare = link.match(/^([A-Za-z0-9_-]{10,})$/);
  if (bare) return { id: bare[1], kind: 'unknown' };
  return null;
};

const keyFromLink = (link) => (link.match(/[?&]resourcekey=([A-Za-z0-9_-]+)/i) || [])[1] || null;

function decodeHtml(raw) {
  return String(raw || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function apiGet(url, headers) {
  const r = await fetch(url, { headers });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && data.error.message) || ('HTTP ' + r.status));
  return data;
}

async function listFolderApi(folderId, key, rk, seen, out, depth) {
  if (depth > MAX_DEPTH) return;
  const headers = rk ? { 'X-Goog-Drive-Resource-Keys': `${folderId}/${rk}` } : {};
  const subfolders = [];
  let pageToken = null;
  do {
    const p = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken, files(id,name,mimeType)',
      pageSize: '1000',
      key,
    });
    if (pageToken) p.set('pageToken', pageToken);
    const data = await apiGet(FILES + '?' + p.toString(), headers);
    for (const f of data.files || []) {
      if (f.mimeType === FOLDER_MIME) { subfolders.push(f.id); continue; }
      if (seen.has(f.id)) continue;
      if (!/^audio\//i.test(f.mimeType) && !AUDIO_EXT.test(f.name)) continue;
      seen.add(f.id);
      const cleanName = f.name.replace(AUDIO_EXT, '').trim() || f.name;
      out.push({ id: f.id, title: cleanName, name: f.name, streamUrl: `/api/stream?id=${f.id}` });
    }
    pageToken = data.nextPageToken || null;
  } while (pageToken);
  for (const sf of subfolders) await listFolderApi(sf, key, null, seen, out, depth + 1);
}

async function inspectEmbeddedFolder(folderId, rk) {
  const rkParam = rk ? `&resourcekey=${encodeURIComponent(rk)}` : '';
  const r = await fetch(
    `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}${rkParam}#list`,
    {
      headers: { 'User-Agent': UA, 'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8' },
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!r.ok) return null;
  const html = await r.text();
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtml(titleMatch[1]).replace(/\s*[-–|]\s*Google\s+Drive\s*$/i, '').trim() : '';
  if (!title || /^(google drive|iniciar sesi|sign in)/i.test(title)) return null;

  const folders = [];
  const tracks = [];
  const seen = new Set();
  const parts = html.split('<div class="flip-entry"');
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    const entryId = (chunk.match(/id="entry-([A-Za-z0-9_-]+)"/) || [])[1];
    if (!entryId || seen.has(entryId)) continue;
    seen.add(entryId);

    const href = decodeHtml((chunk.match(/<a\s+href="([^"]+)"/) || [])[1] || '');
    const entryTitle = decodeHtml((chunk.match(/<div class="flip-entry-title">([\s\S]*?)<\/div>/) || [])[1] || '') || 'Elemento Drive';
    const entryRk = keyFromLink(href);
    const isFolder = href.includes('/drive/folders/') || chunk.includes('drive-sprite-folder') || chunk.includes('aria-label="Folder"');

    if (isFolder) {
      const rkSuffix = entryRk ? `?resourcekey=${encodeURIComponent(entryRk)}` : '';
      folders.push({
        id: entryId,
        title: entryTitle,
        url: `https://drive.google.com/drive/folders/${entryId}${rkSuffix}`,
        isFolder: true,
      });
    } else if (chunk.includes('type/audio/') || AUDIO_EXT.test(entryTitle)) {
      const cleanName = entryTitle.replace(AUDIO_EXT, '').trim() || entryTitle;
      tracks.push({
        id: entryId,
        title: cleanName,
        name: entryTitle,
        streamUrl: `/api/stream?id=${entryId}`,
        isFolder: false,
      });
    }
  }
  return { title, folders, tracks };
}

async function resolveFolderFallback(folderId, rk, seen, out, browse) {
  const info = await inspectEmbeddedFolder(folderId, rk);
  if (!info) return null;
  if (browse) return info;

  for (const t of info.tracks) {
    if (!seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  }
  // Si hay subcarpetas (ej. CD1, CD2), recolectamos también el primer nivel
  for (const sf of info.folders.slice(0, 8)) {
    const sfRk = keyFromLink(sf.url);
    const sub = await inspectEmbeddedFolder(sf.id, sfRk);
    if (sub) {
      for (const t of sub.tracks) {
        if (!seen.has(t.id)) {
          seen.add(t.id);
          out.push(t);
        }
      }
    }
  }
  return info;
}

async function resolveSingleFileFallback(fileId) {
  const r = await fetch(`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8' },
    signal: AbortSignal.timeout(6000),
  });
  let name = 'Pista de Drive';
  if (r.ok) {
    const html = await r.text();
    const m = html.match(/<title>([\s\S]*?)<\/title>/i);
    if (m) {
      const parsed = decodeHtml(m[1])
        .replace(/\s*[-–|]\s*Google\s+Drive\s*$/i, '')
        .replace(AUDIO_EXT, '')
        .trim();
      if (parsed && !/^(google drive|iniciar sesi|sign in)/i.test(parsed)) name = parsed;
    }
  }
  return { id: fileId, title: name, name, streamUrl: `/api/stream?id=${fileId}` };
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const key = process.env.GOOGLE_API_KEY || null;

  let links = [];
  let browse = false;
  try {
    let b = await readBody(req);
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch {} }
    if (b && typeof b === 'object') {
      const root = b.json && typeof b.json === 'object' ? b.json : b;
      browse = !!root.browse;
      if (Array.isArray(root.links)) links = root.links;
      else if (typeof root.url === 'string') links = [root.url];
    }
  } catch {}
  if (!links.length && req.query.url) links = [req.query.url];
  if (req.query.browse === '1' || req.query.browse === 'true') browse = true;

  links = links.map((s) => String(s).trim()).filter(Boolean);
  if (!links.length || (links.length === 1 && links[0] === 'ping')) {
    return res.status(200).json({ ok: true, tracks: [] });
  }

  // Modo exploración de una carpeta (devuelve subcarpetas navegables + pistas directas)
  if (browse && links.length === 1) {
    const hit = idFromLink(links[0]);
    if (!hit) return res.status(400).json({ error: 'Enlace no reconocido.' });
    const rk = keyFromLink(links[0]);
    const info = await inspectEmbeddedFolder(hit.id, rk);
    if (!info) return res.status(404).json({ error: 'Carpeta vacía, privada o inaccesible.' });
    return res.status(200).json({
      type: 'browse',
      title: info.title,
      folders: info.folders,
      tracks: info.tracks,
    });
  }

  const tracks = [];
  const seen = new Set();
  const warnings = [];

  for (const link of links) {
    const hit = idFromLink(link);
    if (!hit) { warnings.push('Enlace no reconocido: ' + link.slice(0, 50)); continue; }
    const rk = keyFromLink(link);

    try {
      if (hit.kind === 'file') {
        if (key) {
          try {
            const f = await apiGet(`${FILES}/${hit.id}?fields=id,name,mimeType&key=${key}`,
              rk ? { 'X-Goog-Drive-Resource-Keys': `${hit.id}/${rk}` } : {});
            if (!seen.has(f.id)) {
              seen.add(f.id);
              const cleanName = f.name.replace(AUDIO_EXT, '').trim() || f.name;
              tracks.push({ id: f.id, title: cleanName, name: f.name, streamUrl: `/api/stream?id=${f.id}` });
              continue;
            }
          } catch {}
        }
        if (!seen.has(hit.id)) {
          seen.add(hit.id);
          tracks.push(await resolveSingleFileFallback(hit.id));
        }
      } else {
        let resolvedByApi = false;
        if (key) {
          try {
            await listFolderApi(hit.id, key, rk, seen, tracks, 0);
            resolvedByApi = true;
          } catch {}
        }
        if (!resolvedByApi) {
          const info = await resolveFolderFallback(hit.id, rk, seen, tracks, false);
          if (!info && hit.kind === 'unknown' && !seen.has(hit.id)) {
            seen.add(hit.id);
            tracks.push(await resolveSingleFileFallback(hit.id));
          }
        }
      }
    } catch (e) {
      warnings.push(`${link.slice(0, 45)}: ${e.message}`);
    }
  }

  if (!tracks.length) {
    return res.status(404).json({
      error: warnings.length ? warnings.join(' · ') : 'No se encontraron audios en esos enlaces.',
      warnings,
    });
  }
  return res.status(200).json({ type: 'links', count: tracks.length, tracks, warnings });
}

// api/search.js — busca carpetas públicas de Drive por nombre (CSE + Brave + Bing + Google + embeddedfolderview)
export const config = { maxDuration: 30 };

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const FOLDER_RE = /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{15,})/;
const AUDIO_EXT = /\.(mp3|m4a|wav|flac|ogg|oga|opus|aac|weba|wma)$/i;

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

async function fetchText(url, timeoutMs = 6000) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  }
}

function extractIdsFromHtml(html, outSet) {
  if (!html) return;
  let decoded = html;
  try { decoded = decodeURIComponent(html); } catch {}
  for (const m of decoded.matchAll(new RegExp(FOLDER_RE.source, 'g'))) {
    if (m[1] && m[1].length >= 15) outSet.add(m[1]);
  }
}

async function inspectFolder(id) {
  const html = await fetchText(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}#list`, 6000);
  if (!html) return null;
  const m = html.match(/<title>([\s\S]*?)<\/title>/i);
  const title = m ? decodeHtml(m[1]).replace(/\s*[-–|]\s*Google\s+Drive\s*$/i, '').trim() : '';
  if (!title || /^(google drive|iniciar sesi|sign in)/i.test(title)) return null;

  const parts = html.split('<div class="flip-entry"');
  let audioCount = 0;
  let subFolderCount = 0;
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    const href = (chunk.match(/<a\s+href="([^"]+)"/) || [])[1] || '';
    const entryTitle = decodeHtml((chunk.match(/<div class="flip-entry-title">([\s\S]*?)<\/div>/) || [])[1] || '');
    const isFolder = href.includes('/drive/folders/') || chunk.includes('drive-sprite-folder') || chunk.includes('aria-label="Folder"');
    if (isFolder) subFolderCount++;
    else if (chunk.includes('type/audio/') || AUDIO_EXT.test(entryTitle)) audioCount++;
  }

  const suffix = audioCount > 0 && subFolderCount > 0
    ? ` (${audioCount} pistas, ${subFolderCount} carpetas)`
    : audioCount > 0
      ? ` (${audioCount} pistas)`
      : subFolderCount > 0
        ? ` (${subFolderCount} carpetas)`
        : '';

  return {
    id,
    title: `${title}${suffix}`,
    url: `https://drive.google.com/drive/folders/${id}`,
    score: audioCount * 10 + subFolderCount,
    hasMusic: audioCount > 0 || subFolderCount > 0,
  };
}

async function viaCse(q, key, cx) {
  const url = 'https://www.googleapis.com/customsearch/v1?num=10'
    + '&q=' + encodeURIComponent('site:drive.google.com/drive/folders ' + q)
    + '&key=' + encodeURIComponent(key) + '&cx=' + encodeURIComponent(cx);
  const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
  const d = await r.json();
  if (!r.ok) throw new Error((d.error && d.error.message) || 'Error de Custom Search');
  return (d.items || []).map((i) => (i.link.match(FOLDER_RE) || [])[1]).filter(Boolean);
}

async function viaSerper(q, apiKey) {
  const queries = [
    `"drive.google.com/drive/folders" ${q}`,
    `drive.google.com/drive/folders ${q}`,
    `drive.google.com carpetas ${q} mp3`,
  ];
  let lastErr = null;
  const found = [];

  for (const queryText of queries) {
    try {
      const r = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          q: queryText,
          gl: 'ar',
          hl: 'es',
          num: 20,
        }),
        signal: AbortSignal.timeout(7000),
      });
      const d = await r.json();
      if (!r.ok) {
        lastErr = new Error(d.message || d.error || `HTTP ${r.status}`);
        // If free plan blocks this query pattern, try the next simpler query
        if (/pattern|not allowed|free/i.test(lastErr.message)) continue;
        throw lastErr;
      }
      for (const item of d.organic || []) {
        const blob = `${item.link || ''} ${item.snippet || ''} ${item.title || ''}`;
        for (const m of blob.matchAll(new RegExp(FOLDER_RE.source, 'g'))) {
          if (m[1] && m[1].length >= 15) found.push(m[1]);
        }
      }
      if (found.length) return found;
    } catch (e) {
      lastErr = e;
    }
  }

  if (!found.length && lastErr) throw lastErr;
  return found;
}

async function viaBraveApi(q, key) {
  const url = 'https://api.search.brave.com/res/v1/web/search?count=20&q='
    + encodeURIComponent(`site:drive.google.com/drive/folders ${q}`);
  const r = await fetch(url, {
    headers: { 'X-Subscription-Token': key, 'Accept': 'application/json' },
    signal: AbortSignal.timeout(7000),
  });
  const d = await r.json();
  if (!r.ok) throw new Error((d.error && d.error.detail) || `Brave API HTTP ${r.status}`);
  const list = (d.web && d.web.results) || [];
  return list.map((i) => (String(i.url || '').match(FOLDER_RE) || [])[1]).filter(Boolean);
}

async function viaTavily(q, key) {
  const r = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`,
    },
    body: JSON.stringify({
      query: `${q} drive folders`,
      search_depth: 'basic',
      max_results: 20,
      include_domains: ['drive.google.com'],
    }),
    signal: AbortSignal.timeout(9000),
  });
  const d = await r.json();
  if (!r.ok) {
    const raw = d.detail || d.error || d;
    const msg = typeof raw === 'string' ? raw : (raw.error || JSON.stringify(raw));
    throw new Error(`${msg} (HTTP ${r.status})`);
  }
  const found = [];
  for (const item of d.results || []) {
    const blob = `${item.url || ''} ${item.content || ''} ${item.title || ''}`;
    for (const m of blob.matchAll(new RegExp(FOLDER_RE.source, 'g'))) {
      if (m[1] && m[1].length >= 15) found.push(m[1]);
    }
  }
  return found;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let q = req.query.q || req.query.query;
  if (!q && req.body) {
    let b = req.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch {} }
    if (b) q = b.query || (b.json && b.json.query);
  }
  q = String(q || '').trim();
  if (q.length < 2) return res.status(400).json({ error: 'Consulta muy corta.' });

  const cleanEnv = (v) => String(v || '').trim().replace(/^["']|["']$/g, '');
  const key = cleanEnv(process.env.GOOGLE_API_KEY);
  const cx = cleanEnv(process.env.GOOGLE_CSE_ID);
  const serperKey = cleanEnv(process.env.SERPER_API_KEY);
  const braveKey = cleanEnv(process.env.BRAVE_SEARCH_API_KEY);
  const tavilyKey = cleanEnv(process.env.TAVILY_API_KEY);
  const ids = new Set();
  const notes = [];

  const qAudio = encodeURIComponent(`site:drive.google.com/drive/folders ${q} mp3 OR audio OR music`);
  const qPlain = encodeURIComponent(`site:drive.google.com/drive/folders ${q}`);

  const jobs = [];
  if (tavilyKey) {
    jobs.push(viaTavily(q, tavilyKey).then((list) => list.forEach((id) => ids.add(id))).catch((e) => notes.push('Tavily: ' + e.message)));
  }
  if (serperKey) {
    jobs.push(viaSerper(q, serperKey).then((list) => list.forEach((id) => ids.add(id))).catch((e) => notes.push('Serper: ' + e.message)));
  }
  if (braveKey) {
    jobs.push(viaBraveApi(q, braveKey).then((list) => list.forEach((id) => ids.add(id))).catch((e) => notes.push('BraveAPI: ' + e.message)));
  }
  if (key && cx) {
    jobs.push(viaCse(q, key, cx).then((list) => list.forEach((id) => ids.add(id))).catch((e) => notes.push('CSE: ' + e.message)));
  }

  // Respaldo por scraping directo cuando no hay keys o devuelven pocos resultados
  jobs.push(
    fetchText(`https://search.brave.com/search?q=${qAudio}`, 7000).then((h) => extractIdsFromHtml(h, ids)),
    fetchText(`https://search.brave.com/search?q=${qPlain}`, 7000).then((h) => extractIdsFromHtml(h, ids)),
    fetchText(`https://www.bing.com/search?q=${qPlain}&count=25`, 6000).then((h) => extractIdsFromHtml(h, ids)),
    fetchText(`https://www.google.com/search?num=25&hl=es&q=${qPlain}`, 6000).then((h) => extractIdsFromHtml(h, ids)),
  );

  await Promise.allSettled(jobs);

  if (!ids.size) {
    if (!tavilyKey && !serperKey && !braveKey && !(key && cx)) {
      notes.push('Los buscadores bloquearon el scraping del servidor. Configurá TAVILY_API_KEY, SERPER_API_KEY, BRAVE_SEARCH_API_KEY o GOOGLE_API_KEY+GOOGLE_CSE_ID en Vercel.');
    }
    return res.status(200).json({ results: [], notes: notes.length ? notes : ['Sin resultados.'] });
  }

  const inspected = (await Promise.all([...ids].slice(0, 14).map(inspectFolder))).filter(Boolean);
  inspected.sort((a, b) => (b.hasMusic - a.hasMusic) || (b.score - a.score));

  const results = inspected.map(({ id, title, url }) => ({ id, title, url }));
  return res.status(200).json({ results, notes });
}

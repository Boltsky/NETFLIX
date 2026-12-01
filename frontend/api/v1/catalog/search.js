const TMDB_API_KEYS = [
  ...(process.env.TMDB_API_KEY ? [process.env.TMDB_API_KEY] : []),
  '8265bd1679663a7ea12ac168da84d2e8'
];

const FRAMEX_API = 'https://api.framextv.pro';

async function fetchJsonWithTimeout(url, timeoutMs = 3500) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    clearTimeout(tid);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    clearTimeout(tid);
    return null;
  }
}

function mapSearchItem(raw, fallbackType = 'movie') {
  const isTv =
    raw.media_type === 'tv' ||
    raw.first_air_date !== undefined ||
    raw.number_of_seasons !== undefined ||
    Boolean(raw.name && !raw.title);
  const isAnime = Array.isArray(raw.genre_ids) && raw.genre_ids.includes(16);
  const type = isTv ? (isAnime ? 'anime' : 'tv') : isAnime ? 'anime' : raw.type || fallbackType;

  const poster = raw.poster_path
    ? `https://image.tmdb.org/t/p/w342${raw.poster_path}`
    : raw.poster || undefined;
  const backdrop = raw.backdrop_path
    ? `https://image.tmdb.org/t/p/w780${raw.backdrop_path}`
    : raw.backdrop || poster;
  const year = raw.release_date
    ? String(raw.release_date).slice(0, 4)
    : raw.first_air_date
    ? String(raw.first_air_date).slice(0, 4)
    : raw.year;

  const voteCount = Number(raw.vote_count || 0);
  const pop = Math.min(200, Number(raw.popularity || 0));

  return {
    id: String(raw.id),
    title: raw.title || raw.name || 'Untitled',
    type,
    rating: raw.vote_average ? String(Number(raw.vote_average).toFixed(1)) : undefined,
    year,
    poster,
    backdrop,
    overview: raw.overview || '',
    genres: [],
    _score: pop * 4 + (voteCount >= 50 ? 180 : voteCount >= 5 ? 60 : 0) + (poster ? 60 : 0)
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');

  const q = String(req.query?.q || req.query?.query || '').trim();
  if (!q) {
    return res.status(200).json({ success: true, query: '', results: [] });
  }

  const key = TMDB_API_KEYS[0];
  const encodedQ = encodeURIComponent(q);

  try {
    const [multiData, movieData, tvData, framexData] = await Promise.all([
      fetchJsonWithTimeout(
        `https://api.themoviedb.org/3/search/multi?api_key=${key}&language=en-US&include_adult=false&page=1&query=${encodedQ}`,
        3500
      ),
      q.length <= 3
        ? fetchJsonWithTimeout(
            `https://api.themoviedb.org/3/search/movie?api_key=${key}&language=en-US&include_adult=false&page=1&query=${encodedQ}`,
            3000
          )
        : Promise.resolve(null),
      q.length <= 3
        ? fetchJsonWithTimeout(
            `https://api.themoviedb.org/3/search/tv?api_key=${key}&language=en-US&include_adult=false&page=1&query=${encodedQ}`,
            3000
          )
        : Promise.resolve(null),
      fetchJsonWithTimeout(`${FRAMEX_API}/api/search?q=${encodedQ}`, 2200)
    ]);

    const rawCandidates = [];

    if (Array.isArray(multiData?.results)) {
      for (const item of multiData.results) {
        if (!item) continue;
        if (item.media_type === 'person' && Array.isArray(item.known_for)) {
          for (const credit of item.known_for) {
            if (credit && (credit.media_type === 'movie' || credit.media_type === 'tv')) {
              rawCandidates.push({ raw: credit, type: credit.media_type, fromPerson: true });
            }
          }
        } else if (item.media_type === 'movie' || item.media_type === 'tv' || !item.media_type) {
          rawCandidates.push({ raw: item, type: item.media_type || 'movie' });
        }
      }
    }

    if (Array.isArray(movieData?.results)) {
      for (const item of movieData.results) {
        if (item) rawCandidates.push({ raw: item, type: 'movie' });
      }
    }

    if (Array.isArray(tvData?.results)) {
      for (const item of tvData.results) {
        if (item) rawCandidates.push({ raw: item, type: 'tv' });
      }
    }

    if (Array.isArray(framexData?.results)) {
      for (const item of framexData.results) {
        if (item && item.id) {
          rawCandidates.push({ raw: item, type: item.type || 'movie' });
        }
      }
    }

    const lowerQ = q.toLowerCase();
    const byId = new Map();
    for (const entry of rawCandidates) {
      if (!entry.raw?.id) continue;
      const mapped = mapSearchItem(entry.raw, entry.type);
      if (!mapped.title || mapped.title === 'Untitled') continue;

      const lowerTitle = mapped.title.toLowerCase();
      let matchBonus = 0;
      if (lowerTitle === lowerQ) matchBonus = 700;
      else if (lowerTitle.startsWith(lowerQ)) matchBonus = 360;
      else if (lowerTitle.split(/\s+/).some((w) => w.startsWith(lowerQ))) matchBonus = 220;
      else if (lowerTitle.includes(lowerQ)) matchBonus = 120;
      if (entry.fromPerson) matchBonus = Math.max(matchBonus, 340);

      mapped._score += matchBonus;
      const existing = byId.get(mapped.id);
      if (!existing || mapped._score > existing._score) {
        byId.set(mapped.id, mapped);
      }
    }

    const results = Array.from(byId.values())
      .sort((a, b) => b._score - a._score)
      .slice(0, 36)
      .map(({ _score, ...clean }) => clean);

    return res.status(200).json({ success: true, query: q, results });
  } catch (err) {
    return res.status(200).json({ success: true, query: q, results: [] });
  }
}

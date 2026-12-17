const GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const BLS_ICS_URL = "https://www.bls.gov/schedule/news_release/bls.ics";
const NEWS_CACHE_KEY = "gold_news_intelligence_v1";
const CALENDAR_CACHE_KEY = "gold_calendar_bls_official_v1";
const NEWS_TTL_SECONDS = 10 * 60;
const CALENDAR_TTL_SECONDS = 15 * 60;

const clean = (value, max = 500) => String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const parseTime = value => {
  const raw = String(value || "").trim();
  const gdelt = raw.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  const ms = gdelt ? Date.UTC(Number(gdelt[1]), Number(gdelt[2]) - 1, Number(gdelt[3]), Number(gdelt[4]), Number(gdelt[5]), Number(gdelt[6])) : Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
};
const goldTopics = [
  { key: "FED_RATES", terms: /\b(fed|federal reserve|fomc|powell|interest rate|rate cut|rate hike|monetary policy)\b/i, weight: 5 },
  { key: "INFLATION", terms: /\b(cpi|inflation|pce|consumer prices)\b/i, weight: 4 },
  { key: "US_DOLLAR", terms: /\b(us dollar|dollar index|dxy|treasury yields|bond yields|real yields)\b/i, weight: 4 },
  { key: "GEOPOLITICS", terms: /\b(war|invasion|missile|sanctions|ceasefire|iran|israel|ukraine|russia|middle east|strait of hormuz)\b/i, weight: 4 },
  { key: "CENTRAL_BANKS", terms: /\b(ecb|european central bank|bank of japan|boj|bank of england|central bank)\b/i, weight: 3 },
  { key: "GOLD_FLOWS", terms: /\b(gold|bullion|precious metals|central bank buying|gold etf)\b/i, weight: 3 },
  { key: "RISK_SENTIMENT", terms: /\b(recession|financial crisis|bank failure|market selloff|risk-off|safe haven)\b/i, weight: 3 }
];

function scoreArticle(article) {
  const text = clean((article.title || "") + " " + (article.seendate || "") + " " + (article.domain || ""));
  const topics = goldTopics.filter(topic => topic.terms.test(text)).map(topic => topic.key);
  const title = clean(article.title || article.name || "Actualité sans titre", 240);
  const directGold = /\b(gold|bullion|xauusd|precious metal)\b/i.test(title);
  const highSignal = topics.some(topic => ["FED_RATES", "GEOPOLITICS", "INFLATION", "US_DOLLAR"].includes(topic));
  const score = Math.min(10, topics.reduce((sum, key) => sum + (goldTopics.find(t => t.key === key)?.weight || 0), 0) + (directGold ? 2 : 0));
  return {
    title,
    url: clean(article.url || article.url_mobile || "", 1000),
    source: clean(article.domain || article.source || "GDELT", 120),
    publishedAt: parseTime(article.seendate || article.datetime || article.publishedAt),
    language: clean(article.language || "", 20) || null,
    topics,
    relevanceScore: score,
    priority: score >= 7 ? "HIGH" : score >= 4 ? "MEDIUM" : "LOW",
    potentialGoldImpact: topics.includes("US_DOLLAR") || topics.includes("FED_RATES") || topics.includes("INFLATION")
      ? "USD_TAUX_INFLATION_SENSIBLE"
      : topics.includes("GEOPOLITICS") || topics.includes("RISK_SENTIMENT")
        ? "RISQUE_REFUGE_POTENTIEL"
        : directGold ? "OR_DIRECT" : "A_CONFIRMER",
    direction: "NON_DETERMINE",
    note: "Pertinence thématique uniquement : le titre ne suffit pas à établir une causalité ni un sens de marché."
  };
}

async function fetchGdeltNews() {
  const url = new URL(GDELT_URL);
  url.searchParams.set("query", '("gold" OR "XAUUSD" OR "Federal Reserve" OR "US Treasury yields" OR "US dollar" OR inflation OR FOMC OR geopolitics OR sanctions)');
  url.searchParams.set("mode", "ArtList");
  url.searchParams.set("format", "json");
  url.searchParams.set("maxrecords", "50");
  url.searchParams.set("sort", "DateDesc");
  url.searchParams.set("timespan", "24h");
  const response = await fetch(url.toString(), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("GDELT HTTP " + response.status);
  const payload = await response.json();
  if (!Array.isArray(payload.articles)) throw new Error("Format GDELT invalide.");
  return payload.articles.map(scoreArticle).filter(item => item.title && item.url && item.relevanceScore >= 3);
}

async function fetchXNews(token) {
  const url = new URL("https://api.x.com/2/tweets/search/recent");
  url.searchParams.set("query", '(gold OR XAUUSD OR "Federal Reserve" OR FOMC OR inflation OR "US yields" OR geopolitics) -is:retweet lang:en');
  url.searchParams.set("max_results", "50");
  url.searchParams.set("tweet.fields", "created_at,lang,public_metrics");
  const response = await fetch(url.toString(), {
    headers: { authorization: "Bearer " + token, accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("X API HTTP " + response.status);
  const payload = await response.json();
  return (payload.data || []).map(post => scoreArticle({
    title: post.text, url: "https://x.com/i/web/status/" + post.id,
    domain: "X", seendate: post.created_at, language: post.lang
  })).filter(item => item.relevanceScore >= 3);
}

export async function getGoldNewsIntelligence(env, { forceRefresh = false } = {}) {
  const cachedRaw = await env.TP_STATE?.get(NEWS_CACHE_KEY);
  let cached = null;
  try { cached = cachedRaw ? JSON.parse(cachedRaw) : null; } catch { cached = null; }
  if (!forceRefresh && cached?.fetchedAt && Date.now() - cached.fetchedAt < NEWS_TTL_SECONDS * 1000) {
    return { ...cached, cache: "HIT" };
  }
  const sources = [], errors = [];
  let articles = [];
  try {
    articles = await fetchGdeltNews();
    sources.push({ name: "GDELT DOC 2.0", status: "OK", count: articles.length, url: "https://www.gdeltproject.org/" });
  } catch (error) {
    errors.push("GDELT: " + error.message);
    sources.push({ name: "GDELT DOC 2.0", status: "UNAVAILABLE", count: 0 });
  }
  const xToken = String(env.X_BEARER_TOKEN || "").trim();
  if (xToken) {
    try {
      const xArticles = await fetchXNews(xToken);
      articles = articles.concat(xArticles);
      sources.push({ name: "X API v2", status: "OK", count: xArticles.length });
    } catch (error) {
      errors.push("X: " + error.message);
      sources.push({ name: "X API v2", status: "ERROR", count: 0 });
    }
  } else {
    sources.push({ name: "X API v2", status: "NOT_CONFIGURED", count: 0, note: "Jeton développeur requis pour la recherche automatisée." });
  }
  const unique = new Map();
  for (const article of articles) {
    const key = article.url || article.title.toLowerCase();
    if (!unique.has(key)) unique.set(key, article);
  }
  const ranked = [...unique.values()].sort((a, b) =>
    b.relevanceScore - a.relevanceScore || (b.publishedAt || 0) - (a.publishedAt || 0)
  ).slice(0, 30);
  let aiSynthesis = null;
  if (ranked.length && env.AI?.run) {
    try {
      const evidence = ranked.slice(0, 12).map((item, index) => ({ id: index + 1, title: item.title, source: item.source, publishedAt: item.publishedAt ? new Date(item.publishedAt).toISOString() : null, url: item.url, topics: item.topics }));
      const generated = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", { messages: [
        { role: "system", content: "Tu es un analyste de veille macro XAUUSD. Analyse uniquement les titres et métadonnées fournis. Réponds en français, en 4 à 6 phrases maximum. Distingue faits rapportés, mécanismes possibles et incertitudes. N’invente aucun fait, chiffre, événement ou source. Ne prédis pas une hausse/baisse et ne donne aucun signal d’entrée. Si les titres sont insuffisants, dis-le. Termine par les identifiants des articles utilisés." },
        { role: "user", content: JSON.stringify(evidence) }
      ] });
      aiSynthesis = { status: "OK", model: "@cf/meta/llama-3.1-8b-instruct", text: clean(generated?.response || "", 1800), evidence };
    } catch (error) { aiSynthesis = { status: "UNAVAILABLE", reason: clean(error.message, 240) }; }
  } else {
    aiSynthesis = { status: "NOT_CONFIGURED", reason: "Cloudflare Workers AI indisponible." };
  }
  const result = {
    ok: sources.some(source => source.status === "OK"),
    status: sources.some(source => source.status === "OK") ? "OK" : "UNAVAILABLE",
    fetchedAt: Date.now(),
    cache: "MISS",
    sourceCount: sources.filter(source => source.status === "OK").length,
    sources, articleCount: ranked.length, articles: ranked,
    summary: ranked.length
      ? "Veille automatisée : " + ranked.filter(item => item.priority === "HIGH").length + " actualités à forte pertinence thématique. Le biais directionnel reste non déterminé."
      : "Aucune actualité exploitable récupérée.",
    aiSynthesis,
    errors,
    methodology: "Classement lexical multi-thèmes et dédoublonnage. Pas de lecture complète des articles ni de causalité directionnelle automatique."
  };
  if (env.TP_STATE) await env.TP_STATE.put(NEWS_CACHE_KEY, JSON.stringify(result), { expirationTtl: NEWS_TTL_SECONDS * 3 });
  return result;
}

function zonedLocalToUtc(year, month, day, hour, minute, zone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(guess));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const represented = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute));
  return guess + (guess - represented);
}

function parseBlsIcs(text) {
  const unfolded = String(text || "").replace(/\\r?\\n[ \\t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1).map(block => block.split("END:VEVENT")[0] || "");
  const relevant = [];
  for (const block of blocks) {
    const lines = block.split(/\\r?\\n/);
    const summaryLine = lines.find(line => line.startsWith("SUMMARY:"));
    if (!summaryLine) continue;
    const name = clean(summaryLine.slice(8), 180);
    if (!/(consumer price index|\\bCPI\\b|producer price index|\\bPPI\\b|employment situation|job openings|JOLTS|employment cost index|productivity and costs|real earnings)/i.test(name)) continue;
    const dateLine = lines.find(line => /^DTSTART(?:;[^:]*)?:/.test(line));
    if (!dateLine) continue;
    const [property, rawValue] = dateLine.split(":");
    const compact = rawValue.trim();
    let releaseMs = null;
    if (/^\\d{8}T\\d{6}Z$/.test(compact)) {
      releaseMs = Date.UTC(Number(compact.slice(0,4)), Number(compact.slice(4,6))-1, Number(compact.slice(6,8)), Number(compact.slice(9,11)), Number(compact.slice(11,13)), Number(compact.slice(13,15)));
    } else {
      const match = compact.match(/^(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(?:\\d{2})?$/);
      if (match) {
        const zoneMatch = property.match(/TZID=([^;:]+)/);
        const zone = zoneMatch?.[1] || "America/New_York";
        releaseMs = zonedLocalToUtc(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), zone);
      }
    }
    if (!Number.isFinite(releaseMs)) continue;
    relevant.push({
      id: "BLS:" + name + ":" + releaseMs,
      name, country: "USD", impact: "HIGH",
      goldImpact: "CRITIQUE",
      goldImpactReason: "Publication officielle américaine liée à l'inflation, à l'emploi ou aux coûts salariaux ; impact potentiel via les anticipations de taux et les rendements.",
      releaseAt: new Date(releaseMs).toISOString(),
      minutesUntil: Math.round((releaseMs - Date.now()) / 60000),
      sourceUrl: "https://www.bls.gov/schedule/news_release/"
    });
  }
  return relevant.sort((a, b) => Date.parse(a.releaseAt) - Date.parse(b.releaseAt));
}
export async function getFallbackGoldCalendar(env, { forceRefresh = false } = {}) {
  const cachedRaw = await env.TP_STATE?.get(CALENDAR_CACHE_KEY);
  let cached = null;
  try { cached = cachedRaw ? JSON.parse(cachedRaw) : null; } catch { cached = null; }
  if (!forceRefresh && cached?.fetchedAt && Date.now() - cached.fetchedAt < CALENDAR_TTL_SECONDS * 1000) {
    return { ...cached, cache: "HIT" };
  }
  try {
    const response = await fetch(BLS_ICS_URL, { headers: { accept: "text/calendar,text/plain" }, signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error("BLS calendar HTTP " + response.status);
    const ics = await response.text();
    if (!ics.includes("BEGIN:VCALENDAR") || !ics.includes("BEGIN:VEVENT")) throw new Error("Format ICS officiel BLS invalide.");
    const now = Date.now();
    const events = parseBlsIcs(ics);
    const activeEvent = events.find(event => Math.abs(Date.parse(event.releaseAt) - now) <= 15 * 60 * 1000) || null;
    const upcomingEvents = events.filter(event => Date.parse(event.releaseAt) > now).slice(0, 12);
    const result = {
      configured: false, coverage: "PARTIAL_OFFICIAL_US_RELEASES",
      status: "PARTIAL_OK", provider: "US Bureau of Labor Statistics official ICS",
      source: "Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/news_release/",
      fetchedAt: now, stale: false, cache: "MISS", eventCount: events.length,
      blackout: Boolean(activeEvent),
      riskLevel: activeEvent ? "FENETRE_ANNONCE" : upcomingEvents[0]?.minutesUntil <= 60 ? "ELEVE" : upcomingEvents.length ? "A_SURVEILLER" : "NORMAL",
      activeEvent, nextEvent: upcomingEvents[0] || null, upcomingEvents,
      events: events.slice(0, 40),
      safeToTrade: false,
      limitations: ["Calendrier officiel mais partiel : publications BLS uniquement.", "Ne remplace pas un calendrier macro mondial ni les annonces Fed, BEA ou BCE.", "Pas de consensus ni de résultat réel dans ce flux ICS."]
    };
    if (env.TP_STATE) await env.TP_STATE.put(CALENDAR_CACHE_KEY, JSON.stringify(result), { expirationTtl: CALENDAR_TTL_SECONDS * 4 });
    return result;
  } catch (error) {
    if (cached?.fetchedAt) return { ...cached, status: "STALE_FALLBACK", stale: true, safeToTrade: false, error: error.message, cache: "STALE" };
    return {
      configured: false, coverage: "PARTIAL_OFFICIAL_US_RELEASES",
      status: "UNAVAILABLE", source: "BLS official calendar",
      stale: true, safeToTrade: false, blackout: false, events: [],
      message: error.message
    };
  }
}onst GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const BLS_ICS_URL = "https://www.bls.gov/schedule/news_release/bls.ics";
const NEWS_CACHE_KEY = "gold_news_intelligence_v1";
const CALENDAR_CACHE_KEY = "gold_calendar_bls_official_v1";
const NEWS_TTL_SECONDS = 10 * 60;
const CALENDAR_TTL_SECONDS = 15 * 60;

const clean = (value, max = 500) => String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const parseTime = value => {
  const raw = String(value || "").trim();
  const gdelt = raw.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  const ms = gdelt ? Date.UTC(Number(gdelt[1]), Number(gdelt[2]) - 1, Number(gdelt[3]), Number(gdelt[4]), Number(gdelt[5]), Number(gdelt[6])) : Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
};
const goldTopics = [
  { key: "FED_RATES", terms: /\b(fed|federal reserve|fomc|powell|interest rate|rate cut|rate hike|monetary policy)\b/i, weight: 5 },
  { key: "INFLATION", terms: /\b(cpi|inflation|pce|consumer prices)\b/i, weight: 4 },
  { key: "US_DOLLAR", terms: /\b(us dollar|dollar index|dxy|treasury yields|bond yields|real yields)\b/i, weight: 4 },
  { key: "GEOPOLITICS", terms: /\b(war|invasion|missile|sanctions|ceasefire|iran|israel|ukraine|russia|middle east|strait of hormuz)\b/i, weight: 4 },
  { key: "CENTRAL_BANKS", terms: /\b(ecb|european central bank|bank of japan|boj|bank of england|central bank)\b/i, weight: 3 },
  { key: "GOLD_FLOWS", terms: /\b(gold|bullion|precious metals|central bank buying|gold etf)\b/i, weight: 3 },
  { key: "RISK_SENTIMENT", terms: /\b(recession|financial crisis|bank failure|market selloff|risk-off|safe haven)\b/i, weight: 3 }
];

function scoreArticle(article) {
  const text = clean((article.title || "") + " " + (article.seendate || "") + " " + (article.domain || ""));
  const topics = goldTopics.filter(topic => topic.terms.test(text)).map(topic => topic.key);
  const title = clean(article.title || article.name || "Actualité sans titre", 240);
  const directGold = /\b(gold|bullion|xauusd|precious metal)\b/i.test(title);
  const highSignal = topics.some(topic => ["FED_RATES", "GEOPOLITICS", "INFLATION", "US_DOLLAR"].includes(topic));
  const score = Math.min(10, topics.reduce((sum, key) => sum + (goldTopics.find(t => t.key === key)?.weight || 0), 0) + (directGold ? 2 : 0));
  return {
    title,
    url: clean(article.url || article.url_mobile || "", 1000),
    source: clean(article.domain || article.source || "GDELT", 120),
    publishedAt: parseTime(article.seendate || article.datetime || article.publishedAt),
    language: clean(article.language || "", 20) || null,
    topics,
    relevanceScore: score,
    priority: score >= 7 ? "HIGH" : score >= 4 ? "MEDIUM" : "LOW",
    potentialGoldImpact: topics.includes("US_DOLLAR") || topics.includes("FED_RATES") || topics.includes("INFLATION")
      ? "USD_TAUX_INFLATION_SENSIBLE"
      : topics.includes("GEOPOLITICS") || topics.includes("RISK_SENTIMENT")
        ? "RISQUE_REFUGE_POTENTIEL"
        : directGold ? "OR_DIRECT" : "A_CONFIRMER",
    direction: "NON_DETERMINE",
    note: "Pertinence thématique uniquement : le titre ne suffit pas à établir une causalité ni un sens de marché."
  };
}

async function fetchGdeltNews() {
  const url = new URL(GDELT_URL);
  url.searchParams.set("query", '("gold" OR "XAUUSD" OR "Federal Reserve" OR "US Treasury yields" OR "US dollar" OR inflation OR FOMC OR geopolitics OR sanctions)');
  url.searchParams.set("mode", "ArtList");
  url.searchParams.set("format", "json");
  url.searchParams.set("maxrecords", "50");
  url.searchParams.set("sort", "DateDesc");
  url.searchParams.set("timespan", "24h");
  const response = await fetch(url.toString(), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("GDELT HTTP " + response.status);
  const payload = await response.json();
  if (!Array.isArray(payload.articles)) throw new Error("Format GDELT invalide.");
  return payload.articles.map(scoreArticle).filter(item => item.title && item.url && item.relevanceScore >= 3);
}

async function fetchXNews(token) {
  const url = new URL("https://api.x.com/2/tweets/search/recent");
  url.searchParams.set("query", '(gold OR XAUUSD OR "Federal Reserve" OR FOMC OR inflation OR "US yields" OR geopolitics) -is:retweet lang:en');
  url.searchParams.set("max_results", "50");
  url.searchParams.set("tweet.fields", "created_at,lang,public_metrics");
  const response = await fetch(url.toString(), {
    headers: { authorization: "Bearer " + token, accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("X API HTTP " + response.status);
  const payload = await response.json();
  return (payload.data || []).map(post => scoreArticle({
    title: post.text, url: "https://x.com/i/web/status/" + post.id,
    domain: "X", seendate: post.created_at, language: post.lang
  })).filter(item => item.relevanceScore >= 3);
}

export async function getGoldNewsIntelligence(env, { forceRefresh = false } = {}) {
  const cachedRaw = await env.TP_STATE?.get(NEWS_CACHE_KEY);
  let cached = null;
  try { cached = cachedRaw ? JSON.parse(cachedRaw) : null; } catch { cached = null; }
  if (!forceRefresh && cached?.fetchedAt && Date.now() - cached.fetchedAt < NEWS_TTL_SECONDS * 1000) {
    return { ...cached, cache: "HIT" };
  }
  const sources = [], errors = [];
  let articles = [];
  try {
    articles = await fetchGdeltNews();
    sources.push({ name: "GDELT DOC 2.0", status: "OK", count: articles.length, url: "https://www.gdeltproject.org/" });
  } catch (error) {
    errors.push("GDELT: " + error.message);
    sources.push({ name: "GDELT DOC 2.0", status: "UNAVAILABLE", count: 0 });
  }
  const xToken = String(env.X_BEARER_TOKEN || "").trim();
  if (xToken) {
    try {
      const xArticles = await fetchXNews(xToken);
      articles = articles.concat(xArticles);
      sources.push({ name: "X API v2", status: "OK", count: xArticles.length });
    } catch (error) {
      errors.push("X: " + error.message);
      sources.push({ name: "X API v2", status: "ERROR", count: 0 });
    }
  } else {
    sources.push({ name: "X API v2", status: "NOT_CONFIGURED", count: 0, note: "Jeton développeur requis pour la recherche automatisée." });
  }
  const unique = new Map();
  for (const article of articles) {
    const key = article.url || article.title.toLowerCase();
    if (!unique.has(key)) unique.set(key, article);
  }
  const ranked = [...unique.values()].sort((a, b) =>
    b.relevanceScore - a.relevanceScore || (b.publishedAt || 0) - (a.publishedAt || 0)
  ).slice(0, 30);
  let aiSynthesis = null;
  if (ranked.length && env.AI?.run) {
    try {
      const evidence = ranked.slice(0, 12).map((item, index) => ({ id: index + 1, title: item.title, source: item.source, publishedAt: item.publishedAt ? new Date(item.publishedAt).toISOString() : null, url: item.url, topics: item.topics }));
      const generated = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", { messages: [
        { role: "system", content: "Tu es un analyste de veille macro XAUUSD. Analyse uniquement les titres et métadonnées fournis. Réponds en français, en 4 à 6 phrases maximum. Distingue faits rapportés, mécanismes possibles et incertitudes. N’invente aucun fait, chiffre, événement ou source. Ne prédis pas une hausse/baisse et ne donne aucun signal d’entrée. Si les titres sont insuffisants, dis-le. Termine par les identifiants des articles utilisés." },
        { role: "user", content: JSON.stringify(evidence) }
      ] });
      aiSynthesis = { status: "OK", model: "@cf/meta/llama-3.1-8b-instruct", text: clean(generated?.response || "", 1800), evidence };
    } catch (error) { aiSynthesis = { status: "UNAVAILABLE", reason: clean(error.message, 240) }; }
  } else {
    aiSynthesis = { status: "NOT_CONFIGURED", reason: "Cloudflare Workers AI indisponible." };
  }
  const result = {
    ok: sources.some(source => source.status === "OK"),
    status: sources.some(source => source.status === "OK") ? "OK" : "UNAVAILABLE",
    fetchedAt: Date.now(),
    cache: "MISS",
    sourceCount: sources.filter(source => source.status === "OK").length,
    sources, articleCount: ranked.length, articles: ranked,
    summary: ranked.length
      ? "Veille automatisée : " + ranked.filter(item => item.priority === "HIGH").length + " actualités à forte pertinence thématique. Le biais directionnel reste non déterminé."
      : "Aucune actualité exploitable récupérée.",
    aiSynthesis,
    errors,
    methodology: "Classement lexical multi-thèmes et dédoublonnage. Pas de lecture complète des articles ni de causalité directionnelle automatique."
  };
  if (env.TP_STATE) await env.TP_STATE.put(NEWS_CACHE_KEY, JSON.stringify(result), { expirationTtl: NEWS_TTL_SECONDS * 3 });
  return result;
}

function zonedLocalToUtc(year, month, day, hour, minute, zone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(guess));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const represented = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute));
  return guess + (guess - represented);
}

function parseBlsIcs(text) {
  const unfolded = String(text || "").replace(/\\r?\\n[ \\t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1).map(block => block.split("END:VEVENT")[0] || "");
  const relevant = [];
  for (const block of blocks) {
    const lines = block.split(/\\r?\\n/);
    const summaryLine = lines.find(line => line.startsWith("SUMMARY:"));
    if (!summaryLine) continue;
    const name = clean(summaryLine.slice(8), 180);
    if (!/(consumer price index|\\bCPI\\b|producer price index|\\bPPI\\b|employment situation|job openings|JOLTS|employment cost index|productivity and costs|real earnings)/i.test(name)) continue;
    const dateLine = lines.find(line => /^DTSTART(?:;[^:]*)?:/.test(line));
    if (!dateLine) continue;
    const [property, rawValue] = dateLine.split(":");
    const compact = rawValue.trim();
    let releaseMs = null;
    if (/^\\d{8}T\\d{6}Z$/.test(compact)) {
      releaseMs = Date.UTC(Number(compact.slice(0,4)), Number(compact.slice(4,6))-1, Number(compact.slice(6,8)), Number(compact.slice(9,11)), Number(compact.slice(11,13)), Number(compact.slice(13,15)));
    } else {
      const match = compact.match(/^(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(?:\\d{2})?$/);
      if (match) {
        const zoneMatch = property.match(/TZID=([^;:]+)/);
        const zone = zoneMatch?.[1] || "America/New_York";
        releaseMs = zonedLocalToUtc(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), zone);
      }
    }
    if (!Number.isFinite(releaseMs)) continue;
    relevant.push({
      id: "BLS:" + name + ":" + releaseMs,
      name, country: "USD", impact: "HIGH",
      goldImpact: "CRITIQUE",
      goldImpactReason: "Publication officielle américaine liée à l'inflation, à l'emploi ou aux coûts salariaux ; impact potentiel via les anticipations de taux et les rendements.",
      releaseAt: new Date(releaseMs).toISOString(),
      minutesUntil: Math.round((releaseMs - Date.now()) / 60000),
      sourceUrl: "https://www.bls.gov/schedule/news_release/"
    });
  }
  return relevant.sort((a, b) => Date.parse(a.releaseAt) - Date.parse(b.releaseAt));
}


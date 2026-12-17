const GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const FX_CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const NEWS_CACHE_KEY = "gold_news_intelligence_v1";
const CALENDAR_CACHE_KEY = "gold_calendar_fallback_v1";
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

function classifyCalendarEvent(event) {
  const title = clean(event.title || event.event || "", 180);
  const country = clean(event.country || "", 8).toUpperCase();
  const impact = clean(event.impact || "", 20).toLowerCase();
  const releaseAt = parseTime(event.date || event.datetime || event.release_at_utc);
  const highGold = country === "USD" && impact === "high";
  const euroRelevant = country === "EUR" && impact === "high";
  return {
    id: country + ":" + title + ":" + (releaseAt || "unknown"),
    name: title,
    country,
    impact: impact.toUpperCase(),
    goldImpact: highGold ? "CRITIQUE" : euroRelevant ? "IMPORTANT" : "INDIRECT",
    goldImpactReason: highGold
      ? "Annonce USD à fort impact : peut modifier les anticipations de taux, le dollar et les rendements."
      : euroRelevant
        ? "Annonce EUR à fort impact : influence macro indirecte possible sur le dollar et l'or."
        : "Impact sur l'or à confirmer selon le contexte de marché.",
    releaseAt: releaseAt ? new Date(releaseAt).toISOString() : null,
    minutesUntil: releaseAt ? Math.round((releaseAt - Date.now()) / 60000) : null,
    forecast: clean(event.forecast || "", 60) || null,
    previous: clean(event.previous || "", 60) || null,
    sourceUrl: "https://www.forexfactory.com/calendar"
  };
}

export async function getFallbackGoldCalendar(env, { forceRefresh = false } = {}) {
  const cachedRaw = await env.TP_STATE?.get(CALENDAR_CACHE_KEY);
  let cached = null;
  try { cached = cachedRaw ? JSON.parse(cachedRaw) : null; } catch { cached = null; }
  if (!forceRefresh && cached?.fetchedAt && Date.now() - cached.fetchedAt < CALENDAR_TTL_SECONDS * 1000) {
    return { ...cached, cache: "HIT" };
  }
  try {
    const response = await fetch(FX_CALENDAR_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error("Calendrier secondaire HTTP " + response.status);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("Format du calendrier secondaire invalide.");
    const now = Date.now();
    const events = rows.map(classifyCalendarEvent).filter(event =>
      ["USD", "EUR"].includes(event.country) && event.impact === "HIGH" && event.releaseAt
    ).sort((a, b) => Date.parse(a.releaseAt) - Date.parse(b.releaseAt));
    const activeEvent = events.find(event => Math.abs(Date.parse(event.releaseAt) - now) <= 15 * 60 * 1000) || null;
    const upcomingEvents = events.filter(event => Date.parse(event.releaseAt) > now).slice(0, 12);
    const result = {
      configured: true, status: "OK", provider: "Forex Factory public calendar mirror",
      source: "nfs.faireconomy.media (miroir public non officiel)",
      sourceUrl: "https://www.forexfactory.com/calendar",
      fetchedAt: now, stale: false, cache: "MISS", eventCount: events.length,
      blackout: Boolean(activeEvent),
      riskLevel: activeEvent ? "FENETRE_ANNONCE" : upcomingEvents[0]?.minutesUntil <= 60 ? "ELEVE" : upcomingEvents.length ? "A_SURVEILLER" : "NORMAL",
      activeEvent, nextEvent: upcomingEvents[0] || null, upcomingEvents,
      events: events.slice(0, 40),
      safeToTrade: true,
      limitations: ["Miroir tiers non officiel, sans SLA.", "Pas de résultat réel/consensus garanti.", "Vérifier la fraîcheur et les heures de publication."]
    };
    if (env.TP_STATE) await env.TP_STATE.put(CALENDAR_CACHE_KEY, JSON.stringify(result), { expirationTtl: CALENDAR_TTL_SECONDS * 4 });
    return result;
  } catch (error) {
    if (cached?.fetchedAt) return { ...cached, status: "STALE_FALLBACK", stale: true, safeToTrade: false, error: error.message, cache: "STALE" };
    return {
      configured: false, status: "UNAVAILABLE", source: "Fallback calendar",
      stale: true, safeToTrade: false, blackout: false, events: [],
      message: error.message
    };
  }
}

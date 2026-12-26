const GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const BLS_ICS_URL = "https://www.bls.gov/schedule/news_release/bls.ics";
const BEA_SCHEDULE_URL = "https://www.bea.gov/news/schedule";
const BEA_NEXT_YEAR_URL = "https://www.bea.gov/news/schedule/next-year";
const FOMC_SCHEDULE_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
const NEWS_CACHE_KEY = "gold_news_intelligence_v1";
const CALENDAR_CACHE_KEY = "gold_calendar_bls_official_v2";
const NEWS_TTL_SECONDS = 10 * 60;
const CALENDAR_TTL_SECONDS = 15 * 60;
let localNewsCache = null;
let localCalendarCache = null;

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


function decodeXml(value) {
  return String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}
function xmlField(item, name) {
  const match = item.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return match ? decodeXml(match[1].trim()) : "";
}
async function fetchGoogleNews() {
  const url = new URL("https://news.google.com/rss/search");
  url.searchParams.set("q", '(gold OR XAUUSD OR "Federal Reserve" OR FOMC OR inflation OR "US Treasury yields" OR geopolitics)');
  url.searchParams.set("hl", "en-US");
  url.searchParams.set("gl", "US");
  url.searchParams.set("ceid", "US:en");
  const response = await fetch(url.toString(), {
    headers: { accept: "application/rss+xml,application/xml,text/xml" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("Google News RSS HTTP " + response.status);
  const xml = await response.text();
  if (!/<rss\b|<feed\b/i.test(xml)) throw new Error("Flux RSS Google News invalide.");
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  return items.map(item => {
    const title = xmlField(item, "title");
    const link = xmlField(item, "link");
    const source = xmlField(item, "source") || "Google News";
    const published = xmlField(item, "pubDate");
    return scoreArticle({
      title, url: link, domain: source,
      seendate: published || null,
      language: "en"
    });
  }).filter(item => item.title && item.url && item.relevanceScore >= 3);
}

async function fetchKitcoNews() {
  const response = await fetch("https://www.kitco.com/news/category/commodities/rss", {
    headers: { accept: "application/rss+xml,application/xml,text/xml" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("Kitco RSS HTTP " + response.status);
  const xml = await response.text();
  if (!/<rss\b|<feed\b/i.test(xml)) throw new Error("Flux RSS Kitco invalide.");
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  return items.map(item => scoreArticle({
    title: xmlField(item, "title"),
    url: xmlField(item, "link"),
    domain: "Kitco",
    seendate: xmlField(item, "pubDate"),
    language: "en"
  })).filter(item => item.title && item.url && item.relevanceScore >= 3);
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
  let cachedRaw = null;
  try { cachedRaw = await env.TP_STATE?.get(NEWS_CACHE_KEY); } catch { cachedRaw = null; }
  let cached = null;
  try { cached = cachedRaw ? JSON.parse(cachedRaw) : null; } catch { cached = null; }
  if (!forceRefresh && cached?.fetchedAt && Date.now() - cached.fetchedAt < NEWS_TTL_SECONDS * 1000) {
    localNewsCache = cached;
    return { ...cached, cache: "HIT" };
  }
  if (!forceRefresh && localNewsCache?.fetchedAt && Date.now() - localNewsCache.fetchedAt < NEWS_TTL_SECONDS * 1000) {
    return { ...localNewsCache, cache: "MEMORY" };
  }
  const sources = [], errors = [];
  let articles = [];
  const [gdeltResult, googleResult, kitcoResult] = await Promise.allSettled([
    fetchGdeltNews(), fetchGoogleNews(), fetchKitcoNews()
  ]);
  if (gdeltResult.status === "fulfilled") {
    articles.push(...gdeltResult.value);
    sources.push({ name: "GDELT DOC 2.0", status: "OK", count: gdeltResult.value.length, url: "https://www.gdeltproject.org/" });
  } else {
    errors.push("GDELT: " + gdeltResult.reason?.message);
    sources.push({ name: "GDELT DOC 2.0", status: "UNAVAILABLE", count: 0 });
  }
  if (googleResult.status === "fulfilled") {
    articles.push(...googleResult.value);
    sources.push({ name: "Google News RSS", status: "OK", count: googleResult.value.length, url: "https://news.google.com/" });
  } else {
    errors.push("Google News RSS: " + googleResult.reason?.message);
    sources.push({ name: "Google News RSS", status: "UNAVAILABLE", count: 0 });
  }
  if (kitcoResult.status === "fulfilled") {
    articles.push(...kitcoResult.value);
    sources.push({ name: "Kitco RSS", status: "OK", count: kitcoResult.value.length, url: "https://www.kitco.com/news/category/commodities/rss" });
  } else {
    errors.push("Kitco RSS: " + kitcoResult.reason?.message);
    sources.push({ name: "Kitco RSS", status: "UNAVAILABLE", count: 0 });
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
  } else if (!ranked.length) {
    aiSynthesis = {
      status: "NO_EVIDENCE",
      reason: "Synthèse non lancée : aucune actualité exploitable et vérifiable n'a été récupérée."
    };
  } else {
    aiSynthesis = {
      status: "NOT_CONFIGURED",
      reason: "Synthèse indisponible : le binding Cloudflare Workers AI n'est pas configuré."
    };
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
    methodology: "Agrégation de titres GDELT DOC 2.0, Google News RSS et Kitco RSS, X API v2 si configurée ; classement lexical multi-thèmes et dédoublonnage. Pas de lecture complète des articles ni de causalité directionnelle automatique."
  };
  localNewsCache = result;
  if (env.TP_STATE) {
    try { await env.TP_STATE.put(NEWS_CACHE_KEY, JSON.stringify(result), { expirationTtl: NEWS_TTL_SECONDS * 3 }); }
    catch (error) { result.cacheWriteWarning = clean(error.message, 180); }
  }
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
  const unfolded = String(text || "").replace(/\r?\n[ \t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1).map(block => block.split("END:VEVENT")[0] || "");
  const relevant = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const summaryLine = lines.find(line => line.startsWith("SUMMARY:"));
    if (!summaryLine) continue;
    const name = clean(summaryLine.slice(8), 180);
    if (!/(consumer price index|\bCPI\b|producer price index|\bPPI\b|employment situation|job openings|JOLTS|employment cost index|productivity and costs|real earnings)/i.test(name)) continue;
    const dateLine = lines.find(line => /^DTSTART(?:;[^:]*)?:/.test(line));
    if (!dateLine) continue;
    const [property, rawValue] = dateLine.split(":");
    const compact = rawValue.trim();
    let releaseMs = null;
    if (/^\d{8}T\d{6}Z$/.test(compact)) {
      releaseMs = Date.UTC(Number(compact.slice(0,4)), Number(compact.slice(4,6))-1, Number(compact.slice(6,8)), Number(compact.slice(9,11)), Number(compact.slice(11,13)), Number(compact.slice(13,15)));
    } else {
      const match = compact.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(?:\d{2})?$/);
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

function htmlText(value) {
  return String(value || "").replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ").trim();
}
const MONTHS = { january:0, february:1, march:2, april:3, may:4, june:5,
  july:6, august:7, september:8, october:9, november:10, december:11 };

export function parseBlsSchedule(html, year, now = Date.now()) {
  const rows = String(html || "").match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  const events = [];
  for (const row of rows) {
    const cells = [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(match => htmlText(match[1])).filter(Boolean);
    const joined = cells.join(" ");
    const dateMatch = joined.match(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/i);
    const timeMatch = joined.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
    if (!dateMatch || !timeMatch) continue;
    const title = cells.find(cell => /(Consumer Price Index|Producer Price Index|Employment Situation|Job Openings and Labor Turnover|Employment Cost Index|Productivity and Costs|Real Earnings)/i.test(cell));
    if (!title) continue;
    const eventYear = Number(dateMatch[3]) || year;
    let hour = Number(timeMatch[1]) % 12;
    if (timeMatch[3].toUpperCase() === "PM") hour += 12;
    const releaseMs = zonedLocalToUtc(eventYear, MONTHS[dateMatch[1].toLowerCase()] + 1,
      Number(dateMatch[2]), hour, Number(timeMatch[2]), "America/New_York");
    if (releaseMs < now - 24 * 60 * 60 * 1000) continue;
    events.push({
      id: "BLS:" + releaseMs + ":" + title.slice(0, 40),
      name: title, country: "US", impact: "HIGH",
      category: "economic-indicators", goldImpact: "CRITIQUE",
      releaseAt: new Date(releaseMs).toISOString(),
      minutesUntil: Math.round((releaseMs - now) / 60000),
      source: "Bureau of Labor Statistics",
      sourceUrl: "https://data.bls.gov/schedule/",
      timeConfidence: "OFFICIAL_PUBLISHED_TIME"
    });
  }
  return events;
}

export function parseBeaSchedule(html, year, now = Date.now()) {
  const rows = String(html || "").match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  const events = [];
  for (const row of rows) {
    const cells = [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(match => htmlText(match[1])).filter(Boolean);
    const joined = cells.join(" ");
    const dateMatch = joined.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\b/i);
    const timeMatch = joined.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
    if (!dateMatch || !timeMatch) continue;
    const title = cells.filter(cell => !/^(news|data|visual data|article)$/i.test(cell))
      .filter(cell => !/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}\b/i.test(cell))
      .pop();
    if (!title || !/(GDP|personal income|personal outlays|PCE|consumption|corporate profits|international transactions|trade in goods|investment position)/i.test(title)) continue;
    let hour = Number(timeMatch[1]) % 12;
    if (timeMatch[3].toUpperCase() === "PM") hour += 12;
    const minute = Number(timeMatch[2]);
    const releaseMs = zonedLocalToUtc(year, MONTHS[dateMatch[1].toLowerCase()] + 1,
      Number(dateMatch[2]), hour, minute, "America/New_York");
    if (releaseMs < now - 24 * 60 * 60 * 1000) continue;
    const high = /(GDP|personal income|personal outlays|PCE|consumption|corporate profits)/i.test(title);
    events.push({
      id: "BEA:" + year + ":" + releaseMs + ":" + title.slice(0, 40),
      name: title, country: "US", impact: high ? "HIGH" : "MEDIUM",
      category: "economic-indicators", goldImpact: high ? "ELEVE" : "MODERE",
      releaseAt: new Date(releaseMs).toISOString(),
      minutesUntil: Math.round((releaseMs - now) / 60000),
      source: "Bureau of Economic Analysis",
      sourceUrl: "https://www.bea.gov/news/schedule",
      timeConfidence: "OFFICIAL_PUBLISHED_TIME"
    });
  }
  return events;
}

export function parseFomcSchedule(html, year, now = Date.now()) {
  const source = htmlText(html);
  const marker = year + " FOMC Meetings";
  const start = source.indexOf(marker);
  if (start < 0) return [];
  let end = source.indexOf("FOMC Meetings", start + marker.length);
  const note = source.indexOf("Note: A two-day meeting", start);
  if (end < 0 || (note >= 0 && note < end)) end = note;
  const section = source.slice(start + marker.length, end < 0 ? undefined : end);
  const regex = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\s*-\s*(\d{1,2})(\*)?/gi;
  const events = [];
  for (const match of section.matchAll(regex)) {
    const month = MONTHS[match[1].toLowerCase()];
    const decisionDay = Number(match[3]);
    // The Fed publishes meeting dates here; 14:00 ET is the conventional
    // statement time, so it is explicitly marked estimated, not official.
    const releaseMs = zonedLocalToUtc(year, month + 1, decisionDay, 14, 0, "America/New_York");
    if (releaseMs < now - 24 * 60 * 60 * 1000) continue;
    events.push({
      id: "FOMC:" + year + ":" + releaseMs,
      name: "FOMC rate decision — heure indicative 14:00 ET",
      country: "US", impact: "HIGH", category: "central-banks-monetary-policy",
      goldImpact: "CRITIQUE", releaseAt: new Date(releaseMs).toISOString(),
      minutesUntil: Math.round((releaseMs - now) / 60000),
      source: "Federal Reserve",
      sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
      status: year > new Date(now).getUTCFullYear() ? "TENTATIVE" : "SCHEDULED",
      timeConfidence: "ESTIMATED_STANDARD_RELEASE",
      note: "Date de réunion publiée par la Fed ; heure de décision indicative, à confirmer sur le calendrier officiel."
    });
  }
  return events;
}

async function fetchOfficialText(url, accept) {
  const response = await fetch(url, { headers: { accept }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.text();
}

export async function getFallbackGoldCalendar(env, { forceRefresh = false } = {}) {
  let cachedRaw = null;
  try { cachedRaw = await env.TP_STATE?.get(CALENDAR_CACHE_KEY); } catch { cachedRaw = null; }
  let cached = null;
  try { cached = cachedRaw ? JSON.parse(cachedRaw) : null; } catch { cached = null; }
  if (!forceRefresh && cached?.fetchedAt && Date.now() - cached.fetchedAt < CALENDAR_TTL_SECONDS * 1000) {
    localCalendarCache = cached;
    return { ...cached, cache: "HIT" };
  }
  if (!forceRefresh && localCalendarCache?.fetchedAt && Date.now() - localCalendarCache.fetchedAt < CALENDAR_TTL_SECONDS * 1000) {
    return { ...localCalendarCache, cache: "MEMORY" };
  }
  try {
    const currentYear = new Date().getUTCFullYear();
    const nextYear = currentYear + 1;
    const currentMonth = String(new Date().getUTCMonth() + 1).padStart(2, "0");
    const nextDate = new Date(Date.UTC(currentYear, new Date().getUTCMonth() + 1, 1));
    const nextMonth = String(nextDate.getUTCMonth() + 1).padStart(2, "0");
    const blsCurrentUrl = "https://data.bls.gov/schedule/" + currentYear + "/" + currentMonth + "_sched_list.htm";
    const blsNextUrl = "https://data.bls.gov/schedule/" + nextDate.getUTCFullYear() + "/" + nextMonth + "_sched_list.htm";
    const [blsResult, blsCurrentResult, blsNextResult, beaCurrentResult, beaNextResult, fedResult] = await Promise.allSettled([
      fetchOfficialText(BLS_ICS_URL, "text/calendar,text/plain"),
      fetchOfficialText(blsCurrentUrl, "text/html"),
      fetchOfficialText(blsNextUrl, "text/html"),
      fetchOfficialText(BEA_SCHEDULE_URL, "text/html"),
      fetchOfficialText(BEA_NEXT_YEAR_URL, "text/html"),
      fetchOfficialText(FOMC_SCHEDULE_URL, "text/html")
    ]);
    const sources = [], events = [], errors = [];
    const blsEvents = [];
    if (blsResult.status === "fulfilled" && blsResult.value.includes("BEGIN:VCALENDAR")) {
      blsEvents.push(...parseBlsIcs(blsResult.value));
    } else {
      const reason = blsResult.status === "rejected" ? blsResult.reason?.message : "ICS invalide";
      errors.push("BLS ICS: " + reason);
    }
    if (blsCurrentResult.status === "fulfilled") blsEvents.push(...parseBlsSchedule(blsCurrentResult.value, currentYear));
    else errors.push("BLS calendrier courant: " + blsCurrentResult.reason?.message);
    if (blsNextResult.status === "fulfilled") blsEvents.push(...parseBlsSchedule(blsNextResult.value, nextDate.getUTCFullYear()));
    else errors.push("BLS calendrier suivant: " + blsNextResult.reason?.message);
    events.push(...blsEvents);
    const blsAvailable = blsResult.status === "fulfilled" || blsCurrentResult.status === "fulfilled" || blsNextResult.status === "fulfilled";
    sources.push({ name: "BLS official calendar + ICS", status: blsAvailable ? "OK" : "UNAVAILABLE", count: blsEvents.length, url: "https://www.bls.gov/schedule/" });
    const beaEvents = [];
    if (beaCurrentResult.status === "fulfilled") beaEvents.push(...parseBeaSchedule(beaCurrentResult.value, currentYear));
    if (beaNextResult.status === "fulfilled") beaEvents.push(...parseBeaSchedule(beaNextResult.value, nextYear));
    if (beaCurrentResult.status === "rejected") errors.push("BEA année courante: " + beaCurrentResult.reason?.message);
    if (beaNextResult.status === "rejected") errors.push("BEA année suivante: " + beaNextResult.reason?.message);
    events.push(...beaEvents);
    sources.push({ name: "BEA official release schedule", status: beaCurrentResult.status === "fulfilled" || beaNextResult.status === "fulfilled" ? "OK" : "UNAVAILABLE", count: beaEvents.length, url: BEA_SCHEDULE_URL });
    let fedEvents = [];
    if (fedResult.status === "fulfilled") fedEvents = parseFomcSchedule(fedResult.value, currentYear).concat(parseFomcSchedule(fedResult.value, nextYear));
    else errors.push("Federal Reserve: " + fedResult.reason?.message);
    events.push(...fedEvents);
    sources.push({ name: "Federal Reserve FOMC calendar", status: fedResult.status === "fulfilled" ? "OK" : "UNAVAILABLE", count: fedEvents.length, url: FOMC_SCHEDULE_URL });
    if (!sources.some(source => source.status === "OK")) throw new Error("Aucun calendrier officiel américain n'est disponible. " + errors.join(" | "));
    const unique = new Map();
    for (const event of events) if (!unique.has(event.id)) unique.set(event.id, event);
    const allEvents = [...unique.values()].sort((a, b) => Date.parse(a.releaseAt) - Date.parse(b.releaseAt));
    const now = Date.now();
    const activeEvent = allEvents.find(event => {
      const at = Date.parse(event.releaseAt);
      const estimated = event.timeConfidence === "ESTIMATED_STANDARD_RELEASE";
      return now >= at - (estimated ? 45 : 15) * 60_000 && now <= at + (estimated ? 90 : 15) * 60_000;
    }) || null;
    const upcomingEvents = allEvents.filter(event => Date.parse(event.releaseAt) > now).slice(0, 20)
      .map(event => ({ ...event, minutesUntil: Math.round((Date.parse(event.releaseAt) - now) / 60_000) }));
    const result = {
      configured: false,
      coverage: sources.filter(source => source.status === "OK" && source.count > 0).length >= 2
        ? "COMPOSITE_OFFICIAL_US_RELEASES" : "PARTIAL_OFFICIAL_US_RELEASES",
      status: "PARTIAL_OK",
      provider: "Composite official US agencies",
      source: "BLS + BEA + Federal Reserve",
      sourceUrl: "https://www.bls.gov/schedule/news_release/",
      fetchedAt: now, stale: false, cache: "MISS",
      eventCount: allEvents.length,
      sources, errors,
      blackout: Boolean(activeEvent),
      riskLevel: activeEvent ? "FENETRE_ANNONCE"
        : upcomingEvents[0]?.minutesUntil <= 60 ? "ELEVE"
          : upcomingEvents.length ? "A_SURVEILLER" : "NORMAL",
      activeEvent, nextEvent: upcomingEvents[0] || null,
      upcomingEvents,
      events: allEvents.slice(0, 60),
      safeToTrade: false,
      limitations: [
        "Calendrier officiel américain composite : BLS, BEA et réunions FOMC ; il ne couvre pas tous les pays ni toutes les banques centrales.",
        "Les heures BLS/BEA proviennent des publications officielles ; l'heure FOMC de 14:00 ET est une estimation conventionnelle, explicitement signalée.",
        "Pas de consensus marché ni de valeurs réelles/écarts de surprise dans ces flux publics.",
        "Le calendrier reste partiel : il ne doit jamais être interprété comme une garantie d'absence de risque macro."
      ]
    };
    localCalendarCache = result;
    if (env.TP_STATE) {
      try { await env.TP_STATE.put(CALENDAR_CACHE_KEY, JSON.stringify(result), { expirationTtl: CALENDAR_TTL_SECONDS * 4 }); }
      catch (error) { result.cacheWriteWarning = clean(error.message, 180); }
    }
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
}

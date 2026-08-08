import { Actor, log } from 'apify';
import { gotScraping } from 'got-scraping';
import * as cheerio from 'cheerio';
import { franc } from 'franc-min';
import pLimit from 'p-limit';

const IG_APP_ID = '936619743392459';

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BLOCKED_EMAIL_DOMAINS = new Set([
    'example.com', 'email.com', 'domain.com',
    'sentry.io', 'facebook.com', 'instagram.com'
]);

const LANG_MAP = {
    eng: 'English', spa: 'Spanish', por: 'Portuguese', fra: 'French',
    deu: 'German', ita: 'Italian', nld: 'Dutch', tur: 'Turkish',
    ind: 'Indonesian', jpn: 'Japanese', ara: 'Arabic', ben: 'Bengali',
    hin: 'Hindi', urd: 'Urdu', rus: 'Russian', pol: 'Polish',
    ron: 'Romanian', ces: 'Czech', kor: 'Korean', vie: 'Vietnamese',
    tha: 'Thai', swe: 'Swedish', dan: 'Danish', nor: 'Norwegian',
    fin: 'Finnish', ell: 'Greek', heb: 'Hebrew', cat: 'Catalan'
};

const COUNTRY_PATTERNS = [
    ['United States', /\b(usa|u\.s\.a\.|united states|new york|los angeles|california|texas|florida|chicago|miami|nyc|atlanta|boston|seattle|austin|denver)\b/i],
    ['United Kingdom', /\b(uk|u\.k\.|united kingdom|england|scotland|wales|london|manchester|birmingham|glasgow|liverpool)\b/i],
    ['Canada', /\b(canada|toronto|vancouver|montreal|calgary|ottawa)\b/i],
    ['Australia', /\b(australia|sydney|melbourne|brisbane|perth|adelaide)\b/i],
    ['Brazil', /\b(brazil|brasil|são paulo|sao paulo|rio de janeiro)\b/i],
    ['Indonesia', /\b(indonesia|jakarta|bali|surabaya|bandung)\b/i],
    ['Mexico', /\b(mexico|méxico|mexico city|cdmx|guadalajara|monterrey)\b/i],
    ['Turkey', /\b(turkey|türkiye|turkiye|istanbul|ankara|izmir)\b/i],
    ['Philippines', /\b(philippines|filipino|manila|cebu|davao)\b/i],
    ['Japan', /\b(japan|tokyo|osaka|kyoto|yokohama)\b/i],
    ['Egypt', /\b(egypt|cairo|alexandria|giza)\b/i],
    ['Colombia', /\b(colombia|bogotá|bogota|medellín|medellin|cali)\b/i],
    ['Germany', /\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt)\b/i],
    ['Bangladesh', /\b(bangladesh|dhaka|chittagong|chattogram)\b/i],
    ['Argentina', /\b(argentina|buenos aires|córdoba|cordoba|rosario)\b/i],
    ['Pakistan', /\b(pakistan|karachi|lahore|islamabad|rawalpindi)\b/i],
    ['India', /\b(india|delhi|mumbai|bangalore|bengaluru|hyderabad|chennai|kolkata|pune)\b/i],
    ['France', /\b(france|paris|marseille|lyon)\b/i],
    ['Italy', /\b(italy|italia|rome|roma|milan|milano|naples|napoli)\b/i],
    ['Spain', /\b(spain|españa|espana|madrid|barcelona|valencia)\b/i],
    ['Netherlands', /\b(netherlands|holland|amsterdam|rotterdam)\b/i],
    ['Portugal', /\b(portugal|lisbon|lisboa|porto)\b/i],
    ['United Arab Emirates', /\b(uae|u\.a\.e\.|united arab emirates|dubai|abu dhabi)\b/i],
    ['Saudi Arabia', /\b(saudi arabia|riyadh|jeddah)\b/i],
    ['South Africa', /\b(south africa|johannesburg|cape town|durban)\b/i]
];

function normalizeUsername(value) {
    if (!value) return '';
    let s = String(value).trim();
    if (!s) return '';
    if (s.includes('instagram.com/')) {
        try {
            const u = new URL(s.startsWith('http') ? s : `https://${s}`);
            s = u.pathname.split('/').filter(Boolean)[0] || '';
        } catch {}
    }
    s = s.replace(/^@/, '').split(/[?#/]/)[0].trim();
    if (!/^[A-Za-z0-9._]{1,30}$/.test(s)) return '';
    return s;
}

function uniq(arr) {
    return [...new Set(arr.filter(Boolean))];
}

function cleanEmail(raw) {
    if (!raw) return '';
    const email = raw
        .replace(/^mailto:/i, '')
        .replace(/[),.;:\]}>]+$/g, '')
        .trim()
        .toLowerCase();

    const parts = email.split('@');
    if (parts.length !== 2) return '';
    if (!parts[0] || !parts[1] || !parts[1].includes('.')) return '';
    if (BLOCKED_EMAIL_DOMAINS.has(parts[1])) return '';
    if (/\.(png|jpg|jpeg|gif|svg|webp)$/i.test(email)) return '';
    return email;
}

function emailsFromText(text = '') {
    return uniq((text.match(EMAIL_RE) || []).map(cleanEmail));
}

function detectLanguage(text = '') {
    const clean = text.replace(/https?:\/\/\S+/g, ' ').replace(/[@#]\S+/g, ' ').trim();
    if (clean.length < 12) return '';
    const code = franc(clean, { minLength: 10 });
    return code === 'und' ? '' : (LANG_MAP[code] || code);
}

function inferCountry(text = '', website = '') {
    const combined = `${text} ${website}`;
    for (const [country, regex] of COUNTRY_PATTERNS) {
        if (regex.test(combined)) return country;
    }

    try {
        const host = new URL(website).hostname.toLowerCase();
        const tlds = {
            '.uk': 'United Kingdom', '.ca': 'Canada', '.au': 'Australia',
            '.br': 'Brazil', '.id': 'Indonesia', '.mx': 'Mexico',
            '.tr': 'Turkey', '.ph': 'Philippines', '.jp': 'Japan',
            '.eg': 'Egypt', '.co': 'Colombia', '.de': 'Germany',
            '.bd': 'Bangladesh', '.ar': 'Argentina', '.pk': 'Pakistan',
            '.in': 'India', '.fr': 'France', '.it': 'Italy',
            '.es': 'Spain', '.nl': 'Netherlands', '.pt': 'Portugal',
            '.za': 'South Africa'
        };
        for (const [tld, country] of Object.entries(tlds)) {
            if (host.endsWith(tld)) return country;
        }
    } catch {}

    return '';
}

function normalizeWebsite(url) {
    if (!url) return '';
    let s = String(url).trim().replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
    try {
        const u = new URL(s);
        if (u.hostname.includes('instagram.com')) return '';
        return u.toString();
    } catch {
        return '';
    }
}

function getHeaderSet() {
    return {
        'accept': '*/*',
        'accept-language': 'en-US,en;q=0.9',
        'x-ig-app-id': IG_APP_ID,
        'x-requested-with': 'XMLHttpRequest',
        'referer': 'https://www.instagram.com/',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
    };
}

async function makeProxyConfiguration(input) {
    if (!input.useApifyProxy) return null;
    return Actor.createProxyConfiguration({
        groups: Array.isArray(input.proxyGroups) && input.proxyGroups.length
            ? input.proxyGroups
            : undefined,
    });
}

async function request(url, proxyConfiguration, sessionId = 'ig', extra = {}) {
    const proxyUrl = proxyConfiguration
        ? await proxyConfiguration.newUrl(sessionId)
        : undefined;

    return gotScraping({
        url,
        proxyUrl,
        headers: { ...getHeaderSet(), ...(extra.headers || {}) },
        timeout: { request: 25000 },
        retry: { limit: 0 },
        followRedirect: true,
        throwHttpErrors: false,
        ...extra,
    });
}

function parseApiProfile(body, username) {
    let data;
    try {
        data = JSON.parse(body);
    } catch {
        return null;
    }

    const u = data?.data?.user;
    if (!u) return null;

    const bio = u.biography || '';
    const website = normalizeWebsite(u.external_url || '');
    const publicEmail =
        cleanEmail(u.public_email || '') ||
        emailsFromText(bio)[0] ||
        '';

    return {
        username: u.username || username,
        fullName: u.full_name || '',
        followers: Number(u.edge_followed_by?.count ?? u.follower_count ?? 0) || 0,
        bio,
        email: publicEmail,
        country: inferCountry(`${bio} ${u.category_name || ''}`, website),
        language: detectLanguage(bio),
        website,
        profile: `https://www.instagram.com/${u.username || username}/`,
        status: 'OK'
    };
}

function parseFollowerCount(text = '') {
    const m = text.match(/([\d.,]+)\s*([KMB])?\s+Followers/i);
    if (!m) return 0;
    let n = Number(m[1].replace(/,/g, ''));
    const suffix = (m[2] || '').toUpperCase();
    if (suffix === 'K') n *= 1_000;
    if (suffix === 'M') n *= 1_000_000;
    if (suffix === 'B') n *= 1_000_000_000;
    return Math.round(n) || 0;
}

function parseHtmlFallback(html, username) {
    const $ = cheerio.load(html);
    const description =
        $('meta[property="og:description"]').attr('content') ||
        $('meta[name="description"]').attr('content') ||
        '';

    const title =
        $('meta[property="og:title"]').attr('content') ||
        $('title').text() ||
        '';

    let fullName = '';
    const titleMatch = title.match(/^(.+?)\s*\(@[^)]+\)/);
    if (titleMatch) fullName = titleMatch[1].trim();

    let bio = '';
    const bioMatch = description.match(/-\s*(?:See Instagram photos and videos from\s*)?(.+)$/i);
    if (bioMatch && !/Followers,\s*[\d.,KMB]+\s*Following/i.test(bioMatch[1])) {
        bio = bioMatch[1].trim();
    }

    const emails = emailsFromText(`${description}\n${html}`);

    let website = '';
    const hrefs = $('a[href]').map((_, a) => $(a).attr('href')).get();
    for (const href of hrefs) {
        if (!href) continue;
        try {
            let candidate = href;
            if (candidate.includes('/external_url?')) {
                const u = new URL(candidate, 'https://www.instagram.com');
                candidate = u.searchParams.get('u') || '';
            }
            const normalized = normalizeWebsite(candidate);
            if (normalized && !normalized.includes('facebook.com')) {
                website = normalized;
                break;
            }
        } catch {}
    }

    return {
        username,
        fullName,
        followers: parseFollowerCount(description),
        bio,
        email: emails[0] || '',
        country: inferCountry(`${description} ${bio}`, website),
        language: detectLanguage(bio || description),
        website,
        profile: `https://www.instagram.com/${username}/`,
        status: 'FALLBACK'
    };
}

async function fetchInstagramProfile(username, proxyConfiguration) {
    const apiUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`;
    const sessionId = `ig-${Math.abs(hashCode(username)) % 50}`;

    const apiRes = await request(apiUrl, proxyConfiguration, sessionId);
    if (apiRes.statusCode === 200) {
        const profile = parseApiProfile(apiRes.body, username);
        if (profile) return profile;
    }

    if (apiRes.statusCode === 404) {
        return {
            username, fullName: '', followers: 0, bio: '', email: '',
            country: '', language: '', website: '',
            profile: `https://www.instagram.com/${username}/`,
            status: 'NOT_FOUND'
        };
    }

    const pageRes = await request(
        `https://www.instagram.com/${encodeURIComponent(username)}/`,
        proxyConfiguration,
        sessionId,
        { headers: { 'accept': 'text/html,application/xhtml+xml' } }
    );

    if (pageRes.statusCode === 200) {
        const fallback = parseHtmlFallback(pageRes.body, username);
        if (
            fallback.fullName ||
            fallback.followers ||
            fallback.bio ||
            !/login|page isn't available|page not found/i.test(pageRes.body)
        ) {
            return fallback;
        }
    }

    const code = apiRes.statusCode || pageRes.statusCode;
    return {
        username, fullName: '', followers: 0, bio: '', email: '',
        country: '', language: '', website: '',
        profile: `https://www.instagram.com/${username}/`,
        status: code === 429 ? 'RATE_LIMITED' : `HTTP_${code || 'ERROR'}`
    };
}

function hashCode(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) {
        h = ((h << 5) - h) + str.charCodeAt(i);
        h |= 0;
    }
    return h;
}

function isLikelyUsefulEmail(email) {
    if (!email) return false;
    const local = email.split('@')[0];
    const badPrefixes = [
        'noreply', 'no-reply', 'donotreply', 'do-not-reply',
        'privacy', 'abuse', 'security', 'webmaster'
    ];
    return !badPrefixes.some(x => local.startsWith(x));
}

function candidateContactLinks(baseUrl, html, maxPages) {
    const $ = cheerio.load(html);
    const out = [];
    const keywords = /(contact|about|team|press|media|collab|collaboration|work-with|partnership|business)/i;

    $('a[href]').each((_, a) => {
        if (out.length >= Math.max(0, maxPages - 1)) return;
        const href = $(a).attr('href');
        const text = $(a).text().trim();
        if (!href || (!keywords.test(href) && !keywords.test(text))) return;
        try {
            const u = new URL(href, baseUrl);
            const base = new URL(baseUrl);
            if (u.hostname === base.hostname && /^https?:$/.test(u.protocol)) {
                out.push(u.toString());
            }
        } catch {}
    });

    return uniq(out).slice(0, Math.max(0, maxPages - 1));
}

async function findPublicEmailOnWebsite(website, proxyConfiguration, maxPages = 3) {
    if (!website) return '';

    try {
        const first = await request(website, proxyConfiguration, `web-${Math.abs(hashCode(website)) % 50}`, {
            headers: {
                'accept': 'text/html,application/xhtml+xml',
                'x-ig-app-id': undefined,
                'x-requested-with': undefined,
                'referer': undefined
            }
        });

        if (first.statusCode < 200 || first.statusCode >= 400) return '';

        const direct = emailsFromText(first.body).find(isLikelyUsefulEmail);
        if (direct) return direct;

        const links = candidateContactLinks(first.url || website, first.body, maxPages);
        for (const link of links) {
            try {
                const r = await request(link, proxyConfiguration, `web-${Math.abs(hashCode(website)) % 50}`, {
                    headers: {
                        'accept': 'text/html,application/xhtml+xml',
                        'x-ig-app-id': undefined,
                        'x-requested-with': undefined,
                        'referer': first.url || website
                    }
                });
                if (r.statusCode >= 200 && r.statusCode < 400) {
                    const found = emailsFromText(r.body).find(isLikelyUsefulEmail);
                    if (found) return found;
                }
            } catch {}
        }
    } catch {}

    return '';
}

function toOutput(p) {
    return {
        'Full Name': p.fullName || '',
        'Followers': Number(p.followers || 0),
        'Bio': p.bio || '',
        'Email': p.email || '',
        'Country': p.country || '',
        'Language': p.language || '',
        'Website': p.website || '',
        'Profile': p.profile || '',
        'Username': p.username || '',
        'Status': p.status || ''
    };
}

async function main() {
    await Actor.init();

    try {
        const input = await Actor.getInput() || {};
        const raw = Array.isArray(input.usernames) ? input.usernames : [];

        const usernames = uniq(raw.map(normalizeUsername));
        if (!usernames.length) {
            throw new Error('No valid Instagram usernames or profile URLs supplied.');
        }

        const maxConcurrency = Math.min(30, Math.max(1, Number(input.maxConcurrency || 8)));
        const retryCount = Math.min(5, Math.max(0, Number(input.retryCount ?? 2)));
        const websitePagesToCheck = Math.min(5, Math.max(1, Number(input.websitePagesToCheck || 3)));
        const findEmailOnWebsite = input.findEmailOnWebsite !== false;
        const onlyWithEmail = input.onlyWithEmail === true;

        const proxyConfiguration = await makeProxyConfiguration(input);

        log.info(`Starting ${usernames.length} unique Instagram usernames`);
        log.info(`Concurrency: ${maxConcurrency}`);
        log.info(`Website email lookup: ${findEmailOnWebsite ? 'ON' : 'OFF'}`);
        log.info(`Apify Proxy: ${proxyConfiguration ? 'ON' : 'OFF'}`);

        const state = (await Actor.getValue('STATE')) || {
            done: {},
            processed: 0,
            saved: 0
        };

        const pending = usernames.filter(u => !state.done[u]);
        log.info(`Already completed: ${usernames.length - pending.length}; pending: ${pending.length}`);

        const limit = pLimit(maxConcurrency);

        async function processOne(username) {
            let profile = null;
            let lastError = null;

            for (let attempt = 0; attempt <= retryCount; attempt++) {
                try {
                    profile = await fetchInstagramProfile(username, proxyConfiguration);

                    if (
                        profile.status !== 'RATE_LIMITED' &&
                        !String(profile.status).startsWith('HTTP_')
                    ) break;

                    if (attempt < retryCount) {
                        await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
                    }
                } catch (e) {
                    lastError = e;
                    if (attempt < retryCount) {
                        await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
                    }
                }
            }

            if (!profile) {
                profile = {
                    username,
                    fullName: '',
                    followers: 0,
                    bio: '',
                    email: '',
                    country: '',
                    language: '',
                    website: '',
                    profile: `https://www.instagram.com/${username}/`,
                    status: `ERROR: ${lastError?.message || 'Unknown error'}`
                };
            }

            if (
                findEmailOnWebsite &&
                !profile.email &&
                profile.website &&
                ['OK', 'FALLBACK'].includes(profile.status)
            ) {
                profile.email = await findPublicEmailOnWebsite(
                    profile.website,
                    proxyConfiguration,
                    websitePagesToCheck
                );
            }

            if (!profile.country) {
                profile.country = inferCountry(profile.bio, profile.website);
            }
            if (!profile.language) {
                profile.language = detectLanguage(profile.bio);
            }

            if (!onlyWithEmail || profile.email) {
                await Actor.pushData(toOutput(profile));
                state.saved += 1;
            }

            state.done[username] = true;
            state.processed += 1;

            if (state.processed % 25 === 0) {
                await Actor.setValue('STATE', state);
                log.info(`Processed: ${state.processed}; saved: ${state.saved}`);
            }
        }

        await Promise.all(pending.map(username => limit(() => processOne(username))));

        await Actor.setValue('STATE', state);
        log.info(`Finished. Processed: ${state.processed}; saved: ${state.saved}`);
    } finally {
        await Actor.exit();
    }
}

await main();

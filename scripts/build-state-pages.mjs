#!/usr/bin/env node
// Build the public state pages: site/camping/<state>.html and site/camping/index.html,
// and the town pages: site/camping/<town>-<state>.html (see TOWN_MIN).
//
// INPUT is data/states/<code>.json in exactly the shape exportPublicSpots
// returns (spots + activities for one state, already filtered by the public
// rules in the app). Nothing here decides what is public -- the export does.
// This script only lays out what it is given, plus the hand-written intros in
// data/intros.json.
//
// NEVER ADD COORDINATES. The export does not carry them and this page must not
// either: a state page says roughly where a spot is (nearest town) and sends
// people to the app for the pin.
//
// NO DEPENDENCIES, matching scripts/sync-brand.mjs. Plain string templates.
//
//   node scripts/build-state-pages.mjs

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data', 'states');
const OUT = join(ROOT, 'site', 'camping');
const SITE = 'https://roadwild.org';

// Under this many public spots a page is built but kept out of the index
// (spec Q3). A sample-data page is ALWAYS noindex: it is a preview.
const NOINDEX_BELOW = 10;
const ROWS_BEFORE_FOLD = 25;

// TOWN PAGES: /camping/<town>-<state>, e.g. /camping/moab-utah. Flat on
// purpose: a /camping/utah/ folder beside /camping/utah.html is a file and a
// directory with one name, and how a host resolves that pair is not a thing to
// find out in production.
//
// A town gets a page when at least TOWN_MIN places name it as their nearest
// town, within TOWN_RADIUS_MI (the same radius the state page's "Towns with
// the most places nearby" uses). Below that a page is a thin list, and a few
// hundred thin pages can cost the whole site standing with search engines.
// Lowering this is a deliberate decision, not a tweak.
//
// A town page counts spots from EVERY state file, not only its own: a Utah
// spot whose nearest town is "Bear River, WY" belongs on the Bear River page,
// marked as being in Utah. Near a state line, that is the whole point.
const TOWN_MIN = 8;
const TOWN_RADIUS_MI = 25;

const STATES = {
  AL: ['Alabama', 'South'], AK: ['Alaska', 'West'], AZ: ['Arizona', 'Southwest'], AR: ['Arkansas', 'South'],
  CA: ['California', 'West'], CO: ['Colorado', 'Mountain West'], CT: ['Connecticut', 'Northeast'],
  DE: ['Delaware', 'Northeast'], DC: ['District of Columbia', 'Northeast'], FL: ['Florida', 'South'],
  GA: ['Georgia', 'South'], HI: ['Hawaii', 'West'], ID: ['Idaho', 'Mountain West'], IL: ['Illinois', 'Midwest'],
  IN: ['Indiana', 'Midwest'], IA: ['Iowa', 'Midwest'], KS: ['Kansas', 'Midwest'], KY: ['Kentucky', 'South'],
  LA: ['Louisiana', 'South'], ME: ['Maine', 'Northeast'], MD: ['Maryland', 'Northeast'],
  MA: ['Massachusetts', 'Northeast'], MI: ['Michigan', 'Midwest'], MN: ['Minnesota', 'Midwest'],
  MS: ['Mississippi', 'South'], MO: ['Missouri', 'Midwest'], MT: ['Montana', 'Mountain West'],
  NE: ['Nebraska', 'Midwest'], NV: ['Nevada', 'Southwest'], NH: ['New Hampshire', 'Northeast'],
  NJ: ['New Jersey', 'Northeast'], NM: ['New Mexico', 'Southwest'], NY: ['New York', 'Northeast'],
  NC: ['North Carolina', 'South'], ND: ['North Dakota', 'Midwest'], OH: ['Ohio', 'Midwest'],
  OK: ['Oklahoma', 'Southwest'], OR: ['Oregon', 'West'], PA: ['Pennsylvania', 'Northeast'],
  RI: ['Rhode Island', 'Northeast'], SC: ['South Carolina', 'South'], SD: ['South Dakota', 'Midwest'],
  TN: ['Tennessee', 'South'], TX: ['Texas', 'Southwest'], UT: ['Utah', 'Mountain West'],
  VT: ['Vermont', 'Northeast'], VA: ['Virginia', 'South'], WA: ['Washington', 'West'],
  WV: ['West Virginia', 'South'], WI: ['Wisconsin', 'Midwest'], WY: ['Wyoming', 'Mountain West'],
};
const REGIONS = ['West', 'Mountain West', 'Southwest', 'Midwest', 'South', 'Northeast'];

const NEIGHBORS = {
  AL: 'FL GA MS TN', AK: '', AZ: 'CA CO NM NV UT', AR: 'LA MO MS OK TN TX', CA: 'AZ NV OR',
  CO: 'AZ KS NE NM OK UT WY', CT: 'MA NY RI', DE: 'MD NJ PA', DC: 'MD VA', FL: 'AL GA',
  GA: 'AL FL NC SC TN', HI: '', ID: 'MT NV OR UT WA WY', IL: 'IA IN KY MO WI', IN: 'IL KY MI OH',
  IA: 'IL MN MO NE SD WI', KS: 'CO MO NE OK', KY: 'IL IN MO OH TN VA WV', LA: 'AR MS TX', ME: 'NH',
  MD: 'DC DE PA VA WV', MA: 'CT NH NY RI VT', MI: 'IN OH WI', MN: 'IA ND SD WI', MS: 'AL AR LA TN',
  MO: 'AR IA IL KS KY NE OK TN', MT: 'ID ND SD WY', NE: 'CO IA KS MO SD WY', NV: 'AZ CA ID OR UT',
  NH: 'MA ME VT', NJ: 'DE NY PA', NM: 'AZ CO OK TX UT', NY: 'CT MA NJ PA VT', NC: 'GA SC TN VA',
  ND: 'MN MT SD', OH: 'IN KY MI PA WV', OK: 'AR CO KS MO NM TX', OR: 'CA ID NV WA',
  PA: 'DE MD NJ NY OH WV', RI: 'CT MA', SC: 'GA NC', SD: 'IA MN MT ND NE WY',
  TN: 'AL AR GA KY MO MS NC VA', TX: 'AR LA NM OK', UT: 'AZ CO ID NM NV WY', VT: 'MA NH NY',
  VA: 'DC KY MD NC TN WV', WA: 'ID OR', WV: 'KY MD OH PA VA', WI: 'IA IL MI MN',
  WY: 'CO ID MT NE SD UT',
};

// Spot groups, in page order. Words chosen to describe the listing, never to
// promise what a night there is like: no "free", no "legal".
const GROUPS = [
  { key: 'campground', title: 'Campgrounds', types: ['paid_camp'] },
  { key: 'rv', title: 'RV parks', types: ['rv_park'] },
  { key: 'primitive', title: 'Dispersed and primitive camping', types: ['free_camp', 'boondocking', 'blm'] },
  { key: 'other', title: 'Other overnight stops', types: ['walmart', 'truck_stop', 'rest_stop', 'retail'] },
  { key: 'unknown', title: 'Spot, type unconfirmed', types: ['unknown'] },
];

// Strongest first. Mirrors the badge order in exportPublicSpots.
const BADGES = {
  nomad: { label: 'Verified by a nomad', tone: 'sage', why: 'A Road Wild member reported on it from the ground.' },
  agency: { label: 'Agency record', tone: 'sage', why: 'From an official listing: Recreation.gov, the Forest Service or the National Park Service.' },
  policy: { label: 'Overnight policy sourced', tone: 'sky', why: 'We have a source for whether overnight stays are allowed.' },
  access_checked: { label: 'Access checked', tone: 'sky', why: 'Someone researched how you get in. Not a confirmation that overnight stays are allowed.' },
  listed_business: { label: 'Listed business, not yet confirmed', tone: 'plain', why: 'A private campground or RV park from map data. We have not yet confirmed it is open.' },
};

// Within each group, stronger badges come first (decided 2026-10-07): most
// public spots are unconfirmed listed businesses, and a page that opens on
// those buries the agency and research-checked rows. Unknown badges sort last.
const BADGE_ORDER = Object.keys(BADGES);
function badgeRank(b) {
  const i = BADGE_ORDER.indexOf(b);
  return i === -1 ? BADGE_ORDER.length : i;
}

// Types are listed in the order a page should reach for them when it picks
// examples: the places a person drives to see come before the ones every town
// has. `services` groups are utilities (decided for the planner too) -- the
// page counts them and names none, because a list of laundromats is not a
// reason to visit a state.
const ACTIVITY_GROUPS = [
  { title: 'Outdoors', types: ['hot_springs', 'hiking', 'scenic_drive', 'paddling', 'rock_climbing', 'wildlife_viewing', 'birding', 'stargazing', 'caving', 'fishing', 'biking', 'boating', 'swimming', 'winter_sports', 'horseback_riding', 'off_roading', 'camping', 'picnicking', 'hunting', 'photography'] },
  { title: 'Culture and history', types: ['museum', 'historic_site', 'historic_downtown', 'science_center', 'planetarium', 'interpretive_program', 'live_music', 'arts_culture', 'plaza', 'workshop_class', 'library'] },
  { title: 'Food and drink', types: ['brewery_distillery', 'farmers_market', 'market', 'local_eats'] },
  { title: 'Nomad services', services: true, types: ['laundromat', 'shower', 'dump_station', 'drinking_water', 'coworking'] },
];
const ACTIVITY_EXAMPLES = 12;

// Plural labels for the per-type counts under each group.
const TYPE_LABELS = {
  hiking: 'Hikes and trails', camping: 'Camping', hot_springs: 'Hot springs', rock_climbing: 'Climbing',
  fishing: 'Fishing', biking: 'Biking', paddling: 'Paddling', boating: 'Boating', swimming: 'Swimming',
  wildlife_viewing: 'Wildlife viewing', birding: 'Birding', horseback_riding: 'Horseback riding',
  winter_sports: 'Winter sports', scenic_drive: 'Scenic drives', off_roading: 'Off-roading', hunting: 'Hunting',
  picnicking: 'Picnic areas', stargazing: 'Stargazing', caving: 'Caves', photography: 'Photo spots',
  historic_site: 'Historic sites', interpretive_program: 'Ranger and interpretive programs', museum: 'Museums',
  arts_culture: 'Arts and galleries', historic_downtown: 'Historic downtowns', plaza: 'Plazas',
  live_music: 'Live music', science_center: 'Science centers', planetarium: 'Planetariums', library: 'Libraries',
  workshop_class: 'Workshops and classes', brewery_distillery: 'Breweries, wineries and distilleries',
  farmers_market: 'Markets and farm stands', market: 'Markets', local_eats: 'Local eats', laundromat: 'Laundromats',
  shower: 'Showers', dump_station: 'Dump stations', drinking_water: 'Drinking water', coworking: 'Coworking',
};

// Examples for one group, chosen for range instead of taking the first rows of
// the export (for Washington those were three trails on one Hanford reach):
//   - cycle through the group's types in its order, one pick per type per turn;
//   - prefer a town no earlier pick came from, so Seattle does not fill a card;
//   - inside a type, order by a hash of the name, so the sample is not every
//     name that starts with "A" and still comes out the same on every build.
// Names that do not start with a letter (".01 - Weather Permitting", an
// artwork; "1890 Seattle Fire Department Bell") are left out of the sample
// only -- they still count.
//
// An activity's `city` is the town whose search radius found it, and the
// export carries no state for it: Manhattan museums arrive on the New York
// page labelled Weehawken or Guttenberg, NJ. Until the export sends the
// town's state, a town name that also appears in a neighbouring state's
// activities is only used once every other choice is spent. It still shows
// in full if it gets picked; the label is the source's, not ours to rewrite.
// farmers_market is the loosest type the importer writes: it holds real
// farmers' markets and also "Juba Shopping Mall" and "Hoven Equipment". The
// count stays as the data has it; the sample only shows names that say what
// they are.
const SAMPLE_NAME = { farmers_market: /market|farm|green|orchard|produce|stand|mercado/i };

function nameHash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function pickExamples(list, types, n, borderTowns) {
  const queues = types
    .map(t => list.filter(a => a.type === t && /^[A-Za-z]/.test(a.name) && (SAMPLE_NAME[t] || /./).test(a.name))
      .sort((x, y) => nameHash(x.name) - nameHash(y.name) || x.name.localeCompare(y.name)))
    .filter(q => q.length);
  const picked = [], names = new Set(), towns = new Set();
  const take = (q, strict) => {
    const i = q.findIndex(a => !names.has(a.name.toLowerCase())
      && !(strict && a.city && (towns.has(a.city) || borderTowns.has(a.city))));
    if (i === -1) return false;
    const [a] = q.splice(i, 1);
    names.add(a.name.toLowerCase());
    if (a.city) towns.add(a.city);
    picked.push(a);
    return true;
  };
  for (const strict of [true, false]) {
    let moved = true;
    while (picked.length < n && moved) {
      moved = false;
      for (const q of queues) if (picked.length < n && take(q, strict)) moved = true;
    }
  }
  return picked;
}

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = name => name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const fmt = n => n.toLocaleString('en-US');

// "Leavenworth, WA" on a Washington page reads as "Leavenworth"; a town over
// the border keeps its state.
function townLabel(town, code) {
  if (!town) return null;
  return town.endsWith(`, ${code}`) ? town.slice(0, -4) : town;
}
function whereText(spot, code) {
  const t = townLabel(spot.town, code);
  if (!t) return 'Nearest town not yet known';
  const mi = spot.town_mi;
  if (mi == null || mi <= 10) return `near ${t}`;
  return `${Math.round(mi)} mi from ${t}`;
}

function header() {
  return `    <header class="site-header">
      <div class="wrap">
        <a class="wordmark" href="/">
          <span class="mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <path d="M11 27 Q15 19 14.5 13 Q14 8 16 5" />
              <path d="M21 27 Q19 19 19 13 Q19 8 16 5" opacity=".55" />
            </svg>
          </span>
          Road Wild
        </a>
        <nav class="nav" aria-label="Primary">
          <a class="nav-hide" href="/features">Features</a>
          <a class="nav-hide" href="/pricing">Pricing</a>
          <a class="nav-hide" href="/about">About</a>
          <a class="btn btn-cta btn-sm" href="/beta"><span class="cta-full">Request beta access</span><span class="cta-short">Beta access</span></a>
        </nav>
      </div>
    </header>`;
}

function footer(osm) {
  return `    <footer class="site-footer">
      <div class="wrap">
        <div class="footer-grid">
          <div>
            <a class="wordmark" href="/">
              <span class="mark" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                  <path d="M11 27 Q15 19 14.5 13 Q14 8 16 5" />
                  <path d="M21 27 Q19 19 19 13 Q19 8 16 5" opacity=".55" />
                </svg>
              </span>
              Road Wild
            </a>
            <p class="footer-note">
              A map of overnight spots and things to do, for people who actually live on
              the road. Currently in private beta.
            </p>
          </div>
          <nav class="footer-links" aria-label="Footer">
            <a href="/camping/">Camping by state</a>
            <a href="/features">Features</a>
            <a href="/pricing">Pricing</a>
            <a href="/about">About</a>
            <a href="/beta">Beta access</a>
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
          </nav>
        </div>
        ${osm ? '<p class="footer-note">Some listings contain information from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, &copy; OpenStreetMap contributors, available under the Open Database License.</p>\n        ' : ''}<p class="footer-note">© <span id="year">2026</span> Road Wild.</p>
      </div>
    </footer>`;
}

function head({ title, description, path, noindex, crumbs }) {
  const ld = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: crumbs.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + url })),
  };
  return `  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${SITE}${path}" />
    ${noindex ? '<meta name="robots" content="noindex" />\n    ' : ''}<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <meta name="theme-color" content="#2D6A4F" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Road Wild" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${SITE}${path}" />
    <meta property="og:image" content="${SITE}/photos/og-index.jpg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
    <link rel="stylesheet" href="/assets/styles.css" />
    <!-- One measurement script, the Cloudflare beacon before </body>. No cookies, no pixel. Same rule as every page on this site. -->
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
  </head>`;
}

function badge(key) {
  const b = BADGES[key];
  return `<span class="spot-badge ${b.tone}" title="${esc(b.why)}">${esc(b.label)}</span>`;
}

function spotRows(spots, code) {
  return spots.map(s => `<li class="spot-row"><span class="spot-name">${esc(s.name)}</span><span class="spot-where">${esc(whereText(s, code))}</span>${badge(s.badge)}</li>`).join('\n');
}

function statePage(code, data, intro, built, allActs, townPages) {
  const myTowns = townPages.get(code) || new Map();
  const townLink = t => myTowns.has(t) ? `<a href="/camping/${myTowns.get(t).slug}">${esc(t)}</a>` : esc(t);
  const [name] = STATES[code];
  const spots = data.spots || [];
  const acts = data.activities || [];
  const total = spots.length;
  const noindex = data.sample === true || total < NOINDEX_BELOW;
  const path = `/camping/${slug(name)}`;
  const osm = spots.some(s => s.osm) || acts.some(a => a.osm);

  const byGroup = GROUPS.map(g => ({
    ...g,
    spots: spots.filter(s => g.types.includes(s.type))
      .sort((a, b) => badgeRank(a.badge) - badgeRank(b.badge)
        || (townLabel(a.town, code) || '~').localeCompare(townLabel(b.town, code) || '~')
        || a.name.localeCompare(b.name)),
  })).filter(g => g.spots.length);

  const towns = {};
  for (const s of spots) { const t = townLabel(s.town, code); if (t && (s.town_mi ?? 0) <= 25) towns[t] = (towns[t] || 0) + 1; }
  const topTowns = Object.entries(towns).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);

  const borderTowns = new Set();
  for (const c of (NEIGHBORS[code] || '').split(' ').filter(Boolean)) {
    for (const a of allActs[c] || []) if (a.city) borderTowns.add(a.city);
  }
  const actGroups = ACTIVITY_GROUPS.map(g => {
    const list = acts.filter(a => g.types.includes(a.type));
    const byType = g.types.map(t => [t, list.filter(a => a.type === t).length]).filter(([, n]) => n)
      .sort((a, b) => b[1] - a[1]);
    return { ...g, count: list.length, byType, examples: g.services ? [] : pickExamples(list, g.types, ACTIVITY_EXAMPLES, borderTowns) };
  }).filter(g => g.count);


  const neighbors = (NEIGHBORS[code] || '').split(' ').filter(Boolean)
    .map(c => built.has(c) ? `<a href="/camping/${slug(STATES[c][0])}">${esc(STATES[c][0])}</a>` : `<span class="muted">${esc(STATES[c][0])}</span>`);

  const title = `Camping in ${name}: ${fmt(total)} places to stay — Road Wild`;
  const description = `${fmt(total)} campgrounds, RV parks and backcountry camps in ${name}, each with its nearest town and where our information comes from. Check locally before you stay.`;

  const groupHtml = byGroup.map(g => {
    const first = g.spots.slice(0, ROWS_BEFORE_FOLD), rest = g.spots.slice(ROWS_BEFORE_FOLD);
    return `          <section class="spot-group" id="${g.key}" aria-labelledby="${g.key}-h">
            <h3 id="${g.key}-h">${esc(g.title)} <span class="count">${fmt(g.spots.length)}</span></h3>
            <ul class="spot-list">
${spotRows(first, code)}
            </ul>${rest.length ? `
            <details class="spot-more">
              <summary>Show all ${fmt(g.spots.length)}</summary>
              <ul class="spot-list">
${spotRows(rest, code)}
              </ul>
            </details>` : ''}
          </section>`;
  }).join('\n');

  return `<!doctype html>
<html lang="en">
${head({ title, description, path, noindex, crumbs: [['Home', '/'], ['Camping', '/camping/'], [name, path]] })}
  <body>
    <a class="skip-link" href="#main">Skip to content</a>
${header()}
    <main id="main">${data.sample ? `
      <div class="preview-bar"><div class="wrap">${esc(data.sample_note)} This page is not indexed.</div></div>` : ''}
      <section class="state-hero">
        <div class="wrap">
          <nav class="crumbs small" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/camping/">Camping</a> › ${esc(name)}</nav>
          <p class="eyebrow">Camping by state</p>
          <h1>Camping in ${esc(name)}</h1>
          <p class="lede">${fmt(total)} places to stay, each with its nearest town and where our information comes from.</p>
          ${intro ? `<div class="state-intro">${intro.split(/\n\n+/).map(p => `<p>${esc(p)}</p>`).join('')}</div>` : '<p class="muted small">Intro not written yet.</p>'}
        </div>
      </section>

      <section class="section-tight">
        <div class="wrap">
          <div class="glance">
${byGroup.map(g => `            <a class="glance-item" href="#${g.key}"><span class="glance-num">${fmt(g.spots.length)}</span><span class="glance-label">${esc(g.title)}</span></a>`).join('\n')}
            <div class="glance-item"><span class="glance-num">${fmt(acts.length)}</span><span class="glance-label">Things to do</span></div>
          </div>
          <p class="small muted mt-s">Data as of ${esc(data.generated_at)}.</p>
        </div>
      </section>

      <section class="section-tight">
        <div class="wrap">
          <div class="score-slot">
            <div>
              <p class="eyebrow">Boondocking Score</p>
              <h2>How easy is it to park free overnight in ${esc(name)}?</h2>
              <p class="muted">Coming soon: nomads will rate how easy it is to find a free, tolerated place to sleep here. A score shows once at least five people have reported.</p>
            </div>
            <a class="btn btn-ghost" href="/beta?ref=state-${slug(name)}-score">Join the beta to add yours</a>
          </div>
        </div>
      </section>
${topTowns.length ? `
      <section class="section-tight">
        <div class="wrap">
          <h2 class="h-sm">Towns with the most places nearby</h2>
          <ul class="town-list">
${topTowns.map(([t, n]) => `            <li><span>${townLink(t)}</span><span class="count">${fmt(n)}</span></li>`).join('\n')}
          </ul>${(() => {
            // Every other town page in this state, so each one is linked from
            // somewhere a crawler and a person will find it.
            const top = new Set(topTowns.map(([t]) => t));
            const more = [...myTowns.entries()].filter(([t]) => !top.has(t))
              .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
            return more.length ? `
          <p class="small mt-s">More towns: ${more.map(([t, v]) => `<a href="/camping/${v.slug}">${esc(t)}</a>`).join(' · ')}</p>` : '';
          })()}
        </div>
      </section>
` : ''}
      <section>
        <div class="wrap">
          <div class="section-head">
            <h2>Places to stay</h2>
            <p class="lede">Strongest badge first, then by nearest town. The badge says where our information comes from. A badge is not permission to stay overnight.</p>
          </div>
${groupHtml}
          <div class="badge-key">
            <h3 class="h-sm">What the badges mean</h3>
            <ul>
${Object.keys(BADGES).map(k => `              <li>${badge(k)} <span>${esc(BADGES[k].why)}</span></li>`).join('\n')}
            </ul>
          </div>
        </div>
      </section>
${actGroups.length ? `
      <section class="section-alt">
        <div class="wrap">
          <div class="section-head">
            <h2>Things to do in ${esc(name)}</h2>
            <p class="lede">${fmt(acts.length)} places on the Road Wild map, from trailheads and museums to laundromats. A sample of each below; the app shows them all on the map.</p>
          </div>
          <div class="grid grid-2">
${actGroups.map(g => `            <article class="card">
              <h3>${esc(g.title)} <span class="count">${fmt(g.count)}</span></h3>
              <p class="act-types small">${[...g.byType.slice(0, 6).map(([t, n]) => `${esc(TYPE_LABELS[t] || t)} ${fmt(n)}`),
                ...(g.byType.length > 6 ? [`${g.byType.length - 6} more kinds`] : [])].join(' · ')}</p>${g.examples.length ? `
              <ul class="act-list">
${g.examples.map(a => `                <li>${esc(a.name)}${a.city ? ` <span class="muted">· ${esc(a.city)}</span>` : ''}</li>`).join('\n')}
              </ul>` : ''}
            </article>`).join('\n')}
          </div>
        </div>
      </section>
` : ''}
      <section>
        <div class="wrap">
          <div class="check-locally">
            <h2 class="h-sm">Check locally</h2>
            <p>
              A listing is a lead, not a promise. These are places we know about, not places
              we have confirmed you can sleep tonight. Rules, closures, seasons and fees change,
              and forest roads and passes close for snow. Check signs and local rules before
              you commit to a night somewhere, and tell us when something is wrong.
            </p>
          </div>
        </div>
      </section>

      <section class="section-alt">
        <div class="wrap">
          <div class="cta-band">
            <h2>Get the details in the app</h2>
            <p>Maps, pins, photos, check-ins and reviews from nomads who stayed live in Road Wild. It's in private beta.</p>
            <a class="btn btn-cta" href="/beta?ref=state-${slug(name)}">Request beta access</a>
          </div>
        </div>
      </section>
${neighbors.length ? `
      <section class="section-tight">
        <div class="wrap">
          <p class="small">Neighbouring states: ${neighbors.join(' · ')} · <a href="/camping/">All states</a></p>
        </div>
      </section>
` : ''}    </main>

${footer(osm)}

    <script src="/assets/site.js" defer></script>
    <!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "caa7584d992a409b8fd7166b7dda0d2d"}'></script><!-- End Cloudflare Web Analytics -->
  </body>
</html>
`;
}

// "Near Moab" / "13 mi from Moab", plus the state when the spot is over a line.
function townWhere(spot, homeCode) {
  const mi = spot.town_mi;
  const dist = mi == null ? 'Distance not known' : mi <= 1 ? 'Under a mile' : `${Math.round(mi)} mi`;
  return spot.from === homeCode ? dist : `${dist}, in ${STATES[spot.from][0]}`;
}

function townPage(town, data, others, allActs) {
  const { code, name, slug: tslug, spots } = town;
  const [stateName] = STATES[code];
  const statePath = `/camping/${slug(stateName)}`;
  const path = `/camping/${tslug}`;
  const total = spots.length;
  const crossBorder = spots.filter(s => s.from !== code);
  const osm = spots.some(s => s.osm);

  const byGroup = GROUPS.map(g => ({
    ...g,
    spots: spots.filter(s => g.types.includes(s.type))
      .sort((a, b) => badgeRank(a.badge) - badgeRank(b.badge)
        || (a.town_mi ?? 99) - (b.town_mi ?? 99) || a.name.localeCompare(b.name)),
  })).filter(g => g.spots.length);

  // Things to do. An activity's `city` is the town whose search radius found
  // it, with no state (see pickExamples). Take only this state's activities
  // labelled with this town, and none at all if a neighbouring state also has
  // activities under the same town name -- then the label is ambiguous and a
  // wrong list is worse than no list.
  const ambiguous = (NEIGHBORS[code] || '').split(' ').filter(Boolean)
    .some(c => (allActs[c] || []).some(a => a.city === name));
  const acts = ambiguous ? [] : (data.activities || []).filter(a => a.city === name);
  const actGroups = acts.length < 3 ? [] : ACTIVITY_GROUPS.map(g => {
    const list = acts.filter(a => g.types.includes(a.type));
    const byType = g.types.map(t => [t, list.filter(a => a.type === t).length]).filter(([, n]) => n)
      .sort((a, b) => b[1] - a[1]);
    return { ...g, count: list.length, byType, examples: g.services ? [] : pickExamples(list, g.types, 8, new Set()) };
  }).filter(g => g.count);

  const rows = list => list.map(s => `<li class="spot-row"><span class="spot-name">${esc(s.name)}</span><span class="spot-where">${esc(townWhere(s, code))}</span>${badge(s.badge)}</li>`).join('\n');
  const groupHtml = byGroup.map(g => {
    const first = g.spots.slice(0, ROWS_BEFORE_FOLD), rest = g.spots.slice(ROWS_BEFORE_FOLD);
    return `          <section class="spot-group" id="${g.key}" aria-labelledby="${g.key}-h">
            <h3 id="${g.key}-h">${esc(g.title)} <span class="count">${fmt(g.spots.length)}</span></h3>
            <ul class="spot-list">
${rows(first)}
            </ul>${rest.length ? `
            <details class="spot-more">
              <summary>Show all ${fmt(g.spots.length)}</summary>
              <ul class="spot-list">
${rows(rest)}
              </ul>
            </details>` : ''}
          </section>`;
  }).join('\n');

  const title = `Camping near ${name}, ${stateName}: ${fmt(total)} places to stay — Road Wild`;
  const description = `${fmt(total)} campgrounds, RV parks and backcountry camps around ${name}, ${stateName}, each with its distance from town and where our information comes from. Check locally before you stay.`;
  const overLine = [...new Set(crossBorder.map(s => STATES[s.from][0]))].join(' and ');
  const borderNote = crossBorder.length === 1
    ? ` One of them is over the state line in ${overLine}. It's listed here because ${name} is still its nearest town.`
    : crossBorder.length
      ? ` ${fmt(crossBorder.length)} of them are over the state line in ${overLine}. They're listed here because ${name} is still their nearest town.`
      : '';

  return `<!doctype html>
<html lang="en">
${head({ title, description, path, noindex: data.sample === true, crumbs: [['Home', '/'], ['Camping', '/camping/'], [stateName, statePath], [name, path]] })}
  <body>
    <a class="skip-link" href="#main">Skip to content</a>
${header()}
    <main id="main">${data.sample ? `
      <div class="preview-bar"><div class="wrap">${esc(data.sample_note)} This page is not indexed.</div></div>` : ''}
      <section class="state-hero">
        <div class="wrap">
          <nav class="crumbs small" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/camping/">Camping</a> › <a href="${statePath}">${esc(stateName)}</a> › ${esc(name)}</nav>
          <p class="eyebrow">Camping near a town</p>
          <h1>Camping near ${esc(name)}, ${esc(stateName)}</h1>
          <p class="lede">${fmt(total)} places to stay with ${esc(name)} as their nearest town, up to ${TOWN_RADIUS_MI} miles out, each with where our information comes from.${esc(borderNote)}</p>
        </div>
      </section>

      <section class="section-tight">
        <div class="wrap">
          <div class="glance">
${byGroup.map(g => `            <a class="glance-item" href="#${g.key}"><span class="glance-num">${fmt(g.spots.length)}</span><span class="glance-label">${esc(g.title)}</span></a>`).join('\n')}${actGroups.length ? `
            <a class="glance-item" href="#things-to-do"><span class="glance-num">${fmt(acts.length)}</span><span class="glance-label">Things to do</span></a>` : ''}
          </div>
          <p class="small muted mt-s">Data as of ${esc(data.generated_at)}.</p>
        </div>
      </section>

      <section>
        <div class="wrap">
          <div class="section-head">
            <h2>Places to stay near ${esc(name)}</h2>
            <p class="lede">Strongest badge first, then closest to town. The badge says where our information comes from. A badge is not permission to stay overnight.</p>
          </div>
${groupHtml}
          <div class="badge-key">
            <h3 class="h-sm">What the badges mean</h3>
            <ul>
${Object.keys(BADGES).map(k => `              <li>${badge(k)} <span>${esc(BADGES[k].why)}</span></li>`).join('\n')}
            </ul>
          </div>
        </div>
      </section>
${actGroups.length ? `
      <section class="section-alt" id="things-to-do">
        <div class="wrap">
          <div class="section-head">
            <h2>Things to do around ${esc(name)}</h2>
            <p class="lede">${fmt(acts.length)} places on the Road Wild map near ${esc(name)}. A sample of each below; the app shows them all on the map.</p>
          </div>
          <div class="grid grid-2">
${actGroups.map(g => `            <article class="card">
              <h3>${esc(g.title)} <span class="count">${fmt(g.count)}</span></h3>
              <p class="act-types small">${g.byType.slice(0, 6).map(([t, n]) => `${esc(TYPE_LABELS[t] || t)} ${fmt(n)}`).join(' · ')}</p>${g.examples.length ? `
              <ul class="act-list">
${g.examples.map(a => `                <li>${esc(a.name)}</li>`).join('\n')}
              </ul>` : ''}
            </article>`).join('\n')}
          </div>
        </div>
      </section>
` : ''}
      <section>
        <div class="wrap">
          <div class="check-locally">
            <h2 class="h-sm">Check locally</h2>
            <p>
              A listing is a lead, not a promise. These are places we know about, not places
              we have confirmed you can sleep tonight. Rules, closures, seasons and fees change,
              and forest roads and passes close for snow. Check signs and local rules before
              you commit to a night somewhere, and tell us when something is wrong.
            </p>
          </div>
        </div>
      </section>

      <section class="section-alt">
        <div class="wrap">
          <div class="cta-band">
            <h2>See these on the map</h2>
            <p>Pins, road access, photos, check-ins and reviews from nomads who stayed live in Road Wild. It's in private beta.</p>
            <a class="btn btn-cta" href="/beta?ref=town-${esc(tslug)}">Request beta access</a>
          </div>
        </div>
      </section>

      <section class="section-tight">
        <div class="wrap">
          <p class="small"><a href="${statePath}">All camping in ${esc(stateName)}</a>${others.length ? ` · Other towns: ${others.map(o => `<a href="/camping/${o.slug}">${esc(o.name)}</a>`).join(' · ')}` : ''}</p>
        </div>
      </section>
    </main>

${footer(osm)}

    <script src="/assets/site.js" defer></script>
    <!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "caa7584d992a409b8fd7166b7dda0d2d"}'></script><!-- End Cloudflare Web Analytics -->
  </body>
</html>
`;
}

function indexPage(built, counts, anySample) {
  const title = 'Camping by state — Road Wild';
  const description = 'Campgrounds, RV parks and backcountry camps in every US state, with nearest towns and where our information comes from.';
  const regions = REGIONS.map(r => {
    const codes = Object.keys(STATES).filter(c => STATES[c][1] === r).sort((a, b) => STATES[a][0].localeCompare(STATES[b][0]));
    return `          <div class="region">
            <h3 class="h-sm">${esc(r)}</h3>
            <ul class="state-list">
${codes.map(c => built.has(c)
    ? `              <li><a href="/camping/${slug(STATES[c][0])}">${esc(STATES[c][0])}</a><span class="count">${fmt(counts[c])}</span></li>`
    : `              <li class="muted">${esc(STATES[c][0])}<span class="count">soon</span></li>`).join('\n')}
            </ul>
          </div>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en">
${head({ title, description, path: '/camping/', noindex: anySample, crumbs: [['Home', '/'], ['Camping', '/camping/']] })}
  <body>
    <a class="skip-link" href="#main">Skip to content</a>
${header()}
    <main id="main">${anySample ? `
      <div class="preview-bar"><div class="wrap">Preview: only states with data are linked. This page is not indexed.</div></div>` : ''}
      <section>
        <div class="wrap">
          <div class="section-head">
            <p class="eyebrow">Camping by state</p>
            <h1>Where to stay, state by state</h1>
            <p class="lede">Campgrounds, RV parks and backcountry camps from the Road Wild map, with their nearest town and where our information comes from.</p>
          </div>
          <div class="regions">
${regions}
          </div>
        </div>
      </section>
    </main>

${footer(false)}

    <script src="/assets/site.js" defer></script>
    <!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "caa7584d992a409b8fd7166b7dda0d2d"}'></script><!-- End Cloudflare Web Analytics -->
  </body>
</html>
`;
}

// Agency data (mostly Forest Service) stores some names in block capitals:
// "(LAKE ALPINE) SILVER TIP CAMPGROUND". Recase ONLY names with no lowercase
// letter at all, keeping acronyms and "(GA)"-style state tags upper, and move
// a leading parenthetical to the end so the name starts with the name. Page
// display only -- the app's data is untouched. Anything already mixed-case is
// shown exactly as the source wrote it.
const GROUP_NAME = /\bgroup(sites?)?\b/i;   // also "Groupsite" (NC)
const CORRAL_NAME = /\bstock\s+corrals?\b|\bcorrals?\s*$/i;
// Not somewhere to stay at all (decided with Robyn 2026-10-12): residential
// mobile home parks, storage lots and plain businesses ("R&T Diesel Repair")
// that an old import typed rv_park. A name that also says RV, camp or resort is
// a real mixed park and stays.
const NOT_LODGING_NAME = /\bmobile\b|\bmhp\b|trailer (park|court)|\bhousing\b|\bestates\b|storage|trucking|repair|car ?wash|\bcapital\b|rv sales/i;
const LODGING_WORD = /\bRV\b|camp|resort/i;

const KEEP_UPPER = new Set(['RV', 'OHV', 'ATV', 'NF', 'NP', 'US', 'BLM', 'USFS', 'CCC', 'KOA', 'YMCA', 'II', 'III', 'IV']);
const SMALL_WORDS = new Set(['of', 'and', 'the', 'at', 'on', 'in', 'by', 'to', 'a']);

function tidyName(name) {
  // A bracketed state code says nothing on a page that is already one state,
  // and the source can be wrong: "Lake Creek Campground (ID)" is in Montana.
  // "Peter'S" is how block-capital sources come out of a naive recase.
  const s = String(name || '')
    .replace(/\s*\(\s*([A-Za-z]{2})\s*\)/g, (m, st) => (STATES[st.toUpperCase()] ? '' : m))
    .replace(/(\w)'S\b/g, "$1's")
    .trim();
  if (!s || /[a-z]/.test(s)) return s;
  let out = s.split(/(\s+|-|\/|\(|\))/).map((tok, i) => {
    if (!/[A-Z]/.test(tok)) return tok;
    if (KEEP_UPPER.has(tok)) return tok;
    const lower = tok.toLowerCase();
    if (i > 0 && SMALL_WORDS.has(lower)) return lower;
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }).join('');
  out = out.replace(/\((\w\w)\)/g, (m, st) => STATES[st.toUpperCase()] ? `(${st.toUpperCase()})` : m);
  const lead = out.match(/^\(([^)]+)\)\s*(.+)$/);
  if (lead) out = `${lead[2]} (${lead[1]})`;
  return out;
}

// ---------------------------------------------------------------------------

const intros = existsSync(join(ROOT, 'data', 'intros.json'))
  ? JSON.parse(readFileSync(join(ROOT, 'data', 'intros.json'), 'utf8')) : {};
const files = existsSync(DATA) ? readdirSync(DATA).filter(f => /^[a-z]{2}\.json$/.test(f)) : [];
const loaded = {};
for (const f of files) {
  const code = f.slice(0, 2).toUpperCase();
  if (!STATES[code]) continue;
  const data = JSON.parse(readFileSync(join(DATA, f), 'utf8'));
  // Belt and braces: the export never sends these, and a page must never show them.
  const text = JSON.stringify(data);
  if (/"(lat|lon|lng|latitude|longitude|id|share_token)"\s*:/.test(text)) {
    throw new Error(`${f} contains a coordinate or id field. Refusing to build.`);
  }
  for (const r of [...(data.spots || []), ...(data.activities || [])]) r.name = tidyName(r.name);
  // Same rule seedSpots applies to new imports (decided with Robyn
  // 2026-10-07/09): group-only sites and stock corrals are not a place one van
  // can spend the night. Older rows predate that rule, so drop them here too.
  data.spots = (data.spots || []).filter(s => !GROUP_NAME.test(s.name) && !CORRAL_NAME.test(s.name)
    && !(NOT_LODGING_NAME.test(s.name) && !LODGING_WORD.test(s.name)));
  loaded[code] = data;
}
const built = new Set(Object.keys(loaded));
const allActs = Object.fromEntries(Object.entries(loaded).map(([c, d]) => [c, d.activities || []]));
mkdirSync(OUT, { recursive: true });

// Towns, from every state's spots. Key is "Moab, UT" exactly as the export
// writes it; a town page lives under the town's state, which must be built.
const townSpots = new Map();
for (const [from, data] of Object.entries(loaded)) {
  for (const s of data.spots || []) {
    const m = /^(.+), ([A-Z]{2})$/.exec(s.town || '');
    if (!m || !built.has(m[2]) || (s.town_mi ?? 0) > TOWN_RADIUS_MI) continue;
    if (!townSpots.has(s.town)) townSpots.set(s.town, { name: m[1], code: m[2], spots: [] });
    townSpots.get(s.town).spots.push({ ...s, from });
  }
}
const stateSlugs = new Set(Object.values(STATES).map(([n]) => slug(n)));
const townPages = new Map();   // state code -> Map(town name -> { slug, count })
const towns = [];
const seenSlugs = new Set();
for (const t of townSpots.values()) {
  if (t.spots.length < TOWN_MIN) continue;
  t.slug = `${slug(t.name)}-${slug(STATES[t.code][0])}`;
  // "West, Virginia" would be /camping/west-virginia, which is a state page.
  if (stateSlugs.has(t.slug) || seenSlugs.has(t.slug) || !slug(t.name)) {
    console.warn(`skipped town page for ${t.name}, ${t.code}: slug ${t.slug} is taken`);
    continue;
  }
  seenSlugs.add(t.slug);
  towns.push(t);
  if (!townPages.has(t.code)) townPages.set(t.code, new Map());
  townPages.get(t.code).set(t.name, { slug: t.slug, count: t.spots.length });
}

const counts = {};
let anySample = false;
for (const [code, data] of Object.entries(loaded)) {
  counts[code] = (data.spots || []).length;
  anySample ||= data.sample === true;
  const file = join(OUT, `${slug(STATES[code][0])}.html`);
  writeFileSync(file, statePage(code, data, intros[code], built, allActs, townPages));
  console.log(`wrote ${file.replace(ROOT + '/', '')} (${counts[code]} spots)`);
}

// Town pages are regenerated whole, so a town that drops under TOWN_MIN does
// not leave a stale page behind. Every town page carries this marker; files
// without it in site/camping are hand-made and are never touched.
const TOWN_MARK = '<meta name="rw-generated" content="town" />';
for (const f of readdirSync(OUT)) {
  if (f.endsWith('.html') && readFileSync(join(OUT, f), 'utf8').includes(TOWN_MARK)) unlinkSync(join(OUT, f));
}
for (const t of towns) {
  const others = [...townPages.get(t.code).entries()].filter(([n]) => n !== t.name)
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])).slice(0, 12)
    .map(([n, v]) => ({ name: n, slug: v.slug }));
  const html = townPage(t, loaded[t.code], others, allActs).replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n    ${TOWN_MARK}`);
  writeFileSync(join(OUT, `${t.slug}.html`), html);
}
console.log(`wrote ${towns.length} town pages (towns with at least ${TOWN_MIN} places within ${TOWN_RADIUS_MI} mi)`);
writeFileSync(join(OUT, 'index.html'), indexPage(built, counts, anySample));
console.log(`wrote site/camping/index.html (${built.size} state${built.size === 1 ? '' : 's'})`);

// Sitemap. The hand-written entries in site/sitemap.xml are left alone; this
// owns only the block between the camping markers and rewrites it on every
// build. A page that is noindex (sample data, or under NOINDEX_BELOW spots)
// stays OUT of the sitemap -- listing a page we ask Google not to index sends
// it two opposite signals.
const SITEMAP = join(ROOT, 'site', 'sitemap.xml');
const START = '  <!-- camping:start (generated by scripts/build-state-pages.mjs) -->';
const END = '  <!-- camping:end -->';
const urls = anySample ? [] : ['/camping/', ...Object.entries(loaded)
  .filter(([, d]) => d.sample !== true && (d.spots || []).length >= NOINDEX_BELOW)
  .map(([c]) => `/camping/${slug(STATES[c][0])}`)
  .sort()];
const stateUrls = new Set(urls);
if (!anySample) urls.push(...towns.map(t => `/camping/${t.slug}`).sort());
const block = [START, ...urls.map(u =>
  `  <url><loc>${SITE}${u}</loc><changefreq>monthly</changefreq><priority>${u === '/camping/' ? '0.8' : stateUrls.has(u) ? '0.7' : '0.6'}</priority></url>`), END].join('\n');
let xml = readFileSync(SITEMAP, 'utf8');
const markers = new RegExp(`${START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END}`);
xml = markers.test(xml) ? xml.replace(markers, block) : xml.replace('</urlset>', `${block}\n</urlset>`);
writeFileSync(SITEMAP, xml);
console.log(`wrote site/sitemap.xml (${urls.length} camping URL${urls.length === 1 ? '' : 's'})`);

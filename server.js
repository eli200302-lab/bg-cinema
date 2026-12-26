
const { addonBuilder, serveHTTP } = require("stremio-addon-sdk");

const CATALOG_URL =
  "https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club";

const TORRENTIO_URL =
  "https://torrentio.strem.fun";

const providers = ["nfx", "hbm", "dnp", "amp", "atp"];

const categories = [
  { id: "bg-movies-audio", type: "movie", mode: "audio", name: "🇧🇬 Филми с българско аудио" },
  { id: "bg-movies-subs", type: "movie", mode: "subs", name: "🇧🇬 Филми с български субтитри" },
  { id: "bg-series-audio", type: "series", mode: "audio", name: "🇧🇬 Сериали с българско аудио" },
  { id: "bg-series-subs", type: "series", mode: "subs", name: "🇧🇬 Сериали с български субтитри" }
];

const manifest = {
  id: "org.bgcinema.addon",
  version: "1.0.0",
  name: "🇧🇬 BG Cinema",
  description: "Филми и сериали с българско аудио и субтитри",
  resources: ["catalog", "stream"],
  types: ["movie", "series"],
  catalogs: categories.map(c => ({
    type: c.type,
    id: c.id,
    name: c.name
  })),
  idPrefixes: ["tt"]
};

const builder = new addonBuilder(manifest);

const cache = new Map();

async function getJSON(url) {
  const cached = cache.get(url);

  if (cached && cached.expires > Date.now()) {
    return cached.data;
  }

  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`Upstream error: ${response.status}`);
  }

  const data = await response.json();

  cache.set(url, {
    data,
    expires: Date.now() + 5 * 60 * 1000
  });

  return data;
}

function classify(stream) {
  const text = [
    stream.name || "",
    stream.title || "",
    stream.description || "",
    stream.behaviorHints?.filename || ""
  ].join(" ").toLowerCase();

  const audio =
    /bulgarian audio|bulgarian dub|bg audio|bg dub|българско аудио|бг аудио/.test(text);

  const subs =
    /bulgarian subtitles|bulgarian subs|bg subs|български субтитри|бг субтитри/.test(text);

  const quality =
    /2160p|4k/.test(text) ? 4 :
    /1080p/.test(text) ? 3 :
    /720p/.test(text) ? 2 :
    /480p/.test(text) ? 1 : 0;

  return { audio, subs, quality };
}

function sortStreams(streams) {
  return streams.sort((a, b) => {
    const A = classify(a);
    const B = classify(b);

    return (
      Number(B.audio) - Number(A.audio) ||
      B.quality - A.quality ||
      Number(B.subs) - Number(A.subs)
    );
  });
}

async function getStreams(type, id) {
  const data = await getJSON(
    `${TORRENTIO_URL}/stream/${type}/${encodeURIComponent(id)}.json`
  );

  return data.streams || [];
}

async function getCatalog(type, provider) {
  const data = await getJSON(
    `${CATALOG_URL}/catalog/${type}/${provider}.json`
  );

  return data.metas || [];
}

async function checkItem(item, type, mode) {
  if (!item.id || !item.id.startsWith("tt")) return false;

  try {
    const streams = await getStreams(type, item.id);

    return streams.some(stream => {
      const language = classify(stream);
      return mode === "audio"
        ? language.audio
        : language.subs;
    });
  } catch {
    return false;
  }
}

builder.defineCatalogHandler(async ({ type, id }) => {
  const category = categories.find(
    c => c.id === id && c.type === type
  );

  if (!category) return { metas: [] };

  const results = await Promise.allSettled(
    providers.map(provider => getCatalog(type, provider))
  );

  const items = new Map();

  for (const result of results) {
    if (result.status !== "fulfilled") continue;

    for (const item of result.value) {
      if (item.id && !items.has(item.id)) {
        items.set(item.id, item);
      }
    }
  }

  const candidates = [...items.values()].slice(0, 40);

  const checked = await mapLimit(
  candidates,
  5,
  async item => ({
    item,
    valid: await checkItem(item, type, category.mode)
  })
);
 return {
    metas: checked
      .filter(x => x.valid)
      .map(x => x.item)
  };
});
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current]);
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(limit, items.length) },
      () => worker()
    )
  );

  return results;
}
builder.defineStreamHandler(async ({ type, id }) => {
  try {
    const streams = await getStreams(type, id);
    return { streams: sortStreams(streams) };
  } catch (error) {
    console.error("Torrentio error:", error.message);
    return { streams: [] };
  }
});

const port = process.env.PORT || 7000;

serveHTTP(builder.getInterface(), { port });

console.log(`BG Cinema started on port ${port}`);

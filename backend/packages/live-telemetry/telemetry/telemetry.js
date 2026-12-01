
const internalCache = new Map();

const DEFAULT_CACHE_TTL_SECONDS = 900;
const DEFAULT_MAX_CACHE_ENTRIES = 256;
const DEFAULT_MAX_RANGE_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_REGEX = /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/;

// -------------------------
// CONFIGURATION
// -------------------------

function getIntegerEnv(name, defaultValue, min = 0) {
  const raw = process.env[name];

  if (raw === undefined || raw.trim() === "") {
    return defaultValue;
  }

  const value = Number(raw);

  return Number.isSafeInteger(value) && value >= min
    ? value
    : defaultValue;
}

const CACHE_TTL_MS =
  getIntegerEnv(
    "CACHE_TTL_SECONDS",
    DEFAULT_CACHE_TTL_SECONDS
  ) * 1000;

const MAX_CACHE_ENTRIES = getIntegerEnv(
  "MAX_CACHE_ENTRIES",
  DEFAULT_MAX_CACHE_ENTRIES
);

const MAX_RANGE_DAYS = getIntegerEnv(
  "MAX_RANGE_DAYS",
  DEFAULT_MAX_RANGE_DAYS,
  1
);

const allowedOrigins = [
  "https://gingerpot.damixen.com",
  "https://damixen.github.io",
  "http://localhost:8080",
];

const allowedHosts = new Set(
  (process.env.ALLOWED_HOSTS || "hp-do-sfo3")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean)
);

// -------------------------
// INTERNAL CACHE
// -------------------------

function cacheKey(hostId, mode, date) {
  let key = `telemetry:${mode}:${hostId}`;

  if (date) {
    key += `:${date}`;
  }

  return key;
}

function getCache(key) {
  const entry = internalCache.get(key);

  if (!entry) {
    return null;
  }

  if (Date.now() >= entry.expiresAt) {
    internalCache.delete(key);
    return null;
  }

  // Refresh insertion order for LRU eviction.
  internalCache.delete(key);
  internalCache.set(key, entry);

  return entry.value;
}

function pruneExpiredCache() {
  const now = Date.now();

  for (const [key, entry] of internalCache) {
    if (now >= entry.expiresAt) {
      internalCache.delete(key);
    }
  }
}

function setCache(key, value) {
  if (CACHE_TTL_MS <= 0 || MAX_CACHE_ENTRIES <= 0) {
    return;
  }

  pruneExpiredCache();

  internalCache.delete(key);

  // Evict least recently used entries.
  while (internalCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = internalCache.keys().next().value;
    internalCache.delete(oldestKey);
  }

  internalCache.set(key, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

// -------------------------
// CORS / RESPONSE
// -------------------------

function corsHeaders(origin) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };

  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

function getCorsOrigin(headers) {
  if (process.env.DISABLE_CORS === "true") {
    return "*";
  }

  const origin = headers.origin || headers.Origin;

  if (!origin) {
    // Non-browser clients, including MCP servers.
    return "";
  }

  if (allowedOrigins.includes(origin)) {
    return origin;
  }

  console.log(`Rejected CORS origin: ${origin}`);

  return "";
}

function response(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body,
  };
}

// -------------------------
// DATE VALIDATION
// -------------------------

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_REGEX.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

function isValidWeek(value) {
  if (typeof value !== "string" || !WEEK_REGEX.test(value)) {
    return false;
  }

  const [year, week] = value.split("-W").map(Number);

  // December 28 always belongs to the final ISO week
  // of its ISO week-numbering year.
  const dec28 = new Date(
    `${String(year).padStart(4, "0")}-12-28T00:00:00.000Z`
  );

  const jan1 = new Date(
    `${String(year).padStart(4, "0")}-01-01T00:00:00.000Z`
  );

  const dayOfYear =
    Math.floor((dec28.getTime() - jan1.getTime()) / DAY_MS) + 1;

  const isoDay = dec28.getUTCDay() || 7;

  const maxWeek = Math.floor(
    (dayOfYear - isoDay + 10) / 7
  );

  return week <= maxWeek;
}

function getRangeDayCount(startDate, endDate) {
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);

  return Math.floor((end - start) / DAY_MS) + 1;
}

function getDatesInRange(startDate, endDate) {
  const dates = [];

  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);

  for (let timestamp = start; timestamp <= end; timestamp += DAY_MS) {
    dates.push(
      new Date(timestamp).toISOString().slice(0, 10)
    );
  }

  return dates;
}

// -------------------------
// TELEMETRY RETRIEVAL
// -------------------------

async function getTelemetryBatch(keys) {
  const results = new Map();
  const missingKeys = [];

  // Check internal cache first.
  for (const key of new Set(keys)) {
    const cached = getCache(key);

    if (cached !== null) {
      results.set(key, {
        value: cached,
        source: "hit-internal",
      });
    } else {
      missingKeys.push(key);
    }
  }

  // All requested keys were cached.
  if (missingKeys.length === 0) {
    return results;
  }

  // Retrieve only cache misses from Upstash.
  const resp = await fetch(process.env.UPSTASH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.UPSTASH_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["MGET", ...missingKeys]),
  });

  if (!resp.ok) {
    throw new Error(`Upstash HTTP error: ${resp.status}`);
  }

  const data = await resp.json();

  if (data.error || !Array.isArray(data.result)) {
    throw new Error("Invalid Upstash response");
  }

  if (data.result.length !== missingKeys.length) {
    throw new Error("Unexpected Upstash result length");
  }

  // Parse all results before updating the cache.
  const parsedResults = data.result.map((raw) => {
    if (raw === null) {
      return null;
    }

    const parsed = JSON.parse(raw);

    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      throw new Error("Invalid telemetry object");
    }

    return parsed;
  });

  missingKeys.forEach((key, i) => {
    const parsed = parsedResults[i];

    if (parsed !== null) {
      setCache(key, parsed);
    }

    results.set(key, {
      value: parsed,
      source: parsed === null
        ? "not-found"
        : "miss-upstash",
    });
  });

  return results;
}

async function getTelemetry(key) {
  const results = await getTelemetryBatch([key]);

  return results.get(key);
}

function formatTelemetry(entry) {
  if (process.env.DEBUG === "true") {
    return {
      ...entry.value,
      _cache: entry.source,
    };
  }

  return entry.value;
}

// -------------------------
// RANGE REQUEST
// -------------------------

async function handleRange(
  hostId,
  startDate,
  endDate,
  headers
) {
  if (!startDate || !endDate) {
    return response(400, {
      error: "missing start_date or end_date",
    }, headers);
  }

  if (!isValidDate(startDate) || !isValidDate(endDate)) {
    return response(400, {
      error: "invalid date range",
    }, headers);
  }

  if (startDate > endDate) {
    return response(400, {
      error: "start_date must not be after end_date",
    }, headers);
  }

  const requestedDays = getRangeDayCount(
    startDate,
    endDate
  );

  if (requestedDays > MAX_RANGE_DAYS) {
    return response(400, {
      error: "date range exceeds maximum allowed days",
      max_range_days: MAX_RANGE_DAYS,
      requested_days: requestedDays,
    }, headers);
  }

  const dates = getDatesInRange(startDate, endDate);

  const keys = dates.map((date) =>
    cacheKey(hostId, "daily", date)
  );

  const results = await getTelemetryBatch(keys);

  const telemetry = [];
  const missingDates = [];

  let internalHits = 0;
  let upstashHits = 0;

  for (let i = 0; i < dates.length; i++) {
    const entry = results.get(keys[i]);

    if (entry.value === null) {
      missingDates.push(dates[i]);
      continue;
    }

    if (entry.source === "hit-internal") {
      internalHits++;
    } else if (entry.source === "miss-upstash") {
      upstashHits++;
    }

    telemetry.push(formatTelemetry(entry));
  }

  const body = {
    host_id: hostId,
    mode: "range",
    start_date: startDate,
    end_date: endDate,
    requested_days: requestedDays,
    available_days: telemetry.length,
    missing_dates: missingDates,
    data: telemetry,
  };

  if (process.env.DEBUG === "true") {
    body._cache_summary = {
      internal_hits: internalHits,
      upstash_hits: upstashHits,
      not_found: missingDates.length,
    };
  }

  return response(
    telemetry.length > 0 ? 200 : 404,
    body,
    headers
  );
}

// -------------------------
// MAIN ENTRY POINT
// -------------------------

async function main(args) {
  const http = args.http || {};
  const origin = getCorsOrigin(http.headers || {});
  const headers = corsHeaders(origin);

  if (http.method === "OPTIONS") {
    return response(200, {
      message: "CORS preflight",
    }, headers);
  }

  if (http.method !== "GET") {
    return response(405, {
      error: "method_not_allowed",
    }, {
      ...headers,
      Allow: "GET, OPTIONS",
    });
  }

  const hostId = args.host_id;
  const mode = args.mode;
  const date = args.date;
  const week = args.week;

  if (!hostId) {
    return response(400, {
      error: "missing host_id",
    }, headers);
  }

  if (!allowedHosts.has(hostId)) {
    return response(400, {
      error: "invalid host_id",
    }, headers);
  }

  try {
    let key;

    switch (mode) {
      case "latest":
        key = cacheKey(hostId, mode);
        break;

      case "daily":
        if (!date) {
          return response(400, {
            error: "missing date for daily mode",
          }, headers);
        }

        if (!isValidDate(date)) {
          return response(400, {
            error: "invalid date",
          }, headers);
        }

        key = cacheKey(hostId, mode, date);
        break;

      case "weekly":
        if (!week) {
          return response(400, {
            error: "missing week for weekly mode",
          }, headers);
        }

        if (!isValidWeek(week)) {
          return response(400, {
            error: "invalid week",
          }, headers);
        }

        key = cacheKey(hostId, mode, week);
        break;

      case "range":
        return await handleRange(
          hostId,
          args.start_date,
          args.end_date,
          headers
        );

      default:
        return response(400, {
          error: "invalid mode",
        }, headers);
    }

    const entry = await getTelemetry(key);

    if (entry.value === null) {
      return response(404, {
        error: "not found",
      }, headers);
    }

    return response(
      200,
      formatTelemetry(entry),
      headers
    );

  } catch (err) {
    console.error("Telemetry retrieval failed", err);

    return response(503, {
      error: "telemetry unavailable",
    }, headers);
  }
}

module.exports = { main };

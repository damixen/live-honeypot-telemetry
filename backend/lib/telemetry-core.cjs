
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

// Domain errors are independent of HTTP and MCP.
class TelemetryError extends Error {
  constructor(code, body) {
    super(body.error || code);
    this.name = "TelemetryError";
    this.code = code;
    this.body = body;
  }
}

async function handleRange(hostId, startDate, endDate) {
  if (!startDate || !endDate) {
    throw new TelemetryError("invalid_input", {
      error: "missing start_date or end_date",
    });
  }

  if (!isValidDate(startDate) || !isValidDate(endDate)) {
    throw new TelemetryError("invalid_input", {
      error: "invalid date range",
    });
  }

  if (startDate > endDate) {
    throw new TelemetryError("invalid_input", {
      error: "start_date must not be after end_date",
    });
  }

  const requestedDays = getRangeDayCount(
    startDate,
    endDate
  );

  if (requestedDays > MAX_RANGE_DAYS) {
    throw new TelemetryError("invalid_input", {
      error: "date range exceeds maximum allowed days",
      max_range_days: MAX_RANGE_DAYS,
      requested_days: requestedDays,
    });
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

  if (telemetry.length === 0) {
    throw new TelemetryError("not_found", body);
  }
  return body;
}

async function queryTelemetry(args) {
  const hostId = args.host_id;
  const mode = args.mode;
  const date = args.date;
  const week = args.week;

  if (!hostId) {
    throw new TelemetryError("invalid_input", {
      error: "missing host_id",
    });
  }

  if (!allowedHosts.has(hostId)) {
    throw new TelemetryError("invalid_input", {
      error: "invalid host_id",
    });
  }

  try {
    let key;

    switch (mode) {
      case "latest":
        key = cacheKey(hostId, mode);
        break;

      case "daily":
        if (!date) {
          throw new TelemetryError("invalid_input", {
            error: "missing date for daily mode",
          });
        }

        if (!isValidDate(date)) {
          throw new TelemetryError("invalid_input", {
            error: "invalid date",
          });
        }

        key = cacheKey(hostId, mode, date);
        break;

      case "weekly":
        if (!week) {
          throw new TelemetryError("invalid_input", {
            error: "missing week for weekly mode",
          });
        }

        if (!isValidWeek(week)) {
          throw new TelemetryError("invalid_input", {
            error: "invalid week",
          });
        }

        key = cacheKey(hostId, mode, week);
        break;

      case "range":
        return await handleRange(
          hostId,
          args.start_date,
          args.end_date
        );

      default:
        throw new TelemetryError("invalid_input", {
          error: "invalid mode",
        });
    }

    const entry = await getTelemetry(key);

    if (entry.value === null) {
      throw new TelemetryError("not_found", {
        error: "not found",
      });
    }

    return formatTelemetry(entry);

  } catch (err) {
    if (err instanceof TelemetryError) throw err;
    console.error("Telemetry retrieval failed", err);
    throw new TelemetryError("unavailable", { error: "telemetry unavailable" });
  }
}

module.exports = { queryTelemetry, TelemetryError };

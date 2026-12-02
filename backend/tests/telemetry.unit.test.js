const {
  test,
  beforeEach,
  afterEach,
} = require("node:test");

const assert = require("node:assert/strict");

const MODULE_PATH = require.resolve(
  "../packages/live-telemetry/telemetry/telemetry"
);

const CORE_MODULE_PATH = require.resolve(
  "../lib/telemetry-core.cjs"
);

const HOST_ID = "hp-do-sfo3";

const originalFetch = global.fetch;
const originalEnv = { ...process.env };

let main;
let redis;
let fetchCalls;

// -------------------------
// TEST HELPERS
// -------------------------

function clearTelemetryModules() {
  delete require.cache[MODULE_PATH];
  delete require.cache[CORE_MODULE_PATH];
}

function reloadTelemetryModule() {
  clearTelemetryModules();
  ({ main } = require(MODULE_PATH));
}

function dailyKey(date) {
  return `telemetry:daily:${HOST_ID}:${date}`;
}

function dailyTelemetry(date, events = 100) {
  return {
    host_id: HOST_ID,
    date,
    events,
  };
}

function seedDaily(date, events = 100) {
  redis.set(
    dailyKey(date),
    JSON.stringify(dailyTelemetry(date, events))
  );
}

async function request(params = {}, method = "GET", headers = {}) {
  return main({
    host_id: HOST_ID,
    ...params,
    http: {
      method,
      headers,
    },
  });
}

// -------------------------
// TEST SETUP
// -------------------------

beforeEach(() => {
  process.env.UPSTASH_URL = "https://mock.upstash.local";
  process.env.UPSTASH_TOKEN = "mock-token";
  process.env.ALLOWED_HOSTS = HOST_ID;
  process.env.CACHE_TTL_SECONDS = "900";
  process.env.MAX_CACHE_ENTRIES = "256";
  process.env.MAX_RANGE_DAYS = "31";
  process.env.DEBUG = "true";
  process.env.DISABLE_CORS = "false";

  redis = new Map();
  fetchCalls = [];

  global.fetch = async (url, options) => {
    const command = JSON.parse(options.body);

    fetchCalls.push({
      url,
      method: options.method,
      command,
    });

    assert.equal(options.method, "POST");
    assert.equal(command[0], "MGET");

    const keys = command.slice(1);

    return {
      ok: true,
      status: 200,
      json: async () => ({
        result: keys.map((key) => redis.get(key) ?? null),
      }),
    };
  };

  // Reload both modules to reset internal cache and configuration.
  reloadTelemetryModule();
});

afterEach(() => {
  global.fetch = originalFetch;

  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);

  clearTelemetryModules();
});

// -------------------------
// EXISTING MODES
// -------------------------

test("latest: uses correct Redis key", async () => {
  const key = `telemetry:latest:${HOST_ID}`;

  redis.set(key, JSON.stringify({
    host_id: HOST_ID,
    events: 100,
  }));

  const result = await request({
    mode: "latest",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.events, 100);

  assert.deepEqual(fetchCalls[0].command, [
    "MGET",
    key,
  ]);
});

test("daily: uses correct Redis key", async () => {
  seedDaily("2026-11-29", 1446);

  const result = await request({
    mode: "daily",
    date: "2026-11-29",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.events, 1446);

  assert.deepEqual(fetchCalls[0].command, [
    "MGET",
    dailyKey("2026-11-29"),
  ]);
});

test("weekly: uses correct Redis key", async () => {
  const key = `telemetry:weekly:${HOST_ID}:2026-W48`;

  redis.set(key, JSON.stringify({
    host_id: HOST_ID,
    events: 1000,
  }));

  const result = await request({
    mode: "weekly",
    week: "2026-W48",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.events, 1000);

  assert.deepEqual(fetchCalls[0].command, [
    "MGET",
    key,
  ]);
});

// -------------------------
// RANGE RETRIEVAL
// -------------------------

test("range: retrieves multiple dates using one MGET", async () => {
  seedDaily("2026-11-27", 100);
  seedDaily("2026-11-28", 200);
  seedDaily("2026-11-29", 300);

  const result = await request({
    mode: "range",
    start_date: "2026-11-27",
    end_date: "2026-11-29",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.requested_days, 3);
  assert.equal(result.body.available_days, 3);
  assert.deepEqual(result.body.missing_dates, []);

  assert.equal(fetchCalls.length, 1);

  assert.deepEqual(fetchCalls[0].command, [
    "MGET",
    dailyKey("2026-11-27"),
    dailyKey("2026-11-28"),
    dailyKey("2026-11-29"),
  ]);

  assert.deepEqual(
    result.body.data.map((item) => item.events),
    [100, 200, 300]
  );
});

test("range: reports partially missing dates", async () => {
  seedDaily("2026-11-27", 100);
  seedDaily("2026-11-29", 300);

  const result = await request({
    mode: "range",
    start_date: "2026-11-27",
    end_date: "2026-11-29",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.requested_days, 3);
  assert.equal(result.body.available_days, 2);

  assert.deepEqual(result.body.missing_dates, [
    "2026-11-28",
  ]);

  assert.deepEqual(
    result.body.data.map((item) => item.date),
    ["2026-11-27", "2026-11-29"]
  );
});

test("range: returns 404 when all dates are missing", async () => {
  const result = await request({
    mode: "range",
    start_date: "2026-11-27",
    end_date: "2026-11-29",
  });

  assert.equal(result.statusCode, 404);
  assert.equal(result.body.requested_days, 3);
  assert.equal(result.body.available_days, 0);
  assert.deepEqual(result.body.data, []);

  assert.deepEqual(result.body.missing_dates, [
    "2026-11-27",
    "2026-11-28",
    "2026-11-29",
  ]);
});

test("range: preserves zero-event telemetry", async () => {
  seedDaily("2026-11-29", 0);

  const result = await request({
    mode: "range",
    start_date: "2026-11-29",
    end_date: "2026-11-29",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.available_days, 1);
  assert.equal(result.body.data[0].events, 0);
  assert.deepEqual(result.body.missing_dates, []);
});

test("range: handles year boundary", async () => {
  seedDaily("2026-12-31");
  seedDaily("2027-01-01");

  const result = await request({
    mode: "range",
    start_date: "2026-12-31",
    end_date: "2027-01-01",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.requested_days, 2);

  assert.deepEqual(
    result.body.data.map((item) => item.date),
    ["2026-12-31", "2027-01-01"]
  );
});

test("range: handles leap day", async () => {
  seedDaily("2028-02-28");
  seedDaily("2028-02-29");
  seedDaily("2028-03-01");

  const result = await request({
    mode: "range",
    start_date: "2028-02-28",
    end_date: "2028-03-01",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.requested_days, 3);

  assert.deepEqual(
    result.body.data.map((item) => item.date),
    ["2028-02-28", "2028-02-29", "2028-03-01"]
  );
});

// -------------------------
// INTERNAL CACHE
// -------------------------

test("cache: repeated daily request uses internal cache", async () => {
  seedDaily("2026-11-29");

  const params = {
    mode: "daily",
    date: "2026-11-29",
  };

  const first = await request(params);
  const second = await request(params);

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);

  assert.equal(first.body._cache, "miss-upstash");
  assert.equal(second.body._cache, "hit-internal");

  assert.equal(fetchCalls.length, 1);
});

test("cache: overlapping ranges fetch only missing keys", async () => {
  seedDaily("2026-11-26");
  seedDaily("2026-11-27");
  seedDaily("2026-11-28");
  seedDaily("2026-11-29");

  await request({
    mode: "range",
    start_date: "2026-11-27",
    end_date: "2026-11-29",
  });

  const result = await request({
    mode: "range",
    start_date: "2026-11-26",
    end_date: "2026-11-28",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(fetchCalls.length, 2);

  assert.deepEqual(fetchCalls[1].command, [
    "MGET",
    dailyKey("2026-11-26"),
  ]);

  assert.deepEqual(result.body._cache_summary, {
    internal_hits: 2,
    upstash_hits: 1,
    not_found: 0,
  });
});

test("cache: daily and range share cache entries", async () => {
  seedDaily("2026-11-28");
  seedDaily("2026-11-29");

  await request({
    mode: "daily",
    date: "2026-11-29",
  });

  const result = await request({
    mode: "range",
    start_date: "2026-11-28",
    end_date: "2026-11-29",
  });

  assert.equal(result.statusCode, 200);

  assert.deepEqual(fetchCalls[1].command, [
    "MGET",
    dailyKey("2026-11-28"),
  ]);

  assert.equal(result.body._cache_summary.internal_hits, 1);
});

test("cache: missing dates are not cached", async () => {
  const params = {
    mode: "daily",
    date: "2026-11-29",
  };

  const first = await request(params);

  assert.equal(first.statusCode, 404);

  // Simulate telemetry being exported after the first request.
  seedDaily("2026-11-29");

  const second = await request(params);

  assert.equal(second.statusCode, 200);
  assert.equal(fetchCalls.length, 2);
});

test("cache: evicts least recently used entry", async () => {
  process.env.MAX_CACHE_ENTRIES = "2";

  reloadTelemetryModule();

  seedDaily("2026-11-27");
  seedDaily("2026-11-28");
  seedDaily("2026-11-29");

  const daily = (date) => request({
    mode: "daily",
    date,
  });

  await daily("2026-11-27");
  await daily("2026-11-28");

  // Refresh Nov 27, making Nov 28 the oldest entry.
  await daily("2026-11-27");

  // Inserting Nov 29 should evict Nov 28.
  await daily("2026-11-29");

  const result = await daily("2026-11-28");

  assert.equal(result.statusCode, 200);
  assert.equal(result.body._cache, "miss-upstash");
  assert.equal(fetchCalls.length, 4);
});

test("cache: disabled cache always fetches Upstash", async () => {
  process.env.CACHE_TTL_SECONDS = "0";

  reloadTelemetryModule();

  seedDaily("2026-11-29");

  const params = {
    mode: "daily",
    date: "2026-11-29",
  };

  await request(params);
  await request(params);

  assert.equal(fetchCalls.length, 2);
});

// -------------------------
// INPUT VALIDATION
// -------------------------

const invalidRequests = [
  {
    name: "missing host",
    params: { host_id: undefined, mode: "latest" },
  },
  {
    name: "invalid host",
    params: { host_id: "unknown", mode: "latest" },
  },
  {
    name: "missing mode",
    params: {},
  },
  {
    name: "invalid mode",
    params: { mode: "unknown" },
  },
  {
    name: "missing daily date",
    params: { mode: "daily" },
  },
  {
    name: "invalid date format",
    params: { mode: "daily", date: "2026/11/29" },
  },
  {
    name: "invalid calendar date",
    params: { mode: "daily", date: "2026-02-31" },
  },
  {
    name: "invalid leap day",
    params: { mode: "daily", date: "2026-02-29" },
  },
  {
    name: "missing weekly week",
    params: { mode: "weekly" },
  },
  {
    name: "invalid ISO week",
    params: { mode: "weekly", week: "2025-W53" },
  },
  {
    name: "missing range start date",
    params: {
      mode: "range",
      end_date: "2026-11-29",
    },
  },
  {
    name: "missing range end date",
    params: {
      mode: "range",
      start_date: "2026-11-23",
    },
  },
  {
    name: "invalid range calendar date",
    params: {
      mode: "range",
      start_date: "2026-02-31",
      end_date: "2026-03-05",
    },
  },
  {
    name: "reversed date range",
    params: {
      mode: "range",
      start_date: "2026-11-29",
      end_date: "2026-11-23",
    },
  },
  {
    name: "range exceeds maximum days",
    params: {
      mode: "range",
      start_date: "2026-10-01",
      end_date: "2026-11-30",
    },
  },
];

for (const { name, params } of invalidRequests) {
  test(`validation: ${name}`, async () => {
    const result = await request(params);

    assert.equal(result.statusCode, 400);

    // Invalid requests must not reach Upstash.
    assert.equal(fetchCalls.length, 0);
  });
}

test("validation: accepts exactly 31 days", async () => {
  const result = await request({
    mode: "range",
    start_date: "2026-10-01",
    end_date: "2026-10-31",
  });

  // Valid range, but no seeded telemetry.
  assert.equal(result.statusCode, 404);
  assert.equal(result.body.requested_days, 31);
  assert.equal(fetchCalls.length, 1);

  // MGET command plus 31 keys.
  assert.equal(fetchCalls[0].command.length, 32);
});

test("validation: rejects 32 days", async () => {
  const result = await request({
    mode: "range",
    start_date: "2026-10-01",
    end_date: "2026-11-01",
  });

  assert.equal(result.statusCode, 400);
  assert.equal(fetchCalls.length, 0);
});

// -------------------------
// HTTP / CORS
// -------------------------

test("http: rejects unsupported method", async () => {
  const result = await request({
    mode: "latest",
  }, "POST");

  assert.equal(result.statusCode, 405);
  assert.equal(result.headers.Allow, "GET, OPTIONS");
  assert.equal(fetchCalls.length, 0);
});

test("cors: handles preflight", async () => {
  const result = await request({}, "OPTIONS", {
    origin: "https://gingerpot.damixen.com",
  });

  assert.equal(result.statusCode, 200);

  assert.equal(
    result.headers["Access-Control-Allow-Origin"],
    "https://gingerpot.damixen.com"
  );

  assert.equal(fetchCalls.length, 0);
});

test("cors: includes headers in error response", async () => {
  const result = await request({
    mode: "invalid",
  }, "GET", {
    origin: "https://gingerpot.damixen.com",
  });

  assert.equal(result.statusCode, 400);

  assert.equal(
    result.headers["Access-Control-Allow-Origin"],
    "https://gingerpot.damixen.com"
  );
});

test("cors: does not allow unknown origin", async () => {
  const result = await request({}, "OPTIONS", {
    origin: "https://unknown.example.com",
  });

  assert.equal(
    result.headers["Access-Control-Allow-Origin"],
    undefined
  );
});

// -------------------------
// BACKEND FAILURES
// -------------------------

test("backend: handles network failure", async () => {
  global.fetch = async () => {
    throw new Error("Connection failed");
  };

  const result = await request({
    mode: "latest",
  });

  assert.equal(result.statusCode, 503);
  assert.equal(result.body.error, "telemetry unavailable");
});

test("backend: handles HTTP error", async () => {
  global.fetch = async () => ({
    ok: false,
    status: 500,
  });

  const result = await request({
    mode: "latest",
  });

  assert.equal(result.statusCode, 503);
});

test("backend: handles Redis error", async () => {
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      error: "ERR invalid command",
    }),
  });

  const result = await request({
    mode: "latest",
  });

  assert.equal(result.statusCode, 503);
});

test("backend: handles malformed telemetry JSON", async () => {
  redis.set(
    dailyKey("2026-11-29"),
    "invalid JSON"
  );

  const result = await request({
    mode: "daily",
    date: "2026-11-29",
  });

  assert.equal(result.statusCode, 503);
});

test("backend: handles unexpected MGET result length", async () => {
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      result: [],
    }),
  });

  const result = await request({
    mode: "range",
    start_date: "2026-11-27",
    end_date: "2026-11-29",
  });

  assert.equal(result.statusCode, 503);
});
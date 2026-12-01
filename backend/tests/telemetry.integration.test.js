
const { test } = require("node:test");
const assert = require("node:assert/strict");

const { main } = require(
  "../packages/live-telemetry/telemetry/telemetry"
);

const HOST_ID = "hp-do-sfo3";
const TEST_DATE = "2026-11-29";
const TEST_WEEK = "2026-W48";

async function request(params = {}, method = "GET") {
  return main({
    host_id: HOST_ID,
    ...params,
    http: {
      method,
      headers: {},
    },
  });
}

// -------------------------
// EXISTING MODES
// -------------------------

test("latest: returns telemetry", async () => {
  const result = await request({
    mode: "latest",
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.host_id, HOST_ID);
  assert.equal(typeof result.body.events, "number");
});

test("daily: returns requested date", async () => {
  const result = await request({
    mode: "daily",
    date: TEST_DATE,
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.host_id, HOST_ID);
  assert.equal(result.body.date, TEST_DATE);
  assert.equal(typeof result.body.events, "number");
});

test("weekly: returns telemetry", async () => {
  const result = await request({
    mode: "weekly",
    week: TEST_WEEK,
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.host_id, HOST_ID);
  assert.equal(typeof result.body.events, "number");
});

// -------------------------
// RANGE MODE
// -------------------------

test("range: returns seven daily telemetry objects", async () => {
  const result = await request({
    mode: "range",
    start_date: "2026-11-23",
    end_date: "2026-11-29",
  });

  assert.equal(result.statusCode, 200);

  const body = result.body;

  assert.equal(body.host_id, HOST_ID);
  assert.equal(body.mode, "range");
  assert.equal(body.start_date, "2026-11-23");
  assert.equal(body.end_date, "2026-11-29");
  assert.equal(body.requested_days, 7);
  assert.equal(body.available_days, 7);
  assert.equal(body.data.length, 7);
  assert.deepEqual(body.missing_dates, []);

  const dates = body.data.map((item) => item.date);

  assert.deepEqual(dates, [
    "2026-11-23",
    "2026-11-24",
    "2026-11-25",
    "2026-11-26",
    "2026-11-27",
    "2026-11-28",
    "2026-11-29",
  ]);
});

test("range: single-day range", async () => {
  const result = await request({
    mode: "range",
    start_date: TEST_DATE,
    end_date: TEST_DATE,
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.requested_days, 1);
  assert.equal(result.body.available_days, 1);
  assert.equal(result.body.data.length, 1);
  assert.equal(result.body.data[0].date, TEST_DATE);
});

test("range: matches daily telemetry", async () => {
  const daily = await request({
    mode: "daily",
    date: TEST_DATE,
  });

  const range = await request({
    mode: "range",
    start_date: TEST_DATE,
    end_date: TEST_DATE,
  });

  assert.equal(daily.statusCode, 200);
  assert.equal(range.statusCode, 200);

  // Ignore debug metadata when comparing telemetry.
  const { _cache: dailyCache, ...dailyData } = daily.body;
  const { _cache: rangeCache, ...rangeData } =
    range.body.data[0];

  assert.deepEqual(dailyData, rangeData);
});

test("range: all requested dates missing", async () => {
  const result = await request({
    mode: "range",
    start_date: "2000-01-01",
    end_date: "2000-01-03",
  });

  assert.equal(result.statusCode, 404);
  assert.equal(result.body.requested_days, 3);
  assert.equal(result.body.available_days, 0);
  assert.deepEqual(result.body.data, []);

  assert.deepEqual(result.body.missing_dates, [
    "2000-01-01",
    "2000-01-02",
    "2000-01-03",
  ]);
});

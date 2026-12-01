
const { performance } = require("node:perf_hooks");

const API_URL =
  process.env.TELEMETRY_API_URL ||
  "https://faas-sfo3-7872a1dd.doserverless.co/api/v1/web/fn-933ccc11-379c-4af1-aeaa-8df5f5daf1e3/live-telemetry/telemetry";

const HOST_ID = process.env.TELEMETRY_HOST_ID || "hp-do-sfo3";

const TEST_DATE = "2026-11-29";
const TEST_WEEK = "2026-W48";

const SHOW_FULL_RESPONSE = process.argv.includes("--full");

const results = [];

// -------------------------
// HELPERS
// -------------------------

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(2)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function summarize(body) {
  if (!body || typeof body !== "object") {
    console.log(body);
    return;
  }

  if (body.mode === "range") {
    console.log("Host:", body.host_id);
    console.log("Start date:", body.start_date);
    console.log("End date:", body.end_date);
    console.log("Requested days:", body.requested_days);
    console.log("Available days:", body.available_days);
    console.log("Missing dates:", body.missing_dates);

    if (body._cache_summary) {
      console.log("Cache summary:", body._cache_summary);
    }

    console.table(
      (body.data || []).map((item) => ({
        date: item.date,
        events: item.events,
        cache: item._cache || "n/a",
      }))
    );

    return;
  }

  if (body.error) {
    console.log("Error response:", body);
    return;
  }

  console.log("Host:", body.host_id);
  console.log("Mode:", body.mode);
  console.log("Date:", body.date || "n/a");
  console.log("Week:", body.week || "n/a");
  console.log("Events:", body.events);
  console.log("Cache:", body._cache || "n/a");
  console.log("Top-level fields:", Object.keys(body));
}

// -------------------------
// HTTP REQUEST
// -------------------------

async function run(
  name,
  params = {},
  {
    method = "GET",
    headers = {},
    expectedStatus = null,
  } = {}
) {
  const url = new URL(API_URL);

  const query = {
    host_id: HOST_ID,
    ...params,
  };

  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, value);
    }
  }

  console.log("\n" + "=".repeat(70));
  console.log(name);
  console.log("=".repeat(70));
  console.log(`${method} ${url}`);

  const start = performance.now();

  try {
    const resp = await fetch(url, {
      method,
      headers,
      signal: AbortSignal.timeout(30000),
    });

    const headersReceived = performance.now();

    const raw = await resp.text();

    const elapsed = performance.now() - start;
    const headerTime = headersReceived - start;
    const bytes = Buffer.byteLength(raw, "utf8");

    let body;

    try {
      body = JSON.parse(raw);
    } catch {
      body = raw;
    }

    const expected = Array.isArray(expectedStatus)
      ? expectedStatus
      : [expectedStatus];

    const statusMatches =
      expectedStatus === null ||
      expected.includes(resp.status);

    console.log("HTTP status:", resp.status);
    console.log("Expected status:", expectedStatus ?? "n/a");
    console.log(
      "Status observation:",
      statusMatches ? "As expected" : "Unexpected"
    );

    console.log("Time to headers:", `${headerTime.toFixed(1)} ms`);
    console.log("Total time:", `${elapsed.toFixed(1)} ms`);
    console.log("Response size:", formatBytes(bytes));

    console.log(
      "Content-Type:",
      resp.headers.get("content-type")
    );

    console.log(
      "CORS origin:",
      resp.headers.get("access-control-allow-origin") || "n/a"
    );

    console.log("\nResponse:");

    if (SHOW_FULL_RESPONSE) {
      console.log(JSON.stringify(body, null, 2));
    } else {
      summarize(body);
    }

    results.push({
      name,
      status: resp.status,
      expected: expectedStatus ?? "n/a",
      observation: statusMatches ? "OK" : "Unexpected",
      time_ms: Math.round(elapsed),
      size: formatBytes(bytes),
    });

    return body;

  } catch (err) {
    const elapsed = performance.now() - start;

    console.error("Request failed:", err.message);

    results.push({
      name,
      status: "ERROR",
      expected: expectedStatus ?? "n/a",
      observation: "Request failed",
      time_ms: Math.round(elapsed),
      size: "n/a",
    });

    return null;
  }
}

// -------------------------
// LIVE TEST SCENARIOS
// -------------------------

async function runLiveTests() {
  console.log("Telemetry API live smoke tests");
  console.log("Endpoint:", API_URL);
  console.log("Host:", HOST_ID);
  console.log("Started:", new Date().toISOString());

  // -------------------------
  // EXISTING MODES
  // -------------------------

  await run("Latest telemetry", {
    mode: "latest",
  }, {
    expectedStatus: 200,
  });

  await run("Daily telemetry", {
    mode: "daily",
    date: TEST_DATE,
  }, {
    expectedStatus: 200,
  });

  await run("Weekly telemetry", {
    mode: "weekly",
    week: TEST_WEEK,
  }, {
    expectedStatus: [200, 404],
  });

  // -------------------------
  // RANGE MODE
  // -------------------------

  await run("Single-day range", {
    mode: "range",
    start_date: TEST_DATE,
    end_date: TEST_DATE,
  }, {
    expectedStatus: 200,
  });

  await run("Seven-day range", {
    mode: "range",
    start_date: "2026-11-23",
    end_date: "2026-11-29",
  }, {
    expectedStatus: 200,
  });

  await run("Repeated seven-day range", {
    mode: "range",
    start_date: "2026-11-23",
    end_date: "2026-11-29",
  }, {
    expectedStatus: 200,
  });

  await run("Overlapping seven-day range", {
    mode: "range",
    start_date: "2026-11-22",
    end_date: "2026-11-28",
  }, {
    expectedStatus: 200,
  });

  await run("Maximum 31-day range", {
    mode: "range",
    start_date: "2026-10-30",
    end_date: "2026-11-29",
  }, {
    expectedStatus: 200,
  });

  // -------------------------
  // MISSING TELEMETRY
  // -------------------------

  await run("Range with future dates", {
    mode: "range",
    start_date: "2026-11-29",
    end_date: "2026-12-05",
  }, {
    expectedStatus: 200,
  });

  await run("Entirely missing range", {
    mode: "range",
    start_date: "2000-01-01",
    end_date: "2000-01-03",
  }, {
    expectedStatus: 404,
  });

  await run("Missing daily telemetry", {
    mode: "daily",
    date: "2000-01-01",
  }, {
    expectedStatus: 404,
  });

  // -------------------------
  // VALIDATION
  // -------------------------

  await run("Invalid calendar date", {
    mode: "daily",
    date: "2026-02-31",
  }, {
    expectedStatus: 400,
  });

  await run("Reversed date range", {
    mode: "range",
    start_date: "2026-11-29",
    end_date: "2026-11-23",
  }, {
    expectedStatus: 400,
  });

  await run("Range exceeds maximum days", {
    mode: "range",
    start_date: "2026-10-01",
    end_date: "2026-11-30",
  }, {
    expectedStatus: 400,
  });

  await run("Missing range end date", {
    mode: "range",
    start_date: "2026-11-23",
  }, {
    expectedStatus: 400,
  });

  await run("Invalid host", {
    host_id: "unknown-host",
    mode: "latest",
  }, {
    expectedStatus: 400,
  });

  await run("Missing host", {
    host_id: undefined,
    mode: "latest",
  }, {
    expectedStatus: 400,
  });

  await run("Invalid mode", {
    mode: "unknown",
  }, {
    expectedStatus: 400,
  });

  // -------------------------
  // HTTP / CORS
  // -------------------------

  await run("Unsupported HTTP method", {
    mode: "latest",
  }, {
    method: "POST",
    expectedStatus: 405,
  });

  await run("Allowed browser origin", {
    mode: "latest",
  }, {
    headers: {
      Origin: "https://gingerpot.damixen.com",
    },
    expectedStatus: 200,
  });

  await run("Unknown browser origin", {
    mode: "latest",
  }, {
    headers: {
      Origin: "https://unknown.example.com",
    },
    expectedStatus: 200,
  });

  await run("CORS preflight", {}, {
    method: "OPTIONS",
    headers: {
      Origin: "https://gingerpot.damixen.com",
      "Access-Control-Request-Method": "GET",
    },
    expectedStatus: [200, 204],
  });

  // -------------------------
  // SUMMARY
  // -------------------------

  console.log("\n" + "=".repeat(70));
  console.log("LIVE TEST SUMMARY");
  console.log("=".repeat(70));

  console.table(results);

  console.log("Total requests:", results.length);

  console.log(
    "Unexpected observations:",
    results.filter((item) => item.observation !== "OK").length
  );

  console.log("Finished:", new Date().toISOString());
}

runLiveTests().catch(console.error);

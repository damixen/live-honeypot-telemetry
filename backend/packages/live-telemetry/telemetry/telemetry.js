const { queryTelemetry, TelemetryError } = require("./telemetry-core.cjs");

const allowedOrigins = [
  "https://gingerpot.damixen.com",
  "https://damixen.github.io",
  "http://localhost:8080",
];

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

  try {
    return response(200, await queryTelemetry(args), headers);
  } catch (err) {
    if (err instanceof TelemetryError) {
      const status = { invalid_input: 400, not_found: 404, unavailable: 503 };
      return response(status[err.code] || 503, err.body, headers);
    }
    console.error("Telemetry retrieval failed", err);
    return response(503, { error: "telemetry unavailable" }, headers);
  }
}

module.exports = { main };

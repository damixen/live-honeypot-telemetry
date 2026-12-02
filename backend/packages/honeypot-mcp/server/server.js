
import { handler } from "./mcp-server.js";

const DEBUG = process.env.DEBUG === "true";

export function toRequest(args) {
  const http = args.http;

  if (!http) {
    throw new Error("Missing HTTP event");
  }

  const method = (http.method || "GET").toUpperCase();
  const headers = new Headers(http.headers || {});

  // Use a configured endpoint, rather than trusting
  // client-supplied Host or X-Forwarded-Host headers.
  const url = new URL(
    process.env.MCP_ENDPOINT_URL ||
    "http://localhost/mcp"
  );

  if (http.queryString) {
    url.search = http.queryString;
  }

  const options = {
    method,
    headers,
  };

  if (
    method !== "GET" &&
    method !== "HEAD" &&
    http.body != null
  ) {
    options.body = http.isBase64Encoded
      ? Buffer.from(http.body, "base64")
      : http.body;
  }

  return new Request(url, options);
}

export async function toFunctionResponse(response) {
  const headers = Object.fromEntries(response.headers);

  // Let the DigitalOcean gateway manage HTTP framing
  // and connection-level headers.
  const excludedHeaders = [
    "connection",
    "keep-alive",
    "transfer-encoding",
    "content-length",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "upgrade",
  ];

  for (const name of excludedHeaders) {
    delete headers[name];
  }

  const result = {
    statusCode: response.status,
    headers,
  };

  // Preserve responses without a body, such as HTTP 204.
  if (response.body !== null) {
    result.body = await response.text();
  }

  return result;
}

export async function main(args) {
  const startedAt = Date.now();

  try {
    const request = toRequest(args);

    if (DEBUG) {
      console.log(JSON.stringify({
        event: "mcp.request",
        method: request.method,
        protocolVersion: request.headers.get(
          "mcp-protocol-version"
        ),
        mcpMethod: request.headers.get("mcp-method"),
        mcpName: request.headers.get("mcp-name"),
        accept: request.headers.get("accept"),
        sessionIdPresent: request.headers.has(
          "mcp-session-id"
        ),
        base64Encoded: args.http.isBase64Encoded === true,
      }));
    }

    const response = await handler.fetch(request);
    const result = await toFunctionResponse(response);

    if (DEBUG) {
      console.log(JSON.stringify({
        event: "mcp.response",
        statusCode: result.statusCode,
        contentType: result.headers["content-type"],
        sessionIdPresent:
          "mcp-session-id" in result.headers,
        bodyBytes: Buffer.byteLength(result.body || ""),
        durationMs: Date.now() - startedAt,
      }));
    }

    return result;

  } catch (error) {
    console.error("MCP adapter error:", error);

    return {
      statusCode: 500,
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32603,
          message: "Internal server error",
        },
      }),
    };
  }
}

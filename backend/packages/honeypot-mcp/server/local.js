
import { createServer as createHttpServer } from "node:http";

import { toNodeHandler } from "@modelcontextprotocol/node";

import { handler } from "./mcp-server.js";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 3000);

const handleMcpRequest = toNodeHandler(handler);

const server = createHttpServer(async (req, res) => {
  console.log(
    new Date().toISOString(),
    req.method,
    req.url
  );

  console.log("Request headers:", req.headers);

  if (req.url !== "/mcp") {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  // Basic local Host and Origin validation.
  if (req.headers.host !== `${HOST}:${PORT}`) {
    res.writeHead(403);
    res.end("Invalid Host");
    return;
  }

  const origin = req.headers.origin;

  if (origin) {
    try {
      const url = new URL(origin);

      if (
        !["http:", "https:"].includes(url.protocol) ||
        !["localhost", "127.0.0.1"].includes(url.hostname)
      ) {
        throw new Error("Invalid origin");
      }
    } catch {
      res.writeHead(403);
      res.end("Invalid Origin");
      return;
    }
  }

  try {
    await handleMcpRequest(req, res);
  } catch (error) {
    console.error(error);

    if (!res.headersSent) {
      res.writeHead(500);
    }

    res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`MCP server: http://${HOST}:${PORT}/mcp`);
});

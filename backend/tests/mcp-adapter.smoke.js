
async function run() {
  const { main } = await import(
    "../packages/honeypot-mcp/server/server.js"
  );

  const clientMeta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": {
      name: "adapter-test",
      version: "1.0.0",
    },
    "io.modelcontextprotocol/clientCapabilities": {},
  };

  async function invoke({
    name,
    method = "POST",
    headers = {},
    body,
    base64 = false,
  }) {
    console.log(`\n--- ${name} ---`);

    const rawBody = body === undefined
      ? undefined
      : JSON.stringify(body);

    const args = {
      http: {
        method,
        path: "",
        queryString: "",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          ...headers,
        },
        isBase64Encoded: base64,
        body: base64 && rawBody !== undefined
          ? Buffer.from(rawBody).toString("base64")
          : rawBody,
      },
    };

    const start = Date.now();
    const result = await main(args);

    console.log("Status:", result.statusCode);
    console.log("Headers:", result.headers);
    console.log("Body:", result.body);
    console.log("Duration:", Date.now() - start, "ms");
  }

  const modernHeaders = {
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": "tools/call",
    "mcp-name": "echo",
  };

  const modernBody = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "echo",
      arguments: {
        message: "Hello from DO adapter!",
      },
      _meta: clientMeta,
    },
  };

  await invoke({
    name: "Modern tools/list",
    headers: {
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/list",
    },
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {
        _meta: clientMeta,
      },
    },
  });

  await invoke({
    name: "Modern tools/call",
    headers: modernHeaders,
    body: modernBody,
  });

  await invoke({
    name: "Modern tools/call with Base64 body",
    headers: modernHeaders,
    body: modernBody,
    base64: true,
  });

  await invoke({
    name: "Legacy tools/list",
    headers: {
      "mcp-protocol-version": "2025-11-25",
    },
    body: {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
    },
  });

  await invoke({
    name: "Legacy tools/call",
    headers: {
      "mcp-protocol-version": "2025-11-25",
    },
    body: {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "echo",
        arguments: {
          message: "Hello from legacy MCP!",
        },
      },
    },
  });

  await invoke({
    name: "Missing Mcp-Name header",
    headers: {
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
    },
    body: modernBody,
  });
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

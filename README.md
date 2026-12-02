# Live HoneyPot Telemetry Pipeline

A lightweight security telemetry pipeline that collects, summarizes, and publishes data from an internet-facing T-Pot honeypot.

The project periodically exports summarized telemetry from Elasticsearch, publishes it through DigitalOcean Functions, stores it in Upstash Redis, and exposes the data through two interfaces:

- A lightweight HTTP API for conventional applications and dashboards.
- A Model Context Protocol (MCP) server for AI agents and MCP-compatible clients.

Both interfaces reuse a shared telemetry core, providing consistent data retrieval, validation, and caching behavior.

The design intentionally favors lightweight reporting over exposing Elasticsearch directly.

---

## Project Status

v0.1.0 — Proof of Concept

Current capabilities:

- Live telemetry publishing
- Latest, daily, and weekly reports
- Historical date-range queries
- Serverless HTTP API
- Static frontend integration
- Shared telemetry retrieval library
- Serverless MCP server
- MCP tool discovery and invocation
- MCP input validation and error handling

The MCP server has been deployed to DigitalOcean Functions and successfully tested using MCP Inspector.

The project is actively evolving.

---

## Live Demo

A live telemetry dashboard is available at:

https://gingerpot.damixen.com/

The dashboard displays summarized telemetry generated from the honeypot environment.

---

## Features

### Telemetry Pipeline

- Scheduled telemetry export
- Latest, daily, and weekly report generation
- Serverless ingestion API
- Historical date-range retrieval
- Batch retrieval from Upstash Redis
- Internal function cache for low-latency reads
- Partial data availability reporting

### HTTP API

- Lightweight JSON API designed for static frontend consumption
- Latest, daily, weekly, and date-range query modes
- Input validation
- CORS configuration
- Static frontend integration

### MCP Server

- Built using the official MCP TypeScript SDK
- Streamable HTTP transport
- Stateless serverless deployment
- Read-only telemetry retrieval
- Tool discovery and schema-based input validation
- Shared telemetry core with the HTTP API
- Support for finite JSON and SSE responses
- Local development and testing with MCP Inspector

---

## Architecture

```mermaid
flowchart LR

subgraph Collection["Telemetry Collection"]
    HP["T-Pot<br>(DigitalOcean Droplet)"]
    ES["Elasticsearch<br>(T-Pot stack)"]
    EX[exporter.py]

    HP --> ES --> EX
end

subgraph Platform["Telemetry Platform"]
    ING["Ingestion API<br>(DigitalOcean Function)"]
    REDIS["Redis<br>(Upstash)"]
    CORE["Shared Telemetry Core<br>Validation / Retrieval / Caching"]
    TEL["HTTP API<br>(DigitalOcean Function)"]
    MCP["MCP Server<br>(DigitalOcean Function)"]

    ING --> REDIS
    REDIS --> CORE
    CORE --> TEL
    CORE --> MCP
end

subgraph Consumers["Telemetry Consumers"]
    WEB["Live HoneyPot Website"]
    CLIENT["MCP-Compatible Clients"]
    ESKIT["ESKit AI<br>(Planned Integration)"]
end

EX --> ING
TEL --> WEB
MCP --> CLIENT
MCP -.-> ESKIT
```

The HTTP API and MCP server are independently deployed DigitalOcean Functions that package the same shared telemetry core.

The shared core represents reusable source code rather than a separately running service.

---

## Technology Stack

| Component | Technology |
|---|---|
| Honeypot Platform | T-Pot |
| Honeypot Hosting | DigitalOcean Droplet |
| SIEM / Storage | Elasticsearch |
| Exporter | Python |
| Serverless Platform | DigitalOcean Functions |
| Backend Runtime | Node.js |
| Cache / Report Storage | Upstash Redis |
| MCP SDK | Official MCP TypeScript SDK |
| MCP Transport | Streamable HTTP |
| MCP Development and Testing | MCP Inspector |
| Frontend | Static website hosted on GitHub Pages |

---

## Why this architecture?

Instead of allowing consumers to query Elasticsearch directly, telemetry is periodically summarized into JSON reports.

Benefits include:

- Reduced infrastructure exposure
- Stable data access interfaces
- Lower bandwidth and retrieval latency
- Better cacheability
- Separation of data collection and consumption
- Reusable telemetry capabilities across conventional applications and AI agents
- Easier future integration with additional data sources

The architecture allows new consumption interfaces to be introduced without modifying the underlying honeypot or Elasticsearch environment.

---

## Design Decisions

### Export summaries instead of exposing Elasticsearch

Consumers retrieve summarized JSON reports rather than querying Elasticsearch directly.

This reduces complexity, limits infrastructure exposure, and provides a stable interface independent of the underlying Elasticsearch deployment.

### Separate report type from report contents

Reports include metadata describing how they should be interpreted rather than inferring semantics from timestamps alone.

Latest, daily, and weekly reports are stored independently. Historical date-range queries retrieve existing daily reports without requiring additional Elasticsearch queries.

### Two-level cache

Upstash Redis provides shared report storage, while DigitalOcean Function instances maintain a short-lived in-memory cache to reduce Redis reads.

Batch retrieval is used when multiple reports are requested, reducing the number of network requests to Redis.

### Separate business logic from protocol adapters

Telemetry retrieval, input validation, date-range handling, and caching are implemented in a shared telemetry core.

The HTTP API and MCP server act as independent interfaces to this core.

```mermaid
flowchart TD

    HTTP["HTTP API Adapter"]
    MCP["MCP Tool"]
    CORE["Shared Telemetry Core"]
    CACHE["In-Memory Cache"]
    REDIS["Upstash Redis"]

    HTTP --> CORE
    MCP --> CORE
    CORE --> CACHE
    CORE --> REDIS
```

This approach avoids duplicating telemetry logic or introducing an additional HTTP request between the MCP server and the existing telemetry API.

Changes to shared functionality can be validated against both interfaces.

### Separate MCP implementation from hosting environment

The MCP server implementation is independent of the hosting-specific HTTP adapter.

Two adapters are currently provided:

- A local Node.js HTTP adapter for development and testing.
- A DigitalOcean Functions adapter for serverless deployment.

Both adapters reuse the same MCP server and tool definitions.

This separation allows the MCP server to be adapted to other hosting environments without rewriting its telemetry capabilities.

### Stateless MCP deployment

The MCP server uses Streamable HTTP without requiring persistent server-side sessions.

Telemetry retrieval is a finite request-response operation, so incremental streaming is not required.

The DigitalOcean Functions adapter converts incoming HTTP events into standard Request objects and converts SDK-generated Response objects into DigitalOcean Function responses.

Finite SSE responses can also be buffered and returned to compatible MCP clients.

This makes it possible to host the MCP server without maintaining a continuously running application server.

### Intentional capability scoping

The MCP interface does not automatically expose every capability supported by the underlying telemetry API.

Currently, AI agents are provided with a read-only date-range retrieval tool. Single-day queries are supported by specifying the same start and end dates.

This keeps the tool interface simple and exposes only the capabilities intentionally selected for AI consumption.

---

## Repository Structure

```text
.
├── runner
│   ├── exporter.py
│   ├── executor.sh
│   └── crontab.txt
│
└── backend
    ├── project.yml
    ├── lib
    │   └── telemetry-core.cjs
    │
    ├── packages
    │   ├── live-telemetry
    │   │   ├── ingest
    │   │   │   └── ingest.js
    │   │   └── telemetry
    │   │       ├── .include
    │   │       ├── package.json
    │   │       └── telemetry.js
    │   │
    │   └── honeypot-mcp
    │       └── server
    │           ├── .include
    │           ├── package.json
    │           ├── package-lock.json
    │           ├── mcp-server.js
    │           ├── server.js
    │           └── local.js
    │
    └── tests
        ├── telemetry.unit.test.js
        ├── telemetry.integration.test.js
        └── telemetry.live.js
```

### Shared Library Packaging

The shared telemetry core is maintained under `backend/lib`.

DigitalOcean Functions `.include` files package the shared library into each function's deployment artifact.

For local development, symbolic links provide access to the shared library from individual function directories.

The shared source code is maintained in one location, while deployed functions remain independently executable.

---

## Data Flow

### Telemetry Collection

1. Cron executes `executor.sh`.
2. `exporter.py` queries Elasticsearch.
3. Summarized report JSON is generated.
4. The report is POSTed to the ingestion API.
5. The ingestion API validates and stores the report in Upstash Redis.

### HTTP API Consumption

1. The website requests telemetry from the HTTP API.
2. The HTTP adapter validates the request method and handles CORS.
3. The shared telemetry core validates query parameters.
4. Reports are retrieved from the internal cache or Upstash Redis.
5. The HTTP API returns a JSON response.

### MCP Consumption

1. An MCP client discovers available tools.
2. The client invokes a telemetry retrieval tool.
3. The MCP server validates the tool arguments.
4. The shared telemetry core retrieves the requested reports.
5. The MCP server returns the telemetry as an MCP tool result.
6. The client can use the result for further analysis or agent workflows.

---

## Report Types

| Report Type | Description |
|---|---|
| `latest` | Most recent telemetry snapshot covering the previous 24 hours |
| `daily` | Calendar-day report covering 00:00–00:00 UTC |
| `weekly` | Weekly telemetry summary |

The API also supports a `range` query mode that retrieves multiple existing daily reports.

A range query does not generate a new aggregated report. It returns the available daily reports within the requested inclusive UTC date range.

---

## HTTP API

### Supported Query Modes

| Mode | Required Parameters |
|---|---|
| `latest` | `host_id` |
| `daily` | `host_id`, `date` |
| `weekly` | `host_id`, `week` |
| `range` | `host_id`, `start_date`, `end_date` |

### Example Date-Range Query

```http
GET /telemetry?host_id=hp-do-sfo3&mode=range&start_date=2026-11-23&end_date=2026-11-29
```

Date-range queries support up to 31 days by default.

### Partial Data Availability

Historical reports may not be available for every requested date.

The range response includes availability metadata so consumers can distinguish missing reports from reports containing zero events.

```json
{
  "host_id": "hp-do-sfo3",
  "mode": "range",
  "start_date": "2026-11-23",
  "end_date": "2026-11-29",
  "requested_days": 7,
  "available_days": 6,
  "missing_dates": [
    "2026-11-25"
  ],
  "data": []
}
```

The `data` array is abbreviated in this example. Actual responses contain the available daily reports in chronological order.

---

## MCP Server

The Honeypot Telemetry MCP server provides a standardized interface for AI agents and MCP-compatible applications to access summarized security telemetry.

The server uses the same telemetry core as the HTTP API and does not require direct access to Elasticsearch.

### Available Tools

| Tool | Description |
|---|---|
| `echo` | Diagnostic tool for verifying MCP connectivity |
| `get_honeypot_telemetry` | Retrieve daily telemetry for an inclusive UTC date range |

### Example Tool Arguments

```json
{
  "host_id": "hp-do-sfo3",
  "start_date": "2026-11-23",
  "end_date": "2026-11-29"
}
```

The telemetry tool returns available daily reports along with date-range and availability metadata.

Invalid inputs, unavailable reports, and backend failures are represented as MCP tool errors.

### Example AI Agent Use Cases

- Identify days with the highest SMB activity.
- Compare honeypot activity across multiple days.
- Identify changes in observed protocols or attack patterns.
- Investigate changes in honeypot event volumes.
- Identify historical Elasticsearch indices for further investigation.

### Planned ESKit Integration

[ESKit](https://github.com/damixen/eskit) is an Elasticsearch Snapshot Toolkit that provides CLI and AI-assisted Elasticsearch management capabilities.

A planned integration will allow ESKit AI to consume the Honeypot Telemetry MCP server as an external capability.

For example, an AI agent could receive the following request:

> Create a snapshot containing indices associated with the highest SMB activity over the last seven days.

The intended workflow is:

1. Retrieve historical telemetry through MCP.
2. Identify dates with the highest SMB activity.
3. Discover and verify the corresponding Elasticsearch indices using ESKit.
4. Create a snapshot through ESKit's existing operational capabilities and guardrails.

The MCP server provides read-only telemetry. Elasticsearch operations remain the responsibility of ESKit.

This integration is currently planned and is not yet implemented.

---

## Caching

Two cache layers are used.

### Upstash Redis

Upstash Redis provides shared storage for generated telemetry reports.

Both the HTTP API and MCP server retrieve reports from the same Redis data source.

### Internal Function Cache

Warm function instances cache recently requested reports in memory to reduce Redis requests.

The internal cache supports:

- Configurable TTL
- Configurable maximum number of entries
- Least-recently-used eviction
- Expired entry cleanup
- Per-report caching
- Batch retrieval of uncached reports

Each deployed function instance maintains its own internal cache.

The internal cache is an optimization and is not required for correctness.

---

## Security Considerations

The architecture intentionally separates public telemetry consumption from the underlying Elasticsearch environment.

Current design considerations include:

- No direct Elasticsearch access through the read interfaces.
- Read-only MCP telemetry capabilities.
- Host allowlisting.
- Input validation and date-range limits.
- Configurable HTTP CORS policies.
- Environment-based secret management.
- Support for gateway-level MCP endpoint authentication using DigitalOcean Functions `webSecure`.

### Untrusted Telemetry and AI Security

Honeypot telemetry may contain attacker-controlled data, including:

- Usernames and passwords
- Shell commands
- User-agent strings
- Protocol-specific payloads
- File names and URLs

When telemetry is consumed by an AI agent, these values must be treated as untrusted data rather than instructions.

This introduces potential indirect prompt injection risks.

Future work will explore how field projection, tool permissions, agent guardrails, and execution tracing can reduce and help evaluate these risks.

---

## Configuration

Configuration is provided through environment variables.

Examples include:

- Elasticsearch connection settings
- Upstash URL
- Upstash token
- Internal cache TTL
- Maximum cache entries
- Maximum date-range length
- Allowed honeypot hosts
- Allowed HTTP origins
- MCP authentication token
- Debug logging

DigitalOcean Functions deployment configuration is maintained in `backend/project.yml`.

Local deployment variables can be provided through a `.env` file.

No secrets should be committed to the repository.

---

## Local MCP Development

The MCP server can run locally using the Node.js HTTP adapter.

From the `backend` directory, install the MCP server dependencies:

```bash
cd packages/honeypot-mcp/server
npm ci
```

Create a symbolic link to the shared telemetry core if it does not already exist.

Linux:

```bash
ln -s ../../../lib/telemetry-core.cjs telemetry-core.cjs
```

Windows PowerShell:

```powershell
New-Item -ItemType SymbolicLink -Path telemetry-core.cjs -Target "..\..\..\lib\telemetry-core.cjs"
```

Return to the `backend` directory and start the local server:

```bash
node --env-file=.env packages/honeypot-mcp/server/local.js
```

The local MCP endpoint is:

```text
http://127.0.0.1:3000/mcp
```

Launch MCP Inspector:

```bash
npx @modelcontextprotocol/inspector
```

Select Streamable HTTP as the transport and connect to the local MCP endpoint.

---

## Deployment

DigitalOcean Functions are deployed independently from the `backend` directory.

### HTTP Telemetry API

```bash
doctl serverless deploy . --include live-telemetry/telemetry
```

### MCP Server

```bash
doctl serverless deploy . --include honeypot-mcp/server
```

Retrieve the deployed MCP endpoint:

```bash
doctl serverless functions get honeypot-mcp/server --url
```

When `webSecure` authentication is enabled, MCP clients must provide the configured authentication token through the `X-Require-Whisk-Auth` request header.

---

## Testing

The project uses multiple levels of testing to validate telemetry retrieval and deployment behavior.

### Unit Tests

```bash
node --test tests/telemetry.unit.test.js
```

Tests cover:

- Query parameter validation
- Date and week validation
- Date-range boundaries
- Batch retrieval
- Cache behavior
- Partial and missing reports
- HTTP method handling
- CORS behavior
- Backend error handling

### Integration Tests

```bash
node --env-file=.env --test tests/telemetry.integration.test.js
```

Integration tests validate telemetry retrieval against Upstash Redis.

### Live API Smoke Tests

```bash
node tests/telemetry.live.js
```

Live smoke tests exercise the deployed HTTP API and report response status, execution time, response size, and cache information when available.

### MCP Testing

MCP Inspector and direct HTTP requests are used to validate:

- Local and deployed MCP connectivity
- Tool discovery
- Tool invocation
- Input validation
- Error handling
- Partial data availability
- JSON and finite SSE response compatibility

Automated MCP client and contract testing are planned.

---

## Project Goals

This repository is part of the Live HoneyPot project.

Goals include:

- Operate a real internet-facing honeypot.
- Publish useful security telemetry.
- Document practical engineering decisions.
- Share security and detection engineering knowledge.
- Learn detection engineering through real-world data.
- Enable existing security telemetry capabilities for AI agents.
- Explore AI-native engineering practices through shared components and interface testing.
- Investigate security risks associated with AI consumption of untrusted telemetry.

---

## Future Work

### Telemetry Platform

- Multiple honeypot support
- Additional report types
- More detection-oriented summaries
- Additional telemetry sources

### MCP and AI Integration

- Standalone Python MCP client
- ESKit AI integration
- Field selection and response projection
- More efficient AI-oriented telemetry responses
- Structured MCP tool output
- Automated MCP integration and contract tests

### AI Security

- Indirect prompt injection evaluation
- Untrusted telemetry handling
- Agent tool permission boundaries
- Authentication and access control validation
- Agent execution tracing and security observability

---

## Feedback and Collaboration

Live HoneyPot is an ongoing security and AI engineering project.

Questions, feedback, ideas, and discussions about honeypots, telemetry analysis, detection engineering, MCP, or AI agent security are welcome.

Feel free to open an issue or reach out.
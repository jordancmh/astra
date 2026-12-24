# ASTRA — Dynamic Supply Chain & Logistics Rerouting Engine

ASTRA is an event-driven, AI-orchestrated logistics and dynamic rerouting platform scoped to Malaysia's **Klang Valley** region (`Lat: 2.90–3.30`, `Lng: 101.40–101.90`).

Operating as a **Decoupled Modular Monolith**, ASTRA pairs a Spring Boot + PostGIS spatial state manager and a self-hosted GraphHopper routing engine with an autonomous Python Multi-Agent System (MAS). When network disruptions intersect active delivery routes, agents communicate strictly through a **Model Context Protocol (MCP)** SSE bridge to negotiate right-of-way conflicts, recalculate obstacle-avoiding detours mid-transit, and stream live fleet updates to an Angular + Mapbox GL JS operational dashboard.

---

## Architecture

```mermaid
flowchart LR
    UI["Angular 20 + Mapbox GL JS<br/>(Nginx :4200 -> :80)"]
    BE["Spring Boot 4 Backend<br/>REST API & MCP SSE Server (:8080)"]
    DB[("PostgreSQL 16 + PostGIS 3.4<br/>(:5433 -> :5432)")]
    GH["Self-Hosted GraphHopper<br/>Klang Valley OSM (:8989)"]
    MAS["Python Multi-Agent System<br/>(mas.main)"]

    UI -- "/api/v1/* (reverse proxy)" --> BE
    BE -- "Spring Data JPA / SRID 4326" --> DB
    BE -- "POST /route + custom_model" --> GH
    MAS -- "MCP over SSE (/sse)<br/>getFleetState, recalculateDetour, updateRoute" --> BE
```

- **Strict Spatial Standard:** All geometries (`Point`, `LineString`, `Polygon`) use `SRID 4326` (WGS 84) in `[longitude, latitude]` order and are validated against the Klang Valley bounding box.
- **MCP Security Perimeter:** The Python MAS has no database credentials, SQL client, or direct PostgreSQL connection — all state reads and route commits pass exclusively through the Spring Boot MCP server.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend & MCP Broker** | Java 21, Spring Boot 4.0, Spring AI MCP Server (`WebMVC SSE`), Spring Data JPA, Hibernate Spatial / JTS |
| **Spatial Database** | PostgreSQL 16 with PostGIS 3.4 (`postgis/postgis:16-3.4`) |
| **Routing Engine** | Self-hosted GraphHopper (`israelhikingmap/graphhopper:latest`) with local Klang Valley OpenStreetMap data and dynamic `custom_model` polygon avoidance |
| **Multi-Agent System (MAS)** | Python 3.12+, `mcp` / `fastmcp`, Pydantic v2, `httpx`, `asyncio` |
| **Frontend Dashboard** | Angular 20 (Signals), Mapbox GL JS (`light-v11`), Motion, `@avenra/liquid-glass`, responsive CSS design tokens |
| **Infrastructure** | Docker Compose (5-service stack on `astra-net`), Nginx reverse proxy, AWS EC2 deployment ready |

---

## Key Features

- **Live Fleet Telemetry & Demo Simulation:** Seed 5 Klang Valley delivery trucks (priorities `P1`–`P5`) across major corridors (Federal Highway, LDP, NPE, KLCC), toggle live 1.5 s movement simulation, and track heading-oriented truck markers gliding smoothly along PostGIS-backed routes.
- **Interactive Disruption Injection:** Inject `ROAD_CLOSURE`, `CONGESTION`, `WEATHER`, and `ACCIDENT` disruptions via quick corridor presets or interactive click-to-drop map picking with live preview rings and Klang Valley bounds validation.
- **Dynamic Obstacle-Avoidance Routing:** Uses GraphHopper runtime `custom_model` polygons (`ch.disable: true`) to block road closures (`multiply_by: 0`) or penalize congestion/hazards (`multiply_by: 0.2`) and immediately redirect active vehicles.
- **Autonomous Right-of-Way Negotiation:** Python agents poll live fleet and disruption states via MCP SSE, detect trajectory intersections, resolve multi-vehicle corridor conflicts by cargo priority, and record human-readable negotiation rationales.
- **Real-Time Activity Feed & Responsive UI:** Full-viewport light-theme map with floating glass panels (Fleet, Disruptions, and collapsible Activity feed with category filters), live connection health status, and responsive desktop, tablet, and mobile layouts.

---

## Repository Structure

```text
astra/
├── backend/              # Java 21 / Spring Boot 4 REST API, PostGIS state manager, simulation & MCP server
├── frontend/             # Angular 20 + Mapbox GL JS dashboard, Nginx config & runtime token entrypoint
├── mas/                  # Python Multi-Agent System (MCP client, spatial monitor, right-of-way negotiator)
├── routing-data/         # Klang Valley OSM extract (klang-valley.osm.pbf), GraphHopper config.yml & cache
├── scripts/              # Cloud endpoint verification, load testing, and V&V benchmark scripts
├── documents/            # System specifications (architecture rules, ERD, API contracts, MCP & testing specs)
├── docs/                 # Design mockups, interface rules, and implementation plans
├── docker-compose.yml    # Full 5-service containerized stack
└── .env.example          # Environment variable template
```

---

## Quick Start (Docker Compose)

### Prerequisites
- [Docker](https://docs.docker.com/get-docker/) and Docker Compose v2
- A public [Mapbox Access Token](https://account.mapbox.com/) (`pk....`)

### 1. Configure Environment
```bash
cp .env.example .env
```
Edit `.env` and set your `MAPBOX_ACCESS_TOKEN` (injected at container startup via `/env.js` — never baked into Docker image layers or committed to Git).

### 2. Build & Start the Stack
```bash
docker compose up --build -d
```

> **Note:** On the very first startup, GraphHopper compiles the Klang Valley routing graph from `routing-data/klang-valley.osm.pbf` (roughly 30–90 seconds). Subsequent restarts reuse the persistent `graphhopper_cache` Docker volume.

Verify all 5 services are healthy/running:
```bash
docker compose ps
```

### 3. Service Endpoints

| Service | Container | Local URL |
| :--- | :--- | :--- |
| **Frontend Dashboard (Nginx)** | `astra-frontend` | `http://localhost:4200` |
| **Backend REST API & MCP SSE** | `astra-backend` | `http://localhost:8080` (`/api/v1/*`, `/sse`) |
| **GraphHopper Routing Engine** | `astra-graphhopper` | `http://localhost:8989` |
| **PostgreSQL + PostGIS** | `astra-postgres` | `localhost:5433` (`astra_db`) |
| **Python MAS Daemon** | `astra-mas` | Internal (`MCP_SERVER_URL=http://backend:8080/sse`) |

### 4. Try It End-to-End
1. Open `http://localhost:4200`.
2. In the **Fleet** panel, click **Load demo trucks** and then **Move trucks**.
3. In the **Disruptions** panel, click **Add disruption**, pick a corridor preset (e.g., **Federal Highway** or **LDP**) or **Pick on map**, and submit.
4. Watch intersecting trucks flag as disrupted, trigger autonomous MAS negotiation and GraphHopper detour recalculation, and stream events into the **Activity** drawer.

---

## Local Development (Without Full Docker Stack)

You can run only PostgreSQL and GraphHopper in Docker while running the backend, MAS, and Angular dev server locally:

```bash
# 1. Start PostGIS & GraphHopper
docker compose up -d postgres graphhopper

# 2. Run Spring Boot Backend (port 8080)
cd backend && ./mvnw spring-boot:run

# 3. Run Python MAS Daemon (connects to http://localhost:8080/sse)
cd mas && python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
python -m mas.main

# 4. Run Angular Dev Server (port 4200)
# Set your Mapbox token in frontend/src/environments/environment.ts (keep untracked/unstaged)
cd frontend && npm install && npm start
```

---

## API & MCP Reference

### Core REST Endpoints (`/api/v1/*`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Service health check |
| `GET` | `/api/v1/fleet` | Live fleet summary, vehicles, and active GeoJSON routes |
| `POST` | `/api/v1/telemetry` | Ingest vehicle GPS telemetry (`[lng, lat]`, bearing, speed) |
| `GET` / `POST` | `/api/v1/anomalies` | List active disruptions or inject a new disruption |
| `DELETE` | `/api/v1/anomalies/{id}` | Clear a specific disruption (or `DELETE /api/v1/anomalies` for all) |
| `POST` | `/api/v1/routes/calculate` | Calculate a GraphHopper route between Klang Valley coordinates |
| `GET` | `/api/v1/events` | Fetch recent autonomous negotiation and rerouting audit events |
| `POST` | `/api/v1/simulation/{seed,start,stop}` | Control the demo fleet seeder and movement ticker |
| `DELETE` | `/api/v1/simulation/reset` | Remove seeded demo vehicles and routes |

### MCP Tools (`http://localhost:8080/sse`)
- `getFleetState` — Read active vehicles, upcoming trajectories, and active disruptions.
- `recalculateDetour` — Request dynamic GraphHopper obstacle-avoidance rerouting and commit the detour.
- `updateRoute` — Commit negotiated detour coordinates and persist the negotiation rationale.

---

## Testing & Verification

```bash
# Backend unit & integration tests (JUnit 5)
cd backend && ./mvnw test

# Frontend unit tests (Karma / Jasmine)
cd frontend && npx ng test --watch=false

# Python MAS tests (pytest)
cd mas && pytest

# Cloud endpoint verification & automated load / V&V suite
./scripts/verify_cloud.sh http://<HOST_OR_IP>
python3 scripts/run_load_and_vv.py http://<HOST_OR_IP>
```

---

## Documentation

Detailed engineering specifications live in [`documents/`](documents/):
- [`01-architecture-rules.md`](documents/01-architecture-rules.md) — System boundaries and spatial standards
- [`02-functional-specs.md`](documents/02-functional-specs.md) — Functional (`FR 1.1`–`FR 4.3`) and Non-Functional (`NFR 1.1`–`NFR 4.3`) requirements
- [`03-database-erd.md`](documents/03-database-erd.md) — PostgreSQL / PostGIS schema
- [`04-api-contracts.md`](documents/04-api-contracts.md) — REST & MCP JSON contracts
- [`05-rerouting-sequence.md`](documents/05-rerouting-sequence.md) — End-to-end anomaly detection and MAS negotiation flow
- [`06-graphhopper-setup.md`](documents/06-graphhopper-setup.md) — Self-hosted GraphHopper setup and `custom_model` syntax
- [`07-testing-strategy.md`](documents/07-testing-strategy.md) — Verification, validation, and testing plan
- [`08-mcp-agent-specification.md`](documents/08-mcp-agent-specification.md) — Multi-Agent System & MCP tool specification

---

## License

This project is licensed under the [MIT License](LICENSE).

# DispatchOps — Delivery Management Console 
## Tech Stack

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?logo=tailwindcss&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-010101?logo=socketdotio&logoColor=white)
![Leaflet](https://img.shields.io/badge/Leaflet-199900?logo=leaflet&logoColor=white)
![JWT](https://img.shields.io/badge/JWT-000000?logo=jsonwebtokens&logoColor=white)

| Layer | Technologies |
|---|---|
| Backend | Node.js, Express, TypeScript, Socket.IO, Zod |
| Database | PostgreSQL, Drizzle ORM, raw SQL transactions |
| Frontend | React, Vite, Tailwind CSS, Leaflet (OpenStreetMap), Recharts |
| Auth | JWT, bcrypt, role-based access control |
| Hosting | Render |

Full-stack real-time delivery operations console built with Node.js, Express, PostgreSQL (Cloud SQL + Drizzle ORM), Socket.IO, React, Tailwind CSS, Leaflet (OpenStreetMap), and Recharts.

## Demo Logins

- **Admin**: `admin@demo.com` / `Admin@123`
- **Rider #1 – #10**: `rider1@demo.com` … `rider10@demo.com` / `Rider@123`
- **Google Sign-In**: Supported via Firebase Authentication (`signInWithPopup`)

## Core Features & Server-Enforced Rules

- **Strict Order State Machine (`src/server/services/orderStateMachine.ts`)**: `placed → accepted → rider_assigned → picked_up → delivered` (with `cancelled` allowed only from `placed` or `accepted`). Every transition locks the row `FOR UPDATE`, updates timestamps, and records an audit row in `order_events`.
- **Transactional Auto-Assign & 2-Order Limit (`src/server/services/assignmentService.ts`)**: Accepting an order locks candidate online riders (`ORDER BY id FOR UPDATE`) and assigns the nearest/fairest rider with `< 2` active orders (`score = distanceKm + 0.5 * activeOrders + 0.02 * totalDelivered`). Unassigned accepted orders are retried every 3 seconds and upon delivery.
- **Timestamp-Based Auto-Cancel (`src/server/services/autoCancelJob.ts`)**: Runs every 5 seconds using PostgreSQL's `now()` clock with `FOR UPDATE SKIP LOCKED`, cancelling `placed` orders older than `AUTO_CANCEL_SECONDS` (default 300s / 5 minutes).
- **Server-Side Rider Movement (`src/server/services/simulationEngine.ts`)**: Advances active riders every 1 second toward stores (`rider_assigned`) and customers (`picked_up`) in one batched SQL `UPDATE`, automatically triggering `picked_up` and `delivered` within 30m arrival radius.
- **Real-Time Sync**: Socket.IO rooms (`admins`, `rider:<id>`) stream `order:updated`, `riders:moved`, `activity:new`, and `sim:state`, backed by visibility-aware polling fallback.
- **Admin Dashboard, Live Map, Rider Console & Reports**: Kanban board with server-synced countdown bars, explainable assignment drawer, OpenStreetMap live map with demand heatmap (`leaflet.heat`), mobile-first `/rider` view with online/offline auto-requeue, and `/reports` powered by PostgreSQL aggregates.

## Setup & Seed

1. Push PostgreSQL schema via Drizzle (`src/db/drizzle.config.ts`).
2. Run the idempotent seed script (`npm run seed`) to populate 5 Nagpur stores, 10 riders, 1 admin, and 200 consistent orders.
3. Start the server (`npm run dev`).

## Operational Assumptions

- Free rider = `is_online = true` and fewer than 2 active orders (`rider_assigned` or `picked_up`).
- Base rider speed = `30 km/h` (adjustable `1x | 5x | 10x | 20x` in Simulation Controls), straight-line Haversine movement, arrival radius `0.03 km` (30m).

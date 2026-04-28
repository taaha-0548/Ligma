# Ligma Frontend (Excalidraw + Collaboration)

This frontend integrates Excalidraw with the Ligma collaboration backend. It includes:

- JWT login
- Room list + create
- Scene hydration from backend snapshots
- Delta-based collaboration ops
- Centrifugo realtime subscribe/publish
- Node-level ACL UI
- AI task panel

## Project Structure

```
src/
  api/
    ligma.ts               # Backend API client
  components/
    ExcalidrawBoard.tsx    # Excalidraw canvas + realtime + sync
  App.tsx                  # Auth, rooms, node ACL, AI tasks
  App.css                  # Layout + panel styles
  index.css                # Global theme
  main.tsx                 # React entry
```

## Setup

Install dependencies:

```bash
npm install
```

Start the dev server:

```bash
npm run dev
```

## Environment Variables

Create a `.env` file in the frontend root if needed.

```
VITE_API_BASE_URL=http://127.0.0.1:8000
VITE_CENTRIFUGO_WS_URL=ws://localhost:8100/connection/websocket
```

## Backend Requirements

This UI expects the backend to expose the following services:

- Django API on `VITE_API_BASE_URL`
- Centrifugo websocket on `VITE_CENTRIFUGO_WS_URL`

## Core Flows

### Authentication

1. POST `/auth/token/` with email + password.
2. Store JWT access token in localStorage (`ligma_token`).
3. Use `Authorization: Bearer <token>` for all API requests.

### Rooms

- GET `/api/collaboration/rooms/` to list.
- POST `/api/collaboration/rooms/` to create.
- GET `/api/collaboration/rooms/<uuid>/scene/` to hydrate Excalidraw.

### Collaboration Sync

ExcalidrawBoard sends operations to:

- POST `/api/collaboration/rooms/<uuid>/events/`

Payload shape:

```json
{
  "payload": {
    "metadata": {
      "client_id": "client-...",
      "client_sequence_start": 0
    },
    "operations": [
      { "op": "element.create", "element": {"id": "node-1"} },
      { "op": "text.patch", "node_id": "text-1", "text_delta": {
          "position": 0, "delete_count": 0, "insert_text": "Hello",
          "base_version": 0
      }}
    ]
  }
}
```

The client also supports full scene snapshots for the first save if needed.

### Realtime (Centrifugo)

- POST `/api/collaboration/rooms/<uuid>/realtime-token/`
- Subscribe to `collab:room:<uuid>`
- Apply incoming events immediately
- Use `/replay/` endpoint on reconnect

### Node Access Control

- GET `/api/collaboration/rooms/<uuid>/node-access/`
- POST `/api/collaboration/rooms/<uuid>/node-access/` to set ACL
- UI is in the sidebar under "Node Access"

### AI Tasks

- GET `/api/ai-tasks/rooms/<uuid>/tasks/`
- POST `/api/ai-tasks/rooms/<uuid>/tasks/<task_uid>/feedback/`
- UI is in the sidebar under "AI Tasks"

## Known Constraints

- Collaboration is element-focused (no appState sync).
- Files updates send full file payloads.
- AI tasks rely on backend pipeline being enabled.

## Hackathon Compliance Notes

- All work is tracked within this repo and can be demonstrated within the 48-hour window.
- This documentation can be reused in the final presentation deck.
- The Topic Confirmation Form requirement should be handled in project planning (not code).

## What Remains (Based on Backend + Problem Statement)

### Product Readiness

- Add a short product overview + demo flow for the final presentation.
- Add a README section with MVP checklist and demo steps.
- Prepare a one-page architecture diagram for judging.

### UX Gaps

- Show current user identity and role in the UI.
- Show room member list and invite flow.
- Inline activity indicators (who is editing which node).

### Technical Gaps

- AppState sync if shared view is required.
- Conflict UI for text patches if collisions occur.
- File delta optimization (avoid full payloads).

### Submission Deliverables

- Presentation slides
- Demo script / scenario
- Final README with setup + API mapping

## References

- Excalidraw integration notes: https://docs.excalidraw.com/docs/@excalidraw/excalidraw/installation
- Excalidraw props: https://docs.excalidraw.com/docs/@excalidraw/excalidraw/api/props

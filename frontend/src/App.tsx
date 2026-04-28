import { useCallback, useEffect, useMemo, useState } from "react"
import {
  createRoom,
  fetchRoomScene,
  listRooms,
  login,
  listNodeAccess,
  setNodeAccess,
  listAiTasks,
  sendAiTaskFeedback,
  type AiTask,
  type NodeAccessEntry,
  type RoomSceneResponse,
  type RoomSummary,
} from "./api/ligma"
import ExcalidrawBoard from "./components/ExcalidrawBoard"
import "./App.css"

const TOKEN_KEY = "ligma_token"

function App() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [token, setToken] = useState<string | null>(() =>
    window.localStorage.getItem(TOKEN_KEY),
  )
  const [authError, setAuthError] = useState<string | null>(null)
  const [rooms, setRooms] = useState<RoomSummary[]>([])
  const [roomsError, setRoomsError] = useState<string | null>(null)
  const [selectedRoomUuid, setSelectedRoomUuid] = useState<string | null>(null)
  const [roomScene, setRoomScene] = useState<RoomSceneResponse["data"] | null>(null)
  const [roomName, setRoomName] = useState("")
  const [roomStatus, setRoomStatus] = useState<string | null>(null)
  const [nodeAccess, setNodeAccessEntries] = useState<NodeAccessEntry[]>([])
  const [nodeAccessError, setNodeAccessError] = useState<string | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [allowedRoles, setAllowedRoles] = useState({
    owner: true,
    editor: true,
    viewer: false,
  })
  const [aiTasks, setAiTasks] = useState<AiTask[]>([])
  const [aiTasksError, setAiTasksError] = useState<string | null>(null)
  const [aiTaskStatus, setAiTaskStatus] = useState<string | null>(null)

  const isAuthenticated = Boolean(token)

  const handleLogin = useCallback(async () => {
    setAuthError(null)
    try {
      const response = await login(email, password)
      const accessToken = response.data?.token?.access
      if (!accessToken) {
        throw new Error("Missing access token")
      }
      window.localStorage.setItem(TOKEN_KEY, accessToken)
      setToken(accessToken)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Login failed"
      setAuthError(message)
    }
  }, [email, password])

  const handleLogout = useCallback(() => {
    window.localStorage.removeItem(TOKEN_KEY)
    setToken(null)
    setRooms([])
    setSelectedRoomUuid(null)
    setRoomScene(null)
  }, [])

  const loadRooms = useCallback(async () => {
    if (!token) {
      return
    }
    setRoomsError(null)
    try {
      const response = await listRooms(token)
      setRooms(response.data?.rooms ?? [])
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load rooms"
      setRoomsError(message)
    }
  }, [token])

  const handleCreateRoom = useCallback(async () => {
    if (!token || !roomName.trim()) {
      return
    }
    setRoomStatus(null)
    try {
      const response = await createRoom(token, roomName.trim())
      const newRoom = response.data
      setRooms((prev) => [newRoom, ...prev])
      setRoomName("")
      setSelectedRoomUuid(newRoom.room_uuid)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to create room"
      setRoomStatus(message)
    }
  }, [token, roomName])

  const selectedRoom = useMemo(
    () => rooms.find((room) => room.room_uuid === selectedRoomUuid) ?? null,
    [rooms, selectedRoomUuid],
  )

  useEffect(() => {
    if (!token) {
      return
    }
    loadRooms()
  }, [token, loadRooms])

  useEffect(() => {
    if (!token || !selectedRoomUuid) {
      setRoomScene(null)
      setNodeAccessEntries([])
      setAiTasks([])
      return
    }

    let isActive = true
    fetchRoomScene(token, selectedRoomUuid)
      .then((response) => {
        if (!isActive) {
          return
        }
        setRoomScene(response.data)
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : "Failed to load room"
        setRoomStatus(message)
      })

    return () => {
      isActive = false
    }
  }, [token, selectedRoomUuid])

  const loadAiTasks = useCallback(async () => {
    if (!token || !selectedRoomUuid) {
      return
    }
    setAiTasksError(null)
    try {
      const response = await listAiTasks(token, selectedRoomUuid)
      setAiTasks(response.data?.tasks ?? [])
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load AI tasks"
      setAiTasksError(message)
    }
  }, [token, selectedRoomUuid])

  useEffect(() => {
    if (!token || !selectedRoomUuid) {
      return
    }
    loadAiTasks()
  }, [token, selectedRoomUuid, loadAiTasks])

  const loadNodeAccess = useCallback(async () => {
    if (!token || !selectedRoomUuid) {
      return
    }
    setNodeAccessError(null)
    try {
      const response = await listNodeAccess(token, selectedRoomUuid)
      setNodeAccessEntries(response.data?.node_access ?? [])
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load node access"
      setNodeAccessError(message)
    }
  }, [token, selectedRoomUuid])

  useEffect(() => {
    if (!token || !selectedRoomUuid) {
      return
    }
    loadNodeAccess()
  }, [token, selectedRoomUuid, loadNodeAccess])

  useEffect(() => {
    if (!selectedNodeId) {
      setAllowedRoles({ owner: true, editor: true, viewer: false })
      return
    }
    const entry = nodeAccess.find((item) => item.node_id === selectedNodeId)
    if (!entry) {
      setAllowedRoles({ owner: true, editor: true, viewer: false })
      return
    }
    setAllowedRoles({
      owner: entry.allowed_roles.includes("owner"),
      editor: entry.allowed_roles.includes("editor"),
      viewer: entry.allowed_roles.includes("viewer"),
    })
  }, [selectedNodeId, nodeAccess])

  const handleRoleToggle = (role: "owner" | "editor" | "viewer") => {
    setAllowedRoles((prev) => ({ ...prev, [role]: !prev[role] }))
  }

  const handleSaveNodeAccess = useCallback(async () => {
    if (!token || !selectedRoomUuid || !selectedNodeId) {
      return
    }
    const roles = Object.entries(allowedRoles)
      .filter(([, enabled]) => enabled)
      .map(([role]) => role)
    if (!roles.length) {
      setNodeAccessError("Select at least one role")
      return
    }
    setNodeAccessError(null)
    try {
      await setNodeAccess(token, selectedRoomUuid, selectedNodeId, roles)
      await loadNodeAccess()
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update node access"
      setNodeAccessError(message)
    }
  }, [token, selectedRoomUuid, selectedNodeId, allowedRoles, loadNodeAccess])

  const handleTaskFeedback = useCallback(
    async (taskUid: string, updates: { status?: string; priority?: string }) => {
      if (!token || !selectedRoomUuid) {
        return
      }
      setAiTaskStatus(null)
      try {
        await sendAiTaskFeedback(token, selectedRoomUuid, taskUid, updates)
        await loadAiTasks()
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to update AI task"
        setAiTaskStatus(message)
      }
    },
    [token, selectedRoomUuid, loadAiTasks],
  )

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1>Ligma x Excalidraw</h1>
          <p>Room-based collaboration backed by the Ligma API.</p>
        </div>
        {isAuthenticated ? (
          <button type="button" className="ghost" onClick={handleLogout}>
            Log out
          </button>
        ) : null}
      </header>

      {!isAuthenticated ? (
        <section className="panel">
          <h2>Sign in</h2>
          <div className="form-grid">
            <label>
              Email
              <input
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                type="email"
                placeholder="team@fast.edu"
              />
            </label>
            <label>
              Password
              <input
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                placeholder="••••••••"
              />
            </label>
          </div>
          {authError ? <p className="status-error">{authError}</p> : null}
          <button type="button" className="primary" onClick={handleLogin}>
            Connect
          </button>
        </section>
      ) : (
        <div className="workspace">
          <aside className="panel rooms-panel">
            <div className="panel-header">
              <h2>Rooms</h2>
              <button type="button" className="ghost" onClick={loadRooms}>
                Refresh
              </button>
            </div>
            {roomsError ? <p className="status-error">{roomsError}</p> : null}
            <div className="rooms-list">
              {rooms.length === 0 ? (
                <p className="muted">No rooms yet. Create one below.</p>
              ) : (
                rooms.map((room) => (
                  <button
                    key={room.room_uuid}
                    type="button"
                    className={`room-item${room.room_uuid === selectedRoomUuid ? " active" : ""
                      }`}
                    onClick={() => setSelectedRoomUuid(room.room_uuid)}
                  >
                    <span>{room.name}</span>
                    <small>{room.room_uuid}</small>
                  </button>
                ))
              )}
            </div>
            <div className="room-create">
              <input
                value={roomName}
                onChange={(event) => setRoomName(event.target.value)}
                placeholder="Room name"
              />
              <button type="button" className="primary" onClick={handleCreateRoom}>
                Create
              </button>
              {roomStatus ? <p className="status-error">{roomStatus}</p> : null}
            </div>
            <div className="node-access-panel">
              <div className="panel-header">
                <h2>Node Access</h2>
                <button type="button" className="ghost" onClick={loadNodeAccess}>
                  Refresh
                </button>
              </div>
              <p className="muted">Select a node on the canvas to lock access.</p>
              <div className="node-id">
                <span>Node ID</span>
                <strong>{selectedNodeId || "None selected"}</strong>
              </div>
              <div className="role-grid">
                {(["owner", "editor", "viewer"] as const).map((role) => (
                  <label key={role} className="role-item">
                    <input
                      type="checkbox"
                      checked={allowedRoles[role]}
                      onChange={() => handleRoleToggle(role)}
                      disabled={!selectedNodeId}
                    />
                    <span>{role}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                className="primary"
                onClick={handleSaveNodeAccess}
                disabled={!selectedNodeId}
              >
                Save access
              </button>
              {nodeAccessError ? <p className="status-error">{nodeAccessError}</p> : null}
            </div>
            <div className="ai-task-panel">
              <div className="panel-header">
                <h2>AI Tasks</h2>
                <button type="button" className="ghost" onClick={loadAiTasks}>
                  Refresh
                </button>
              </div>
              {aiTasksError ? <p className="status-error">{aiTasksError}</p> : null}
              {aiTaskStatus ? <p className="status-error">{aiTaskStatus}</p> : null}
              <div className="ai-task-list">
                {aiTasks.length === 0 ? (
                  <p className="muted">No AI tasks yet.</p>
                ) : (
                  aiTasks.map((task) => (
                    <div key={task.task_uid} className="ai-task-card">
                      <div className="ai-task-header">
                        <strong>{task.title}</strong>
                        <span className="ai-task-meta">{task.priority}</span>
                      </div>
                      <div className="ai-task-meta-row">
                        <span>{task.status}</span>
                        <span>Confidence {task.confidence.toFixed(2)}</span>
                      </div>
                      <div className="ai-task-actions">
                        <button
                          type="button"
                          className="ghost"
                          onClick={() => handleTaskFeedback(task.task_uid, { status: "todo" })}
                        >
                          Todo
                        </button>
                        <button
                          type="button"
                          className="ghost"
                          onClick={() => handleTaskFeedback(task.task_uid, { status: "in_progress" })}
                        >
                          In progress
                        </button>
                        <button
                          type="button"
                          className="primary"
                          onClick={() => handleTaskFeedback(task.task_uid, { status: "done" })}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </aside>

          <main className="panel canvas-panel">
            {selectedRoom && roomScene ? (
              <ExcalidrawBoard
                token={token}
                roomUuid={selectedRoom.room_uuid}
                scene={roomScene}
                onSelectionChange={setSelectedNodeId}
              />
            ) : (
              <div className="empty-state">
                <h2>Select a room</h2>
                <p>Pick an existing room or create a new one to start drawing.</p>
              </div>
            )}
          </main>
        </div>
      )}
    </div>
  )
}

export default App

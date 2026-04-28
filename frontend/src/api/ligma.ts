export type ApiResponse<T> = {
    message: string
    code: number
    data: T
    error: Record<string, unknown>
    pagination?: Record<string, unknown>
}

export type LoginResponse = ApiResponse<{
    user: {
        id: number
        name: string
        email: string
    }
    token: {
        access: string
        refresh: string
    }
}>

export type RoomSummary = {
    id: number
    room_uuid: string
    name: string
    metadata: Record<string, unknown>
    created_by_id: number
    is_active: boolean
    last_event_sequence: number
}

export type RoomListResponse = ApiResponse<{
    rooms: RoomSummary[]
}>

export type RoomDetailResponse = ApiResponse<RoomSummary>

export type RoomSceneResponse = ApiResponse<{
    room_id: string
    channel: string
    membership: {
        id: number
        role: string
        permissions: {
            can_view: boolean
            can_edit: boolean
            can_manage_members: boolean
        }
    }
    initial_data: {
        elements: unknown[]
        appState: Record<string, unknown>
        files: Record<string, unknown>
        libraryItems: unknown[]
        nodeAccess: Record<string, unknown>
        scene_version: number
        last_event_sequence: number
    }
}>

export type RoomEventResponse = ApiResponse<{
    event: RoomEvent
}>

export type RoomEvent = {
    id: number
    event_uuid: string
    sequence: number
    event_type: string
    payload: Record<string, unknown>
    metadata?: Record<string, unknown>
    actor_id?: number | null
    created_at?: string
}

export type RoomReplayResponse = ApiResponse<{
    events: RoomEvent[]
    from_sequence: number
    to_sequence: number
    has_more: boolean
}>

export type RoomRealtimeTokenResponse = ApiResponse<{
    channel: string
    role: string
    connection_token: string
    subscription_token: string
}>

export type AiTask = {
    task_uid: string
    title: string
    task_type: string
    priority: string
    status: string
    depends_on_uids: string[]
    origin_node_ids: string[]
    confidence: number
    metadata: Record<string, unknown>
    created_at: string
    updated_at: string
}

export type AiTaskListResponse = ApiResponse<{
    tasks: AiTask[]
}>

export type AiTaskFeedbackResponse = ApiResponse<{
    task: AiTask
}>

export type NodeAccessEntry = {
    id: number
    node_id: string
    allowed_roles: string[]
    metadata: Record<string, unknown>
    locked_by_id?: number | null
}

export type NodeAccessListResponse = ApiResponse<{
    node_access: NodeAccessEntry[]
}>

const defaultBaseUrl = "http://127.0.0.1:8000"

function resolveBaseUrl() {
    return (import.meta.env.VITE_API_BASE_URL as string | undefined) || defaultBaseUrl
}

function buildHeaders(token?: string) {
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
    }
    if (token) {
        headers.Authorization = `Bearer ${token}`
    }
    return headers
}

async function parseJson<T>(response: Response): Promise<T> {
    const text = await response.text()
    if (!text) {
        return {} as T
    }
    return JSON.parse(text) as T
}

async function request<T>(
    path: string,
    options: RequestInit & { token?: string } = {},
): Promise<T> {
    const url = `${resolveBaseUrl()}${path}`
    const { token, ...rest } = options
    const response = await fetch(url, {
        ...rest,
        headers: {
            ...buildHeaders(token),
            ...(rest.headers ?? {}),
        },
    })

    if (!response.ok) {
        const payload = await parseJson<ApiResponse<Record<string, unknown>>>(response)
        const message = payload?.message || response.statusText
        throw new Error(message)
    }

    return parseJson<T>(response)
}

export function login(email: string, password: string) {
    return request<LoginResponse>("/auth/token/", {
        method: "POST",
        body: JSON.stringify({ email, password }),
    })
}

export function listRooms(token: string) {
    return request<RoomListResponse>("/api/collaboration/rooms/", { token })
}

export function createRoom(token: string, name: string) {
    return request<RoomDetailResponse>("/api/collaboration/rooms/", {
        method: "POST",
        token,
        body: JSON.stringify({ name }),
    })
}

export function fetchRoomScene(token: string, roomUuid: string) {
    return request<RoomSceneResponse>(`/api/collaboration/rooms/${roomUuid}/scene/`, {
        token,
    })
}

export function postRoomScene(
    token: string,
    roomUuid: string,
    payload: Record<string, unknown>,
    publishToCentrifugo = true,
) {
    return request<RoomEventResponse>(`/api/collaboration/rooms/${roomUuid}/events/`, {
        method: "POST",
        token,
        body: JSON.stringify({ payload, publish_to_centrifugo: publishToCentrifugo }),
    })
}

export function fetchRoomReplay(token: string, roomUuid: string, afterSequence: number) {
    const query = new URLSearchParams({ after_sequence: String(afterSequence), limit: "200" })
    return request<RoomReplayResponse>(
        `/api/collaboration/rooms/${roomUuid}/replay/?${query.toString()}`,
        { token },
    )
}

export function fetchRealtimeTokens(token: string, roomUuid: string) {
    return request<RoomRealtimeTokenResponse>(
        `/api/collaboration/rooms/${roomUuid}/realtime-token/`,
        {
            method: "POST",
            token,
        },
    )
}

export function listNodeAccess(token: string, roomUuid: string) {
    return request<NodeAccessListResponse>(
        `/api/collaboration/rooms/${roomUuid}/node-access/`,
        { token },
    )
}

export function setNodeAccess(
    token: string,
    roomUuid: string,
    nodeId: string,
    allowedRoles: string[],
    metadata?: Record<string, unknown>,
) {
    return request<NodeAccessListResponse>(
        `/api/collaboration/rooms/${roomUuid}/node-access/`,
        {
            method: "POST",
            token,
            body: JSON.stringify({
                node_id: nodeId,
                allowed_roles: allowedRoles,
                metadata,
            }),
        },
    )
}

export function listAiTasks(token: string, roomUuid: string) {
    return request<AiTaskListResponse>(`/api/ai-tasks/rooms/${roomUuid}/tasks/`, {
        token,
    })
}

export function sendAiTaskFeedback(
    token: string,
    roomUuid: string,
    taskUid: string,
    payload: {
        status?: string
        priority?: string
        confidence?: number
        metadata?: Record<string, unknown>
        title?: string
    },
) {
    return request<AiTaskFeedbackResponse>(
        `/api/ai-tasks/rooms/${roomUuid}/tasks/${taskUid}/feedback/`,
        {
            method: "POST",
            token,
            body: JSON.stringify(payload),
        },
    )
}

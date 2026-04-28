import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
    AppState,
    BinaryFiles,
    ExcalidrawInitialDataState,
    ExcalidrawImperativeAPI,
    ExcalidrawProps,
    LibraryItems,
} from "@excalidraw/excalidraw/types"
import type {
    ExcalidrawElement,
    ExcalidrawTextElement,
} from "@excalidraw/excalidraw/element/types"
import { Excalidraw } from "@excalidraw/excalidraw"
import "@excalidraw/excalidraw/index.css"
import { Centrifuge } from "centrifuge"
import type { PublicationContext, SubscriptionErrorContext } from "centrifuge"
import type { RoomEvent, RoomSceneResponse } from "../api/ligma"
import { fetchRealtimeTokens, fetchRoomReplay, postRoomScene } from "../api/ligma"

export type ExcalidrawBoardProps = {
    token: string
    roomUuid: string
    scene: RoomSceneResponse["data"] | null
    onSceneSaved?: (sequence: number) => void
    onSelectionChange?: (nodeId: string | null) => void
}

const EMPTY_SCENE = {
    elements: [],
    appState: {},
    files: {},
    libraryItems: [],
}

type ScenePayload = {
    elements: readonly ExcalidrawElement[]
    appState: AppState
    files: BinaryFiles
    libraryItems?: LibraryItems
}

type TextDelta = {
    position?: number
    delete_count?: number
    insert_text?: string
    base_version?: number
}

type Operation = {
    op: string
    node_id?: string
    element?: Record<string, unknown>
    text_delta?: TextDelta
    allowed_roles?: string[]
    app_state_delta?: Record<string, unknown>
    files_delta?: Record<string, unknown>
}

type ElementMap = Map<string, ExcalidrawElement>

function buildElementMap(elements: readonly ExcalidrawElement[]) {
    const map: ElementMap = new Map()
    for (const element of elements) {
        map.set(element.id, element)
    }
    return map
}

function computeTextDelta(prevText: string, nextText: string) {
    let prefix = 0
    const prevLength = prevText.length
    const nextLength = nextText.length

    while (prefix < prevLength && prefix < nextLength) {
        if (prevText[prefix] !== nextText[prefix]) {
            break
        }
        prefix += 1
    }

    let suffix = 0
    while (suffix + prefix < prevLength && suffix + prefix < nextLength) {
        if (prevText[prevLength - 1 - suffix] !== nextText[nextLength - 1 - suffix]) {
            break
        }
        suffix += 1
    }

    return {
        position: prefix,
        delete_count: prevLength - prefix - suffix,
        insert_text: nextText.slice(prefix, nextLength - suffix),
    }
}

function diffElements(prev: ElementMap, next: readonly ExcalidrawElement[]) {
    const operations: Operation[] = []
    const nextMap = buildElementMap(next)

    for (const element of next) {
        const prevElement = prev.get(element.id)
        if (!prevElement) {
            operations.push({
                op: "element.create",
                element: element as unknown as Record<string, unknown>,
            })
            continue
        }

        if (element.isDeleted && !prevElement.isDeleted) {
            operations.push({ op: "element.delete", node_id: element.id })
            continue
        }

        if (element.type === "text" && prevElement.type === "text") {
            const nextText = (element as ExcalidrawTextElement).text
            const prevText = (prevElement as ExcalidrawTextElement).text
            const textChanged = nextText !== prevText
            if (textChanged) {
                const baseVersion =
                    typeof (prevElement as Record<string, unknown>).text_version === "number"
                        ? ((prevElement as Record<string, unknown>).text_version as number)
                        : 0
                operations.push({
                    op: "text.patch",
                    node_id: element.id,
                    text_delta: {
                        ...computeTextDelta(prevText ?? "", nextText ?? ""),
                        base_version: baseVersion,
                    },
                })
                const { text, ...elementWithoutText } =
                    element as unknown as ExcalidrawTextElement
                operations.push({
                    op: "element.update",
                    element: elementWithoutText as unknown as Record<string, unknown>,
                })
                continue
            }
        }

        if (element.version !== prevElement.version) {
            operations.push({
                op: "element.update",
                element: element as unknown as Record<string, unknown>,
            })
        }
    }

    for (const prevId of prev.keys()) {
        if (!nextMap.has(prevId)) {
            operations.push({ op: "element.delete", node_id: prevId })
        }
    }

    return { operations, nextMap }
}

const defaultCentrifugoUrl = "ws://localhost:8100/connection/websocket"

function resolveCentrifugoUrl() {
    return (
        (import.meta.env.VITE_CENTRIFUGO_WS_URL as string | undefined) ||
        defaultCentrifugoUrl
    )
}

function applyTextDelta(text: string, delta: TextDelta) {
    const position = Math.max(0, Math.min(text.length, delta.position ?? text.length))
    const deleteCount = Math.max(0, delta.delete_count ?? 0)
    const insertText = delta.insert_text ?? ""
    return text.slice(0, position) + insertText + text.slice(position + deleteCount)
}

function applyOperations(
    elements: readonly ExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
    operations: Operation[],
) {
    const elementOrder: string[] = []
    const elementsById = new Map<string, ExcalidrawElement>()

    for (const element of elements) {
        const elementId = element.id
        if (!elementId) {
            continue
        }
        elementOrder.push(elementId)
        elementsById.set(elementId, { ...element })
    }

    for (const operation of operations) {
        const opName = operation.op
        if (opName === "element.create" || opName === "element.update") {
            const element = (operation.element ?? {}) as Partial<ExcalidrawElement>
            const elementId = element.id
            if (!elementId) {
                continue
            }
            if (!elementsById.has(elementId)) {
                elementOrder.push(elementId)
            }
            elementsById.set(
                elementId,
                { ...elementsById.get(elementId), ...element } as ExcalidrawElement,
            )
            continue
        }
        if (opName === "element.delete") {
            const nodeId = operation.node_id
            if (!nodeId) {
                continue
            }
            const current = elementsById.get(nodeId)
            if (!current) {
                continue
            }
            elementsById.set(nodeId, { ...current, isDeleted: true })
            continue
        }
        if (opName === "text.patch") {
            const nodeId = operation.node_id
            if (!nodeId) {
                continue
            }
            const current = elementsById.get(nodeId)
            if (!current) {
                continue
            }
            if (current.type !== "text") {
                continue
            }
            const textElement = current as ExcalidrawTextElement
            const currentText = textElement.text ?? ""
            const nextText = applyTextDelta(currentText, operation.text_delta ?? {})
            const nextVersion = typeof current.version === "number" ? current.version + 1 : 1
            const nextNonce =
                typeof current.versionNonce === "number" ? current.versionNonce + 1 : 1
            elementsById.set(nodeId, {
                ...textElement,
                text: nextText,
                version: nextVersion,
                versionNonce: nextNonce,
            } as ExcalidrawElement)
            continue
        }
        if (opName === "app_state.update") {
            appState = { ...appState, ...(operation.app_state_delta ?? {}) }
            continue
        }
        if (opName === "files.update") {
            files = { ...files, ...(operation.files_delta ?? {}) } as BinaryFiles
        }
    }

    const nextElements = elementOrder
        .map((elementId) => elementsById.get(elementId))
        .filter((element): element is ExcalidrawElement => Boolean(element))

    return {
        elements: nextElements,
        appState,
        files,
    }
}

export default function ExcalidrawBoard({
    token,
    roomUuid,
    scene,
    onSceneSaved,
    onSelectionChange,
}: ExcalidrawBoardProps) {
    const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null)
    const saveTimeoutRef = useRef<number | null>(null)
    const lastPayloadRef = useRef<string>("")
    const lastSequenceRef = useRef<number>(0)
    const isRemoteUpdateRef = useRef(false)
    const lastSelectedNodeRef = useRef<string | null>(null)
    const clientIdRef = useRef<string>(
        typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `client-${Math.random().toString(16).slice(2)}`,
    )
    const clientSequenceRef = useRef<number>(0)
    const pendingOpsRef = useRef<Operation[]>([])
    const lastElementsRef = useRef<ElementMap | null>(null)
    const lastFilesRef = useRef<BinaryFiles | null>(null)
    const [isSaving, setIsSaving] = useState(false)
    const [saveError, setSaveError] = useState<string | null>(null)
    const [realtimeStatus, setRealtimeStatus] = useState("disconnected")
    const [realtimeError, setRealtimeError] = useState<string | null>(null)
    const [lastSequence, setLastSequence] = useState<number | null>(null)

    const initialData = useMemo<ExcalidrawInitialDataState>(() => {
        if (!scene) {
            return EMPTY_SCENE as ExcalidrawInitialDataState
        }
        return {
            elements: (scene.initial_data.elements ?? []) as ExcalidrawElement[],
            appState: scene.initial_data.appState as unknown as AppState,
            files: scene.initial_data.files as unknown as BinaryFiles,
            libraryItems: scene.initial_data.libraryItems as LibraryItems,
        }
    }, [scene])

    useEffect(() => {
        if (!scene) {
            return
        }
        lastSequenceRef.current = scene.initial_data.last_event_sequence ?? 0
        setLastSequence(lastSequenceRef.current)
        const api = excalidrawApiRef.current
        if (!api) {
            return
        }
        api.updateScene({
            elements: (scene.initial_data.elements ?? []) as ExcalidrawElement[],
            appState: scene.initial_data.appState as unknown as AppState,
        })
        const apiWithFiles = api as ExcalidrawImperativeAPI & {
            addFiles?: (files: BinaryFiles) => void
            updateLibrary?: (items: LibraryItems) => void
        }
        if (apiWithFiles.addFiles) {
            apiWithFiles.addFiles(scene.initial_data.files as unknown as BinaryFiles)
        }
        if (apiWithFiles.updateLibrary) {
            apiWithFiles.updateLibrary(scene.initial_data.libraryItems as LibraryItems)
        }
        lastElementsRef.current = buildElementMap(
            (scene.initial_data.elements ?? []) as ExcalidrawElement[],
        )
        lastFilesRef.current = scene.initial_data.files as unknown as BinaryFiles
    }, [scene])

    useEffect(() => {
        return () => {
            if (saveTimeoutRef.current) {
                window.clearTimeout(saveTimeoutRef.current)
            }
        }
    }, [])

    const scheduleSave = useCallback(
        (payload: Record<string, unknown>) => {
            const serializedPayload = JSON.stringify(payload)
            if (serializedPayload === lastPayloadRef.current) {
                return
            }
            lastPayloadRef.current = serializedPayload

            if (saveTimeoutRef.current) {
                window.clearTimeout(saveTimeoutRef.current)
            }

            saveTimeoutRef.current = window.setTimeout(async () => {
                setIsSaving(true)
                setSaveError(null)
                try {
                    const response = await postRoomScene(token, roomUuid, payload, true)
                    const sequence = response.data?.event?.sequence
                    if (sequence && onSceneSaved) {
                        onSceneSaved(sequence)
                    }
                    if (sequence && sequence > lastSequenceRef.current) {
                        lastSequenceRef.current = sequence
                        setLastSequence(sequence)
                    }
                } catch (error) {
                    const message = error instanceof Error ? error.message : "Failed to save"
                    setSaveError(message)
                } finally {
                    setIsSaving(false)
                }
            }, 800)
        },
        [token, roomUuid, onSceneSaved],
    )

    const handleChange: ExcalidrawProps["onChange"] = useCallback(
        (
            elements: readonly ExcalidrawElement[],
            appState: AppState,
            files: BinaryFiles,
        ) => {
            if (isRemoteUpdateRef.current) {
                isRemoteUpdateRef.current = false
                return
            }
            if (!scene) {
                return
            }
            if (onSelectionChange) {
                const selectedIds = appState.selectedElementIds || {}
                const nextSelectedId = Object.keys(selectedIds)[0] || null
                if (nextSelectedId !== lastSelectedNodeRef.current) {
                    lastSelectedNodeRef.current = nextSelectedId
                    onSelectionChange(nextSelectedId)
                }
            }

            const prevElements = lastElementsRef.current
            const prevFiles = lastFilesRef.current
            if (!prevElements) {
                lastElementsRef.current = buildElementMap(elements)
                lastFilesRef.current = files
                scheduleSave({
                    elements: elements as ExcalidrawElement[],
                    appState: appState as AppState,
                    files: files as BinaryFiles,
                    libraryItems: scene.initial_data.libraryItems as LibraryItems,
                })
                return
            }

            const { operations, nextMap } = diffElements(prevElements, elements)
            lastElementsRef.current = nextMap

            if (prevFiles !== files) {
                operations.push({
                    op: "files.update",
                    files_delta: files as unknown as Record<string, unknown>,
                })
                lastFilesRef.current = files
            }

            if (!operations.length) {
                return
            }

            pendingOpsRef.current.push(...operations)
            const queuedOps = [...pendingOpsRef.current]
            pendingOpsRef.current = []

            const clientSequenceStart = clientSequenceRef.current
            clientSequenceRef.current += queuedOps.length

            scheduleSave({
                metadata: {
                    client_id: clientIdRef.current,
                    client_sequence_start: clientSequenceStart,
                },
                operations: queuedOps,
            })
        },
        [scene, scheduleSave, onSelectionChange],
    )

    const applyRemoteScene = useCallback((payload: ScenePayload) => {
        const api = excalidrawApiRef.current
        if (!api) {
            return
        }
        isRemoteUpdateRef.current = true
        api.updateScene({
            elements: payload.elements,
            appState: payload.appState,
        })
        const apiWithFiles = api as ExcalidrawImperativeAPI & {
            addFiles?: (files: BinaryFiles) => void
            updateLibrary?: (items: LibraryItems) => void
        }
        if (apiWithFiles.addFiles) {
            apiWithFiles.addFiles(payload.files)
        }
        if (apiWithFiles.updateLibrary && payload.libraryItems) {
            apiWithFiles.updateLibrary(payload.libraryItems)
        }
        lastElementsRef.current = buildElementMap(payload.elements)
        lastFilesRef.current = payload.files
    }, [])

    const applyRemoteEvent = useCallback(
        (event: RoomEvent) => {
            if (event.sequence <= lastSequenceRef.current) {
                return
            }
            lastSequenceRef.current = event.sequence
            setLastSequence(event.sequence)

            const payload = event.payload ?? {}
            if (Array.isArray(payload.operations)) {
                const api = excalidrawApiRef.current
                if (!api) {
                    return
                }
                const currentElements = api.getSceneElements() as readonly ExcalidrawElement[]
                const currentAppState = api.getAppState() as AppState
                const currentFiles = api.getFiles() as BinaryFiles
                const nextScene = applyOperations(
                    currentElements ?? [],
                    currentAppState ?? {},
                    currentFiles ?? {},
                    payload.operations as Operation[],
                )
                applyRemoteScene({
                    elements: nextScene.elements,
                    appState: nextScene.appState,
                    files: nextScene.files,
                    libraryItems: payload.libraryItems as LibraryItems | undefined,
                })
                return
            }

            if (Array.isArray(payload.elements) && payload.appState && payload.files) {
                applyRemoteScene({
                    elements: payload.elements as ExcalidrawElement[],
                    appState: payload.appState as AppState,
                    files: payload.files as BinaryFiles,
                    libraryItems: payload.libraryItems as LibraryItems | undefined,
                })
            }
        },
        [applyRemoteScene],
    )

    useEffect(() => {
        if (!scene) {
            return
        }

        let isActive = true
        const syncReplay = async () => {
            try {
                setRealtimeError(null)
                let cursor = lastSequenceRef.current
                let hasMore = true
                while (hasMore && isActive) {
                    const response = await fetchRoomReplay(token, roomUuid, cursor)
                    const events = response.data?.events ?? []
                    for (const event of events) {
                        applyRemoteEvent(event)
                        cursor = Math.max(cursor, event.sequence)
                    }
                    hasMore = Boolean(response.data?.has_more)
                    if (!events.length) {
                        break
                    }
                }
            } catch (error) {
                if (!isActive) {
                    return
                }
                const message = error instanceof Error ? error.message : "Replay failed"
                setRealtimeError(message)
            }
        }

        syncReplay()

        return () => {
            isActive = false
        }
    }, [scene, token, roomUuid, applyRemoteEvent])

    useEffect(() => {
        if (!scene) {
            return
        }

        let centrifuge: Centrifuge | null = null
        let subscription: ReturnType<Centrifuge["newSubscription"]> | null = null
        let isActive = true

        const connect = async () => {
            setRealtimeStatus("connecting")
            setRealtimeError(null)
            try {
                const response = await fetchRealtimeTokens(token, roomUuid)
                if (!isActive) {
                    return
                }
                const { channel, connection_token, subscription_token } = response.data
                centrifuge = new Centrifuge(resolveCentrifugoUrl(), {
                    token: connection_token,
                })
                subscription = centrifuge.newSubscription(channel, {
                    token: subscription_token,
                })
                subscription.on("publication", (ctx: PublicationContext) => {
                    const event = ctx.data as RoomEvent
                    if (event) {
                        applyRemoteEvent(event)
                    }
                })

                centrifuge.on("connected", () => {
                    setRealtimeStatus("connected")
                })
                centrifuge.on("disconnected", () => {
                    setRealtimeStatus("disconnected")
                })
                subscription.on("subscribed", () => {
                    setRealtimeStatus("connected")
                })
                subscription.on("error", (ctx: SubscriptionErrorContext) => {
                    setRealtimeStatus("error")
                    setRealtimeError(ctx.error?.message || "Subscription error")
                })

                subscription.subscribe()
                centrifuge.connect()
            } catch (error) {
                if (!isActive) {
                    return
                }
                setRealtimeStatus("error")
                setRealtimeError(
                    error instanceof Error ? error.message : "Realtime connection failed",
                )
            }
        }

        connect()

        return () => {
            isActive = false
            subscription?.unsubscribe()
            centrifuge?.disconnect()
        }
    }, [scene, token, roomUuid, applyRemoteEvent])

    return (
        <div className="excalidraw-shell">
            <div className="status-bar">
                <div>
                    Room: <strong>{roomUuid}</strong>
                </div>
                <div className="status-meta">
                    <span>Realtime: {realtimeStatus}</span>
                    {lastSequence !== null ? <span>Seq {lastSequence}</span> : null}
                    {isSaving ? "Saving..." : "Synced"}
                    {saveError ? <span className="status-error">{saveError}</span> : null}
                    {realtimeError ? (
                        <span className="status-error">{realtimeError}</span>
                    ) : null}
                </div>
            </div>
            <div className="board-wrapper">
                <Excalidraw
                    initialData={initialData}
                    onChange={handleChange}
                    isCollaborating={realtimeStatus === "connected"}
                    excalidrawAPI={(api) => {
                        excalidrawApiRef.current = api
                    }}
                />
            </div>
        </div>
    )
}

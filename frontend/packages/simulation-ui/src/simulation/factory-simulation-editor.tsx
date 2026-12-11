"use client";

import { useEffect, useRef, useState } from "react";
import {
  BLOCK_TYPE_COLORS,
  createBlockConfigForType,
  createDemoSimulationModel,
  createSimulationModel,
  createSchematic,
  deleteBlockTemplate,
  deletePartTemplate,
  deriveDailyStateForBlock,
  getBlockType,
  getSnapshotAtDay,
  deleteBlock,
  deleteWire,
  getPlaybackStartTime,
  isScheduleValid,
  PLAYBACK_SPEEDS,
  parseEditorStorage,
  parseSchematicModel,
  removeBlockPart,
  renameBlock,
  renameBlockTemplate,
  renamePartTemplate,
  reverseWire,
  SimulationState,
  seekPlayback,
  setPlaybackPlaying,
  setPlaybackSpeed,
  switchBlockKind,
  tryConnectBlocks,
  tryMoveBlock,
  tryPlaceBlock,
  updateBlockConfig,
  updateWireDelay,
  upsertBlockPart,
  type BlockType,
  type FactoryPart,
  type FactoryPartType,
  type BlockTemplate,
  type SimulationBlock,
  type SimulationModel,
  type GridPosition,
  type PartTemplate,
  type ScheduleCalendar,
  type ScheduleOrder,
  type SimulationSchedule,
} from "@orbit/sim-view";
import { defaultFetchFn } from "./hooks/api-hint";
import {
  DEFAULT_STORAGE_KEY_PREFIX,
  defaultStorage,
  isPlaybackSpeed,
  useEditorStorage,
  type EditorStorageAdapter,
} from "./hooks/use-editor-storage";
import { usePlaybackTimer } from "./hooks/use-playback-timer";
import { useRunFlow } from "./hooks/use-run-flow";
import { useUndo } from "./hooks/use-undo";
import {
  BlockInspector,
  type InspectedConnection,
} from "./block-inspector";
import { ConnectionInspector } from "./connection-inspector";
import { SimulationFrame } from "./simulation-frame";
import { SimulationRunBar } from "./simulation-run-bar";
import { SimulationGrid } from "./simulation-grid";
import { SimulationModeControl } from "./simulation-mode-control";
import { NewPartDialog, PartEditor } from "./part-editor";
import {
  FlaskConical,
  Download,
  Moon,
  Pencil,
  Plus,
  Redo2,
  Save,
  Settings2,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";

export type { EditorStorageAdapter } from "./hooks/use-editor-storage";

const PART_TYPE_LABELS: Record<FactoryPart["type"], string> = {
  source: "Source",
  processor: "Processor",
  buffer: "Buffer",
  sink: "Sink",
};

function isBlockType(value: string): value is BlockType {
  return (
    value === "source" ||
    value === "assembler" ||
    value === "buffer" ||
    value === "destination"
  );
}

function findPastePosition(
  model: ReturnType<typeof createSimulationModel>,
  source: SimulationBlock,
): GridPosition | undefined {
  let closest: GridPosition | undefined;
  let closestDistance = Number.POSITIVE_INFINITY;
  const preferred = { column: source.column + 1, row: source.row };
  const occupied = new Set(
    model.blocks.map((block) => `${block.column},${block.row}`),
  );
  for (let row = 0; row < 128; row += 1) {
    for (let column = 0; column < 128; column += 1) {
      if (occupied.has(`${column},${row}`)) {
        continue;
      }
      const distance =
        Math.abs(column - preferred.column) + Math.abs(row - preferred.row);
      if (distance < closestDistance) {
        closest = { column, row };
        closestDistance = distance;
      }
    }
  }
  return closest;
}

export interface FactorySimulationEditorProps {
  runEndpoint?: string;
  verifyEndpoint?: string;
  storage?: EditorStorageAdapter;
  storageKeyPrefix?: string;
  fetchFn?: typeof fetch;
  apiHint?: string;
}

export function FactorySimulationEditor({
  runEndpoint = "/api/v1/runs",
  verifyEndpoint = "/api/v1/verify",
  storage = defaultStorage,
  storageKeyPrefix = DEFAULT_STORAGE_KEY_PREFIX,
  fetchFn = defaultFetchFn,
  apiHint,
}: FactorySimulationEditorProps) {
  const [state, setState] = useState(SimulationState.Edit);
  const [pendingSourceId, setPendingSourceId] = useState<string | null>(null);
  const [movingBlockId, setMovingBlockId] = useState<string | null>(null);

  function scheduleErrorFor(current: SimulationModel): string | null {
    if (current.schedule === undefined) {
      return null;
    }
    return isScheduleValid(
      current.schedule,
      current.blocks.map((block) => block.id),
    )
      ? null
      : "Simulation schedule is invalid: check horizon days, warmup days, seed, orders, and block calendars in Settings or the block inspector.";
  }

  const {
    model,
    modelRef,
    commitModel,
    templates,
    templatesRef,
    commitTemplates,
    partTemplates,
    partTemplatesRef,
    commitPartTemplates,
    settings,
    updateSettings,
    loadingMessage,
    setLoadingMessage,
    saveMessage,
    setSaveMessage,
    saveDesign,
  } = useEditorStorage({
    storage,
    storageKeyPrefix,
    fetchFn,
    verifyEndpoint,
    apiHint,
    scheduleErrorFor,
  });
  const {
    playback,
    setPlayback,
    runSource,
    setRunSource,
    runFeedback,
    setRunFeedback,
    handleModeChange,
  } = useRunFlow({
    fetchFn,
    runEndpoint,
    verifyEndpoint,
    apiHint,
    modelRef,
    settings,
    scheduleErrorFor,
    setState,
    setPendingSourceId,
    setMovingBlockId,
    setLoadingMessage,
    setSaveMessage,
  });
  usePlaybackTimer(playback, setPlayback);
  const {
    pushUndo,
    clearUndo,
    undoLast,
    redoLast,
    canUndo,
    canRedo,
  } = useUndo();

  const [createdPart, setCreatedPart] = useState<PartTemplate | null>(null);
  const [paletteTab, setPaletteTab] = useState<"blocks" | "parts">("blocks");
  const [newPartDialogOpen, setNewPartDialogOpen] = useState(false);
  const newPartTargetBlockId = useRef<string | null>(null);
  const copiedBlock = useRef<SimulationBlock | null>(null);
  const [sampleLoadPending, setSampleLoadPending] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [placementTemplateId, setPlacementTemplateId] = useState<string | null>(
    null,
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState("");
  const [newTemplateType, setNewTemplateType] = useState<BlockType>("assembler");
  const [addTemplateError, setAddTemplateError] = useState("");
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [renamingTemplate, setRenamingTemplate] = useState<{
    kind: "part" | "block";
    id: string;
    name: string;
  } | null>(null);
  const [pendingTemplateDelete, setPendingTemplateDelete] = useState<{
    kind: "part" | "block";
    id: string;
  } | null>(null);
  const addTemplateDialogRef = useRef<HTMLDialogElement>(null);
  const settingsDialogRef = useRef<HTMLDialogElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const nextBlockId = useRef(1);
  const nextWireId = useRef(1);
  const inspectedBlockId = movingBlockId ?? hoveredBlockId ?? selectedBlockId;
  const inspectedBlockIndex = model.blocks.findIndex(
    (block) => block.id === inspectedBlockId,
  );
  const inspectedBlock = model.blocks[inspectedBlockIndex];
  const inspectedWire =
    movingBlockId || hoveredBlockId
      ? undefined
      : model.wires.find((wire) => wire.id === selectedWireId);
  const playbackSnapshot =
    state === SimulationState.Running && playback
      ? getSnapshotAtDay(playback.events, playback.currentTime)
      : undefined;
  const inspectedDailyState =
    inspectedBlock && playbackSnapshot
      ? deriveDailyStateForBlock(playbackSnapshot, inspectedBlock)
      : null;
  // Buffer capacities for the stacks chart capacity lines, keyed by
  // `${buffer}|${item}` from model buffer parts. Both block id and block
  // name are registered because snapshot buffer names are block names or
  // compiled ids ("<block>/buffer") — sim-view's resolver additionally
  // falls back to item-only matching.
  const bufferCapacities = (() => {
    const capacities = new Map<string, number>();
    for (const block of model.blocks) {
      for (const part of block.config.parts) {
        if (part.type === "buffer") {
          capacities.set(`${block.id}|${part.item}`, part.capacity);
          capacities.set(`${block.config.name}|${part.item}`, part.capacity);
        }
      }
    }
    return capacities;
  })();

  const wireFromBlock = inspectedWire
    ? model.blocks.find((block) => block.id === inspectedWire.from)
    : undefined;
  const wireToBlock = inspectedWire
    ? model.blocks.find((block) => block.id === inspectedWire.to)
    : undefined;
  const connectedConnections: InspectedConnection[] = inspectedBlock
    ? model.wires
        .filter(
          (wire) =>
            wire.from === inspectedBlock.id || wire.to === inspectedBlock.id,
        )
        .map((wire) => {
          const connectedBlockId =
            wire.from === inspectedBlock.id ? wire.to : wire.from;
          const fromBlock = model.blocks.find(
            (block) => block.id === wire.from,
          );
          const toBlock = model.blocks.find((block) => block.id === wire.to);
          const connectedBlock = model.blocks.find(
            (block) => block.id === connectedBlockId,
          );
          if (!fromBlock || !toBlock || !connectedBlock) {
            return undefined;
          }
          return {
            wireId: wire.id,
            connectedBlockId,
            connectedBlockName: connectedBlock.config.name,
            fromName: fromBlock.config.name,
            toName: toBlock.config.name,
          };
        })
        .filter(
          (connection): connection is InspectedConnection =>
            connection !== undefined,
        )
    : [];

  function commitSchedule(schedule: SimulationSchedule) {
    const current = modelRef.current;
    const next = { ...current, schedule };
    if (next === current) {
      return;
    }
    pushUndo(current);
    commitModel(next);
  }

  function updateSchedule(updates: Partial<SimulationSchedule>) {
    const current: SimulationSchedule = modelRef.current.schedule ?? {
      horizonDays: 365,
      warmupDays: 0,
      seed: 1,
      orders: [],
      calendars: [],
    };
    commitSchedule({ ...current, ...updates });
  }

  function handleCalendarChange(
    blockId: string,
    calendar: ScheduleCalendar | null,
  ) {
    const current: SimulationSchedule = modelRef.current.schedule ?? {
      orders: [],
      calendars: [],
    };
    const withoutBlock = current.calendars.filter(
      (entry) => entry.blockId !== blockId,
    );
    commitSchedule({
      ...current,
      calendars: calendar ? [...withoutBlock, calendar] : withoutBlock,
    });
  }

  function optionalScheduleNumber(raw: string): number | undefined {
    return raw === "" ? undefined : Number(raw);
  }

  function updateScheduleOrder(index: number, patch: Partial<ScheduleOrder>) {
    const orders = (modelRef.current.schedule?.orders ?? []).map(
      (order, orderIndex) =>
        orderIndex === index ? { ...order, ...patch } : order,
    );
    updateSchedule({ orders });
  }

  function addScheduleOrder() {
    const orders = modelRef.current.schedule?.orders ?? [];
    let suffix = orders.length + 1;
    let id = `order-${suffix}`;
    while (orders.some((order) => order.id === id)) {
      suffix += 1;
      id = `order-${suffix}`;
    }
    updateSchedule({
      orders: [...orders, { id, item: "", quantity: 1, releaseDay: 0 }],
    });
  }

  function removeScheduleOrder(index: number) {
    const orders = (modelRef.current.schedule?.orders ?? []).filter(
      (_order, orderIndex) => orderIndex !== index,
    );
    updateSchedule({ orders });
  }

  function handleExportSchematic() {
    const schematic = createSchematic(modelRef.current);
    const blob = new Blob([JSON.stringify(schematic, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "factory-schematic.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setSaveMessage("Exported factory-schematic.json.");
  }

  async function handleImportFile(file: File) {
    try {
      const text = await file.text();
      const value: unknown = JSON.parse(text);
      const stored = parseEditorStorage(
        typeof value === "string" ? value : JSON.stringify(value),
      );
      if (stored) {
        commitModel(stored.model);
        commitTemplates(stored.templates);
        commitPartTemplates(stored.parts);
      } else {
        const imported = parseSchematicModel(value);
        if (!imported) {
          throw new Error("not a valid factory schematic or editor export");
        }
        commitModel(imported);
      }
      clearUndo();
      setPlayback(null);
      setRunSource(null);
      setRunFeedback(null);
      setSelectedBlockId(null);
      setHoveredBlockId(null);
      setSelectedWireId(null);
      setPendingSourceId(null);
      setMovingBlockId(null);
      setPlacementTemplateId(null);
      setSaveMessage("Imported schematic from file.");
    } catch {
      setSaveMessage(
        "Import failed: file is not a valid factory-schematic.json.",
      );
    } finally {
      if (importInputRef.current) {
        importInputRef.current.value = "";
      }
    }
  }

  function isTextEntry(target: EventTarget | null) {
    return (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.closest("input, textarea, select, [role='textbox'], dialog"))
    );
  }

  useEffect(() => {
    function handleEditorShortcuts(event: KeyboardEvent) {
      if (event.key === "Escape" && !isTextEntry(event.target)) {
        if (fullscreen) {
          setFullscreen(false);
          return;
        }
        setPendingSourceId(null);
        setPlacementTemplateId(null);
        setConfirmClear(false);
        return;
      }
      if (isTextEntry(event.target)) {
        return;
      }
      if (state !== SimulationState.Edit) {
        return;
      }

      const modifierPressed = event.ctrlKey || event.metaKey;
      if (
        modifierPressed &&
        !event.shiftKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault();
        void saveDesign();
        return;
      }
      if (modifierPressed && event.key.toLowerCase() === "c" && inspectedBlock) {
        event.preventDefault();
        copiedBlock.current = {
          ...inspectedBlock,
          config: {
            ...inspectedBlock.config,
            parts: [...inspectedBlock.config.parts],
          },
        };
        setSaveMessage(`${inspectedBlock.config.name} copied. Press Ctrl+V to place it.`);
        return;
      }
      if (modifierPressed && event.key.toLowerCase() === "v") {
        const source = copiedBlock.current;
        if (!source) {
          return;
        }
        event.preventDefault();
        const position = findPastePosition(modelRef.current, source);
        if (!position) {
          setSaveMessage("No empty grid cell is available for this block.");
          return;
        }
        const id = createBlockId(modelRef.current);
        const prior = modelRef.current;
        const placed = tryPlaceBlock(prior, id, position, source.config);
        if (!placed.ok) {
          setSaveMessage(placed.reason);
          return;
        }
        pushUndo(prior);
        commitModel(placed.value);
        setSelectedBlockId(id);
        setSelectedWireId(null);
        setSaveMessage(`${source.config.name} pasted onto the grid.`);
        return;
      }

      if (
        modifierPressed &&
        event.key.toLowerCase() === "z" &&
        !event.shiftKey
      ) {
        const nextModel = undoLast(modelRef.current);
        if (!nextModel) {
          return;
        }
        event.preventDefault();
        commitModel(nextModel);
        reconcileSelection(nextModel);
        return;
      }
      if (
        modifierPressed &&
        (event.key.toLowerCase() === "y" ||
          (event.shiftKey && event.key.toLowerCase() === "z"))
      ) {
        const nextModel = redoLast(modelRef.current);
        if (!nextModel) {
          return;
        }
        event.preventDefault();
        commitModel(nextModel);
        reconcileSelection(nextModel);
      }
    }

    window.addEventListener("keydown", handleEditorShortcuts);
    return () => window.removeEventListener("keydown", handleEditorShortcuts);
  }, [inspectedBlock, settings, state, fullscreen, canUndo, canRedo]);

  function reconcileSelection(next: SimulationModel) {
    const blockIds = new Set(next.blocks.map((block) => block.id));
    const wireIds = new Set(next.wires.map((wire) => wire.id));
    setSelectedBlockId((current) =>
      current && blockIds.has(current) ? current : null,
    );
    setHoveredBlockId((current) =>
      current && blockIds.has(current) ? current : null,
    );
    setMovingBlockId((current) =>
      current && blockIds.has(current) ? current : null,
    );
    setPendingSourceId((current) =>
      current && blockIds.has(current) ? current : null,
    );
    setSelectedWireId((current) =>
      current && wireIds.has(current) ? current : null,
    );
  }

  function handleUndo() {
    const nextModel = undoLast(modelRef.current);
    if (!nextModel) {
      return;
    }
    commitModel(nextModel);
    reconcileSelection(nextModel);
  }

  function handleRedo() {
    const nextModel = redoLast(modelRef.current);
    if (!nextModel) {
      return;
    }
    commitModel(nextModel);
    reconcileSelection(nextModel);
  }

  function handlePlace(position: GridPosition) {
    const template = templates.find(
      (candidate) => candidate.id === placementTemplateId,
    );
    const defaultType = placementTemplateId?.startsWith("default:")
      ? placementTemplateId.slice("default:".length)
      : undefined;
    const config =
      template?.config ??
      (defaultType && isBlockType(defaultType)
        ? createBlockConfigForType(
            `${defaultType[0].toUpperCase()}${defaultType.slice(1)} ${modelRef.current.blocks.length + 1}`,
            defaultType,
          )
        : undefined);
    const id = createBlockId(modelRef.current);
    const prior = modelRef.current;
    const placed = tryPlaceBlock(prior, id, position, config);
    if (!placed.ok) {
      setSaveMessage(placed.reason);
      return;
    }
    pushUndo(prior);
    commitModel(placed.value);
    setSelectedBlockId(id);
    if (template || config) {
      setSaveMessage(`${config?.name} placed. Choose another palette block or press Esc.`);
    }
  }

  function createBlockId(current: typeof model) {
    const existing = new Set(current.blocks.map((block) => block.id));
    let id = "";
    do {
      id = `block-${nextBlockId.current++}`;
    } while (existing.has(id));
    return id;
  }

  function handleCopyBlock(block = inspectedBlock) {
    if (!block) {
      return;
    }
    copiedBlock.current = {
      ...block,
      config: { ...block.config, parts: [...block.config.parts] },
    };
    setSaveMessage(`${block.config.name} copied. Press Ctrl+V to place it.`);
  }

  async function handleSaveTemplate() {
    if (!inspectedBlock) {
      return;
    }
    const template: BlockTemplate = {
      id: `template-${Date.now()}-${templatesRef.current.length + 1}`,
      config: {
        ...inspectedBlock.config,
        parts: [...inspectedBlock.config.parts],
      },
    };
    commitTemplates([...templatesRef.current, template]);
    if (await saveDesign()) {
      setSaveMessage(
        `Saved "${template.config.name}" to browser storage and block configurations.`,
      );
    }
  }

  function openAddTemplate() {
    setNewTemplateName("");
    setNewTemplateType("assembler");
    setAddTemplateError("");
    addTemplateDialogRef.current?.showModal();
  }

  function openNewPartDialog(targetBlockId: string | null = null) {
    newPartTargetBlockId.current = targetBlockId;
    setNewPartDialogOpen(true);
  }

  async function saveNewPart(name: string, part: FactoryPart) {
    if (
      partTemplatesRef.current.some(
        (template) =>
          template.name.trim().toLocaleLowerCase() ===
          name.trim().toLocaleLowerCase(),
      )
    ) {
      setSaveMessage(`A saved part named "${name}" already exists.`);
      return;
    }

    const template: PartTemplate = {
      id: `part-${Date.now()}-${partTemplatesRef.current.length + 1}`,
      name,
      part,
    };
    commitPartTemplates([...partTemplatesRef.current, template]);
    setCreatedPart(template);

    const targetBlockId = newPartTargetBlockId.current;
    if (targetBlockId) {
      const currentBlock = modelRef.current.blocks.find(
        (block) => block.id === targetBlockId,
      );
      if (currentBlock) {
        const updatedParts = [
          ...currentBlock.config.parts.filter(
            (existing) => existing.type !== part.type,
          ),
          part,
        ];
        const currentModel = modelRef.current;
        const nextModel = updateBlockConfig(currentModel, targetBlockId, {
          parts: updatedParts,
        });
        if (nextModel !== currentModel) {
          pushUndo(currentModel);
          commitModel(nextModel);
        }
      }
    } else {
      setPaletteTab("parts");
    }
    newPartTargetBlockId.current = null;
    setNewPartDialogOpen(false);
    if (await saveDesign()) {
      setSaveMessage(
        `Saved "${name}" to the part palette${targetBlockId ? " and selected it for the block" : ""}.`,
      );
    }
  }

  async function addTemplate() {
    const name = newTemplateName.trim();
    if (!name) {
      setAddTemplateError("Enter a name for this block type.");
      return;
    }
    if (
      templatesRef.current.some(
        (template) =>
          template.config.name.trim().toLocaleLowerCase() ===
          name.toLocaleLowerCase(),
      )
    ) {
      setAddTemplateError("A saved block type already uses that name.");
      return;
    }

    const template: BlockTemplate = {
      id: `template-${Date.now()}-${templatesRef.current.length + 1}`,
      config: createBlockConfigForType(name, newTemplateType),
    };
    commitTemplates([...templatesRef.current, template]);
    setPlacementTemplateId(template.id);
    addTemplateDialogRef.current?.close();
    if (await saveDesign()) {
      setSaveMessage(`Added "${name}" to the block palette.`);
    }
  }

  function handleMoveBlock(blockId: string, position: GridPosition) {
    const current = modelRef.current;
    const result = tryMoveBlock(current, blockId, position);
    if (!result.ok) {
      setSaveMessage(result.reason);
      return;
    }
    if (result.value !== current) {
      pushUndo(current);
      commitModel(result.value);
    }
    setMovingBlockId((current) => (current === blockId ? null : current));
    setHoveredBlockId(null);
    setSelectedBlockId(blockId);
  }

  function handleDeleteBlock() {
    if (!inspectedBlock) {
      return;
    }
    handleDeleteBlockById(inspectedBlock.id);
  }

  function handleDeleteBlockById(blockId: string) {
    const current = modelRef.current;
    const block = current.blocks.find(
      (candidate) => candidate.id === blockId,
    );
    if (!block) {
      return;
    }

    const nextModel = deleteBlock(current, blockId);
    if (nextModel === current) {
      return;
    }
    pushUndo(current);
    commitModel(nextModel);
    setSelectedBlockId((currentId) => (currentId === blockId ? null : currentId));
    setHoveredBlockId((currentId) => (currentId === blockId ? null : currentId));
    setMovingBlockId((currentId) => (currentId === blockId ? null : currentId));
    setPendingSourceId((currentId) => (currentId === blockId ? null : currentId));
    setSelectedWireId(null);
    setSaveMessage(`Deleted ${block.config.name}. Press Ctrl+Z to undo.`);
  }

  function handleWireBlock(blockId: string) {
    if (!pendingSourceId) {
      setPendingSourceId(blockId);
      return;
    }

    if (pendingSourceId === blockId) {
      setPendingSourceId(null);
      setSaveMessage("Connection cancelled: a block cannot connect to itself.");
      return;
    }

    const wireId = `wire-${nextWireId.current++}`;
    const current = modelRef.current;
    const result = tryConnectBlocks(current, wireId, pendingSourceId, blockId);
    setPendingSourceId(null);
    if (!result.ok) {
      setSaveMessage(result.reason);
      return;
    }
    if (result.value !== current) {
      pushUndo(current);
      commitModel(result.value);
      setSaveMessage("Connection created. Press Ctrl+Z to undo.");
    }
  }

  function handleDragConnect(fromId: string, targetId: string | null) {
    if (targetId === null) {
      setSaveMessage(
        "Connection cancelled: drop the handle on another block to connect.",
      );
      return;
    }
    if (fromId === targetId) {
      setSaveMessage("Connection cancelled: a block cannot connect to itself.");
      return;
    }
    const wireId = `wire-${nextWireId.current++}`;
    const current = modelRef.current;
    const result = tryConnectBlocks(current, wireId, fromId, targetId);
    if (!result.ok) {
      setSaveMessage(result.reason);
      return;
    }
    if (result.value !== current) {
      pushUndo(current);
      commitModel(result.value);
      setSaveMessage("Connection created. Press Ctrl+Z to undo.");
    }
  }

  function clearInspectorHover() {
    setHoveredBlockId(null);
  }

  function closeInspector() {
    setHoveredBlockId(null);
    setSelectedBlockId(null);
    setSelectedWireId(null);
  }

  function loadDemoFactory() {
    commitModel(createDemoSimulationModel());
    clearUndo();
    setPlayback(null);
    setRunSource(null);
    setRunFeedback(null);
    setSelectedBlockId(null);
    setHoveredBlockId(null);
    setSelectedWireId(null);
    setPendingSourceId(null);
    setMovingBlockId(null);
    setPlacementTemplateId(null);
    setSampleLoadPending(false);
  }

  function requestLoadSample() {
    if (settings.confirmBeforeLoadSample) {
      setSampleLoadPending(true);
      return;
    }
    loadDemoFactory();
  }

  function clearGrid() {
    const current = modelRef.current;
    pushUndo(current);
    commitModel(createSimulationModel());
    setPlayback(null);
    setRunSource(null);
    setRunFeedback(null);
    setSelectedBlockId(null);
    setHoveredBlockId(null);
    setSelectedWireId(null);
    setPendingSourceId(null);
    setMovingBlockId(null);
    setPlacementTemplateId(null);
    setConfirmClear(false);
    setSaveMessage(
      "Grid cleared. Press Ctrl+Z to undo; save to keep the empty design after restart.",
    );
  }

  function handlePartsChange(blockId: string, parts: FactoryPart[]) {
    const current = modelRef.current;
    const next = updateBlockConfig(current, blockId, { parts });
    if (next !== current) {
      pushUndo(current);
      commitModel(next);
    }
  }

  function handleBlockConfigChange(
    blockId: string,
    updates: Partial<SimulationBlock["config"]>,
  ) {
    const current = modelRef.current;
    const next = updateBlockConfig(current, blockId, updates);
    if (next !== current) {
      pushUndo(current);
      commitModel(next);
    }
  }

  function handleRenameBlock(oldId: string, nextId: string): string | null {
    const current = modelRef.current;
    const result = renameBlock(current, oldId, nextId);
    if (!result.ok) {
      return result.reason;
    }
    if (result.value === current) {
      return null;
    }
    pushUndo(current);
    commitModel(result.value);
    setSelectedBlockId((id) => (id === oldId ? nextId : id));
    setHoveredBlockId((id) => (id === oldId ? nextId : id));
    setMovingBlockId((id) => (id === oldId ? nextId : id));
    setPendingSourceId((id) => (id === oldId ? nextId : id));
    setSaveMessage(
      `Renamed block "${oldId}" to "${nextId}"; wires and calendars updated.`,
    );
    return null;
  }

  function handlePositionChange(
    blockId: string,
    position: GridPosition,
  ): string | null {
    const current = modelRef.current;
    const result = tryMoveBlock(current, blockId, position);
    if (!result.ok) {
      return result.reason;
    }
    if (result.value !== current) {
      pushUndo(current);
      commitModel(result.value);
    }
    return null;
  }

  function handlePartApply(
    blockId: string,
    part: FactoryPart,
  ): string | null {
    const current = modelRef.current;
    const result = upsertBlockPart(current, blockId, part);
    if (!result.ok) {
      return result.reason;
    }
    if (result.value !== current) {
      pushUndo(current);
      commitModel(result.value);
    }
    return null;
  }

  function handlePartRemove(blockId: string, type: FactoryPartType) {
    const current = modelRef.current;
    const next = removeBlockPart(current, blockId, type);
    if (next !== current) {
      pushUndo(current);
      commitModel(next);
      setSaveMessage(`Removed ${type} part from the block.`);
    }
  }

  function handleKindChange(
    blockId: string,
    kind: BlockType | "custom",
  ): string | null {
    const current = modelRef.current;
    const result = switchBlockKind(current, blockId, kind);
    if (!result.ok) {
      return result.reason;
    }
    if (result.value !== current) {
      pushUndo(current);
      commitModel(result.value);
      if (kind !== "custom") {
        const targetPartType =
          kind === "assembler"
            ? "processor"
            : kind === "destination"
              ? "sink"
              : kind;
        const block = result.value.blocks.find((b) => b.id === blockId);
        const kept = block?.config.parts.filter(
          (part) => part.type !== targetPartType,
        );
        if (kept && kept.length > 0) {
          setSaveMessage(
            `Switched machine type; kept ${kept
              .map((part) => part.type)
              .join(", ")} part(s) for manual review.`,
          );
        }
      }
    }
    return null;
  }

  function handleApplyPartTemplate(template: PartTemplate) {
    if (!inspectedBlock) {
      setSaveMessage("Select a block before applying a saved part.");
      return;
    }
    const current = modelRef.current;
    const result = upsertBlockPart(current, inspectedBlock.id, template.part);
    if (!result.ok) {
      setSaveMessage(result.reason);
      return;
    }
    if (result.value === current) {
      setSaveMessage(
        `"${template.name}" matches the block's ${template.part.type} part already.`,
      );
      return;
    }
    pushUndo(current);
    commitModel(result.value);
    setSaveMessage(
      `Applied "${template.name}" to ${inspectedBlock.config.name}.`,
    );
  }

  async function commitRenameTemplate(
    kind: "part" | "block",
    id: string,
    name: string,
  ) {
    if (kind === "part") {
      const result = renamePartTemplate(partTemplatesRef.current, id, name);
      if (!result.ok) {
        setTemplateError(result.reason);
        return;
      }
      commitPartTemplates(result.value);
    } else {
      const result = renameBlockTemplate(templatesRef.current, id, name);
      if (!result.ok) {
        setTemplateError(result.reason);
        return;
      }
      commitTemplates(result.value);
    }
    setRenamingTemplate(null);
    setTemplateError(null);
    if (await saveDesign()) {
      setSaveMessage("Renamed the saved template.");
    }
  }

  async function confirmDeleteTemplate() {
    if (!pendingTemplateDelete) {
      return;
    }
    const { kind, id } = pendingTemplateDelete;
    setPendingTemplateDelete(null);
    if (kind === "part") {
      const template = partTemplatesRef.current.find((entry) => entry.id === id);
      if (!template) {
        return;
      }
      commitPartTemplates(deletePartTemplate(partTemplatesRef.current, id));
      if (createdPart?.id === id) {
        setCreatedPart(null);
      }
      setSaveMessage(
        `Deleted saved part "${template.name}"; assigned block copies are unaffected.`,
      );
    } else {
      const template = templatesRef.current.find((entry) => entry.id === id);
      if (!template) {
        return;
      }
      commitTemplates(deleteBlockTemplate(templatesRef.current, id));
      if (placementTemplateId === id) {
        setPlacementTemplateId(null);
      }
      setSaveMessage(
        `Deleted block type "${template.config.name}"; placed blocks are unaffected.`,
      );
    }
    if (await saveDesign()) {
      setSaveMessage("Template deletion saved on this device.");
    }
  }

  function handleSelectBlock(blockId: string) {
    setSelectedWireId(null);
    setSelectedBlockId(blockId);
  }

  function handleSelectWire(wireId: string) {
    setHoveredBlockId(null);
    setSelectedBlockId(null);
    setMovingBlockId(null);
    setPendingSourceId(null);
    setSelectedWireId(wireId);
  }

  function handleReverseWire() {
    if (!inspectedWire) {
      return;
    }

    const current = modelRef.current;
    const nextModel = reverseWire(current, inspectedWire.id);
    if (nextModel !== current) {
      pushUndo(current);
      commitModel(nextModel);
    }
  }

  function handleDeleteWire() {
    if (!inspectedWire) {
      return;
    }

    const current = modelRef.current;
    const nextModel = deleteWire(current, inspectedWire.id);
    if (nextModel !== current) {
      pushUndo(current);
      commitModel(nextModel);
      setSelectedWireId(null);
    }
  }

  function handleWireDelayChange(delayTicks: number) {
    if (!inspectedWire) {
      return;
    }

    const current = modelRef.current;
    const nextModel = updateWireDelay(current, inspectedWire.id, delayTicks);
    if (nextModel !== current) {
      pushUndo(current);
      commitModel(nextModel);
    }
  }

  const scheduleDraft: SimulationSchedule = model.schedule ?? {
    horizonDays: 365,
    warmupDays: 0,
    seed: 1,
    orders: [],
    calendars: [],
  };
  const scheduleSettingsError = scheduleErrorFor(model);

  return (
    <SimulationFrame
      state={state}
      ariaBusy={loadingMessage !== null}
      darkMode={settings.darkMode}
    >
      <div
        onMouseLeave={clearInspectorHover}
        className={
          fullscreen
            ? "absolute inset-0 flex min-h-0 items-center justify-center"
            : "absolute left-1/2 top-14 bottom-36 flex w-[min(1104px,calc(100%-2rem))] -translate-x-1/2 min-h-0 items-center justify-center gap-4"
        }
      >
        <SimulationGrid
          model={model}
          state={state}
          playbackEvents={
            state === SimulationState.Running ? (playback?.events ?? []) : []
          }
          playbackTime={
            state === SimulationState.Running ? (playback?.currentTime ?? 0) : 0
          }
          pendingSourceId={pendingSourceId}
          movingBlockId={movingBlockId}
          activeBlockId={inspectedBlock?.id ?? null}
          activeWireId={selectedWireId}
          expandToFill={fullscreen}
          onToggleFullscreen={() => setFullscreen((value) => !value)}
          onPlace={handlePlace}
          onMoveBlock={handleMoveBlock}
          onWireBlock={handleWireBlock}
          onDragConnect={handleDragConnect}
          onDeleteBlock={handleDeleteBlockById}
          onSelectBlock={handleSelectBlock}
          onSelectWire={handleSelectWire}
          onHoverBlock={setHoveredBlockId}
          onCancelWire={() => setPendingSourceId(null)}
        />
        <div
          className={
            fullscreen
              ? "absolute bottom-4 right-4 top-4 z-20 overflow-y-auto [&>aside]:max-h-none [&>aside]:w-80"
              : "contents"
          }
        >
        {inspectedWire && wireFromBlock && wireToBlock ? (
          <ConnectionInspector
            fromBlock={wireFromBlock}
            toBlock={wireToBlock}
            delayTicks={inspectedWire.delayTicks}
            editable={state === SimulationState.Edit}
            onDelayChange={handleWireDelayChange}
            onClose={closeInspector}
            onDelete={handleDeleteWire}
            onReverse={handleReverseWire}
            onSelectBlock={handleSelectBlock}
          />
        ) : (
          <BlockInspector
            block={inspectedBlock ?? null}
            blockNumber={inspectedBlock ? inspectedBlockIndex + 1 : null}
            totalBlocks={model.blocks.length}
            connectedConnections={connectedConnections}
            dailyState={inspectedDailyState}
            editable={state === SimulationState.Edit}
            moveMode={Boolean(
              inspectedBlock && movingBlockId === inspectedBlock.id,
            )}
            onChange={
              inspectedBlock
                ? (updates) =>
                    handleBlockConfigChange(inspectedBlock.id, updates)
                : undefined
            }
            onRenameBlock={
              inspectedBlock
                ? (nextId) => handleRenameBlock(inspectedBlock.id, nextId)
                : undefined
            }
            onPositionChange={
              inspectedBlock
                ? (position) =>
                    handlePositionChange(inspectedBlock.id, position)
                : undefined
            }
            onPartApply={
              inspectedBlock
                ? (part) => handlePartApply(inspectedBlock.id, part)
                : undefined
            }
            onPartRemove={
              inspectedBlock
                ? (type) => handlePartRemove(inspectedBlock.id, type)
                : undefined
            }
            onKindChange={
              inspectedBlock
                ? (kind) => handleKindChange(inspectedBlock.id, kind)
                : undefined
            }
            onClose={closeInspector}
            onDelete={handleDeleteBlock}
            onSelectBlock={handleSelectBlock}
            onSelectWire={handleSelectWire}
            onMoveModeChange={(enabled) => {
              if (!inspectedBlock) {
                return;
              }
              setMovingBlockId(enabled ? inspectedBlock.id : null);
              setPendingSourceId(null);
            }}
            onCopy={() => handleCopyBlock(inspectedBlock)}
            onSaveTemplate={handleSaveTemplate}
            calendar={
              inspectedBlock
                ? (model.schedule?.calendars.find(
                    (entry) => entry.blockId === inspectedBlock.id,
                  ) ?? null)
                : null
            }
            onCalendarChange={
              inspectedBlock
                ? (calendar) =>
                    handleCalendarChange(inspectedBlock.id, calendar)
                : undefined
            }
          />
        )}
        </div>
      </div>
      {state === SimulationState.Running ? (
        playback ? (
          <SimulationRunBar
            playback={playback}
            source={runSource}
            capacities={bufferCapacities}
            onPlaybackToggle={() =>
              setPlayback((current) =>
                current
                  ? setPlaybackPlaying(current, !current.isPlaying)
                  : current,
              )
            }
            onPlaybackSeek={(time) =>
              setPlayback((current) =>
                current ? seekPlayback(current, time) : current,
              )
            }
            onPlaybackRestart={() =>
              setPlayback((current) =>
                current
                  ? seekPlayback(current, getPlaybackStartTime(current))
                  : current,
              )
            }
            onPlaybackSpeedChange={(speed) =>
              setPlayback((current) =>
                current ? setPlaybackSpeed(current, speed) : current,
              )
            }
          />
        ) : runFeedback ? (
          <div
            role={runFeedback.status === "error" ? "alert" : "status"}
            aria-live={runFeedback.status === "error" ? "assertive" : "polite"}
            className={`absolute bottom-4 left-1/2 flex h-28 w-[min(1104px,calc(100%-2rem))] -translate-x-1/2 items-center gap-3 overflow-y-auto rounded-xl border px-4 py-3 text-xs shadow-sm ${
              runFeedback.status === "error"
                ? "border-red-200 bg-red-50 text-red-800"
                : "border-neutral-200 bg-white/95 text-neutral-600"
            }`}
          >
            <p className="font-semibold">
              {runFeedback.status === "error" ? "Run failed" : "Running simulation"}
            </p>
            <p className="whitespace-pre-wrap break-words">
              {runFeedback.message}
            </p>
          </div>
        ) : (
          <div className="absolute bottom-4 left-1/2 flex h-28 w-[min(1104px,calc(100%-2rem))] -translate-x-1/2 items-center justify-center gap-2 rounded-xl border border-dashed border-neutral-300 bg-white px-4 text-center shadow-sm">
            <p className="text-xs text-neutral-500">
              Run the simulation to enable playback, seeking, and the
              event timeline.
            </p>
          </div>
        )
      ) : state === SimulationState.Edit ? (
      <section
        aria-label="Configuration blocks"
        className="absolute bottom-4 left-1/2 flex h-28 w-[min(1104px,calc(100%-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-neutral-300 bg-white/95 shadow-sm"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-neutral-200 px-4">
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-pressed={paletteTab === "blocks"}
              onClick={() => setPaletteTab("blocks")}
              className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                paletteTab === "blocks"
                  ? "bg-neutral-100 text-neutral-900"
                  : "text-neutral-500 hover:bg-neutral-50"
              }`}
            >
              Block palette
            </button>
            <button
              type="button"
              aria-pressed={paletteTab === "parts"}
              onClick={() => setPaletteTab("parts")}
              className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                paletteTab === "parts"
                  ? "bg-neutral-100 text-neutral-900"
                  : "text-neutral-500 hover:bg-neutral-50"
              }`}
            >
              Parts ({partTemplates.length})
            </button>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            {saveMessage && (
              <span role="status" className="min-w-0 max-w-40 truncate text-xs text-neutral-500">
                {saveMessage}
              </span>
            )}
            <button
              type="button"
              disabled={state !== SimulationState.Edit}
              onClick={() =>
                paletteTab === "blocks"
                  ? openAddTemplate()
                  : openNewPartDialog()
              }
              className="shrink-0 whitespace-nowrap rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus aria-hidden="true" className="mr-1 inline" size={13} />
              {paletteTab === "blocks" ? "Add block type" : "Add part"}
            </button>
            {paletteTab === "blocks" && (
              <PartEditor
                blocks={model.blocks}
                partTemplates={partTemplates}
                createdPart={createdPart}
                editable={state === SimulationState.Edit}
                inspectedBlockId={inspectedBlock?.id ?? null}
                onSave={handlePartsChange}
                onCreatePart={openNewPartDialog}
              />
            )}
          </div>
        </div>
        <div className="flex min-h-0 flex-1 items-center gap-2 overflow-x-auto px-4">
          {paletteTab === "blocks" &&
            (["source", "assembler", "buffer", "destination"] as const).map(
            (type) => {
              const label = {
                source: "Source",
                assembler: "Assembler",
                buffer: "Buffer",
                destination: "Destination",
              }[type];
              return (
                <button
                  key={type}
                  type="button"
                  disabled={state !== SimulationState.Edit}
                  aria-pressed={placementTemplateId === `default:${type}`}
                  onClick={() =>
                    setPlacementTemplateId((current) =>
                      current === `default:${type}`
                        ? null
                        : `default:${type}`,
                    )
                  }
                  style={{
                    borderColor: BLOCK_TYPE_COLORS[type].border,
                    backgroundColor: BLOCK_TYPE_COLORS[type].background,
                    color: BLOCK_TYPE_COLORS[type].foreground,
                  }}
                  className={`shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold transition-shadow hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-50 ${
                    placementTemplateId === `default:${type}`
                      ? "ring-2 ring-indigo-500 ring-offset-1"
                      : ""
                  }`}
                >
                  + {label}
                </button>
              );
            },
          )}
          {paletteTab === "blocks" && templates.map((template) => {
            const type = getBlockType(template.config);
            const renaming =
              renamingTemplate?.kind === "block" &&
              renamingTemplate.id === template.id;
            return (
              <div
                key={template.id}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-[var(--sim-panel-border)] bg-[var(--sim-panel-bg)] px-1.5 py-1"
              >
                {renaming ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void commitRenameTemplate(
                        "block",
                        template.id,
                        renamingTemplate.name,
                      );
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      aria-label={`Rename block type ${template.config.name}`}
                      value={renamingTemplate.name}
                      onChange={(event) =>
                        setRenamingTemplate({
                          kind: "block",
                          id: template.id,
                          name: event.currentTarget.value,
                        })
                      }
                      className="h-7 w-32 rounded-md border border-[var(--sim-panel-border)] px-1.5 text-xs text-[var(--sim-text-primary)]"
                    />
                    <button
                      type="submit"
                      className="rounded px-1.5 py-1 text-[10px] font-semibold text-[var(--sim-accent-text)] hover:bg-[var(--sim-surface-hover)]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingTemplate(null);
                        setTemplateError(null);
                      }}
                      className="rounded px-1.5 py-1 text-[10px] text-[var(--sim-text-muted)] hover:bg-[var(--sim-surface-hover)]"
                    >
                      Cancel
                    </button>
                    {templateError && (
                      <span
                        role="alert"
                        className="max-w-40 truncate text-[10px] text-[var(--sim-status-error-text)]"
                      >
                        {templateError}
                      </span>
                    )}
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={state !== SimulationState.Edit}
                      aria-pressed={placementTemplateId === template.id}
                      onClick={() =>
                        setPlacementTemplateId((current) =>
                          current === template.id ? null : template.id,
                        )
                      }
                      style={{
                        borderColor: BLOCK_TYPE_COLORS[type].border,
                        backgroundColor: BLOCK_TYPE_COLORS[type].background,
                        color: BLOCK_TYPE_COLORS[type].foreground,
                      }}
                      className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-shadow hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-50 ${
                        placementTemplateId === template.id
                          ? "ring-2 ring-[var(--sim-accent)] ring-offset-1"
                          : ""
                      }`}
                    >
                      + {template.config.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Rename block type ${template.config.name}`}
                      disabled={state !== SimulationState.Edit}
                      onClick={() => {
                        setRenamingTemplate({
                          kind: "block",
                          id: template.id,
                          name: template.config.name,
                        });
                        setTemplateError(null);
                      }}
                      className="rounded p-1 text-[var(--sim-text-muted)] hover:bg-[var(--sim-surface-hover)] disabled:opacity-50"
                    >
                      <Pencil aria-hidden="true" size={12} />
                    </button>
                    {pendingTemplateDelete?.kind === "block" &&
                    pendingTemplateDelete.id === template.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void confirmDeleteTemplate()}
                          className="rounded bg-[var(--sim-status-error-bg)] px-1.5 py-1 text-[10px] font-semibold text-[var(--sim-status-error-text)]"
                        >
                          Delete?
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel block type deletion"
                          onClick={() => setPendingTemplateDelete(null)}
                          className="rounded p-1 text-[var(--sim-text-muted)] hover:bg-[var(--sim-surface-hover)]"
                        >
                          <X aria-hidden="true" size={12} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Delete block type ${template.config.name}`}
                        disabled={state !== SimulationState.Edit}
                        onClick={() =>
                          setPendingTemplateDelete({
                            kind: "block",
                            id: template.id,
                          })
                        }
                        className="rounded p-1 text-[var(--sim-status-error-text)] hover:bg-[var(--sim-status-error-bg)] disabled:opacity-50"
                      >
                        <Trash2 aria-hidden="true" size={12} />
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
          {paletteTab === "blocks" && placementTemplateId && (
            <button
              type="button"
              onClick={() => setPlacementTemplateId(null)}
              className="shrink-0 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
            >
              Cancel (Esc)
            </button>
          )}
          {paletteTab === "parts" && partTemplates.length === 0 && (
            <p className="text-xs text-neutral-500">
              No saved parts yet. Add a part to make it available in block configurations.
            </p>
          )}
          {paletteTab === "parts" &&
            partTemplates.map((template) => {
              const renaming =
                renamingTemplate?.kind === "part" &&
                renamingTemplate.id === template.id;
              return (
                <div
                  key={template.id}
                  className="flex shrink-0 items-center gap-2 rounded-lg border border-[var(--sim-panel-border)] bg-[var(--sim-panel-bg)] px-2 py-1"
                >
                  {renaming ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void commitRenameTemplate(
                          "part",
                          template.id,
                          renamingTemplate.name,
                        );
                      }}
                      className="flex items-center gap-1"
                    >
                      <input
                        autoFocus
                        aria-label={`Rename part template ${template.name}`}
                        value={renamingTemplate.name}
                        onChange={(event) =>
                          setRenamingTemplate({
                            kind: "part",
                            id: template.id,
                            name: event.currentTarget.value,
                          })
                        }
                        className="h-7 w-32 rounded-md border border-[var(--sim-panel-border)] px-1.5 text-xs text-[var(--sim-text-primary)]"
                      />
                      <button
                        type="submit"
                        className="rounded px-1.5 py-1 text-[10px] font-semibold text-[var(--sim-accent-text)] hover:bg-[var(--sim-surface-hover)]"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingTemplate(null);
                          setTemplateError(null);
                        }}
                        className="rounded px-1.5 py-1 text-[10px] text-[var(--sim-text-muted)] hover:bg-[var(--sim-surface-hover)]"
                      >
                        Cancel
                      </button>
                      {templateError && (
                        <span
                          role="alert"
                          className="max-w-40 truncate text-[10px] text-[var(--sim-status-error-text)]"
                        >
                          {templateError}
                        </span>
                      )}
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={
                          state !== SimulationState.Edit || !inspectedBlock
                        }
                        title={
                          inspectedBlock
                            ? `Apply to ${inspectedBlock.config.name} (replaces the ${PART_TYPE_LABELS[template.part.type]} part)`
                            : "Select a block first to apply this part"
                        }
                        onClick={() => handleApplyPartTemplate(template)}
                        className="rounded px-1.5 py-1 text-xs font-semibold text-[var(--sim-text-primary)] hover:bg-[var(--sim-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {template.name}
                      </button>
                      <span className="text-xs text-neutral-500">
                        {PART_TYPE_LABELS[template.part.type]}
                      </span>
                      <button
                        type="button"
                        aria-label={`Rename part template ${template.name}`}
                        disabled={state !== SimulationState.Edit}
                        onClick={() => {
                          setRenamingTemplate({
                            kind: "part",
                            id: template.id,
                            name: template.name,
                          });
                          setTemplateError(null);
                        }}
                        className="rounded p-1 text-[var(--sim-text-muted)] hover:bg-[var(--sim-surface-hover)] disabled:opacity-50"
                      >
                        <Pencil aria-hidden="true" size={12} />
                      </button>
                      {pendingTemplateDelete?.kind === "part" &&
                      pendingTemplateDelete.id === template.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void confirmDeleteTemplate()}
                            className="rounded bg-[var(--sim-status-error-bg)] px-1.5 py-1 text-[10px] font-semibold text-[var(--sim-status-error-text)]"
                          >
                            Delete?
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel part template deletion"
                            onClick={() => setPendingTemplateDelete(null)}
                            className="rounded p-1 text-[var(--sim-text-muted)] hover:bg-[var(--sim-surface-hover)]"
                          >
                            <X aria-hidden="true" size={12} />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete part template ${template.name}`}
                          disabled={state !== SimulationState.Edit}
                          onClick={() =>
                            setPendingTemplateDelete({
                              kind: "part",
                              id: template.id,
                            })
                          }
                          className="rounded p-1 text-[var(--sim-status-error-text)] hover:bg-[var(--sim-status-error-bg)] disabled:opacity-50"
                        >
                          <Trash2 aria-hidden="true" size={12} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          {paletteTab === "blocks" && model.blocks.length > 0 && (
            <span className="ml-auto shrink-0 text-xs text-neutral-400">
              {model.blocks.length} placed
            </span>
          )}
        </div>
      </section>
      ) : null}
      <NewPartDialog
        open={newPartDialogOpen}
        onClose={() => setNewPartDialogOpen(false)}
        onSave={saveNewPart}
      />
      <dialog
        ref={addTemplateDialogRef}
        aria-labelledby="add-block-type-title"
        onClose={() => setAddTemplateError("")}
        className="fixed inset-0 m-auto w-[min(26rem,calc(100%-2rem))] rounded-xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-neutral-950/40"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void addTemplate();
          }}
        >
          <header className="flex items-start justify-between border-b border-neutral-100 px-5 py-4">
            <div>
              <h2 id="add-block-type-title" className="text-base font-semibold">
                Add block type
              </h2>
              <p className="mt-1 text-sm text-neutral-500">
                Create a reusable type for the block palette.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close add block type dialog"
              onClick={() => addTemplateDialogRef.current?.close()}
              className="rounded-md p-1 text-neutral-500 hover:bg-neutral-100"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </header>
          <div className="space-y-4 px-5 py-4">
            <label className="block text-xs font-medium text-neutral-700">
              Name
              <input
                autoFocus
                value={newTemplateName}
                onChange={(event) => setNewTemplateName(event.currentTarget.value)}
                placeholder="e.g. Ore smelter"
                className="mt-1.5 block h-10 w-full rounded-md border border-neutral-200 px-3 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              />
            </label>
            <label className="block text-xs font-medium text-neutral-700">
              Function
              <select
                value={newTemplateType}
                onChange={(event) => {
                  if (isBlockType(event.currentTarget.value)) {
                    setNewTemplateType(event.currentTarget.value);
                  }
                }}
                className="mt-1.5 block h-10 w-full rounded-md border border-neutral-200 bg-white px-3 text-sm font-normal text-neutral-900"
              >
                <option value="source">Source — produces materials</option>
                <option value="assembler">Assembler — transforms materials</option>
                <option value="buffer">Buffer — stores materials</option>
                <option value="destination">Destination — consumes products</option>
              </select>
            </label>
            {addTemplateError && (
              <p role="alert" className="text-sm text-red-700">
                {addTemplateError}
              </p>
            )}
          </div>
          <footer className="flex justify-end gap-2 border-t border-neutral-100 px-5 py-3">
            <button
              type="button"
              onClick={() => addTemplateDialogRef.current?.close()}
              className="rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              Add to palette
            </button>
          </footer>
        </form>
      </dialog>
      <dialog
        ref={settingsDialogRef}
        aria-labelledby="editor-settings-title"
        className="fixed inset-0 m-auto max-h-[min(85vh,40rem)] w-[min(32rem,calc(100%-2rem))] overflow-y-auto rounded-xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-neutral-950/40"
      >
        <div className="flex items-start justify-between gap-4 border-b border-neutral-100 px-5 py-4">
          <div>
            <h2 id="editor-settings-title" className="text-base font-semibold">
              Editor settings
            </h2>
            <p className="mt-1 text-sm text-neutral-500">
              Preferences are saved in this browser.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close settings"
            onClick={() => settingsDialogRef.current?.close()}
            className="rounded-md p-1 text-neutral-500 hover:bg-neutral-100"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>
        <div className="space-y-4 px-5 py-4">
          <label className="flex items-start gap-3 text-sm text-neutral-800">
            <input
              type="checkbox"
              checked={settings.darkMode}
              onChange={(event) =>
                updateSettings({
                  ...settings,
                  darkMode: event.currentTarget.checked,
                })
              }
              className="mt-0.5 h-4 w-4 accent-indigo-600"
            />
            <span>
              <span className="block font-medium">Dark mode</span>
              <span className="mt-0.5 block text-xs text-neutral-500">
                Use a darker color scheme for the factory editor.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-sm text-neutral-800">
            <input
              type="checkbox"
              checked={settings.verifyDesignOnSave}
              onChange={(event) =>
                updateSettings({
                  ...settings,
                  verifyDesignOnSave: event.currentTarget.checked,
                })
              }
              className="mt-0.5 h-4 w-4 accent-indigo-600"
            />
            <span>
              <span className="block font-medium">Verify design on save</span>
              <span className="mt-0.5 block text-xs text-neutral-500">
                Run the CLI material-flow verifier before saving. Invalid designs
                are not saved.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-sm text-neutral-800">
            <input
              type="checkbox"
              checked={settings.confirmBeforeLoadSample}
              onChange={(event) =>
                updateSettings({
                  ...settings,
                  confirmBeforeLoadSample: event.currentTarget.checked,
                })
              }
              className="mt-0.5 h-4 w-4 accent-indigo-600"
            />
            <span>
              <span className="block font-medium">
                Confirm before loading the sample line
              </span>
              <span className="mt-0.5 block text-xs text-neutral-500">
                Prevent accidentally replacing the current grid.
              </span>
            </span>
          </label>
          <label className="block text-sm font-medium text-neutral-800">
            Default playback speed
            <select
              value={settings.defaultPlaybackSpeed}
              onChange={(event) => {
                const speed = Number(event.currentTarget.value);
                if (isPlaybackSpeed(speed)) {
                  updateSettings({
                    ...settings,
                    defaultPlaybackSpeed: speed,
                  });
                }
              }}
              className="mt-1.5 block h-9 w-full rounded-md border border-neutral-200 bg-white px-2.5 text-sm"
            >
              {PLAYBACK_SPEEDS.map((speed) => (
                <option key={speed} value={speed}>
                  {speed}x
                </option>
              ))}
            </select>
          </label>
          <section
            aria-labelledby="simulation-schedule-title"
            className="border-t border-neutral-100 pt-4"
          >
            <h3
              id="simulation-schedule-title"
              className="text-sm font-semibold text-neutral-900"
            >
              Simulation schedule
            </h3>
            <p className="mt-1 text-xs text-neutral-500">
              Sent with simulation runs and saved with the design. Omitted
              fields use defaults (horizon 365 days, warmup 0, seed 1).
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <label className="block text-xs font-medium text-neutral-700">
                Horizon days
                <input
                  aria-label="Horizon days"
                  type="number"
                  min="1"
                  step="1"
                  value={scheduleDraft.horizonDays ?? ""}
                  onChange={(event) =>
                    updateSchedule({
                      horizonDays: Number(event.currentTarget.value),
                    })
                  }
                  className="mt-1 block h-9 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </label>
              <label className="block text-xs font-medium text-neutral-700">
                Warmup days
                <input
                  aria-label="Warmup days"
                  type="number"
                  min="0"
                  step="1"
                  value={scheduleDraft.warmupDays ?? ""}
                  onChange={(event) =>
                    updateSchedule({
                      warmupDays: Number(event.currentTarget.value),
                    })
                  }
                  className="mt-1 block h-9 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </label>
              <label className="block text-xs font-medium text-neutral-700">
                Seed
                <input
                  aria-label="Seed"
                  type="number"
                  min="0"
                  step="1"
                  value={scheduleDraft.seed ?? ""}
                  onChange={(event) =>
                    updateSchedule({
                      seed: Number(event.currentTarget.value),
                    })
                  }
                  className="mt-1 block h-9 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </label>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                Orders
              </h4>
              <button
                type="button"
                onClick={addScheduleOrder}
                className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                Add order
              </button>
            </div>
            {scheduleDraft.orders.length === 0 ? (
              <p className="mt-2 text-xs text-neutral-500">
                No orders. Runs use no order deadline requirements.
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {scheduleDraft.orders.map((order, index) => (
                  <fieldset
                    key={index}
                    className="rounded-lg border border-neutral-200 p-2"
                  >
                    <legend className="px-1 text-xs font-medium text-neutral-600">
                      Order {index + 1}
                    </legend>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-xs font-medium text-neutral-700">
                        ID
                        <input
                          aria-label={`Order ${index + 1} ID`}
                          type="text"
                          value={order.id}
                          onChange={(event) =>
                            updateScheduleOrder(index, {
                              id: event.currentTarget.value,
                            })
                          }
                          className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>
                      <label className="block text-xs font-medium text-neutral-700">
                        Item
                        <input
                          aria-label={`Order ${index + 1} item`}
                          type="text"
                          value={order.item}
                          onChange={(event) =>
                            updateScheduleOrder(index, {
                              item: event.currentTarget.value,
                            })
                          }
                          className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>
                      <label className="block text-xs font-medium text-neutral-700">
                        Quantity
                        <input
                          aria-label={`Order ${index + 1} quantity`}
                          type="number"
                          min="1"
                          step="1"
                          value={order.quantity}
                          onChange={(event) =>
                            updateScheduleOrder(index, {
                              quantity: Number(event.currentTarget.value),
                            })
                          }
                          className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>
                      <label className="block text-xs font-medium text-neutral-700">
                        Release day
                        <input
                          aria-label={`Order ${index + 1} release day`}
                          type="number"
                          min="0"
                          step="1"
                          value={order.releaseDay}
                          onChange={(event) =>
                            updateScheduleOrder(index, {
                              releaseDay: Number(event.currentTarget.value),
                            })
                          }
                          className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>
                      <label className="block text-xs font-medium text-neutral-700">
                        Due day (optional)
                        <input
                          aria-label={`Order ${index + 1} due day`}
                          type="number"
                          min="0"
                          step="1"
                          value={order.dueDay ?? ""}
                          onChange={(event) =>
                            updateScheduleOrder(index, {
                              dueDay: optionalScheduleNumber(
                                event.currentTarget.value,
                              ),
                            })
                          }
                          className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>
                      <label className="block text-xs font-medium text-neutral-700">
                        Priority (optional)
                        <input
                          aria-label={`Order ${index + 1} priority`}
                          type="number"
                          step="1"
                          value={order.priority ?? ""}
                          onChange={(event) =>
                            updateScheduleOrder(index, {
                              priority: optionalScheduleNumber(
                                event.currentTarget.value,
                              ),
                            })
                          }
                          className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove order ${index + 1}`}
                      onClick={() => removeScheduleOrder(index)}
                      className="mt-2 rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Remove order
                    </button>
                  </fieldset>
                ))}
              </div>
            )}
            {scheduleSettingsError && (
              <p role="alert" className="mt-3 text-xs text-red-700">
                {scheduleSettingsError} Saving and running are blocked until
                the schedule is valid.
              </p>
            )}
          </section>
        </div>
        <footer className="flex justify-end border-t border-neutral-100 px-5 py-3">
          <button
            type="button"
            onClick={() => settingsDialogRef.current?.close()}
            className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Done
          </button>
        </footer>
      </dialog>
      {sampleLoadPending && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-neutral-950/30 p-4 backdrop-blur-[1px]">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="load-sample-confirm-title"
            aria-describedby="load-sample-confirm-description"
            className="w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-5 shadow-xl"
          >
            <h2 id="load-sample-confirm-title" className="text-base font-semibold">
              Load sample line?
            </h2>
            <p id="load-sample-confirm-description" className="mt-2 text-sm text-neutral-600">
              This replaces the blocks and connections currently on the grid.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSampleLoadPending(false)}
                className="rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={loadDemoFactory}
                className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                Replace grid
              </button>
            </div>
          </div>
        </div>
      )}
      <SimulationModeControl
        state={state}
        toolbar={
          <>
            {state === SimulationState.Edit && (
              <>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={state !== SimulationState.Edit}
                onClick={requestLoadSample}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-indigo-200 bg-white px-2.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FlaskConical aria-hidden="true" size={14} />
                <span>Load sample</span>
              </button>
              <button
                type="button"
                title="Save design (Ctrl+S)"
                onClick={() => void saveDesign()}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <Save aria-hidden="true" size={14} />
                <span>Save</span>
              </button>
              <div className="flex shrink-0 items-center">
                <button
                  type="button"
                  disabled={!canUndo}
                  aria-label="Undo"
                  title="Undo (Ctrl+Z)"
                  onClick={handleUndo}
                  className="inline-flex h-9 items-center justify-center rounded-l-lg border border-neutral-200 bg-white px-2 text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Undo2 aria-hidden="true" size={14} />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  aria-label="Redo"
                  title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
                  onClick={handleRedo}
                  className="-ml-px inline-flex h-9 items-center justify-center rounded-r-lg border border-neutral-200 bg-white px-2 text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Redo2 aria-hidden="true" size={14} />
                </button>
              </div>
              <button
                type="button"
                title="Export schematic as factory-schematic.json"
                onClick={handleExportSchematic}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <Download aria-hidden="true" size={14} />
                <span>Export JSON</span>
              </button>
              <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                <Upload aria-hidden="true" size={14} />
                <span>Import JSON</span>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) {
                      void handleImportFile(file);
                    }
                  }}
                />
              </label>
              {confirmClear ? (
                <>
                  <button
                    type="button"
                    aria-label="Confirm clearing every block and connection"
                    onClick={clearGrid}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-red-600 px-2.5 text-xs font-medium text-white hover:bg-red-700"
                  >
                    <Trash2 aria-hidden="true" size={14} />
                    <span>Confirm clear</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-lg border border-neutral-200 bg-white px-2.5 text-xs text-neutral-700 hover:bg-neutral-50"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={
                    state !== SimulationState.Edit || model.blocks.length === 0
                  }
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-red-200 bg-white px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 aria-hidden="true" size={14} />
                  <span>Clear grid</span>
                </button>
              )}
            </div>
                <span className="mx-1 h-6 w-px shrink-0 bg-neutral-200" />
              </>
            )}
            <button
              type="button"
              aria-label={
                settings.darkMode ? "Switch to light mode" : "Switch to dark mode"
              }
              title={
                settings.darkMode ? "Switch to light mode" : "Switch to dark mode"
              }
              onClick={() =>
                updateSettings({ ...settings, darkMode: !settings.darkMode })
              }
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
            >
              {settings.darkMode ? (
                <Sun aria-hidden="true" size={15} />
              ) : (
                <Moon aria-hidden="true" size={15} />
              )}
            </button>
            <button
              type="button"
              aria-label="Settings"
              title="Settings"
              onClick={() => settingsDialogRef.current?.showModal()}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
            >
              <Settings2 aria-hidden="true" size={15} />
            </button>
          </>
        }
        onStateChange={handleModeChange}
      />
      {loadingMessage && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 z-50 flex items-center justify-center bg-neutral-950/30 p-4 backdrop-blur-[1px]"
        >
          <div className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white px-5 py-4 text-sm font-medium text-neutral-800 shadow-xl">
            <span
              aria-hidden="true"
              className="h-5 w-5 animate-spin rounded-full border-2 border-neutral-200 border-t-indigo-600"
            />
            <span>{loadingMessage}</span>
          </div>
        </div>
      )}
    </SimulationFrame>
  );
}

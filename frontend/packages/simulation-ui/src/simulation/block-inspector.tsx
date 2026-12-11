import { useEffect, useState } from "react";
import {
  Activity,
  BookmarkPlus,
  Box,
  Copy,
  Move,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import type {
  BlockDailyState,
  BlockType,
  FactoryPart,
  FactoryPartType,
  ScheduleCalendar,
  ScheduleCalendarWindow,
  SimulationBlock,
  SimulationBlockConfig,
} from "@orbit/sim-view";
import { createFactoryPart, isScheduleValid } from "@orbit/sim-view";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

export interface InspectedConnection {
  wireId: string;
  connectedBlockId: string;
  connectedBlockName: string;
  fromName: string;
  toName: string;
}

export interface BlockInspectorProps {
  block: SimulationBlock | null;
  blockNumber: number | null;
  totalBlocks: number;
  connectedConnections: InspectedConnection[];
  /**
   * Daily snapshot state for the inspected block at the current playback
   * day. Absent/null (demo streams, edit mode) shows static stats only.
   */
  dailyState?: BlockDailyState | null;
  editable: boolean;
  moveMode: boolean;
  onChange?(updates: Partial<SimulationBlockConfig>): void;
  onClose(): void;
  onDelete(): void;
  onSelectBlock(blockId: string): void;
  onSelectWire(wireId: string): void;
  onMoveModeChange(enabled: boolean): void;
  onCopy(): void;
  onSaveTemplate(): void;
  calendar?: ScheduleCalendar | null;
  onCalendarChange?(calendar: ScheduleCalendar | null): void;
}

function isBlockType(value: string): value is BlockType | "custom" {
  return (
    value === "custom" ||
    value === "source" ||
    value === "assembler" ||
    value === "buffer" ||
    value === "destination"
  );
}

export function BlockInspector({
  block,
  blockNumber,
  totalBlocks,
  connectedConnections,
  dailyState,
  editable,
  moveMode,
  onChange,
  onClose,
  onDelete,
  onSelectBlock,
  onSelectWire,
  onMoveModeChange,
  onCopy,
  onSaveTemplate,
  calendar,
  onCalendarChange,
}: BlockInspectorProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newPeriodDays, setNewPeriodDays] = useState(7);
  const selectedType: BlockType | "custom" =
    !block || block.config.parts.length !== 1
      ? "custom"
      : block.config.parts[0].type === "processor"
        ? "assembler"
        : block.config.parts[0].type === "sink"
          ? "destination"
          : block.config.parts[0].type;

  function changeBlockType(type: BlockType | "custom") {
    if (type === "custom") {
      onChange?.({ parts: [] });
      return;
    }
    const partType: FactoryPartType =
      type === "assembler"
        ? "processor"
        : type === "destination"
          ? "sink"
          : type;
    onChange?.({ parts: [createFactoryPart(partType)] });
  }

  useEffect(() => {
    setConfirmDelete(false);
    setNewPeriodDays(7);
  }, [block?.id]);

  const calendarError =
    calendar && block && !isScheduleValid({ orders: [], calendars: [calendar] }, [block.id])
      ? "Working days are invalid: period must be at least 1 and each window must satisfy 0 <= start day < end day <= period days. Saving and running are blocked until fixed in Settings."
      : null;

  function commitWindows(windows: ScheduleCalendarWindow[]) {
    if (!block) {
      return;
    }
    if (windows.length === 0) {
      onCalendarChange?.(null);
      return;
    }
    onCalendarChange?.({
      blockId: block.id,
      periodDays: calendar?.periodDays ?? newPeriodDays,
      windows,
    });
  }

  function updateWindow(
    index: number,
    patch: Partial<ScheduleCalendarWindow>,
  ) {
    commitWindows(
      (calendar?.windows ?? []).map((window, windowIndex) =>
        windowIndex === index ? { ...window, ...patch } : window,
      ),
    );
  }

  return (
    <aside
      aria-label="Inspector"
      className="flex h-full max-h-[600px] w-72 shrink-0 flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-lg"
    >
      <header className="flex shrink-0 items-start justify-between border-b border-neutral-100 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-neutral-700">
            <Box aria-hidden="true" size={18} />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-neutral-900">
              {block?.config.name ?? "Inspector"}
            </h2>
            <p className="text-xs text-neutral-500">
              {blockNumber === null
                ? totalBlocks === 0
                  ? "Empty grid"
                  : `${totalBlocks} ${totalBlocks === 1 ? "block" : "blocks"}`
                : `Block ${blockNumber}`}
            </p>
          </div>
        </div>
        {block && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close block inspector"
            className="rounded-md p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
          >
            <X aria-hidden="true" size={16} />
          </button>
        )}
      </header>

      {block ? (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <section aria-labelledby="block-statistics-heading" className="p-4">
              <h3
                id="block-statistics-heading"
                className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-neutral-500"
              >
                <Activity aria-hidden="true" size={14} />
                Statistics
              </h3>
              <dl className="grid grid-cols-2 gap-2">
                <div className="min-w-0 rounded-lg bg-neutral-50 p-3">
                  <dt className="truncate text-xs text-neutral-500">
                    Position
                  </dt>
                  <dd className="mt-1 truncate font-mono text-sm text-neutral-900">
                    {block.column + 1}, {block.row + 1}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-neutral-50 p-3">
                  <dt className="truncate text-xs text-neutral-500">Blocks</dt>
                  <dd className="mt-1 truncate font-mono text-sm text-neutral-900">
                    {totalBlocks}
                  </dd>
                </div>
                <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 rounded-lg bg-neutral-50 px-3 py-2.5">
                  <dt className="truncate text-xs text-neutral-500">
                    Connections
                  </dt>
                  <dd className="font-mono text-sm text-neutral-900">
                    {connectedConnections.length}
                  </dd>
                </div>
              </dl>
              {dailyState &&
                (dailyState.buffers.length > 0 ||
                  dailyState.resources.length > 0 ||
                  dailyState.jobs.length > 0) && (
                  <div
                    aria-label="Daily state"
                    className="mt-3 rounded-lg bg-neutral-50 p-3"
                  >
                    <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Day state
                    </h4>
                    <dl className="space-y-2 text-xs">
                      {dailyState.buffers.map((buffer) => {
                        const bufferPart = block.config.parts.find(
                          (
                            part,
                          ): part is Extract<FactoryPart, { type: "buffer" }> =>
                            part.type === "buffer",
                        );
                        return (
                          <div
                            key={`${buffer.buffer}|${buffer.item}`}
                            className="flex items-center justify-between gap-2"
                          >
                            <dt className="min-w-0 truncate text-neutral-500">
                              {buffer.buffer}: {buffer.item}
                            </dt>
                            <dd className="shrink-0 font-mono text-sm text-neutral-900">
                              {buffer.quantity}
                              {bufferPart
                                ? ` / ${bufferPart.capacity}`
                                : ""}
                            </dd>
                          </div>
                        );
                      })}
                      {dailyState.resource && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="truncate text-neutral-500">
                            Resource status
                          </dt>
                          <dd className="shrink-0 font-mono text-sm capitalize text-neutral-900">
                            {dailyState.resource.status.replace(/_/g, " ")}
                          </dd>
                        </div>
                      )}
                      {(dailyState.resource || dailyState.jobs.length > 0) && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="truncate text-neutral-500">
                            Current job
                          </dt>
                          <dd className="min-w-0 truncate font-mono text-sm text-neutral-900">
                            {dailyState.currentJob ??
                              (dailyState.jobs.length > 0
                                ? dailyState.jobs
                                    .map((job) => job.job)
                                    .join(", ")
                                : "—")}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                )}
              {connectedConnections.length > 0 && (
                <ul
                  aria-label="Connected blocks and connections"
                  className="mt-3 space-y-1.5 text-xs"
                >
                  {connectedConnections.map((connection) => (
                    <li
                      key={connection.wireId}
                      className="min-w-0 rounded-lg border border-neutral-100 px-3 py-2"
                    >
                      <button
                        type="button"
                        title={connection.connectedBlockName}
                        onClick={() =>
                          onSelectBlock(connection.connectedBlockId)
                        }
                        className="block w-full min-w-0 truncate text-left font-medium text-neutral-800 hover:text-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      >
                        {connection.connectedBlockName}
                      </button>
                      <button
                        type="button"
                        title={`${connection.fromName} → ${connection.toName}`}
                        onClick={() => onSelectWire(connection.wireId)}
                        className="mt-0.5 block w-full min-w-0 truncate text-left text-neutral-500 underline decoration-neutral-300 underline-offset-2 hover:text-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      >
                        {connection.fromName} → {connection.toName}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {editable && (
            <section
              aria-labelledby="block-configuration-heading"
              className="border-t border-neutral-100 p-4"
            >
              <h3
                id="block-configuration-heading"
                className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-neutral-500"
              >
                <Settings2 aria-hidden="true" size={14} />
                Configuration
              </h3>
              <label className="mb-3 block text-xs font-medium text-neutral-700">
                Machine type
                <select
                  aria-label="Machine type"
                  value={selectedType}
                  disabled={!editable}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isBlockType(value)) {
                      changeBlockType(value);
                    }
                  }}
                  className="mt-1.5 block h-9 w-full rounded-md border border-neutral-200 bg-white px-2.5 text-sm text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-neutral-50 disabled:text-neutral-500"
                >
                  <option value="custom">Custom / multi-part</option>
                  <option value="source">Source — produces materials</option>
                  <option value="assembler">
                    Assembler — transforms materials
                  </option>
                  <option value="buffer">Buffer — stores materials</option>
                  <option value="destination">
                    Destination — consumes products
                  </option>
                </select>
              </label>
              <label className="mb-3 block text-xs font-medium text-neutral-700">
                Name
                <input
                  type="text"
                  value={block.config.name}
                  disabled={!editable}
                  onChange={(event) => onChange?.({ name: event.target.value })}
                  className="mt-1.5 block h-9 w-full rounded-md border border-neutral-200 px-2.5 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-neutral-50 disabled:text-neutral-500"
                />
              </label>
              <label className="mb-4 block text-xs font-medium text-neutral-700">
                Capacity (units/day)
                <input
                  type="number"
                  min="0"
                  value={block.config.capacityPerMinute}
                  disabled={!editable}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isFinite(value) && value >= 0) {
                      onChange?.({ capacityPerMinute: value });
                    }
                  }}
                  className="mt-1.5 block h-9 w-full rounded-md border border-neutral-200 px-2.5 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-neutral-50 disabled:text-neutral-500"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 text-sm text-neutral-700">
                <span>Enabled</span>
                <input
                  type="checkbox"
                  checked={block.config.enabled}
                  disabled={!editable}
                  onChange={(event) =>
                    onChange?.({ enabled: event.target.checked })
                  }
                  className="h-4 w-4 accent-indigo-600 disabled:cursor-not-allowed"
                />
              </label>
              <div className="mt-4 border-t border-neutral-100 pt-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  Working days
                </h4>
                <p className="mt-1 text-xs text-neutral-500">
                  Calendar windows within each period when this block runs.
                  No calendar means it runs every day.
                </p>
                <label className="mt-3 block text-xs font-medium text-neutral-700">
                  Period days
                  <input
                    aria-label="Calendar period days"
                    type="number"
                    min="1"
                    step="1"
                    value={calendar ? calendar.periodDays : newPeriodDays}
                    disabled={!editable}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (calendar) {
                        onCalendarChange?.({
                          ...calendar,
                          periodDays: value,
                        });
                      } else {
                        setNewPeriodDays(value);
                      }
                    }}
                    className="mt-1.5 block h-9 w-full rounded-md border border-neutral-200 px-2.5 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-neutral-50 disabled:text-neutral-500"
                  />
                </label>
                {(calendar?.windows ?? []).map((window, index) => (
                  <div
                    key={index}
                    className="mt-2 grid grid-cols-[1fr_1fr_auto] items-end gap-2"
                  >
                    <label className="block text-xs font-medium text-neutral-700">
                      Start day
                      <input
                        aria-label={`Window ${index + 1} start day`}
                        type="number"
                        min="0"
                        step="1"
                        value={window.startDay}
                        disabled={!editable}
                        onChange={(event) =>
                          updateWindow(index, {
                            startDay: Number(event.target.value),
                          })
                        }
                        className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-neutral-50 disabled:text-neutral-500"
                      />
                    </label>
                    <label className="block text-xs font-medium text-neutral-700">
                      End day
                      <input
                        aria-label={`Window ${index + 1} end day`}
                        type="number"
                        min="1"
                        step="1"
                        value={window.endDay}
                        disabled={!editable}
                        onChange={(event) =>
                          updateWindow(index, {
                            endDay: Number(event.target.value),
                          })
                        }
                        className="mt-1 block h-8 w-full rounded-md border border-neutral-200 px-2 text-sm font-normal text-neutral-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-neutral-50 disabled:text-neutral-500"
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={`Remove window ${index + 1}`}
                      disabled={!editable}
                      onClick={() =>
                        commitWindows(
                          (calendar?.windows ?? []).filter(
                            (_window, windowIndex) => windowIndex !== index,
                          ),
                        )
                      }
                      className="h-8 rounded-md px-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!editable}
                    onClick={() =>
                      commitWindows([
                        ...(calendar?.windows ?? []),
                        { startDay: 0, endDay: 1 },
                      ])
                    }
                    className="rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                  >
                    Add window
                  </button>
                  {calendar && (
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() => onCalendarChange?.(null)}
                      className="rounded-md px-2 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Clear calendar
                    </button>
                  )}
                </div>
                {calendarError && (
                  <p role="alert" className="mt-2 text-xs text-red-700">
                    {calendarError}
                  </p>
                )}
              </div>
            </section>
            )}
          </div>
          {editable && (
            <footer className="mt-auto flex min-h-14 shrink-0 items-center justify-end gap-2 border-t border-neutral-100 px-4 py-2">
              {!(editable && confirmDelete) && (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Copy block"
                        onClick={onCopy}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-neutral-500 transition-colors hover:border-neutral-200 hover:bg-neutral-50 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      >
                        <Copy aria-hidden="true" size={16} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Copy block (Ctrl+C)
                    </TooltipContent>
                  </Tooltip>
                  {editable && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label="Save block configuration"
                          onClick={onSaveTemplate}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-neutral-500 transition-colors hover:border-neutral-200 hover:bg-neutral-50 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                        >
                          <BookmarkPlus aria-hidden="true" size={16} />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="left">
                        Save as reusable block
                      </TooltipContent>
                    </Tooltip>
                  )}
                </>
              )}
              {editable && confirmDelete ? (
                <div
                  role="group"
                  aria-label="Confirm block deletion"
                  className="flex w-full items-center justify-between gap-2"
                >
                  <p className="text-xs leading-relaxed text-neutral-500">
                    Delete block and its wires?
                  </p>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-md px-2.5 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={onDelete}
                      className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ) : editable ? (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={moveMode ? "Cancel move" : "Move block"}
                        aria-pressed={moveMode}
                        onClick={() => onMoveModeChange(!moveMode)}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                          moveMode
                            ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                            : "border-transparent text-neutral-500 hover:border-neutral-200 hover:bg-neutral-50 hover:text-neutral-900"
                        }`}
                      >
                        <Move aria-hidden="true" size={16} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      {moveMode
                        ? "Cancel move"
                        : "Move block to an empty grid cell"}
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Delete block"
                        onClick={() => setConfirmDelete(true)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-neutral-500 transition-colors hover:border-red-100 hover:bg-red-50 hover:text-red-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                      >
                        <Trash2 aria-hidden="true" size={16} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">Delete block</TooltipContent>
                  </Tooltip>
                </>
              ) : null}
            </footer>
          )}
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-neutral-500">
            <Box aria-hidden="true" size={18} />
          </div>
          <p className="text-sm font-medium text-neutral-700">
            Select an item to inspect
          </p>
          <p className="mt-1 text-xs leading-relaxed text-neutral-500">
            Click a block or wire to inspect it.
          </p>
        </div>
      )}
    </aside>
  );
}

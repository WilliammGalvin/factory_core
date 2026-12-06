"use client";

import { useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import {
  getPlayedEvents,
  getPlaybackEndTime,
  getPlaybackStartTime,
  PLAYBACK_SPEEDS,
  type SimulationPlaybackState,
} from "@orbit/sim-view";
import { EVENT_TONE_CLASSES, formatEvent } from "./event-format";

export interface SimulationRunBarProps {
  playback: SimulationPlaybackState;
  onPlaybackToggle(): void;
  onPlaybackSeek(time: number): void;
  onPlaybackRestart(): void;
  onPlaybackSpeedChange(speed: number): void;
}

export function SimulationRunBar({
  playback,
  onPlaybackToggle,
  onPlaybackSeek,
  onPlaybackRestart,
  onPlaybackSpeedChange,
}: SimulationRunBarProps) {
  const [eventView, setEventView] = useState<"formatted" | "raw">("formatted");
  const playedEvents = getPlayedEvents(playback);
  const playbackStart = getPlaybackStartTime(playback);
  const playbackEnd = getPlaybackEndTime(playback);

  return (
    <section
      aria-label="Simulation playback"
      className="absolute bottom-4 left-1/2 flex h-28 w-[min(1104px,calc(100%-2rem))] -translate-x-1/2 items-stretch gap-3 overflow-hidden rounded-xl border border-neutral-300 bg-white/95 px-4 py-2.5 text-xs text-neutral-700 shadow-sm"
    >
      <div className="flex w-64 shrink-0 flex-col justify-center gap-1.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPlaybackToggle}
            disabled={playback.events.length === 0}
            aria-label={playback.isPlaying ? "Pause replay" : "Play replay"}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-indigo-600 px-2 text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {playback.isPlaying ? (
              <Pause aria-hidden="true" size={14} />
            ) : (
              <Play aria-hidden="true" size={14} />
            )}
            {playback.isPlaying ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={onPlaybackRestart}
            disabled={playback.events.length === 0}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-neutral-200 px-2 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw aria-hidden="true" size={14} />
            Restart
          </button>
          <label className="ml-auto flex items-center gap-1.5">
            <span>Speed</span>
            <select
              aria-label="Replay speed"
              value={playback.speed}
              onChange={(event) =>
                onPlaybackSpeedChange(Number(event.currentTarget.value))
              }
              className="h-8 rounded-md border border-neutral-200 bg-white px-1.5"
            >
              {PLAYBACK_SPEEDS.map((speed) => (
                <option key={speed} value={speed}>
                  {speed}x
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex items-center gap-2 font-mono">
          <span>{playback.currentTime.toFixed(1)}</span>
          <input
            type="range"
            aria-label="Seek simulation time"
            min={playbackStart}
            max={playbackEnd}
            step="0.1"
            value={playback.currentTime}
            disabled={
              playback.events.length === 0 || playbackStart === playbackEnd
            }
            onChange={(event) =>
              onPlaybackSeek(Number(event.currentTarget.value))
            }
            className="min-w-0 flex-1 accent-indigo-600"
          />
          <span>{playbackEnd}</span>
          <span className="shrink-0 text-neutral-500">
            {playedEvents.length}/{playback.events.length} events
          </span>
        </div>
      </div>
      <div
        aria-hidden="true"
        className="w-px shrink-0 self-stretch bg-neutral-200"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2">
          <span className="font-semibold text-neutral-900">
            Replayed events
          </span>
          <div
            role="group"
            aria-label="Event display format"
            className="inline-flex rounded-md border border-neutral-200 bg-neutral-50 p-0.5"
          >
            {(["formatted", "raw"] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={eventView === view}
                onClick={() => setEventView(view)}
                className={`rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                  eventView === view
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-neutral-500 hover:text-neutral-800"
                }`}
              >
                {view === "formatted" ? "Formatted" : "Raw"}
              </button>
            ))}
          </div>
        </div>
        {playback.events.length > 0 ? (
          <ol
            aria-label="Replayed simulation events"
            aria-live="polite"
            className="mt-1 min-h-0 flex-1 space-y-1 overflow-y-auto pr-1"
          >
            {playedEvents.map((event) => {
              if (eventView === "raw") {
                return (
                  <li
                    key={event.seq}
                    className="rounded border border-neutral-200 bg-neutral-50 px-2 py-1"
                  >
                    <span className="font-medium">
                      {event.type.replace(/_/g, " ")}
                    </span>{" "}
                    <span className="font-mono text-neutral-500">
                      t={event.time}
                    </span>
                    <pre className="mt-0.5 whitespace-pre-wrap break-words font-mono">
                      {JSON.stringify(event.payload)}
                    </pre>
                  </li>
                );
              }
              const formatted = formatEvent(event);
              return (
                <li
                  key={event.seq}
                  className={`rounded border border-l-4 border-neutral-200 bg-white px-2 py-1 ${EVENT_TONE_CLASSES[formatted.tone]}`}
                >
                  <span className="font-semibold text-neutral-900">
                    {formatted.title}
                  </span>{" "}
                  <span className="text-neutral-600">
                    {formatted.summary}
                  </span>{" "}
                  <span className="font-mono text-neutral-500">
                    t={event.time}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="mt-1 text-neutral-500">
            No events were emitted for this run.
          </p>
        )}
      </div>
    </section>
  );
}

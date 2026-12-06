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

export interface SimulationPlaybackPanelProps {
  playback: SimulationPlaybackState;
  onPlaybackToggle(): void;
  onPlaybackSeek(time: number): void;
  onPlaybackRestart(): void;
  onPlaybackSpeedChange(speed: number): void;
}

export function SimulationPlaybackPanel({
  playback,
  onPlaybackToggle,
  onPlaybackSeek,
  onPlaybackRestart,
  onPlaybackSpeedChange,
}: SimulationPlaybackPanelProps) {
  const [eventView, setEventView] = useState<"formatted" | "raw">("formatted");
  const playedEvents = getPlayedEvents(playback);
  const playbackStart = getPlaybackStartTime(playback);
  const playbackEnd = getPlaybackEndTime(playback);

  return (
    <section
      aria-label="Simulation playback"
      className="h-full w-full shrink-0 overflow-y-auto rounded-xl border border-neutral-200 bg-white p-3 text-xs text-neutral-700 shadow-lg"
    >
      <div className="flex flex-wrap items-center gap-2">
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
        <label className="ml-auto flex items-center gap-2">
          <span>Speed</span>
          <select
            aria-label="Replay speed"
            value={playback.speed}
            onChange={(event) =>
              onPlaybackSpeedChange(Number(event.currentTarget.value))
            }
            className="h-8 rounded-md border border-neutral-200 bg-white px-2"
          >
            {PLAYBACK_SPEEDS.map((speed) => (
              <option key={speed} value={speed}>
                {speed}x
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3 flex items-center gap-2 font-mono">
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

      {playback.events.length > 0 ? (
        <div className="mt-3 border-t border-neutral-100 pt-2">
          <div
            role="group"
            aria-label="Event display format"
            className="mb-2 inline-flex rounded-md border border-neutral-200 bg-neutral-50 p-0.5"
          >
            {(["formatted", "raw"] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={eventView === view}
                onClick={() => setEventView(view)}
                className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                  eventView === view
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-neutral-500 hover:text-neutral-800"
                }`}
              >
                {view === "formatted" ? "Formatted" : "Raw"}
              </button>
            ))}
          </div>
          <ol
            aria-label="Replayed simulation events"
            aria-live="polite"
            className="max-h-52 space-y-2 overflow-auto"
          >
            {playedEvents.map((event) => {
              if (eventView === "raw") {
                return (
                  <li
                    key={event.seq}
                    className="rounded border border-neutral-200 bg-neutral-50 p-2"
                  >
                    <div className="flex items-center justify-between gap-3 font-medium">
                      <span>{event.type.replace(/_/g, " ")}</span>
                      <span className="shrink-0 font-mono">
                        t={event.time}
                      </span>
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap break-words font-mono">
                      {JSON.stringify(event.payload)}
                    </pre>
                  </li>
                );
              }
              const formatted = formatEvent(event);
              return (
                <li
                  key={event.seq}
                  className={`rounded border border-l-4 border-neutral-200 bg-white px-2.5 py-2 ${EVENT_TONE_CLASSES[formatted.tone]}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-neutral-900">
                      {formatted.title}
                    </span>
                    <span className="shrink-0 font-mono text-neutral-500">
                      t={event.time}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-neutral-600">
                    {formatted.summary}
                  </p>
                </li>
              );
            })}
          </ol>
        </div>
      ) : (
        <p className="mt-3 border-t border-neutral-100 pt-2 text-neutral-500">
          No events were emitted for this run.
        </p>
      )}
    </section>
  );
}

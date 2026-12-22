import React from "react";
import { Check } from "lucide-react";

export type IntakePipelineStage =
  | "uploading"
  | "transcribing"
  | "reading_photos"
  | "building_dossier";

interface ProcessingStageViewProps {
  activeStage: IntakePipelineStage;
  photoCount: number;
  audioDurationSec: number | null;
}

const STAGES: {
  id: IntakePipelineStage;
  num: string;
  title: string;
  description: string;
}[] = [
  {
    id: "uploading",
    num: "01",
    title: "Uploading",
    description: "Securing your voice note, photos, and consent in private storage",
  },
  {
    id: "transcribing",
    num: "02",
    title: "Transcribing",
    description: "Capturing your spoken vehicle details without inventing facts",
  },
  {
    id: "reading_photos",
    num: "03",
    title: "Reading photos",
    description: "Reviewing exterior angles, cabin condition, and odometer details",
  },
  {
    id: "building_dossier",
    num: "04",
    title: "Building dossier",
    description: "Assembling your vehicle spec card and personalized selling preview",
  },
];

function formatShortAudioDuration(seconds: number | null): string | null {
  if (!seconds || seconds <= 0) return null;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return mins > 0 ? `${mins}m ${secs}s audio` : `${secs}s audio`;
}

export function ProcessingStageView({
  activeStage,
  photoCount,
  audioDurationSec,
}: ProcessingStageViewProps) {
  const activeIdx = STAGES.findIndex((s) => s.id === activeStage);
  const currentStageMeta = STAGES[activeIdx] ?? STAGES[0];
  const progressHeight =
    activeIdx === 0 ? "14%" : activeIdx === 1 ? "42%" : activeIdx === 2 ? "70%" : "94%";

  const metaParts: string[] = [];
  if (photoCount > 0) {
    metaParts.push(`${photoCount} ${photoCount === 1 ? "photo" : "photos"}`);
  }
  const formattedAudio = formatShortAudioDuration(audioDurationSec);
  if (formattedAudio) {
    metaParts.push(formattedAudio);
  }
  const rightMeta = metaParts.length > 0 ? metaParts.join(" · ") : "Private studio";

  const activeAngleIndex =
    activeStage === "uploading" || activeStage === "transcribing"
      ? 0
      : activeStage === "reading_photos"
        ? 1
        : 2;

  return (
    <section
      aria-label="Vehicle analysis in progress"
      className="content-01b mx-auto flex min-h-[68vh] w-full max-w-md flex-col justify-center"
    >
      <div className="mb-1 text-center">
        <div className="rydsell-display text-[11px] font-bold uppercase tracking-[0.26em] text-white/70">
          R Y D E S E L L · S T U D I O
        </div>
        <h1 className="rydsell-display mt-1.5 text-2xl font-bold text-white">
          Preparing your vehicle dossier
        </h1>
      </div>

      {/* Screen-reader polite status announcement */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {currentStageMeta.title}: {currentStageMeta.description}
      </div>

      {/* Focal Obsidian Stage Card */}
      <div className="obsidian-card">
        <div className="edge-rail" aria-hidden="true" />
        <div className="edge-sweep" aria-hidden="true" />

        <div className="obsidian-head">
          <span className="live-whisper">
            <span className="live-whisper-dot" aria-hidden="true" />
            <span>Inspecting your photos</span>
          </span>
          <span className="obsidian-head-right">{rightMeta}</span>
        </div>

        <div className="angles-row" aria-hidden="true">
          {[
            { label: "Front 3/4", kind: "front" as const },
            { label: "Rear", kind: "rear" as const },
            { label: "Odometer", kind: "odo" as const },
          ].map((tile, idx) => {
            const isActive = idx === activeAngleIndex;
            const isLit = idx < activeAngleIndex;
            return (
              <div
                key={tile.label}
                className={`angle-tile ${
                  isActive ? "angle-active" : isLit ? "angle-lit" : "angle-idle"
                }`}
              >
                {isActive && <div className="tile-scan" />}
                {tile.kind === "front" && (
                  <svg
                    width="34"
                    height="22"
                    viewBox="0 0 34 22"
                    fill="none"
                    className={isActive ? "text-[#FF9A6B]" : "text-white/55"}
                  >
                    <path
                      d="M4 14.5L7.5 8.5C8.3 7.2 9.7 6.5 11.2 6.5H22.8C24.3 6.5 25.7 7.2 26.5 8.5L30 14.5V17.5H27.2M6.8 17.5H4V14.5M4 14.5H30"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="9.5" cy="17.5" r="2.2" stroke="currentColor" strokeWidth="1.4" />
                    <circle cx="24.5" cy="17.5" r="2.2" stroke="currentColor" strokeWidth="1.4" />
                  </svg>
                )}
                {tile.kind === "rear" && (
                  <svg
                    width="34"
                    height="22"
                    viewBox="0 0 34 22"
                    fill="none"
                    className={isActive ? "text-[#FF9A6B]" : "text-white/55"}
                  >
                    <rect
                      x="5"
                      y="7"
                      width="24"
                      height="10.5"
                      rx="3"
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                    <path
                      d="M8.5 7L10.5 3.5H23.5L25.5 7"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <line x1="8" y1="12" x2="12" y2="12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    <line x1="22" y1="12" x2="26" y2="12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                )}
                {tile.kind === "odo" && (
                  <svg
                    width="28"
                    height="22"
                    viewBox="0 0 28 22"
                    fill="none"
                    className={isActive ? "text-[#FF9A6B]" : "text-white/55"}
                  >
                    <path
                      d="M4.5 17.5A10 10 0 1 1 23.5 17.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M14 14L18.5 9.5"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                    <circle cx="14" cy="14" r="1.6" fill="currentColor" />
                  </svg>
                )}
                <span className={`angle-tag ${isActive ? "angle-tag-active" : ""}`}>
                  {tile.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Continuous Vertical Hairline Stage Rail */}
      <div className="rail-card">
        <div className="rail-line" aria-hidden="true">
          <div className="rail-line-done" style={{ height: progressHeight }} />
        </div>

        {STAGES.map((stage, idx) => {
          const isDone = idx < activeIdx;
          const isActive = idx === activeIdx;

          return (
            <div
              key={stage.id}
              className={`rail-row ${isActive ? "rail-active" : ""}`}
            >
              {isDone ? (
                <div className="rail-node node-done" aria-hidden="true">
                  <Check className="h-3.5 w-3.5 text-[#7BD3A0]" strokeWidth={2.2} />
                </div>
              ) : isActive ? (
                <div className="rail-node node-active" aria-hidden="true">
                  <span className="halo halo-outer" />
                  <span className="halo halo-inner" />
                  <span className="halo-core" />
                </div>
              ) : (
                <div className="rail-node node-next" aria-hidden="true">
                  {stage.num}
                </div>
              )}

              <div className="rail-body">
                <div
                  className={`rail-title ${
                    isDone
                      ? "rail-title-done"
                      : isActive
                        ? "rail-title-active"
                        : "rail-title-next"
                  }`}
                >
                  {stage.title}
                </div>
                <div
                  className={`rail-desc ${
                    isDone
                      ? "rail-desc-done"
                      : isActive
                        ? "rail-desc-active"
                        : "rail-desc-next"
                  }`}
                >
                  {stage.description}
                </div>

                {isActive && (
                  <div className="shimmer-track shimmer-track-dark" aria-hidden="true">
                    <div className="shimmer-beam shimmer-beam-dark" />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

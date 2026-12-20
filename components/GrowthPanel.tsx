"use client";

import { useState } from "react";
import {
  BarChart3,
  Copy,
  Check,
  Flame,
  Pin,
  RefreshCw,
  Sparkles,
  X,
  Clock,
} from "lucide-react";
import { toast } from "sonner";

export interface BatchInsightsData {
  batch_size: number;
  synced_count: number;
  median_impressions: number;
  median_score: number;
  outlier_count: number;
  outlier_ids: string[];
  top_pillar: string | null;
  draft_backlog_count: number;
  stale_draft_count: number;
  last_synced_at: string | null;
}

export function GrowthPanel({
  brandId,
  insights,
  onSynced,
}: {
  brandId: string;
  insights: BatchInsightsData | null | undefined;
  onSynced: () => Promise<void>;
}) {
  const [isSyncing, setIsSyncing] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);
  const [isGeneratingIntro, setIsGeneratingIntro] = useState(false);
  const [intros, setIntros] = useState<string[]>([]);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [introInputs, setIntroInputs] = useState({
    numberFact: "",
    twoWordRole: "",
    oddDetail: "",
    targetConnections: "",
  });

  const handleSyncMetrics = async () => {
    try {
      setIsSyncing(true);
      const res = await fetch("/api/engine/metrics/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || "Failed to sync metrics");
      }
      if (json.warning) {
        toast.info(json.warning);
      } else {
        toast.success(`Synced metrics for ${json.synced} X post(s).`);
      }
      await onSynced();
    } catch (err: any) {
      toast.error(err.message || "Failed to sync X metrics");
    } finally {
      setIsSyncing(false);
    }
  };

  const handleGenerateIntro = async () => {
    try {
      setIsGeneratingIntro(true);
      const res = await fetch("/api/engine/intro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId, ...introInputs }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || "Failed to generate intro");
      }
      setIntros(json.intros || []);
    } catch (err: any) {
      toast.error(err.message || "Failed to generate pinned intros");
    } finally {
      setIsGeneratingIntro(false);
    }
  };

  const handleCopy = async (text: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopiedIdx(null), 1800);
    } catch {
      toast.error("Could not copy text");
    }
  };

  return (
    <>
      <div className="bg-white rounded-xl border border-zinc-200/80 shadow-sm p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-zinc-900">
            <BarChart3 size={15} className="text-zinc-500" />
            <span>Batch of {insights?.batch_size ?? 0}</span>
          </div>

          <div className="text-zinc-600">
            <span className="font-semibold text-zinc-900">
              {insights?.synced_count ?? 0}
            </span>{" "}
            synced
          </div>

          <div className="text-zinc-600">
            Median views:{" "}
            <span className="font-semibold text-zinc-900">
              {(insights?.median_impressions ?? 0).toLocaleString()}
            </span>
          </div>

          <div className="flex items-center gap-1 text-zinc-600">
            <Flame size={13} className="text-amber-500" />
            <span className="font-semibold text-zinc-900">
              {insights?.outlier_count ?? 0}
            </span>{" "}
            outliers
          </div>

          {insights?.top_pillar && (
            <div className="text-zinc-600">
              Top pillar:{" "}
              <span className="font-semibold text-zinc-900">
                {insights.top_pillar}
              </span>
            </div>
          )}

          {(insights?.stale_draft_count ?? 0) > 0 && (
            <div className="flex items-center gap-1 text-amber-700 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-md font-medium">
              <Clock size={12} />
              {insights?.stale_draft_count} unposted draft
              {insights?.stale_draft_count === 1 ? "" : "s"} &gt; 3d
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setIntroOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-xs font-semibold text-zinc-700 rounded-lg transition"
          >
            <Pin size={13} />
            4-Line Intro
          </button>

          <button
            onClick={handleSyncMetrics}
            disabled={isSyncing}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg transition disabled:opacity-50"
          >
            <RefreshCw size={13} className={isSyncing ? "animate-spin" : ""} />
            {isSyncing ? "Syncing..." : "Sync X Metrics"}
          </button>
        </div>
      </div>

      {/* 4-Line Pinned Intro Modal */}
      {introOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-zinc-900/40 backdrop-blur-sm"
            onClick={() => setIntroOpen(false)}
          />
          <div className="relative bg-white rounded-2xl border border-zinc-200 shadow-2xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-zinc-900 flex items-center gap-2">
                  <Pin size={16} /> 4-Line Pinned Intro Generator
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Optional anchors — leave blank to infer from your brand profile.
                </p>
              </div>
              <button
                onClick={() => setIntroOpen(false)}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 rounded-lg hover:bg-zinc-100"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3">
              <input
                value={introInputs.numberFact}
                onChange={(e) =>
                  setIntroInputs((s) => ({ ...s, numberFact: e.target.value }))
                }
                placeholder="Line 1: Fact with a number (e.g. 8 years building clinics software)"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <input
                value={introInputs.twoWordRole}
                onChange={(e) =>
                  setIntroInputs((s) => ({ ...s, twoWordRole: e.target.value }))
                }
                placeholder="Line 2: 2-word identity (e.g. Solo founder)"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <input
                value={introInputs.oddDetail}
                onChange={(e) =>
                  setIntroInputs((s) => ({ ...s, oddDetail: e.target.value }))
                }
                placeholder="Line 3: Odd specific detail worth remembering"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <input
                value={introInputs.targetConnections}
                onChange={(e) =>
                  setIntroInputs((s) => ({
                    ...s,
                    targetConnections: e.target.value,
                  }))
                }
                placeholder="Line 4: Who you want to meet"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
            </div>

            <button
              onClick={handleGenerateIntro}
              disabled={isGeneratingIntro}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-zinc-900 text-white text-xs font-semibold rounded-xl hover:bg-zinc-800 transition disabled:opacity-50"
            >
              <Sparkles
                size={14}
                className={isGeneratingIntro ? "animate-spin" : ""}
              />
              {isGeneratingIntro ? "Writing 3 variants..." : "Generate 3 Variants"}
            </button>

            {intros.length > 0 && (
              <div className="space-y-2.5 pt-2 max-h-64 overflow-y-auto">
                {intros.map((text, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl border border-zinc-200 bg-zinc-50 flex items-start justify-between gap-3"
                  >
                    <p className="text-xs text-zinc-800 whitespace-pre-wrap leading-relaxed">
                      {text}
                    </p>
                    <button
                      onClick={() => handleCopy(text, idx)}
                      className="shrink-0 p-1.5 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 rounded-lg transition"
                      title="Copy intro"
                    >
                      {copiedIdx === idx ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

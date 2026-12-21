"use client";

import { useState } from "react";
import {
  BarChart3,
  Copy,
  Check,
  Flame,
  Pin,
  Briefcase,
  RefreshCw,
  Sparkles,
  X,
  Clock,
} from "lucide-react";
import { toast } from "sonner";

export interface PlatformBatchInsights {
  platform?: "twitter" | "linkedin" | "all";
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

export interface BatchInsightsData extends PlatformBatchInsights {
  by_platform?: {
    twitter: PlatformBatchInsights;
    linkedin: PlatformBatchInsights;
  };
}

interface LinkedInProfileKitResult {
  headlines: string[];
  about: string;
  featured_ideas: { title: string; angle: string }[];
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

  // X 4-Line Intro modal
  const [introOpen, setIntroOpen] = useState(false);
  const [isGeneratingIntro, setIsGeneratingIntro] = useState(false);
  const [intros, setIntros] = useState<string[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [introInputs, setIntroInputs] = useState({
    numberFact: "",
    twoWordRole: "",
    oddDetail: "",
    targetConnections: "",
  });

  // LinkedIn Profile Kit modal
  const [liOpen, setLiOpen] = useState(false);
  const [isGeneratingLi, setIsGeneratingLi] = useState(false);
  const [liKit, setLiKit] = useState<LinkedInProfileKitResult | null>(null);
  const [liInputs, setLiInputs] = useState({
    proofPoint: "",
    whoYouHelp: "",
    uniqueAngle: "",
    featuredGoal: "",
  });

  const handleSyncMetrics = async () => {
    try {
      setIsSyncing(true);
      const res = await fetch("/api/engine/metrics/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId, platform: "all" }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || "Failed to sync metrics");
      }

      const parts: string[] = [];
      if (json.twitter && (json.twitter.synced > 0 || json.twitter.skipped > 0)) {
        parts.push(`X: ${json.twitter.synced}`);
      }
      if (json.linkedin && (json.linkedin.synced > 0 || json.linkedin.skipped > 0)) {
        parts.push(`LinkedIn: ${json.linkedin.synced}`);
      }

      if (json.synced > 0) {
        toast.success(
          `Synced ${json.synced} post(s)${parts.length ? ` (${parts.join(", ")})` : ""}.`
        );
      }
      if (json.warning) {
        toast.info(json.warning);
      } else if (json.synced === 0) {
        toast.info("No published posts with syncable IDs found yet.");
      }

      await onSynced();
    } catch (err: any) {
      toast.error(err.message || "Failed to sync metrics");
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

  const handleGenerateLiKit = async () => {
    try {
      setIsGeneratingLi(true);
      const res = await fetch("/api/engine/linkedin-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId, ...liInputs }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || "Failed to generate LinkedIn profile kit");
      }
      setLiKit({
        headlines: json.headlines || [],
        about: json.about || "",
        featured_ideas: json.featured_ideas || [],
      });
    } catch (err: any) {
      toast.error(err.message || "Failed to generate LinkedIn profile kit");
    } finally {
      setIsGeneratingLi(false);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast.error("Could not copy text");
    }
  };

  const xStats = insights?.by_platform?.twitter;
  const liStats = insights?.by_platform?.linkedin;
  const showSplit = Boolean(
    xStats && liStats && (xStats.batch_size > 0 || liStats.batch_size > 0)
  );

  return (
    <>
      <div className="bg-white rounded-xl border border-zinc-200/80 shadow-sm p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-zinc-900">
              <BarChart3 size={15} className="text-zinc-500" />
              <span>Batch of {insights?.batch_size ?? 0}</span>
            </div>

            {showSplit ? (
              <>
                {xStats && xStats.batch_size > 0 && (
                  <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200/70 text-zinc-600">
                    <span className="font-bold text-zinc-900">X</span>
                    <span>{xStats.synced_count}/{xStats.batch_size} synced</span>
                    <span>•</span>
                    <span>med {xStats.median_impressions.toLocaleString()}</span>
                    <span>•</span>
                    <span className="inline-flex items-center gap-0.5 text-amber-700 font-semibold">
                      <Flame size={11} className="text-amber-500" />
                      {xStats.outlier_count}
                    </span>
                    {xStats.top_pillar && (
                      <>
                        <span>•</span>
                        <span className="truncate max-w-[140px]" title={xStats.top_pillar}>
                          {xStats.top_pillar}
                        </span>
                      </>
                    )}
                  </div>
                )}

                {liStats && liStats.batch_size > 0 && (
                  <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-blue-50/50 border border-blue-200/60 text-zinc-600">
                    <span className="font-bold text-blue-900">LinkedIn</span>
                    <span>{liStats.synced_count}/{liStats.batch_size} synced</span>
                    <span>•</span>
                    <span>med {liStats.median_impressions.toLocaleString()}</span>
                    <span>•</span>
                    <span className="inline-flex items-center gap-0.5 text-amber-700 font-semibold">
                      <Flame size={11} className="text-amber-500" />
                      {liStats.outlier_count}
                    </span>
                    {liStats.top_pillar && (
                      <>
                        <span>•</span>
                        <span className="truncate max-w-[140px]" title={liStats.top_pillar}>
                          {liStats.top_pillar}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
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
              </>
            )}

            {(insights?.stale_draft_count ?? 0) > 0 && (
              <div className="flex items-center gap-1 text-amber-700 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-md font-medium">
                <Clock size={12} />
                {insights?.stale_draft_count} unposted draft
                {insights?.stale_draft_count === 1 ? "" : "s"} &gt; 3d
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={() => setIntroOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-xs font-semibold text-zinc-700 rounded-lg transition"
            >
              <Pin size={13} />
              X 4-Line Intro
            </button>

            <button
              onClick={() => setLiOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-xs font-semibold text-zinc-700 rounded-lg transition"
            >
              <Briefcase size={13} />
              LinkedIn Kit
            </button>

            <button
              onClick={handleSyncMetrics}
              disabled={isSyncing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg transition disabled:opacity-50"
            >
              <RefreshCw size={13} className={isSyncing ? "animate-spin" : ""} />
              {isSyncing ? "Syncing..." : "Sync Metrics"}
            </button>
          </div>
        </div>
      </div>

      {/* X 4-Line Pinned Intro Modal */}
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
                  <Pin size={16} /> X 4-Line Pinned Intro Generator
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
                      onClick={() => handleCopy(text, `intro-${idx}`)}
                      className="shrink-0 p-1.5 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 rounded-lg transition"
                      title="Copy intro"
                    >
                      {copiedKey === `intro-${idx}` ? (
                        <Check size={14} />
                      ) : (
                        <Copy size={14} />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* LinkedIn Profile Kit Modal */}
      {liOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-zinc-900/40 backdrop-blur-sm"
            onClick={() => setLiOpen(false)}
          />
          <div className="relative bg-white rounded-2xl border border-zinc-200 shadow-2xl w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-zinc-900 flex items-center gap-2">
                  <Briefcase size={16} /> LinkedIn Profile Kit
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Headlines, fold-hooked About section, and Featured ideas.
                </p>
              </div>
              <button
                onClick={() => setLiOpen(false)}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 rounded-lg hover:bg-zinc-100"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3">
              <input
                value={liInputs.proofPoint}
                onChange={(e) =>
                  setLiInputs((s) => ({ ...s, proofPoint: e.target.value }))
                }
                placeholder="Concrete proof / number (optional)"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <input
                value={liInputs.whoYouHelp}
                onChange={(e) =>
                  setLiInputs((s) => ({ ...s, whoYouHelp: e.target.value }))
                }
                placeholder="Who you help (optional)"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <input
                value={liInputs.uniqueAngle}
                onChange={(e) =>
                  setLiInputs((s) => ({ ...s, uniqueAngle: e.target.value }))
                }
                placeholder="Specific/contrarian workflow angle (optional)"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <input
                value={liInputs.featuredGoal}
                onChange={(e) =>
                  setLiInputs((s) => ({ ...s, featuredGoal: e.target.value }))
                }
                placeholder="Featured CTA goal (e.g. demo calls, newsletter, DMs)"
                className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-lg outline-none focus:ring-2 focus:ring-zinc-900"
              />
            </div>

            <button
              onClick={handleGenerateLiKit}
              disabled={isGeneratingLi}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-zinc-900 text-white text-xs font-semibold rounded-xl hover:bg-zinc-800 transition disabled:opacity-50"
            >
              <Sparkles
                size={14}
                className={isGeneratingLi ? "animate-spin" : ""}
              />
              {isGeneratingLi
                ? "Generating LinkedIn kit..."
                : "Generate Headline, About & Featured"}
            </button>

            {liKit && (
              <div className="space-y-4 pt-2">
                {liKit.headlines.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider">
                      Headline Variants (&le; 220 chars)
                    </span>
                    {liKit.headlines.map((h, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-zinc-200 bg-zinc-50 flex items-start justify-between gap-3"
                      >
                        <p className="text-xs text-zinc-800 leading-relaxed">{h}</p>
                        <button
                          onClick={() => handleCopy(h, `li-h-${idx}`)}
                          className="shrink-0 p-1.5 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 rounded-lg transition"
                          title="Copy headline"
                        >
                          {copiedKey === `li-h-${idx}` ? (
                            <Check size={14} />
                          ) : (
                            <Copy size={14} />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {liKit.about && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider">
                        About Section
                      </span>
                      <button
                        onClick={() => handleCopy(liKit.about, "li-about")}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-600 hover:text-zinc-900"
                      >
                        {copiedKey === "li-about" ? (
                          <>
                            <Check size={12} /> Copied
                          </>
                        ) : (
                          <>
                            <Copy size={12} /> Copy
                          </>
                        )}
                      </button>
                    </div>
                    <div className="p-3 rounded-xl border border-zinc-200 bg-zinc-50">
                      <p className="text-xs text-zinc-800 whitespace-pre-wrap leading-relaxed">
                        {liKit.about}
                      </p>
                    </div>
                  </div>
                )}

                {liKit.featured_ideas.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider">
                      Featured Ideas
                    </span>
                    {liKit.featured_ideas.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-zinc-200 bg-zinc-50 space-y-1"
                      >
                        <p className="text-xs font-bold text-zinc-900">
                          {item.title}
                        </p>
                        <p className="text-xs text-zinc-600 leading-relaxed">
                          {item.angle}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

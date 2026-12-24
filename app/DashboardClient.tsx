'use client';

import { useState, useEffect } from 'react';
import NavigationLayout from '@/components/NavigationLayout';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  ListChecks,
  Plus,
  RefreshCw,
  Rss,
  Send,
  Settings,
  Trash2,
  X,
  Edit2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  Influencer,
  InfluencerPost,
  InfluencerSource,
  SourceType,
} from '@/lib/influencer/types';

interface AccountOption {
  id: string;
  platform: 'twitter' | 'linkedin';
  name: string;
  account_username: string;
  platform_user_id: string | null;
}

interface DashboardPayload {
  influencers: Influencer[];
  influencer: Influencer | null;
  sources: InfluencerSource[];
  queue: InfluencerPost[];
  posted: InfluencerPost[];
  accounts: {
    twitter: AccountOption[];
    linkedin: AccountOption[];
  };
}

interface OAuthNotice {
  status: string;
  platform: string;
  handle: string;
  message: string;
}

const DAY_LABELS = [
  { id: 0, label: 'Sun' },
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' },
];

function formatDateTime(iso: string | null, tz: string): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: tz || 'Asia/Kolkata',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

function getLivePostUrl(post: InfluencerPost): string | null {
  const id = post.platform_post_id;
  if (!id || id.startsWith('mock-')) return null;
  if (post.platform === 'twitter' && /^\d+$/.test(id)) {
    return `https://x.com/i/web/status/${id}`;
  }
  if (post.platform === 'linkedin' && id.startsWith('urn:li:')) {
    return `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}`;
  }
  return null;
}

export default function DashboardClient({
  initialData,
  oauthNotice,
}: {
  initialData: DashboardPayload;
  oauthNotice: OAuthNotice | null;
}) {
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [tab, setTab] = useState<'queue' | 'posted' | 'sources'>('queue');
  const [isRunning, setIsRunning] = useState(false);
  const [busyPostId, setBusyPostId] = useState<string | null>(null);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [seedStarter, setSeedStarter] = useState(true);
  const [isCreating, setIsCreating] = useState(false);

  // Add source form state
  const [sourceType, setSourceType] = useState<SourceType>('rss');
  const [sourceLabel, setSourceLabel] = useState('');
  const [sourceValue, setSourceValue] = useState('');
  const [isAddingSource, setIsAddingSource] = useState(false);

  // Settings form state (synced whenever active influencer changes)
  const inf = data.influencer;
  const [formLens, setFormLens] = useState(inf?.industry_lens || '');
  const [formVoice, setFormVoice] = useState(inf?.voice_rules || '');
  const [formTime, setFormTime] = useState(inf?.posting_times?.[0] || '09:00');
  const [formDays, setFormDays] = useState<number[]>(inf?.days_of_week || [1, 2, 3, 4, 5]);
  const [formTz, setFormTz] = useState(inf?.timezone || 'Asia/Kolkata');
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  useEffect(() => {
    setFormLens(inf?.industry_lens || '');
    setFormVoice(inf?.voice_rules || '');
    setFormTime(inf?.posting_times?.[0] || '09:00');
    setFormDays(inf?.days_of_week || [1, 2, 3, 4, 5]);
    setFormTz(inf?.timezone || 'Asia/Kolkata');
  }, [inf?.id, inf?.updated_at]);

  useEffect(() => {
    if (!oauthNotice) return;
    if (oauthNotice.status === 'success') {
      toast.success(`Connected ${oauthNotice.platform}${oauthNotice.handle ? ` (${oauthNotice.handle})` : ''}`);
    } else if (oauthNotice.status === 'error') {
      toast.error(oauthNotice.message || `Failed to connect ${oauthNotice.platform}`);
    }
    window.history.replaceState({}, '', '/');
  }, [oauthNotice]);

  const refresh = async (influencerId?: string) => {
    const id = influencerId || inf?.id;
    const url = id ? `/api/influencer?id=${encodeURIComponent(id)}` : '/api/influencer';
    const res = await fetch(url, { cache: 'no-store' });
    const json = await res.json();
    if (!res.ok || json.error) {
      throw new Error(json.error || 'Failed to refresh dashboard');
    }
    setData(json);
  };

  const handleCreate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const name = newName.trim() || 'Indian Startups Desk';
    try {
      setIsCreating(true);
      const res = await fetch('/api/influencer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, seedStarterFeeds: seedStarter }),
      });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || 'Failed to create');
      toast.success(`Created "${json.influencer.name}"`);
      setShowCreateModal(false);
      setNewName('');
      await refresh(json.influencer.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create influencer');
    } finally {
      setIsCreating(false);
    }
  };

  const handleRunNow = async () => {
    if (!inf) return;
    try {
      setIsRunning(true);
      const res = await fetch(`/api/influencer/${inf.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      await refresh(inf.id);
      if (!res.ok || !json.success) {
        toast.error(json.error || 'Run failed');
        return;
      }
      toast.success(
        `Drafted ${json.createdPosts.length} post(s) from "${json.pickedItem?.title || 'source'}"`
      );
      setTab('queue');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Run failed');
    } finally {
      setIsRunning(false);
    }
  };

  const handleToggleAutonomy = async () => {
    if (!inf) return;
    const next = inf.autonomy_mode === 'auto' ? 'review' : 'auto';
    try {
      const res = await fetch(`/api/influencer/${inf.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autonomy_mode: next }),
      });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || 'Failed to update mode');
      toast.success(next === 'auto' ? 'Switched to Auto-Post mode' : 'Switched to Review mode');
      await refresh(inf.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update mode');
    }
  };

  const handleSaveSettings = async () => {
    if (!inf) return;
    try {
      setIsSavingSettings(true);
      const res = await fetch(`/api/influencer/${inf.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          industry_lens: formLens,
          voice_rules: formVoice,
          posting_times: [formTime || '09:00'],
          days_of_week: formDays,
          timezone: formTz || 'Asia/Kolkata',
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || 'Failed to save');
      toast.success('Settings saved');
      await refresh(inf.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleUpdateAccountLink = async (platform: 'twitter' | 'linkedin', value: string) => {
    if (!inf) return;
    const body =
      platform === 'twitter'
        ? { twitter_account_id: value || null }
        : value
        ? {
            linkedin_account_id: value.split('|')[0],
            linkedin_platform_id: value.split('|')[1] || null,
          }
        : { linkedin_account_id: null, linkedin_platform_id: null };

    try {
      const res = await fetch(`/api/influencer/${inf.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || 'Failed to link account');
      toast.success('Account updated');
      await refresh(inf.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to link account');
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inf || !sourceValue.trim()) return;
    try {
      setIsAddingSource(true);
      const res = await fetch(`/api/influencer/${inf.id}/sources`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: sourceType,
          label: sourceLabel.trim() || sourceValue.trim(),
          url_or_query: sourceValue.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || 'Failed to add source');
      if (json.testResult?.error) {
        toast.error(`Added, but fetch failed: ${json.testResult.error}`);
      } else {
        toast.success(`Added feed (${json.testResult?.fetched ?? 0} items fetched)`);
      }
      setSourceLabel('');
      setSourceValue('');
      await refresh(inf.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add source');
    } finally {
      setIsAddingSource(false);
    }
  };

  const handleTestSource = async (sourceId: string) => {
    if (!inf) return;
    try {
      setBusySourceId(sourceId);
      const res = await fetch(`/api/influencer/${inf.id}/sources/${sourceId}/test`, { method: 'POST' });
      const json = await res.json();
      if (json.error) {
        toast.error(`Feed error: ${json.error}`);
      } else {
        toast.success(`OK — fetched ${json.fetched} items (${json.inserted} new)`);
      }
      await refresh(inf.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Test failed');
    } finally {
      setBusySourceId(null);
    }
  };

  const handleDeleteSource = async (sourceId: string) => {
    if (!inf || !confirm('Remove this source?')) return;
    try {
      setBusySourceId(sourceId);
      const res = await fetch(`/api/influencer/${inf.id}/sources/${sourceId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove source');
      toast.success('Source removed');
      await refresh(inf.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove source');
    } finally {
      setBusySourceId(null);
    }
  };

  const handlePostAction = async (
    postId: string,
    action: 'approve' | 'save' | 'delete' | 'next-topic' | 'publish-now'
  ) => {
    if (action === 'delete' && !confirm('Delete this post?')) return;
    try {
      setBusyPostId(postId);
      let res: Response;
      if (action === 'approve') {
        res = await fetch(`/api/influencer/posts/${postId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'ready' }),
        });
      } else if (action === 'save') {
        res = await fetch(`/api/influencer/posts/${postId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: editText }),
        });
      } else if (action === 'delete') {
        res = await fetch(`/api/influencer/posts/${postId}`, { method: 'DELETE' });
      } else if (action === 'next-topic') {
        res = await fetch(`/api/influencer/posts/${postId}/next-topic`, { method: 'POST' });
      } else {
        res = await fetch(`/api/influencer/posts/${postId}/publish-now`, { method: 'POST' });
      }
      const json = await res.json();
      if (!res.ok || json.error || json.success === false) {
        throw new Error(json.error || 'Action failed');
      }

      if (action === 'approve') toast.success('Approved — queued for publishing');
      if (action === 'save') {
        toast.success('Draft saved');
        setEditingPostId(null);
      }
      if (action === 'delete') toast.success('Deleted');
      if (action === 'next-topic') toast.success(`Swapped to "${json.pickedItem?.title || 'next topic'}"`);
      if (action === 'publish-now') toast.success('Published live!');
      await refresh(inf?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
      await refresh(inf?.id).catch(() => {});
    } finally {
      setBusyPostId(null);
    }
  };

  const handleDeleteInfluencer = async () => {
    if (!inf || !confirm(`Delete "${inf.name}" and all its feeds and drafts?`)) return;
    try {
      const res = await fetch(`/api/influencer/${inf.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete');
      toast.success('Deleted');
      const next = data.influencers.find((x) => x.id !== inf.id);
      await refresh(next?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete');
    }
  };

  // Empty state: 1-click setup
  if (!inf) {
    return (
      <NavigationLayout>
        <div className="max-w-lg mx-auto py-16">
          <div className="bg-white border border-zinc-200 rounded-2xl p-8 shadow-sm space-y-6">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
                Create an Industry Account
              </h1>
              <p className="text-sm text-zinc-500 mt-1.5">
                Feed in RSS, Google News, or Reddit RSS sources. AutoGrowth fetches articles, picks one sharp story, and drafts grounded X & LinkedIn posts.
              </p>
            </div>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-zinc-700 block mb-1.5">
                  Account Name
                </label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Indian Startups Desk"
                  className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl outline-none focus:ring-2 focus:ring-zinc-900"
                />
              </div>
              <label className="flex items-start gap-2.5 text-xs text-zinc-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={seedStarter}
                  onChange={(e) => setSeedStarter(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-300"
                />
                <span>
                  Seed 5 verified Indian startup feeds (YourStory, Inc42, Finshots, Entrackr, Google News)
                </span>
              </label>
              <button
                type="submit"
                disabled={isCreating}
                className="w-full py-2.5 bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-semibold rounded-xl transition disabled:opacity-50"
              >
                {isCreating ? 'Setting up & testing feeds...' : 'Create Account'}
              </button>
            </form>
          </div>
        </div>
      </NavigationLayout>
    );
  }

  const healthySources = data.sources.filter((s) => s.last_fetched_at && !s.last_error).length;
  const failedSourcesCount = data.sources.filter((s) => Boolean(s.last_error)).length;
  const draftCount = data.queue.filter((p) => p.status === 'draft').length;
  const readyCount = data.queue.filter((p) => p.status === 'ready').length;
  const failedCount = data.queue.filter((p) => p.status === 'failed').length;

  return (
    <NavigationLayout>
      <div className="max-w-5xl mx-auto space-y-6 pb-20">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-zinc-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Rss size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold text-zinc-900 tracking-tight">{inf.name}</h1>
                {data.influencers.length > 1 && (
                  <select
                    value={inf.id}
                    onChange={(e) => refresh(e.target.value)}
                    className="bg-zinc-100 text-xs font-semibold rounded-lg px-2 py-1 text-zinc-700 outline-none"
                  >
                    {data.influencers.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <p className="text-xs text-zinc-500 mt-0.5 line-clamp-1">
                {data.sources.length} feed(s) · {inf.posting_times?.[0] || '09:00'} {inf.timezone}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowCreateModal(true)}
              className="px-3 py-2 text-xs font-semibold bg-white border border-zinc-200 rounded-xl text-zinc-700 hover:bg-zinc-50 flex items-center gap-1"
            >
              <Plus size={14} /> New
            </button>
            <button
              onClick={handleToggleAutonomy}
              className={`px-3 py-2 text-xs font-semibold rounded-xl border transition ${
                inf.autonomy_mode === 'auto'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
              }`}
              title="Toggle between Review every draft vs Auto-post"
            >
              {inf.autonomy_mode === 'auto' ? 'Auto-Post' : 'Review Mode'}
            </button>
            <button
              onClick={handleRunNow}
              disabled={isRunning || data.sources.length === 0}
              className="px-4 py-2 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl flex items-center gap-2 disabled:opacity-50"
            >
              <RefreshCw size={14} className={isRunning ? 'animate-spin' : ''} />
              {isRunning ? 'Fetching & drafting...' : 'Run Now'}
            </button>
          </div>
        </div>

        {/* Last run error banner (real errors, never hidden) */}
        {inf.last_run_error && (
          <div
            className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
              inf.last_run_status === 'failed'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                {inf.last_run_status === 'failed' ? 'Last run failed' : 'Last run completed with feed warnings'}
              </p>
              <p className="break-words">{inf.last_run_error}</p>
            </div>
          </div>
        )}

        {/* Compact Status Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white p-3.5 rounded-xl border border-zinc-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Sources</span>
            <p className="text-sm font-bold text-zinc-900 mt-1">
              {healthySources}/{data.sources.length} healthy
            </p>
            {failedSourcesCount > 0 && (
              <p className="text-[11px] text-red-600 mt-0.5">{failedSourcesCount} with errors</p>
            )}
          </div>
          <div className="bg-white p-3.5 rounded-xl border border-zinc-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Queue</span>
            <p className="text-sm font-bold text-zinc-900 mt-1">
              {draftCount} draft · {readyCount} ready
            </p>
            {failedCount > 0 && (
              <p className="text-[11px] text-red-600 mt-0.5">{failedCount} failed</p>
            )}
          </div>
          <div className="bg-white p-3.5 rounded-xl border border-zinc-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Posted</span>
            <p className="text-sm font-bold text-zinc-900 mt-1">{data.posted.length}</p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {[inf.twitter_account_id && 'X', inf.linkedin_account_id && 'LinkedIn']
                .filter(Boolean)
                .join(' & ') || 'No accounts linked'}
            </p>
          </div>
          <div className="bg-white p-3.5 rounded-xl border border-zinc-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Last Run</span>
            <p className="text-sm font-bold text-zinc-900 mt-1">
              {inf.last_run_at ? formatDateTime(inf.last_run_at, inf.timezone) : 'Never'}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5 capitalize">
              {inf.last_run_status || 'Waiting'}
            </p>
          </div>
        </div>

        {/* 3 Tabs */}
        <div className="flex gap-1 border-b border-zinc-200">
          {(
            [
              { id: 'queue', label: 'Queue', count: data.queue.length, icon: ListChecks },
              { id: 'posted', label: 'Posted', count: data.posted.length, icon: CheckCircle2 },
              { id: 'sources', label: 'Sources & Voice', count: data.sources.length, icon: Settings },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
                  tab === item.id
                    ? 'border-zinc-900 text-zinc-900'
                    : 'border-transparent text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <Icon size={15} />
                {item.label}
                <span className="text-xs font-bold px-1.5 py-0.5 rounded-full bg-zinc-100 text-zinc-700">
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: QUEUE */}
        {tab === 'queue' && (
          <div className="space-y-4">
            {data.queue.length === 0 ? (
              <div className="bg-white border border-zinc-200 rounded-2xl py-14 px-6 text-center space-y-3">
                <Rss size={24} className="mx-auto text-zinc-400" />
                <h2 className="text-base font-bold text-zinc-900">Queue is empty</h2>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                  Click Run Now to fetch your active feeds, pick one sharp story, and draft grounded X & LinkedIn posts.
                </p>
                <button
                  onClick={handleRunNow}
                  disabled={isRunning || data.sources.length === 0}
                  className="px-4 py-2 bg-zinc-900 text-white text-xs font-semibold rounded-xl hover:bg-zinc-800 disabled:opacity-50"
                >
                  {isRunning ? 'Fetching & drafting...' : 'Run Now'}
                </button>
              </div>
            ) : (
              data.queue.map((post) => {
                const platform = post.platform === 'linkedin' ? 'linkedin' : 'twitter';
                const charLimit = platform === 'twitter' ? 280 : 3000;
                const isBusy = busyPostId === post.id;
                return (
                  <div
                    key={post.id}
                    className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4 shadow-sm"
                  >
                    {/* Header row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-100">
                      <div className="flex items-center gap-2.5 text-xs">
                        <div className="w-7 h-7 rounded-lg bg-zinc-100 flex items-center justify-center">
                          <PlatformIcon platform={platform} className="w-4 h-4" />
                        </div>
                        <span className="font-bold text-zinc-900">
                          {platform === 'linkedin' ? 'LinkedIn' : 'X'}
                        </span>
                        <span className="text-zinc-300">•</span>
                        <span className="text-zinc-600 flex items-center gap-1">
                          <Clock size={12} />
                          {formatDateTime(post.scheduled_for, inf.timezone)}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                            post.status === 'ready'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : post.status === 'failed'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : post.status === 'posting'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {post.status === 'ready'
                            ? 'Approved'
                            : post.status === 'failed'
                            ? 'Failed'
                            : post.status === 'posting'
                            ? 'Publishing'
                            : 'Needs Review'}
                        </span>
                        <button
                          onClick={() => handlePostAction(post.id, 'delete')}
                          disabled={isBusy}
                          className="p-1.5 text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                          title="Delete post"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Source grounding block */}
                    {post.source_url && (
                      <div className="bg-zinc-50 border border-zinc-200/70 rounded-xl px-3.5 py-2.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <a
                            href={post.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-zinc-900 hover:underline flex items-center gap-1.5 min-w-0"
                          >
                            <span className="truncate">{post.source_title || post.source_url}</span>
                            <ExternalLink size={12} className="shrink-0 text-zinc-400" />
                          </a>
                          {post.source_label && (
                            <span className="text-[10px] font-bold uppercase text-zinc-500 shrink-0">
                              {post.source_label}
                            </span>
                          )}
                        </div>
                        {post.pick_reason && (
                          <p className="text-[11px] text-zinc-500">{post.pick_reason}</p>
                        )}
                      </div>
                    )}

                    {/* Error banner */}
                    {post.error_message && (
                      <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-3 py-2 text-xs flex items-start gap-2">
                        <AlertCircle size={14} className="shrink-0 mt-0.5" />
                        <span>{post.error_message}</span>
                      </div>
                    )}

                    {/* Body / Editor */}
                    {editingPostId === post.id ? (
                      <div className="space-y-2.5">
                        <textarea
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          rows={platform === 'twitter' ? 4 : 8}
                          className="w-full p-3 text-sm text-zinc-800 border border-zinc-300 rounded-xl outline-none focus:ring-2 focus:ring-zinc-900"
                        />
                        <div className="flex items-center justify-between">
                          <span
                            className={`text-xs font-mono ${
                              editText.length > charLimit ? 'text-red-600 font-bold' : 'text-zinc-400'
                            }`}
                          >
                            {editText.length} / {charLimit}
                          </span>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setEditingPostId(null)}
                              className="px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 rounded-lg"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => handlePostAction(post.id, 'save')}
                              disabled={isBusy}
                              className="px-3.5 py-1.5 text-xs font-semibold bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 disabled:opacity-50"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-zinc-800 whitespace-pre-wrap leading-relaxed">
                        {post.content}
                      </p>
                    )}

                    {/* Actions */}
                    {editingPostId !== post.id && (
                      <div className="pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => {
                              setEditText(post.content);
                              setEditingPostId(post.id);
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 rounded-lg flex items-center gap-1.5"
                          >
                            <Edit2 size={13} /> Edit
                          </button>
                          <button
                            onClick={() => handlePostAction(post.id, 'next-topic')}
                            disabled={isBusy}
                            className="px-2.5 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <RefreshCw size={13} className={isBusy ? 'animate-spin' : ''} />
                            Try Next Topic
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          {post.status !== 'ready' && (
                            <button
                              onClick={() => handlePostAction(post.id, 'approve')}
                              disabled={isBusy}
                              className="px-3.5 py-1.5 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                            >
                              <Check size={13} /> Approve
                            </button>
                          )}
                          <button
                            onClick={() => handlePostAction(post.id, 'publish-now')}
                            disabled={
                              isBusy ||
                              (platform === 'twitter' ? !inf.twitter_account_id : !inf.linkedin_account_id)
                            }
                            title={
                              (platform === 'twitter' ? !inf.twitter_account_id : !inf.linkedin_account_id)
                                ? `Connect ${platform} in Sources & Voice first`
                                : 'Publish immediately'
                            }
                            className="px-3 py-1.5 text-xs font-semibold border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg flex items-center gap-1.5 disabled:opacity-40"
                          >
                            <Send size={12} /> Publish Now
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: POSTED */}
        {tab === 'posted' && (
          <div className="space-y-4">
            {data.posted.length === 0 ? (
              <div className="bg-white border border-zinc-200 rounded-2xl py-14 px-6 text-center space-y-2">
                <CheckCircle2 size={24} className="mx-auto text-zinc-300" />
                <h2 className="text-base font-bold text-zinc-900">Nothing published yet</h2>
                <p className="text-xs text-zinc-500">
                  Approved posts publish automatically via Trigger.dev every 15 minutes once due, or via Publish Now.
                </p>
              </div>
            ) : (
              data.posted.map((post) => {
                const platform = post.platform === 'linkedin' ? 'linkedin' : 'twitter';
                const liveUrl = getLivePostUrl(post);
                return (
                  <div key={post.id} className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <PlatformIcon platform={platform} className="w-4 h-4" />
                        <span className="font-bold">{platform === 'linkedin' ? 'LinkedIn' : 'X'}</span>
                        <span className="text-zinc-300">•</span>
                        <span className="text-zinc-500">
                          {formatDateTime(post.published_at || post.created_at, inf.timezone)}
                        </span>
                      </div>
                      {liveUrl && (
                        <a
                          href={liveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 hover:underline flex items-center gap-1 font-medium"
                        >
                          View live <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    <p className="text-sm text-zinc-800 whitespace-pre-wrap leading-relaxed">
                      {post.content}
                    </p>
                    {post.source_url && (
                      <a
                        href={post.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 underline underline-offset-2"
                      >
                        Source: {post.source_title || post.source_url}
                      </a>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 3: SOURCES & VOICE */}
        {tab === 'sources' && (
          <div className="space-y-6">
            {/* Sources */}
            <div className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-zinc-900">Feeds & Sources</h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Add RSS/Atom feeds, Google News search queries, or Reddit subreddit `.rss` feeds. Each source is checked on add.
                </p>
              </div>

              <form onSubmit={handleAddSource} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <select
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value as SourceType)}
                  className="sm:col-span-3 text-xs px-3 py-2 border border-zinc-200 rounded-xl bg-zinc-50 outline-none"
                >
                  <option value="rss">RSS / Atom URL</option>
                  <option value="google_news">Google News Query</option>
                  <option value="reddit_rss">Reddit Subreddit RSS</option>
                </select>
                <input
                  value={sourceLabel}
                  onChange={(e) => setSourceLabel(e.target.value)}
                  placeholder="Label (e.g. YourStory)"
                  className="sm:col-span-3 text-xs px-3 py-2 border border-zinc-200 rounded-xl bg-zinc-50 outline-none focus:bg-white focus:ring-1 focus:ring-zinc-900"
                />
                <input
                  value={sourceValue}
                  onChange={(e) => setSourceValue(e.target.value)}
                  placeholder={
                    sourceType === 'google_news'
                      ? 'e.g. ambient AI healthcare India'
                      : sourceType === 'reddit_rss'
                      ? 'e.g. indianstartups or full .rss URL'
                      : 'https://example.com/feed'
                  }
                  className="sm:col-span-4 text-xs px-3 py-2 border border-zinc-200 rounded-xl bg-zinc-50 outline-none focus:bg-white focus:ring-1 focus:ring-zinc-900"
                />
                <button
                  type="submit"
                  disabled={isAddingSource || !sourceValue.trim()}
                  className="sm:col-span-2 px-3 py-2 bg-zinc-900 text-white text-xs font-semibold rounded-xl hover:bg-zinc-800 disabled:opacity-50"
                >
                  {isAddingSource ? 'Checking...' : 'Add'}
                </button>
              </form>

              <div className="divide-y divide-zinc-100 border border-zinc-200/80 rounded-xl overflow-hidden">
                {data.sources.length === 0 ? (
                  <p className="text-xs text-zinc-400 p-4 text-center">No sources added yet.</p>
                ) : (
                  data.sources.map((src) => (
                    <div key={src.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              src.last_error
                                ? 'bg-red-500'
                                : src.last_fetched_at
                                ? 'bg-emerald-500'
                                : 'bg-zinc-300'
                            }`}
                          />
                          <span className="text-xs font-bold text-zinc-900">{src.label}</span>
                          <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500">
                            {src.type}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 truncate">{src.url_or_query}</p>
                        <p className="text-[11px] text-zinc-400">
                          {src.last_fetched_at
                            ? `${src.last_item_count} items · checked ${formatDateTime(src.last_fetched_at, inf.timezone)}`
                            : 'Not fetched yet'}
                        </p>
                        {src.last_error && (
                          <p className="text-[11px] text-red-600 font-medium">{src.last_error}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleTestSource(src.id)}
                          disabled={busySourceId === src.id}
                          className="px-2.5 py-1 text-xs font-semibold border border-zinc-200 rounded-lg hover:bg-zinc-50 disabled:opacity-50"
                        >
                          {busySourceId === src.id ? 'Testing...' : 'Test'}
                        </button>
                        <button
                          onClick={() => handleDeleteSource(src.id)}
                          disabled={busySourceId === src.id}
                          className="p-1.5 text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Lens, Voice & Schedule */}
            <div className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-bold text-zinc-900">Editorial Lens, Voice & Schedule</h2>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700 block">
                  Industry Lens (what stories to pick vs skip)
                </label>
                <textarea
                  value={formLens}
                  onChange={(e) => setFormLens(e.target.value)}
                  rows={3}
                  className="w-full text-xs p-3 border border-zinc-200 rounded-xl bg-zinc-50 focus:bg-white outline-none focus:ring-1 focus:ring-zinc-900 leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700 block">
                  Voice & Grounding Rules
                </label>
                <textarea
                  value={formVoice}
                  onChange={(e) => setFormVoice(e.target.value)}
                  rows={7}
                  className="w-full text-xs p-3 border border-zinc-200 rounded-xl bg-zinc-50 focus:bg-white outline-none focus:ring-1 focus:ring-zinc-900 leading-relaxed font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                <div>
                  <label className="text-xs font-semibold text-zinc-700 block mb-1.5">
                    Posting Time
                  </label>
                  <input
                    type="time"
                    value={formTime}
                    onChange={(e) => setFormTime(e.target.value)}
                    className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-xl bg-zinc-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-zinc-700 block mb-1.5">
                    Timezone
                  </label>
                  <input
                    value={formTz}
                    onChange={(e) => setFormTz(e.target.value)}
                    className="w-full text-xs px-3 py-2 border border-zinc-200 rounded-xl bg-zinc-50"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-zinc-700 block mb-1.5">
                    Days
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {DAY_LABELS.map((d) => {
                      const active = formDays.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() =>
                            setFormDays((prev) =>
                              prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id].sort()
                            )
                          }
                          className={`px-2 py-1 text-[11px] font-semibold rounded-lg border ${
                            active
                              ? 'bg-zinc-900 text-white border-zinc-900'
                              : 'bg-white text-zinc-600 border-zinc-200'
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  onClick={handleSaveSettings}
                  disabled={isSavingSettings}
                  className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-xl disabled:opacity-50"
                >
                  {isSavingSettings ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </div>

            {/* Connected Accounts */}
            <div className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-bold text-zinc-900">Connected Accounts</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(['twitter', 'linkedin'] as const).map((platform) => {
                  const list = data.accounts[platform];
                  const currentValue =
                    platform === 'twitter'
                      ? inf.twitter_account_id || ''
                      : inf.linkedin_account_id
                      ? `${inf.linkedin_account_id}|${inf.linkedin_platform_id || ''}`
                      : '';
                  return (
                    <div key={platform} className="p-4 border border-zinc-200 rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <PlatformIcon platform={platform} className="w-4 h-4" />
                          <span className="text-xs font-bold capitalize">
                            {platform === 'twitter' ? 'X / Twitter' : 'LinkedIn'}
                          </span>
                        </div>
                        <a
                          href={`/api/oauth/initiate?platform=${platform}&influencerId=${inf.id}&callbackUrl=/`}
                          className="text-xs font-semibold text-zinc-700 hover:text-zinc-900 underline"
                        >
                          {currentValue ? 'Reconnect' : 'Connect'}
                        </a>
                      </div>
                      <select
                        value={currentValue}
                        onChange={(e) => handleUpdateAccountLink(platform, e.target.value)}
                        className="w-full text-xs px-2.5 py-2 border border-zinc-200 rounded-lg bg-zinc-50 outline-none"
                      >
                        <option value="">-- Do not post to {platform === 'twitter' ? 'X' : 'LinkedIn'} --</option>
                        {list.map((acc) => {
                          const val =
                            platform === 'twitter'
                              ? acc.id
                              : `${acc.id}|${acc.platform_user_id || ''}`;
                          return (
                            <option key={val} value={val}>
                              {acc.name || acc.account_username}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Danger Zone */}
            <div className="border border-red-200 bg-red-50/50 rounded-2xl p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold text-red-900">Delete Account</p>
                <p className="text-[11px] text-red-700/80">
                  Removes &quot;{inf.name}&quot;, its feeds, and its queued drafts.
                </p>
              </div>
              <button
                onClick={handleDeleteInfluencer}
                className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-600 hover:text-white transition"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-zinc-900/40" onClick={() => setShowCreateModal(false)} />
          <form
            onSubmit={handleCreate}
            className="relative bg-white rounded-2xl border border-zinc-200 shadow-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900">New Industry Account</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-zinc-400 hover:text-zinc-700">
                <X size={16} />
              </button>
            </div>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Indian Fintech Desk"
              className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl outline-none focus:ring-2 focus:ring-zinc-900"
              required
            />
            <label className="flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
              <input
                type="checkbox"
                checked={seedStarter}
                onChange={(e) => setSeedStarter(e.target.checked)}
              />
              Seed 5 starter Indian startup feeds
            </label>
            <button
              type="submit"
              disabled={isCreating}
              className="w-full py-2.5 bg-zinc-900 text-white text-xs font-semibold rounded-xl hover:bg-zinc-800 disabled:opacity-50"
            >
              {isCreating ? 'Creating...' : 'Create'}
            </button>
          </form>
        </div>
      )}
    </NavigationLayout>
  );
}

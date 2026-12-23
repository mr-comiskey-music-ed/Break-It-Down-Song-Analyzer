import React, { useEffect, useState } from 'react';
import { Pause, Play, PlusCircle, RotateCcw } from 'lucide-react';
import { formatTimecode } from '../utils/musicTheory';

interface MiniTransportProps {
  /** Id of the video box. The bar appears only while that box is scrolled out of view. */
  watchId: string;
  enabled: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  sectionLabel?: string;
  onTogglePlay: () => void;
  onBack: () => void;
  onMarkSection: () => void;
}

/** Playback controls that stay in reach while students scroll down to rate their sections. */
export function MiniTransport({
  watchId,
  enabled,
  isPlaying,
  currentTime,
  duration,
  sectionLabel,
  onTogglePlay,
  onBack,
  onMarkSection,
}: MiniTransportProps) {
  const [videoHidden, setVideoHidden] = useState(false);

  useEffect(() => {
    const el = document.getElementById(watchId);
    if (!enabled || !el) {
      setVideoHidden(false);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVideoHidden(entry.intersectionRatio < 0.3), {
      threshold: [0, 0.3, 0.6],
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [watchId, enabled]);

  if (!enabled || !videoHidden) return null;

  return (
    <div
      role="group"
      aria-label="Playback controls"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-1.5rem)] flex items-center gap-2 p-1.5 pr-2 rounded-2xl bg-slate-900 text-white shadow-xl shadow-slate-900/25 border border-slate-700"
    >
      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
        className="w-10 h-10 shrink-0 rounded-xl bg-white text-slate-900 hover:bg-slate-200 flex items-center justify-center transition-colors cursor-pointer"
      >
        {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
      </button>
      <button
        type="button"
        onClick={onBack}
        aria-label="Back 5 seconds"
        title="Back 5 seconds (Left arrow)"
        className="h-10 px-2.5 shrink-0 rounded-xl hover:bg-slate-700 flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer"
      >
        <RotateCcw className="w-4 h-4" />
        <span className="hidden sm:inline">5 sec</span>
      </button>
      <div className="px-1 min-w-0 leading-tight">
        <p className="text-xs font-bold truncate max-w-[9rem]">{sectionLabel || 'No section here yet'}</p>
        <p className="text-xs text-slate-300 tabular-nums whitespace-nowrap">
          {formatTimecode(currentTime)}
          {duration > 0 ? ` / ${formatTimecode(duration)}` : ''}
        </p>
      </div>
      <button
        type="button"
        onClick={onMarkSection}
        aria-label={isPlaying ? 'Mark section' : 'Add section'}
        className={`h-10 px-3 shrink-0 rounded-xl flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer ${
          isPlaying ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
        }`}
      >
        <PlusCircle className="w-4 h-4" />
        <span className="hidden sm:inline">{isPlaying ? 'Mark Section' : 'Add Section'}</span>
      </button>
    </div>
  );
}

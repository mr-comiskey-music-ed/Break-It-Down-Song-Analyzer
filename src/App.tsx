import React, { useState, useEffect, useRef, useCallback } from 'react';
import { SongMetadata, SongSection, SectionType, SectionAnalysisData } from './types';
import { calculateSectionBars, SECTION_CONFIGS, recalculateSectionLabels } from './utils/musicTheory';
import { PRESET_SONGS } from './utils/genrePresets';
import {
  getActiveDemoExample,
  getDemoExampleBySlot,
  saveCurrentInputsAsDemo,
  hasCustomSavedDemo,
  resetDemoToDefault,
} from './utils/demoStorage';
import { parseSubmissionCode, extractYouTubeId, ShareState } from './utils/sharePayload';
import { parseBatch, BatchParseResult } from './utils/batchGrading';
import { useAppHistory } from './utils/useAppHistory';
import { encodeSubmission, decodeSubmission } from './utils/submissionCodec';
import { loadSaved, writeSaved, clearSaved } from './utils/autosave';
import { SaveIndicator, RestorePrompt, type SaveStatus } from './components/AutosaveUI';
import { lookupSongInfo } from './utils/songLookup';
import { Header } from './components/Header';
import { SongMetadataBoxes } from './components/SongMetadataBoxes';
import { YouTubePlayer } from './components/YouTubePlayer';
import { TimelineVisualizer } from './components/TimelineVisualizer';
import { SongSpiderChart } from './components/SongSpiderChart';
import { SectionDetailsList } from './components/SectionDetailsList';
import { SectionTypeModal } from './components/SectionTypeModal';
import { AddSectionChoiceModal } from './components/AddSectionChoiceModal';

import { TutorialModal } from './components/TutorialModal';
import { ShareEvaluationModal } from './components/ShareEvaluationModal';
import { BatchGradeModal } from './components/BatchGradeModal';
import { BatchReviewBar } from './components/BatchReviewBar';
import { MiniTransport } from './components/MiniTransport';
import { SongComparisonView } from './components/SongComparisonView';
import { CheckCircle2, Youtube } from 'lucide-react';

const BLANK_METADATA: SongMetadata = {
  title: '',
  artist: '',
  album: '',
  year: '',
  genre: '',
  timeSignature: '4/4',
  bpm: '',
  referenceBpm: 120,
  youtubeUrl: '',
  youtubeId: 'GlPlfCy1urI',
  videoDuration: 0,
};

const DEFAULT_METADATA: SongMetadata = {
  title: '',
  artist: '',
  album: '',
  year: '',
  genre: '',
  timeSignature: '4/4',
  bpm: '',
  referenceBpm: 120,
  youtubeUrl: '',
  youtubeId: 'GlPlfCy1urI',
  videoDuration: 0,
};

export default function App() {
  // Main Project State
  const [songMetadata, setSongMetadata] = useState<SongMetadata>(DEFAULT_METADATA);
  const [sections, setSections] = useState<SongSection[]>([]);
  const [studentName, setStudentName] = useState('');
  const [tapTempoUsed, setTapTempoUsed] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [newSongResetKey, setNewSongResetKey] = useState(0);
  const [comparedSong, setComparedSong] = useState<{
    songMetadata: SongMetadata;
    sections: SongSection[];
    studentName?: string;
  } | null>(null);

  // Undo / Redo History Engine
  const history = useAppHistory({
    songMetadata: DEFAULT_METADATA,
    sections: [],
    studentName: '',
  });

  // Keep history snapshot current
  const { setCurrentSnapshot, recordChange } = history;
  useEffect(() => {
    setCurrentSnapshot({
      songMetadata,
      sections,
      studentName,
      tapTempoUsed,
    });
  }, [songMetadata, sections, studentName, tapTempoUsed, setCurrentSnapshot]);

  // Helper to record history before user mutation
  const recordSnapshot = useCallback(() => {
    recordChange({
      songMetadata,
      sections,
      studentName,
      tapTempoUsed,
    });
  }, [songMetadata, sections, studentName, tapTempoUsed, recordChange]);

  // Slider drags, boundary drags and typing fire many updates in a row. Record only one
  // undo step per burst of edits to the same thing (a pause of 800ms starts a new step).
  const lastEditRef = useRef<{ key: string; time: number } | null>(null);
  const recordSnapshotCoalesced = (key: string) => {
    const now = Date.now();
    const last = lastEditRef.current;
    lastEditRef.current = { key, time: now };
    if (last && last.key === key && now - last.time < 800) return;
    recordSnapshot();
  };

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3000);
  }, []);

  // Undo / Redo Handlers
  const handleUndo = useCallback(() => {
    const prev = history.undo();
    lastEditRef.current = null;
    if (prev) {
      setSongMetadata(prev.songMetadata);
      setSections(prev.sections);
      setTapTempoUsed(prev.tapTempoUsed ?? false);
      if (prev.songMetadata.videoDuration) {
        setDuration(prev.songMetadata.videoDuration);
      }
      showToast('Undo applied');
    }
  }, [history, showToast]);

  const handleRedo = useCallback(() => {
    const next = history.redo();
    lastEditRef.current = null;
    if (next) {
      setSongMetadata(next.songMetadata);
      setSections(next.sections);
      setTapTempoUsed(next.tapTempoUsed ?? false);
      if (next.songMetadata.videoDuration) {
        setDuration(next.songMetadata.videoDuration);
      }
      showToast('Redo applied');
    }
  }, [history, showToast]);

  // Global Keyboard Shortcuts (Ctrl+Z / Cmd+Z, Ctrl+Shift+Z / Cmd+Shift+Z / Ctrl+Y)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable;

      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const modifier = isMac ? e.metaKey : e.ctrlKey;

      if (modifier && (e.key === 'z' || e.key === 'Z')) {
        if (e.shiftKey) {
          e.preventDefault();
          handleRedo();
        } else if (!isInput) {
          e.preventDefault();
          handleUndo();
        }
      } else if (modifier && (e.key === 'y' || e.key === 'Y')) {
        if (!isInput) {
          e.preventDefault();
          handleRedo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  // Player state
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  // Modals & UI state
  const [isInitialGuideOpen, setIsInitialGuideOpen] = useState(false);
  const [isTutorialOpen, setIsTutorialOpen] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [tutorialKeepsWork, setTutorialKeepsWork] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isSectionTypeModalOpen, setIsSectionTypeModalOpen] = useState(false);
  const [isAddChoiceModalOpen, setIsAddChoiceModalOpen] = useState(false);
  const [targetModalTimecode, setTargetModalTimecode] = useState(0);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [isLoadingAutoFill, setIsLoadingAutoFill] = useState(false);
  const [isSharedView, setIsSharedView] = useState(false);
  const [hasCustomDemo, setHasCustomDemo] = useState(hasCustomSavedDemo());
  const [activeDemoSlot, setActiveDemoSlot] = useState<number | null>(null);

  useEffect(() => {
    if (!isTutorialOpen) return;
    const scrollToElement = (id: string) => {
      const el = document.getElementById(id);
      if (el) {
        const yOffset = -140; // larger offset for top header/padding so bouncing badge & top boundary are fully visible
        const y = el.getBoundingClientRect().top + window.pageYOffset + yOffset;
        window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      }
    };

    if (tutorialStep === 0 || tutorialStep === 4) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (tutorialStep === 1) {
      scrollToElement('tutorial-step-1');
    } else if (tutorialStep === 2) {
      scrollToElement('tutorial-step-2');
    } else if (tutorialStep === 3) {
      scrollToElement('tutorial-step-3');
    }
  }, [isTutorialOpen, tutorialStep]);

  // Number of times "+ Add Section" was clicked while paused
  const addSectionClickCountRef = useRef(0);

  // YouTube player controller handle
  const playerRefHandle = useRef<{
    seekTo: (seconds: number, play?: boolean) => void;
    togglePlay: () => void;
    play: () => void;
    pause: () => void;
  } | null>(null);

  // Clipboard for Section Analysis details (energy, rhythm, vocals, texture, instruments)
  const [copiedAnalysis, setCopiedAnalysis] = useState<SectionAnalysisData | null>(null);

  const handleCopyAnalysis = (sourceSection: SongSection) => {
    setCopiedAnalysis({
      energyLevel: sourceSection.energyLevel,
      rhythmicDrive: sourceSection.rhythmicDrive,
      vocalComplexity: sourceSection.vocalComplexity,
      hasVocals: sourceSection.hasVocals,
      textureDensity: sourceSection.textureDensity,
      instrumentationNotes: sourceSection.instrumentationNotes,
      modifiedScales: sourceSection.modifiedScales,
      sourceLabel: sourceSection.label,
    });
    showToast(`Copied analysis from ${sourceSection.label}`);
  };

  const handlePasteAnalysis = (targetSectionId: string) => {
    if (!copiedAnalysis) return;
    recordSnapshot();
    setSections((prev) =>
      prev.map((s) => {
        if (s.id !== targetSectionId) return s;
        return {
          ...s,
          energyLevel: copiedAnalysis.energyLevel,
          rhythmicDrive: copiedAnalysis.rhythmicDrive,
          vocalComplexity: copiedAnalysis.vocalComplexity,
          hasVocals: copiedAnalysis.hasVocals,
          textureDensity: copiedAnalysis.textureDensity,
          instrumentationNotes: copiedAnalysis.instrumentationNotes,
          // Ratings the student made on the copied section count here too
          modifiedScales: {
            energyLevel: !!(s.modifiedScales?.energyLevel || copiedAnalysis.modifiedScales?.energyLevel),
            rhythmicDrive: !!(s.modifiedScales?.rhythmicDrive || copiedAnalysis.modifiedScales?.rhythmicDrive),
            vocalComplexity: !!(s.modifiedScales?.vocalComplexity || copiedAnalysis.modifiedScales?.vocalComplexity),
            textureDensity: !!(s.modifiedScales?.textureDensity || copiedAnalysis.modifiedScales?.textureDensity),
          },
        };
      })
    );
    const target = sections.find((s) => s.id === targetSectionId);
    showToast(`Pasted analysis ${copiedAnalysis.sourceLabel ? `from ${copiedAnalysis.sourceLabel} ` : ''}into ${target?.label || 'section'}`);
  };

  // Check URL hash for shared assignment on load
  useEffect(() => {
    const hash = window.location.hash;
    if (hash && hash.includes('assignment=')) {
      const param = hash.split('assignment=')[1];
      if (param) {
        const decoded = parseSubmissionCode(param);
        if (decoded) {
          setSongMetadata(decoded.songMetadata);
          setSections(decoded.sections);
          setStudentName(decoded.studentName || '');
          setTapTempoUsed(decoded.tapTempoUsed ?? true);
          setIsSharedView(true);
          if (decoded.songMetadata.videoDuration) {
            setDuration(decoded.songMetadata.videoDuration);
          }
          return;
        }
      }
    }

    // If not a shared view, show the tutorial modal and load Demo 1 on first visit
    const visited = localStorage.getItem('song_form_guide_seen');
    if (!visited) {
      handleLoadExampleSong(true, 1);
      setTutorialStep(0);
      setIsTutorialOpen(true);
      localStorage.setItem('song_form_guide_seen', 'true');
    }
  }, []);

  // Update calculated bars across all sections whenever BPM or Time Signature changes
  useEffect(() => {
    if (sections.length === 0) return;

    setSections((prevSections) =>
      prevSections.map((sec) => {
        const secDuration = sec.endTime - sec.startTime;
        const calc = calculateSectionBars(
          secDuration,
          songMetadata.bpm,
          songMetadata.timeSignature,
          sec.type,
          songMetadata.referenceBpm
        );
        return {
          ...sec,
          calculatedBars: calc.bars,
          barExplanation: calc.explanation,
        };
      })
    );
  }, [songMetadata.bpm, songMetadata.timeSignature, songMetadata.referenceBpm]);

  // Handle URL change
  const handleUrlChange = (url: string, id: string) => {
    if (url !== songMetadata.youtubeUrl) recordSnapshotCoalesced('meta-youtubeUrl');
    const demo1Url = getDemoExampleBySlot(1).songMetadata.youtubeUrl;
    const demo2Url = getDemoExampleBySlot(2).songMetadata.youtubeUrl;
    if (url === demo1Url) {
      setActiveDemoSlot(1);
    } else if (url === demo2Url) {
      setActiveDemoSlot(2);
    } else {
      setActiveDemoSlot(null);
    }
    setSongMetadata((prev) => ({
      ...prev,
      youtubeUrl: url,
      youtubeId: id,
    }));
  };

  // Auto populate metadata from the YouTube video title and Apple's public song catalog
  const handleAutoPopulate = async () => {
    setIsLoadingAutoFill(true);
    try {
      const data = await lookupSongInfo({
        title: songMetadata.title,
        artist: songMetadata.artist,
        youtubeUrl: songMetadata.youtubeUrl,
      });

      if (data) {
        recordSnapshot();
        setSongMetadata((prev) => ({
          ...prev,
          title: data.title || prev.title,
          artist: data.artist || prev.artist,
          album: data.album || prev.album,
          year: data.year || prev.year,
          genre: data.genre || prev.genre,
          timeSignature: data.timeSignature || prev.timeSignature || '4/4',
          referenceBpm: data.referenceBpm || prev.referenceBpm,
        }));
      } else {
        showToast("Couldn't find that song. Type the details in by hand.");
      }
    } catch (err) {
      console.error('Error auto-populating song info:', err);
      showToast("Couldn't find that song. Type the details in by hand.");
    } finally {
      setIsLoadingAutoFill(false);
    }
  };

  // Counting section types for auto numbering
  const countSectionTypes = useCallback(() => {
    let verses = 0;
    let choruses = 0;
    let bridges = 0;
    let intros = 0;
    let outros = 0;
    let preChoruses = 0;

    sections.forEach((s) => {
      if (s.type === 'verse') verses++;
      if (s.type === 'chorus') choruses++;
      if (s.type === 'bridge') bridges++;
      if (s.type === 'intro') intros++;
      if (s.type === 'outro') outros++;
      if (s.type === 'pre_chorus') preChoruses++;
    });

    return { verses, choruses, bridges, intros, outros, preChoruses };
  }, [sections]);

  // Core Section Addition Logic:
  // User Requirement: If a section is added on top of an existing section span or in the middle of it,
  // end the previously existing section where the new section was created, ignore the 10s default length,
  // and extend the new section to the previously established next section's start point.
  const addSectionWithType = (
    type: SectionType,
    customLabel?: string,
    forcedStartTime?: number
  ) => {
    recordSnapshot();
    const counts = countSectionTypes();
    const sortedPrev = [...sections].sort((a, b) => a.startTime - b.startTime);
    const lastSection = sortedPrev.length > 0 ? sortedPrev[sortedPrev.length - 1] : null;

    let startTime = forcedStartTime !== undefined
      ? forcedStartTime
      : lastSection
        ? lastSection.endTime
        : (songMetadata.songStartTime || 0);

    if (startTime < 0) startTime = 0;
    startTime = Math.round(startTime * 10) / 10;

    // Determine label
    let label = customLabel || '';
    if (!label) {
      if (type === 'intro') {
        label = counts.intros === 0 ? 'Intro' : `Intro ${counts.intros + 1}`;
      } else if (type === 'verse') {
        label = `Verse ${counts.verses + 1}`;
      } else if (type === 'pre_chorus') {
        label = counts.preChoruses === 0 ? 'Pre-Chorus/Pre-Hook' : `Pre-Chorus/Pre-Hook ${counts.preChoruses + 1}`;
      } else if (type === 'chorus') {
        label = counts.choruses === 0 ? 'Chorus/Hook' : `Chorus/Hook ${counts.choruses + 1}`;
      } else if (type === 'bridge') {
        label = counts.bridges === 0 ? 'Bridge' : `Bridge ${counts.bridges + 1}`;
      } else if (type === 'outro') {
        label = counts.outros === 0 ? 'Outro' : `Outro ${counts.outros + 1}`;
      } else {
        label = 'Section';
      }
    }

    const defaultSecDuration = 20;
    const newId = `sec-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;

    setSections((prev) => {
      if (prev.length === 0) {
        let endTime = Math.round((startTime + defaultSecDuration) * 10) / 10;
        if (duration > 0 && endTime > duration + 30) {
          endTime = duration;
        }
        const calc = calculateSectionBars(
          endTime - startTime,
          songMetadata.bpm,
          songMetadata.timeSignature,
          type,
          songMetadata.referenceBpm
        );
        const newSec: SongSection = {
          id: newId,
          type,
          label,
          startTime,
          endTime,
          calculatedBars: calc.bars,
          barExplanation: calc.explanation,
          energyLevel: type === 'chorus' ? 8 : type === 'intro' ? 4 : 6,
          rhythmicDrive: type === 'chorus' ? 8 : 6,
          vocalComplexity: type === 'intro' ? 1 : 6,
          hasVocals: type !== 'intro',
          textureDensity: type === 'chorus' ? 7 : 4,
          instrumentationNotes: '',
          color: SECTION_CONFIGS[type]?.colorName || 'indigo',
        };
        return [newSec];
      }

      // Sort existing sections chronologically
      const currentSections = [...prev].sort((a, b) => a.startTime - b.startTime);

      // Case 1: startTime falls strictly inside an existing section span (on top of or in the middle of it)
      const overlappingIndex = currentSections.findIndex(
        (s) => startTime > s.startTime && startTime < s.endTime
      );

      if (overlappingIndex !== -1) {
        const targetSec = { ...currentSections[overlappingIndex] };
        const originalTargetEndTime = targetSec.endTime;

        // End the previously existing section where the new section was created
        targetSec.endTime = startTime;
        const targetCalc = calculateSectionBars(
          targetSec.endTime - targetSec.startTime,
          songMetadata.bpm,
          songMetadata.timeSignature,
          targetSec.type,
          songMetadata.referenceBpm
        );
        targetSec.calculatedBars = targetCalc.bars;
        targetSec.barExplanation = targetCalc.explanation;

        // Ignore 10s default length and extend new section to the previously established next section's start point
        let newEndTime = originalTargetEndTime;
        if (newEndTime <= startTime) {
          newEndTime = Math.round((startTime + defaultSecDuration) * 10) / 10;
        }

        const newCalc = calculateSectionBars(
          newEndTime - startTime,
          songMetadata.bpm,
          songMetadata.timeSignature,
          type,
          songMetadata.referenceBpm
        );

        const newSec: SongSection = {
          id: newId,
          type,
          label,
          startTime,
          endTime: newEndTime,
          calculatedBars: newCalc.bars,
          barExplanation: newCalc.explanation,
          energyLevel: type === 'chorus' ? 8 : type === 'intro' ? 4 : 6,
          rhythmicDrive: type === 'chorus' ? 8 : 6,
          vocalComplexity: type === 'intro' ? 1 : 6,
          hasVocals: type !== 'intro',
          textureDensity: type === 'chorus' ? 7 : 4,
          instrumentationNotes: '',
          color: SECTION_CONFIGS[type]?.colorName || 'indigo',
        };

        const result = [...currentSections];
        result[overlappingIndex] = targetSec;
        result.splice(overlappingIndex + 1, 0, newSec);
        return result;
      }

      // Case 2: startTime is before an existing future section (gap or inserted before)
      const nextSectionIndex = currentSections.findIndex((s) => s.startTime > startTime);
      const prevSectionIndex = currentSections.reduce(
        (lastIdx, s, idx) => (s.startTime < startTime ? idx : lastIdx),
        -1
      );

      if (nextSectionIndex !== -1) {
        const nextSec = currentSections[nextSectionIndex];
        const newEndTime = nextSec.startTime;

        const result = [...currentSections];
        if (prevSectionIndex !== -1) {
          const prevSec = { ...result[prevSectionIndex] };
          if (prevSec.endTime < startTime) {
            prevSec.endTime = startTime;
            const prevCalc = calculateSectionBars(
              prevSec.endTime - prevSec.startTime,
              songMetadata.bpm,
              songMetadata.timeSignature,
              prevSec.type,
              songMetadata.referenceBpm
            );
            prevSec.calculatedBars = prevCalc.bars;
            prevSec.barExplanation = prevCalc.explanation;
            result[prevSectionIndex] = prevSec;
          }
        }

        const newCalc = calculateSectionBars(
          newEndTime - startTime,
          songMetadata.bpm,
          songMetadata.timeSignature,
          type,
          songMetadata.referenceBpm
        );

        const newSec: SongSection = {
          id: newId,
          type,
          label,
          startTime,
          endTime: newEndTime,
          calculatedBars: newCalc.bars,
          barExplanation: newCalc.explanation,
          energyLevel: type === 'chorus' ? 8 : type === 'intro' ? 4 : 6,
          rhythmicDrive: type === 'chorus' ? 8 : 6,
          vocalComplexity: type === 'intro' ? 1 : 6,
          hasVocals: type !== 'intro',
          textureDensity: type === 'chorus' ? 7 : 4,
          instrumentationNotes: '',
          color: SECTION_CONFIGS[type]?.colorName || 'indigo',
        };

        result.splice(nextSectionIndex, 0, newSec);
        return result;
      }

      // Case 3: startTime is at or after the last section (leading edge of timeline)
      const lastIndex = currentSections.length - 1;
      const lastSec = { ...currentSections[lastIndex] };

      if (startTime > lastSec.startTime) {
        lastSec.endTime = startTime;
        const lastCalc = calculateSectionBars(
          lastSec.endTime - lastSec.startTime,
          songMetadata.bpm,
          songMetadata.timeSignature,
          lastSec.type,
          songMetadata.referenceBpm
        );
        lastSec.calculatedBars = lastCalc.bars;
        lastSec.barExplanation = lastCalc.explanation;
        currentSections[lastIndex] = lastSec;
      }

      let newEndTime = Math.round((startTime + defaultSecDuration) * 10) / 10;
      if (duration > 0 && newEndTime > duration + 30) {
        newEndTime = duration;
      }

      const newCalc = calculateSectionBars(
        newEndTime - startTime,
        songMetadata.bpm,
        songMetadata.timeSignature,
        type,
        songMetadata.referenceBpm
      );

      const newSec: SongSection = {
        id: newId,
        type,
        label,
        startTime,
        endTime: newEndTime,
        calculatedBars: newCalc.bars,
        barExplanation: newCalc.explanation,
        energyLevel: type === 'chorus' ? 8 : type === 'intro' ? 4 : 6,
        rhythmicDrive: type === 'chorus' ? 8 : 6,
        vocalComplexity: type === 'intro' ? 1 : 6,
        hasVocals: type !== 'intro',
        textureDensity: type === 'chorus' ? 7 : 4,
        instrumentationNotes: '',
        color: SECTION_CONFIGS[type]?.colorName || 'indigo',
      };

      return [...currentSections, newSec];
    });

    setSelectedSectionId(newId);
  };

  // Main "+ Add Section" click handler
  const handleAddSectionMainClick = () => {
    // If video is currently playing, go straight to current playhead section modal
    if (isPlaying) {
      const roundedCurTime = Math.round(currentTime * 10) / 10;
      setTargetModalTimecode(roundedCurTime);
      setIsSectionTypeModalOpen(true);
      return;
    }

    // When video is not playing (blue/purple state), give user choice of current playhead or end of timeline
    setIsAddChoiceModalOpen(true);
  };

  // Mark section at current timestamp button
  const handleAddSectionAtCurrentTime = () => {
    const roundedCurTime = Math.round(currentTime * 10) / 10;
    setTargetModalTimecode(roundedCurTime);
    setIsSectionTypeModalOpen(true);
  };

  // First section start boundary adjustment
  const handleUpdateFirstSectionStart = (newTime: number) => {
    recordSnapshotCoalesced('first-start');
    setSections((prev) => {
      if (prev.length === 0) return prev;
      const updated = [...prev];
      const firstSec = { ...updated[0] };
      const safeStart = Math.min(firstSec.endTime - 0.5, Math.max(0, Math.round(newTime * 10) / 10));
      firstSec.startTime = Math.max(0, safeStart);

      const calc = calculateSectionBars(
        firstSec.endTime - firstSec.startTime,
        songMetadata.bpm,
        songMetadata.timeSignature,
        firstSec.type,
        songMetadata.referenceBpm
      );
      firstSec.calculatedBars = calc.bars;
      firstSec.barExplanation = calc.explanation;

      updated[0] = firstSec;
      return updated;
    });
  };

  // Last section end boundary adjustment
  const handleUpdateLastSectionEnd = (newTime: number) => {
    recordSnapshotCoalesced('last-end');
    setSections((prev) => {
      if (prev.length === 0) return prev;
      const updated = [...prev];
      const lastIdx = prev.length - 1;
      const lastSec = { ...updated[lastIdx] };
      const safeEnd = Math.max(lastSec.startTime + 0.5, Math.round(newTime * 10) / 10);
      lastSec.endTime = safeEnd;

      const calc = calculateSectionBars(
        lastSec.endTime - lastSec.startTime,
        songMetadata.bpm,
        songMetadata.timeSignature,
        lastSec.type,
        songMetadata.referenceBpm
      );
      lastSec.calculatedBars = calc.bars;
      lastSec.barExplanation = calc.explanation;

      updated[lastIdx] = lastSec;
      return updated;
    });
  };

  // Boundary adjustment
  const handleUpdateBoundary = (index: number, newTime: number) => {
    recordSnapshotCoalesced(`boundary-${index}`);
    setSections((prev) => {
      if (index < 0 || index >= prev.length - 1) return prev;
      const updated = [...prev];
      const leftSec = { ...updated[index] };
      const rightSec = { ...updated[index + 1] };

      const clampedTime = Math.max(
        leftSec.startTime + 0.5,
        Math.min(rightSec.endTime - 0.5, Math.round(newTime * 10) / 10)
      );

      leftSec.endTime = clampedTime;
      rightSec.startTime = clampedTime;

      // Recalculate bars for both sections
      const calcLeft = calculateSectionBars(
        leftSec.endTime - leftSec.startTime,
        songMetadata.bpm,
        songMetadata.timeSignature,
        leftSec.type,
        songMetadata.referenceBpm
      );
      leftSec.calculatedBars = calcLeft.bars;
      leftSec.barExplanation = calcLeft.explanation;

      const calcRight = calculateSectionBars(
        rightSec.endTime - rightSec.startTime,
        songMetadata.bpm,
        songMetadata.timeSignature,
        rightSec.type,
        songMetadata.referenceBpm
      );
      rightSec.calculatedBars = calcRight.bars;
      rightSec.barExplanation = calcRight.explanation;

      updated[index] = leftSec;
      updated[index + 1] = rightSec;
      return updated;
    });
  };

  // Update specific section
  const handleUpdateSection = (id: string, updatedFields: Partial<SongSection>) => {
    recordSnapshotCoalesced(`section-${id}-${Object.keys(updatedFields).sort().join(',')}`);
    setSections((prev) => {
      const updated = prev.map((s) => {
        if (s.id !== id) return s;
        const merged = { ...s, ...updatedFields };
        if (updatedFields.startTime !== undefined || updatedFields.endTime !== undefined) {
          const calc = calculateSectionBars(
            merged.endTime - merged.startTime,
            songMetadata.bpm,
            songMetadata.timeSignature,
            merged.type,
            songMetadata.referenceBpm
          );
          merged.calculatedBars = calc.bars;
          merged.barExplanation = calc.explanation;
        }
        if (updatedFields.type !== undefined && updatedFields.type !== 'custom') {
          merged.color = SECTION_CONFIGS[updatedFields.type]?.colorName || merged.color;
        }
        return merged;
      });
      if (updatedFields.type !== undefined) {
        return recalculateSectionLabels(updated);
      }
      return updated;
    });
  };

  // Update all sections of a given type
  const handleUpdateAllSectionsOfType = (sectionType: SectionType, color: string) => {
    recordSnapshot();
    setSections((prev) =>
      prev.map((s) => (s.type === sectionType ? { ...s, color } : s))
    );
  };

  // Delete section
  const handleDeleteSection = (id: string) => {
    recordSnapshot();
    setSections((prev) => prev.filter((s) => s.id !== id));
    if (selectedSectionId === id) {
      setSelectedSectionId(null);
    }
  };

  // Play from section start time
  const handlePlaySection = (section: SongSection) => {
    setSelectedSectionId(section.id);
    setCurrentTime(section.startTime);
    playerRefHandle.current?.seekTo(section.startTime, true);
  };

  // Load example song for tutorial
  const handleLoadExampleSong = (fullAnalysis: boolean, demoSlot: number = 1) => {
    recordSnapshot();
    setActiveDemoSlot(demoSlot);
    const demo = getDemoExampleBySlot(demoSlot);
    setSongMetadata(demo.songMetadata);
    setDuration(demo.songMetadata.videoDuration || 238);
    setTapTempoUsed(true);

    if (fullAnalysis && demo.sections && demo.sections.length > 0) {
      setSections(demo.sections);
      setSelectedSectionId(demo.sections[0]?.id || null);
      showToast(`Loaded Demo ${demoSlot}: "${demo.songMetadata.title || 'Demo'}" (${demo.songMetadata.bpm} BPM)`);
    } else {
      setSections([]);
      addSectionClickCountRef.current = 0;
      setSelectedSectionId(null);
    }
  };

  // Reset to blank project / New Song Analysis
  const handleNewSongAnalysis = () => {
    recordSnapshot();
    setActiveDemoSlot(null);
    setSongMetadata(BLANK_METADATA);
    setSections([]);
    addSectionClickCountRef.current = 0;
    setSelectedSectionId(null);
    setTapTempoUsed(false);
    setIsSharedView(false);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setNewSongResetKey((prev) => prev + 1);
    window.location.hash = '';
    showToast('Started New Song Analysis');
  };

  // Reset to blank project / New Song Analysis with confirmation
  const handleResetProject = () => {
    if (!window.confirm('Clear current entries and start a new song analysis?')) {
      return;
    }
    handleNewSongAnalysis();
  };

  // ---------- Batch grading (kept in memory only; nothing is stored) ----------
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const [batchText, setBatchText] = useState('');
  const [batchResult, setBatchResult] = useState<BatchParseResult | null>(null);
  const [review, setReview] = useState<{ order: number[]; pos: number } | null>(null);
  const [savedWorkspace, setSavedWorkspace] = useState<{
    songMetadata: SongMetadata;
    sections: SongSection[];
    studentName: string;
    tapTempoUsed: boolean;
    duration: number;
    isSharedView: boolean;
  } | null>(null);

  // Show a student's work in the main workspace (used for reviewing and for restoring)
  const loadWorkspace = (w: {
    songMetadata: SongMetadata;
    sections: SongSection[];
    studentName: string;
    tapTempoUsed: boolean;
    duration: number;
    isSharedView: boolean;
  }) => {
    setSongMetadata(w.songMetadata);
    setSections(w.sections);
    setStudentName(w.studentName);
    setTapTempoUsed(w.tapTempoUsed);
    setDuration(w.duration);
    setIsSharedView(w.isSharedView);
    setSelectedSectionId(null);
    setCurrentTime(0);
    setIsPlaying(false);
    history.resetHistory({ songMetadata: w.songMetadata, sections: w.sections, studentName: w.studentName });
  };

  const loadSubmission = (sub: ShareState) =>
    loadWorkspace({
      songMetadata: sub.songMetadata,
      sections: sub.sections,
      studentName: sub.studentName || '',
      tapTempoUsed: sub.tapTempoUsed ?? true,
      duration: sub.songMetadata.videoDuration || 0,
      isSharedView: true,
    });

  // ---------- Autosave (kept in this browser only; see utils/autosave.ts) ----------
  // Not used for shared assignment links or while the teacher steps through batch review. If an
  // earlier analysis was saved, ask before doing anything; autosave stays off until the student
  // answers, so a blank project can never overwrite saved work.
  const [restoreOffer, setRestoreOffer] = useState<{ state: ShareState; code: string; savedAt: number } | null>(() => {
    if (window.location.hash.includes('assignment=')) return null;
    const saved = loadSaved();
    const state = saved ? decodeSubmission(saved.code) : null;
    return saved && state ? { state, code: saved.code, savedAt: saved.savedAt } : null;
  });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const lastCodeRef = useRef<string>('');
  const autosaveOn = restoreOffer === null;
  const autosaveSnapshotRef = useRef({ songMetadata, sections, tapTempoUsed, activeDemoSlot });
  autosaveSnapshotRef.current = { songMetadata, sections, tapTempoUsed, activeDemoSlot };
  const autosavePausedRef = useRef(false);
  autosavePausedRef.current = review !== null || isSharedView;

  /** Is this a demo song exactly as it was loaded? (Bar counts are recalculated on load, so skip them.) */
  const isUntouchedDemo = () => {
    const cur = autosaveSnapshotRef.current;
    if (cur.activeDemoSlot === null) return false;
    const demo = getDemoExampleBySlot(cur.activeDemoSlot);
    const plain = (list: SongSection[]) =>
      JSON.stringify(list.map(({ calculatedBars, barExplanation, ...rest }) => rest));
    return (
      plain(cur.sections) === plain(demo.sections) &&
      JSON.stringify(cur.songMetadata) === JSON.stringify(demo.songMetadata)
    );
  };

  /** Would replacing the workspace throw away anything the student (or teacher) put there? */
  const hasSomethingToLose = () => {
    if (isUntouchedDemo()) return false;
    const { sections: s, songMetadata: m } = autosaveSnapshotRef.current;
    return s.length > 0 || [m.title, m.artist, m.album, m.year, m.genre, m.bpm, m.youtubeUrl].some((v) => v !== '');
  };

  /** Has the student built something, beyond just looking at a demo song? */
  const hasWorkNow = () => autosaveSnapshotRef.current.sections.length > 0 && !isUntouchedDemo();

  const handleLoadDemoFromMenu = (slot: number) => {
    if (
      hasSomethingToLose() &&
      !window.confirm('Open the demo? It will replace the song you are working on. You can press Undo to get your work back.')
    ) {
      return;
    }
    handleLoadExampleSong(true, slot);
  };

  const saveNow = () => {
    if (autosavePausedRef.current) return; // shared links and teacher review are not the student's work
    if (isUntouchedDemo()) return; // looking at a demo never erases the student's saved analysis
    if (!hasWorkNow()) {
      // The student cleared everything on purpose: don't offer the old analysis back next time.
      if (lastCodeRef.current) {
        clearSaved();
        lastCodeRef.current = '';
        setSaveStatus('idle');
      }
      return;
    }
    const cur = autosaveSnapshotRef.current;
    // The name is never saved: it is typed only when making the code to turn in.
    const code = encodeSubmission({
      songMetadata: cur.songMetadata,
      sections: cur.sections,
      tapTempoUsed: cur.tapTempoUsed,
    });
    if (code === lastCodeRef.current) return;
    if (writeSaved(code)) {
      lastCodeRef.current = code;
      setSaveStatus('saved');
      setSavedAt(Date.now());
    } else {
      setSaveStatus('failed');
    }
  };
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  const hasWorkRef = useRef(hasWorkNow);
  hasWorkRef.current = hasWorkNow;

  // Save shortly after the student stops changing things
  useEffect(() => {
    if (!autosaveOn) return;
    const timer = window.setTimeout(() => saveNowRef.current(), 1500);
    return () => window.clearTimeout(timer);
  }, [autosaveOn, songMetadata, sections, tapTempoUsed]);

  // Save right away when the tab is hidden or closed, so a quick close doesn't lose the last change
  useEffect(() => {
    if (!autosaveOn) return;
    const flush = () => saveNowRef.current();
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [autosaveOn]);

  // Only warn on leaving when the browser can't save (otherwise leaving is safe)
  useEffect(() => {
    if (saveStatus !== 'failed') return;
    const warn = (e: BeforeUnloadEvent) => {
      if (!hasWorkRef.current()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveStatus]);

  const handleRestoreSaved = () => {
    if (!restoreOffer) return;
    const s = restoreOffer.state;
    setActiveDemoSlot(null);
    loadWorkspace({
      songMetadata: s.songMetadata,
      sections: s.sections,
      studentName: '',
      tapTempoUsed: s.tapTempoUsed ?? true,
      duration: s.songMetadata.videoDuration || 0,
      isSharedView: false,
    });
    lastCodeRef.current = restoreOffer.code;
    setSavedAt(restoreOffer.savedAt);
    setSaveStatus('saved');
    setRestoreOffer(null);
  };

  const handleStartFresh = () => {
    clearSaved();
    lastCodeRef.current = '';
    setRestoreOffer(null);
  };

  const showReviewAt = (order: number[], pos: number) => {
    const entry = batchResult?.entries[order[pos]];
    if (!entry) return;
    loadSubmission(entry.submission);
    setReview({ order, pos });
  };

  const handleStartReview = (order: number[], start: number) => {
    if (!review) {
      // remember the teacher's own work so it can be restored afterwards
      setSavedWorkspace({ songMetadata, sections, studentName, tapTempoUsed, duration, isSharedView });
    }
    setIsBatchOpen(false);
    showReviewAt(order, start);
  };

  const handleExitReview = () => {
    if (savedWorkspace) loadWorkspace(savedWorkspace);
    setSavedWorkspace(null);
    setReview(null);
  };

  const reviewEntry = review && batchResult ? batchResult.entries[review.order[review.pos]] : null;

  const handleTogglePlay = () => {
    playerRefHandle.current?.togglePlay();
  };

  return (
    <div className="min-h-screen bg-slate-50/50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col font-['Plus_Jakarta_Sans'] antialiased relative">
      {/* Toast Notification Banner */}
      {toastMessage && (
        <div className="fixed top-18 right-4 z-50 animate-in fade-in slide-in-from-top-3 duration-200">
          <div className="bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 rounded-xl shadow-xl border border-slate-700/60 dark:border-slate-300 flex items-center gap-2.5 text-xs font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}

      {/* Top Header with Undo/Redo (Desktop) and Start/Stop (Mobile/Tablet) */}
      <Header
        onOpenTutorial={() => {
          // With work on screen, the tutorial walks through that work and leaves it alone.
          const keepWork = hasSomethingToLose();
          if (!keepWork) handleLoadExampleSong(true, 1);
          setTutorialKeepsWork(keepWork);
          setTutorialStep(0);
          setIsTutorialOpen(true);
        }}
        onOpenShare={() => setIsShareModalOpen(true)}
        onReset={handleResetProject}
        onLoadDemo={() => handleLoadDemoFromMenu(1)}
        onLoadSecondDemo={() => handleLoadDemoFromMenu(2)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        isSharedView={isSharedView}
        studentName={studentName}
        sectionCount={sections.length}
        hasCustomDemo={hasCustomDemo}
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        isShareButtonHighlighted={isTutorialOpen && tutorialStep === 4}
        statusSlot={<SaveIndicator status={saveStatus} savedAt={savedAt} />}
      />

      {restoreOffer && (
        <RestorePrompt savedAt={restoreOffer.savedAt} onRestore={handleRestoreSaved} onStartFresh={handleStartFresh} />
      )}

      {/* Main Workspace Layout */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 pb-24 space-y-5">
        {comparedSong ? (
          <SongComparisonView
            songA={{ metadata: songMetadata, sections, studentName }}
            songB={comparedSong}
            onClose={() => setComparedSong(null)}
          />
        ) : (
          <>
            {/* Video Player & Metadata - Combined Segmented Box */}
            <div 
              id="tutorial-step-1" 
              className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-4 sm:p-5 transition-all relative ${isTutorialOpen && tutorialStep === 1 ? 'ring-4 ring-amber-500/80 dark:ring-amber-400/80 shadow-2xl shadow-amber-500/25' : ''}`}
            >
              {isTutorialOpen && tutorialStep === 1 && (
                <div className="absolute -top-3.5 right-6 z-30 bg-amber-600 text-white text-[11px] font-bold px-3.5 py-1 rounded-full shadow-lg flex items-center gap-1.5 animate-bounce pointer-events-none">
                  <span>💡 Step 1</span>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                {/* Left Segment: YouTube Player & URL */}
                <div className="lg:col-span-5 bg-slate-50/70 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-700/60 flex flex-col justify-between h-full gap-4">
                  <div className="flex flex-col gap-4 flex-1">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Youtube className="w-4 h-4 text-red-500" />
                      <span>YouTube Video Player</span>
                    </h3>
                    <YouTubePlayer
                      youtubeUrl={songMetadata.youtubeUrl}
                      youtubeId={songMetadata.youtubeId}
                      onUrlChange={handleUrlChange}
                      currentTime={currentTime}
                      duration={duration}
                      isPlaying={isPlaying}
                      onTimeUpdate={setCurrentTime}
                      onDurationChange={setDuration}
                      onPlayingChange={setIsPlaying}
                      playerRefHandle={playerRefHandle}
                      isHighlighted={false}
                      isExampleSong={activeDemoSlot !== null}
                      standalone={false}
                      resetKey={newSongResetKey}
                    />
                  </div>
                </div>

                {/* Right Segment: Song Assignment Information */}
                <div className="lg:col-span-7 bg-slate-50/70 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-700/60 flex flex-col justify-between h-full gap-4">
                  <SongMetadataBoxes
                    metadata={songMetadata}
                    onChange={(updated) => {
                      recordSnapshotCoalesced(`meta-${Object.keys(updated).sort().join(',')}`);
                      setSongMetadata((prev) => ({ ...prev, ...updated }));
                    }}
                    onAutoPopulate={handleAutoPopulate}
                    isLoadingAutoFill={isLoadingAutoFill}
                    onTapTempoRecorded={() => setTapTempoUsed(true)}
                    onTapTempoReset={() => setTapTempoUsed(false)}
                    isHighlighted={false}
                    standalone={false}
                  />
                </div>
              </div>
            </div>

            {/* Horizontal Drag-and-Drop / Resizable Timeline Visualizer */}
            <div id="tutorial-step-2">
              <TimelineVisualizer
                sections={sections}
                currentTime={currentTime}
                duration={duration}
                isPlaying={isPlaying}
                bpm={songMetadata.bpm}
                timeSignature={songMetadata.timeSignature}
                referenceBpm={songMetadata.referenceBpm}
                onSectionClick={handlePlaySection}
                onSeek={(seconds) => {
                  setCurrentTime(seconds);
                  playerRefHandle.current?.seekTo(seconds, isPlaying);
                }}
                onAddSectionClick={handleAddSectionMainClick}
                onUpdateBoundary={handleUpdateBoundary}
                onUpdateFirstSectionStart={handleUpdateFirstSectionStart}
                onUpdateLastSectionEnd={handleUpdateLastSectionEnd}
                onDeleteSection={handleDeleteSection}
                onSelectSectionForDetails={setSelectedSectionId}
                selectedSectionId={selectedSectionId}
                isHighlighted={isTutorialOpen && tutorialStep === 2}
              />
            </div>

            {/* Section Detail Cards with Rating Sliders & Instrumentation */}
            <div id="tutorial-step-3">
              <SectionDetailsList
                sections={sections}
                genre={songMetadata.genre}
                timeSignature={songMetadata.timeSignature}
                bpm={songMetadata.bpm}
                selectedSectionId={selectedSectionId}
                currentTime={currentTime}
                isPlaying={isPlaying}
                onUpdateSection={handleUpdateSection}
                onUpdateAllSectionsOfType={handleUpdateAllSectionsOfType}
                onDeleteSection={handleDeleteSection}
                onPlaySection={handlePlaySection}
                onAddSectionClick={handleAddSectionMainClick}
                onCopyAnalysis={handleCopyAnalysis}
                onPasteAnalysis={handlePasteAnalysis}
                copiedAnalysis={copiedAnalysis}
                isHighlighted={isTutorialOpen && tutorialStep === 3}
              />
            </div>

            {/* Dynamic Song Sonic Profile Radar Summary (Average Intensity, Rhythmic Drive, Texture Density) */}
            <SongSpiderChart
              sections={sections}
              currentTime={currentTime}
              selectedSectionId={selectedSectionId}
              songTitle={songMetadata.title || 'Current Song'}
              artist={songMetadata.artist}
            />
          </>
        )}
      </main>

      <MiniTransport
        watchId="video-player-box"
        enabled={!comparedSong && !!songMetadata.youtubeId && !isTutorialOpen}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        sectionLabel={sections.find((s) => currentTime >= s.startTime && currentTime < s.endTime)?.label}
        onTogglePlay={handleTogglePlay}
        onBack={() => {
          const t = Math.max(0, currentTime - 5);
          setCurrentTime(t);
          playerRefHandle.current?.seekTo(t, isPlaying);
        }}
        onMarkSection={handleAddSectionMainClick}
      />

      {/* Modals & Guides */}
      <SectionTypeModal
        isOpen={isSectionTypeModalOpen}
        onClose={() => setIsSectionTypeModalOpen(false)}
        onSelectType={(type, customLabel) => addSectionWithType(type, customLabel, targetModalTimecode)}
        targetTimecode={targetModalTimecode}
        existingSectionCount={countSectionTypes()}
      />

      <AddSectionChoiceModal
        isOpen={isAddChoiceModalOpen}
        onClose={() => setIsAddChoiceModalOpen(false)}
        currentTime={currentTime}
        endOfTimelineTime={(() => {
          const sortedSecs = [...sections].sort((a, b) => a.startTime - b.startTime);
          const lastSec = sortedSecs.length > 0 ? sortedSecs[sortedSecs.length - 1] : null;
          return lastSec ? lastSec.endTime : (songMetadata.songStartTime || 0);
        })()}
        onChooseCurrent={() => {
          const roundedCurTime = Math.round(currentTime * 10) / 10;
          setTargetModalTimecode(roundedCurTime);
          setIsAddChoiceModalOpen(false);
          setIsSectionTypeModalOpen(true);
        }}
        onChooseEnd={() => {
          const sortedSecs = [...sections].sort((a, b) => a.startTime - b.startTime);
          const lastSec = sortedSecs.length > 0 ? sortedSecs[sortedSecs.length - 1] : null;
          const startAt = lastSec ? lastSec.endTime : (songMetadata.songStartTime || 0);
          setTargetModalTimecode(Math.round(startAt * 10) / 10);
          setIsAddChoiceModalOpen(false);
          setIsSectionTypeModalOpen(true);
        }}
      />

      <TutorialModal
        isOpen={isTutorialOpen}
        onClose={() => {
          setIsTutorialOpen(false);
          setTutorialStep(0);
        }}
        onSkip={() => {
          setIsTutorialOpen(false);
          setTutorialStep(0);
          // Only clear the page if it still shows the untouched demo
          if (!hasSomethingToLose()) handleNewSongAnalysis();
        }}
        onNewSong={handleNewSongAnalysis}
        onLoadExampleSong={handleLoadExampleSong}
        currentSongTitle={songMetadata.title}
        keepsWork={tutorialKeepsWork}
        currentStep={tutorialStep}
        onStepChange={setTutorialStep}
      />

      <ShareEvaluationModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        songMetadata={songMetadata}
        sections={sections}
        studentName={studentName}
        onStudentNameChange={setStudentName}
        tapTempoUsed={tapTempoUsed}
        onImportComparison={setComparedSong}
        onOpenBatchGrade={() => setIsBatchOpen(true)}
      />

      {/* Teacher: batch grading */}
      <BatchGradeModal
        isOpen={isBatchOpen}
        onClose={() => setIsBatchOpen(false)}
        text={batchText}
        onTextChange={setBatchText}
        result={batchResult}
        onGrade={() => setBatchResult(parseBatch(batchText))}
        onClear={() => {
          setBatchResult(null);
          setBatchText('');
        }}
        onReview={handleStartReview}
      />
      {reviewEntry && review && !isBatchOpen && (
        <BatchReviewBar
          entry={reviewEntry}
          position={review.pos}
          total={review.order.length}
          onPrev={() => showReviewAt(review.order, review.pos - 1)}
          onNext={() => showReviewAt(review.order, review.pos + 1)}
          onBackToList={() => setIsBatchOpen(true)}
          onExit={handleExitReview}
        />
      )}
    </div>
  );
}

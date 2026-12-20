import { ActionButton } from '@3gaspo/app-ui/ActionButton';
import { useLocalDay } from '@3gaspo/app-ui/useLocalDay';
import { formatDate } from '@3gaspo/app-ui/formats';
import { StateFeedback } from '../components/StateFeedback';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useData, useEditor } from '../providers/Providers';
import { entryFields } from '../lib/journal';
import { Smile, X, MessageSquare, Save } from 'lucide-react';

export const Home: React.FC<{ onNavigateToSettings: () => void }> = ({ onNavigateToSettings }) => {
  const { moods, entries, loading } = useData();
  const { drafts, pending, edit, commit, discard, keepChanges } = useEditor();
  const today = useLocalDay();
  const todayStr = new Intl.DateTimeFormat('en-CA').format(today);
  const todayEntry = entries[todayStr];
  const draft = drafts[todayStr];
  const note = draft?.note ?? todayEntry?.note ?? '';
  const selectedMoodId = todayEntry?.moodId ?? null;
  const currentMood = moods.find(m => m.id === selectedMoodId);
  const isSavingNote = !!pending[todayStr];
  const saveError = draft?.error;
  const setNote = (value: string) => {
    const fields = { moodId: draft ? draft.moodId : selectedMoodId, note: value };
    if (!isSavingNote && fields.moodId === selectedMoodId && value === entryFields(todayEntry).note) discard(todayStr);
    else edit(todayStr, fields, todayEntry);
  };
  const handleMoodSelect = async (moodId: string | null) => {
    await commit(todayStr, edit(todayStr, { moodId, note }, todayEntry));
  };
  const handleClearMood = () => handleMoodSelect(null);
  const handleSaveNote = async () => {
    if (draft && !draft.error) await commit(todayStr, draft);
  };

  const getTodayFormatted = () => {
    return formatDate(today, 'full');
  };

  return (
    <div className="space-y-6 pb-12 animate-fade-in" id="home-view">
      {/* Header section */}
      <header className="app-home-header">
        <h1 className="app-brand-title" id="home-title">
          Moody
        </h1>
      </header>
      <p className="ui-meta app-home-meta text-sm font-medium uppercase tracking-wider text-ui-muted" id="home-date">
        {getTodayFormatted()}
      </p>

      {/* Main card showing current mood state when selected */}
      {saveError && <StateFeedback kind="error" title={saveError}>
        <p className="whitespace-pre-wrap break-words">Saved note: {todayEntry?.note || 'None'}</p>
        {draft?.conflict && todayEntry && <>
          <p>Saved mood: {currentMood?.name ?? 'None'} · Draft mood: {moods.find(m => m.id === draft.moodId)?.name ?? 'None'}</p>
          <button type="button" disabled={isSavingNote} className="ui-button ui-button-secondary"
            onClick={() => keepChanges(todayStr, todayEntry)}>Keep my changes for review</button>
        </>}
        <button type="button" disabled={isSavingNote} className="ui-button ui-button-secondary" onClick={() => discard(todayStr)}>Discard draft</button>
      </StateFeedback>}
      {currentMood && (
        <div 
          className="mood-status shadow-sm border border-black/[0.03] dark:border-white/[0.03]"
          style={{
            backgroundColor: `${currentMood.color}15`,
            borderLeft: `8px solid ${currentMood.color}`
          }}
          id="today-mood-status-card"
        >
          <div className="mood-status__summary">
            <span 
              className="w-3 h-3 shrink-0 rounded-full shadow-inner"
              aria-hidden="true"
              style={{ backgroundColor: currentMood.color }}
            />
            <h2 className="mood-status__title text-ui-text">
              Feeling {currentMood.name}
            </h2>
          </div>
          <ActionButton
            type="button"
            scope="moody-today" onClick={handleClearMood}
            className="ui-button mood-status__clear flex items-center gap-1 text-red-500 hover:text-red-600 bg-red-500/10 hover:bg-red-500/20 rounded-full cursor-pointer shrink-0"
            id="clear-mood-btn"
          >
            <X className="w-3.5 h-3.5" />
            <span>Clear Mood</span>
          </ActionButton>
        </div>
      )}

      {/* Mood Palette Selection Section */}
      <div className="ui-section-card mood-palette bg-ui-section" id="mood-palette-section">
        <h2 className="ui-section-title" id="mood-palette-heading">
          Mood
        </h2>
        
        {loading && moods.length === 0 ? (
          <StateFeedback kind="loading" />
        ) : moods.length === 0 ? (
          <StateFeedback title="No moods">
            <ActionButton
              onClick={onNavigateToSettings}
              className="text-xs text-ui-ink underline"
            >
              Configure in Settings
            </ActionButton>
          </StateFeedback>
        ) : (
          <div className="mood-grid" id="mood-buttons-grid">
            {moods.map((mood) => {
              const isSelected = selectedMoodId === mood.id;
              return (
                <ActionButton
                  key={mood.id}
                  type="button"
                  aria-pressed={isSelected}
                  title={mood.name}
                  onClick={() => handleMoodSelect(mood.id)}
                  style={{ 
                    borderColor: isSelected ? mood.color : 'transparent',
                    backgroundColor: isSelected ? `${mood.color}15` : undefined
                  }}
                  scope="moody-today" className="mood-button relative border-2 ui-interactive-surface bg-ui-surface cursor-pointer group shadow-sm"
                  id={`mood-btn-${mood.id}`}
                >
                  <span 
                    className="mood-button__color rounded-full shadow-sm"
                    aria-hidden="true"
                    style={{ backgroundColor: mood.color }}
                  />
                  <span className="mood-button__name text-ui-text">
                    {mood.name}
                  </span>
                  {isSelected && (
                    <span 
                      className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full"
                      aria-hidden="true"
                      style={{ backgroundColor: mood.color }}
                    />
                  )}
                </ActionButton>
              );
            })}
          </div>
        )}
      </div>

      {/* Diary / Note Section */}
      <div className="ui-section-card bg-ui-section p-8 rounded-[32px] space-y-5" id="note-section">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <MessageSquare className="w-4 h-4 text-ui-muted" />
            <h3 className="ui-section-title text-[10px] font-bold uppercase tracking-widest text-ui-muted">
              Daily Note
            </h3>
          </div>
          {draft && (
            <ActionButton
              onClick={async () => { await commit(todayStr); }}
              disabled={isSavingNote}
              className="ui-button flex items-center space-x-1 text-xs font-bold text-ui-ink bg-ui-section px-3 py-1.5 rounded-full hover:bg-ui-ink/10 disabled:opacity-50 transition-transform cursor-pointer"
              id="save-note-btn"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingNote ? 'Saving…' : 'Save'}</span>
            </ActionButton>
          )}
        </div>

        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={handleSaveNote}
          placeholder="Add optional notes about your day here..."
          rows={4}
          className="ui-field w-full p-4 text-base rounded-2xl bg-ui-surface border border-ui-ink/10 text-ui-text placeholder-ui-ink/40 focus:outline-none focus:ring-2 focus:ring-ui-ink/20 resize-none shadow-sm"
          id="today-note-textarea"
        />
      </div>
    </div>
  );
};

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { MediaItem } from '../../types';
import { api, prefetchTitleDetails, searchLocalInstant } from '../../services/api';
import { useFocusable, useFocus } from '../focus/FocusContext';
import { isNativeAndroidApp } from '../../services/platform';
import {
  Search as SearchIcon,
  Delete,
  X,
  Film,
  Star,
  Clock,
  Trash2,
  TrendingUp,
  History,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown
} from 'lucide-react';

export interface SearchScreenProps {
  onSelectTitle: (item: MediaItem) => void;
  query: string;
  onQueryChange: (query: string) => void;
  results: MediaItem[];
  onResultsChange: (results: MediaItem[]) => void;
  profileId?: string;
  onSelectCardFocus?: (cardId: string) => void;
  recommendedTitles?: MediaItem[];
}

export const QWERTY_ROWS: Array<Array<{ key: string; label?: string; spanClass?: string }>> = [
  // Row 1: Numbers
  [
    { key: '1' }, { key: '2' }, { key: '3' }, { key: '4' }, { key: '5' },
    { key: '6' }, { key: '7' }, { key: '8' }, { key: '9' }, { key: '0' }
  ],
  // Row 2: QWERTYUIOP
  [
    { key: 'Q' }, { key: 'W' }, { key: 'E' }, { key: 'R' }, { key: 'T' },
    { key: 'Y' }, { key: 'U' }, { key: 'I' }, { key: 'O' }, { key: 'P' }
  ],
  // Row 3: ASDFGHJKL
  [
    { key: 'A' }, { key: 'S' }, { key: 'D' }, { key: 'F' }, { key: 'G' },
    { key: 'H' }, { key: 'J' }, { key: 'K' }, { key: 'L' }
  ],
  // Row 4: ZXCVBNM
  [
    { key: 'Z' }, { key: 'X' }, { key: 'C' }, { key: 'V' }, { key: 'B' },
    { key: 'N' }, { key: 'M' }
  ],
  // Row 5: Actions & Search
  [
    { key: 'SPACE', label: 'SPACE', spanClass: 'flex-[3]' },
    { key: 'BACKSPACE', label: '⌫', spanClass: 'flex-[1.5]' },
    { key: 'CLEAR', label: 'CLEAR', spanClass: 'flex-[1.5]' },
    { key: 'SEARCH', label: 'SEARCH', spanClass: 'flex-[2.5]' }
  ],
  // Row 6: Direction Keys
  [
    { key: 'ARROW_LEFT', label: '◄ LEFT', spanClass: 'flex-1' },
    { key: 'ARROW_UP', label: '▲ UP', spanClass: 'flex-1' },
    { key: 'ARROW_DOWN', label: '▼ DOWN', spanClass: 'flex-1' },
    { key: 'ARROW_RIGHT', label: '► RIGHT', spanClass: 'flex-1' }
  ]
];

const HISTORY_STORAGE_PREFIX = 'cinewave_search_history';
const memoryStorage: Record<string, string> = {};

function storageGet(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {}
  return memoryStorage[key] || null;
}

function storageSet(key: string, val: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, val);
      return;
    }
  } catch {}
  memoryStorage[key] = val;
}

function storageRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
      return;
    }
  } catch {}
  delete memoryStorage[key];
}

export function getSearchHistory(profileId: string = 'default'): string[] {
  try {
    const raw = storageGet(`${HISTORY_STORAGE_PREFIX}_${profileId}`) ||
                storageGet(HISTORY_STORAGE_PREFIX);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSearchHistoryWord(word: string, profileId: string = 'default'): string[] {
  const trimmed = word.trim();
  if (trimmed.length < 2) return getSearchHistory(profileId);

  try {
    const existing = getSearchHistory(profileId);
    const filtered = existing.filter((item) => item.toLowerCase() !== trimmed.toLowerCase());
    const updated = [trimmed, ...filtered].slice(0, 10);
    storageSet(`${HISTORY_STORAGE_PREFIX}_${profileId}`, JSON.stringify(updated));
    storageSet(HISTORY_STORAGE_PREFIX, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

export function clearSearchHistory(profileId: string = 'default'): void {
  storageRemove(`${HISTORY_STORAGE_PREFIX}_${profileId}`);
  storageRemove(HISTORY_STORAGE_PREFIX);
}

export const SearchScreen: React.FC<SearchScreenProps> = ({
  onSelectTitle,
  query,
  onQueryChange,
  results,
  onResultsChange,
  profileId = 'default',
  onSelectCardFocus,
  recommendedTitles = []
}) => {
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<string[]>(() => getSearchHistory(profileId));
  const { moveFocus, setFocusedKey } = useFocus();
  const searchReqIdRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultsRef = useRef<MediaItem[]>(results);
  resultsRef.current = results;
  const recommendedRef = useRef<MediaItem[]>(recommendedTitles);
  recommendedRef.current = recommendedTitles;

  // Reload history when profile changes
  useEffect(() => {
    setHistory(getSearchHistory(profileId));
  }, [profileId]);

  const executeLiveSearch = useCallback(
    async (rawQuery: string, saveHistory: boolean = false) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        if (searchAbortRef.current) searchAbortRef.current.abort();
        onResultsChange([]);
        setLoading(false);
        return;
      }

      if (saveHistory && trimmed.length >= 2) {
        setHistory(saveSearchHistoryWord(trimmed, profileId));
      }

      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
      }
      const controller = new AbortController();
      searchAbortRef.current = controller;
      const reqId = ++searchReqIdRef.current;

      const instantMatches = searchLocalInstant(trimmed, recommendedRef.current);
      if (instantMatches.length > 0 && resultsRef.current.length === 0) {
        onResultsChange(instantMatches);
      }
      setLoading(true);

      try {
        const liveRes = await api.search(trimmed, { signal: controller.signal });
        if (reqId !== searchReqIdRef.current) return;

        // Merge live API hits (ranked primary) with any extra local matches not yet returned
        const merged = new Map<string, MediaItem>();
        liveRes.forEach((item) => {
          if (item?.id) merged.set(String(item.id), item);
        });
        instantMatches.forEach((item) => {
          if (item?.id && !merged.has(String(item.id))) {
            merged.set(String(item.id), item);
          }
        });
        onResultsChange(Array.from(merged.values()));
      } catch (err: any) {
        if (err?.name !== 'AbortError' && reqId === searchReqIdRef.current) {
          console.error('Search error:', err);
          if (instantMatches.length > 0) {
            onResultsChange(instantMatches);
          }
        }
      } finally {
        if (reqId === searchReqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [onResultsChange, profileId]
  );

  // Instant type-ahead results (0ms local matches) + fast 120ms live API search BEFORE user finishes typing
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const trimmed = query.trim();
    if (!trimmed) {
      searchReqIdRef.current++;
      if (searchAbortRef.current) searchAbortRef.current.abort();
      onResultsChange([]);
      setLoading(false);
      return;
    }

    // Immediately show matching cached/recommended titles before finishing typing
    const instantMatches = searchLocalInstant(trimmed, recommendedRef.current);
    if (instantMatches.length > 0) {
      onResultsChange(instantMatches);
    }
    setLoading(true);

    debounceTimerRef.current = setTimeout(() => {
      executeLiveSearch(trimmed, false);
    }, 120);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [query, onResultsChange, executeLiveSearch]);

  const handleSubmitSearch = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const trimmed = query.trim();
    if (!trimmed) return;
    executeLiveSearch(trimmed, true);
  }, [query, executeLiveSearch]);

  const handleKeyPress = useCallback((key: string) => {
    if (key === 'SPACE') {
      onQueryChange(query + ' ');
    } else if (key === 'BACKSPACE') {
      onQueryChange(query.slice(0, -1));
    } else if (key === 'CLEAR') {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (searchAbortRef.current) searchAbortRef.current.abort();
      onQueryChange('');
      onResultsChange([]);
      setLoading(false);
    } else if (key === 'SEARCH') {
      handleSubmitSearch();
    } else if (key === 'ARROW_LEFT') {
      moveFocus('LEFT');
    } else if (key === 'ARROW_RIGHT') {
      if (results && results.length > 0) {
        setFocusedKey(`search-card-${results[0].id}`);
      } else {
        moveFocus('RIGHT');
      }
    } else if (key === 'ARROW_UP') {
      moveFocus('UP');
    } else if (key === 'ARROW_DOWN') {
      moveFocus('DOWN');
    } else {
      onQueryChange(query + key);
    }
  }, [query, results, onQueryChange, onResultsChange, handleSubmitSearch, moveFocus, setFocusedKey]);

  const handleSelectHistory = useCallback((term: string) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    onQueryChange(term);
    executeLiveSearch(term, true);
  }, [onQueryChange, executeLiveSearch]);

  const handleClearHistory = useCallback(() => {
    clearSearchHistory(profileId);
    setHistory([]);
  }, [profileId]);

  const handleSelectCard = useCallback((item: MediaItem) => {
    if (query.trim().length >= 2) {
      const updated = saveSearchHistoryWord(query.trim(), profileId);
      setHistory(updated);
    }
    if (onSelectCardFocus) {
      onSelectCardFocus(item.id);
    }
    onSelectTitle(item);
  }, [query, profileId, onSelectCardFocus, onSelectTitle]);

  return (
    <div className={`${isNativeAndroidApp() ? 'pt-12 sm:pt-14 pb-8 px-3 sm:px-5' : 'pt-16 sm:pt-20 pb-16 px-4 sm:px-6'} min-h-screen text-white select-none`}>
      {/* Website Mode: Clean, responsive full-width Netflix website search */}
      {!isNativeAndroidApp() ? (
        <div className="w-full max-w-7xl mx-auto space-y-6">
          {/* Top Search Input Bar */}
          <div className="w-full max-w-3xl mx-auto space-y-3">
            <SearchInputBox
              query={query}
              loading={loading}
              onQueryChange={onQueryChange}
              onSubmit={handleSubmitSearch}
              onClear={() => {
                onQueryChange('');
                onResultsChange([]);
              }}
            />

            {/* Quick Search History Chips */}
            {history.length > 0 && (
              <div className="flex items-center flex-wrap gap-2 pt-1 px-1">
                <span className="text-xs text-zinc-400 font-bold flex items-center gap-1.5 mr-1">
                  <History className="w-3.5 h-3.5 text-[#E50914]" />
                  Recent:
                </span>
                {history.slice(0, 8).map((term, i) => (
                  <HistoryChip
                    key={`quick-hist-${term}-${i}`}
                    term={term}
                    onSelect={() => handleSelectHistory(term)}
                  />
                ))}
                <button
                  tabIndex={-1}
                  onClick={handleClearHistory}
                  className="text-xs text-zinc-500 hover:text-red-400 cursor-pointer ml-auto transition-colors"
                >
                  Clear History
                </button>
              </div>
            )}
          </div>

          {/* Results Header */}
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
            <h3 className="text-base sm:text-lg font-bold text-zinc-200">
              {query ? `Results for "${query}"` : 'Browse Catalog & Recent Searches'}
            </h3>
            <span className="text-xs font-mono text-zinc-400 flex items-center gap-2">
              {loading && (
                <span className="inline-flex items-center gap-1 text-[#E50914] font-semibold">
                  <span className="w-2.5 h-2.5 rounded-full border-2 border-[#E50914] border-t-transparent animate-spin" />
                  Updating
                </span>
              )}
              <span>{query ? `${results.length} TITLES FOUND` : `${history.length} RECENT SEARCHES`}</span>
            </span>
          </div>

          {/* Results Grid / Live Auto-Results (Keep visible results mounted while live updating!) */}
          {results.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 p-1">
              {results.map((item, idx) => (
                <SearchResultCard
                  key={`search-card-${item.id}`}
                  item={item}
                  index={idx}
                  onSelect={() => handleSelectCard(item)}
                />
              ))}
            </div>
          ) : loading ? (
            <div className="py-24 flex flex-col items-center justify-center space-y-3">
              <div className="w-10 h-10 rounded-full border-3 border-[#E50914] border-t-transparent animate-spin" />
              <p className="text-xs font-mono text-zinc-400">Searching titles...</p>
            </div>
          ) : query.trim() ? (
            <div className="py-24 text-center space-y-2">
              <Film className="w-12 h-12 text-zinc-700 mx-auto" />
              <p className="text-sm font-semibold text-zinc-400">
                No matching titles found for "{query}".
              </p>
              <p className="text-xs text-zinc-500">Try searching by another title, actor, or genre.</p>
            </div>
          ) : (
            <div className="space-y-8">
              {history.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#E50914]" />
                      Recent Searches
                    </h4>
                    <button
                      onClick={handleClearHistory}
                      className="text-xs text-zinc-500 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear All
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                    {history.map((term, i) => (
                      <HistoryCard
                        key={`history-card-${term}-${i}`}
                        term={term}
                        index={i}
                        onSelect={() => handleSelectHistory(term)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {recommendedTitles.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[#E50914]" />
                    Explore Titles
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
                    {recommendedTitles.slice(0, 12).map((item, idx) => (
                      <SearchResultCard
                        key={`search-rec-${item.id}`}
                        item={item}
                        index={idx}
                        onSelect={() => handleSelectCard(item)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {history.length === 0 && recommendedTitles.length === 0 && (
                <div className="py-24 text-center text-zinc-500 text-sm">
                  Search for movies, TV shows, genres, actors, and directors.
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Android TV Mode: Always side-by-side 2-Column Layout with compact TV Keyboard on left */
        <div className="flex flex-row items-start gap-4 md:gap-6 w-full">
        {/* Left Column: TV Keyboard & Search Input Aside */}
        <div className="w-[280px] sm:w-[310px] md:w-[330px] flex-shrink-0 space-y-2.5">
          {/* Search Input Box with TV remote D-Pad focus */}
          <SearchInputBox
            query={query}
            loading={loading}
            onQueryChange={onQueryChange}
            onSubmit={handleSubmitSearch}
            onClear={() => {
              onQueryChange('');
              onResultsChange([]);
            }}
          />

          {/* Quick Search History Chips (if any recent searches exist) */}
          {history.length > 0 && (
            <div className="space-y-1.5 px-0.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 font-bold px-1">
                <span className="flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-[#E50914]" />
                  Recent Searches
                </span>
                <button
                  tabIndex={-1}
                  onClick={handleClearHistory}
                  className="text-[10px] text-zinc-500 hover:text-red-400 cursor-pointer"
                >
                  Clear History
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {history.slice(0, 5).map((term, i) => (
                  <HistoryChip
                    key={`quick-hist-${term}-${i}`}
                    term={term}
                    onSelect={() => handleSelectHistory(term)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Android TV QWERTY Keyboard (Always compact on left column) */}
          <div className="space-y-1.5">
            <div className="block bg-[#141414] border border-zinc-800 rounded-xl p-2 shadow-2xl space-y-1">
              {QWERTY_ROWS.map((row, rowIndex) => (
                <div key={`qwerty-row-${rowIndex}`} className="flex space-x-1 justify-center">
                  {row.map((item) => (
                    <KeyButton
                      key={`kb-${item.key}`}
                      char={item.key}
                      label={item.label}
                      spanClass={item.spanClass}
                      onPress={() => handleKeyPress(item.key)}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Search Results / Recent Searches / Recommendations (Always visible aside) */}
        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
            <h3 className="text-base font-bold text-zinc-200">
              {query ? `Results for "${query}"` : 'Browse Catalog & Recent Searches'}
            </h3>
            <span className="text-xs font-mono text-zinc-500">
              {query ? `${results.length} TITLES FOUND` : `${history.length} RECENT SEARCHES`}
            </span>
          </div>

          {results.length > 0 ? (
            /* Active Results Grid: Side-by-side multi-column poster cards */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 max-h-[calc(100vh-7.5rem)] overflow-y-auto no-scrollbar p-1">
              {results.map((item, idx) => (
                <SearchResultCard
                  key={`search-card-${item.id}`}
                  item={item}
                  index={idx}
                  onSelect={() => handleSelectCard(item)}
                />
              ))}
            </div>
          ) : loading ? (
            <div className="py-20 flex flex-col items-center justify-center space-y-3">
              <div className="w-8 h-8 rounded-full border-3 border-[#E50914] border-t-transparent animate-spin" />
              <p className="text-xs font-mono text-zinc-400">Searching catalog...</p>
            </div>
          ) : query.trim() ? (
            /* No Results for Query */
            <div className="py-20 text-center space-y-2">
              <Film className="w-12 h-12 text-zinc-700 mx-auto" />
              <p className="text-sm font-semibold text-zinc-400">
                No matching titles found for "{query}".
              </p>
              <p className="text-xs text-zinc-500">Try searching by another title, actor, or genre.</p>
            </div>
          ) : (
            /* Default State: Recent Searches Grid & Recommended Content */
            <div className="space-y-6">
              {history.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#E50914]" />
                      Search History
                    </h4>
                    <button
                      onClick={handleClearHistory}
                      className="text-xs text-zinc-500 hover:text-white flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear All
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {history.map((term, i) => (
                      <HistoryCard
                        key={`history-card-${term}-${i}`}
                        term={term}
                        index={i}
                        onSelect={() => handleSelectHistory(term)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Recommended / Trending Titles Row */}
              {recommendedTitles.length > 0 && (
                <div className="space-y-3 pt-2">
                  <h4 className="text-xs font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[#E50914]" />
                    Recommended for You
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {recommendedTitles.slice(0, 8).map((item, idx) => (
                      <SearchResultCard
                        key={`search-rec-${item.id}`}
                        item={item}
                        index={idx}
                        onSelect={() => handleSelectCard(item)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {history.length === 0 && recommendedTitles.length === 0 && (
                <div className="py-20 text-center text-zinc-500 text-sm">
                  Use your TV remote to select letters and search the catalog.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
};

/* Focusable Search Input Box with Explicit Submit Button */
const SearchInputBox: React.FC<{
  query: string;
  loading?: boolean;
  onQueryChange: (q: string) => void;
  onSubmit: () => void;
  onClear: () => void;
}> = ({ query, loading = false, onQueryChange, onSubmit, onClear }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const { moveFocus } = useFocus();
  const { ref, isFocused } = useFocusable({
    focusKey: 'search-input',
    groupId: 'search-header',
    onEnter: () => {
      if (query.trim()) {
        onSubmit();
      } else {
        inputRef.current?.focus();
      }
    }
  });

  useEffect(() => {
    if (!isNativeAndroidApp()) {
      const tid = setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => clearTimeout(tid);
    }
  }, []);

  return (
    <form
      ref={ref as any}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      onClick={() => inputRef.current?.focus()}
      className={`flex items-center gap-2 sm:gap-3 rounded-xl pl-3.5 sm:pl-4 pr-1.5 sm:pr-2 py-1.5 sm:py-2 transition-all tv-focusable ${
        isFocused
          ? 'bg-zinc-800 border-2 border-white ring-2 ring-white/50 shadow-xl'
          : 'bg-zinc-900 border border-zinc-700/80 shadow-inner focus-within:border-white/70 focus-within:bg-zinc-800/90'
      }`}
    >
      <SearchIcon className={`w-5 h-5 shrink-0 ${isFocused ? 'text-white' : 'text-[#E50914]'}`} />
      <input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        aria-label="Search movies, series, and actors"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            inputRef.current?.blur();
            moveFocus('DOWN');
          } else if (e.key === 'ArrowRight' && !query) {
            e.preventDefault();
            e.stopPropagation();
            moveFocus('RIGHT');
          } else if (e.key === 'Enter') {
            e.preventDefault();
            onSubmit();
          }
        }}
        placeholder="Search movies, series, genres, actors..."
        className="w-full min-w-0 bg-transparent text-white font-medium text-sm sm:text-base py-1.5 focus:outline-none placeholder:text-zinc-500 select-text"
      />
      {query && (
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            onClear();
            inputRef.current?.focus();
          }}
          className="text-zinc-400 hover:text-white p-1.5 rounded-lg hover:bg-zinc-700/60 transition-colors shrink-0"
          title="Clear Search"
          aria-label="Clear Search"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      <button
        type="submit"
        onClick={(e) => {
          e.stopPropagation();
        }}
        className="px-3.5 sm:px-5 py-2 rounded-lg bg-[#E50914] hover:bg-[#b80710] active:scale-95 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer shadow-md"
        aria-label="Search"
      >
        <SearchIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5]" />
        <span>{loading ? 'Searching' : 'Search'}</span>
      </button>
    </form>
  );
};

/* TV QWERTY Key Button Component */
const KeyButton: React.FC<{
  char: string;
  label?: string;
  spanClass?: string;
  onPress: () => void;
}> = ({ char, label, spanClass, onPress }) => {
  const isSpecial = char === 'SPACE' || char === 'BACKSPACE' || char === 'CLEAR' || char === 'SEARCH' || char.startsWith('ARROW_');
  const isSearch = char === 'SEARCH';
  const isDirection = char.startsWith('ARROW_');
  const { ref, isFocused } = useFocusable({
    focusKey: `kb-${char}`,
    groupId: 'tv-keyboard',
    onEnter: onPress
  });

  return (
    <button
      ref={ref}
      tabIndex={-1}
      onClick={onPress}
      className={`h-7 sm:h-8 rounded font-bold text-[11px] sm:text-xs flex items-center justify-center gap-1 transition-all tv-focusable ${
        spanClass || 'flex-1 min-w-[22px] max-w-[30px]'
      } ${
        isSearch
          ? 'bg-[#E50914] text-white hover:bg-red-700 font-black border border-red-600 shadow-md'
          : isDirection
          ? 'bg-zinc-800/90 text-zinc-200 border border-zinc-700/80 hover:bg-zinc-700 text-[10px]'
          : isSpecial
          ? 'bg-zinc-800 text-zinc-200 border border-zinc-700/80 px-1 text-[11px]'
          : 'bg-zinc-900 text-white border border-zinc-800'
      } ${isFocused ? 'tv-button-focused ring-2 ring-white scale-105 z-10' : 'hover:bg-zinc-700'}`}
    >
      {char === 'SPACE' ? (
        'SPACE'
      ) : char === 'BACKSPACE' ? (
        <span className="flex items-center gap-1">
          <Delete className="w-3.5 h-3.5" />
        </span>
      ) : char === 'CLEAR' ? (
        'CLEAR'
      ) : char === 'SEARCH' ? (
        <span className="flex items-center gap-1.5 font-black tracking-wide">
          <SearchIcon className="w-3.5 h-3.5 stroke-[2.5]" />
          SEARCH
        </span>
      ) : char === 'ARROW_LEFT' ? (
        <span className="flex items-center gap-1">
          <ChevronLeft className="w-3.5 h-3.5" />
          LEFT
        </span>
      ) : char === 'ARROW_UP' ? (
        <span className="flex items-center gap-1">
          <ChevronUp className="w-3.5 h-3.5" />
          UP
        </span>
      ) : char === 'ARROW_DOWN' ? (
        <span className="flex items-center gap-1">
          <ChevronDown className="w-3.5 h-3.5" />
          DOWN
        </span>
      ) : char === 'ARROW_RIGHT' ? (
        <span className="flex items-center gap-1">
          RIGHT
          <ChevronRight className="w-3.5 h-3.5" />
        </span>
      ) : (
        label || char
      )}
    </button>
  );
};

/* Quick History Pill Chip Component */
const HistoryChip: React.FC<{
  term: string;
  onSelect: () => void;
}> = ({ term, onSelect }) => {
  const { ref, isFocused } = useFocusable({
    focusKey: `hist-chip-${term}`,
    groupId: 'search-history-chips',
    onEnter: onSelect
  });

  return (
    <button
      ref={ref}
      onClick={onSelect}
      className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all tv-focusable ${
        isFocused
          ? 'bg-white text-black font-bold ring-2 ring-white scale-105'
          : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
      }`}
    >
      <Clock className="w-3 h-3 text-[#E50914]" />
      <span className="truncate max-w-[120px]">{term}</span>
    </button>
  );
};

/* Full Search History Card for Default Results Pane */
const HistoryCard: React.FC<{
  term: string;
  index: number;
  onSelect: () => void;
}> = ({ term, index, onSelect }) => {
  const { ref, isFocused } = useFocusable({
    focusKey: `hist-card-${index}`,
    groupId: 'search-history-cards',
    onEnter: onSelect
  });

  return (
    <div
      ref={ref}
      onClick={onSelect}
      className={`flex items-center justify-between p-3 rounded-xl bg-zinc-900 border border-zinc-800 cursor-pointer transition-all tv-focusable ${
        isFocused ? 'tv-focused ring-2 ring-white bg-zinc-800' : 'hover:bg-zinc-800/80'
      }`}
    >
      <div className="flex items-center space-x-2.5 truncate">
        <Clock className="w-4 h-4 text-[#E50914] shrink-0" />
        <span className="text-xs font-bold text-white truncate">{term}</span>
      </div>
      <SearchIcon className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
    </div>
  );
};

/* Search Result Poster Card */
const SearchResultCard: React.FC<{
  item: MediaItem;
  index: number;
  onSelect: () => void;
}> = ({ item, index, onSelect }) => {
  const { ref, isFocused } = useFocusable({
    focusKey: `search-card-${item.id}`,
    groupId: 'search-results',
    onEnter: onSelect
  });

  return (
    <div
      ref={ref}
      onClick={onSelect}
      onMouseEnter={() => prefetchTitleDetails(item.id, item.type)}
      className={`relative aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 cursor-pointer tv-focusable transition-all duration-200 ${
        isFocused ? 'tv-focused ring-4 ring-white scale-105 z-10' : 'hover:scale-102'
      }`}
    >
      {item.poster ? (
        <img
          src={item.poster}
          alt={item.title}
          className="w-full h-full object-cover"
          loading="lazy"
          decoding="async"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-zinc-900 text-zinc-500 text-xs text-center p-2 font-bold">
          {item.title}
        </div>
      )}

      {item.rating && (
        <div className="absolute top-1.5 right-1.5 bg-black/80 backdrop-blur-md px-1.5 py-0.5 rounded text-[9px] font-bold text-amber-400 flex items-center">
          <Star className="w-2.5 h-2.5 fill-amber-400 mr-0.5" />
          {item.rating}
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black via-black/80 to-transparent">
        <p className="text-[11px] font-bold text-white truncate">{item.title}</p>
        <p className="text-[9px] font-mono text-zinc-400">{item.year || item.type?.toUpperCase()}</p>
      </div>
    </div>
  );
};

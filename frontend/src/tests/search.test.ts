import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { searchLocalInstant, api } from '../services/api';
import { MediaItem } from '../types';

describe('Search Bar, Submit Button, Instant Type-Ahead & Serverless Search API', () => {
  it('returns instant local matches synchronously before user finishes typing', () => {
    const samplePool: MediaItem[] = [
      { id: '27205', title: 'Inception', type: 'movie', poster: 'https://image.tmdb.org/t/p/w342/p1.jpg' },
      { id: '155', title: 'The Dark Knight', type: 'movie', poster: 'https://image.tmdb.org/t/p/w342/p2.jpg' },
      { id: '550', title: 'Fight Club', type: 'movie', overview: 'An insomniac office worker forms a secret club.' },
      { id: '999001', title: 'Random Drama', type: 'movie', overview: 'Inspired by inception of ideas' }
    ];

    expect(searchLocalInstant('', samplePool)).toEqual([]);
    expect(searchLocalInstant('   ', samplePool)).toEqual([]);

    // 1-character prefix match
    const singleChar = searchLocalInstant('i', samplePool);
    expect(singleChar.some((m) => m.id === '27205')).toBe(true);

    // Partial prefix before user finishes typing "Inception" -> exact title prefix ranks before overview substring match
    const prefixHits = searchLocalInstant('incep', samplePool);
    expect(prefixHits.length).toBeGreaterThanOrEqual(1);
    expect(prefixHits[0].title).toBe('Inception');

    // Word-start match ("kni" matches "The Dark Knight")
    const wordHits = searchLocalInstant('kni', samplePool);
    expect(wordHits.some((m) => m.title === 'The Dark Knight')).toBe(true);
  });

  it('returns empty array for whitespace query and live TMDB results for partial queries via api.search', async () => {
    expect(await api.search('   ')).toEqual([]);

    const res1 = await api.search('incep');
    expect(Array.isArray(res1)).toBe(true);
    expect(res1.length).toBeGreaterThan(0);
    expect(res1.some((item) => item.title.toLowerCase().includes('inception'))).toBe(true);

    // Second lookup for identical query hits searchCache quickly
    const t0 = Date.now();
    const resCached = await api.search('INCEP');
    expect(resCached).toEqual(res1);
    expect(Date.now() - t0).toBeLessThan(50);
  });

  it('exposes Vercel serverless /api/v1/catalog/search.js with person credits and short-prefix support', () => {
    const searchApiPath = path.resolve(__dirname, '../../api/v1/catalog/search.js');
    const searchApi = fs.readFileSync(searchApiPath, 'utf-8');

    expect(searchApi).toContain('export default async function handler');
    expect(searchApi).toContain('/search/multi');
    expect(searchApi).toContain('/search/movie');
    expect(searchApi).toContain("item.media_type === 'person'");
    expect(searchApi).toContain('known_for');
    expect(searchApi).toContain('Cache-Control');
  });

  it('removes dead 401 TMDB keys across frontend/backend search & catalog services', () => {
    const deadKeys = [
      '4113f36a5fa39233075242c75e340294',
      'b86ae9481977e13e00e0fe7ce13a9ba0',
      '15d2ade0fe30e38371f7d329acfb97d5'
    ];
    const filesToCheck = [
      path.resolve(__dirname, '../services/api.ts'),
      path.resolve(__dirname, '../../api/v1/catalog/home.js'),
      path.resolve(__dirname, '../../api/v1/catalog/search.js'),
      path.resolve(__dirname, '../../../backend/src/providers/tmdb.service.ts')
    ];

    for (const filePath of filesToCheck) {
      const src = fs.readFileSync(filePath, 'utf-8');
      for (const dead of deadKeys) {
        expect(src, `${path.basename(filePath)} must not contain invalid key ${dead}`).not.toContain(dead);
      }
      expect(src).toContain('8265bd1679663a7ea12ac168da84d2e8');
    }
  });

  it('renders a clickable Search submit button, keeps instant results visible while typing, and prevents FocusContext from hijacking inputs', () => {
    const searchScreenSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/search/SearchScreen.tsx'),
      'utf-8'
    );
    const focusContextSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/focus/FocusContext.tsx'),
      'utf-8'
    );

    expect(searchScreenSrc).toContain('!isNativeAndroidApp() ? (');
    expect(searchScreenSrc).toContain('<form');
    expect(searchScreenSrc).toContain('type="submit"');
    expect(searchScreenSrc).toContain('searchLocalInstant');
    expect(searchScreenSrc).toContain('select-text');

    expect(focusContextSrc).toContain("h.tagName === 'INPUT'");
    expect(focusContextSrc).toContain("h.tagName === 'TEXTAREA'");
  });
});

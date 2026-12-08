import { useSyncExternalStore } from 'react'

const KEY = 'sm_prefs'
const DEFAULTS = { theme: 'auto', size: 'md', palette: 'forest' }
// Colour palettes. Each one has a day (light) and night (dark) look, chosen with the Light / Dark / Auto theme.
// `day` / `night` are the browser top-bar colours; `swatch` is the dot shown in Settings.
export const PALETTES = {
  forest: { name: 'Forest', day: '#1f3a2b', night: '#0f1511', swatch: '#2f4d3c' },
  ocean: { name: 'Ocean', day: '#1f4560', night: '#0e1418', swatch: '#2f5d7c' },
  sunset: { name: 'Sunset', day: '#8f4519', night: '#16110d', swatch: '#b8602f' },
  violet: { name: 'Violet', day: '#40336b', night: '#110f17', swatch: '#5b4b8a' },
  rose: { name: 'Rose', day: '#82304a', night: '#160f11', swatch: '#a8405a' },
}
export const SIZES = { sm: '90%', md: '100%', lg: '115%', xl: '130%' }

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return { ...DEFAULTS } }
}

let prefs = load()
const listeners = new Set()
const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

// Writes the chosen theme and text size onto <html>. "auto" follows the device setting.
export function applyPrefs() {
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && !!mq && mq.matches)
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.palette = PALETTES[prefs.palette] ? prefs.palette : 'forest'
  root.style.fontSize = SIZES[prefs.size] || '100%'
  const meta = document.querySelector('meta[name="theme-color"]')
  const pal = PALETTES[prefs.palette] || PALETTES.forest
  if (meta) meta.setAttribute('content', dark ? pal.night : pal.day)
}

export function setPref(key, value) {
  prefs = { ...prefs, [key]: value }
  try { localStorage.setItem(KEY, JSON.stringify(prefs)) } catch { /* private mode: keep in memory */ }
  applyPrefs()
  listeners.forEach((fn) => fn())
}

if (mq && mq.addEventListener) mq.addEventListener('change', () => { if (prefs.theme === 'auto') applyPrefs() })

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs)

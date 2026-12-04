// Persistence for Street Showdown: the edited board and the game in progress.
// Same key prefix as the map app; falls back to memory if localStorage is off.
import { normalizeBoard } from './game.js';

const BOARD_KEY = 'rbfd-map-test:showdown:board';
const GAME_KEY = 'rbfd-map-test:showdown:game';
export const DEFAULT_BOARD_URL = 'data/showdown/default-board.json';

const memory = {};
function get(key) {
  try { return localStorage.getItem(key); } catch { return memory[key] ?? null; }
}
function set(key, value) {
  try { localStorage.setItem(key, value); } catch { memory[key] = value; }
}
function del(key) {
  try { localStorage.removeItem(key); } catch { delete memory[key]; }
}
function readJson(key) {
  const raw = get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export async function fetchDefaultBoard() {
  const r = await fetch(DEFAULT_BOARD_URL);
  if (!r.ok) throw new Error(`Failed to load ${DEFAULT_BOARD_URL}: ${r.status}`);
  return normalizeBoard(await r.json());
}

// The locally edited board if there is one, else the shipped default.
export async function loadBoard() {
  const saved = readJson(BOARD_KEY);
  if (saved) {
    try { return { board: normalizeBoard(saved), edited: true }; } catch { /* corrupt: fall through */ }
  }
  return { board: await fetchDefaultBoard(), edited: false };
}
export function saveBoard(board) { set(BOARD_KEY, JSON.stringify(board)); }
export function clearBoard() { del(BOARD_KEY); }

export function loadGame() { return readJson(GAME_KEY); }
export function saveGame(state) { set(GAME_KEY, JSON.stringify(state)); }
export function clearGame() { del(GAME_KEY); }

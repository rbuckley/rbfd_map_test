// Street data for Street Showdown: loads every district (built-in + user)
// with the user's street-name edits applied, so clue answers line up with what
// people study in the map app. Also draws the answer map on reveal.
import { listDistricts, loadDistrict } from '../districts.js';
import { createMapView } from '../map.js';
import { loadRenames, loadRotation } from '../storage.js';
import { applyRenamesToRecord, applyRenamesToSvg } from '../renames.js';

const SVGNS = 'http://www.w3.org/2000/svg';

// { districts: [{ id, name, streets: Set, svgMarkup, renames, rotation }], byStreet: Map(name → [ids]) }
export async function loadStreetIndex() {
  const districts = [];
  for (const d of listDistricts()) {
    try {
      const original = await loadDistrict(d.id);
      const renames = loadRenames(d.id);
      const rec = applyRenamesToRecord(original, renames);
      const saved = loadRotation(d.id);
      districts.push({
        id: d.id, name: d.name,
        streets: new Set(rec.streets),
        svgMarkup: original.svgMarkup,
        renames,
        rotation: saved != null ? saved : (original.rotation || 0),
      });
    } catch (err) {
      console.warn(`Street Showdown: could not load ${d.id}`, err);
    }
  }
  const byStreet = new Map();
  for (const d of districts) for (const s of d.streets) {
    if (!byStreet.has(s)) byStreet.set(s, []);
    byStreet.get(s).push(d.id);
  }
  return { districts, byStreet };
}

export function allStreetNames(index) {
  return [...index.byStreet.keys()].sort((a, b) => a.localeCompare(b));
}

// Which district maps to show for a clue: its pinned district, else every
// district that has any of its streets (most matches first, at most two).
export function districtsForClue(clue, index) {
  if (clue.district && index.districts.some(d => d.id === clue.district)) return [clue.district];
  const counts = new Map();
  for (const s of clue.streets || []) for (const id of index.byStreet.get(s) || []) counts.set(id, (counts.get(id) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => id);
}

export function unknownStreets(clue, index) {
  return (clue.streets || []).filter(s => !index.byStreet.has(s));
}

// Candidate label anchors on the street itself (along its longest section,
// middle first), so labels sit on the line even for curved or L-shaped
// streets. Falls back to the bbox centre where path geometry isn't available.
function labelPoints(g) {
  let best = null, bestLen = -1;
  for (const p of g.querySelectorAll('.vis')) {
    if (typeof p.getTotalLength !== 'function') break;
    const len = p.getTotalLength();
    if (len > bestLen) { bestLen = len; best = p; }
  }
  if (best) return [0.5, 0.3, 0.7, 0.15, 0.85].map(f => { const pt = best.getPointAtLength(bestLen * f); return [pt.x, pt.y]; });
  const b = g.getBBox();
  return [[b.x + b.width / 2, b.y + b.height / 2]];
}

// Render one district map into `host` with the clue's streets highlighted
// and labelled, zoomed to fit them. Returns the map view (pan/zoom works).
function renderOne(host, district, streets) {
  host.innerHTML = district.svgMarkup;
  const svg = host.querySelector('svg');
  svg.removeAttribute('id');                       // keep ids unique when two maps show
  svg.classList.add('sd-svg');
  applyRenamesToSvg(svg, district.renames);
  const view = createMapView(svg, { rotation: district.rotation });

  const want = new Set(streets);
  const groups = [...svg.querySelectorAll('.street')].filter(g => want.has(g.dataset.name));
  groups.forEach(g => g.classList.add('sd-hl'));
  if (!groups.length) return view;

  // Fit to the union of highlighted streets.
  let box = null;
  for (const g of groups) {
    const b = g.getBBox();
    box = box
      ? { x: Math.min(box.x, b.x), y: Math.min(box.y, b.y),
          width: Math.max(box.x + box.width, b.x + b.width) - Math.min(box.x, b.x),
          height: Math.max(box.y + box.height, b.y + b.height) - Math.min(box.y, b.y) }
      : { x: b.x, y: b.y, width: b.width, height: b.height };
  }
  const vb = view.fitContentBox(box);

  // Labels live outside the rotation group so text stays upright.
  // Size labels in screen pixels (readable on a phone mirrored to a TV as well
  // as on a big monitor), converted to map units for the current zoom.
  const pxW = host.clientWidth, pxH = host.clientHeight;
  const unitsPerPx = pxW && pxH ? Math.max(vb.w / pxW, vb.h / pxH) : 0;
  const fs = unitsPerPx ? Math.min(Math.max(pxH / 16, 13), 28) * unitsPerPx : Math.max(vb.w, vb.h) / 36;
  const labels = document.createElementNS(SVGNS, 'g');
  labels.setAttribute('class', 'sd-labels');
  // Place each label at the first anchor that doesn't collide with one
  // already placed; failing that, nudge it down until it's clear.
  const placed = [];
  const rectAt = (x, y, w) => ({ x0: x - w / 2, x1: x + w / 2, y0: y - fs, y1: y + fs * 0.3 });
  const hits = r => placed.some(p => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0);
  for (const g of groups) {
    const name = g.dataset.name;
    const w = name.length * fs * 0.56;
    const anchors = labelPoints(g).map(pt => view.rotatePoint(...pt));
    let spot = anchors.find(([x, y]) => !hits(rectAt(x, y, w)));
    if (!spot) {
      let [x, y] = anchors[0];
      for (let i = 0; i < 12 && hits(rectAt(x, y, w)); i++) y += fs * 1.2;
      spot = [x, y];
    }
    placed.push(rectAt(spot[0], spot[1], w));
    const t = document.createElementNS(SVGNS, 'text');
    t.setAttribute('x', spot[0]); t.setAttribute('y', spot[1]);
    t.setAttribute('font-size', fs);
    t.setAttribute('stroke-width', fs / 5);
    t.setAttribute('text-anchor', 'middle');
    t.textContent = name;
    labels.appendChild(t);
  }
  svg.appendChild(labels);
  return view;
}

export function renderAnswerMaps(container, clue, index) {
  container.innerHTML = '';
  const ids = districtsForClue(clue, index);
  if (!ids.length || !(clue.streets || []).length) { container.hidden = true; return; }
  container.hidden = false;
  for (const id of ids) {
    const d = index.districts.find(x => x.id === id);
    const panel = document.createElement('div');
    panel.className = 'sd-map';
    const cap = document.createElement('div');
    cap.className = 'sd-map-cap';
    cap.textContent = d.name;
    const host = document.createElement('div');
    host.className = 'sd-map-host';
    panel.append(host, cap);
    container.appendChild(panel);
    renderOne(host, d, clue.streets);
  }
}

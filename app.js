pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// PDF units are 1/72 inch, a CSS pixel is 1/96 inch
const CSS_UNITS = 96 / 72;

// an image covering more than this part of the page is treated as a scan and gets darkened too
const SCAN_AREA = 0.6;

const fileInput = document.getElementById('file-input');
const container = document.getElementById('pages');
const message = document.getElementById('message');
const tabBar = document.getElementById('tabs');
const topBar = document.getElementById('top');
const zoomLabel = document.getElementById('zoom-label');
const pageNumber = document.getElementById('page-number');
const pageCount = document.getElementById('page-count');
const themeSelect = document.getElementById('theme');
const modeSelect = document.getElementById('view-mode');
const keepImages = document.getElementById('keep-images');

const docs = [];  // { name, file, key, pdf, pages, position, offset, scrollX, title }
let active = 0;   // index of the active document
let pages = [];   // pages currently on screen: { div, page, doc, images, rendered, task }
let zoom = 1;

// only pages near the screen are rendered, the rest are cleared to save memory
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const p = pages[entry.target.dataset.index];
    if (!p) continue;
    if (entry.isIntersecting) render(p);
    else clear(p);
  }
}, { rootMargin: '1500px 0px' });

// ---------- settings ----------

function setTheme(theme) {
  document.body.dataset.theme = theme;
  themeSelect.value = theme;
  localStorage.setItem('theme', theme);
}

setTheme(localStorage.getItem('theme') || 'soft');
themeSelect.addEventListener('change', () => setTheme(themeSelect.value));

function setKeepImages(keep) {
  document.body.dataset.images = keep ? 'original' : 'inverted';
  keepImages.checked = keep;
  localStorage.setItem('keepImages', keep);
}

setKeepImages(localStorage.getItem('keepImages') !== 'false');
keepImages.addEventListener('change', () => setKeepImages(keepImages.checked));

modeSelect.value = localStorage.getItem('viewMode') || 'tabs';
modeSelect.addEventListener('change', () => {
  localStorage.setItem('viewMode', modeSelect.value);
  savePosition();
  show();
});

function allInOne() {
  return modeSelect.value === 'single';
}

// ---------- opening ----------

async function loadPdf(file) {
  const task = pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
  task.onPassword = (send) => {
    const password = prompt(`"${file.name}" is password protected:`);
    if (password !== null) send(password);
  };

  let pdf;
  try {
    pdf = await task.promise;
  } catch (error) {
    alert(`Could not open "${file.name}": ${error.message}`);
    return null;
  }

  const title = document.createElement('div');
  title.className = 'doc-title';
  title.textContent = file.name;

  const key = `position:${file.name}:${file.size}`;
  // stored as "page:offset", null offset means the start of the page
  const [savedPage, savedOffset] = (localStorage.getItem(key) || '1').split(':');
  const position = Math.min(Number(savedPage) || 1, pdf.numPages);
  const offset = savedOffset === undefined ? null : Number(savedOffset);
  const doc = { name: file.name, file, key, pdf, pages: [], position, offset, scrollX: 0, title };
  for (let i = 1; i <= pdf.numPages; i++) {
    const div = document.createElement('div');
    div.className = 'page';
    const page = await pdf.getPage(i);
    doc.pages.push({
      div, page, doc,
      images: null,     // image rectangles, found on first render
      text: null,       // text content from pdf.js
      index: null,      // normalized text for search
      textDivs: null,   // text layer spans while the page is rendered
      rendered: false,
      task: null,
    });
  }
  return doc;
}

async function openFiles(files) {
  const pdfs = [...files].filter(
    (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
  );
  if (pdfs.length === 0) return;

  savePosition();
  const firstNew = docs.length;
  for (const file of pdfs) {
    const doc = await loadPdf(file);
    if (doc) docs.push(doc);
  }
  if (docs.length === firstNew) return; // none of them opened

  if (firstNew === 0) zoom = fitWidthZoom(docs[0]);
  active = firstNew;
  show();
}

// page fits the window width, but at most 150%
function fitWidthZoom(doc) {
  const width = doc.pages[0].page.getViewport({ scale: CSS_UNITS }).width;
  return Math.min(1.5, (container.clientWidth - 32) / width);
}

// ---------- layout ----------

function show() {
  observer.disconnect();
  pages.forEach(clear);
  pages = [];
  container.replaceChildren();

  const visible = allInOne() ? docs : docs.slice(active, active + 1);
  for (const doc of visible) {
    if (allInOne() && docs.length > 1) container.append(doc.title);
    for (const p of doc.pages) {
      p.div.dataset.index = pages.length;
      pages.push(p);
      setSize(p);
      container.append(p.div);
    }
  }
  if (pages.length === 0) container.append(message);

  zoomLabel.textContent = Math.round(zoom * 100) + '%';
  pageCount.textContent = pages.length;
  pageNumber.max = Math.max(1, pages.length);
  drawTabs();

  // go back to where the user was in the active document
  const doc = docs[active];
  if (doc) restorePosition(doc);
  else window.scrollTo(0, 0);
  pageNumber.value = Math.max(1, currentPage());

  pages.forEach((p) => observer.observe(p.div));

  // different pages are on screen now, so the old results don't fit anymore
  if (searchInput.value.trim()) runSearch(false);
}

function drawTabs() {
  tabBar.replaceChildren();
  docs.forEach((doc, i) => {
    const tab = document.createElement('div');
    tab.className = i === active ? 'tab active' : 'tab';
    tab.title = doc.name;

    const name = document.createElement('span');
    name.textContent = doc.name;
    const closeButton = document.createElement('button');
    closeButton.textContent = '×';
    closeButton.title = 'Close';

    tab.addEventListener('click', () => selectDoc(i));
    closeButton.addEventListener('click', (e) => {
      e.stopPropagation(); // so the click doesn't also select the tab
      closeDoc(i);
    });

    tab.append(name, closeButton);
    tabBar.append(tab);
  });

  tabBar.hidden = docs.length === 0;
  const doc = docs[active];
  document.title = doc ? doc.name + ' – Night PDF Reader' : 'Night PDF Reader';
  updateOutline(); // from outline.js
}

function selectDoc(i) {
  if (allInOne()) {
    // everything is already on screen, just scroll to the start of that document
    const doc = docs[i];
    (docs.length > 1 ? doc.title : doc.pages[0].div).scrollIntoView({ block: 'start' });
  } else {
    savePosition();
    active = i;
    show();
  }
}

function closeDoc(i) {
  savePosition();
  const [doc] = docs.splice(i, 1);
  doc.pages.forEach(clear);
  doc.pdf.destroy();
  if (active > i || active >= docs.length) active = Math.max(0, active - 1);
  show();
}

// remembers which page the user is on in the document they are reading
// and stores it, so the file opens on the same page next time
function savePosition() {
  const p = pages[currentPage() - 1];
  if (!p) return;
  const box = p.div.getBoundingClientRect();
  p.doc.position = p.doc.pages.indexOf(p) + 1;
  // which part of the page is right under the toolbar: 0 is its top, 1 its bottom,
  // below 0 when the page starts lower on the screen. a fraction works at any zoom
  p.doc.offset = (topBar.offsetHeight - box.top) / box.height;
  p.doc.scrollX = window.scrollX;
  localStorage.setItem(p.doc.key, `${p.doc.position}:${p.doc.offset.toFixed(4)}`);
  active = docs.indexOf(p.doc);
}

function restorePosition(doc) {
  const div = doc.pages[doc.position - 1].div;
  if (doc.offset === null) {
    div.scrollIntoView({ block: 'start' });
    return;
  }
  const box = div.getBoundingClientRect();
  const y = window.scrollY + box.top + doc.offset * box.height - topBar.offsetHeight;
  window.scrollTo(doc.scrollX, y);
}

// ---------- rendering ----------

// the size is rounded to whole screen pixels, the same way the canvas is,
// otherwise the canvas gets stretched by a fraction of a pixel and the text blurs
function setSize(p) {
  const dpr = window.devicePixelRatio || 1;
  const vp = p.page.getViewport({ scale: zoom * CSS_UNITS * dpr });
  p.div.style.width = Math.floor(vp.width) / dpr + 'px';
  p.div.style.height = Math.floor(vp.height) / dpr + 'px';
}

async function render(p) {
  if (p.rendered) return;
  p.rendered = true;

  // bigger canvas on high density screens, so the text stays sharp
  const dpr = window.devicePixelRatio || 1;
  const vp = p.page.getViewport({ scale: zoom * CSS_UNITS * dpr });
  const canvas = document.createElement('canvas');
  canvas.className = 'page-canvas';
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);

  const task = p.page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
  p.task = task;
  let textLayer;
  try {
    await task.promise;
    if (!p.images) p.images = await findImages(p.page);
    textLayer = await renderTextLayer(p);
  } catch {
    return; // rendering was cancelled
  }
  if (p.task !== task) return; // page was cleared in the meantime

  p.div.replaceChildren(canvas, ...cropImages(canvas, vp, p.images), textLayer.div);
  p.textDivs = textLayer.spans;
  highlightPage(p);
}

function clear(p) {
  if (p.task) p.task.cancel();
  p.task = null;
  p.textDivs = null;
  p.rendered = false;
  p.div.replaceChildren();
}

async function getText(p) {
  if (!p.text) p.text = await p.page.getTextContent();
  return p.text;
}

// invisible text spans placed exactly over the words on the canvas
async function renderTextLayer(p) {
  const vp = p.page.getViewport({ scale: zoom * CSS_UNITS });
  const div = document.createElement('div');
  div.className = 'text-layer';
  div.style.setProperty('--scale-factor', vp.scale);

  const spans = [];
  await pdfjsLib.renderTextLayer({
    textContentSource: await getText(p),
    container: div,
    viewport: vp,
    textDivs: spans,
  }).promise;

  const end = document.createElement('div');
  end.className = 'end-of-content';
  div.append(end);

  // while selecting, the block starts where the mouse was pressed
  div.addEventListener('mousedown', (e) => {
    const box = div.getBoundingClientRect();
    end.style.top = Math.max(0, ((e.clientY - box.top) / box.height) * 100) + '%';
  });
  return { div, spans };
}

document.addEventListener('mouseup', () => {
  document.querySelectorAll('.end-of-content').forEach((end) => (end.style.top = ''));
});

// ---------- original images ----------

// goes through the page's drawing commands and returns the rectangles
// where images are drawn, in PDF coordinates
async function findImages(page) {
  const { OPS, Util } = pdfjsLib;
  const ops = await page.getOperatorList();
  const stack = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  const images = [];

  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === OPS.save) {
      stack.push(matrix);
    } else if (fn === OPS.restore) {
      matrix = stack.pop() || matrix;
    } else if (fn === OPS.transform) {
      matrix = Util.transform(matrix, args);
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (args[0]) matrix = Util.transform(matrix, args[0]);
    } else if (fn === OPS.paintFormXObjectEnd) {
      matrix = stack.pop() || matrix;
    } else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      // every image is drawn into a 1x1 square that the matrix moves and stretches
      images.push(Util.getAxialAlignedBoundingBox([0, 0, 1, 1], matrix));
    }
  });
  return images;
}

// copies the image areas from the rendered page into small canvases
// that sit on top of the page without the theme filter
function cropImages(canvas, vp, images) {
  const pageArea = canvas.width * canvas.height;
  const crops = [];

  for (const rect of images) {
    // rounded inwards, so the crop doesn't catch the white page around the image
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(rect);
    const x = Math.max(0, Math.ceil(Math.min(x1, x2)));
    const y = Math.max(0, Math.ceil(Math.min(y1, y2)));
    const w = Math.min(canvas.width, Math.floor(Math.max(x1, x2))) - x;
    const h = Math.min(canvas.height, Math.floor(Math.max(y1, y2))) - y;
    if (w < 1 || h < 1 || w * h > SCAN_AREA * pageArea) continue;

    const crop = document.createElement('canvas');
    crop.className = 'image-overlay';
    crop.width = w;
    crop.height = h;
    crop.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);

    // percentages, so the crop stays in place when the page is resized
    crop.style.left = (x / canvas.width) * 100 + '%';
    crop.style.top = (y / canvas.height) * 100 + '%';
    crop.style.width = (w / canvas.width) * 100 + '%';
    crop.style.height = (h / canvas.height) * 100 + '%';
    crops.push(crop);
  }
  return crops;
}

// ---------- search ----------

const searchInput = document.getElementById('search');
const searchInfo = document.getElementById('search-info');

// results: { page, start, end } where start/end are positions in page.index.text
const search = { query: '', results: [], current: -1, scrollPending: false, id: 0 };

// lowercase and without accents, so "cevapi" also finds "Ćevapi".
// every character stays one character, so positions match the original text
function normalizeChar(c) {
  return c.normalize('NFD')[0].toLowerCase();
}

function searchQuery() {
  return [...searchInput.value.trim()].map(normalizeChar).join('');
}

// one string with the whole page text, and for every character
// the text span and position it came from
function getIndex(p) {
  if (p.index) return p.index;
  const chars = [];
  const map = [];
  p.text.items
    .filter((item) => item.str !== undefined) // skip marked content items
    .forEach((item, i) => {
      for (let k = 0; k < item.str.length; k++) {
        chars.push(normalizeChar(item.str[k]));
        map.push([i, k]);
      }
      if (item.hasEOL) {
        chars.push(' ');
        map.push(null); // the line break has no span
      }
    });
  p.index = { text: chars.join(''), map };
  return p.index;
}

async function runSearch(jump = true) {
  const id = ++search.id; // a newer search cancels this one
  const query = searchQuery();
  search.query = query;
  search.results = [];
  search.current = -1;

  if (query) {
    searchInfo.textContent = '…';
    for (const p of pages) {
      await getText(p);
      if (id !== search.id) return;
      const text = getIndex(p).text;
      for (let i = text.indexOf(query); i !== -1; i = text.indexOf(query, i + 1)) {
        search.results.push({ page: p, start: i, end: i + query.length });
      }
    }
  }

  pages.forEach(highlightPage);
  if (search.results.length === 0) {
    updateSearchInfo();
    return;
  }

  // start from the first result on or after the current page
  const from = currentPage() - 1;
  const first = search.results.findIndex((r) => pages.indexOf(r.page) >= from);
  if (jump) goToResult(Math.max(0, first));
  else {
    search.current = Math.max(0, first);
    updateSearchInfo();
  }
}

function updateSearchInfo() {
  const count = search.results.length;
  if (!search.query) searchInfo.textContent = '';
  else if (count === 0) searchInfo.textContent = 'No results';
  else searchInfo.textContent = `${search.current + 1} of ${count}`;
}

function goToResult(i) {
  const count = search.results.length;
  if (count === 0) return;
  search.current = (i + count) % count; // wraps around at both ends
  search.scrollPending = true;
  updateSearchInfo();

  pages.forEach(highlightPage);
  // if the page isn't rendered yet, highlightPage will scroll once it is
  const page = search.results[search.current].page;
  if (!page.textDivs) page.div.scrollIntoView({ block: 'start' });
}

// marks the search results on a rendered page
function highlightPage(p) {
  if (!p.textDivs) return;
  const strs = p.text.items.filter((item) => item.str !== undefined).map((item) => item.str);

  // ranges to mark in every span: span index -> [{ from, to, selected }]
  const ranges = new Map();
  search.results.forEach((r, n) => {
    if (r.page !== p) return;
    for (let k = r.start; k < r.end; k++) {
      const pos = p.index.map[k];
      if (!pos) continue;
      const [span, offset] = pos;
      if (!ranges.has(span)) ranges.set(span, []);
      const list = ranges.get(span);
      const last = list[list.length - 1];
      if (last && last.to === offset && last.result === n) last.to++;
      else list.push({ from: offset, to: offset + 1, result: n });
    }
  });

  p.textDivs.forEach((div, i) => {
    const list = ranges.get(i);
    if (!list) {
      if (div.firstElementChild) div.textContent = strs[i]; // remove old marks
      return;
    }
    div.replaceChildren();
    let pos = 0;
    for (const r of list) {
      const mark = document.createElement('mark');
      mark.textContent = strs[i].slice(r.from, r.to);
      if (r.result === search.current) mark.className = 'selected';
      div.append(strs[i].slice(pos, r.from), mark);
      pos = r.to;
    }
    div.append(strs[i].slice(pos));
  });

  const selected = p.div.querySelector('mark.selected');
  if (search.scrollPending && selected) {
    selected.scrollIntoView({ block: 'center' });
    search.scrollPending = false;
  }
}

let searchTimer;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 300); // wait until the user stops typing
});

searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    clearTimeout(searchTimer);
    // new text: search again, same text: go to the next (or previous) result
    if (search.query !== searchQuery()) runSearch();
    else goToResult(search.current + (e.shiftKey ? -1 : 1));
  }
  if (e.key === 'Escape') {
    searchInput.value = '';
    runSearch();
    searchInput.blur();
  }
});

document.getElementById('search-next').addEventListener('click', () => goToResult(search.current + 1));
document.getElementById('search-prev').addEventListener('click', () => goToResult(search.current - 1));

// ---------- zoom ----------

let zoomTimer;

function setZoom(value) {
  if (pages.length === 0) return;

  // remember how far down the top page we are, to stay there after resizing
  const top = topBar.offsetHeight;
  const p = pages[topPage() - 1];
  const before = p.div.getBoundingClientRect();
  const fraction = (top - before.top) / before.height;

  zoom = Math.min(5, Math.max(0.25, value));
  zoomLabel.textContent = Math.round(zoom * 100) + '%';

  // old canvases are just stretched for now (they are 100% of the page div)
  pages.forEach(setSize);
  const after = p.div.getBoundingClientRect();
  window.scrollBy(0, after.top + fraction * after.height - top);

  // render sharp pages once the zooming stops (ctrl+wheel sends many events)
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(rerenderAll, 150);
}

// renders all pages again, keeping the old picture until the new one is ready
function rerenderAll() {
  observer.disconnect();
  for (const p of pages) {
    if (p.task) p.task.cancel();
    p.task = null;
    p.rendered = false;
  }
  pages.forEach((p) => observer.observe(p.div));
}

document.getElementById('zoom-in').addEventListener('click', () => setZoom(zoom * 1.2));
document.getElementById('zoom-out').addEventListener('click', () => setZoom(zoom / 1.2));

// ctrl+wheel (and touchpad pinch) zooms the pages instead of the whole site
window.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(zoom * Math.exp(-e.deltaY / 500));
}, { passive: false });

// screen pixel density changes with browser zoom or when the window moves
// to another monitor, then the pages have to be rendered again to stay sharp
function watchPixelRatio() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
    watchPixelRatio();
    setZoom(zoom);
  }, { once: true });
}
watchPixelRatio();

document.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;

  // our search instead of the browser's, which can't see text on the canvas
  if (ctrl && e.key === 'f') {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }

  // ctrl + / - / 0 zoom the pages instead of the whole site
  if (ctrl && ['+', '=', '-', '0'].includes(e.key)) {
    e.preventDefault();
    if (e.key === '-') setZoom(zoom / 1.2);
    else if (e.key !== '0') setZoom(zoom * 1.2);
    else if (docs[active]) setZoom(fitWidthZoom(docs[active])); // ctrl+0: fit width
    return;
  }

  if (e.target.tagName === 'INPUT') return;
  if (e.key === '+' || e.key === '=') setZoom(zoom * 1.2);
  if (e.key === '-') setZoom(zoom / 1.2);
  if (e.key === 'f' && !e.ctrlKey && !e.metaKey) toggleFullscreen();
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
}

document.getElementById('fullscreen').addEventListener('click', toggleFullscreen);

// ---------- page number ----------

// the toolbar can wrap into more rows on a narrow screen, so we track its height
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--top-height', topBar.offsetHeight + 'px');
}).observe(topBar);

// the page the user is looking at: the one that is the most visible.
// a page counts as fully visible when all of it is on screen or it fills the screen
function currentPage() {
  const top = topBar.offsetHeight;
  const screen = window.innerHeight - top;
  let best = 0;
  let bestShare = 0;
  for (let i = 0; i < pages.length; i++) {
    const box = pages[i].div.getBoundingClientRect();
    if (box.top >= window.innerHeight) break;
    const visible = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, top);
    const share = visible / Math.min(box.height, screen);
    // the first one wins when several small pages are fully visible
    if (share > bestShare + 0.01) {
      best = i;
      bestShare = share;
    }
  }
  return pages.length === 0 ? 0 : best + 1;
}

// the page right under the toolbar, even if only its bottom is visible
function topPage() {
  const top = topBar.offsetHeight;
  const i = pages.findIndex((p) => p.div.getBoundingClientRect().bottom > top + 20);
  return i === -1 ? pages.length : i + 1;
}

function goToPage(number) {
  const p = pages[number - 1];
  if (p) p.div.scrollIntoView({ block: 'start' });
}

window.addEventListener('scroll', () => {
  if (pages.length === 0) return;
  const number = currentPage();
  if (document.activeElement !== pageNumber) pageNumber.value = number;

  // in "all in one" mode the active tab follows the document being read
  const i = docs.indexOf(pages[number - 1].doc);
  if (i !== active) {
    active = i;
    drawTabs();
  }
  highlightOutline(); // from outline.js

  clearTimeout(positionTimer);
  positionTimer = setTimeout(savePosition, 500); // save when scrolling stops
});

let positionTimer;

pageNumber.addEventListener('change', () => {
  goToPage(Number(pageNumber.value));
  pageNumber.blur();
});

// ---------- file picker and drag & drop ----------

fileInput.addEventListener('change', () => {
  openFiles(fileInput.files);
  fileInput.value = '';
});

// only files from outside, not items dragged inside the page
function hasFiles(e) {
  return e.dataTransfer.types.includes('Files');
}

window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.body.classList.add('dragging');
});

window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dragging');
});

window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.body.classList.remove('dragging');
  openFiles(e.dataTransfer.files);
});

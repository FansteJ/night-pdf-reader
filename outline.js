// Contents sidebar with the chapters (outline / bookmarks) of the PDFs on screen.
// With several PDFs in "all in one" mode, every file is an entry with its chapters inside.
// Uses docs, active, pages, zoom, topBar, allInOne(), currentPage() from app.js.

const sidebar = document.getElementById('sidebar');
const outlineEl = document.getElementById('outline');
const outlineEmpty = document.getElementById('outline-empty');

let outlineDocs = [];   // documents whose contents are shown
let outlineItems = [];  // all items in reading order, for marking the current chapter

// ---------- reading the outline ----------

// an outline item points to a "destination": a page and sometimes a spot on it
async function resolveItem(doc, item) {
  let pageIndex = null;
  let top = null;
  try {
    let dest = item.dest;
    if (typeof dest === 'string') dest = await doc.pdf.getDestination(dest); // named destination
    if (Array.isArray(dest)) {
      pageIndex = typeof dest[0] === 'object' ? await doc.pdf.getPageIndex(dest[0]) : dest[0];
      const type = dest[1] && dest[1].name;
      if (type === 'XYZ') top = dest[3];
      else if (type === 'FitH' || type === 'FitBH') top = dest[2];
    }
  } catch {
    // broken link in the PDF, the item just won't go anywhere
  }

  const children = await Promise.all(item.items.map((child) => resolveItem(doc, child)));
  return { title: item.title, doc, pageIndex, top, url: item.url, children };
}

async function loadOutline(doc) {
  if (!doc.outline) {
    const items = (await doc.pdf.getOutline()) || [];
    doc.outline = await Promise.all(items.map((item) => resolveItem(doc, item)));
  }
  return doc.outline;
}

// ---------- drawing ----------

// ancestors: the lists this list is inside, all of them must be open to see an item
function buildList(items, level, ancestors = [], parent = null) {
  const ul = document.createElement('ul');
  const lists = [...ancestors, ul];
  for (const item of items) {
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'outline-row';

    const toggle = document.createElement('button');
    toggle.className = 'outline-toggle';
    const link = document.createElement('button');
    link.className = 'outline-link';
    link.textContent = item.title;
    link.title = item.title;
    link.addEventListener('click', () => goToItem(item));
    row.append(toggle, link);
    li.append(row);

    item.link = link;
    item.lists = lists;
    item.parent = parent;
    outlineItems.push(item);

    if (item.children.length > 0) {
      const sub = buildList(item.children, level + 1, lists, item);
      sub.hidden = level > 0; // first two levels are open, deeper ones closed
      toggle.textContent = sub.hidden ? '▸' : '▾';
      toggle.addEventListener('click', () => {
        sub.hidden = !sub.hidden;
        toggle.textContent = sub.hidden ? '▸' : '▾';
        highlightOutline(); // the mark may move into or out of this list
      });
      li.append(sub);
    } else {
      toggle.classList.add('empty');
    }
    ul.append(li);
  }
  return ul;
}

function sameDocs(a, b) {
  return a.length === b.length && a.every((doc, i) => doc === b[i]);
}

async function updateOutline(force = false) {
  const shown = allInOne() ? [...docs] : docs.slice(active, active + 1);
  if (sidebar.hidden || (!force && sameDocs(shown, outlineDocs))) return;
  outlineDocs = shown;
  outlineItems = [];
  outlineEl.replaceChildren();

  if (shown.length === 0) {
    outlineEmpty.textContent = 'No PDF open.';
    return;
  }
  const outlines = await Promise.all(shown.map(loadOutline));
  if (outlineDocs !== shown) return; // something else was opened meanwhile

  let items = outlines[0];
  if (shown.length > 1) {
    // one entry per file, its chapters inside (closed at first)
    items = shown.map((doc, i) => ({ title: doc.name, doc, pageIndex: 0, top: null, children: outlines[i] }));
  }

  outlineEmpty.textContent = items.length ? '' : 'This PDF has no table of contents.';
  outlineEl.append(buildList(items, shown.length > 1 ? 1 : 0));

  // where every item is among the pages on screen, to find the current chapter quickly
  const position = new Map(pages.map((p, i) => [p, i]));
  for (const item of outlineItems) {
    const p = item.pageIndex === null ? null : item.doc.pages[item.pageIndex];
    item.position = position.has(p) ? position.get(p) : -1;
  }
  highlightOutline();
}

// ---------- navigation ----------

function goToItem(item) {
  if (item.url) {
    window.open(item.url, '_blank', 'noopener');
    return;
  }
  const p = item.position >= 0 ? pages[item.position] : null;
  if (!p) return;

  // y of the destination on the page, if the PDF gives one
  let y = 0;
  if (item.top !== null && item.top !== undefined) {
    const vp = p.page.getViewport({ scale: zoom * CSS_UNITS });
    y = Math.max(0, vp.convertToViewportPoint(0, item.top)[1]);
  }
  const box = p.div.getBoundingClientRect();
  window.scrollBy(0, box.top + y - topBar.offsetHeight - 8);

  // on narrow screens the sidebar covers the page, so close it
  if (window.innerWidth < 900) toggleOutline(false);
}

// marks the chapter the user is reading: the last one starting on or before the current page
function highlightOutline() {
  if (sidebar.hidden || outlineItems.length === 0) return;
  const index = currentPage() - 1;

  let current = null;
  for (const item of outlineItems) {
    if (item.position >= 0 && item.position <= index) {
      if (!current || item.position >= current.position) current = item;
    }
  }

  // if that chapter is inside a closed list, mark its nearest visible parent
  while (current && current.lists.some((list) => list.hidden)) current = current.parent;

  for (const item of outlineItems) item.link.classList.toggle('current', item === current);
  if (!current) return;

  // keep the marked chapter visible in the sidebar
  const top = current.link.offsetTop;
  if (top < sidebar.scrollTop || top > sidebar.scrollTop + sidebar.clientHeight - 30) {
    sidebar.scrollTop = top - sidebar.clientHeight / 2;
  }
}

// ---------- open / close ----------

function toggleOutline(open = sidebar.hidden) {
  sidebar.hidden = !open;
  document.body.classList.toggle('sidebar-open', open);
  localStorage.setItem('outlineOpen', open);
  if (open) updateOutline(true);
}

document.getElementById('outline-button').addEventListener('click', () => toggleOutline());

document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'c') toggleOutline();
});

toggleOutline(localStorage.getItem('outlineOpen') === 'true');

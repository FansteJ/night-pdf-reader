// Merging PDFs and images into one new PDF, with pdf-lib.
// Uses openFiles() and docs from app.js.

const PDF_LIB_URL = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
const A4 = [595.28, 841.89]; // in PDF points
const A4_MARGIN = 20;

const mergeDialog = document.getElementById('merge-dialog');
const mergeList = document.getElementById('merge-list');
const mergeEmpty = document.getElementById('merge-empty');
const mergeInput = document.getElementById('merge-input');
const mergeName = document.getElementById('merge-name');
const mergeA4 = document.getElementById('merge-a4');
const mergeOpen = document.getElementById('merge-open');
const mergeStatus = document.getElementById('merge-status');
const mergeCreate = document.getElementById('merge-create');

let mergeItems = []; // { file, kind: 'pdf' | 'image' }
let dragged = null;  // index of the item being dragged in the list

// pdf-lib is only needed here, so it's loaded the first time someone merges
let pdfLibLoading = null;
function loadPdfLib() {
  if (!pdfLibLoading) {
    pdfLibLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = PDF_LIB_URL;
      script.onload = resolve;
      script.onerror = () => {
        pdfLibLoading = null;
        reject(new Error('Could not load pdf-lib (are you online?)'));
      };
      document.head.append(script);
    });
  }
  return pdfLibLoading;
}

// ---------- list ----------

function fileKind(file) {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) return 'pdf';
  if (file.type.startsWith('image/')) return 'image';
  return null;
}

function addMergeFiles(files) {
  for (const file of files) {
    const kind = fileKind(file);
    if (kind) mergeItems.push({ file, kind });
  }
  drawMergeList();
}

function moveItem(from, to) {
  const [item] = mergeItems.splice(from, 1);
  mergeItems.splice(to, 0, item);
  drawMergeList();
}

function drawMergeList() {
  mergeList.replaceChildren();
  mergeItems.forEach((item, i) => {
    const li = document.createElement('li');
    li.draggable = true;

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = `${i + 1}. ${item.file.name}`;
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = item.kind === 'pdf' ? 'PDF' : 'image';

    const up = document.createElement('button');
    up.textContent = '↑';
    up.title = 'Move up';
    up.disabled = i === 0;
    up.addEventListener('click', () => moveItem(i, i - 1));

    const down = document.createElement('button');
    down.textContent = '↓';
    down.title = 'Move down';
    down.disabled = i === mergeItems.length - 1;
    down.addEventListener('click', () => moveItem(i, i + 1));

    const remove = document.createElement('button');
    remove.textContent = '×';
    remove.title = 'Remove';
    remove.addEventListener('click', () => {
      mergeItems.splice(i, 1);
      drawMergeList();
    });

    // drag and drop to reorder
    li.addEventListener('dragstart', () => (dragged = i));
    li.addEventListener('dragover', (e) => {
      if (dragged === null) return;
      e.preventDefault();
      li.classList.add('drag-over');
    });
    li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
    li.addEventListener('drop', (e) => {
      if (dragged === null) return;
      e.preventDefault();
      moveItem(dragged, i);
    });
    li.addEventListener('dragend', () => (dragged = null));

    li.append(name, kind, up, down, remove);
    mergeList.append(li);
  });

  mergeEmpty.hidden = mergeItems.length > 0;
  mergeCreate.disabled = mergeItems.length === 0;
}

// ---------- creating the PDF ----------

// pdf-lib can only embed JPG and PNG, so every image is redrawn on a canvas first.
// this also turns phone photos the right way up (EXIF rotation)
async function imageToBytes(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);

  // photos stay JPG (smaller), everything else becomes PNG (keeps transparency)
  const isJpg = file.type === 'image/jpeg';
  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, isJpg ? 'image/jpeg' : 'image/png', 0.92)
  );
  return { bytes: await blob.arrayBuffer(), isJpg, width: bitmap.width, height: bitmap.height };
}

async function addImagePage(out, file) {
  const img = await imageToBytes(file);
  const image = img.isJpg ? await out.embedJpg(img.bytes) : await out.embedPng(img.bytes);

  if (!mergeA4.checked) {
    // page exactly the size of the image (1 px = 0.75 pt, as at 96 dpi)
    const w = img.width * 0.75;
    const h = img.height * 0.75;
    out.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h });
    return;
  }

  // A4, turned sideways for wide images, image scaled to fit and centered
  const [pw, ph] = img.width > img.height ? [A4[1], A4[0]] : A4;
  const scale = Math.min((pw - 2 * A4_MARGIN) / img.width, (ph - 2 * A4_MARGIN) / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  out.addPage([pw, ph]).drawImage(image, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
}

async function createPdf() {
  mergeCreate.disabled = true;
  try {
    mergeStatus.textContent = 'Loading…';
    await loadPdfLib();
    const out = await PDFLib.PDFDocument.create();

    for (const [i, item] of mergeItems.entries()) {
      mergeStatus.textContent = `Adding ${i + 1} of ${mergeItems.length}…`;
      try {
        if (item.kind === 'pdf') {
          const src = await PDFLib.PDFDocument.load(await item.file.arrayBuffer());
          const copied = await out.copyPages(src, src.getPageIndices());
          copied.forEach((page) => out.addPage(page));
        } else {
          await addImagePage(out, item.file);
        }
      } catch (error) {
        const reason = /encrypt/i.test(error.message) ? 'it is password protected' : error.message;
        throw new Error(`"${item.file.name}" could not be added: ${reason}`);
      }
    }

    mergeStatus.textContent = 'Saving…';
    let name = mergeName.value.trim() || 'merged.pdf';
    if (!name.toLowerCase().endsWith('.pdf')) name += '.pdf';
    const file = new File([await out.save()], name, { type: 'application/pdf' });

    download(file);
    mergeStatus.textContent = 'Done!';
    if (mergeOpen.checked) {
      mergeDialog.close();
      openFiles([file]);
    }
  } catch (error) {
    mergeStatus.textContent = '';
    alert(error.message);
  } finally {
    mergeCreate.disabled = mergeItems.length === 0;
  }
}

function download(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- events ----------

document.getElementById('merge-button').addEventListener('click', () => {
  mergeStatus.textContent = '';
  drawMergeList();
  mergeDialog.showModal();
});

document.getElementById('merge-cancel').addEventListener('click', () => mergeDialog.close());

document.getElementById('merge-add-open').addEventListener('click', () => {
  addMergeFiles(docs.map((doc) => doc.file));
});

mergeInput.addEventListener('change', () => {
  addMergeFiles(mergeInput.files);
  mergeInput.value = '';
});

mergeCreate.addEventListener('click', createPdf);

// files dropped on the open dialog go into the list instead of opening in the reader
mergeDialog.addEventListener('dragover', (e) => {
  if (hasFiles(e)) {
    e.preventDefault();
    e.stopPropagation();
  }
});

mergeDialog.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.stopPropagation();
  addMergeFiles(e.dataTransfer.files);
});

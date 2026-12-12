# Night PDF Reader

A PDF reader that is easy on the eyes in the dark. White pages become dark, text becomes light, and photos keep their original colors.

**Open it here: https://fanstej.github.io/night-pdf-reader/**

Everything runs in your browser. Your PDFs are never uploaded anywhere.

## Features

- **Dark themes**: Dark, Soft dark (default, not pure black and white), Sepia, Dark sepia, or the original look
- **Original images**: photos and pictures stay in their real colors while the page around them is dark. Scanned pages are darkened as a whole
- **Multiple PDFs**: open several files at once, each in its own tab or all in one long view
- **Contents sidebar**: the chapters of the PDF, with the one you are reading marked
- **Select and copy text**
- **Search** (Ctrl+F): ignores case and accents, so `cevapi` also finds `Ćevapi`
- **Create PDF**: merge PDFs and images (JPG, PNG, WebP, ...) into one PDF, in any order
- **Remembers your page** for every file, even after closing the browser
- **Zoom** with buttons, Ctrl+wheel, touchpad pinch or Ctrl +/−, and fullscreen

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Ctrl+F | Search |
| Enter / Shift+Enter | Next / previous result |
| Esc | Clear search |
| + / − or Ctrl+wheel | Zoom in / out |
| Ctrl+0 | Fit page to window width |
| C | Show / hide contents |
| F | Fullscreen |

## Running locally

No build step needed. Download the repository and open `index.html` in a browser.

An internet connection is needed for the libraries, which load from a CDN.

## Built with

- [PDF.js](https://mozilla.github.io/pdf.js/) for showing PDFs
- [pdf-lib](https://pdf-lib.js.org/) for creating and merging PDFs

## License

MIT

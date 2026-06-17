const { MarkdownView, Notice, Plugin } = require("obsidian");

let Decoration;
let EditorView;
let StateEffect;
let StateField;

try {
  ({ Decoration, EditorView } = require("@codemirror/view"));
  ({ StateEffect, StateField } = require("@codemirror/state"));
} catch (error) {
  console.warn("Top Aligned Search: CodeMirror highlight support unavailable.", error);
}

const setSearchHighlights = StateEffect
  ? StateEffect.define({
      map(value, mapping) {
        return value.map((range) => ({
          from: mapping.mapPos(range.from),
          to: mapping.mapPos(range.to),
          current: range.current,
        }));
      },
    })
  : null;

const searchHighlightField =
  StateField && EditorView && Decoration && setSearchHighlights
    ? StateField.define({
        create() {
          return Decoration.none;
        },
        update(highlights, transaction) {
          highlights = highlights.map(transaction.changes);

          for (const effect of transaction.effects) {
            if (effect.is(setSearchHighlights)) {
              const ranges = effect.value
                .filter((range) => range.to > range.from)
                .map((range) => {
                  const className = range.current
                    ? "cm-top-aligned-search-highlight cm-top-aligned-search-current"
                    : "cm-top-aligned-search-highlight";
                  return Decoration.mark({ class: className }).range(range.from, range.to);
                });
              return Decoration.set(ranges, true);
            }
          }

          return highlights;
        },
        provide(field) {
          return EditorView.decorations.from(field);
        },
      })
    : null;

const DEFAULT_SETTINGS = {
  language: "zh",
};

const TEXT = {
  zh: {
    commandName: "打开页顶搜索",
    noMarkdown: "请先打开一个 Markdown 笔记。",
    title: "页顶搜索",
    close: "关闭页顶搜索",
    switchLanguage: "Switch to English",
    languageButton: "EN",
    placeholder: "输入文字搜索当前笔记",
    previous: "上一个",
    next: "下一个",
    empty: "输入后会高亮结果。按 Enter 或点“下一个”会从当前文档位置就近跳转。",
    noResults: "没有找到匹配内容。",
    ready: (count) => `找到 ${count} 个结果。按 Enter 或点“下一个”开始跳转。`,
    position: (index, count) => `${index} / ${count}`,
  },
  en: {
    commandName: "Open top aligned search",
    noMarkdown: "Open a Markdown note first.",
    title: "Top Search",
    close: "Close top search",
    switchLanguage: "切换到中文",
    languageButton: "中文",
    placeholder: "Search current note",
    previous: "Previous",
    next: "Next",
    empty: "Type to highlight results. Press Enter or click Next to jump from the current document position.",
    noResults: "No matches found.",
    ready: (count) => `${count} result${count === 1 ? "" : "s"} found. Press Enter or click Next to jump.`,
    position: (index, count) => `${index} / ${count}`,
  },
};

module.exports = class TopAlignedSearchPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) || {});
    this.settings.language = this.settings.language === "en" ? "en" : "zh";
    this.searchWindow = null;

    if (searchHighlightField) {
      this.registerEditorExtension(searchHighlightField);
    }

    const ribbonIconEl = this.addRibbonIcon("search", this.text().commandName, () => {
      this.openSearch();
    });
    ribbonIconEl.addClass("top-aligned-search-ribbon-icon");

    this.addCommand({
      id: "open-top-aligned-search",
      name: this.text().commandName,
      callback: () => {
        this.openSearch();
      },
      hotkeys: [
        {
          modifiers: ["Mod", "Shift"],
          key: "f",
        },
      ],
    });
  }

  onunload() {
    this.searchWindow?.close();
    this.searchWindow = null;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    clearHighlights(view?.editor);
  }

  openSearch() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.editor) {
      new Notice(this.text().noMarkdown);
      return;
    }

    this.searchWindow?.close();
    this.searchWindow = new TopAlignedSearchWindow(
      this.app,
      view,
      () => {
        this.searchWindow = null;
      },
      () => this.settings.language,
      (language) => this.setLanguage(language)
    );
    this.searchWindow.open();
  }

  text() {
    return TEXT[this.settings.language] || TEXT.zh;
  }

  async setLanguage(language) {
    this.settings.language = language === "en" ? "en" : "zh";
    await this.saveData(this.settings);
  }
};

class TopAlignedSearchWindow {
  constructor(app, view, onClose, getLanguage, setLanguage) {
    this.app = app;
    this.view = view;
    this.editor = view.editor;
    this.onClose = onClose;
    this.getLanguage = getLanguage;
    this.setLanguage = setLanguage;
    this.query = "";
    this.matches = [];
    this.index = -1;
    this.lastSearchedQuery = "";
    this.rootEl = null;
    this.modalEl = null;
    this.titleEl = null;
    this.contentEl = null;
    this.languageButtonEl = null;
    this.closeButtonEl = null;
  }

  text() {
    return TEXT[this.getLanguage()] || TEXT.zh;
  }

  open() {
    this.rootEl = document.body.createDiv({
      cls: "top-aligned-search-container top-aligned-search-floating-root",
    });
    this.modalEl = this.rootEl.createDiv({
      cls: "modal top-aligned-search-modal",
    });

    const headerEl = this.modalEl.createDiv({ cls: "top-aligned-search-header" });
    this.titleEl = headerEl.createDiv({ cls: "modal-title top-aligned-search-title" });
    this.languageButtonEl = headerEl.createEl("button", {
      cls: "top-aligned-search-language-button",
      attr: {
        type: "button",
      },
    });
    this.languageButtonEl.addEventListener("click", async () => {
      const nextLanguage = this.getLanguage() === "zh" ? "en" : "zh";
      await this.setLanguage(nextLanguage);
      this.applyLanguage();
    });

    this.closeButtonEl = headerEl.createEl("button", {
      cls: "modal-close-button top-aligned-search-close",
      attr: {
        type: "button",
      },
    });
    this.closeButtonEl.setText("×");
    this.closeButtonEl.addEventListener("click", () => {
      this.close();
    });

    this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
    this.contentEl.empty();
    this.contentEl.addClass("top-aligned-search");
    this.modalEl.addClass("top-aligned-search-modal");
    this.enableDragging();
    this.enableResizing();

    const row = this.contentEl.createDiv({ cls: "top-aligned-search-row" });
    this.inputEl = row.createEl("input", {
      cls: "top-aligned-search-input",
      attr: {
        type: "search",
      },
    });

    this.prevButtonEl = row.createEl("button", {
      cls: "top-aligned-search-button",
    });
    this.nextButtonEl = row.createEl("button", {
      cls: "top-aligned-search-button mod-cta",
    });

    this.statusEl = this.contentEl.createDiv({ cls: "top-aligned-search-status" });

    this.inputEl.addEventListener("input", () => {
      this.query = this.inputEl.value;
      this.refreshMatches(false);
    });

    this.inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.query = this.inputEl.value;
        if (event.isComposing) return;

        if (event.shiftKey) {
          this.jump(-1);
        } else {
          this.searchOrJumpNext();
        }
      }
    });

    this.prevButtonEl.addEventListener("click", () => {
      this.jump(-1);
    });

    this.nextButtonEl.addEventListener("click", () => {
      this.query = this.inputEl.value;
      this.searchOrJumpNext();
    });

    this.applyLanguage();
    this.updateStatus();
    this.inputEl.focus();
  }

  close() {
    if (!this.rootEl) return;
    clearHighlights(this.editor);
    this.rootEl?.remove();
    this.rootEl = null;
    this.onClose?.();
  }

  applyLanguage() {
    const text = this.text();
    this.titleEl.setText(text.title);
    this.languageButtonEl.setText(text.languageButton);
    this.languageButtonEl.setAttribute("aria-label", text.switchLanguage);
    this.languageButtonEl.setAttribute("title", text.switchLanguage);
    this.closeButtonEl.setAttribute("aria-label", text.close);
    this.closeButtonEl.setAttribute("title", text.close);
    this.inputEl.setAttribute("placeholder", text.placeholder);
    this.prevButtonEl.setText(text.previous);
    this.nextButtonEl.setText(text.next);
    this.updateStatus();
  }

  refreshMatches(jumpToFirst) {
    const query = this.query.trim();
    this.matches = [];
    this.index = -1;
    this.lastSearchedQuery = query;

    if (!query) {
      this.renderHighlights();
      this.updateStatus();
      return;
    }

    const needle = query.toLocaleLowerCase();
    const lines = this.editor.getValue().split("\n");

    for (let line = 0; line < lines.length; line += 1) {
      const haystack = lines[line].toLocaleLowerCase();
      let ch = haystack.indexOf(needle);
      while (ch !== -1) {
        this.matches.push({
          line,
          fromCh: ch,
          toCh: ch + query.length,
        });
        ch = haystack.indexOf(needle, ch + Math.max(needle.length, 1));
      }
    }

    if (jumpToFirst && this.matches.length > 0) {
      this.index = this.findMatchIndexFromViewport(1);
      this.revealCurrentMatch();
    } else {
      this.renderHighlights();
    }

    this.updateStatus();
  }

  searchOrJumpNext() {
    const query = this.query.trim();
    if (!query) {
      this.inputEl.focus();
      return;
    }

    this.jump(1);
  }

  jump(direction) {
    this.query = this.inputEl.value;
    if (!this.query.trim()) {
      this.inputEl.focus();
      return;
    }

    if (this.query.trim() !== this.lastSearchedQuery || this.matches.length === 0) {
      this.refreshMatches(false);
    }

    if (this.matches.length === 0) {
      this.updateStatus();
      return;
    }

    if (this.index === -1) {
      this.index = this.findMatchIndexFromViewport(direction);
    } else {
      this.index = (this.index + direction + this.matches.length) % this.matches.length;
    }
    this.revealCurrentMatch();
    this.updateStatus();
  }

  findMatchIndexFromViewport(direction) {
    const anchor = this.getViewportTopPosition();
    const positions = this.matches.map((match) => this.getMatchPosition(match));

    if (direction < 0) {
      for (let index = positions.length - 1; index >= 0; index -= 1) {
        if (positions[index] <= anchor) return index;
      }
      return positions.length - 1;
    }

    for (let index = 0; index < positions.length; index += 1) {
      if (positions[index] >= anchor) return index;
    }
    return 0;
  }

  getViewportTopPosition() {
    const cm = this.editor.cm;
    if (!cm || !cm.state || !cm.scrollDOM) {
      const cursor = this.editor.getCursor();
      return this.getPositionFromLineCh(cursor.line, cursor.ch);
    }

    if (typeof cm.lineBlockAtHeight === "function") {
      return cm.lineBlockAtHeight(cm.scrollDOM.scrollTop).from;
    }

    const cursor = this.editor.getCursor();
    return this.getPositionFromLineCh(cursor.line, cursor.ch);
  }

  getMatchPosition(match) {
    return this.getPositionFromLineCh(match.line, match.fromCh);
  }

  getPositionFromLineCh(line, ch) {
    const cm = this.editor.cm;
    if (!cm || !cm.state) return 0;

    const docLine = cm.state.doc.line(line + 1);
    return docLine.from + ch;
  }

  revealCurrentMatch() {
    const match = this.matches[this.index];
    if (!match) return;

    const from = { line: match.line, ch: match.fromCh };
    const to = { line: match.line, ch: match.toCh };
    this.editor.setSelection(from, to);
    this.renderHighlights();
    this.scrollLineToTop(match);
  }

  scrollLineToTop(match) {
    const { line, fromCh, toCh } = match;
    const cm = this.editor.cm;
    if (!cm || !cm.state || !cm.dispatch || !cm.scrollDOM) {
      this.editor.scrollIntoView(
        {
          from: { line, ch: fromCh },
          to: { line, ch: toCh },
        },
        false
      );
      return;
    }

    const docLine = cm.state.doc.line(line + 1);
    const pos = docLine.from + fromCh;
    cm.dispatch({
      selection: {
        anchor: pos,
        head: docLine.from + toCh,
      },
    });

    requestAnimationFrame(() => {
      const coords = cm.coordsAtPos(pos);
      if (!coords) return;

      const scroller = cm.scrollDOM;
      const scrollerTop = scroller.getBoundingClientRect().top;
      const offset = coords.top - scrollerTop;
      scroller.scrollTop += offset;
      cm.focus();
      this.inputEl.focus();
    });
  }

  renderHighlights() {
    const cm = this.editor.cm;
    if (!cm || !setSearchHighlights) return;

    const ranges = this.matches.map((match, matchIndex) => {
      const line = cm.state.doc.line(match.line + 1);
      return {
        from: line.from + match.fromCh,
        to: line.from + match.toCh,
        current: matchIndex === this.index,
      };
    });

    cm.dispatch({
      effects: setSearchHighlights.of(ranges),
    });
  }

  enableDragging() {
    const modal = this.modalEl;
    const handle = this.titleEl;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    requestAnimationFrame(() => {
      const rect = modal.getBoundingClientRect();
      modal.style.position = "fixed";
      modal.style.left = `${rect.left}px`;
      modal.style.top = `${rect.top}px`;
      modal.style.right = "auto";
      modal.style.margin = "0";
      modal.style.transform = "none";
    });

    handle.classList.add("top-aligned-search-drag-handle");

    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const rect = modal.getBoundingClientRect();
      dragging = true;
      startX = event.clientX;
      startY = event.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });

    handle.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const width = modal.offsetWidth;
      const height = modal.offsetHeight;
      const nextLeft = clamp(startLeft + event.clientX - startX, 8, window.innerWidth - width - 8);
      const nextTop = clamp(startTop + event.clientY - startY, 8, window.innerHeight - height - 8);
      modal.style.left = `${nextLeft}px`;
      modal.style.top = `${nextTop}px`;
    });

    handle.addEventListener("pointerup", (event) => {
      dragging = false;
      if (handle.hasPointerCapture(event.pointerId)) {
        handle.releasePointerCapture(event.pointerId);
      }
    });

    handle.addEventListener("pointercancel", () => {
      dragging = false;
    });
  }

  enableResizing() {
    const modal = this.modalEl;
    const resizeHandle = modal.createDiv({ cls: "top-aligned-search-resize-handle" });
    let resizing = false;
    let startX = 0;
    let startY = 0;
    let startWidth = 0;
    let startHeight = 0;

    resizeHandle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      resizing = true;
      startX = event.clientX;
      startY = event.clientY;
      startWidth = modal.offsetWidth;
      startHeight = modal.offsetHeight;
      resizeHandle.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    });

    resizeHandle.addEventListener("pointermove", (event) => {
      if (!resizing) return;
      const rect = modal.getBoundingClientRect();
      const maxWidth = window.innerWidth - rect.left - 8;
      const maxHeight = window.innerHeight - rect.top - 8;
      const nextWidth = clamp(startWidth + event.clientX - startX, 320, maxWidth);
      const nextHeight = clamp(startHeight + event.clientY - startY, 132, maxHeight);
      modal.style.width = `${nextWidth}px`;
      modal.style.height = `${nextHeight}px`;
    });

    resizeHandle.addEventListener("pointerup", (event) => {
      resizing = false;
      if (resizeHandle.hasPointerCapture(event.pointerId)) {
        resizeHandle.releasePointerCapture(event.pointerId);
      }
    });

    resizeHandle.addEventListener("pointercancel", () => {
      resizing = false;
    });
  }

  updateStatus() {
    const text = this.text();

    if (!this.query.trim()) {
      this.statusEl.setText(text.empty);
      this.prevButtonEl.disabled = true;
      this.nextButtonEl.disabled = true;
      return;
    }

    if (this.matches.length === 0) {
      this.statusEl.setText(text.noResults);
      this.prevButtonEl.disabled = true;
      this.nextButtonEl.disabled = true;
      return;
    }

    if (this.index === -1) {
      this.statusEl.setText(text.ready(this.matches.length));
    } else {
      this.statusEl.setText(text.position(this.index + 1, this.matches.length));
    }
    this.prevButtonEl.disabled = false;
    this.nextButtonEl.disabled = false;
  }
}

function clearHighlights(editor) {
  const cm = editor?.cm;
  if (!cm || !setSearchHighlights) return;

  cm.dispatch({
    effects: setSearchHighlights.of([]),
  });
}

function clamp(value, min, max) {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}
